/**
 * "Sign in with your browser": the app never sees a password.
 *
 * 1. start(): a random verifier stays in this process; only its SHA-256 goes to the API, which answers
 *    with a request id, a short code and the web page to open (upforge.gg/desktop-auth?request=…).
 * 2. The player approves on that page while signed in on the web, after checking the code matches.
 * 3. wait(): polls the API with the verifier until it hands back the normal login payload (once).
 *
 * "Create account" (start({ signUp: true })): the same request, but the browser opens web sign-up with
 * the request id (/register?desktop_auth=…). After sign-up and verification the web goes on to the
 * approval page, so the app signs itself in without the player typing anything. Such requests last
 * longer on the API (purpose=sign_up) to leave time for the verification email.
 *
 * Pure logic with injected I/O so it can be tested without Electron or a network.
 */
import { createHash, randomBytes } from 'crypto'

export interface BrowserLoginPayload {
  token: string
  user?: unknown
}

export type BrowserLoginStart =
  | { ok: true; userCode: string; approveUrl: string }
  | { ok: false; error: string }

export type BrowserLoginResult =
  | { ok: true; payload: BrowserLoginPayload }
  | { ok: false; reason: 'expired' | 'cancelled' | 'failed'; error: string }

export interface BrowserLoginDeps {
  /** POST to the API; resolves with status + body for any HTTP status, rejects only on network errors. */
  post: (path: string, body: Record<string, unknown>) => Promise<{ status: number; data: any }>
  openUrl: (url: string) => Promise<{ ok: boolean; error?: string }>
  deviceName: () => string
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

const MAX_NETWORK_ERRORS = 5

export interface BrowserLoginStartOptions {
  /** Open web sign-up first (new player); approval follows after sign-up + verification. */
  signUp?: boolean
}

/** Web sign-up on the same site as a validated approval page, carrying the request id. */
export function signUpUrlFor(approveUrl: string): string {
  const approve = new URL(approveUrl)
  const url = new URL('/register', approve.origin)
  url.searchParams.set('desktop_auth', approve.searchParams.get('request') ?? '')
  return url.toString()
}

/** Only our own approval page may be opened: https, or a local dev web server. Path must be /desktop-auth. */
export function isAllowedApproveUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  let url: URL
  try { url = new URL(raw) } catch { return false }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  const hostOk = (url.protocol === 'https:' && (url.hostname === 'upforge.gg' || url.hostname.endsWith('.upforge.gg')))
    || (local && (url.protocol === 'http:' || url.protocol === 'https:'))
  return hostOk && url.pathname === '/desktop-auth' && /^[A-Za-z0-9]{40}$/.test(url.searchParams.get('request') ?? '')
}

export class BrowserLogin {
  private verifier: string | null = null
  private requestId: string | null = null
  private deadline = 0
  private intervalMs = 2000
  private cancelled = false
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  constructor(private readonly deps: BrowserLoginDeps) {
    this.now = deps.now ?? Date.now
    this.sleep = deps.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  }

  async start(opts: BrowserLoginStartOptions = {}): Promise<BrowserLoginStart> {
    this.cancel()
    this.cancelled = false
    const verifier = randomBytes(32).toString('base64url')
    const challenge = createHash('sha256').update(verifier).digest('hex')
    let res: { status: number; data: any }
    try {
      res = await this.deps.post('/api/desktop-auth/start', {
        code_challenge: challenge,
        device_name: this.deps.deviceName(),
        ...(opts.signUp ? { purpose: 'sign_up' } : {}),
      })
    } catch {
      return { ok: false, error: 'Cannot reach UpForge. Check your internet connection.' }
    }
    const d = res.data ?? {}
    if (res.status !== 200 || typeof d.request_id !== 'string' || typeof d.user_code !== 'string' || !isAllowedApproveUrl(d.approve_url)) {
      return { ok: false, error: 'Browser sign-in is not available right now. Sign in with your email instead.' }
    }
    this.verifier = verifier
    this.requestId = d.request_id
    const ttl = Number(d.expires_in) > 0 ? Number(d.expires_in) : 600
    this.deadline = this.now() + ttl * 1000
    this.intervalMs = Math.max(1000, Math.min(10_000, (Number(d.interval) || 2) * 1000))

    const opened = await this.deps.openUrl(opts.signUp ? signUpUrlFor(d.approve_url) : d.approve_url)
    if (!opened.ok) {
      this.reset()
      return { ok: false, error: opened.error || 'Could not open your browser.' }
    }
    return { ok: true, userCode: d.user_code, approveUrl: d.approve_url }
  }

  /** Resolves when the player approves, the request expires, or cancel() is called. */
  async wait(): Promise<BrowserLoginResult> {
    const id = this.requestId
    const verifier = this.verifier
    if (!id || !verifier) return { ok: false, reason: 'failed', error: 'Start browser sign-in first.' }
    let networkErrors = 0
    while (!this.cancelled && this.requestId === id) {
      if (this.now() >= this.deadline) {
        this.reset()
        return { ok: false, reason: 'expired', error: 'The sign-in link expired. Try again.' }
      }
      await this.sleep(this.intervalMs)
      if (this.cancelled || this.requestId !== id) break
      let res: { status: number; data: any }
      try {
        res = await this.deps.post(`/api/desktop-auth/${id}/token`, { code_verifier: verifier })
        networkErrors = 0
      } catch {
        if (++networkErrors >= MAX_NETWORK_ERRORS) {
          this.reset()
          return { ok: false, reason: 'failed', error: 'Lost connection to UpForge. Check your internet and try again.' }
        }
        continue
      }
      if (res.status === 202 || res.status === 429) continue
      if (res.status === 200 && typeof res.data?.token === 'string' && res.data.token) {
        this.reset()
        return { ok: true, payload: { token: res.data.token, user: res.data.user } }
      }
      this.reset()
      return res.status === 410 || res.status === 404
        ? { ok: false, reason: 'expired', error: 'The sign-in link expired. Try again.' }
        : { ok: false, reason: 'failed', error: 'Browser sign-in failed. Try again, or sign in with your email.' }
    }
    return { ok: false, reason: 'cancelled', error: 'Cancelled.' }
  }

  cancel(): void {
    this.cancelled = true
    this.reset()
  }

  private reset(): void {
    this.verifier = null
    this.requestId = null
  }
}
