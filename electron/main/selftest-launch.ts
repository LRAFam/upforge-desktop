/**
 * "launch" self-test: opens the real main window (preload + renderer bundle) in a packaged build
 * and passes once it has finished loading with no crash. Run by CI on Windows:
 *
 *   UPFORGE_SELFTEST=1 UpForge.exe --selftest=launch
 *
 * Like every self-test it needs both the env var and the flag (selftest-request.ts), and index.ts
 * then skips startApp: no OBS, network sign-in, auto-update, tray, hotkeys or game detection.
 * This file is pure (no electron import) so the pass/fail rules are unit-tested.
 */

/** Give up after this long: a hung or dialog-blocked start fails instead of hanging CI. */
export const LAUNCH_SELFTEST_TIMEOUT_MS = 90_000
/** After the page loads, keep watching this long for a late crash before passing. */
export const LAUNCH_SELFTEST_SETTLE_MS = 3_000

export interface LaunchSelftestState {
  /** Main window fired did-finish-load. */
  loaded: boolean
  /** did-fail-load (e.g. renderer bundle missing from the package). */
  loadFailed: string | null
  /** Renderer process gone (crash, OOM, killed). */
  rendererGone: string | null
  /** Preload script threw. */
  preloadError: string | null
  /** Uncaught exception / unhandled rejection in the main process. */
  mainError: string | null
  /** Renderer console errors (reported, not failed on: IPC handlers are not set up here). */
  consoleErrors: number
  timedOut: boolean
}

export function initialLaunchSelftestState(): LaunchSelftestState {
  return { loaded: false, loadFailed: null, rendererGone: null, preloadError: null, mainError: null, consoleErrors: 0, timedOut: false }
}

export interface LaunchSelftestResult {
  selftest: 'launch'
  ok: boolean
  /** Process exit code: 0 pass, 1 fail. */
  code: 0 | 1
  loaded: boolean
  consoleErrors: number
  ms: number
  error?: string
}

/** The first failure wins; otherwise pass only once the window has loaded. */
export function evaluateLaunchSelftest(state: LaunchSelftestState, ms: number): LaunchSelftestResult {
  const error = state.mainError ? `main process error: ${state.mainError}`
    : state.preloadError ? `preload error: ${state.preloadError}`
    : state.rendererGone ? `renderer gone: ${state.rendererGone}`
    : state.loadFailed ? `page failed to load: ${state.loadFailed}`
    : !state.loaded ? (state.timedOut ? `main window did not finish loading within ${Math.round(LAUNCH_SELFTEST_TIMEOUT_MS / 1000)} s` : 'main window did not load')
    : null
  return {
    selftest: 'launch',
    ok: error === null,
    code: error === null ? 0 : 1,
    loaded: state.loaded,
    consoleErrors: state.consoleErrors,
    ms,
    ...(error ? { error } : {}),
  }
}

/** True once the run can stop: a failure, a timeout, or loaded and settled. */
export function launchSelftestDone(state: LaunchSelftestState, settled: boolean): boolean {
  if (state.mainError || state.preloadError || state.rendererGone || state.loadFailed || state.timedOut) return true
  return state.loaded && settled
}
