/**
 * recordings-ipc.ts
 * IPC handlers for managing saved recordings that DON'T trigger the upload/analysis
 * pipeline: dismiss/remove, VOD sync nudging, trimming, demo attach/preview, playback
 * URL refresh, duel-window preview, and timeline fetch for the VOD reviewer.
 *
 * Extracted from index.ts. Runtime state and the few index-local helpers are passed
 * in via the deps object so this module stays free of module-level singletons.
 */

import { BrowserWindow, dialog, type IpcMain } from 'electron'
import { cs2LiveRoundSummariesForVod } from '../cs2-gsi-timeline'
import { DEADLOCK_REVIEW_REPLAY_HINT } from '../match-data-quality'
import fs from 'fs'
import log from 'electron-log'
import type { AuthManager } from '../auth-manager'
import type { SettingsManager } from '../settings-manager'
import type { RecordingsStore } from '../recordings-store'
import type { ClipExtractor } from '../clip-extractor'
import type { MatchData } from '../riot-types'
import { deleteLocalRecordingFiles } from '../vod-compressor'
import { applyRecordingDismiss } from '../recording-dismiss'
import { applyVodTrimToTimeline, swapMediaFileInPlace, trimmedOutputPath } from '../vod-trimmer'
import {
  recomputeTimelineVideoOffsets,
  nudgeTimelineSyncOffset,
  effectiveVideoSyncOffsetMs,
  defaultVideoSyncOffsetMs,
} from '../riot-local-api'
import { applySyncNudgeToMatchClips } from '../clip-sync-nudge'
import { timelineDeathsForVod, timelineKillsForVod } from '../recording-sync'
import {
  fetchArchivePlaybackUrl,
  fetchJobPlaybackUrl,
  fetchRecordingPlaybackUrl,
  resolveLocalRecordingFile,
  isLikelyBrowserPlayableLocal,
} from '../recording-playback'
import { extractDuelPreviewClip } from '../duel-clip-uploader'
import { resolveCs2LocalPlayerName } from '../cs2-player-identity'
import { attachDemoFileToRecording } from '../recording-demo-attach'
import { cloudArchiveReadinessMessage, getAnalysisReadiness } from '../analysis-readiness'
import type { ClipStore } from '../clip-store'
import { parseProductionArchiveDetail, type ProductionVodFixtureLibrary } from '../production-vod-fixture'

export interface RecordingsIpcDeps {
  recordingsStore: RecordingsStore
  clipStore: ClipStore
  authManager: AuthManager
  settingsManager: SettingsManager
  clipExtractor: ClipExtractor
  getMainWindow: () => BrowserWindow | null
  logActivity: (message: string) => void
  abortInFlightAnalysisForRecording: (recordingId: string) => { ok: boolean; error?: string }
  cancelMatchStatsSync: (recordingId: string) => void
  refreshReplayTimelineForRecording: (
    recordingId: string,
    options?: { notifyActivity?: boolean },
  ) => Promise<boolean>
  extractMatchClips: (
    videoPath: string,
    timeline: MatchData | null,
    analysisJobId: string | null,
    game?: string,
  ) => Promise<void>
  enrichTimelineSpatial: (timeline: MatchData) => void
  productionVodFixtures: ProductionVodFixtureLibrary
  /** The player moved the video sync: bring the cloud copies along. */
  onSyncMoved: (recordingId: string) => void
}

export function setupRecordingsHandlers(ipcMain: IpcMain, deps: RecordingsIpcDeps): void {
  const {
    recordingsStore,
    clipStore,
    authManager,
    settingsManager,
    clipExtractor,
    getMainWindow,
    logActivity,
    abortInFlightAnalysisForRecording,
    cancelMatchStatsSync,
    refreshReplayTimelineForRecording,
    extractMatchClips,
    enrichTimelineSpatial,
    productionVodFixtures,
    onSyncMoved,
  } = deps

  ipcMain.handle('recordings:abort-in-flight', (_e, { id }: { id: string }) => {
    return abortInFlightAnalysisForRecording(id)
  })

  ipcMain.handle(
    'recordings:dismiss',
    (
      _e,
      {
        id,
        deleteLocal = true,
        mode = 'remove',
      }: { id: string; deleteLocal?: boolean; mode?: 'remove' | 'localOnly' },
    ) => {
      if (productionVodFixtures.unmount(id)) {
        getMainWindow()?.webContents.send('recordings:updated')
        return {
          ok: true as const,
          deletedLocal: false,
          freedBytes: 0,
          removedFromLibrary: true,
        }
      }
      const recording = recordingsStore.getById(id)
      if (
        recording
        && (recording.pipelineStatus === 'uploading' || recording.pipelineStatus === 'analysing'
          || (recording.analysed && recording.analysisId == null && !recording.lastAnalysisError))
      ) {
        abortInFlightAnalysisForRecording(id)
      }

      const result = applyRecordingDismiss(recordingsStore, id, {
        mode,
        deleteLocalFiles: deleteLocal,
        deleteFiles: (filePath) => deleteLocalRecordingFiles(filePath),
      })

      if (result.ok) {
        cancelMatchStatsSync(id)
        if (result.freedBytes > 0) {
          log.info(`[Recordings] Dismiss freed ${result.freedBytes} bytes (mode=${mode}) id=${id}`)
        }
        getMainWindow()?.webContents.send('recordings:updated')
      }
      return result
    },
  )

  ipcMain.handle('analyses:remove', async (_e, { analysisId, jobId }: { analysisId: number; jobId?: string | null }) => {
    // A completed analysis may still have its source VOD on disk (auto-delete off, or kept after upload).
    const rec = recordingsStore.getByAnalysisId(analysisId)
      ?? (jobId ? recordingsStore.getByJobId(jobId) : undefined)
    const localPath = rec?.path && fs.existsSync(rec.path) ? rec.path : null

    const buttons = localPath
      ? ['Cancel', 'Remove from dashboard', 'Remove & delete local file']
      : ['Cancel', 'Remove from dashboard']
    const win = getMainWindow()
    const notifyWin = win && !win.isDestroyed() ? win : null
    const detail = localPath
      ? 'Hide this match from your dashboard on this PC. You can also delete the local video file to free up space — your cloud copy (if saved) stays available.'
      : 'Hide this match from your dashboard on this PC. Your cloud copy (if saved) stays available.'

    const { response } = notifyWin
      ? await dialog.showMessageBox(notifyWin, {
          type: 'question',
          buttons,
          defaultId: 1,
          cancelId: 0,
          title: 'Remove recording',
          message: 'Remove this match?',
          detail,
        })
      : { response: 1 }

    if (response === 0) return { ok: false as const, removed: false, deletedLocal: false }

    let deletedLocal = false
    if (response === 2 && localPath) {
      let freed: number
      try {
        freed = deleteLocalRecordingFiles(localPath)
      } catch (err) {
        return {
          ok: false as const, removed: false, deletedLocal: false,
          error: err instanceof Error ? err.message : 'The video could not be deleted. Please try again.',
        }
      }
      deletedLocal = freed > 0
      if (deletedLocal) {
        log.info(`[Analyses] Removed local file (${freed} bytes) for analysis ${analysisId}: ${localPath}`)
      }
    }
    if (rec) recordingsStore.remove(rec.id)
    getMainWindow()?.webContents.send('recordings:updated')
    return { ok: true as const, removed: true, deletedLocal }
  })

  ipcMain.handle('app:open-vod-review', (_e, { id, seekMs }: { id: string; seekMs?: number }) => {
    const mainWindow = getMainWindow()
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show()
      mainWindow.focus()
      const query: Record<string, string> = { id }
      if (seekMs != null && !isNaN(seekMs)) query.seekMs = String(Math.round(seekMs))
      mainWindow.webContents.send('app:navigate', { path: '/vod-review', query })
    }
    return { ok: true }
  })

  ipcMain.handle('recordings:nudge-sync', (_e, { id, deltaMs }: { id: string; deltaMs: number }) => {
    const recording = recordingsStore.getById(id)
    if (!recording?.timeline) return { ok: false as const }
    const before = effectiveVideoSyncOffsetMs(recording.timeline)
    nudgeTimelineSyncOffset(recording.timeline, deltaMs)
    enrichTimelineSpatial(recording.timeline)
    recordingsStore.updateTimeline(id, recording.timeline)
    const after = effectiveVideoSyncOffsetMs(recording.timeline)
    const applied = after - before
    onSyncMoved(id)
    const clipsUpdated = applySyncNudgeToMatchClips(clipStore, {
      matchId: recording.timeline.matchId,
      analysisJobId: recording.jobId ?? null,
      deltaMs: applied,
    })
    if (clipsUpdated > 0) {
      log.info(`[VodSync] Shifted ${clipsUpdated} local clip(s) by ${applied}ms`)
      getMainWindow()?.webContents.send('clips:updated')
    }
    return {
      ok: true as const,
      videoSyncOffsetMs: after,
      clipsUpdated,
    }
  })

  ipcMain.handle('recordings:reset-sync', (_e, { id }: { id: string }) => {
    const recording = recordingsStore.getById(id)
    if (!recording?.timeline) return { ok: false as const }
    const before = effectiveVideoSyncOffsetMs(recording.timeline)
    const resetOffset = defaultVideoSyncOffsetMs(recording.timeline)
    recording.timeline.videoSyncOffsetMs = resetOffset
    recomputeTimelineVideoOffsets(recording.timeline)
    enrichTimelineSpatial(recording.timeline)
    recordingsStore.updateTimeline(id, recording.timeline)
    const applied = resetOffset - before
    onSyncMoved(id)
    const clipsUpdated = applySyncNudgeToMatchClips(clipStore, {
      matchId: recording.timeline.matchId,
      analysisJobId: recording.jobId ?? null,
      deltaMs: applied,
    })
    if (clipsUpdated > 0) {
      log.info(`[VodSync] Reset shifted ${clipsUpdated} local clip(s) by ${applied}ms`)
      getMainWindow()?.webContents.send('clips:updated')
    }
    return { ok: true as const, videoSyncOffsetMs: resetOffset, clipsUpdated }
  })

  const _vodTrimInFlight = new Set<string>()

  ipcMain.handle('recordings:trim', async (_e, { id, startSec, endSec }: {
    id: string
    startSec: number
    endSec: number
  }) => {
    const recording = recordingsStore.getById(id)
    if (!recording?.path || !fs.existsSync(recording.path)) {
      return { ok: false as const, error: 'Local recording file not found on disk' }
    }
    if (recording.pipelineStatus === 'uploading' || recording.pipelineStatus === 'analysing') {
      return { ok: false as const, error: 'Wait for upload or analysis to finish before trimming' }
    }
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      return { ok: false as const, error: 'End time must be after start time' }
    }
    if (endSec - startSec < 5) {
      return { ok: false as const, error: 'Trimmed VOD must be at least 5 seconds long' }
    }
    if (_vodTrimInFlight.has(id)) {
      return { ok: false as const, error: 'Trim already in progress for this recording' }
    }

    _vodTrimInFlight.add(id)
    const trimmedPath = trimmedOutputPath(recording.path)
    const cloudStale = Boolean(recording.analysisId || recording.archiveId)
    try {
      await clipExtractor.trimVod({
        sourcePath: recording.path,
        startSec,
        endSec,
        outputPath: trimmedPath,
      })
      swapMediaFileInPlace(recording.path, trimmedPath)
      if (recording.timeline) {
        applyVodTrimToTimeline(recording.timeline, { startSec, endSec })
        enrichTimelineSpatial(recording.timeline)
        recordingsStore.updateTimeline(id, recording.timeline)
      }
      recordingsStore.updatePath(id, recording.path)
      getMainWindow()?.webContents.send('recordings:updated')
      return {
        ok: true as const,
        newDurationSec: endSec - startSec,
        cloudStale,
      }
    } catch (err) {
      try { if (fs.existsSync(trimmedPath)) fs.unlinkSync(trimmedPath) } catch { /* ignore */ }
      const msg = err instanceof Error ? err.message : String(err)
      return { ok: false as const, error: msg }
    } finally {
      _vodTrimInFlight.delete(id)
    }
  })

  ipcMain.handle('archives:refresh-playback', async (_e, { archiveId }: { archiveId: string }) => {
    if (!archiveId) return null
    return fetchArchivePlaybackUrl(authManager, archiveId)
  })

  ipcMain.handle('recordings:list-demo-candidates', async (_e, { id }: { id: string }) => {
    const { listDemoCandidatesForRecording } = await import('../demo-recording-candidates')
    return listDemoCandidatesForRecording(recordingsStore, settingsManager, id)
  })

  ipcMain.handle('recordings:preview-demo', async (_e, { recordingId, demoPath }: { recordingId: string; demoPath: string }) => {
    const rec = recordingsStore.getById(recordingId)
    if (!rec || (rec.game !== 'cs2' && rec.game !== 'deadlock')) {
      return { preview: null, assessment: null, recordingHint: null, error: 'Recording not found' }
    }

    const { buildDemoPreviewSummary } = await import('../demo-preview')
    const { buildRecordingDemoHint, assessDemoPreviewMatch } = await import('../../../src/lib/demo-preview-match')
    const localPlayerName = rec.game === 'cs2'
      ? await resolveCs2LocalPlayerName(settingsManager, authManager)
      : null

    const preview = await buildDemoPreviewSummary({
      game: rec.game,
      demoPath,
      localPlayerName,
      mapHint: rec.map ?? rec.timeline?.map ?? null,
    })
    const recordingHint = buildRecordingDemoHint(rec)
    const assessment = assessDemoPreviewMatch(preview, recordingHint)

    return { preview, assessment, recordingHint, error: preview.ok ? undefined : preview.error }
  })

  ipcMain.handle('recordings:refresh-demo-timeline', async (_e, { id }: { id: string }) => {
    const ok = await refreshReplayTimelineForRecording(id, { notifyActivity: true })
    const rec = recordingsStore.getById(id)
    return {
      ok,
      analysisReadiness: rec ? getAnalysisReadiness(rec) : null,
    }
  })

  ipcMain.handle('recordings:attach-demo', async (_e, { id, demoPath }: { id: string; demoPath?: string }) => {
    // Deadlock: no file picker that can only fail; say what works instead.
    if (recordingsStore.getById(id)?.game === 'deadlock') {
      return { ok: false as const, error: DEADLOCK_REVIEW_REPLAY_HINT, analysisReadiness: null }
    }
    let chosen = demoPath?.trim()
    if (!chosen) {
      const win = BrowserWindow.getFocusedWindow() ?? getMainWindow()
      if (!win || win.isDestroyed()) {
        return { ok: false as const, error: 'App window unavailable', analysisReadiness: null }
      }
      const result = await dialog.showOpenDialog(win, {
        title: 'Attach match demo',
        filters: [{ name: 'Demo replay', extensions: ['dem'] }],
        properties: ['openFile'],
      })
      if (result.canceled || !result.filePaths[0]) {
        return { ok: false as const, error: 'Cancelled', analysisReadiness: null }
      }
      chosen = result.filePaths[0]
    }

    const rec = recordingsStore.getById(id)
    const localPlayerName = rec?.game === 'cs2'
      ? await resolveCs2LocalPlayerName(settingsManager, authManager)
      : null

    const attachResult = await attachDemoFileToRecording({
      store: recordingsStore,
      recordingId: id,
      demoPath: chosen,
      localPlayerName,
      logActivity,
      onClipsExtracted: (videoPath, timeline, sourceGame) =>
        extractMatchClips(videoPath, timeline, null, sourceGame),
    })

    if (attachResult.ok) {
      getMainWindow()?.webContents.send('recordings:updated')
    }

    const updated = recordingsStore.getById(id)
    return {
      ok: attachResult.ok,
      error: attachResult.error,
      analysisReadiness: updated ? getAnalysisReadiness(updated) : null,
    }
  })

  ipcMain.handle('recordings:refresh-playback', async (_e, { id }: { id: string }) => {
    const recording = recordingsStore.getById(id) ?? productionVodFixtures.getById(id)
    if (!recording) return null
    if (recording.analysisId != null) {
      const url = await fetchRecordingPlaybackUrl(authManager, recording.analysisId)
      if (url) return url
    }
    if (recording.archiveId) {
      const url = await fetchArchivePlaybackUrl(authManager, recording.archiveId)
      if (url) return url
    }
    if (recording.jobId) {
      return fetchJobPlaybackUrl(authManager, recording.jobId)
    }
    return null
  })

  ipcMain.handle('recordings:preview-duel-window', async (_e, {
    id,
    windowStartMs,
    windowEndMs,
    momentId,
  }: {
    id: string
    windowStartMs: number
    windowEndMs: number
    momentId: string
  }) => {
    const recording = recordingsStore.getById(id)
    if (!recording?.path) {
      return { ok: false as const, error: 'Recording not found' }
    }
    const local = resolveLocalRecordingFile(recording.path) ?? recording.path
    if (!local || !fs.existsSync(local)) {
      return { ok: false as const, error: 'Local recording file missing — try Retry cloud playback' }
    }
    return extractDuelPreviewClip({
      videoPath: local,
      windowStartMs,
      windowEndMs,
      momentId,
      clipExtractor,
    })
  })

  async function reviewTimeline(recording: import('../recordings-store').PendingRecording) {
    const tl = recording.timeline
    if (tl) {
      recomputeTimelineVideoOffsets(tl)
      enrichTimelineSpatial(tl)
      if (recordingsStore.getById(recording.id)) recordingsStore.updateTimeline(recording.id, tl)
    }
    const localPath = resolveLocalRecordingFile(recording.path)
    const cloudBacked = Boolean(
      recording.jobId
      || recording.analysisId != null
      || (recording.cloudArchived && recording.archiveId),
    )

    // Watching an available local video must not wait for report/API access.
    let videoPath: string | null = localPath && isLikelyBrowserPlayableLocal(localPath) ? localPath : null
    if (!videoPath && cloudBacked) {
      if (recording.analysisId != null) {
        videoPath = await fetchRecordingPlaybackUrl(authManager, recording.analysisId)
      }
      if (!videoPath && recording.archiveId) {
        videoPath = await fetchArchivePlaybackUrl(authManager, recording.archiveId)
      }
      if (!videoPath && recording.jobId) {
        videoPath = await fetchJobPlaybackUrl(authManager, recording.jobId)
      }
    }
    if (!videoPath && localPath) {
      videoPath = localPath
    }
    return {
      id: recording.id,
      jobId: recording.jobId ?? null,
      analysisId: recording.analysisId ?? null,
      archiveId: recording.archiveId ?? null,
      videoPath,
      localFileMissing: !localPath,
      hasLocalFile: Boolean(localPath),
      cloudUploaded: cloudBacked,
      uploadedToCloud: cloudBacked,
      map: recording.map,
      agent: recording.agent,
      game: recording.game,
      gameMode: recording.gameMode,
      recordedAt: recording.recordedAt,
      kills: timelineKillsForVod(tl),
      deaths: timelineDeathsForVod(tl),
      // CS2 without a demo: round results + your K/D/A seen live via GSI (cs2-gsi-timeline.ts).
      roundSummaries: tl?.roundSummaries?.length ? tl.roundSummaries : cs2LiveRoundSummariesForVod(tl?.cs2Live),
      finalStats: tl?.finalStats ?? (tl?.cs2Live?.stats ? { ...tl.cs2Live.stats } : null),
      /** Events above came from live GSI, not a demo: keep the attach-demo panel up. */
      cs2LiveOnly: recording.game === 'cs2' && !!tl?.cs2Live && !tl.killEvents?.length && !tl.playerKills?.length,
      finalScore: tl?.finalScore ?? null,
      puuid: tl?.puuid ?? null,
      teamSnapshot: tl?.teamSnapshot ?? [],
      spikePlants: tl?.spikePlants ?? [],
      spikeDefuses: tl?.spikeDefuses ?? [],
      spikeDetonations: tl?.spikeDetonations ?? [],
      firstBloods: tl?.firstBloods ?? [],
      objectives: tl?.objectiveEvents ?? [],
      spatialSummary: tl?.spatialSummary ?? null,
      duelMoments: tl?.duelMoments ?? [],
      videoSyncOffsetMs: tl ? effectiveVideoSyncOffsetMs(tl) : 0,
    }
  }
  ipcMain.handle('recordings:get-timeline', async (_e, { id }: { id: string }) => {
    // Timelines live in their own files and load in the background; never read one synchronously here.
    await recordingsStore.timelinesReady?.()
    const recording = recordingsStore.getById(id) ?? productionVodFixtures.getById(id)
    if (recording) return reviewTimeline(recording)
    const cloud = await archiveReview(id)
    return cloud.ok ? cloud.timeline : null
  })
  async function archiveReview(archiveId: string, analyse = false): Promise<{ ok: true; timeline: Awaited<ReturnType<typeof reviewTimeline>> & { archiveAnalysisState: string; archiveAnalysisReady: boolean; archiveAnalysisMessage: string; matchDataAvailable: boolean; cloudRetention?: unknown } } | { ok: false; error: string }> {
    if (typeof archiveId !== 'string' || !/^[0-9a-f-]{36}$/i.test(archiveId) || typeof analyse !== 'boolean') return { ok: false, error: 'Choose a valid cloud recording.' }
    const token = authManager.getToken(), owner = authManager.getUser()?.id
    if (!token || !owner) return { ok: false, error: 'Sign in to review cloud recordings.' }
    const currentAccount = () => authManager.getToken() === token && authManager.getUser()?.id === owner
    try {
      const api = authManager.getApi()
      if (!currentAccount()) return { ok: false, error: 'Your account changed. Reopen the recording.' }
      const response = await api.get(`/api/recordings/archive/${archiveId}`)
      const archive = parseProductionArchiveDetail(response.data.archive)
      if (archive.archive_id !== archiveId) throw new Error('Archive mismatch')
      if (!archive.archived_at || !Number.isFinite(Date.parse(archive.archived_at))) throw new Error('Missing archive date')
      const recording: import('../recordings-store').PendingRecording = {
        id: archive.archive_id, archiveId: archive.archive_id, path: '', riotName: '', riotTag: '',
        game: archive.game, map: archive.map, agent: archive.agent, gameMode: archive.game_mode ?? '',
        timeline: archive.match_data as MatchData | null, recordedAt: Date.parse(archive.archived_at),
        analysed: archive.analysis_state === 'analysed', analysisId: archive.analysis_id ?? undefined,
        cloudArchived: true, matchId: archive.match_id,
      }
      const readiness = getAnalysisReadiness(recording)
      if (!currentAccount()) return { ok: false, error: 'Your account changed. Reopen the recording.' }
      if (analyse) {
        if (!readiness.ready) return { ok: false, error: readiness.message }
        await api.post(`/api/recordings/archive/${archiveId}/analyse`, {})
        if (!currentAccount()) return { ok: false, error: 'Your account changed. Reopen the recording.' }
        return archiveReview(archiveId)
      }
      const timeline = await reviewTimeline(recording)
      if (!currentAccount()) return { ok: false, error: 'Your account changed. Reopen the recording.' }
      // Cloud retention of the archive's full video (absent on older APIs).
      const cloudRetention = (response.data.archive as { retention?: unknown } | undefined)?.retention ?? null
      return { ok: true, timeline: { ...timeline, cloudRetention, archiveAnalysisState: archive.analysis_state, archiveAnalysisReady: readiness.ready, archiveAnalysisMessage: cloudArchiveReadinessMessage(readiness, recording.recordedAt), matchDataAvailable: archive.has_match_data } }
    } catch (error) {
      const response = (error as { response?: { status?: number; data?: { message?: string } } }).response
      return { ok: false, error: response?.status === 410 ? 'This cloud recording has expired.' : response?.status === 404 ? 'This cloud recording is unavailable.' : response?.data?.message ?? 'Cloud review could not be loaded. Please retry.' }
    }
  }
  ipcMain.handle('archives:review', (_e, archiveId: string, analyse = false) => archiveReview(archiveId, analyse))
}
