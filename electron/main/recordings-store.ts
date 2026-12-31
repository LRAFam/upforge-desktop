import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import type { MatchData } from './riot-local-api'
import { recordingPathVariants, sourcePathForCompressed } from './vod-compressor'
import { recordingMatchesLinkedRiot, localMediaRoot, type LinkedRiotId } from './user-data-paths'
import { healRecordingPath } from './heal-recording-paths'
import { DEADLOCK_RECORDING_MODES } from './deadlock-recording-hero'
import { hasCloudRecording, isFootageExpired } from './footage-state'
import { keepCs2MatchKey } from './cs2-match-key'
import { recordingForMatch } from './match-link-fields'
import { isCs2DemoJobId } from './cs2-focus-check'
import {
  catalogueWriter,
  installTimeline,
  loadTimelinesInBackground,
  parseCatalogue,
  rowHasTimeline,
  rowTimelineSummary,
} from './recordings-store-files'

function recordingStemKey(filePath: string): string {
  const stem = path.basename(filePath, '.mp4')
  const normalizedStem = stem.endsWith('_upforge') ? stem.slice(0, -'_upforge'.length) : stem
  return path.join(path.dirname(filePath), normalizedStem).toLowerCase()
}

/**
 * An orphan import nothing was done with yet. The match flow's own row for the same file has the
 * detected game, map and agent; the orphan only has a guess (3.4.x: the selected game tab).
 */
function isDisposableOrphanImport(rec: PendingRecording): boolean {
  return rec.orphanedImport === true
    && !rec.analysed
    && !rec.archiveId
    && !hasCloudRecording(rec)
    && (rec.pipelineStatus == null || rec.pipelineStatus === 'pending')
}

function preferRecordingEntry(a: PendingRecording, b: PendingRecording): PendingRecording {
  const aOrphan = isDisposableOrphanImport(a)
  if (aOrphan !== isDisposableOrphanImport(b)) return aOrphan ? b : a
  const aCompressed = sourcePathForCompressed(a.path) != null
  const bCompressed = sourcePathForCompressed(b.path) != null
  if (aCompressed !== bCompressed) return aCompressed ? a : b
  if (a.analysed !== b.analysed) return a.analysed ? a : b
  // rowHasTimeline: never load a timeline file just to compare rows.
  if (rowHasTimeline(a) !== rowHasTimeline(b)) return rowHasTimeline(a) ? a : b
  return a.recordedAt >= b.recordedAt ? a : b
}

export type RecordingPipelineStatus = 'pending' | 'uploading' | 'analysing'
export type PipelineDeferReason = 'recording'
export type ClipOnlyReason = 'clips_only_mode' | 'no_recording' | 'demo_import'

export interface PendingRecording {
  id: string
  /** Saved while its capture account was unavailable; resume only in that account. */
  savedOffline?: boolean
  /** OBS is confirmed stopped but its owned file is not stable/readable yet. */
  fileFinalizing?: boolean
  /** Explicit player request for this recording's review; owner/game come from this catalogue row. */
  submissionFocusAreas?: string[]
  pendingClipBookmarks?: number[]
  captureRecordingStartTime?: number | null
  path: string
  riotName: string
  riotTag: string
  game: string
  map: string | null
  agent: string | null
  gameMode: string
  timeline: MatchData | null
  recordedAt: number
  analysed: boolean
  jobId?: string
  /** Set when analysis completes — enables cloud VOD playback after local file deletion. */
  analysisId?: number
  /** Cloud archive UUID when saved without analysis. */
  archiveId?: string
  /** True when VOD is on cloud via archive-only upload. */
  cloudArchived?: boolean
  fileSizeBytes?: number
  /** Upload / analysis in progress — keeps the row visible on the dashboard. */
  pipelineStatus?: RecordingPipelineStatus
  uploadProgress?: number
  analysisProgress?: number
  analysisStep?: string | null
  /** Last analysis failure message for dashboard retry UX. */
  lastAnalysisError?: string | null
  lastAnalysisErrorHint?: string | null
  lastFailureCode?: string | null
  lastAnalysisCreditRefunded?: boolean
  /** Per-moment Gemini / clip debug when fight-footage verification fails. */
  lastAnalysisFailureDiagnostics?: Record<string, unknown> | null
  /** When we last showed an OS notification for this recording's analysis failure. */
  analysisFailureNotifiedAt?: number
  /** First "will be deleted soon" warning for a local-only recording (auto-delete needs this). */
  expiryWarnedAt?: number
  /** Last-day "will be deleted" warning. */
  expiryFinalWarnedAt?: number
  /**
   * When the warned expiry deleted this recording's only video. The row stays (match id, timing,
   * timeline) so the match, its report, clips and replay can still find each other.
   */
  footageExpiredAt?: number
  /** Upload queued but paused while OBS is recording. */
  pipelineDeferReason?: PipelineDeferReason | null
  /** True when an in-flight upload is archive-only (no analysis quota). */
  pipelineArchiveOnly?: boolean
  /** Cloud save stage while it runs (in memory, not persisted): compressing first, then uploading. */
  archiveStage?: 'preparing' | 'uploading'
  archiveProgress?: number | null
  /** Highlights-only session with no full-match VOD on disk. */
  clipsOnly?: boolean
  clipOnlyReason?: ClipOnlyReason
  clipCount?: number
  matchId?: string | null
  /** Exact recording claimed against the one-time onboarding bonus entitlement. */
  onboardingBonus?: boolean
  onboardingAdminTest?: boolean
  /** Imported from a finished OBS file after normal match finalisation was interrupted. */
  orphanedImport?: boolean
  orphanRecoveryError?: string | null
  /** Explicit capture-time consent for automatic upload and analysis. Missing means manual-only. */
  autoAnalyseRequested?: boolean
  /** Explicit user request to analyse this recording after active match capture releases resources. */
  manualAnalyseRequested?: boolean
  /** Cloud replay review job for a Deadlock recording, started only by the user (it costs a credit). */
  deadlockReviewJobId?: string
  /** CS2 demo analysis job for this recording's demo (lets the API count notes + demo as one match). */
  cs2DemoJobId?: string
  /** Set once the API counted this CS2 match: the demo job it was counted under ('' = this recording's id). */
  cs2FocusKeyJob?: string
  /** Where match clock 0 is in the video, as last told to the cloud copies (cloud-timing-sync.ts). */
  cloudGameZeroMs?: number
  /** User deleted the local footage, so automatic Riot stats polling stays paused until Retry sync. */
  matchStatsSyncPaused?: boolean
  /** Session-only, read-only archive mounted from the production API for developer testing. */
  productionFixture?: {
    source: 'production_archive'
    readOnly: true
    analysisState: 'not_analysed' | 'queued' | 'analysing' | 'failed' | 'analysed'
    missingFields: string[]
  }
}

export type NewRecording = Omit<PendingRecording, 'id' | 'recordedAt' | 'analysed'> & {
  /** Row id chosen before the save, when uploads that start earlier must already carry it. */
  id?: string
}

function isLocalOnlyRecording(rec: PendingRecording): boolean {
  if (rec.clipsOnly) return false
  return !hasCloudRecording(rec)
}

/** Soft cap for signed-in catalogues. It never deletes a file: see canDropPastCap. */
const MAX_CATALOGUE_ROWS = 50

/**
 * Only rows with no video on this PC may leave the catalogue at the cap. A video on disk keeps its
 * row, so it stays listed and is only ever deleted by the warned expiry (storage-cleanup.ts).
 */
function canDropPastCap(rec: PendingRecording): boolean {
  if (rec.savedOffline || rec.fileFinalizing) return false
  if (rec.clipsOnly) return true
  return hasCloudRecording(rec) && !(rec.path && fs.existsSync(rec.path))
}

/** Deadlock job ids are server UUID-like tokens; anything else is never stored or sent back. */
export function isDeadlockReviewJobId(jobId: unknown): jobId is string {
  return typeof jobId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(jobId)
}

function matchesLinkedAccount(r: PendingRecording, linkedRiot?: LinkedRiotId | null): boolean {
  // This link is the selected Valorant account, not a cross-game identity.
  // Other games remain isolated by the owning UpForge user's catalogue.
  if (r.game !== 'valorant') return true
  const summary = r.riotName?.trim() && r.riotTag?.trim() ? null : rowTimelineSummary(r)
  const name = r.riotName?.trim() || summary?.playerName?.trim()
  const tag = r.riotTag?.trim() || summary?.playerTag?.trim()
  return recordingMatchesLinkedRiot(name, tag, linkedRiot)
}

/**
 * Main/alt role for a Valorant row against the user's linked Riot accounts.
 * null = not Valorant, or the row has no Riot ID, or it isn't one of the user's linked accounts.
 */
export function riotAccountRole(
  r: Pick<PendingRecording, 'game' | 'riotName' | 'riotTag' | 'timeline'>,
  linked: ReadonlyArray<LinkedRiotId & { isMain: boolean }>,
  /** League accounts (separate Riot IDs from Valorant). */
  lolLinked: ReadonlyArray<LinkedRiotId & { isMain: boolean }> = [],
): 'main' | 'alt' | null {
  const accounts = r.game === 'valorant' ? linked : r.game === 'lol' ? lolLinked : null
  if (!accounts) return null
  const summary = r.riotName?.trim() && r.riotTag?.trim() ? null : rowTimelineSummary(r)
  const name = (r.riotName?.trim() || summary?.playerName?.trim() || '').toLowerCase()
  const tag = (r.riotTag?.trim() || summary?.playerTag?.trim() || '').toLowerCase()
  if (!name || !tag) return null
  const hit = accounts.find(l => (l.name ?? '').toLowerCase() === name && (l.tag ?? '').toLowerCase() === tag)
  return hit ? (hit.isMain ? 'main' : 'alt') : null
}

export class RecordingsStore {
  private libraries = new Map<number | null, PendingRecording[]>()
  private timelineLoads = new Map<number | null, Promise<void>>()
  private userId: number | null = null
  private changeRevision = 0

  /** Changes whenever this catalogue (or the active user's catalogue) changes. Used to cache list reads. */
  get revision(): string { return `${this.userId ?? 'guest'}:${this.changeRevision}` }

  private get recordings(): PendingRecording[] { return this.libraries.get(this.userId)! }
  private set recordings(items: PendingRecording[]) { this.libraries.set(this.userId, items) }
  private get filePath(): string { return RecordingsStore.indexPathFor(this.userId) }
  private static indexPathFor(userId: number | null): string { return path.join(localMediaRoot(userId), 'recordings.json') }

  /** A row's timeline was replaced (setter) — write that timeline file and the index. */
  private timelineChanged(userId: number | null, id: string): void {
    this.changeRevision++
    const writer = catalogueWriter(RecordingsStore.indexPathFor(userId))
    writer.markTimelineDirty(id)
    writer.schedule(() => this.libraries.get(userId) ?? [])
  }

  /** Resolves once every timeline of the current catalogue is in memory (no sync reads after). */
  timelinesReady(): Promise<void> {
    return this.timelineLoads.get(this.userId) ?? Promise.resolve()
  }

  /** Full timeline without blocking: in memory, or read from its file asynchronously. */
  async getTimelineAsync(id: string): Promise<MatchData | null> {
    await this.timelinesReady()
    return this.getById(id)?.timeline ?? null
  }

  /** Resolves when all pending writes of the current catalogue are on disk. */
  flush(): Promise<void> {
    return catalogueWriter(this.filePath).flush()
  }

  /** Called after a row's timeline is replaced (e.g. a CS2 demo was parsed). Shared by forUser() views. */
  timelineListener: ((rec: PendingRecording) => void) | null = null

  constructor() {
    this.recordings = this.load()
  }

  setUserScope(userId: number | null, searchDirs: string[] = []): void {
    this.changeRevision++
    this.userId = userId
    if (!this.libraries.has(userId)) this.recordings = this.load(searchDirs)
    if (searchDirs.length) this.healMissingPaths(searchDirs)
  }

  /** Pin local work to its capture owner, even if the visible account changes. */
  forUser(userId: number | null): RecordingsStore {
    const scoped = Object.create(this) as RecordingsStore
    scoped.setUserScope(userId)
    return scoped
  }

  /** Persist the destination before releasing the guest catalogue. Media stays in place. */
  claimGuest(userId: number): number {
    const guest = this.forUser(null)
    const target = this.forUser(userId)
    const ids = new Set(target.recordings.map(item => item.id))
    const incoming = guest.recordings.filter(item => !ids.has(item.id))
    const writer = catalogueWriter(RecordingsStore.indexPathFor(userId))
    for (const rec of incoming) {
      // Load it now (login only, rare): the guest catalogue's cleanup removes its files.
      void rec.timeline
      // Re-home the timeline: its changes now belong to the target catalogue.
      installTimeline(rec, {}, () => this.timelineChanged(userId, rec.id))
      if (rowHasTimeline(rec)) writer.markTimelineDirty(rec.id)
    }
    target.recordings = [...incoming, ...target.recordings]
    target.persist()
    // Login only: the target must be on disk before the guest catalogue lets go (throws if not).
    catalogueWriter(target.filePath).flushSync({ throwOnError: true })
    guest.recordings = []
    guest.persist()
    catalogueWriter(guest.filePath).flushSync()
    return incoming.length
  }

  /**
   * Rewrite stale absolute paths after legacy → per-user migration (or folder moves).
   * Returns how many catalog rows were updated.
   */
  healMissingPaths(searchDirs: string[]): number {
    let healed = 0
    for (const rec of this.recordings) {
      if (!rec.path || rec.clipsOnly) continue
      if (fs.existsSync(rec.path)) continue
      const fixed = healRecordingPath(rec.path, searchDirs)
      if (!fixed) continue
      rec.path = fixed
      healed++
    }
    if (healed > 0) this.persist()
    return healed
  }

  private load(searchDirs: string[] = []): PendingRecording[] {
    const indexPath = this.filePath
    const userId = this.userId
    const writer = catalogueWriter(indexPath)
    // Another store instance in this process has unsaved changes for this file: write them first.
    if (writer.pending) writer.flushSync()
    try {
      // The index is small (no timelines); a legacy inline file is read once, then migrated.
      const raw = fs.readFileSync(indexPath, 'utf-8')
      const { rows: all, legacyInline } = parseCatalogue<PendingRecording>(
        indexPath,
        raw,
        (id) => this.timelineChanged(userId, id),
      )

      // Heal before pruning — migration can move files while JSON still points at
      // the old folder, which used to wipe pending matches from the dashboard.
      let healedAny = false
      if (searchDirs.length) {
        for (const r of all) {
          if (!r.path || r.clipsOnly || fs.existsSync(r.path)) continue
          const fixed = healRecordingPath(r.path, searchDirs)
          if (fixed) {
            r.path = fixed
            healedAny = true
          }
        }
      }

      const pruned = all.filter(r => {
        if (r.fileFinalizing) return true
        if (r.clipsOnly) return true
        if (r.path && fs.existsSync(r.path)) return true
        if (hasCloudRecording(r)) return true
        if (isFootageExpired(r)) return true
        if (r.analysed && r.pipelineStatus === 'analysing' && r.analysisId == null) return true
        return false
      })
      const deduped = this.dedupeSiblingRecordings(pruned)
      if (legacyInline) writer.markLegacyMigration(deduped)
      if (deduped.length !== all.length || healedAny || legacyInline) {
        writer.schedule(() => this.libraries.get(userId) ?? [])
      }
      // Expired matches keep their timeline on disk; it is read only when one is opened.
      this.timelineLoads.set(userId, loadTimelinesInBackground(deduped.filter(r => !isFootageExpired(r))))
      return deduped
    } catch {
      return []
    }
  }

  /** Debounced async write of this catalogue (index + changed timelines). Never blocks. */
  private persist(): void {
    this.changeRevision++
    const userId = this.userId
    catalogueWriter(this.filePath).schedule(() => this.libraries.get(userId) ?? [])
  }

  add(data: NewRecording, recordedAt = Date.now()): PendingRecording {
    let fileSizeBytes: number | undefined
    if (data.path && !data.clipsOnly) {
      try {
        fileSizeBytes = fs.statSync(data.path).size
      } catch { /* file might not be readable yet */ }
    }

    const recording: PendingRecording = {
      ...data,
      id: data.id && !this.getById(data.id) ? data.id : randomUUID(),
      matchId: data.matchId ?? data.timeline?.matchId?.trim() ?? null,
      recordedAt,
      analysed: false,
      pipelineStatus: data.pipelineStatus ?? 'pending',
      fileSizeBytes,
    }
    if (!recording.orphanedImport && recording.path && !recording.clipsOnly) {
      // The match flow registers its own file: drop an orphan import of it made while it saved.
      const stem = recordingStemKey(recording.path)
      this.recordings = this.recordings.filter(r =>
        !(r.path && !r.clipsOnly && isDisposableOrphanImport(r) && recordingStemKey(r.path) === stem))
    }
    const userId = this.userId
    installTimeline(recording, { value: data.timeline ?? null }, () => this.timelineChanged(userId, recording.id))
    if (recording.timeline) catalogueWriter(this.filePath).markTimelineDirty(recording.id)
    this.recordings.unshift(recording)
    if (this.userId != null && this.recordings.length > MAX_CATALOGUE_ROWS) {
      this.recordings = this.recordings.filter((rec, index) => index < MAX_CATALOGUE_ROWS || !canDropPastCap(rec))
    }
    this.persist()
    return recording
  }

  clearPendingClipBookmarks(id: string): void {
    const recording = this.recordings.find(item => item.id === id)
    if (!recording) return
    delete recording.pendingClipBookmarks
    this.persist()
  }

  markSavedOffline(id: string, savedOffline: boolean): void {
    const recording = this.recordings.find(item => item.id === id)
    if (!recording) return
    recording.savedOffline = savedOffline
    this.persist()
  }

  markFileFinalized(id: string): void {
    const recording = this.recordings.find(item => item.id === id)
    if (!recording) return
    delete recording.fileFinalizing
    try { recording.fileSizeBytes = fs.statSync(recording.path).size } catch { /* next probe will report missing */ }
    this.persist()
  }

  setSubmissionFocusAreas(id: string, areas: string[]): void {
    const recording = this.recordings.find(item => item.id === id)
    if (!recording) return
    recording.submissionFocusAreas = [...areas]
    this.persist()
  }

  prepareOrphanRecovery(
    id: string,
    input: {
      timeline: MatchData
      recordedAt: number
      riotName: string
      riotTag: string
    },
  ): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    rec.timeline = input.timeline
    rec.recordedAt = input.recordedAt
    rec.riotName = input.riotName
    rec.riotTag = input.riotTag
    rec.orphanedImport = true
    rec.orphanRecoveryError = null
    rec.pipelineStatus = undefined
    rec.uploadProgress = undefined
    this.persist()
    return true
  }

  setOrphanRecoveryError(id: string, error: string | null): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.orphanRecoveryError = error
    this.persist()
  }

  markArchived(id: string, archiveId: string): void {
    const rec = this.recordings.find(r => r.id === id)
    if (rec) {
      rec.cloudArchived = true
      rec.archiveId = archiveId
      rec.autoAnalyseRequested = undefined
      rec.manualAnalyseRequested = undefined
      rec.pipelineStatus = undefined
      rec.uploadProgress = undefined
      rec.lastAnalysisError = undefined
      rec.lastAnalysisErrorHint = undefined
      rec.lastFailureCode = undefined
      rec.lastAnalysisCreditRefunded = undefined
      rec.lastAnalysisFailureDiagnostics = undefined
      rec.analysisFailureNotifiedAt = undefined
      this.persist()
    }
  }

  markAnalysed(id: string, jobId: string, analysisId?: number): void {
    const rec = this.recordings.find(r => r.id === id)
    if (rec) {
      rec.analysed = true
      rec.jobId = jobId
      rec.manualAnalyseRequested = undefined
      rec.uploadProgress = undefined
      if (analysisId != null) {
        rec.analysisId = analysisId
        rec.pipelineStatus = undefined
        rec.analysisProgress = undefined
        rec.analysisStep = undefined
      } else {
        rec.pipelineStatus = 'analysing'
      }
      this.persist()
    }
  }

  setAnalysisId(id: string, analysisId: number): void {
    const rec = this.recordings.find(r => r.id === id)
    if (rec) {
      rec.analysisId = analysisId
      rec.pipelineStatus = undefined
      rec.analysisProgress = undefined
      rec.analysisStep = undefined
      rec.lastAnalysisError = undefined
      rec.lastAnalysisErrorHint = undefined
      rec.lastAnalysisCreditRefunded = undefined
      rec.lastAnalysisFailureDiagnostics = undefined
      this.persist()
    }
  }

  /** Clear in-flight upload/analysis UI state when a job finishes without a linked analysis id. */
  clearAnalysisPipeline(id: string): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.pipelineStatus = undefined
    rec.analysisProgress = undefined
    rec.analysisStep = undefined
    this.persist()
  }

  setAnalysisFailure(
    id: string,
    message: string,
    meta?: {
      hint?: string | null
      creditRefunded?: boolean
      failureCode?: string | null
      failureDiagnostics?: Record<string, unknown> | null
    },
  ): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.pipelineStatus = undefined
    rec.analysisProgress = undefined
    rec.analysisStep = undefined
    rec.pipelineDeferReason = undefined
    rec.pipelineArchiveOnly = undefined
    rec.uploadProgress = undefined
    rec.lastAnalysisError = message
    rec.lastAnalysisErrorHint = meta?.hint ?? null
    rec.lastFailureCode = meta?.failureCode ?? null
    rec.lastAnalysisCreditRefunded = meta?.creditRefunded ?? false
    rec.lastAnalysisFailureDiagnostics = meta?.failureDiagnostics ?? null
    rec.analysisFailureNotifiedAt = undefined
    // Keep jobId — cloud upload succeeded; needed for retry and support diagnostics.
    this.persist()
  }

  markExpiryWarned(id: string, stage: 'first' | 'final', at = Date.now()): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    if (stage === 'first') {
      rec.expiryWarnedAt = at
      rec.expiryFinalWarnedAt = undefined
    } else {
      rec.expiryFinalWarnedAt = at
    }
    this.persist()
  }

  markAnalysisFailureNotified(id: string): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.analysisFailureNotifiedAt = Date.now()
    this.persist()
  }

  clearAnalysisFailure(id: string): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec?.lastAnalysisError) return
    rec.lastAnalysisError = undefined
    rec.lastAnalysisErrorHint = undefined
    rec.lastFailureCode = undefined
    rec.lastAnalysisCreditRefunded = undefined
    rec.lastAnalysisFailureDiagnostics = undefined
    rec.analysisFailureNotifiedAt = undefined
    this.persist()
  }

  setPipelineDeferReason(id: string, reason: PipelineDeferReason): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.pipelineDeferReason = reason
    rec.pipelineStatus = 'pending'
    rec.uploadProgress = undefined
    this.persist()
  }

  /** Stores (or clears) the Deadlock cloud review job. Ignores malformed ids and non-Deadlock rows. */
  setDeadlockReviewJob(id: string, jobId: string | null): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec || rec.game !== 'deadlock') return false
    if (jobId !== null && !isDeadlockReviewJobId(jobId)) return false
    rec.deadlockReviewJobId = jobId ?? undefined
    this.persist()
    return true
  }

  /** CS2 only: link the demo analysis job uploaded for this recording. Ignores non-UUID ids. */
  setCs2DemoJob(id: string, jobId: string): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec || rec.game !== 'cs2' || !isCs2DemoJobId(jobId)) return false
    rec.cs2DemoJobId = jobId
    this.persist()
    return true
  }

  setCloudGameZero(id: string, ms: number): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec || rec.cloudGameZeroMs === ms) return
    rec.cloudGameZeroMs = ms
    this.persist()
  }

  /** CS2 only: remember which key the API counted this match under (first call wins). */
  markCs2FocusCounted(id: string, jobId: string | null): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec || rec.game !== 'cs2' || typeof rec.cs2FocusKeyJob === 'string') return false
    rec.cs2FocusKeyJob = isCs2DemoJobId(jobId) ? jobId : ''
    this.persist()
    return true
  }

  /** Deadlock only: store the resolved hero name (never a raw hero_N key). */
  setDeadlockHero(matchId: string, heroName: string): number {
    const name = heroName.trim()
    if (!name || name.length > 64 || /^hero_\d+$/.test(name)) return 0
    let n = 0
    for (const rec of this.recordings) {
      if (rec.game === 'deadlock' && rec.matchId === matchId && rec.agent !== name) { rec.agent = name; n++ }
    }
    if (n) this.persist()
    return n
  }

  /**
   * Store the real queue on a Deadlock match's recordings (from match metadata, after the match).
   * Only known queue ids are accepted; see DEADLOCK_RECORDING_MODES.
   */
  setDeadlockMode(matchId: string, mode: string): number {
    if (!(DEADLOCK_RECORDING_MODES as readonly string[]).includes(mode)) return 0
    let n = 0
    for (const rec of this.recordings) {
      if (rec.game === 'deadlock' && rec.matchId === matchId && rec.gameMode !== mode) {
        rec.gameMode = mode
        // Reassign (not mutate) so the timeline file is marked dirty and saved.
        const timeline = rec.timeline
        if (timeline) rec.timeline = { ...timeline, gameMode: mode }
        n++
      }
    }
    if (n) this.persist()
    return n
  }

  setManualAnalyseRequested(id: string, requested: boolean): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.manualAnalyseRequested = requested || undefined
    this.persist()
  }

  clearPipelineDeferReason(id: string): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec?.pipelineDeferReason) return
    rec.pipelineDeferReason = undefined
    this.persist()
  }

  setPipelineArchiveOnly(id: string, archiveOnly: boolean): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.pipelineArchiveOnly = archiveOnly
    rec.archiveStage = undefined
    rec.archiveProgress = undefined
    this.persist()
  }

  /** Transient cloud-save progress for list refreshes; the live ticks go out as an event. */
  setArchiveProgress(id: string, stage: 'preparing' | 'uploading', percent: number | null): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.archiveStage = stage
    rec.archiveProgress = percent
  }

  /** Recordings with an active upload or analysis pipeline (dashboard in-flight rows). */
  listInFlightPipelines(): PendingRecording[] {
    return this.recordings.filter(
      (r) => r.pipelineStatus === 'uploading' || r.pipelineStatus === 'analysing',
    )
  }

  /** Recordings with a job id that still look in-flight on the dashboard. */
  listStuckAnalysisJobs(): PendingRecording[] {
    return this.recordings.filter(r => {
      if (!r.jobId) return false
      if (r.lastAnalysisError) return false
      if (r.pipelineStatus === 'analysing' || r.pipelineStatus === 'uploading') return true
      return r.analysed && r.analysisId == null
    })
  }

  /**
   * Reset upload rows left mid-S3 after a crash (no active upload in this process).
   * Returns count reset so the dashboard shows Analyse/Save again.
   */
  resetInterruptedUploads(activeUploadIds: ReadonlySet<string> = new Set(), onReset?: (id: string) => void): number {
    let reset = 0
    for (const rec of this.recordings) {
      if (activeUploadIds.has(rec.id)) continue
      // A cloud save cut off by a crash or quit: show "Save to cloud" again.
      if (rec.pipelineArchiveOnly && rec.pipelineStatus !== 'uploading') {
        rec.pipelineArchiveOnly = undefined
        rec.archiveStage = undefined
        rec.archiveProgress = undefined
        reset++
        onReset?.(rec.id)
        continue
      }
      if (rec.pipelineStatus !== 'uploading') continue
      rec.pipelineStatus = 'pending'
      rec.uploadProgress = undefined
      reset++
      onReset?.(rec.id)
    }
    if (reset > 0) this.persist()
    return reset
  }

  setPipelineStatus(id: string, status: RecordingPipelineStatus): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    rec.pipelineStatus = status
    if (status === 'pending') {
      rec.uploadProgress = undefined
      rec.analysisProgress = undefined
      rec.analysisStep = undefined
    } else if (status === 'uploading') {
      rec.uploadProgress = rec.uploadProgress ?? 0
      rec.lastAnalysisError = undefined
      rec.lastAnalysisErrorHint = undefined
      rec.lastAnalysisCreditRefunded = undefined
      rec.pipelineDeferReason = undefined
    } else if (status === 'analysing') {
      rec.lastAnalysisError = undefined
      rec.lastAnalysisErrorHint = undefined
      rec.lastAnalysisCreditRefunded = undefined
      rec.pipelineDeferReason = undefined
      rec.pipelineArchiveOnly = undefined
    }
    this.persist()
  }

  setUploadProgress(id: string, progress: number): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    const percent = Math.min(100, Math.max(0, Math.round(progress)))
    if (rec.pipelineStatus === 'uploading' && rec.uploadProgress === percent) return
    rec.pipelineStatus = 'uploading'
    rec.uploadProgress = percent
    // Transient UI state. Durable pipeline transitions already persist separately.
  }

  setAnalysisProgress(id: string, progress: number, step: string | null): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return
    const percent = Math.min(100, Math.max(0, Math.round(progress)))
    if (rec.pipelineStatus === 'analysing' && rec.analysisProgress === percent && rec.analysisStep === step) return
    rec.pipelineStatus = 'analysing'
    rec.analysisProgress = percent
    rec.analysisStep = step
  }

  updateClipOnlyMeta(
    id: string,
    patch: { clipCount?: number; timeline?: MatchData | null },
  ): void {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec?.clipsOnly) return
    if (patch.clipCount != null) rec.clipCount = patch.clipCount
    if (patch.timeline !== undefined) rec.timeline = patch.timeline
    this.persist()
  }

  findRecentClipOnly(opts: {
    matchId: string | null
    agent: string | null
    withinMs: number
  }): PendingRecording | undefined {
    const cutoff = Date.now() - opts.withinMs
    return this.recordings.find(r => {
      if (!r.clipsOnly || r.recordedAt < cutoff) return false
      if (opts.matchId && r.matchId === opts.matchId) return true
      if (opts.agent && r.agent === opts.agent && !opts.matchId) return true
      return false
    })
  }

  getAnalysisId(id: string): number | null {
    return this.recordings.find(r => r.id === id)?.analysisId ?? null
  }

  getById(id: string): PendingRecording | undefined {
    return this.recordings.find(r => r.id === id)
  }

  /** The recording of a match in this catalogue (clips-only sessions included), or null. */
  getByMatch(game: string, matchId: string | null | undefined): PendingRecording | null {
    return recordingForMatch(this.recordings, game, matchId)
  }

  getByJobId(jobId: string): PendingRecording | undefined {
    return this.recordings.find(r => r.jobId === jobId)
  }

  getByAnalysisId(analysisId: number): PendingRecording | undefined {
    return this.recordings.find(r => r.analysisId === analysisId)
  }

  /** Local file path for a desktop upload job, if the recording still exists on disk. */
  getPathByJobId(jobId: string): string | null {
    const recording = this.recordings.find(r => r.jobId === jobId && r.path && fs.existsSync(r.path))
    return recording?.path ?? null
  }

  /** Match timeline captured for a desktop analysis job (for clip coaching context). */
  getTimelineByJobId(jobId: string): MatchData | null {
    return this.recordings.find((r) => r.jobId === jobId)?.timeline ?? null
  }

  updateTimeline(id: string, timeline: MatchData): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    // The GSI live record exists only from the match itself; a demo timeline replacing it must not
    // erase it (3 Nov: the Dust2 demo sync dropped cs2Live, so demo→video sync had nothing to use).
    const previousLive = rec.timeline?.cs2Live
    if (previousLive && !timeline.cs2Live && timeline.game === 'cs2') timeline.cs2Live = previousLive
    rec.timeline = timeline
    // Late MatchDetails enrich fills timeline.agent/map first — keep card fields in sync.
    const agent = timeline.agent?.trim()
      || timeline.finalStats?.agent?.trim()
      || null
    if (agent) rec.agent = agent
    if (timeline.map?.trim()) rec.map = timeline.map.trim()
    // Deadlock timelines carry the COMPETITIVE placeholder; never let it undo a queue read from match metadata.
    if (rec.game === 'deadlock' && timeline.gameMode?.trim() === 'COMPETITIVE'
      && (DEADLOCK_RECORDING_MODES as readonly string[]).includes(rec.gameMode)) {
      timeline.gameMode = rec.gameMode
    }
    if (timeline.gameMode?.trim()) rec.gameMode = timeline.gameMode.trim()
    if (rec.game === 'cs2') timeline.matchId = keepCs2MatchKey(rec.matchId, timeline.matchId)
    if (timeline.matchId?.trim()) rec.matchId = timeline.matchId.trim()
    if (timeline.playerName?.trim()) rec.riotName = timeline.playerName.trim()
    if (timeline.playerTag?.trim()) rec.riotTag = timeline.playerTag.trim()
    this.persist()
    try { this.timelineListener?.(rec) } catch { /* a listener never breaks a save */ }
    return true
  }

  /** Sessions visible on the dashboard: pending locals, in-flight upload/analysis, clip-only stubs. */
  getPending(linkedRiot?: LinkedRiotId | null): PendingRecording[] {
    return this.recordings.filter(r => {
      if (!matchesLinkedAccount(r, linkedRiot)) return false

      if (r.fileFinalizing) return true

      if (r.clipsOnly) return true

      if (r.analysed) {
        if (r.analysisId != null) return false
        // In-flight or failed — VOD may be on S3 via jobId.
        if (r.jobId) return true
        return r.pipelineStatus === 'analysing' || r.pipelineStatus === 'uploading'
      }

      const hasLocal = r.path ? fs.existsSync(r.path) : false
      const hasCloud = hasCloudRecording(r)
      if (!hasLocal && !hasCloud) return false
      return true
    })
  }

  /**
   * Full VOD library for the Recordings tab — every non-clip recording for the
   * current UpForge user (local, cloud-archived, or analysed), newest first.
   * Valorant rows additionally respect the selected Valorant account. Unlike
   * getPending() this keeps analysed matches so users can browse their whole
   * history, not just the two actionable cards on the dashboard.
   */
  /**
   * Like getAll(), but Valorant rows from ANY of the user's linked Riot accounts (main + alts).
   * Rows from Riot IDs the user hasn't linked (e.g. someone else on a shared PC) stay hidden.
   */
  getAllLinked(linked: ReadonlyArray<LinkedRiotId>): PendingRecording[] {
    if (linked.length === 0) return this.getAll(null)
    return this.recordings
      .filter(r => !r.clipsOnly && (r.game !== 'valorant' || linked.some(l => matchesLinkedAccount(r, l))))
      .filter(r => {
        const hasLocal = r.path ? fs.existsSync(r.path) : false
        return hasLocal || hasCloudRecording(r) || r.analysisId != null || Boolean(r.jobId) || isFootageExpired(r)
      })
      .slice()
      .sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0))
  }

  getAll(linkedRiot?: LinkedRiotId | null): PendingRecording[] {
    return this.recordings
      .filter(r => !r.clipsOnly && matchesLinkedAccount(r, linkedRiot))
      .filter(r => {
        const hasLocal = r.path ? fs.existsSync(r.path) : false
        return hasLocal || hasCloudRecording(r) || r.analysisId != null || Boolean(r.jobId) || isFootageExpired(r)
      })
      .slice()
      .sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0))
  }

  /**
   * CS2 matches this PC knows, newest first: everything getAll() lists plus the stats-only rows
   * read from Steam (clipOnlyReason 'demo_import', no file). getAll() hides those rows (no path,
   * clipsOnly), so the starting report and the Steam import must read CS2 matches from here, or the
   * imported matches are never counted and the same demos are downloaded again on every run.
   */
  getCs2Matches(): PendingRecording[] {
    const listed = new Set(this.getAll().map(r => r.id))
    return this.recordings
      .filter(r => r.game === 'cs2' && (listed.has(r.id) || r.clipOnlyReason === 'demo_import'))
      .slice()
      .sort((a, b) => (b.recordedAt ?? 0) - (a.recordedAt ?? 0))
  }

  /** Recordings on cloud (analysed or archive-only) that still have a local file. */
  getCloudBackedLocal(linkedRiot?: LinkedRiotId | null): PendingRecording[] {
    return this.recordings.filter(r => {
      if (r.clipsOnly) return false
      if (!hasCloudRecording(r) || !r.path || !fs.existsSync(r.path)) return false
      return matchesLinkedAccount(r, linkedRiot)
    })
  }

  getKnownPaths(): Set<string> {
    const paths = new Set<string>()
    for (const recording of this.recordings) {
      if (!recording.path) continue
      for (const variant of recordingPathVariants(recording.path)) {
        paths.add(path.normalize(variant))
      }
    }
    return paths
  }

  /** Point a pending recording at the compressed file after upload prep. */
  updatePath(id: string, newPath: string): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    rec.path = newPath
    try {
      rec.fileSizeBytes = fs.statSync(newPath).size
    } catch { /* ignore */ }
    this.persist()
    return true
  }

  /** Drop the local file path after deleting cloud-backed locals; keep the catalog row. */
  clearLocalPath(id: string): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    rec.path = ''
    delete rec.fileSizeBytes
    this.persist()
    return true
  }

  /** The video was deleted by the warned expiry: keep the match row, its id, timing and timeline. */
  expireFootage(id: string, at = Date.now()): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    rec.path = ''
    delete rec.fileSizeBytes
    delete rec.expiryWarnedAt
    delete rec.expiryFinalWarnedAt
    rec.pipelineStatus = undefined
    rec.matchId ??= rowTimelineSummary(rec)?.matchId ?? null
    rec.footageExpiredAt = at
    this.persist()
    return true
  }

  setMatchStatsSyncPaused(id: string, paused: boolean): boolean {
    const rec = this.recordings.find(r => r.id === id)
    if (!rec) return false
    if (paused) rec.matchStatsSyncPaused = true
    else delete rec.matchStatsSyncPaused
    this.persist()
    return true
  }

  private dedupeSiblingRecordings(all: PendingRecording[]): PendingRecording[] {
    const groups = new Map<string, PendingRecording[]>()
    for (const recording of all) {
      const key = recording.clipsOnly || !recording.path
        ? `clips-only:${recording.id}`
        : recordingStemKey(recording.path)
      const group = groups.get(key) ?? []
      group.push(recording)
      groups.set(key, group)
    }

    const kept: PendingRecording[] = []
    for (const group of groups.values()) {
      if (group.length === 1) {
        kept.push(group[0]!)
        continue
      }
      kept.push(group.reduce(preferRecordingEntry))
    }
    return kept
  }

  remove(id: string): void {
    this.recordings = this.recordings.filter(r => r.id !== id)
    this.persist()
  }
}

export { isLocalOnlyRecording, hasCloudRecording, isFootageExpired }
