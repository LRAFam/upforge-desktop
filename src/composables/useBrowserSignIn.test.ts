import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { useBrowserSignIn } from './useBrowserSignIn'

function fakeApi(over: Partial<Record<'start' | 'wait', unknown>> = {}) {
  return {
    startBrowserLogin: vi.fn(async () => (over.start ?? { ok: true, userCode: 'ABCD-EFGH' }) as { ok: boolean; userCode?: string; error?: string }),
    waitBrowserLogin: vi.fn(async () => (over.wait ?? { ok: true }) as { ok: boolean; error?: string; reason?: string }),
    cancelBrowserLogin: vi.fn(async () => ({ ok: true })),
  }
}

describe('useBrowserSignIn', () => {
  it('signs in through the browser and hands over to the screen', async () => {
    const api = fakeApi()
    const onSignedIn = vi.fn()
    const s = useBrowserSignIn({ api: () => api, onSignedIn, onError: vi.fn() })
    await s.start()
    expect(api.startBrowserLogin).toHaveBeenCalledWith(undefined)
    expect(onSignedIn).toHaveBeenCalledOnce()
    expect(s.browserBusy.value).toBe(false)
    expect(s.browserCode.value).toBe('')
  })

  it('"Create account" asks for the sign-up flow and shows the code while waiting', async () => {
    let release: (v: { ok: boolean }) => void = () => {}
    const api = fakeApi()
    api.waitBrowserLogin.mockImplementation(() => new Promise(r => { release = r }))
    const onSignedIn = vi.fn()
    const s = useBrowserSignIn({ api: () => api, onSignedIn, onError: vi.fn() })
    const run = s.start({ signUp: true })
    await vi.waitFor(() => expect(s.browserCode.value).toBe('ABCD-EFGH'))
    expect(api.startBrowserLogin).toHaveBeenCalledWith({ signUp: true })
    expect(s.browserSignUp.value).toBe(true)
    release({ ok: true })
    await run
    expect(onSignedIn).toHaveBeenCalledOnce()
    expect(s.browserSignUp.value).toBe(false)
  })

  it('"Create account" falls back to plain web sign-up when the browser flow cannot start', async () => {
    const api = fakeApi({ start: { ok: false, error: 'Browser sign-in is not available right now.' } })
    const onSignUpFallback = vi.fn()
    const onError = vi.fn()
    const s = useBrowserSignIn({ api: () => api, onSignedIn: vi.fn(), onError, onSignUpFallback })
    await s.start({ signUp: true })
    expect(onSignUpFallback).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalledWith('Browser sign-in is not available right now.')
  })

  it('says why plain sign-in failed, and stays quiet when cancelled', async () => {
    const onError = vi.fn()
    await useBrowserSignIn({ api: () => fakeApi({ wait: { ok: false, reason: 'expired', error: 'The sign-in link expired. Try again.' } }), onSignedIn: vi.fn(), onError }).start()
    expect(onError).toHaveBeenLastCalledWith('The sign-in link expired. Try again.')
    onError.mockClear()
    await useBrowserSignIn({ api: () => fakeApi({ wait: { ok: false, reason: 'cancelled', error: 'Cancelled.' } }), onSignedIn: vi.fn(), onError }).start()
    expect(onError).not.toHaveBeenCalledWith('Cancelled.')
  })

  it('ignores a second click while waiting', async () => {
    const api = fakeApi()
    api.waitBrowserLogin.mockImplementation(() => new Promise(() => {}))
    const s = useBrowserSignIn({ api: () => api, onSignedIn: vi.fn(), onError: vi.fn() })
    void s.start()
    await vi.waitFor(() => expect(s.browserCode.value).not.toBe(''))
    await s.start({ signUp: true })
    expect(api.startBrowserLogin).toHaveBeenCalledOnce()
    s.cancel()
    expect(api.cancelBrowserLogin).toHaveBeenCalled()
  })
})

describe('setup step 1 and the sign-in screen use it (UXQ1225-A01)', () => {
  const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  it('setup step 1 leads with "Sign in with your browser"; email + password stay below', () => {
    const ob = read('../views/OnboardingView.vue')
    const v3 = ob.slice(ob.indexOf('<template v-if="uiV3">'), ob.indexOf('<!-- 2 · Game -->'))
    const foot = ob.slice(ob.indexOf('<footer v-if="!initializing && step <= 4"'), ob.indexOf('v-else-if="step === 2" type="button" class="uf-btn-primary"'))
    expect(foot).toMatch(/data-testid="onboarding-browser-signin" @click="startBrowserSignIn"/)
    expect(foot).toContain('Sign in with your browser')
    expect(v3).toContain('id="onboarding-password"')
    expect(v3).toMatch(/class="uf-btn-secondary"[^>]*data-testid="onboarding-email-signin" @click="handleSignIn"/)
    expect(ob).toMatch(/function openRegister\(\) \{[\s\S]*?startBrowser\(\{ signUp: true \}\)/)
    expect(ob).toMatch(/onSignUpFallback: openCreateAccount/)
  })
  it('the sign-in screen\'s "Create account" also comes back signed in', () => {
    const login = read('../views/LoginView.vue')
    expect(login).toMatch(/function openSignup\(\) \{[\s\S]*?startBrowser\(\{ signUp: true \}\)/)
    expect(login).toMatch(/onSignUpFallback: openCreateAccount/)
  })
})
