/**
 * "Watch this moment": finds the footage of one moment of a match, this PC first (nothing is uploaded),
 * then the cloud copy; and, separately, the moment in the 2D replay, which may need a download.
 */
import type { IpcMain, IpcMainInvokeEvent } from 'electron'
import type { AuthManager } from '../auth-manager'
import type { ClipStore } from '../clip-store'
import { findMomentFootage, momentInReplay, parseMomentRequest, type MomentFootage, type MomentReplay } from '../match-moment'
import { isLikelyBrowserPlayableLocal, resolveLocalRecordingFile } from '../recording-playback'
import type { RecordingsStore } from '../recordings-store'
import { isTrustedRendererUrl } from '../renderer-trust'
import { recomputeTimelineVideoOffsets } from '../riot-local-api'
import { fetchViewerReplay } from '../valorant-replay-viewer'
import type { CompactReplay } from '../../../src/lib/replay-viewer'

export function setupMatchMomentHandlers(ipcMain: IpcMain, auth: AuthManager, recordings: RecordingsStore, clips: ClipStore): void {
  const trusted = (e: IpcMainInvokeEvent) => !!e.senderFrame && isTrustedRendererUrl(e.senderFrame.url)

  ipcMain.handle('moments:footage', async (event: IpcMainInvokeEvent, raw: unknown): Promise<MomentFootage[]> => {
    const req = parseMomentRequest(raw)
    if (!req || !trusted(event)) return []
    await recordings.timelinesReady()
    return findMomentFootage(req, {
      recording: (game, matchId) => recordings.getByMatch(game, matchId),
      clips: () => clips.getAll(),
      localFile: (path) => {
        const file = resolveLocalRecordingFile(path)
        return file && isLikelyBrowserPlayableLocal(file) ? file : null
      },
      recomputeVideoTimes: recomputeTimelineVideoOffsets,
      get: auth.isAuthenticated() ? (url, config) => auth.getApi().get(url, config) : null,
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
