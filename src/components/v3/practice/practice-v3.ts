/**
 * Pure helpers for the UI v3 Practice screen (no Vue, no IPC) so they can be unit-tested.
 * All numbers come from the training API via TrainingHubView; nothing here invents data.
 */
import { isBetaScenario, TRAINER_SCENARIOS, trainerScenarioRole, type TrainerScenarioKey, type TrainerScenarioRole } from '../../../lib/trainer-scenarios'
import { coachingStatLine, isMatchStatsDrill, type CoachingDrillSourceFields, type CoachingStatLine } from '../../../lib/coaching-drill-stat'
import { accuracyMetricLabel, isCurrentScoringRun, isTrackingScenario, reactionMetricLabel } from '../../../lib/training-result-metrics'
import { drillHasMoments } from '../../../lib/drill-moments'

export type PracticeTab = 'train' | 'drills' | 'analytics' | 'leaderboards' | 'loadouts'
export type PracticeCategory = 'all' | 'aim' | 'reaction' | 'precision' | 'duel'

/** Tab ids are kept (other code switches on them); the labels say what the player gets. */
export const PRACTICE_TABS: Array<{ id: PracticeTab; label: string }> = [
  { id: 'train', label: 'Today' },
  { id: 'drills', label: 'Drills' },
  { id: 'analytics', label: 'Results' },
  { id: 'leaderboards', label: 'Leaderboards' },
  { id: 'loadouts', label: 'Setup' },
]

/** Today and Drills are drawn by the Practice screen itself; the other tab bodies stay in the view. */
export function practiceOwnsTab(tab: PracticeTab): boolean {
  return tab === 'train' || tab === 'drills'
}

export interface PracticeStats {
  streak: number
  thisWeekCount: number
  improvement: number | null
  totalSessions: number
  comparisonLabel: string
}

export interface PracticeStatItem {
  value: string
  label: string
  tone?: 'win' | 'loss'
  title?: string
}

/** Header stats in reading order. Unknown values show an em dash, never a made-up zero. */
export function practiceStatItems(s: PracticeStats): PracticeStatItem[] {
  const items: PracticeStatItem[] = [
    // Counts are whole numbers: no streak is 0, like the other counts (audit 2026-11-02).
    { value: `${Math.max(0, s.streak)}`, label: 'day streak' },
    { value: `${s.thisWeekCount}`, label: s.thisWeekCount === 1 ? 'session this week' : 'sessions this week' },
  ]
  if (s.improvement !== null) {
    items.push({
      value: `${s.improvement > 0 ? '+' : ''}${s.improvement}`,
      label: 'vs last week',
      tone: s.improvement > 0 ? 'win' : s.improvement < 0 ? 'loss' : undefined,
      title: `Matched runs: ${s.comparisonLabel}`,
    })
  }
  items.push({ value: `${s.totalSessions}`, label: 'all time' })
  return items
}

const DIFFICULTY_LABEL: Record<string, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard', pro: 'Pro' }

export function difficultyLabel(d: string): string {
  return DIFFICULTY_LABEL[d] ?? d
}

export function durationLabel(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  return seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`
}

/** Personal best as shown on a drill tile: a number, or "Not played" when there is none. */
export function personalBestLabel(pb: number | null | undefined): string {
  return typeof pb === 'number' && Number.isFinite(pb) ? `${Math.round(pb)}` : 'Not played'
}

export interface SessionStepLike {
  phaseLabel: string
  scenario: TrainerScenarioKey | string
  duration_seconds: number
}

/** Total session length in whole minutes (rounded up), or null when there is no plan. */
export function sessionMinutes(steps: SessionStepLike[]): number | null {
  if (!steps.length) return null
  const total = steps.reduce((a, s) => a + (Number.isFinite(s.duration_seconds) ? s.duration_seconds : 0), 0)
  return total > 0 ? Math.max(1, Math.ceil(total / 60)) : null
}

// ── Scoring updates ───────────────────────────────────────────────────────────
/**
 * Every trainer run says which scoring rules made it (`metadata.scoring_version`, see training-result-metrics).
 * Personal bests and leaderboards only count runs on the rules this app's trainer uses for that drill; runs from
 * older trainers stay in history but have no best. Say so instead of "Not played". Rules change per drill, so
 * the copy names no date.
 */
export const CURRENT_SCORING_ONLY = 'Only runs on each drill’s current scoring count. Older runs stay in your history.'

interface RunLike { scenario: string; score: number; metadata?: Record<string, unknown> }

export function isOldScoringRun(run: RunLike): boolean {
  return !isCurrentScoringRun(run)
}

/** Best score per drill among runs on older scoring (they don't count as personal bests). */
export function oldScoringBests(runs: readonly RunLike[] | null | undefined): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of runs ?? []) {
    if (!isOldScoringRun(r) || !Number.isFinite(r.score)) continue
    out[r.scenario] = Math.max(out[r.scenario] ?? -Infinity, r.score)
  }
  return out
}

/**
 * One honest line when the player has runs on older scoring, or null when they don't.
 * `runs` is the history page (newest first, capped by the API), `total` the full count.
 */
export function oldScoringNote(runs: readonly RunLike[] | null | undefined, total: number): string | null {
  const list = runs ?? []
  const old = list.filter(isOldScoringRun).length
  if (!old) return null
  const exact = list.length >= total
  const what = exact ? `Your ${old} ${old === 1 ? 'run' : 'runs'} from older trainer versions` : 'Runs from older trainer versions'
  const one = old === 1 && exact
  return `${what} ${one ? 'was' : 'were'} scored differently, so ${one ? 'it doesn’t' : 'they don’t'} count towards personal bests. ${one ? 'It stays' : 'They stay'} in your history.`
}

/** How many of these runs are on older scoring (kept in history, never a personal best). */
export function oldScoringCount(runs: readonly RunLike[] | null | undefined): number {
  return (runs ?? []).filter(isOldScoringRun).length
}

/** Row note for a drill with old-scoring runs: "3 runs on old scoring, not counted for best", or null. */
export function legacyRunsNote(oldCount: number): string | null {
  if (!oldCount) return null
  return `${oldCount} ${oldCount === 1 ? 'run' : 'runs'} on old scoring, not counted for best`
}

export interface RadarGap { key: string; label: string; reason: string }
export interface RadarCoverage { measured: number; total: number; line: string | null; gaps: RadarGap[] }

/**
 * What the skill shape is missing. Each point is the personal best on the drill of the same name, so a
 * skill with no current best is a gap with its reason (old scoring only, or not played) and its own drill to start.
 */
export function radarCoverage(
  radarKeys: readonly string[],
  byScenario: Record<string, { best_score: number | null; sessions?: readonly RunLike[] } | undefined> | null | undefined,
  labelFor: (key: string) => string,
): RadarCoverage {
  const gaps: RadarGap[] = []
  for (const key of radarKeys) {
    const stats = byScenario?.[key]
    if ((stats?.best_score ?? 0) > 0) continue
    const old = oldScoringCount(stats?.sessions)
    gaps.push({ key, label: labelFor(key), reason: legacyRunsNote(old) ?? 'Not played yet' })
  }
  const total = radarKeys.length
  const measured = total - gaps.length
  if (!gaps.length) return { measured, total, line: null, gaps }
  const next = gaps.slice(0, 2).map(g => g.label).join(' or ')
  const otherBests = Object.entries(byScenario ?? {}).some(([k, st]) => !radarKeys.includes(k) && (st?.best_score ?? 0) > 0)
  const other = measured === 0 && otherBests ? ' Your other drills aren’t part of this shape. Their numbers are under By drill.' : ''
  return {
    measured, total, gaps,
    line: `${measured} of ${total} skills measured. Each point is your current best on the drill of the same name. Play ${next} to fill more.${other}`,
  }
}

/** Drills with any runs (current or old) come first, in catalogue order; drills never played after. */
export function activeDrillsFirst<T extends { hasActivity: boolean }>(rows: readonly T[]): T[] {
  return [...rows.filter(r => r.hasActivity), ...rows.filter(r => !r.hasActivity)]
}

/** What a drill asks of you, what to do, and what each run records: shown before the trainer opens. */
export interface DrillBrief { goal: string; how: string; scored: string }
export function drillBrief(scenario: string): DrillBrief | null {
  const def = TRAINER_SCENARIOS.find(s => s.key === scenario)
  if (!def) return null
  const measures = isTrackingScenario(scenario)
    ? accuracyMetricLabel(scenario).toLowerCase()
    : `${accuracyMetricLabel(scenario).toLowerCase()} and ${reactionMetricLabel(scenario).toLowerCase()}`
  return {
    goal: def.description,
    how: def.tip,
    scored: `Each run gets a score and records ${measures}. Your best is kept per difficulty and length.`,
  }
}

/**
 * The factual link between a coaching drill and the trainer drill that practises it, when their names differ:
 * "Trains: Head Height Pre-Aim on Dry Peeks · Drill: Angle Clearing". Null when the names match or no drill.
 */
export function trainsLink(title: string | null | undefined, drillLabel: string | null | undefined): string | null {
  const t = title?.trim()
  const d = drillLabel?.trim()
  if (!t || !d || t.toLowerCase() === d.toLowerCase()) return null
  return `Trains: ${t} · Drill: ${d}`
}

/** Short caption for a drill with no current best: "Old best 53" or "Not played". */
export function noBestCaption(oldBest: number | null | undefined): string {
  return typeof oldBest === 'number' && Number.isFinite(oldBest) ? `Old best ${Math.round(oldBest)}` : 'Not played'
}

// ── Drills from your matches (coaching drills from /api/drills) ───────────────
export interface CoachingDrillLike extends CoachingDrillSourceFields {
  id: number
  category: string
  title: string
  instructions: string | null
  success_metric: string | null
  practice_mode: string | null
  trainer_scenario?: string | null
  godot_config?: { scenario?: string } | null
  source_analysis_id?: number | null
  moment_matches?: number | null
}

export interface MatchDrillRow {
  id: number
  hasMoments?: boolean
  /** What the drill fixes, from the coaching drill's own title (difficulty tags removed). */
  title: string
  /** "Utility · Custom game" or "Mechanics · Trainer: Flick". */
  meta: string
  /**
   * Trainer scenario only when the drill names one (`trainer_scenario`). `godot_config.scenario` is NOT used:
   * the API fills it from the category when there is none (DrillService::buildGodotConfig →
   * TrainerScenarios::validateScenario), which turned "Empress Timing" into "Flick".
   */
  trainerScenario: string | null
  steps: string | null
  goal: string | null
  /** From repeated match-stat problems (`source: 'match_stats'`), not a VOD. */
  fromMatches: boolean
  /** Coach's reason quoting the player's numbers (match-stats drills only). */
  why: string | null
  /** "HS 16% → target 19% · now 17%" (match-stats drills only). */
  stat: CoachingStatLine | null
  beta: boolean
}

const CATEGORY_LABEL: Record<string, string> = {
  mechanics: 'Mechanics', crosshair_placement: 'Crosshair placement', game_sense: 'Game sense',
  positioning: 'Positioning', utility_usage: 'Utility', economy: 'Economy', communication: 'Comms',
  agent_specific: 'Agent play', aim: 'Aim',
}
const MODE_LABEL: Record<string, string> = {
  deathmatch: 'Deathmatch', custom_game: 'Custom game', range: 'The Range', ranked: 'Ranked', unrated: 'Unrated',
}

function words(key: string): string {
  const s = key.replace(/_/g, ' ').trim()
  return s ? s[0].toUpperCase() + s.slice(1) : ''
}

/** "Empress Timing — Pre-Execute Only Custom Practice (Hard)" → without the trailing difficulty tags. */
export function cleanDrillTitle(title: string): string {
  return title.replace(/(\s*\((easy|medium|hard|pro)\))+\s*$/i, '').trim() || title.trim()
}

export function matchDrillRows(
  drills: readonly CoachingDrillLike[] | null | undefined,
  scenarioLabel: (key: string) => string | undefined,
  limit = 3,
): MatchDrillRow[] {
  return (drills ?? []).slice(0, limit).map(d => {
    const named = d.trainer_scenario ?? null
    const label = named ? scenarioLabel(named) : undefined
    const trainerScenario = named && label ? named : null
    const where = trainerScenario ? `Trainer: ${label}` : d.practice_mode ? (MODE_LABEL[d.practice_mode] ?? words(d.practice_mode)) : 'In game'
    const category = CATEGORY_LABEL[d.category] ?? words(d.category)
    return {
      id: d.id,
      title: cleanDrillTitle(d.title),
      meta: [category, where].filter(Boolean).join(' · '),
      trainerScenario,
      steps: d.instructions?.trim() || null,
      goal: d.success_metric?.trim() || null,
      ...(drillHasMoments(d) ? { hasMoments: true } : {}),
      ...coachingDrillExtras(d, trainerScenario),
    }
  })
}

/** Match-stats label, why line, stat line and Beta tag for a coaching drill (VOD drills get none but Beta). */
export function coachingDrillExtras(
  d: CoachingDrillSourceFields,
  scenario: string | null | undefined,
): Pick<MatchDrillRow, 'fromMatches' | 'why' | 'stat' | 'beta'> {
  const fromMatches = isMatchStatsDrill(d)
  return {
    fromMatches,
    why: fromMatches ? d.why?.trim() || null : null,
    stat: fromMatches ? coachingStatLine(d.stat) : null,
    beta: d.beta === true || isBetaScenario(scenario),
  }
}

/**
 * One rule for every game (cross-game pass 2026-11-02). The drill library, daily challenge and quick play are
 * general aim practice for every game. The focus, the focus reason on the guided session and the calibration
 * tool come from Valorant analyses, so only Valorant shows them. "Drills from your matches" are coach-assigned
 * for the player's game, so they always show (Nov 2026).
 * The note is the one honest line a non-Valorant player sees. Sensitivity: the trainer converts CS2 and
 * Deadlock (0.022°/count, upforge-trainer MouseSensitivity.gd); League has no aim sensitivity.
 */
export interface PracticeGameScope {
  matchCoaching: boolean
  /**
   * The aim trainer serves this game (API config trainer-scenarios.games: Valorant, CS2, Deadlock).
   * False for League: no guided session, daily challenge, quick play or drill library by default.
   */
  aimTrainer: boolean
  note: string | null
}

export function practiceGameScope(game: string | null | undefined): PracticeGameScope {
  switch (game) {
    case 'valorant':
    case null:
    case undefined:
      return { matchCoaching: true, aimTrainer: true, note: null }
    case 'cs2':
      return { matchCoaching: false, aimTrainer: true, note: 'These are general aim drills. Set the trainer to CS2 sensitivity in Settings › Trainer so they feel like your game. Drills the coach adds from your match stats are Valorant-only for now.' }
    case 'deadlock':
      return { matchCoaching: false, aimTrainer: true, note: 'These are general aim drills. Set the trainer to Deadlock sensitivity in Settings › Trainer so they feel like your game. Drills the coach adds from your match stats are Valorant-only for now.' }
    case 'lol':
      return { matchCoaching: false, aimTrainer: false, note: 'The aim trainer is for shooters, so League has no practice session here. Work on your next-match focus instead. League drills come with Riot stats coaching, on the match page of a recorded game.' }
    default:
      return { matchCoaching: false, aimTrainer: true, note: 'These are general aim drills. Drills the coach adds from your match stats are Valorant-only for now.' }
  }
}

/**
 * Coaching drills for the current game. Newer APIs filter by `?game=` and tag each row with its
 * `game`; a row without one (older API) is kept, since the API gave no way to tell.
 */
export function drillsForGame<T extends { game?: string | null }>(drills: readonly T[], game: string | null | undefined): T[] {
  if (!game) return [...drills]
  return drills.filter(d => d.game == null || d.game === game)
}

/**
 * The guided-session plan to show. A game without the aim trainer (League) has none, also when an
 * older API (no `?game=` support) still sends a Valorant plan.
 */
export function planForGame<T>(plan: T | null | undefined, game: string | null | undefined): T | null {
  return practiceGameScope(game).aimTrainer ? plan ?? null : null
}

/**
 * "Do this next" on Practice: one drill, so the player isn't left choosing between six sections.
 * The drill a match report just recommended (passed in the route) wins; then the player's top drill
 * from their matches. The focus plan and the guided session are handled by the page before/after this.
 */
export interface NextDrill {
  /** match_report: "Practise this" on a report; home_focus: Home's "Start drill"; match_drill: top drill from matches. */
  source: 'match_report' | 'home_focus' | 'match_drill'
  title: string
  why: string | null
  steps: string | null
  goal: string | null
  /** Trainer drill to launch, when there is one. */
  scenario: string | null
  matchDrillId: number | null
}

export interface PracticeRouteDrill { drill?: unknown; why?: unknown; scenario?: unknown; start?: unknown }

const routeText = (v: unknown, max: number): string | null => {
  const s = Array.isArray(v) ? v[0] : v
  return typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : null
}

/** Route link from a match report: `/training?drill=…&why=…&scenario=…`. */
export function practiceRouteFromReport(drill: { text: string; why?: string | null } | null, scenario: string | null): { path: string; query: Record<string, string> } {
  const query: Record<string, string> = {}
  if (drill?.text) query.drill = drill.text
  if (drill?.why) query.why = drill.why
  if (scenario) query.scenario = scenario
  return { path: '/training', query }
}

/**
 * Home "Start drill" links `/training?scenario=…&start=1`: the drill to start at once, or null.
 * Callers drop `start` from the URL before launching, so back / refresh never starts it again.
 */
export function routeDrillToStart(route: PracticeRouteDrill, known: (scenario: string) => boolean): string | null {
  if (routeText(route.start, 4) !== '1') return null
  const scenario = routeText(route.scenario, 64)
  return scenario && known(scenario) ? scenario : null
}

export function pickNextDrill(
  route: PracticeRouteDrill,
  matchDrills: readonly MatchDrillRow[],
  availableScenarios: readonly string[],
): NextDrill | null {
  const text = routeText(route.drill, 400)
  if (text) {
    const scenario = routeText(route.scenario, 64)
    return {
      source: 'match_report',
      title: text,
      why: routeText(route.why, 300),
      steps: null,
      goal: null,
      scenario: scenario && availableScenarios.includes(scenario) ? scenario : null,
      matchDrillId: null,
    }
  }
  // Home's "Start drill" sends the focus drill alone: lead with it.
  const homeScenario = routeText(route.scenario, 64)
  if (homeScenario && availableScenarios.includes(homeScenario)) {
    return { source: 'home_focus', title: '', why: null, steps: null, goal: null, scenario: homeScenario, matchDrillId: null }
  }
  const top = matchDrills[0]
  if (!top) return null
  return {
    source: 'match_drill',
    title: top.title,
    why: top.why ?? null,
    steps: top.steps,
    goal: top.goal,
    scenario: top.trainerScenario,
    matchDrillId: top.id,
  }
}

// ── Today's routine: the steps drawn along one line in the hero ───────────────
export interface RoutineStep {
  scenario: string
  /** "Warm-up · 1 min" */
  caption: string
  label: string
  /** The step the session is built around: drawn in the focus colour. */
  focus: boolean
}

/** Steps of the guided session (training plan), in order. The plan's own phase names are used. */
export function routineFromSession(
  steps: ReadonlyArray<SessionStepLike & { phase?: string }>,
  scenarioLabel: (key: string) => string,
): RoutineStep[] {
  return steps.map(s => ({
    scenario: String(s.scenario),
    caption: [s.phaseLabel, durationLabel(s.duration_seconds)].filter(Boolean).join(' · '),
    label: scenarioLabel(String(s.scenario)),
    focus: s.phase === 'focus',
  }))
}

/** Steps for a focus with no session plan: its drills, the first one being the point. */
export function routineFromDrills(
  drills: ReadonlyArray<{ scenario: string; label: string; durationSeconds: number }>,
): RoutineStep[] {
  return drills.map((d, i) => ({
    scenario: d.scenario,
    caption: durationLabel(d.durationSeconds),
    label: d.label,
    focus: i === 0,
  }))
}

// ── Drills, grouped by what they are for ──────────────────────────────────────
export type DrillGroupId = 'yours' | 'warmup' | 'beta' | 'more'

/** The loosen-up drills (training-suite review, Nov 2026): first in the recommended group, in this order. */
export const WARM_UP_SCENARIOS: readonly string[] = ['microflick', 'strafe_track', 'gridshot']

export interface DrillGroup<T> {
  id: DrillGroupId
  drills: T[]
}

/**
 * One group per job, in reading order, each drill in at most one group:
 * yours (picked from the player's matches or focus) → recommended (`warmup`: the warm-ups first) → beta →
 * everything else (free play and variants). An unlisted drill (left discovery, history kept) shows only when it
 * is picked for the player. Roles come from the API manifest (trainerScenarioRole).
 * Empty groups are left out, except `yours`, which the screen explains when it is empty.
 */
export function groupDrills<T extends { scenario: string; beta?: boolean }>(
  drills: readonly T[],
  yours: readonly string[],
  roleOf: (key: string) => TrainerScenarioRole = trainerScenarioRole,
): Array<DrillGroup<T>> {
  const mine = new Set(yours)
  const groups: Record<DrillGroupId, T[]> = { yours: [], warmup: [], beta: [], more: [] }
  for (const d of drills) {
    const role = roleOf(d.scenario)
    if (mine.has(d.scenario)) groups.yours.push(d)
    else if (d.beta || role === 'beta') groups.beta.push(d)
    else if (role === 'recommended') groups.warmup.push(d)
    else if (role !== 'unlisted') groups.more.push(d)
  }
  const order = (s: string) => (WARM_UP_SCENARIOS.includes(s) ? WARM_UP_SCENARIOS.indexOf(s) : WARM_UP_SCENARIOS.length)
  groups.yours.sort((a, b) => yours.indexOf(a.scenario) - yours.indexOf(b.scenario))
  groups.warmup.sort((a, b) => order(a.scenario) - order(b.scenario))
  return (['yours', 'warmup', 'beta', 'more'] as const)
    .map(id => ({ id, drills: groups[id] }))
    .filter(g => g.id === 'yours' || g.drills.length > 0)
}

// ── In your matches: one bar per match checked against the focus (measured, no claim of cause) ──
export interface FocusBar {
  /** Bar height, 0–1 of the tallest value shown. */
  height: number
  /** The match met the focus target. */
  hit: boolean
  value: number
}

export interface FocusBars {
  bars: FocusBar[]
  /** Where the starting point and the target sit on the same scale, 0–1. */
  baseline: number
  target: number
}

interface FocusLike {
  baseline: number
  target: number
  checks: ReadonlyArray<{ value: number; hit: boolean }>
}

/** The matches checked since the focus was set, oldest first, on one scale with baseline and target. */
export function focusBars(focus: FocusLike | null | undefined, max = 12): FocusBars | null {
  const checks = (focus?.checks ?? []).filter(c => typeof c.value === 'number' && Number.isFinite(c.value)).slice(-max)
  if (!focus || !checks.length || !Number.isFinite(focus.baseline)) return null
  const target = Number.isFinite(focus.target) ? focus.target : focus.baseline
  const top = Math.max(focus.baseline, target, ...checks.map(c => c.value))
  if (!(top > 0)) return null
  return {
    bars: checks.map(c => ({ height: Math.max(0, c.value) / top, hit: c.hit === true, value: c.value })),
    baseline: focus.baseline / top,
    target: target / top,
  }
}

/**
 * A guided session started from a "Do this next" hero practises that drill: its focus step uses the shown
 * drill (same difficulty and length), so the session never swaps in a different drill than the one on screen.
 * Warm-up and cool-down stay. No focus step (or no drill) = the plan as it is.
 */
export function planWithFocusDrill<T extends { phase?: string; scenario: string }>(plan: readonly T[], scenario: string | null | undefined): T[] {
  if (!scenario) return [...plan]
  const i = plan.findIndex(s => s.phase === 'focus')
  if (i < 0) return [...plan]
  return plan.map((s, j) => (j === i ? { ...s, scenario } : s))
}
