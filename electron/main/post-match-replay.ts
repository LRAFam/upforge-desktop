import type { BrowserWindow } from 'electron'
import log from 'electron-log'
import { buildTimelineFromDemo } from './demo-timeline'
import { pollDemoJob } from './demo-job-poll'
import { findLatestReplay, type SourceGame } from './source-replay-finder'
import { SourceReplayUploader } from './source-replay-uploader'
import { ReplayTooLargeError, UpgradeRequiredError } from './errors'
import type { AuthManager } from './auth-manager'
import type { MatchData } from './riot-types'

export interface ReplayUploadMeta {
  matchId?: number | null
  /** Desktop recording of this match, so the replay and the video group together. */
  recordingUid?: string | null
  matchStartedAt?: number | null
  heroId?: number | null
  /** 'auto' when no one tapped Analyse: the API refuses it for a known non-ranked Deadlock queue. */
  trigger?: 'auto' | 'manual'
  /** Deadlock queue from match metadata (ranked · standard · street_brawl · other) when known. */
  queue?: string | null
}

export interface PostMatchReplayContext {
  game: SourceGame
  matchSessionStart: number
  matchStartTime: number | null
  recordingStartTime: number
  gsiMap: string | null
  customReplayDir?: string
  localPlayerName?: string | null
}

function sendToWindow(win: BrowserWindow, channel: string, payload?: unknown): void {
  const deliver = () => {
    try {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    } catch { /* destroyed */ }
  }
  if (win.isDestroyed()) return
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', deliver)
  } else {
    deliver()
  }
}

/** Find replay on disk and parse into MatchData for clips and VOD review. */
export async function buildTimelineFromReplay(
  ctx: PostMatchReplayContext,
  options?: import('./source-replay-finder').FindLatestReplayOptions,
): Promise<{ timeline: MatchData | null; demoPath: string | null }> {
  // File modification time cannot establish which CS2 match a demo belongs to.
  // CS2 auto-attachment resolves the exact file through Steam match identity;
  // local-only demos remain available through the manual picker.
  if (ctx.game === 'cs2') return { timeline: null, demoPath: null }

  const demoResult = await findLatestReplay(
    ctx.game,
    ctx.matchSessionStart,
    ctx.customReplayDir,
    options,
  )

  if (!demoResult.found || !demoResult.demoPath) {
    log.info(`[Replay] No ${ctx.game} replay found`)
    return { timeline: null, demoPath: null }
  }

  const timeline = await buildTimelineFromDemo({
    game: ctx.game,
    demoPath: demoResult.demoPath,
    map: ctx.gsiMap,
    matchStartTime: ctx.matchStartTime,
    recordingStartTime: ctx.recordingStartTime,
    localPlayerName: ctx.localPlayerName,
  })

  return { timeline, demoPath: demoResult.demoPath }
}

/** Upload replay for cloud analysis (non-blocking). */
export async function uploadReplayInBackground(
  game: SourceGame,
  demoPath: string,
  auth: AuthManager,
  notifyWindow: BrowserWindow | null,
  meta?: ReplayUploadMeta,
  /** Called once the cloud job exists (the credit is spent), so callers can link it to the recording. */
  onJobId?: (jobId: string) => void,
): Promise<{ jobId?: string; status: string }> {
  const send = (channel: string, payload?: unknown) => {
    if (notifyWindow && !notifyWindow.isDestroyed()) {
      sendToWindow(notifyWindow, channel, payload)
    }
  }

  try {
    log.info(`[Replay] ${game} replay found: ${demoPath} — uploading`)
    send('post-game:demo-status', { status: 'uploading', path: demoPath })

    const uploader = new SourceReplayUploader(auth)
    const user = auth.getUser()
    const steamId = user?.deadlock_account_id != null
      ? String(BigInt(user.deadlock_account_id) + BigInt('76561197960265728'))
      : null
    const { jobId } = await uploader.upload({
      game,
      demoPath,
      steamId: game === 'deadlock' ? steamId : null,
      matchId: meta?.matchId ?? null,
      recordingUid: meta?.recordingUid ?? null,
      matchStartedAt: meta?.matchStartedAt ?? null,
      heroId: meta?.heroId ?? null,
      trigger: meta?.trigger,
      queue: meta?.queue ?? null,
      onProgress: (pct) => send('post-game:demo-progress', pct),
    })

    send('post-game:demo-status', { status: 'analysing', jobId })
    try { onJobId?.(jobId) } catch (linkErr) { log.warn(`[Replay] ${game} could not link job to recording:`, linkErr) }

    const result = await pollDemoJob({
      poll: () => uploader.pollStatus(game, jobId),
      onPollError: (pollErr) => log.warn(`[Replay] ${game} poll error (non-fatal):`, pollErr),
    })
    if (result.status === 'completed') {
      send('post-game:demo-status', { status: 'complete', jobId })
      return { jobId, status: 'completed' }
    }
    if (result.status === 'failed') {
      send('post-game:demo-status', { status: 'error', error: result.error ?? 'Analysis failed' })
      return { jobId, status: 'failed' }
    }

    // The API may still finish the job (retries); the result shows up on the match when it does.
    log.warn(`[Replay] ${game} poll timed out — jobId=${jobId}`)
    send('post-game:demo-status', { status: 'still_analysing', jobId })
    return { jobId, status: 'timeout' }
  } catch (err) {
    log.warn(`[Replay] ${game} upload flow error:`, err)
    if (err instanceof UpgradeRequiredError) {
      send('post-game:demo-status', { status: 'error', error: err.message, needsUpgrade: true, upgradeUrl: err.upgradeUrl })
      return { status: 'error' }
    }
    if (err instanceof ReplayTooLargeError) {
      send('post-game:demo-status', { status: 'error', error: err.message })
      return { status: 'error' }
    }
    send('post-game:demo-status', { status: 'error', error: 'Replay upload failed' })
    return { status: 'error' }
  }
}

/** Upload a replay when VOD recording failed or was skipped — demo-only coaching path. */
export async function tryAutoUploadSourceReplay(opts: {
  game: SourceGame
  demoPath: string | null
  matchSessionStart: number
  auth: AuthManager
  notifyWindow: BrowserWindow | null
  customReplayDir?: string
  meta?: ReplayUploadMeta
  onJobId?: (jobId: string) => void
  /** Called only when a replay file was found and the upload is about to start. */
  onUploadStarting?: (demoPath: string) => void
}): Promise<boolean> {
  let demoPath = opts.demoPath
  // CS2 has no local auto-saved replay to search for; the player attaches the demo by hand.
  if (!demoPath && opts.game === 'cs2') return false
  if (!demoPath) {
    const found = await findLatestReplay(opts.game, opts.matchSessionStart, opts.customReplayDir)
    demoPath = found.demoPath
  }
  if (!demoPath) return false
  opts.onUploadStarting?.(demoPath)
  const meta = opts.meta ?? (opts.game === 'deadlock'
    ? { matchStartedAt: Math.floor(opts.matchSessionStart / 1000) }
    : undefined)
  await uploadReplayInBackground(opts.game, demoPath, opts.auth, opts.notifyWindow, meta, opts.onJobId)
  return true
}
