/**
 * First-run recording setup copy: OBS install progress and the CS2 restart ask.
 * Pure helpers so the wording and the maths are tested outside the Vue view.
 */

export interface ObsInstallProgressEvent {
  phase: 'downloading' | 'installing'
  percent: number | null
}

/** The OBS install stops waiting after this long (matches WINGET_TIMEOUT_MS in obs-installer.ts). */
export const OBS_INSTALL_LIMIT_MS = 10 * 60_000

function clock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** Accept only well-formed progress events from the main process. */
export function readObsInstallProgress(value: unknown): ObsInstallProgressEvent | null {
  if (!value || typeof value !== 'object') return null
  const v = value as { phase?: unknown; percent?: unknown }
  if (v.phase !== 'downloading' && v.phase !== 'installing') return null
  const percent = typeof v.percent === 'number' && Number.isFinite(v.percent)
    ? Math.max(0, Math.min(100, Math.round(v.percent)))
    : null
  return { phase: v.phase, percent }
}

/**
 * One line under the progress bar. Always shows elapsed time, because winget does not always
 * report a percentage: the player should never stare at a frozen screen.
 */
export function obsInstallProgressLine(progress: ObsInstallProgressEvent | null, elapsedMs: number): string {
  const elapsed = clock(elapsedMs)
  if (progress?.phase === 'installing') return `Installing OBS · ${elapsed}. Almost done.`
  if (progress?.phase === 'downloading' && progress.percent != null) {
    return `Downloading OBS · ${progress.percent}% · ${elapsed}`
  }
  return `Downloading OBS · ${elapsed} · can take up to ${Math.round(OBS_INSTALL_LIMIT_MS / 60_000)} minutes on a slow connection`
}

/** Value for the progress bar, or null for a moving (indeterminate) bar. */
export function obsInstallProgressValue(progress: ObsInstallProgressEvent | null): number | null {
  if (progress?.phase === 'downloading' && progress.percent != null) return progress.percent
  return null
}

/**
 * CS2 reads UpForge's match-detection file only when it starts. A CS2 already open during setup
 * would miss the first match, so setup asks for one restart up front.
 */
export const CS2_RESTART_ASK = 'If CS2 is open, close it and start it again before you queue. CS2 only loads UpForge’s match file when it starts, so this makes sure your first match is recorded.'

/** Notification when CS2 is running but has not loaded the match file yet. */
export const CS2_RESTART_NOTICE = 'Restart CS2 once before you queue so UpForge can record your match. CS2 only loads UpForge’s match file when it starts.'

/**
 * Should UpForge ask for the CS2 restart now? Yes when the file just changed while CS2 runs, or when
 * CS2 has been open a little while without sending anything (it is still on the old file).
 * Asked once per CS2 session, before any match.
 */
export function shouldAskCs2Restart(opts: {
  cfgChangedWhileRunning: boolean
  everReceivedGsi: boolean
  msSinceDetected: number
  alreadyAsked: boolean
}): boolean {
  if (opts.alreadyAsked || opts.everReceivedGsi) return false
  return opts.cfgChangedWhileRunning || opts.msSinceDetected >= CS2_SILENT_ASK_AFTER_MS
}

/**
 * CS2 sends an update every few seconds once it has loaded the file (heartbeat 5 s). 45 s of silence
 * after the process appears (slow PCs take a while to reach the menu) means it has not.
 */
export const CS2_SILENT_ASK_AFTER_MS = 45_000

/** Short display of the recordings folder for the setup screen (keeps the end of long paths). */
export function shortFolderLabel(folder: string, max = 48): string {
  const clean = folder.trim()
  if (clean.length <= max) return clean
  return `…${clean.slice(clean.length - (max - 1))}`
}
