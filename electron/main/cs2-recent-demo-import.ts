/**
 * CS2 first report without recording: import the player's recent Valve matchmaking demos.
 *
 * Valorant gets recent matches from the Riot client's history (match-report-sync.ts). CS2 had no
 * such path: every CS2 match needed a recording made by this app first, so a new player had nothing
 * until they had recorded 3 ranked matches. Steam's Game Coordinator already lists the account's
 * recent matches with their demo links (the same lookup the post-match demo sync uses), so while
 * this PC has fewer than 3 parsed CS2 matches, the newest ranked demos are downloaded, parsed on
 * this PC, and saved as demo-only CS2 rows. Those rows feed the starting report
 * (cs2-starting-report.ts) and the match history (focus check) exactly like a recorded match.
 *
 * Pure planning + a runner with injected I/O; wiring lives in main-startup.ts.
 */
import type { MatchData } from './riot-types'
import { SESSION_WINDOW_SEC, type ValveMatchSummary } from './cs2-valve-match'
import type { ValveDemoFailureCode } from './cs2-valve-demo-downloader'
import { cs2StartingReportMatches } from './cs2-starting-report'

/** Newest matches imported per run. 3 build the starting report; a few more make it steadier. */
export const CS2_IMPORT_MAX = 5
/** The starting report needs this many matches (StartingReportService::MIN_MATCHES). */
export const CS2_IMPORT_TARGET = 3

export interface Cs2ImportRecording {
  id: string
  game?: string | null
  recordedAt: number
  matchId?: string | null
  map?: string | null
  gameMode?: string | null
  timeline?: unknown
}

export type Cs2ImportCode = ValveDemoFailureCode | 'paused'

export type Cs2ImportResult =
  | { ok: true; code?: 'no_match'; listed: number; imported: number; failed: number }
  | { ok: false; code: Cs2ImportCode; error: string; listed: number; imported: number; failed: number }

export interface Cs2ImportDeps {
  list: () => Promise<{ ok: true; matches: ValveMatchSummary[] } | { ok: false; code: ValveDemoFailureCode; error: string }>
  recordings: () => Cs2ImportRecording[]
  download: (match: ValveMatchSummary) => Promise<{ ok: true; demoPath: string } | { ok: false; code?: ValveDemoFailureCode; error: string }>
  parse: (demoPath: string, match: ValveMatchSummary) => Promise<MatchData | null>
  save: (match: ValveMatchSummary, timeline: MatchData) => void
  /** True when a match started or the account changed: stop before the next demo. */
  shouldStop?: () => boolean
}

/** Import only while this PC cannot build a CS2 starting report yet. */
export function cs2ImportNeeded(recordings: Cs2ImportRecording[]): boolean {
  return cs2StartingReportMatches(recordings).length < CS2_IMPORT_TARGET
}

/** Newest ranked GC matches not already on this PC (same Valve id, or a CS2 session in the same window). */
export function planCs2DemoImport(
  matches: ValveMatchSummary[],
  recordings: Cs2ImportRecording[],
  max = CS2_IMPORT_MAX,
): ValveMatchSummary[] {
  const cs2 = recordings.filter(r => r.game === 'cs2')
  const knownIds = new Set(cs2.map(r => r.matchId).filter((id): id is string => typeof id === 'string' && id !== ''))
  const sessionsSec = cs2.map(r => Math.floor(r.recordedAt / 1000)).filter(s => Number.isFinite(s) && s > 0)
  return matches
    .filter(m => /^\d{1,20}$/.test(m.matchId) && Number.isFinite(m.matchTimeSec) && m.matchTimeSec > 0)
    .filter(m => m.gameMode !== 'WINGMAN')
    .filter(m => !knownIds.has(m.matchId))
    .filter(m => !sessionsSec.some(s => Math.abs(s - m.matchTimeSec) <= SESSION_WINDOW_SEC))
    .sort((a, b) => b.matchTimeSec - a.matchTimeSec)
    .slice(0, max)
}

function hasOwnStats(t: MatchData | null): t is MatchData {
  const stats = (t as { match_stats?: { player_stats?: unknown } | null } | null)?.match_stats
  return !!stats && typeof stats.player_stats === 'object' && stats.player_stats !== null
}

/** Codes that stop the whole run (the next demo would fail the same way). */
const STOP_CODES = new Set<ValveDemoFailureCode>(['cs2_running', 'steam_offline', 'unsupported', 'no_cs2_dir'])

export async function importRecentCs2Demos(deps: Cs2ImportDeps, max = CS2_IMPORT_MAX): Promise<Cs2ImportResult> {
  const listed = await deps.list()
  if (!listed.ok) return { ok: false, code: listed.code, error: listed.error, listed: 0, imported: 0, failed: 0 }
  const plan = planCs2DemoImport(listed.matches, deps.recordings(), max)
  const count = listed.matches.length
  if (!plan.length) return { ok: true, code: 'no_match', listed: count, imported: 0, failed: 0 }

  // Parse newest first (the newest matter most if the run is cut short), save oldest first so the
  // newest ends on top of the recordings list (the starting report reads it newest first).
  const parsed: Array<{ match: ValveMatchSummary; timeline: MatchData }> = []
  let failed = 0
  let stop: { code: Cs2ImportCode; error: string } | null = null
  for (const match of plan) {
    if (deps.shouldStop?.()) { stop = { code: 'paused', error: 'Paused while you play.' }; break }
    const dl = await deps.download(match).catch((err: unknown) => ({ ok: false as const, code: 'download_failed' as const, error: String(err) }))
    if (!dl.ok) {
      if (dl.code && STOP_CODES.has(dl.code)) { stop = { code: dl.code, error: dl.error }; break }
      failed++
      continue
    }
    const timeline = await deps.parse(dl.demoPath, match).catch(() => null)
    if (!hasOwnStats(timeline)) { failed++; continue }
    parsed.push({ match, timeline })
  }
  for (const p of [...parsed].reverse()) deps.save(p.match, p.timeline)
  const imported = parsed.length
  if (stop) return { ok: false, ...stop, listed: count, imported, failed }
  return { ok: true, listed: count, imported, failed }
}

/** Try again later this session? Only when closing CS2, opening Steam, or time can help. */
export function cs2ImportShouldRetry(res: Cs2ImportResult): boolean {
  if (!res.ok) return res.code === 'cs2_running' || res.code === 'steam_offline' || res.code === 'gc_failed' || res.code === 'paused'
  return res.failed > 0
}

/** Funnel properties: counts and a known code only. */
export function cs2ImportFunnelProps(res: Cs2ImportResult, trigger: string): Record<string, string | number> {
  const result = !res.ok ? 'failed' : res.imported > 0 ? 'imported' : 'nothing_new'
  return {
    game: 'cs2',
    trigger: trigger === 'manual' ? 'manual' : 'auto',
    result,
    ...(res.code ? { code: res.code } : {}),
    listed: res.listed,
    imported: res.imported,
    failed: res.failed,
  }
}

/** One line for the player (the starting-report card shows it under the button). */
export function cs2ImportMessage(res: Cs2ImportResult): string {
  if (res.ok && res.imported > 0) return `Read ${res.imported} recent ${res.imported === 1 ? 'match' : 'matches'} from Steam.`
  if (res.ok) return res.code === 'no_match' && res.listed === 0
    ? 'Steam has no recent Competitive or Premier matches on this account.'
    : 'No new matches to read from Steam.'
  switch (res.code) {
    case 'cs2_running': return 'Close CS2 and UpForge reads your last matches from Steam.'
    case 'steam_offline': return 'Open Steam and sign in, then UpForge reads your last matches.'
    case 'unsupported': return 'Reading CS2 matches from Steam works on Windows only.'
    case 'no_cs2_dir': return 'CS2 is not installed on this PC.'
    case 'paused': return 'Paused while you play. It continues after your match.'
    case 'no_match': return 'Steam has no recent Competitive or Premier matches on this account.'
    default: return 'Steam did not answer. UpForge tries again in a few minutes.'
  }
}

/** Automatic retries per app session (CS2 open, Steam offline…), 10 minutes apart. */
export const CS2_IMPORT_RETRY_MS = 10 * 60_000
export const CS2_IMPORT_MAX_AUTO_RUNS = 6
/**
 * Runs that could not start because CS2 was open, Steam was offline or a match was being played.
 * They cost nothing, so they do not use up the 6 runs above; they stop after ~6 hours of retries.
 */
export const CS2_IMPORT_MAX_BLOCKED_RUNS = 36
const BLOCKED_CODES = new Set<Cs2ImportCode>(['cs2_running', 'steam_offline', 'paused'])

export interface Cs2ImportSchedulerDeps {
  /** Signed-in user id, or null. */
  userId: () => number | null
  recordings: () => Cs2ImportRecording[]
  /** A match or recording is running: heavy downloads/parses wait. */
  deferHeavy: () => boolean
  runImport: (shouldStop: () => boolean) => Promise<Cs2ImportResult>
  onResult: (res: Cs2ImportResult, trigger: string) => void
  setTimer?: (fn: () => void, ms: number) => void
}

/**
 * Runs the import once at start (and on request), retrying a few times when closing CS2 or opening
 * Steam would help. Only while this PC cannot build a CS2 starting report yet; one run at a time.
 */
export function createCs2ImportScheduler(deps: Cs2ImportSchedulerDeps) {
  const setTimer = deps.setTimer ?? ((fn, ms) => { setTimeout(fn, ms).unref?.() })
  let running = false
  let autoRuns = 0
  let retryPending = false
  let lastResult: Cs2ImportResult | null = null
  let blockedRuns = 0
  let attempted = false

  /** A blocked automatic run is given back: it read nothing from Steam. */
  function refundIfBlocked(res: Cs2ImportResult, trigger: string): void {
    if (trigger === 'manual' || res.ok || !BLOCKED_CODES.has(res.code)) return
    autoRuns = Math.max(0, autoRuns - 1)
    blockedRuns++
  }

  async function run(trigger: 'startup' | 'retry' | 'manual'): Promise<Cs2ImportResult | null> {
    const userId = deps.userId()
    if (userId == null || running) return null
    if (!cs2ImportNeeded(deps.recordings())) return null
    if (trigger !== 'manual') {
      if (autoRuns >= CS2_IMPORT_MAX_AUTO_RUNS || blockedRuns >= CS2_IMPORT_MAX_BLOCKED_RUNS) return null
      autoRuns++
      attempted = true
    }
    if (deps.deferHeavy()) {
      const res: Cs2ImportResult = { ok: false, code: 'paused', error: 'Paused while you play.', listed: 0, imported: 0, failed: 0 }
      refundIfBlocked(res, trigger)
      scheduleRetry(res)
      return res
    }
    running = true
    let res: Cs2ImportResult
    try {
      res = await deps.runImport(() => deps.deferHeavy() || deps.userId() !== userId)
    } catch (err) {
      res = { ok: false, code: 'gc_failed', error: err instanceof Error ? err.message : String(err), listed: 0, imported: 0, failed: 0 }
    } finally {
      running = false
    }
    lastResult = res
    refundIfBlocked(res, trigger)
    if (deps.userId() === userId) deps.onResult(res, trigger)
    scheduleRetry(res)
    return res
  }

  function scheduleRetry(res: Cs2ImportResult): void {
    if (retryPending || !cs2ImportShouldRetry(res)) return
    if (autoRuns >= CS2_IMPORT_MAX_AUTO_RUNS || blockedRuns >= CS2_IMPORT_MAX_BLOCKED_RUNS) return
    retryPending = true
    setTimer(() => { retryPending = false; void run('retry') }, CS2_IMPORT_RETRY_MS)
  }

  /**
   * Starts the first automatic run once the player can have one (signed in, CS2 as main game).
   * Called on a timer: a new player often signs in or picks CS2 after the app has started, and a
   * single check at start-up missed them for the whole session. Later runs come from retries.
   */
  function kickoff(): void {
    if (attempted || running || retryPending) return
    void run('startup')
  }

  return { run, kickoff, last: () => lastResult, isRunning: () => running }
}
