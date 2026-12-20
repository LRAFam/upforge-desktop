/**
 * One active focus (UXR1206-D1): the single habit every screen talks about until it is done.
 *
 * Picked as the habit that showed up in the most rounds over the player's last 10 ranked matches,
 * unless the player (or a coach) chose one. It stays put between visits until it is done; then the next
 * habit takes over. Newer API: the server judges it on before vs now (`before_after`: the rate before it
 * started against the rate since, with a band) and this file only says those numbers. Older API: done
 * after the target is hit 3 matches in a row (the local rule below).
 *
 * The server keeps the one active focus too (GET /api/focus `active`, same pick and done rules), so
 * web, notifications and the report agree with the app. When the server sends one, it wins: this file
 * then only adds the player's own counts around it. The local pick is the fallback for an older API.
 *
 * Pure: no Vue, no network. Inputs are the API's per-match focus metrics (GET /api/focus `history`,
 * oldest first, ranked, main account) joined with the match-report list (score and K/D/A), so the
 * round counts are the player's own numbers, never estimates.
 *
 * Kept out of focus.ts / focuses.ts on purpose: those two are copied to the web app.
 */
import { parseBeforeAfter, type Focus } from './focus'

/** How many recent matches the pick and the "costs you rounds" counts look at. */
export const FOCUS_WINDOW_MATCHES = 10
/** Older API only: on target this many matches in a row = done (newer APIs judge before vs now). */
export const FOCUS_DONE_STREAK = 3
/** Matches drawn in the trend next to the focus. */
export const FOCUS_TREND_MATCHES = 5
/** Fewest matches with a count before a habit may be picked automatically. */
export const MIN_PICK_MATCHES = 3
/** A finished habit is not picked automatically again for this long. */
export const DONE_COOLDOWN_MS = 30 * 86_400_000

export type FocusPicker = 'player' | 'coach' | 'auto'

/** How one habit is said and counted. `invert`: the metric is the good share (traded), the habit is the rest. */
export interface HabitDef {
  metric: string
  /** Short name: "Untraded deaths". */
  label: string
  /** What to do, as a headline: "Get traded when you die". */
  title: string
  /** What a single one is called in a count: "untraded death". */
  one: string
  many: string
  /** What the count is out of in a match. Null: no count (hit shares). 'clutches': counted from the match's clutch counts. */
  per: 'rounds' | 'deaths' | 'clutches' | null
  invert: boolean
  /** Lower share is better once `invert` is applied. */
  better: 'lower' | 'higher'
  /** One practical line for the next match. Says only what the number measures. */
  tip: string
  /**
   * Rare habits (clutches: 0–3 a match) are judged on events pooled over matches, never on one match:
   * picked only with `events` of them in the window, done once `events` since the start are on target.
   * Never picked automatically.
   */
  pooled?: { events: number; one: string; many: string }
}

/**
 * Valorant habits the focus can be (the API's FocusCatalogue keys). Head and leg hits have no round
 * count, so they are never picked automatically; the player can still choose them.
 */
export const VALORANT_HABITS: readonly HabitDef[] = [
  {
    metric: 'traded_death_rate', label: 'Untraded deaths', title: 'Die where a teammate can trade you',
    one: 'untraded death', many: 'untraded deaths', per: 'deaths', invert: true, better: 'lower',
    tip: 'Take first contact with a teammate close enough to trade.',
  },
  {
    metric: 'opening_death_rate', label: 'Opening deaths', title: 'Stop dying first',
    one: 'opening death', many: 'opening deaths', per: 'rounds', invert: false, better: 'lower',
    tip: 'Let a teammate or your utility take the first fight.',
  },
  {
    metric: 'zero_damage_round_rate', label: 'Zero-damage rounds', title: 'Deal damage every round',
    one: 'round with no damage', many: 'rounds with no damage', per: 'rounds', invert: false, better: 'lower',
    tip: 'Get one hit or some utility damage in each round before you die or save.',
  },
  {
    metric: 'headshot_hit_rate', label: 'Hits on the head', title: 'Aim at head height',
    one: 'head hit', many: 'head hits', per: null, invert: false, better: 'higher',
    tip: 'Keep your crosshair at head height while you move and clear angles.',
  },
  {
    metric: 'leg_hit_rate', label: 'Hits on the legs', title: 'Keep your shots off the legs',
    one: 'leg hit', many: 'leg hits', per: null, invert: false, better: 'lower',
    tip: 'Raise your crosshair to head height before you peek.',
  },
  {
    metric: 'clutch_win_rate', label: 'Clutches won', title: 'Win more of your clutches',
    one: 'clutch won', many: 'clutches won', per: 'clutches', invert: false, better: 'higher',
    tip: 'When you are last alive, check the spike timer, then take one fight at a time.',
    pooled: { events: 5, one: 'clutch', many: 'clutches' },
  },
]

export function habitDef(metric: string | null | undefined): HabitDef | null {
  return VALORANT_HABITS.find(h => h.metric === metric) ?? null
}

/** One ranked match: its focus metrics plus the round and death counts from its report. */
export interface FocusSample {
  matchId: string
  playedAt: string | null
  metrics: Record<string, number | null | undefined>
  /** Event counts for pooled habits (n went right, of happened); missing = not measured. */
  counts?: Record<string, { n: number; of: number } | null | undefined>
  rounds: number | null
  deaths: number | null
}

export interface HistoryRow { match_id: string; played_at: string | null; metrics: Record<string, number | null>; counts?: Record<string, { n: number; of: number } | null> }
export interface ReportRowLike {
  match_id: string
  score?: { ally?: number | null; enemy?: number | null } | null
  kda?: { kills?: number | null; deaths?: number | null; assists?: number | null } | null
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Join the API history (oldest first) with report rows by match id. Newest last, at most FOCUS_WINDOW_MATCHES. */
export function focusSamples(history: readonly HistoryRow[] | null | undefined, reports: readonly ReportRowLike[] | null | undefined): FocusSample[] {
  const byId = new Map((reports ?? []).filter(r => r && typeof r.match_id === 'string').map(r => [r.match_id, r]))
  return (history ?? [])
    .filter(h => h && typeof h.match_id === 'string' && h.metrics && typeof h.metrics === 'object')
    .slice(-FOCUS_WINDOW_MATCHES)
    .map((h) => {
      const r = byId.get(h.match_id)
      const ally = r?.score?.ally
      const enemy = r?.score?.enemy
      const deaths = r?.kda?.deaths
      return {
        matchId: h.match_id,
        playedAt: h.played_at ?? null,
        metrics: h.metrics,
        counts: h.counts && typeof h.counts === 'object' ? h.counts : undefined,
        rounds: num(ally) && num(enemy) && ally + enemy > 0 ? ally + enemy : null,
        deaths: num(deaths) && deaths >= 0 ? deaths : null,
      }
    })
}

/** The habit's share in one match (inverted for traded deaths), 0–1, or null when not measured. */
export function habitShare(h: HabitDef, s: FocusSample): number | null {
  const v = s.metrics[h.metric]
  if (!num(v) || v < 0 || v > 1) return null
  return h.invert ? 1 - v : v
}

/** A pooled habit's counts in one match, or null when not measured / none happened. */
export function habitEvents(h: HabitDef, s: FocusSample): { n: number; of: number } | null {
  const c = s.counts?.[h.metric]
  return c && num(c.n) && num(c.of) && c.of > 0 && c.n >= 0 && c.n <= c.of ? { n: c.n, of: c.of } : null
}

/** Pooled over samples: how many happened, how many went right, and the share (null below the minimum). */
export function pooledShare(h: HabitDef, samples: readonly FocusSample[]): { events: number; good: number; share: number | null } {
  let events = 0
  let good = 0
  for (const s of samples) {
    const e = habitEvents(h, s)
    if (e) { events += e.of; good += e.n }
  }
  const share = h.pooled && events >= h.pooled.events ? Math.round((good / events) * 1000) / 1000 : null
  return { events, good, share }
}

/** How many times it happened in one match ("6 untraded deaths"), or null without a count. */
export function habitCount(h: HabitDef, s: FocusSample): number | null {
  if (h.per === 'clutches') return habitEvents(h, s)?.n ?? null
  const share = habitShare(h, s)
  if (share == null || h.per == null) return null
  const of = h.per === 'rounds' ? s.rounds : s.deaths
  return of == null ? null : Math.round(share * of)
}

export interface HabitCost {
  habit: HabitDef
  /** Rounds it showed up in across the window; null when no match has a count. */
  rounds: number | null
  /** Matches with a count. */
  matches: number
  /** Average share over the window (inverted for traded deaths). */
  share: number | null
}

/** Every habit with data, the ones costing the most rounds first; habits with no count last. */
export function rankHabits(samples: readonly FocusSample[], habits: readonly HabitDef[] = VALORANT_HABITS): HabitCost[] {
  const window = samples.slice(-FOCUS_WINDOW_MATCHES)
  const rows = habits.map((habit) => {
    if (habit.pooled) {
      // Never ranked by rounds (never picked automatically); listed once there are enough events.
      const p = pooledShare(habit, window)
      return { habit, rounds: null, matches: window.filter(s => habitEvents(habit, s)).length, share: p.share }
    }
    const counts = window.map(s => habitCount(habit, s)).filter(num)
    const shares = window.map(s => habitShare(habit, s)).filter(num)
    return {
      habit,
      rounds: counts.length ? counts.reduce((a, b) => a + b, 0) : null,
      matches: counts.length,
      share: shares.length ? shares.reduce((a, b) => a + b, 0) / shares.length : null,
    }
  }).filter(r => r.share != null)
  return rows.sort((a, b) => {
    if (a.rounds != null && b.rounds != null) return b.rounds - a.rounds
    if (a.rounds != null) return -1
    if (b.rounds != null) return 1
    return 0
  })
}

/** The shared target rule (API FocusCatalogue::target / AI focus_target), on the habit's share. */
export function shareTarget(current: number, better: 'lower' | 'higher'): number | null {
  const t = better === 'lower' ? Math.max(0.10, Math.round(current * 0.6 * 100) / 100) : Math.min(0.90, Math.round(Math.max(current * 1.1, current + 0.01) * 100) / 100)
  return (better === 'lower' ? t >= current : t <= current) ? null : t
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** What is remembered between visits, per game (per signed-in user via the stale cache). */
export interface StoredFocus {
  v: 1
  metric: string
  by: FocusPicker
  /** When this habit became the focus: only matches after it count towards "done". */
  since: string
  /** Habit share at the start (median of the last 5) and the target, both after `invert`. */
  baseline: number
  target: number
  done: Array<{ metric: string; at: string; before: number; after: number }>
}

export function sanitizeStoredFocus(raw: unknown): StoredFocus | null {
  const s = raw as StoredFocus | null
  if (!s || s.v !== 1 || !habitDef(s.metric) || !['player', 'coach', 'auto'].includes(s.by)) return null
  if (!num(s.baseline) || !num(s.target) || Number.isNaN(Date.parse(s.since))) return null
  const done = Array.isArray(s.done)
    ? s.done.filter(d => d && habitDef(d.metric) && !Number.isNaN(Date.parse(d.at)) && num(d.before) && num(d.after)).slice(-20)
    : []
  return { v: 1, metric: s.metric, by: s.by, since: s.since, baseline: s.baseline, target: s.target, done }
}

/** Server focus as far as the selector needs it (GET /api/focus `focuses` / `active`). */
export interface ServerFocusLike extends Pick<Focus, 'id' | 'metric' | 'target' | 'baseline' | 'started_at'> {
  origin?: 'coach' | 'player'
  status?: string
  /** Who picked it (newer API): auto, the player, or their roster coach. */
  picked_by?: FocusPicker
  /** The roster coach who set it (picked_by coach). */
  coach?: { id: number; name: string | null } | null
  /** The player cannot change it: their roster coach set it. */
  locked?: boolean
  progress?: Partial<Focus['progress']> & { streak?: number; matches_left?: number }
  /** Newer API: before vs now with a band (see BeforeAfter in focus.ts). */
  before_after?: unknown
}

/** The server's before vs now for this habit, as habit shares (after `invert`). */
export interface HabitBeforeAfter {
  before: number
  beforeMatches: number
  /** matches: their last ranked matches before it started; starting_value: too few of those. */
  beforeSource: 'matches' | 'starting_value' | null
  now: number | null
  low: number | null
  high: number | null
  matches: number
  minMatches: number
  untilVerdict: number
  clears: boolean
  recheck: { status: string; value: number | null; matches: number | null } | null
}

export interface SelectInput {
  samples: readonly FocusSample[]
  stored: StoredFocus | null
  /** Active focuses on the server; one the player picked there (web or an older screen) is adopted. */
  serverFocuses?: readonly ServerFocusLike[]
  /** A human coach's pick, when there is one. Wins over everything else. */
  coachMetric?: string | null
  /** The server's one active focus (GET /api/focus `active`). When set, it is the focus; null = the server has none; undefined = older API. */
  serverActive?: ServerFocusLike | null
  /** The server's last finished focus, for the one "done" moment when the server moved on. */
  serverLastCompleted?: ServerFocusLike | null
  now?: number
}

export interface ActiveFocus {
  habit: HabitDef
  by: FocusPicker
  since: string
  /** "week 2" counting from `since`. */
  week: number
  baseline: number
  target: number
  /** Last FOCUS_TREND_MATCHES matches, oldest first: share and count (null when not counted). */
  trend: Array<{ matchId: string; share: number; count: number | null; hit: boolean }>
  /** Matches played since this became the focus, oldest first, on target or not. */
  checks: Array<{ matchId: string; hit: boolean }>
  /** On target this many matches in a row, newest backwards (since the focus started). */
  streak: number
  matchesLeft: number
  /** Newest match in the window, with this habit's count in it. */
  last: { matchId: string; share: number | null; count: number | null; of: number | null } | null
  /** Pooled habits: events since the focus started, how many went right, and how many are needed. */
  sample: { events: number; good: number; needed: number; share: number | null } | null
  /** Set by the player's roster coach: the player cannot change it. */
  locked: boolean
  /** The roster coach's name when they set it. */
  coachName: string | null
  /** Newer API: judged on before vs now (the server's numbers). Null on an older API and for pooled habits. */
  beforeAfter?: HabitBeforeAfter | null
}

/** `matches`: judged before vs now over this many matches (newer API); `events`: a pooled habit. */
export interface FocusDone { habit: HabitDef; before: number; after: number; events?: number; matches?: number }

export interface SelectResult {
  focus: ActiveFocus | null
  /** Every other habit with data, most rounds first: parked until the focus is done. */
  parked: HabitCost[]
  /** The state to remember (unchanged when nothing moved). */
  stored: StoredFocus | null
  /** A habit that just finished this run, for the one "done" moment. */
  justDone: FocusDone | null
}

const playedAfter = (s: FocusSample, since: string) => {
  const at = Date.parse(s.playedAt ?? '')
  return !Number.isNaN(at) && at > Date.parse(since)
}

const isHit = (share: number, target: number, better: 'lower' | 'higher') => (better === 'lower' ? share <= target : share >= target)

function startFocus(habit: HabitDef, by: FocusPicker, samples: readonly FocusSample[], now: number, done: StoredFocus['done'], serverTarget?: number | null): StoredFocus | null {
  let baseline: number
  if (habit.pooled) {
    // Rare events: the share over the whole window, and only with enough of them.
    const p = pooledShare(habit, samples.slice(-FOCUS_WINDOW_MATCHES))
    if (p.share == null) return null
    baseline = p.share
  } else {
    const shares = samples.slice(-5).map(s => habitShare(habit, s)).filter(num)
    if (!shares.length) return null
    baseline = Math.round(median(shares) * 1000) / 1000
  }
  const target = serverTarget ?? shareTarget(baseline, habit.better)
  if (target == null) return null
  return { v: 1, metric: habit.metric, by, since: new Date(now).toISOString(), baseline, target, done }
}

/** The server target for a habit, turned into the habit's own share (traded → untraded). */
function serverTargetFor(habit: HabitDef, server: readonly ServerFocusLike[] | undefined): number | null {
  const f = server?.find(x => x.metric === habit.metric && num(x.target))
  if (!f) return null
  return habit.invert ? Math.round((1 - f.target) * 1000) / 1000 : f.target
}

function autoPick(costs: readonly HabitCost[], done: StoredFocus['done'], now: number, exclude: string | null): HabitDef | null {
  const recentDone = new Set(done.filter(d => now - Date.parse(d.at) < DONE_COOLDOWN_MS).map(d => d.metric))
  const pick = costs.find(c => c.rounds != null && c.matches >= MIN_PICK_MATCHES && c.habit.metric !== exclude && !recentDone.has(c.habit.metric))
  return pick?.habit ?? null
}

const toShare = (h: HabitDef, v: number) => (h.invert ? Math.round((1 - v) * 1000) / 1000 : v)

/**
 * The server's before_after for a habit, as habit shares. Null on an older API (no block or not the
 * before_after rule), for pooled habits (they keep their own rule) and without a "before" number.
 */
export function habitBeforeAfter(h: HabitDef, f: ServerFocusLike | null | undefined): HabitBeforeAfter | null {
  if (h.pooled || f?.progress?.rule !== 'before_after') return null
  const ba = parseBeforeAfter(f.before_after)
  if (!ba || ba.judged_by === 'pooled' || ba.before == null) return null
  const sh = (v: number | null) => (v == null ? null : toShare(h, v))
  // An inverted habit (traded → untraded) flips the band too.
  const [low, high] = h.invert ? [sh(ba.now_high), sh(ba.now_low)] : [sh(ba.now_low), sh(ba.now_high)]
  return {
    before: toShare(h, ba.before),
    beforeMatches: ba.before_matches,
    beforeSource: ba.before_source,
    now: sh(ba.now),
    low,
    high,
    matches: ba.now_matches,
    minMatches: ba.min_matches,
    untilVerdict: ba.matches_until_verdict,
    clears: ba.clears_before,
    recheck: ba.recheck ? { ...ba.recheck, value: sh(ba.recheck.value) } : null,
  }
}

/** The server's active focus as the remembered state (habit shares, after `invert`). Null when unusable. */
export function storedFromServer(f: ServerFocusLike | null | undefined, done: StoredFocus['done'] = []): StoredFocus | null {
  const h = habitDef(f?.metric)
  if (!f || !h || (f.status ?? 'active') !== 'active' || !num(f.target) || !num(f.baseline)) return null
  const since = f.started_at && !Number.isNaN(Date.parse(f.started_at)) ? f.started_at : null
  if (!since) return null
  const by: FocusPicker = f.picked_by && ['auto', 'player', 'coach'].includes(f.picked_by) ? f.picked_by : f.origin === 'player' ? 'player' : 'auto'
  return { v: 1, metric: h.metric, by, since, baseline: toShare(h, f.baseline), target: toShare(h, f.target), done }
}

/**
 * The one active focus. The server's (GET /api/focus `active`) when it sent one. Otherwise, on an older
 * API: a coach's pick, then a habit the player chose on the server after the remembered one started, then
 * the remembered one, then the habit costing the most rounds. A focus on target FOCUS_DONE_STREAK matches
 * in a row is done and the next habit takes over.
 */
export function selectActiveFocus(input: SelectInput): SelectResult {
  const fromServer = storedFromServer(input.serverActive, input.stored?.done ?? [])
  if (fromServer) return fromServerFocus(input, fromServer)
  if (input.serverActive === null) {
    // A newer API said there is no focus yet (too few matches, or every habit passed recently): none here either.
    return { focus: null, parked: rankHabits(input.samples.slice(-FOCUS_WINDOW_MATCHES)), stored: input.stored, justDone: null }
  }
  const now = input.now ?? Date.now()
  const samples = input.samples.slice(-FOCUS_WINDOW_MATCHES)
  const costs = rankHabits(samples)
  let stored = input.stored
  const done = stored?.done ?? []
  let justDone: FocusDone | null = null

  const coach = habitDef(input.coachMetric)
  const recentlyDone = new Set(done.filter(d => now - Date.parse(d.at) < DONE_COOLDOWN_MS).map(d => d.metric))
  const playerOnServer = (input.serverFocuses ?? [])
    .filter(f => f.origin === 'player' && (f.status ?? 'active') === 'active' && habitDef(f.metric) && !recentlyDone.has(f.metric))
    .sort((a, b) => (Date.parse(b.started_at ?? '') || 0) - (Date.parse(a.started_at ?? '') || 0))[0]

  if (coach && stored?.metric !== coach.metric && costs.some(c => c.habit === coach)) {
    stored = startFocus(coach, 'coach', samples, now, done, serverTargetFor(coach, input.serverFocuses)) ?? stored
  } else if (playerOnServer && stored?.by !== 'coach' && stored?.metric !== playerOnServer.metric
    // A pick the player made (web, older screen) beats an automatic one; a newer local choice beats it.
    && (!stored || stored.by === 'auto' || Date.parse(playerOnServer.started_at ?? '') > Date.parse(stored.since))) {
    const h = habitDef(playerOnServer.metric)!
    stored = startFocus(h, 'player', samples, now, done, serverTargetFor(h, input.serverFocuses)) ?? stored
  }

  // Done: on target in each of the last FOCUS_DONE_STREAK matches since it started.
  let doneList = done
  if (stored) {
    const h = habitDef(stored.metric)!
    const since = samples.filter(s => playedAfter(s, stored!.since)).map(s => habitShare(h, s)).filter(num)
    const tail = since.slice(-FOCUS_DONE_STREAK)
    const pooled = h.pooled ? pooledShare(h, samples.filter(s => playedAfter(s, stored!.since))) : null
    if (pooled) {
      // Done on every event since the start, once there are enough (never on one match's clutches).
      if (pooled.share != null && isHit(pooled.share, stored.target, h.better)) {
        justDone = { habit: h, before: stored.baseline, after: pooled.share, events: pooled.events }
        doneList = [...done, { metric: h.metric, at: new Date(now).toISOString(), before: stored.baseline, after: pooled.share }].slice(-20)
        stored = null
      }
    } else if (tail.length === FOCUS_DONE_STREAK && tail.every(v => isHit(v, stored!.target, h.better))) {
      const after = Math.round((tail.reduce((a, b) => a + b, 0) / tail.length) * 1000) / 1000
      justDone = { habit: h, before: stored.baseline, after }
      doneList = [...done, { metric: h.metric, at: new Date(now).toISOString(), before: stored.baseline, after }].slice(-20)
      stored = null
    }
  }

  if (!stored) {
    const pick = autoPick(costs, doneList, now, justDone?.habit.metric ?? null)
    if (pick) stored = startFocus(pick, 'auto', samples, now, doneList, serverTargetFor(pick, input.serverFocuses))
  }

  if (!stored) {
    // Nothing left to pick (no data yet, or every habit finished recently).
    return { focus: null, parked: costs, stored: justDone ? null : input.stored, justDone }
  }

  return { ...describe(stored, samples, costs, now, null), justDone }
}

/** The server decides the focus and when it is done; the counts around it come from the player's matches. */
function fromServerFocus(input: SelectInput, stored: StoredFocus): SelectResult {
  const now = input.now ?? Date.now()
  const samples = input.samples.slice(-FOCUS_WINDOW_MATCHES)
  const costs = rankHabits(samples)
  // The one "done" moment: the habit remembered last time is the server's newest achieved focus.
  let justDone: FocusDone | null = null
  let done = stored.done
  const prev = input.stored
  const last = input.serverLastCompleted
  const lastHabit = habitDef(last?.metric)
  if (prev && prev.metric !== stored.metric && last?.status === 'achieved' && lastHabit && lastHabit.metric === prev.metric) {
    const ba = habitBeforeAfter(lastHabit, last)
    const checks = (last as ServerFocusLike & { checks?: Array<{ value?: unknown }> }).checks ?? []
    const values = checks.map(c => c?.value).filter(num).map(v => toShare(lastHabit, v)).slice(-FOCUS_DONE_STREAK)
    const after = values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 1000) / 1000 : prev.target
    // Newer API: the server's before → now over the matches it counted.
    justDone = ba?.now != null
      ? { habit: lastHabit, before: ba.before, after: ba.now, matches: ba.matches }
      : { habit: lastHabit, before: prev.baseline, after }
    done = [...done, { metric: lastHabit.metric, at: new Date(now).toISOString(), before: justDone.before, after: justDone.after }].slice(-20)
  }
  const server = input.serverActive!
  const res = describe({ ...stored, done }, samples, costs, now, server)
  return { ...res, justDone }
}

function describe(s: StoredFocus, samples: readonly FocusSample[], costs: HabitCost[], now: number, server: ServerFocusLike | null): Omit<SelectResult, 'justDone'> {
  const habit = habitDef(s.metric)!
  const trend = samples.slice(-FOCUS_TREND_MATCHES).flatMap((m) => {
    const share = habitShare(habit, m)
    return share == null ? [] : [{ matchId: m.matchId, share, count: habitCount(habit, m), hit: isHit(share, s.target, habit.better) }]
  })
  const checks = samples.filter(m => playedAfter(m, s.since)).flatMap((m) => {
    const share = habitShare(habit, m)
    return share == null ? [] : [{ matchId: m.matchId, hit: isHit(share, s.target, habit.better) }]
  })
  let streak = 0
  for (let i = checks.length - 1; i >= 0 && checks[i].hit; i--) streak++
  // The server counted every ranked match it saw (this PC may hold fewer): its run wins when it sent one.
  const serverStreak = server?.progress?.streak
  if (num(serverStreak) && serverStreak >= 0) streak = Math.min(FOCUS_DONE_STREAK, serverStreak)
  const newest = samples[samples.length - 1]
  const last = newest
    ? { matchId: newest.matchId, share: habitShare(habit, newest), count: habitCount(habit, newest), of: habit.per === 'rounds' ? newest.rounds : habit.per === 'deaths' ? newest.deaths : habit.per === 'clutches' ? habitEvents(habit, newest)?.of ?? null : null }
    : null
  const pooledSince = habit.pooled ? pooledShare(habit, samples.filter(m => playedAfter(m, s.since))) : null
  const beforeAfter = habitBeforeAfter(habit, server)
  const sinceMs = Date.parse(s.since)
  return {
    focus: {
      habit,
      by: s.by,
      since: s.since,
      week: Math.max(1, Math.floor((now - sinceMs) / (7 * 86_400_000)) + 1),
      baseline: s.baseline,
      target: s.target,
      trend,
      checks,
      streak,
      // Newer API: matches until the server first judges it; older API: until 3 in a row.
      matchesLeft: beforeAfter ? beforeAfter.untilVerdict : Math.max(0, FOCUS_DONE_STREAK - streak),
      last,
      sample: pooledSince && habit.pooled ? { events: pooledSince.events, good: pooledSince.good, needed: habit.pooled.events, share: pooledSince.share } : null,
      locked: server?.locked === true,
      coachName: s.by === 'coach' && typeof server?.coach?.name === 'string' && server.coach.name.trim() ? server.coach.name.trim() : null,
      beforeAfter,
    },
    parked: costs.filter(c => c.habit.metric !== habit.metric),
    stored: s,
  }
}

/** The player picks a habit ("Change focus"). Null when it has no data to start from. */
export function chooseFocus(metric: string, samples: readonly FocusSample[], stored: StoredFocus | null, now = Date.now(), serverFocuses?: readonly ServerFocusLike[]): StoredFocus | null {
  const h = habitDef(metric)
  if (!h) return null
  if (stored?.metric === metric) return { ...stored, by: 'player' }
  return startFocus(h, 'player', samples.slice(-FOCUS_WINDOW_MATCHES), now, stored?.done ?? [], serverTargetFor(h, serverFocuses))
}

// ── Words ───────────────────────────────────────────────────────────────────

export const pctText = (v: number): string => `${Math.round(v * 100)}%`
const countText = (n: number, h: HabitDef) => `${n} ${n === 1 ? h.one : h.many}`

/** The coach's one sentence with the number: "6 of your 14 deaths last match went untraded." */
export function focusSentence(f: ActiveFocus): string {
  const h = f.habit
  const l = f.last
  let fact = ''
  if (h.metric === 'clutch_win_rate') {
    fact = l?.count != null && l.of != null
      ? `You won ${l.count} of ${l.of} ${l.of === 1 ? 'clutch' : 'clutches'} last match.`
      : 'You were not left in a clutch last match.'
  } else if (l?.count != null && l.of != null) {
    if (h.metric === 'traded_death_rate') fact = `${l.count} of your ${l.of} deaths last match went untraded.`
    else if (h.metric === 'opening_death_rate') fact = `You died first in ${l.count} of ${l.of} rounds last match.`
    else if (h.metric === 'zero_damage_round_rate') fact = `${l.count} of ${l.of} rounds last match ended with no damage from you.`
  } else if (l?.share != null) {
    fact = h.metric === 'headshot_hit_rate' ? `${pctText(l.share)} of your hits last match were on the head.`
      : h.metric === 'leg_hit_rate' ? `${pctText(l.share)} of your hits last match were on the legs.`
        : `${h.label}: ${pctText(l.share)} last match.`
  }
  return [fact, h.tip].filter(Boolean).join(' ')
}

const ofYour = (h: HabitDef) => (h.per === 'rounds' ? ' of your rounds' : h.per === 'deaths' ? ' of your deaths' : h.per === 'clutches' ? ' of your clutches' : ' of your hits')
const ofShort = (h: HabitDef) => (h.per === 'rounds' ? ' of rounds' : h.per === 'deaths' ? ' of deaths' : h.per === 'clutches' ? ' of clutches' : ' of hits')
const habitFmt = (h: HabitDef) => (v: number, withUnit = true) => `${pctText(v)}${withUnit ? ofShort(h) : ''}`
const matchesText = (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`

/**
 * "Before 30% of deaths (your last 20 matches) → now 24% of deaths, over 9 matches" (same words as the
 * web). '' without the server's before/after.
 */
export function focusBeforeAfterLine(f: Pick<ActiveFocus, 'habit'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): string {
  const ba = f.beforeAfter
  if (!ba) return ''
  const fmt = habitFmt(f.habit)
  const source = ba.beforeSource === 'matches' ? `your last ${matchesText(ba.beforeMatches)}` : 'where this focus started'
  const before = `Before ${fmt(ba.before)} (${source})`
  if (ba.now == null || ba.matches === 0) return before
  return `${before} → now ${fmt(ba.now)}, over ${matchesText(ba.matches)}`
}

/** The band in plain words: "Likely between 20% and 28% of deaths: clearly better than before." '' until 2 matches. */
export function focusBandLine(f: Pick<ActiveFocus, 'habit'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): string {
  const ba = f.beforeAfter
  if (!ba || ba.low == null || ba.high == null || ba.matches < 2) return ''
  const fmt = habitFmt(f.habit)
  const range = `Likely between ${fmt(ba.low, false)} and ${fmt(ba.high)}`
  if (ba.clears) return `${range}: clearly better than before.`
  if (ba.untilVerdict > 0) return `${range}. Too early to call.`
  return `${range}: not clearly better than before yet.`
}

/** "Done when it's at most 19% of your deaths for 3 matches in a row." (newer API: judged before vs now) */
export function focusDoneRule(f: Pick<ActiveFocus, 'habit' | 'target'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): string {
  const h = f.habit
  const ba = f.beforeAfter
  if (ba && !h.pooled) {
    return `Judged after ${matchesText(ba.minMatches)}: it passes when it's clearly ${h.better === 'lower' ? 'lower' : 'higher'} than before (${pctText(ba.before)}${ofYour(h)}).`
  }
  if (h.pooled) return `Done when you win at least ${pctText(f.target)} of your ${h.pooled.many} since this focus started, over at least ${h.pooled.events} of them.`
  const of = ofYour(h)
  return `Done when it's ${h.better === 'lower' ? 'at most' : 'at least'} ${pctText(f.target)}${of} for ${FOCUS_DONE_STREAK} matches in a row.`
}

/** "9 → 6" over the trend (counts when every match has one, else shares); '' with fewer than 2 matches. */
export function focusTrendLine(f: Pick<ActiveFocus, 'trend'>): string {
  if (f.trend.length < 2) return ''
  const first = f.trend[0]
  const lastT = f.trend[f.trend.length - 1]
  const counts = f.trend.every(t => t.count != null)
  return counts ? `${first.count} → ${lastT.count}` : `${pctText(first.share)} → ${pctText(lastT.share)}`
}

/** "Lost 9–13 on Bind · 6 untraded deaths" (the parts that are known). */
export function lastMatchHeadline(
  f: Pick<ActiveFocus, 'habit' | 'last'>,
  report: { won?: boolean | null; score?: { ally?: number | null; enemy?: number | null } | null; map?: string | null } | null,
  mapLabel: (m: string) => string = m => m,
): string {
  const parts: string[] = []
  const a = report?.score?.ally
  const e = report?.score?.enemy
  if (num(a) && num(e)) {
    const word = report?.won === true ? 'Won' : report?.won === false ? 'Lost' : a === e ? 'Drew' : 'Played'
    parts.push(`${word} ${a}–${e}${report?.map ? ` on ${mapLabel(report.map)}` : ''}`)
  } else if (report?.map) parts.push(mapLabel(report.map))
  if (f.last?.count != null) parts.push(countText(f.last.count, f.habit))
  else if (f.last?.share != null) parts.push(`${f.habit.label.toLowerCase()} ${pctText(f.last.share)}`)
  return parts.join(' · ')
}

/** "4 more habits are parked until this one's done: opening deaths, zero-damage rounds." */
export function parkedLine(parked: readonly HabitCost[]): string {
  if (!parked.length) return ''
  const names = parked.map(p => p.habit.label.toLowerCase()).join(', ')
  return `${parked.length} more habit${parked.length === 1 ? ' is' : 's are'} parked until this one's done: ${names}.`
}

/** "Showed up in 31 rounds over your last 10 matches" (or the share when there is no count). */
export function costLine(c: HabitCost): string {
  if (c.habit.pooled && c.share != null) return `${pctText(c.share)} of ${c.habit.pooled.many} won over your last ${plural(c.matches)}`
  if (c.rounds != null) return `${c.rounds} ${c.habit.per === 'deaths' ? (c.rounds === 1 ? 'death' : 'deaths') : (c.rounds === 1 ? 'round' : 'rounds')} over your last ${plural(c.matches)}`
  return c.share != null ? `${pctText(c.share)} on average` : ''
}
const plural = (n: number) => `${n} ${n === 1 ? 'match' : 'matches'}`

/** The "after you play" count: "2 matches left", or for a pooled habit "3 more clutches to go". */
export function focusLeftLine(f: Pick<ActiveFocus, 'habit' | 'matchesLeft' | 'sample'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): string {
  const ba = f.beforeAfter
  if (ba && !f.habit.pooled) {
    if (ba.untilVerdict > 0) return `${ba.untilVerdict} more ${ba.untilVerdict === 1 ? 'match' : 'matches'} until it's judged`
    return ba.now != null ? `Before ${pctText(ba.before)} → now ${pctText(ba.now)}` : `Before ${pctText(ba.before)}`
  }
  if (f.habit.pooled && f.sample) {
    const left = Math.max(0, f.sample.needed - f.sample.events)
    if (left > 0) return `${left} more ${left === 1 ? f.habit.pooled.one : f.habit.pooled.many} to go`
    return `${f.sample.good} of ${f.sample.events} ${f.habit.pooled.many} won so far`
  }
  return f.matchesLeft === 1 ? '1 match left' : `${f.matchesLeft} matches left`
}

/** How the focus is checked, in one line. */
export function focusCheckLine(f: Pick<ActiveFocus, 'habit'> & Pick<Partial<ActiveFocus>, 'beforeAfter'>): string {
  const p = f.habit.pooled
  const ba = f.beforeAfter
  if (ba && !p) {
    if (ba.matches === 0) {
      return `${focusBeforeAfterLine(f)}. Each new ranked match is added to "now"; it's judged after ${matchesText(ba.minMatches)} against ${ba.beforeSource === 'matches' ? 'your matches before it' : 'where it started'}.`
    }
    return [`${focusBeforeAfterLine(f)}.`, focusBandLine(f)].filter(Boolean).join(' ')
  }
  if (p) return `Each new ranked match adds its ${p.many}. A match without one doesn't count. Judged once you've had ${p.events} ${p.many}, not on one match.`
  return `Each new ranked match is checked for ${f.habit.many}. It's done after ${FOCUS_DONE_STREAK} matches in a row on target.`
}

/** The "focus done" line: "Clutches won: 20% → 60% over your last 5 clutches." */
export function focusDoneLine(d: FocusDone): string {
  if (d.matches != null && !d.habit.pooled) {
    const fmt = habitFmt(d.habit)
    return `${d.habit.label}: before ${fmt(d.before)} → now ${fmt(d.after)}, over ${matchesText(d.matches)}.`
  }
  if (d.habit.pooled) return `${d.habit.label}: ${pctText(d.before)} → ${pctText(d.after)} over your last ${d.events ?? d.habit.pooled.events} ${d.habit.pooled.many}.`
  return `${d.habit.label}: ${pctText(d.before)} → ${pctText(d.after)} over your last ${FOCUS_DONE_STREAK} matches. On target ${FOCUS_DONE_STREAK} in a row.`
}

/** "Picked because it cost you the most rounds" / "You picked this" / "Set by your coach". */
export function pickerLine(by: FocusPicker, coachName?: string | null): string {
  if (by === 'player') return 'You picked this focus.'
  if (by === 'coach') return coachName ? `Set by your coach, ${coachName}.` : 'Set by your coach.'
  return 'Picked because it showed up in the most rounds over your last 10 matches.'
}

/** Rounds of the last match to rewatch for this habit, from its report facts and coach notes (1-based, at most 3). */
export function roundsToRewatch(
  metric: string,
  facts: { first_death_rounds?: unknown; zero_damage_rounds?: unknown; extras?: { situations?: { clutches?: unknown } | null } | null } | null | undefined,
  watch: ReadonlyArray<{ round?: unknown; finding_id?: unknown; why?: unknown }> | null | undefined,
): Array<{ round: number; why: string | null }> {
  const FINDINGS: Record<string, string[]> = {
    traded_death_rate: ['trades', 'untraded', 'untraded_isolated', 'missed_trades'],
    opening_death_rate: ['opening_deaths', 'early_opening_deaths', 'opening_duels'],
    zero_damage_round_rate: ['zero_damage'],
    headshot_hit_rate: ['aim', 'headshots', 'low_headshot'],
    leg_hit_rate: ['aim_legs', 'leg_hits'],
    clutch_win_rate: ['clutches', 'clutch'],
  }
  const out: Array<{ round: number; why: string | null }> = []
  const seen = new Set<number>()
  const add = (round: unknown, why: unknown) => {
    if (!Number.isInteger(round) || (round as number) < 1 || (round as number) > 40 || seen.has(round as number) || out.length >= 3) return
    seen.add(round as number)
    out.push({ round: round as number, why: typeof why === 'string' && why.trim() ? why.trim().slice(0, 90) : null })
  }
  for (const w of watch ?? []) if (FINDINGS[metric]?.includes(String(w?.finding_id ?? ''))) add(w.round, w.why)
  const list = metric === 'opening_death_rate' ? facts?.first_death_rounds : metric === 'zero_damage_round_rate' ? facts?.zero_damage_rounds : null
  if (Array.isArray(list)) for (const r of list) add(r, null)
  const clutches = metric === 'clutch_win_rate' ? facts?.extras?.situations?.clutches : null
  if (Array.isArray(clutches)) {
    // Lost clutches first: those are the ones to rewatch.
    const rows = clutches.filter((c): c is { n: number; vs: number; won?: unknown } => !!c && Number.isInteger(c.n) && Number.isInteger(c.vs))
    for (const c of [...rows.filter(c => c.won === false), ...rows.filter(c => c.won !== false)]) {
      add(c.n, `1v${c.vs} clutch${c.won === true ? ', won' : c.won === false ? ', lost' : ''}`)
    }
  }
  return out
}
