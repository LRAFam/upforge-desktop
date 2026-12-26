/**
 * "Watch this moment": finds the footage of one moment of a match, this PC first (nothing is uploaded),
 * then the cloud copy; and, separately, the moment in the 2D replay, which may need a download.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import type { ClipStore } from '../clip-store'
import { clipInFullMatch, findMomentFootage, momentInReplay, parseMomentRequest, type MomentFootage, type MomentReplay } from '../match-moment'
import { fetchArchivePlaybackUrl, isLikelyBrowserPlayableLocal, resolveLocalRecordingFile } from '../recording-playback'
import type { RecordingsStore } from '../recordings-store'
import { isTrustedRendererUrl } from '../renderer-trust'
import { recomputeTimelineVideoOffsets } from '../riot-local-api'
import { fetchViewerReplay } from '../valorant-replay-viewer'
import type { CompactReplay } from '../../../src/lib/replay-viewer'

export function setupMatchMomentHandlers(ipcMain: IpcMain, auth: AuthManager, recordings: RecordingsStore, clips: ClipStore): void {
  const trusted = (e: IpcMainInvokeEvent) => !!e.senderFrame && isTrustedRendererUrl(e.senderFrame.url)

  const shared = () => ({
    recording: (game: string, matchId: string) => recordings.getByMatch(game, matchId),
    localFile: (path: string | null | undefined) => {
      const file = resolveLocalRecordingFile(path)
      return file && isLikelyBrowserPlayableLocal(file) ? file : null
    },
    recomputeVideoTimes: recomputeTimelineVideoOffsets,
    get: auth.isAuthenticated() ? (url: string, config?: { params?: Record<string, string | number> }) => auth.getApi().get(url, config) : null,
  })

  ipcMain.handle('moments:footage', async (event: IpcMainInvokeEvent, raw: unknown): Promise<MomentFootage[]> => {
    const req = parseMomentRequest(raw)
    if (!req || !trusted(event)) return []
    await recordings.timelinesReady()
    return findMomentFootage(req, { ...shared(), clips: () => clips.getAll() })
  })

  // "Watch from here in the full match": a clip on this PC by its id, or a cloud clip by its number.
  ipcMain.handle('moments:clip-source', async (event: IpcMainInvokeEvent, raw: unknown): Promise<MomentFootage | null> => {
    const { id, apiClipId } = (raw && typeof raw === 'object' ? raw : {}) as { id?: unknown; apiClipId?: unknown }
    if (typeof id !== 'string' || !trusted(event)) return null
    await recordings.timelinesReady()
    const cloudId = typeof apiClipId === 'number' && Number.isSafeInteger(apiClipId) && apiClipId > 0 ? apiClipId : null
    const clip = clips.getById(id) ?? (cloudId ? { apiClipId: cloudId, game: null, matchId: null, round: null, clipStartMs: null, momentOffsetMs: null, durationSeconds: 0 } : null)
    return clip && clipInFullMatch(clip, {
      ...shared(),
      recordingById: (uid) => recordings.getById(uid) ?? null,
      archiveUrl: (archiveId) => fetchArchivePlaybackUrl(auth, archiveId),
    })
  })

  ipcMain.handle('moments:replay', async (event: IpcMainInvokeEvent, raw: unknown): Promise<MomentReplay | null> => {
    const req = parseMomentRequest(raw)
    if (!req || req.game !== 'valorant' || !trusted(event)) return null
    const res = await fetchViewerReplay(req.matchId, auth.getToken())
    if (!res.ok) return null
    await recordings.timelinesReady()
    return momentInReplay(res.compact as CompactReplay, req, recordings.getByMatch(req.game, req.matchId)?.timeline?.puuid ?? null)
  })
}
