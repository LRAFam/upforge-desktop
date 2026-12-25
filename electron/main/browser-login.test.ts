import { createHash } from 'crypto'
import { describe, expect, it, vi } from 'vitest'
import { BrowserLogin, isAllowedApproveUrl, signUpUrlFor, type BrowserLoginDeps } from './browser-login'

const ID = 'A'.repeat(40)
const APPROVE = `https://upforge.gg/desktop-auth?request=${ID}`

function deps(tokenReplies: Array<{ status: number; data?: any } | Error>, over: Partial<BrowserLoginDeps> = {}) {
  let t = 0
  const calls: Array<{ path: string; body: Record<string, unknown> }> = []
  const post = vi.fn(async (path: string, body: Record<string, unknown>) => {
    calls.push({ path, body })
    if (path === '/api/desktop-auth/start') {
      return { status: 200, data: { request_id: ID, user_code: 'ABCD-EFGH', approve_url: APPROVE, expires_in: 600, interval: 2 } }
    }
    const next = tokenReplies.shift() ?? { status: 202 }
    if (next instanceof Error) throw next
    return { status: next.status, data: next.data ?? {} }
  })
  const d: BrowserLoginDeps = {
    post,
    openUrl: vi.fn(async () => ({ ok: true })),
    deviceName: () => 'desktop-install-abc12345',
    now: () => t,
    sleep: async (ms: number) => { t += ms },
    ...over,
  }
  return { d, calls, advance: (ms: number) => { t += ms } }
}

describe('isAllowedApproveUrl', () => {
  it('accepts only our approval page', () => {
    expect(isAllowedApproveUrl(APPROVE)).toBe(true)
    expect(isAllowedApproveUrl(`http://127.0.0.1:3000/desktop-auth?request=${ID}`)).toBe(true)
    expect(isAllowedApproveUrl(`http://upforge.gg/desktop-auth?request=${ID}`)).toBe(false)
    expect(isAllowedApproveUrl(`https://evil.example/desktop-auth?request=${ID}`)).toBe(false)
    expect(isAllowedApproveUrl(`https://upforge.gg.evil.example/desktop-auth?request=${ID}`)).toBe(false)
    expect(isAllowedApproveUrl(`https://upforge.gg/login?request=${ID}`)).toBe(false)
    expect(isAllowedApproveUrl('https://upforge.gg/desktop-auth?request=short')).toBe(false)
    expect(isAllowedApproveUrl(42)).toBe(false)
  })
})

describe('Create account (sign-up first)', () => {
  it('asks for a sign-up request and opens web sign-up with the request id, not the approval page', async () => {
    const { d, calls } = deps([{ status: 200, data: { token: 'tok-2' } }])
    const login = new BrowserLogin(d)
    const started = await login.start({ signUp: true })
    expect(started.ok).toBe(true)
    expect(calls[0].body.purpose).toBe('sign_up')
    expect(d.openUrl).toHaveBeenCalledWith(`https://upforge.gg/register?desktop_auth=${ID}`)
    expect(await login.wait()).toEqual({ ok: true, payload: { token: 'tok-2', user: undefined } })
  })

  it('plain sign-in sends no purpose', async () => {
    const { d, calls } = deps([])
    await new BrowserLogin(d).start()
    expect(calls[0].body).not.toHaveProperty('purpose')
  })

  it('keeps sign-up on the same site as the approval page', () => {
    expect(signUpUrlFor(`http://127.0.0.1:3000/desktop-auth?request=${ID}`)).toBe(`http://127.0.0.1:3000/register?desktop_auth=${ID}`)
  })
})

describe('BrowserLogin', () => {
  it('sends only the hash of the verifier, opens the page, and returns the token once approved', async () => {
    const { d, calls } = deps([{ status: 202 }, { status: 200, data: { token: 'tok-1', user: { id: 7 } } }])
    const login = new BrowserLogin(d)
    const started = await login.start()
    expect(started).toEqual({ ok: true, userCode: 'ABCD-EFGH', approveUrl: APPROVE })
    expect(d.openUrl).toHaveBeenCalledWith(APPROVE)

    const result = await login.wait()
    expect(result).toEqual({ ok: true, payload: { token: 'tok-1', user: { id: 7 } } })

    const challenge = calls[0].body.code_challenge as string
    const verifier = calls[1].body.code_verifier as string
    expect(calls[0].body.device_name).toBe('desktop-install-abc12345')
    expect(challenge).toMatch(/^[a-f0-9]{64}$/)
    expect(verifier.length).toBeGreaterThanOrEqual(43)
    expect(createHash('sha256').update(verifier).digest('hex')).toBe(challenge)
    expect(JSON.stringify(calls[0].body)).not.toContain(verifier)
  })

  it('refuses an approval page that is not ours and never opens it', async () => {
    const { d } = deps([])
    d.post = vi.fn(async () => ({ status: 200, data: { request_id: ID, user_code: 'ABCD-EFGH', approve_url: 'https://evil.example/x' } }))
    const res = await new BrowserLogin(d).start()
    expect(res.ok).toBe(false)
    expect(d.openUrl).not.toHaveBeenCalled()
  })

  it('expires after the time limit', async () => {
    const { d } = deps(Array.from({ length: 400 }, () => ({ status: 202 })))
    const login = new BrowserLogin(d)
    await login.start()
    const res = await login.wait()
    expect(res).toMatchObject({ ok: false, reason: 'expired' })
  })

  it('treats a gone request as expired and a refusal as failed', async () => {
    const a = new BrowserLogin(deps([{ status: 410 }]).d)
    await a.start()
    expect(await a.wait()).toMatchObject({ ok: false, reason: 'expired' })
    const b = new BrowserLogin(deps([{ status: 403 }]).d)
    await b.start()
    expect(await b.wait()).toMatchObject({ ok: false, reason: 'failed' })
  })

  it('rides out a few network errors, gives up after several', async () => {
    const ok = new BrowserLogin(deps([new Error('net'), new Error('net'), { status: 200, data: { token: 't' } }]).d)
    await ok.start()
    expect(await ok.wait()).toMatchObject({ ok: true })
    const bad = new BrowserLogin(deps(Array.from({ length: 6 }, () => new Error('net'))).d)
    await bad.start()
    expect(await bad.wait()).toMatchObject({ ok: false, reason: 'failed' })
  })

  it('stops polling when cancelled', async () => {
    const { d } = deps([])
    let login!: BrowserLogin
    d.sleep = async () => { login.cancel() }
    login = new BrowserLogin(d)
    await login.start()
    expect(await login.wait()).toMatchObject({ ok: false, reason: 'cancelled' })
  })

  it('reports when the browser cannot be opened', async () => {
    const { d } = deps([], { openUrl: vi.fn(async () => ({ ok: false, error: 'No browser' })) })
    const login = new BrowserLogin(d)
    expect(await login.start()).toEqual({ ok: false, error: 'No browser' })
    expect(await login.wait()).toMatchObject({ ok: false, reason: 'failed' })
  })
})
