/** Where a taken upforge:// action goes in the renderer. Pure, so it can be tested without a router. */
import type { PrimaryGame } from './games'

export type DeepLinkTarget =
  | { type: 'route'; location: { path: string; query: Record<string, string> } }
  | { type: 'web'; path: string }
  /** An analysis result: opened in the app by `openDeepLinkAnalysis` (match page, League report or Coaching reviews). */
  | { type: 'analysis'; game: PrimaryGame; analysisId: number }
  /** Back from the website after paying: return to the screen the player paid from (checkout-resume.ts). */
  | { type: 'checkout-complete' }

const GAMES: readonly string[] = ['valorant', 'cs2', 'deadlock', 'lol']
const REPORT_GAMES: readonly string[] = ['valorant', 'cs2', 'deadlock']
const MATCH_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[1-9]\d{0,19})$/i
const validRound = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 99
const validDrill = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 999_999_999
const validId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && id <= 9_999_999_999

export function deepLinkRoute(action: unknown, uiV3: boolean): DeepLinkTarget | null {
  const a = action as {
    kind?: unknown; coachId?: unknown; game?: unknown; analysisId?: unknown; matchId?: unknown; round?: unknown; drillId?: unknown
  } | null | undefined
  if (!a) return null
  // Email buttons / the web /open page: just bring the app up on Home.
  if (a.kind === 'open-home') return { type: 'route', location: { path: '/dashboard', query: {} } }
  // Web match report "Watch in the app": the same /report/:matchId screen, at the round when one was sent.
  if (a.kind === 'open-report') {
    if (typeof a.game !== 'string' || !REPORT_GAMES.includes(a.game)) return null
    if (typeof a.matchId !== 'string' || !MATCH_ID.test(a.matchId)) return null
    if (a.round != null && !validRound(a.round)) return null
    const query: Record<string, string> = {}
    if (a.game !== 'valorant') query.game = a.game
    if (a.round != null) query.round = String(a.round)
    return { type: 'route', location: { path: `/report/${a.matchId}`, query } }
  }
  // Web Practice: the trainer on that saved practice drill (same route as Home's practice card), or the drill library.
  if (a.kind === 'open-practice') {
    if (a.drillId == null) return { type: 'route', location: { path: '/training', query: {} } }
    if (!validDrill(a.drillId)) return null
    return { type: 'route', location: { path: '/training', query: { appointmentDrill: String(a.drillId), game: 'valorant' } } }
  }
  // Cloud retention warnings (notification / email): the Cloud storage page exists in both designs.
  if (a.kind === 'checkout-complete') return { type: 'checkout-complete' }
  if (a.kind === 'open-cloud-storage') return { type: 'route', location: { path: '/cloud-storage', query: {} } }
  if (a.kind === 'open-analysis') {
    if (typeof a.game !== 'string' || !GAMES.includes(a.game) || !validId(a.analysisId)) return null
    // In-app in both designs: the website is never the default for a result.
    return { type: 'analysis', game: a.game as PrimaryGame, analysisId: a.analysisId }
  }
  if (a.kind !== 'roster-join') return null
  const id = a.coachId
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || id > 999_999_999) return null
  // v3 joins in-app (Coaches looks the coach up and asks before joining); the old UI uses the web invite page.
  return uiV3
    ? { type: 'route', location: { path: '/rosters', query: { join: '1', invite: String(id) } } }
    : { type: 'web', path: `/coaches/${id}#join-roster` }
}
