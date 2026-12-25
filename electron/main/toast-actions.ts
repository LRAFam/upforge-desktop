import type { BrowserWindow } from 'electron'
import type { AppNotificationOptions } from './app-notifications'

/** A renderer route, as `app:navigate` takes it. */
export type ToastRoute = string | { path: string; query?: Record<string, string> }

export const RECORDING_SETTINGS_ROUTE = '/settings?tab=recording'

/**
 * Bring the main window up and open `route` in it. A window that is still loading (just created from
 * the tray) gets the route once it has loaded, so the click is never lost.
 */
export function openMainWindowAt(deps: { focus: () => void; window: () => BrowserWindow | null }, route: ToastRoute): void {
  deps.focus()
  const win = deps.window()
  if (!win || win.isDestroyed()) return
  const send = () => { if (!win.isDestroyed()) win.webContents.send('app:navigate', route) }
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send)
  else send()
}

/**
 * "No report for that match" toasts: open the app's own starting report (already signed in). The web
 * page opens only when there is no main window to show it in.
 */
export function openReportFallback(
  deps: { focus: () => void; window: () => BrowserWindow | null; openExternal: (url: string) => void },
  fallback: { route: ToastRoute; url: string },
): void {
  deps.focus()
  const win = deps.window()
  if (!win || win.isDestroyed()) { deps.openExternal(fallback.url); return }
  openMainWindowAt({ focus: () => {}, window: () => win }, fallback.route)
}

type ToastBase = Pick<AppNotificationOptions, 'title' | 'body' | 'silent' | 'deferWhileRecording'>

/**
 * "Match recorded": the body opens the match, and when it is ready for coaching an **Analyse now**
 * button starts the analysis there (the same Analyse action as in Matches, with its usual checks).
 */
export function matchRecordedToast(
  base: ToastBase,
  opts: { recordingId: string | null; canAnalyse: boolean; open: (route: ToastRoute) => void },
): AppNotificationOptions {
  const { recordingId, open } = opts
  if (!recordingId) return { ...base, onClick: () => open('/recordings') }
  const matchRoute = { path: '/history', query: { recording: recordingId } }
  return {
    ...base,
    onClick: () => open(matchRoute),
    ...(opts.canAnalyse
      ? { actions: ['Analyse now'], onAction: () => open({ path: '/history', query: { recording: recordingId, analyse: '1' } }) }
      : {}),
  }
}

/**
 * OBS toasts: **Launch OBS** runs the normal launch / connect routine; if that fails, or the body is
 * clicked, Settings → Recording opens.
 */
export function obsToast(
  base: ToastBase,
  opts: { launchObs: () => Promise<boolean>; open: (route: ToastRoute) => void },
): AppNotificationOptions {
  return {
    ...base,
    onClick: () => opts.open(RECORDING_SETTINGS_ROUTE),
    actions: ['Launch OBS'],
    onAction: () => {
      void opts.launchObs()
        .catch(() => false)
        .then((ok) => { if (!ok) opts.open(RECORDING_SETTINGS_ROUTE) })
    },
  }
}

/** Expiring recordings / full folder: the body opens Matches on the recordings kept on this PC. */
export function localRecordingsToast(base: ToastBase, open: (route: ToastRoute) => void): AppNotificationOptions {
  return { ...base, onClick: () => open({ path: '/recordings', query: { status: 'local' } }) }
}
