/**
 * `upforge://` deep links. Only an explicit allow-list is understood; anything else is ignored.
 *
 * Accepted (coach invite → open Coaches (/rosters) with the coach looked up; joining always asks first):
 *   upforge://roster/join?coach=123
 *   upforge://roster/join?code=123        (alias; roster invites are the coach's public id)
 *   upforge://coaches/123                 (mirrors the web invite path upforge.gg/coaches/123#join-roster)
 *
 * Accepted (an analysis result → open it in the app; from the web results page's "Open in the UpForge app"):
 *   upforge://analysis/<game>/<id>        game: valorant | cs2 | deadlock | lol · id: 1–10 digits, no leading 0
 *                                         (mirrors upforge.gg/<game>/results/<id>)
 *
 * Accepted (cloud retention warnings in notifications and emails → the Cloud storage page):
 *   upforge://cloud-storage
 *
 * Accepted (the website's checkout return page after paying → back to the screen the player paid from):
 *   upforge://checkout/complete
 *
 * Accepted (email buttons and the web /open hop page → just open the app on Home):
 *   upforge://  ·  upforge://home  ·  upforge://open   (open: the web /desktop-auth "Open the app" button)
 *
 * Accepted (the web match report's "Watch in the app" → that match report, optionally at one round):
 *   upforge://report/<game>/<matchId>[?round=N]
 *                                         game: valorant | cs2 | deadlock · matchId: UUID or 1–20 digits
 *                                         round: 1–99, no leading 0 · no other query keys
 *
 * Accepted (web Practice → the trainer on that saved practice drill, or the drill library):
 *   upforge://practice/<drillId>          drillId: 1–9 digits, no leading 0
 *   upforge://practice
 *
 * Never navigates to, opens or forwards the raw URL. The action is held in the main process until a
 * signed-in renderer takes it (so a link clicked before sign-in still lands after signing in).
 */

export const DEEP_LINK_SCHEME = 'upforge'
const MAX_URL_LENGTH = 256
const COACH_ID = /^[1-9]\d{0,8}$/
const ANALYSIS_ID = /^[1-9]\d{0,9}$/
const ANALYSIS_GAMES = ['valorant', 'cs2', 'deadlock', 'lol'] as const
export type DeepLinkGame = typeof ANALYSIS_GAMES[number]
const REPORT_GAMES = ['valorant', 'cs2', 'deadlock'] as const
export type DeepLinkReportGame = typeof REPORT_GAMES[number]
const MATCH_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[1-9]\d{0,19})$/i
const ROUND = /^[1-9]\d?$/
const DRILL_ID = /^[1-9]\d{0,8}$/
/** A pending link older than this is dropped (the user has moved on). */
export const PENDING_TTL_MS = 30 * 60 * 1000

export type DeepLinkAction =
  | { kind: 'roster-join'; coachId: number }
  | { kind: 'open-analysis'; game: DeepLinkGame; analysisId: number }
  | { kind: 'open-cloud-storage' }
  | { kind: 'checkout-complete' }
  | { kind: 'open-home' }
  | { kind: 'open-report'; game: DeepLinkReportGame; matchId: string; round: number | null }
  | { kind: 'open-practice'; drillId: number | null }

function coachIdFrom(value: string | null | undefined): number | null {
  if (!value || !COACH_ID.test(value)) return null
  return Number(value)
}

/** Parse one `upforge://` URL into an allowed action, or null. */
export function parseUpforgeDeepLink(raw: unknown): DeepLinkAction | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text || text.length > MAX_URL_LENGTH) return null
  // None of the allowed shapes need encoding, whitespace or fragments; refuse anything that has them.
  if (/[%\s#\\]/.test(text)) return null
  // URL() resolves "." / ".." segments; refuse them so the parsed path is exactly what was sent.
  if (/\/\.{1,2}(?=\/|\?|$)/.test(text)) return null
  if (!text.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}://`)) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol !== `${DEEP_LINK_SCHEME}:`) return null
  if (url.username || url.password || url.port) return null

  const host = url.hostname.toLowerCase()
  // Windows may append a trailing slash; nothing else is tolerated.
  const path = url.pathname.replace(/\/+$/, '')

  if (host === 'roster' && path === '/join') {
    const params = [...url.searchParams.keys()]
    if (params.some(k => k !== 'coach' && k !== 'code')) return null
    const coachId = coachIdFrom(url.searchParams.get('coach') ?? url.searchParams.get('code'))
    return coachId == null ? null : { kind: 'roster-join', coachId }
  }

  if (host === 'coaches') {
    const m = /^\/([^/]+)$/.exec(path)
    if (!m || url.search) return null
    const coachId = coachIdFrom(m[1])
    return coachId == null ? null : { kind: 'roster-join', coachId }
  }

  if (host === 'cloud-storage') {
    return path === '' && !url.search ? { kind: 'open-cloud-storage' } : null
  }

  if (host === 'checkout') {
    return path === '/complete' && !url.search ? { kind: 'checkout-complete' } : null
  }

  // `upforge://open` is what the web /desktop-auth "Open the app" button sends.
  if (host === '' || host === 'home' || host === 'open') {
    return path === '' && !url.search ? { kind: 'open-home' } : null
  }

  if (host === 'report') {
    const m = /^\/([a-z0-9]{2,8})\/([^/]+)$/i.exec(path)
    if (!m) return null
    const name = m[1].toLowerCase()
    const game = (REPORT_GAMES as readonly string[]).includes(name) ? name as DeepLinkReportGame : null
    if (!game || !MATCH_ID.test(m[2])) return null
    const keys = [...url.searchParams.keys()]
    if (keys.some(k => k !== 'round') || keys.length > 1) return null
    // A bare "?" or "?round=" is not a round; refuse rather than guess.
    if (url.search && keys.length === 0) return null
    let round: number | null = null
    if (keys.length === 1) {
      const value = url.searchParams.get('round') ?? ''
      if (!ROUND.test(value)) return null
      round = Number(value)
    }
    return { kind: 'open-report', game, matchId: m[2], round }
  }

  if (host === 'practice') {
    if (url.search) return null
    if (path === '') return { kind: 'open-practice', drillId: null }
    const m = /^\/([^/]+)$/.exec(path)
    if (!m || !DRILL_ID.test(m[1])) return null
    return { kind: 'open-practice', drillId: Number(m[1]) }
  }

  if (host === 'analysis') {
    const m = /^\/([a-z0-9]{2,8})\/([^/]+)$/i.exec(path)
    if (!m || url.search) return null
    const name = m[1].toLowerCase()
    const game = (ANALYSIS_GAMES as readonly string[]).includes(name) ? name as DeepLinkGame : null
    if (!game || !ANALYSIS_ID.test(m[2])) return null
    const analysisId = Number(m[2])
    return Number.isSafeInteger(analysisId) ? { kind: 'open-analysis', game, analysisId } : null
  }

  return null
}

/** The first `upforge://` argument in a process argv (Windows/Linux deliver links this way). */
export function findDeepLinkInArgv(argv: readonly unknown[]): string | null {
  for (const arg of argv) {
    if (typeof arg === 'string' && arg.toLowerCase().startsWith(`${DEEP_LINK_SCHEME}://`)) return arg
  }
  return null
}

/** Holds at most one pending action until a signed-in renderer takes it. */
export class PendingDeepLink {
  private action: DeepLinkAction | null = null
  private receivedAt = 0

  constructor(private readonly now: () => number = Date.now) {}

  /** Store the latest allowed link. Returns the parsed action, or null when the URL isn't allowed. */
  offer(raw: unknown): DeepLinkAction | null {
    const action = parseUpforgeDeepLink(raw)
    if (!action) return null
    this.action = action
    this.receivedAt = this.now()
    return action
  }

  hasPending(): boolean {
    this.expire()
    return this.action != null
  }

  /** Hand the action over once, only to a signed-in session; otherwise keep holding it. */
  take(signedIn: boolean): DeepLinkAction | null {
    this.expire()
    if (!signedIn || !this.action) return null
    const action = this.action
    this.action = null
    return action
  }

  private expire(): void {
    if (this.action && this.now() - this.receivedAt > PENDING_TTL_MS) this.action = null
  }
}
