import { getCurrentInstance, onBeforeUnmount, ref } from 'vue'

type BrowserAuthApi = Pick<Window['api']['auth'], 'startBrowserLogin' | 'waitBrowserLogin' | 'cancelBrowserLogin'>

export interface BrowserSignInDeps {
  /** Defaults to window.api.auth. */
  api?: () => BrowserAuthApi | undefined
  /** Runs after the app is signed in (the browser approved). */
  onSignedIn: () => Promise<void> | void
  /** Plain message for the screen; '' clears it. */
  onError: (message: string) => void
  /**
   * "Create account" could not start the browser flow (offline, API too old…): open plain web sign-up
   * instead, so the button always does something.
   */
  onSignUpFallback?: () => Promise<void> | void
}

/**
 * "Sign in with your browser" (no password in the app), shared by setup step 1 and the sign-in screen.
 * `start()` opens the approval page; `start({ signUp: true })` ("Create account") opens web sign-up
 * with the same request, and the web brings the new player to the approval page after verifying.
 * Either way the app is already waiting and signs itself in.
 */
export function useBrowserSignIn(deps: BrowserSignInDeps) {
  const api = deps.api ?? (() => (typeof window === 'undefined' ? undefined : window.api?.auth))
  /** The code the player should also see in the browser; '' when not waiting. */
  const browserCode = ref('')
  const browserBusy = ref(false)
  /** The wait in progress came from "Create account". */
  const browserSignUp = ref(false)

  async function start(opts: { signUp?: boolean } = {}): Promise<void> {
    if (browserBusy.value) return
    const auth = api()
    const signUp = opts.signUp === true
    if (!auth?.startBrowserLogin) {
      if (signUp) await deps.onSignUpFallback?.()
      return
    }
    browserBusy.value = true
    browserSignUp.value = signUp
    deps.onError('')
    try {
      const started = await auth.startBrowserLogin(signUp ? { signUp: true } : undefined)
      if (!started.ok || !started.userCode) {
        if (signUp && deps.onSignUpFallback) await deps.onSignUpFallback()
        else deps.onError(started.error || 'Could not start browser sign-in.')
        return
      }
      browserCode.value = started.userCode
      const result = await auth.waitBrowserLogin()
      if (result.ok) {
        browserCode.value = ''
        await deps.onSignedIn()
      } else if (result.reason !== 'cancelled') {
        deps.onError(result.error || 'Browser sign-in failed.')
      }
    } catch (e) {
      deps.onError(`Error: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      browserCode.value = ''
      browserBusy.value = false
      browserSignUp.value = false
    }
  }

  function cancel(): void {
    void api()?.cancelBrowserLogin()
  }

  if (getCurrentInstance()) {
    onBeforeUnmount(() => {
      if (browserBusy.value) cancel()
    })
  }

  return { browserCode, browserBusy, browserSignUp, start, cancel }
}
