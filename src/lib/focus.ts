/** Focus loop types and display helpers (data from GET /api/focus and POST /api/match-report). */
import type { UpforgeScoreBreakdown } from './upforge-score-breakdown'

export interface FocusCheck {
  match_id: string
  value: number
  hit: boolean
  played_at: string | null
}

export interface Focus {
  id: number
  metric: string
  label: string
  better: 'lower' | 'higher'
  baseline: number
  target: number
  checks: FocusCheck[]
  progress: {
    games_played: number; hits: number; games_required: number; hits_required: number; status: string
    /** 'in_a_row' (old rule: done after 3 on target in a row) or 'before_after' (newer API: judged before vs now, see before_after), the current run and matches left. */
    rule?: 'in_a_row' | string
    streak?: number
    matches_left?: number
    /** Rare habits (clutches) are judged on events pooled since the focus started, not per game. */
    sample?: { events: number; good: number; needed: number; word: string; value: number | null; enough: boolean }
  }
  started_at: string | null
  completed_at: string | null
  /** 1 for a new habit; 2+ when retrying a habit the player just missed (API ≥ 2026-11-07). */
  attempt?: number
  /** Who picked it (newer API): automatically, the player, or their roster coach. */
  picked_by?: 'auto' | 'player' | 'coach'
  coach?: { id: number; name: string | null } | null
  /** Set by the player's roster coach: the player cannot change it. */
  locked?: boolean
  /** Newer API (progress.rule 'before_after'): before vs now with a band. Read it with `beforeAfterOf`. */
  before_after?: unknown
}

/**
 * Before vs now for a focus (newer API, progress.rule 'before_after'): the player's rate over their ranked
 * matches before it started, the rate over the matches since with a 95% band, and the recheck about two
 * weeks after it passed. The server decides pass / miss; these only say the numbers.
 */
export interface BeforeAfter {
  before: number | null
  before_matches: number
  /** matches: their last ranked matches before it started; starting_value: too few of those. */
  before_source: 'matches' | 'starting_value' | null
  now: number | null
  now_low: number | null
  now_high: number | null
  now_matches: number
  min_matches: number
  matches_until_verdict: number
  clears_before: boolean
  /** before_after, or pooled (clutches: judged on events, not this band). */
  judged_by: string
  recheck: { status: string; value: number | null; matches: number | null } | null
}

const baNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const baCount = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0)

/** The API's before_after block, checked field by field. Null when absent (older API) or not an object. */
export function parseBeforeAfter(value: unknown): BeforeAfter | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const b = value as Record<string, unknown>
  const r = (b.recheck && typeof b.recheck === 'object' ? b.recheck : {}) as Record<string, unknown>
  return {
    before: baNum(b.before),
    before_matches: baCount(b.before_matches),
    before_source: b.before_source === 'matches' || b.before_source === 'starting_value' ? b.before_source : null,
    now: baNum(b.now),
    now_low: baNum(b.now_low),
    now_high: baNum(b.now_high),
    now_matches: baCount(b.now_matches),
    min_matches: baCount(b.min_matches) || 8,
    matches_until_verdict: baCount(b.matches_until_verdict),
    clears_before: b.clears_before === true,
    judged_by: typeof b.judged_by === 'string' ? b.judged_by : 'before_after',
    recheck: typeof r.status === 'string' ? { status: r.status, value: baNum(r.value), matches: baNum(r.matches) } : null,
  }
}

/** Before/after for a focus judged that way, with a "before" number; null otherwise (older API, old rule, clutches). */
export function beforeAfterOf(f: { progress?: { rule?: string } | null; before_after?: unknown } | null | undefined): BeforeAfter | null {
  if (f?.progress?.rule !== 'before_after') return null
  const ba = parseBeforeAfter(f.before_after)
  return ba && ba.judged_by !== 'pooled' && ba.before != null ? ba : null
}

/** How a value is said: "24% of rounds". `withUnit` false drops the " of rounds" part. */
export type BeforeAfterFormat = (value: number, withUnit?: boolean) => string

const baMatches = (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`

/** "Before 30% (your last 20 matches) → now 24%, over 9 matches". Says what the numbers show, never why. */
export function beforeAfterLine(ba: BeforeAfter, fmt: BeforeAfterFormat = v => pct(v)): string {
  const source = ba.before_source === 'matches' ? `your last ${baMatches(ba.before_matches)}` : 'where this focus started'
  const before = `Before ${fmt(ba.before ?? 0)} (${source})`
  if (ba.now == null || ba.now_matches === 0) return before
  return `${before} → now ${fmt(ba.now)}, over ${baMatches(ba.now_matches)}`
}

/** The band in plain words: "Likely between 20% and 28%: clearly better than before." Null until 2 matches. */
export function beforeAfterBandLine(ba: BeforeAfter, fmt: BeforeAfterFormat = v => pct(v)): string | null {
  if (ba.judged_by !== 'before_after' || ba.now_low == null || ba.now_high == null || ba.now_matches < 2) return null
  const range = `Likely between ${fmt(ba.now_low, false)} and ${fmt(ba.now_high)}`
  if (ba.clears_before) return `${range}: clearly better than before.`
  if (ba.matches_until_verdict > 0) return `${range}. Too early to call.`
  return `${range}: not clearly better than before yet.`
}

/** After a pass: "Rechecked 2 weeks later: still better than before (25% over 6 matches)." */
export function recheckLine(ba: BeforeAfter, fmt: BeforeAfterFormat = v => pct(v)): string | null {
  const r = ba.recheck
  if (!r) return null
  const since = r.value != null && r.matches ? ` (${fmt(r.value)} over ${baMatches(r.matches)})` : ''
  if (r.status === 'pending') return 'We check again about 2 weeks after it passed.'
  if (r.status === 'held') return `Rechecked 2 weeks later: still better than before${since}.`
  if (r.status === 'slipped') return `Rechecked 2 weeks later: back near where it was${since}.`
  if (r.status === 'not_enough_matches') return 'Not enough ranked matches since it passed to recheck it.'
  return null
}

/** One progress line for a before/after focus, by status. */
export function beforeAfterRunLine(status: string, ba: BeforeAfter, gamesPlayed: number, fmt: BeforeAfterFormat = v => pct(v)): string {
  const line = beforeAfterLine(ba, fmt)
  if (status === 'replaced') return gamesPlayed ? `Replaced after ${gamesPlayed} ${gamesPlayed === 1 ? 'game' : 'games'}` : 'Replaced before a game counted'
  if (status === 'achieved') return `Done: ${line}`
  if (status === 'missed') return `Not this time: ${line}`
  if (ba.now_matches === 0) {
    return `Starts with your next ranked game · judged after ${baMatches(ba.min_matches)} against ${ba.before_source === 'matches' ? 'your matches before it' : 'where it started'}`
  }
  const left = ba.matches_until_verdict
  return `${line}${left > 0 ? ` · ${left} more ${left === 1 ? 'match' : 'matches'} until it's judged` : ''}`
}

export interface FocusResponse {
  success: boolean
  focus: Focus | null
  history: Array<{ match_id: string; played_at: string | null; metrics: Record<string, number | null>; upforge_score?: number | null }>
  notes_usage: { used: number; limit: number }
  /** Last locally synced report, restored by the main process for this account. */
  latest?: FocusUpdate | null
  /** Most recent achieved / missed focus (API ≥ 2026-11-07). */
  last_completed?: Focus | null
  /** Ranked matches in a row on target, across consecutive focuses (newer API). */
  focus_streak?: number
  /** The player's one active focus (newer API); null when there is none yet. */
  active?: Focus | null
}

export interface NoteClaim { finding_id: string; text: string; rounds?: number[] }

export interface FocusUpdate {
  match_id: string
  focus: Focus | null
  focus_event: 'created' | 'checked' | 'achieved' | 'missed' | null
  /** Which linked account played the match. Alt-account games are coached but never checked against the focus. */
  account?: { is_main: boolean } | null
  /** Round-by-round shape of the match, derived on the PC from the Riot match it uploaded. */
  rounds?: MatchRoundFacts | null
  /** Last observed focus before a rotation; its status is not inferred. */
  previous_focus?: Focus | null
  report?: {
    notes?: { headline?: NoteClaim; subline?: NoteClaim; next_action?: NoteClaim; positive?: NoteClaim | null } | null
    notes_source?: string
    /** pending: AI notes still being written by the API (these are the data-only notes). */
    notes_status?: string | null
  } | null
  /** Stats-based UpForge score 0–1000 from POST /api/match-report; null until scored. */
  upforge_score?: number | null
  upforge_score_breakdown?: UpforgeScoreBreakdown | null
}

export interface FocusSyncResult {
  ok: boolean
  uploaded: number
  skipped: number
  reason?: string
  /** Which check or field failed, for `serialize_failed` and `invalid_match_data`. Codes only. */
  detail?: string
  latest: FocusUpdate | null
}

/** Never pair cached notes with a different focus or a newer check from another device. */
export function hydrateFocusResponse(data: FocusResponse, latest: FocusUpdate | null): FocusResponse {
  const focus = data.focus
  const lastCheck = focus?.checks.at(-1)
  const matches = !!focus && !!latest?.focus && focus.id === latest.focus.id
    && (lastCheck ? lastCheck.match_id === latest.match_id : latest.focus.checks.length === 0)
  return { ...data, latest: matches ? { ...latest!, focus } : null }
}

export function focusTransitionText(update: FocusUpdate | null | undefined): string {
  const previous = update?.previous_focus
  if (!previous || !update?.focus || previous.id === update.focus.id) return ''
  const title = `${previous.label} ${previous.better === 'lower' ? 'under' : 'over'} ${pct(previous.target)}`
  if (previous.progress.status === 'achieved') return `You achieved your previous focus: ${title}. This is your next focus.`
  if (previous.progress.status === 'missed') return `Your previous focus ended without reaching its target: ${title}. This is your next focus.`
  return `Your focus changed from ${title} after a new match.`
}

/** The Valorant focus only moves when the desktop app reads matches from the Riot client; the web companion cannot. */
export const VALORANT_FOCUS_DESKTOP_ONLY = 'Your Valorant focus updates after matches played with the UpForge desktop app running.'

export function focusSyncMessage(result: FocusSyncResult | null): string {
  if (!result || result.reason === 'sign_in_required') return 'Sign in to check your matches.'
  if (result.reason === 'sync_in_progress') return 'Your matches are already being checked.'
  if (result.reason === 'not_your_match') return 'The Riot account in Valorant does not match the account linked to UpForge.'
  if (result.reason === 'http_502') return 'The AI service is temporarily unavailable. Your match will be retried on the next check.'
  if (result.reason === 'network_error') return 'Could not reach UpForge. Your match will be retried on the next check.'
  if (result.reason === 'http_429') return 'UpForge is busy checking your matches. The rest will be checked shortly.'
  if (result.reason?.startsWith('http_')) return 'UpForge could not process your match. It will be retried on the next check.'
  if (result.reason === 'unsupported_mode') return 'Some matches were skipped because match reports are not available for that game mode yet.'
  if (result.reason === 'invalid_match' || result.reason === 'invalid_match_data' || result.reason === 'serialize_failed') return 'Some matches could not be processed because their match data was incomplete or rejected.'
  if (result.reason === 'riot_client_unavailable' || result.reason === 'fetch_failed') return 'Open Valorant (the Riot Client) so UpForge can read your recent matches.'
  if (result.reason === 'no_recent_matches') return 'No recent Valorant matches were found.'
  if (result.reason === 'some_matches_failed' && result.uploaded > 0) {
    return `Checked ${result.uploaded} new match${result.uploaded === 1 ? '' : 'es'}. Riot hasn't released one match yet; it's checked next time.`
  }
  if (result.reason === 'some_matches_failed' || result.reason === 'match_history_unavailable') return 'Riot match details are not available yet. Please try again shortly.'
  if (!result.ok) return 'Could not check your matches. Please try again.'
  if (result.uploaded === 0) return "You're up to date."
  return `Checked ${result.uploaded} new match${result.uploaded === 1 ? '' : 'es'}.`
}

export const pct = (v: number | null | undefined): string => (v == null ? '—' : `${Math.round(v * 100)}%`)

/** Slots for the focus window: hit / miss / pending, in play order. */
export function focusSlots(focus: Focus): Array<'hit' | 'miss' | 'pending'> {
  const played: Array<'hit' | 'miss'> = focus.checks.map(c => (c.hit ? 'hit' : 'miss'))
  const pending = Math.max(0, focus.progress.games_required - played.length)
  return [...played, ...Array<'pending'>(pending).fill('pending')]
}

export function focusHeadline(focus: Focus): string {
  const goal = `${focus.better === 'lower' ? 'under' : 'over'} ${pct(focus.target)}`
  switch (focus.progress.status) {
    case 'achieved': return `Focus achieved: ${focus.label.toLowerCase()} ${goal}`
    case 'missed': return `Not this time: ${focus.label.toLowerCase()} ${goal}`
    default: return `${focus.label} ${goal}`
  }
}

export function focusSubline(focus: Focus): string {
  const p = focus.progress
  const ba = beforeAfterOf(focus)
  if (ba) {
    if (p.status === 'achieved') return `Done: ${beforeAfterLine(ba)}. Your next focus starts after your next match.`
    if (p.status === 'missed') return `Not this time: ${beforeAfterLine(ba)}. A new focus starts after your next match.`
    return beforeAfterRunLine(p.status, ba, p.games_played)
  }
  if (p.status === 'achieved') return `Hit in ${p.hits} of ${p.games_played} games. Your next focus starts after your next match.`
  if (p.status === 'missed') return `Hit in ${p.hits} of ${p.games_played} games. A new focus starts after your next match.`
  const left = p.hits_required - p.hits
  return `Started at ${pct(focus.baseline)}. Hit it in ${left} more of your next ${p.games_required - p.games_played} game${p.games_required - p.games_played === 1 ? '' : 's'}.`
}


/** Fewest checked games before a focus may be called better or worse; fewer is an "early read". */
export const MIN_FOCUS_TREND_GAMES = 3
/** Smallest change (in share points, 0–1) that counts as a change rather than "about the same". */
export const MIN_FOCUS_CHANGE = 0.02

export type FocusVerdict = 'better' | 'worse' | 'same' | 'early'

export const FOCUS_VERDICT_LABEL: Record<FocusVerdict, string> = {
  better: 'better',
  worse: 'not yet',
  same: 'about the same',
  early: 'early read',
}

/** Better / worse / same only from ≥ MIN_FOCUS_TREND_GAMES checked games and a real change. */
export function focusVerdict(focus: Pick<Focus, 'better' | 'baseline'>, values: number[]): FocusVerdict {
  if (values.length < MIN_FOCUS_TREND_GAMES) return 'early'
  const avg = values.reduce((a, b) => a + b, 0) / values.length
  if (Math.abs(avg - focus.baseline) < MIN_FOCUS_CHANGE) return 'same'
  return (focus.better === 'lower' ? avg < focus.baseline : avg > focus.baseline) ? 'better' : 'worse'
}

/**
 * "Starting point → since" for practice. The starting point is the focus baseline (the API's
 * focus_suggestion.current: the median of recent ranked matches). Null until at least one game has
 * been checked (no invented progress); below MIN_FOCUS_TREND_GAMES the verdict is "early".
 */
export function focusBeforeAfter(focus: Focus | null | undefined): { before: string; since: string; games: number; verdict: FocusVerdict } | null {
  const values = (focus?.checks ?? []).map(c => c.value).filter(v => typeof v === 'number' && Number.isFinite(v))
  if (!focus || !values.length || !Number.isFinite(focus.baseline)) return null
  const avg = values.reduce((a, b) => a + b, 0) / values.length
  return { before: pct(focus.baseline), since: pct(avg), games: values.length, verdict: focusVerdict(focus, values) }
}

/** Bounded round summary for the last synced match (won/lost and where the player died first). */
export interface MatchRoundFacts {
  map: string | null
  ally: number
  enemy: number
  rounds: Array<{ won: boolean; diedFirst: boolean }>
}

const MAX_ROUNDS = 40

/**
 * Derive round facts from the uploaded Riot match payload (match_data). Same source the AI
 * service uses for `first_death_rounds`. Returns null when the shape is missing or unclear,
 * so the UI hides the section instead of guessing.
 */
export function deriveRoundFacts(matchData: unknown): MatchRoundFacts | null {
  const m = matchData as {
    map?: unknown
    finalStats?: { team?: unknown } | null
    finalScore?: { allyScore?: unknown; enemyScore?: unknown } | null
    roundSummaries?: Array<{ winningTeam?: unknown; playerWasFirstBlood?: unknown }> | null
  } | null
  const list = Array.isArray(m?.roundSummaries) ? m!.roundSummaries! : []
  if (!list.length || list.length > MAX_ROUNDS) return null
  const team = typeof m?.finalStats?.team === 'string' && m.finalStats.team ? m.finalStats.team : null
  const rounds: MatchRoundFacts['rounds'] = []
  for (const r of list) {
    const w = r?.winningTeam
    if (typeof w !== 'string' || !w) return null
    // Riot rounds name the winning team (Red/Blue); demo-derived rounds use ALLY/ENEMY.
    if (w !== 'ALLY' && w !== 'ENEMY' && !team) return null
    rounds.push({ won: w === 'ALLY' || (team !== null && w === team), diedFirst: r?.playerWasFirstBlood === true })
  }
  const won = rounds.filter(r => r.won).length
  const ally = Number(m?.finalScore?.allyScore)
  const enemy = Number(m?.finalScore?.enemyScore)
  const scoreOk = Number.isInteger(ally) && Number.isInteger(enemy) && ally + enemy === rounds.length && ally === won
  return {
    map: typeof m?.map === 'string' && m.map ? m.map : null,
    ally: scoreOk ? ally : won,
    enemy: scoreOk ? enemy : rounds.length - won,
    rounds,
  }
}

/** Accept only a well-formed, bounded MatchRoundFacts (used when reading persisted state). */
export function sanitizeRoundFacts(value: unknown): MatchRoundFacts | null {
  const v = value as MatchRoundFacts | null
  if (!v || !Array.isArray(v.rounds) || !v.rounds.length || v.rounds.length > MAX_ROUNDS) return null
  if (!v.rounds.every(r => r && typeof r.won === 'boolean' && typeof r.diedFirst === 'boolean')) return null
  if (!Number.isInteger(v.ally) || !Number.isInteger(v.enemy) || v.ally + v.enemy !== v.rounds.length) return null
  return { map: typeof v.map === 'string' ? v.map.slice(0, 40) : null, ally: v.ally, enemy: v.enemy, rounds: v.rounds.map(r => ({ won: r.won, diedFirst: r.diedFirst })) }
}

/** "What decided it" — only numbers that follow directly from the round facts. */
export function decidedStats(f: MatchRoundFacts | null | undefined): Array<{ value: string; caption: string; sub?: string; tone?: 'win' | 'loss' }> {
  if (!f) return []
  const df = f.rounds.filter(r => r.diedFirst)
  if (!df.length) return []
  const dfWon = df.filter(r => r.won).length
  const others = f.rounds.filter(r => !r.diedFirst)
  const othersWon = others.filter(r => r.won).length
  const items: Array<{ value: string; caption: string; sub?: string; tone?: 'win' | 'loss' }> = [
    { value: `${dfWon}/${df.length}`, caption: 'Rounds won after you died first', sub: `You died first in ${df.length} of ${f.rounds.length} rounds`, tone: dfWon * 2 < df.length ? 'loss' : undefined },
  ]
  if (others.length) items.push({ value: `${othersWon}/${others.length}`, caption: 'Rounds won when you didn’t', sub: 'Every other round this match' })
  return items
}

export interface FocusResult {
  id: number
  tone: 'achieved' | 'missed'
  title: string
  /** What happened, in the player's own numbers. */
  body: string
  /** What comes next. */
  next: string
  /** Names the finished attempt so it never reads as the current one: "Attempt 1 · 10–17 Nov · missed, 0 of 2 games". */
  attemptLine: string
  /** Why the current focus has a different target or starting point; '' when nothing changed or there is no next focus. */
  changeLine: string
}

const dayMonth = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** "10–17 Nov", "28 Oct – 3 Nov", "17 Nov" — '' when no date is known. */
export function focusDateSpan(startIso: string | null | undefined, endIso: string | null | undefined): string {
  const a = Date.parse(startIso ?? '')
  const b = Date.parse(endIso ?? '')
  if (Number.isNaN(a) && Number.isNaN(b)) return ''
  if (Number.isNaN(a) || Number.isNaN(b)) return dayMonth(Number.isNaN(a) ? b : a)
  const [from, to] = [dayMonth(a), dayMonth(b)]
  if (from === to) return to
  const [fd, fm] = from.split(' ')
  const [, tm] = to.split(' ')
  return fm === tm ? `${fd}–${to}` : `${from} – ${to}`
}

/** One line for a finished attempt: number, dates, outcome and games on target. */
export function focusAttemptLine(done: Focus): string {
  const p = done.progress
  const lastPlayed = [...done.checks].reverse().find(c => c.played_at)?.played_at ?? null
  const span = focusDateSpan(done.started_at ?? done.checks[0]?.played_at, done.completed_at ?? lastPlayed)
  const outcome = beforeAfterOf(done)
    ? `${p.status === 'achieved' ? 'achieved' : 'missed'}, over ${p.games_played} game${p.games_played === 1 ? '' : 's'}`
    : `${p.status === 'achieved' ? 'achieved' : 'missed'}, ${p.hits} of ${p.games_played} game${p.games_played === 1 ? '' : 's'} on target`
  return [`Attempt ${done.attempt ?? 1}`, span || null, outcome].filter(Boolean).join(' · ')
}

/**
 * Kept under a retry while its first game is still to come: a miss ends one try and starts the next in
 * the same match, so the card reads "game 1 of 3" again and looked stuck. This says the games did count.
 * Empty unless `last` is the missed try of the same habit just before `focus`.
 */
export function focusLastTryLine(focus: Focus | null | undefined, last: Focus | null | undefined): string {
  if (!focus || !last || focus.progress.status !== 'active' || focus.progress.games_played > 0) return ''
  if ((focus.attempt ?? 1) < 2 || last.id >= focus.id || last.metric !== focus.metric || last.progress.status !== 'missed') return ''
  const p = last.progress
  if (!p.games_played) return ''
  const values = last.checks.map(c => c.value).filter(v => typeof v === 'number' && Number.isFinite(v))
  const avg = values.length ? ` (${pct(values.reduce((a, b) => a + b, 0) / values.length)} average)` : ''
  const fresh = beforeAfterOf(focus) ? 'This is a fresh try.' : `This is a fresh ${focus.progress.games_required}-game try.`
  return `Your last try counted ${p.games_played} game${p.games_played === 1 ? '' : 's'}: on target in ${p.hits}${avg}. ${fresh}`
}

/**
 * Same habit, new numbers: the API sets each focus's starting point from your recent ranked
 * matches (focus_suggestion.current), so a retry can start from a different baseline and target.
 */
export function focusChangeLine(done: Focus, next: Focus | null | undefined): string {
  if (!next || next.id === done.id || next.metric !== done.metric || next.progress.status !== 'active') return ''
  const baselineMoved = Math.round(next.baseline * 100) !== Math.round(done.baseline * 100)
  const targetMoved = Math.round(next.target * 100) !== Math.round(done.target * 100)
  if (!baselineMoved && !targetMoved) return ''
  const goal = (f: Focus) => `${f.better === 'lower' ? 'under' : 'over'} ${pct(f.target)}`
  const parts = [
    baselineMoved ? `starting point ${pct(done.baseline)} → ${pct(next.baseline)}` : null,
    targetMoved ? `target ${goal(done)} → ${goal(next)}` : null,
  ].filter(Boolean).join(', ')
  return `New attempt, new numbers: ${parts}. They're worked out again from your recent ranked matches.`
}

/** "Second attempt" … "Fifth attempt", then "Attempt 10" (never a half-sentence like "Try 10: attempt"). */
const attemptLabel = (n: number) => {
  const word = ['', 'First', 'Second', 'Third', 'Fourth', 'Fifth'][n]
  return word ? `${word} attempt` : `Attempt ${n}`
}

/**
 * The moment a focus ends: what the player did and what's next.
 * Null while the focus is still running, or with no checked games (no invented results).
 */
export function focusResult(done: Focus | null | undefined, next: Focus | null | undefined): FocusResult | null {
  if (!done || (done.progress.status !== 'achieved' && done.progress.status !== 'missed')) return null
  const values = done.checks.map(c => c.value).filter(v => typeof v === 'number' && Number.isFinite(v))
  if (!values.length) return null
  const avg = values.reduce((a, b) => a + b, 0) / values.length
  const p = done.progress
  const goal = `${done.better === 'lower' ? 'under' : 'over'} ${pct(done.target)}`
  const label = done.label.toLowerCase()
  const n = values.length
  const moved = `Started at ${pct(done.baseline)}, ${pct(avg)} average over ${n} game${n === 1 ? '' : 's'}${n < MIN_FOCUS_TREND_GAMES ? ' (early read)' : ''}`
  const sameNext = !!next && next.id !== done.id && next.metric === done.metric && next.progress.status === 'active'
  const otherNext = !!next && next.id !== done.id && next.metric !== done.metric && next.progress.status === 'active'
  const nextTitle = next ? `${next.label} ${next.better === 'lower' ? 'under' : 'over'} ${pct(next.target)}` : ''
  // Newer API: the result is before vs now over the matches it counted (and the recheck after a pass).
  const ba = beforeAfterOf(done)
  const baBody = ba ? [`${beforeAfterLine(ba)}.`, beforeAfterBandLine(ba), recheckLine(ba)].filter(Boolean).join(' ') : null

  if (p.status === 'achieved') {
    return {
      id: done.id,
      tone: 'achieved',
      title: `Focus complete: ${label}`,
      body: baBody ?? `On target in ${p.hits} of ${p.games_played} games (goal ${goal}). ${moved}.`,
      next: otherNext ? `New focus: ${nextTitle}.` : 'Your next focus comes from your next ranked match — a different habit.',
      attemptLine: focusAttemptLine(done),
      changeLine: '',
    }
  }
  const attempt = sameNext ? (next!.attempt ?? 2) : null
  return {
    id: done.id,
    tone: 'missed',
    title: `Not yet: ${label}`,
    body: baBody ?? `On target in ${p.hits} of ${p.games_played} games (goal ${goal}). ${moved}.`,
    next: sameNext
      ? `It stays your focus. ${attemptLabel(attempt!)} — practise it before you queue.`
      : otherNext ? `New focus: ${nextTitle}.` : 'Your next focus comes from your next ranked match.',
    attemptLine: focusAttemptLine(done),
    changeLine: focusChangeLine(done, next),
  }
}

// ---- "seen" memory for the focus result (per viewer convenience; safe if storage is unavailable) ----
const RESULT_SEEN_KEY = 'uf.focusResult.seen'
const RESULT_MAX_AGE_MS = 3 * 86_400_000

function resultStore(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

/** The finished focus to show on Home: newest of the live update and the API's last one, unseen and recent. */
export function pickFocusResult(
  candidates: Array<Focus | null | undefined>,
  seen: ReadonlySet<number>,
  now = Date.now(),
): Focus | null {
  const done = candidates
    .filter((f): f is Focus => !!f && (f.progress.status === 'achieved' || f.progress.status === 'missed'))
    .filter(f => !seen.has(f.id))
    .filter(f => {
      const at = Date.parse(f.completed_at ?? '')
      return Number.isNaN(at) || now - at <= RESULT_MAX_AGE_MS
    })
    .sort((a, b) => b.id - a.id)
  return done[0] ?? null
}

export function readSeenFocusResults(s: Storage | null = resultStore()): Set<number> {
  try {
    const arr = JSON.parse(s?.getItem(RESULT_SEEN_KEY) ?? '[]')
    return new Set(Array.isArray(arr) ? arr.filter((n): n is number => Number.isInteger(n)) : [])
  } catch { return new Set() }
}

export function markFocusResultSeen(id: number, s: Storage | null = resultStore()): void {
  const ids = readSeenFocusResults(s)
  ids.add(id)
  try { s?.setItem(RESULT_SEEN_KEY, JSON.stringify([...ids].slice(-50))) } catch { /* ignore */ }
}
