import { reactive } from 'vue'
import releaseNotes from '../../release-notes.json'
import type { FocusMomentsHabit, FocusMomentsResult } from '../../electron/main/ipc/focus-moments-ipc'
import { habitCount, habitDef, habitEvents, pooledShare, type ActiveFocus, type FocusSample } from './active-focus'
import { groupByMatch, momentMatchLine, momentsHeading } from './focus-moments'
import type { Landing } from './whats-new-landing'

/**
 * "What's new" after an app update. release-notes.json (repo root) is the one source: the in-app
 * takeover, the Help list and the GitHub release body (scripts/publish-release.cjs) all read it.
 * A version bump without an entry fails src/lib/whats-new.test.ts, so CI blocks the release tag.
 *
 * Two kinds of entry:
 * - highlight: a full-screen takeover on the first launch after the update (intro, one screen per
 *   highlight, then "Also in X"). Media lives in src/assets/whats-new/<version>/.
 * - minor: a one-line summary. Never pops up; only listed in Help → What's new.
 */
/** `position`: optional CSS object-position for the crop (default "50% 40%"). */
export interface WhatsNewMedia { image: string; video?: string; position?: string }
export interface WhatsNewHighlight {
  label: string
  title: string
  line: string
  media: WhatsNewMedia
  action: { label: string; route: string }
  /** Optional: open this screen on the player's own number (see PersonalScreen). */
  personal?: WhatsNewPersonal
}

/**
 * A "your patch" highlight: the screen leads with the player's own number, worked out by a resolver from
 * data the app already loads (focus state, focus moments, match history). Copy lives here; `{name}`
 * fills in from the resolver. Any failure or missing data uses `fallback` (or `empty` when we know the
 * player simply has no ranked matches yet), never a guessed number.
 */
export type PersonalKey = 'focus_rounds' | 'clutch_progress' | 'untraded_last_match'
export interface PersonalCopy {
  /** The T1 sentence that follows the big number. */
  sentence: string
  /** One muted line under it. */
  muted: string
  /** The red action's label. */
  action: string
  /** Optional faint line in the footer. */
  note?: string
}
export interface PersonalFixedCopy extends PersonalCopy {
  /** Shown muted in place of the player's number (a plain fact, true for everyone). */
  number: string
  /** Faint suffix after the number ("/ 5"). */
  of?: string
}
export interface WhatsNewPersonal {
  key: PersonalKey
  /** Copy per resolver variant ("default", "none", "locked", ...). */
  copy: Record<string, PersonalCopy>
  /** Known to have no ranked matches yet. Defaults to `fallback`. */
  empty?: PersonalFixedCopy
  /** Anything else: no data, an error, a habit without a count. */
  fallback: PersonalFixedCopy
  /** Where the red action lands when the resolver doesn't say. */
  land: Landing
}
export interface WhatsNewAlso { area: string; text: string }
export interface HighlightRelease {
  version: string
  date: string
  kind: 'highlight'
  headline: string
  hero: string
  highlights: WhatsNewHighlight[]
  /** Optional big title on the "Also in X" screen. */
  alsoTitle?: string
  also: WhatsNewAlso[]
}
export interface MinorRelease { version: string; date: string; kind: 'minor'; summary: string }
export type ReleaseNote = HighlightRelease | MinorRelease

/** localStorage key: the newest version the player has seen (or skipped as a fresh install). */
export const WHATS_NEW_SEEN_KEY = 'upforge_whats_new_seen'

/** Compares x.y.z versions numerically; pre-release tails are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('-')[0].split('.').map(n => Number(n) || 0)
  const pb = b.split('-')[0].split('.').map(n => Number(n) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

const newestFirst = (a: ReleaseNote, b: ReleaseNote) => compareVersions(b.version, a.version)

export const RELEASE_NOTES: readonly ReleaseNote[] = [...(releaseNotes as ReleaseNote[])].sort(newestFirst)

/** Entries newer than `after` (exclusive, null = all) up to `upTo` (inclusive), newest first. */
export function notesBetween(after: string | null, upTo: string, all: readonly ReleaseNote[] = RELEASE_NOTES): ReleaseNote[] {
  return all
    .filter(e => compareVersions(e.version, upTo) <= 0 && (after === null || compareVersions(e.version, after) > 0))
    .sort(newestFirst)
}

/** One line for a version when it is listed under another update's "Also" screen. */
export function oneLine(e: ReleaseNote): string {
  return e.kind === 'minor' ? e.summary : e.headline
}

export interface Takeover { release: HighlightRelease; extra: WhatsNewAlso[] }

export interface LaunchDecision {
  /** The takeover to show now, or null. */
  takeover: Takeover | null
  /** Store `current` as seen straight away (nothing to show). Otherwise it is stored when the takeover closes. */
  markSeenNow: boolean
}

/**
 * What to show on launch.
 * - Same version as last time (or a downgrade): nothing.
 * - Never stored and not onboarded yet: a fresh install. Nothing; this version counts as seen.
 * - Never stored but already onboarded: updated from a build before this existed. This version only.
 * - Otherwise every version since the last one seen. If any is a highlight, the newest highlight's
 *   takeover, with each other version as one line on its "Also" screen. Only minor ones: nothing.
 */
export function whatsNewOnLaunch(opts: {
  lastSeen: string | null
  current: string
  onboarded: boolean
  all?: readonly ReleaseNote[]
}): LaunchDecision {
  const { lastSeen, current, onboarded, all = RELEASE_NOTES } = opts
  if (lastSeen && compareVersions(lastSeen, current) >= 0) return { takeover: null, markSeenNow: lastSeen !== current }
  if (!lastSeen && !onboarded) return { takeover: null, markSeenNow: true }
  const range = lastSeen ? notesBetween(lastSeen, current, all) : all.filter(e => e.version === current)
  const release = range.find((e): e is HighlightRelease => e.kind === 'highlight')
  if (!release) return { takeover: null, markSeenNow: true }
  const extra = range.filter(e => e !== release).map(e => ({ area: e.version, text: oneLine(e) }))
  return { takeover: { release, extra }, markSeenNow: false }
}

export function readWhatsNewSeen(store: Pick<Storage, 'getItem'> | null = safeStorage()): string | null {
  try { return store?.getItem(WHATS_NEW_SEEN_KEY) || null } catch { return null }
}

export function writeWhatsNewSeen(version: string, store: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { store?.setItem(WHATS_NEW_SEEN_KEY, version) } catch { /* ignore */ }
}

function safeStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

/** Bundled media, keyed by path under src/assets/whats-new (e.g. "3.4.48/hero.webp"). */
const mediaUrls: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob('../assets/whats-new/**/*.{webp,jpg,jpeg,png,webm,mp4}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>)
    .map(([k, v]) => [k.replace('../assets/whats-new/', ''), v]),
)

export function whatsNewMediaUrl(path: string | undefined): string | undefined {
  return path ? mediaUrls[path] : undefined
}

/** "8 Dec", or "8 Dec 2026" with the year. */
export function formatNoteDate(date: string, withYear = false): string {
  const d = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

// ── Your patch: personal numbers ─────────────────────────────────────────────

/** What the resolvers read. `hasData`: focus data was read (cache or network); false after an error. */
export interface PersonalInputs {
  hasData: boolean
  focus: ActiveFocus | null
  /** Last ranked matches with focus metrics, oldest first (useActiveFocus samples). */
  samples: readonly FocusSample[]
  /** Match-report rows (map names for the clutch strip). */
  reports: ReadonlyArray<{ match_id: string; map?: string | null }>
  /** Focus moments by metric; missing = not loaded or failed. */
  moments: Readonly<Record<string, FocusMomentsHabit | undefined>>
}

export interface ProofRow { label: string; acts: string[] }
export type Proof =
  | { kind: 'rounds'; heading: string; groups: Array<{ line: string; rows: ProofRow[] }>; more: number }
  | { kind: 'clutch'; strip: Array<{ key: string; map: string; won: number; lost: number }>; have: number; need: number; rows: Array<{ label: string; line: string }> }
  | { kind: 'clip' }

/** A resolver's answer: the number, which copy variant, the values for `{name}`, and the proof. */
export interface PersonalResolved {
  number: number
  of?: string
  variant: string
  vars: Record<string, string | number>
  proof: Proof
  land?: Landing
}
/** `empty`: the player has no ranked matches yet. Null: anything else we can't stand behind. */
export type PersonalResolution = PersonalResolved | 'empty' | null

const CLUTCH = 'clutch_win_rate'
const TRADED = 'traded_death_rate'
const matchesWord = (n: number, ranked = false) => `${n} ${ranked ? 'ranked ' : ''}${n === 1 ? 'match' : 'matches'}`
const rowActs = (m: FocusMomentsHabit['moments'][number]): string[] => [
  'Report', ...(m.opens.map ? ['Your map'] : []), ...(m.opens.replayStats ? ['Shooting'] : []), ...(m.opens.rerun ? ['Rerun this death'] : []),
]

/** Rows shown in the rounds proof. */
export const PROOF_ROWS = 6

function roundsProof(habit: NonNullable<ReturnType<typeof habitDef>>, h: FocusMomentsHabit, mapLabel: (m: string) => string): Proof {
  const shown = h.moments.slice(0, PROOF_ROWS)
  return {
    kind: 'rounds',
    heading: momentsHeading(habit, h),
    groups: groupByMatch(shown).map(g => ({ line: momentMatchLine(g.rows[0], mapLabel) || 'Match', rows: g.rows.map(m => ({ label: m.label, acts: rowActs(m) })) })),
    more: Math.max(0, h.moments.length - shown.length),
  }
}

/** "65 untraded deaths in your last 10 matches": the rounds behind the active focus. */
export function resolveFocusRounds(i: PersonalInputs, mapLabel: (m: string) => string = s => s): PersonalResolution {
  if (!i.hasData) return null
  if (!i.samples.length) return 'empty'
  const habit = i.focus?.habit
  const h = habit ? i.moments[habit.metric] : undefined
  if (!habit || !h || !h.perMoment || h.count == null || h.count !== h.moments.length || h.matchesCounted < 1) return null
  const unit = habit.pooled ?? habit
  return {
    number: h.count,
    variant: h.count ? 'default' : 'none',
    vars: { many: h.count === 1 ? unit.one : unit.many, matches: matchesWord(h.matchesCounted) },
    proof: roundsProof(habit, h, mapLabel),
  }
}

/** "3 / 5 clutches in your last 10 ranked": progress toward Clutches won as a focus. */
export function resolveClutchProgress(i: PersonalInputs, mapLabel: (m: string) => string = s => s): PersonalResolution {
  if (!i.hasData) return null
  if (!i.samples.length) return 'empty'
  // Clutch counts arrive per match in `counts`; an API without them can't say "0".
  if (!i.samples.some(s => s.counts && typeof s.counts === 'object')) return null
  const habit = habitDef(CLUTCH)!
  const need = habit.pooled!.events
  const { events } = pooledShare(habit, i.samples)
  const maps = new Map(i.reports.map(r => [r.match_id, r.map ?? null]))
  const strip = i.samples.map((s) => {
    const e = habitEvents(habit, s)
    const map = maps.get(s.matchId)
    return { key: s.matchId, map: map ? mapLabel(map) : '', won: e?.n ?? 0, lost: e ? e.of - e.n : 0 }
  })
  const listed = i.moments[CLUTCH]
  const rows = (listed?.perMoment ? listed.moments : []).slice(0, 3).map(m => ({ label: m.label, line: momentMatchLine(m, mapLabel) }))
  const isFocus = i.focus?.habit.metric === CLUTCH
  const variant = isFocus ? 'focus' : events >= need ? 'unlocked' : 'locked'
  return {
    number: events,
    of: `/ ${need}`,
    variant,
    vars: { matches: matchesWord(i.samples.length, true), left: Math.max(0, need - events), need },
    proof: { kind: 'clutch', strip, have: Math.min(events, need), need, rows },
    land: isFocus ? { kind: 'focus_rounds' } : { kind: 'focus_choose', metric: CLUTCH },
  }
}

/** "7 of your 13 deaths last match went untraded": ties the new drill to the last match. */
export function resolveUntradedLastMatch(i: PersonalInputs): PersonalResolution {
  if (!i.hasData) return null
  const last = i.samples[i.samples.length - 1]
  if (!last) return 'empty'
  const habit = habitDef(TRADED)!
  const n = habitCount(habit, last)
  if (n == null || last.deaths == null || n > last.deaths) return null
  return { number: n, variant: n ? 'default' : 'none', vars: { deaths: last.deaths }, proof: { kind: 'clip' } }
}

export const PERSONAL_RESOLVERS: Record<PersonalKey, (i: PersonalInputs, mapLabel?: (m: string) => string) => PersonalResolution> = {
  focus_rounds: resolveFocusRounds,
  clutch_progress: resolveClutchProgress,
  untraded_last_match: resolveUntradedLastMatch,
}

/** Where the personal inputs come from (useWhatsNewPersonal wires the app's focus state and IPC). */
export interface PersonalDeps {
  focus: () => Promise<Pick<PersonalInputs, 'hasData' | 'focus' | 'samples' | 'reports'>>
  moments?: (metric: string) => Promise<FocusMomentsResult | null | undefined>
}

const NO_INPUTS: PersonalInputs = { hasData: false, focus: null, samples: [], reports: [], moments: {} }

/** Reads everything the resolvers need. Never throws: a failed part is simply missing (→ fallback copy). */
export async function loadPersonalInputs(deps: PersonalDeps): Promise<PersonalInputs> {
  let base: Pick<PersonalInputs, 'hasData' | 'focus' | 'samples' | 'reports'>
  try { base = await deps.focus() } catch { return NO_INPUTS }
  if (!base?.hasData) return NO_INPUTS
  const metrics = [...new Set([base.focus?.habit.metric, CLUTCH].filter((m): m is string => !!m))]
  const moments: Record<string, FocusMomentsHabit> = {}
  await Promise.all(metrics.map(async (m) => {
    try {
      const r = await deps.moments?.(m)
      if (r && r.ok && r.habits[m]) moments[m] = r.habits[m]
    } catch { /* missing → that screen falls back */ }
  }))
  return { ...base, moments }
}

/** Fills `{name}` from vars. Null when a name has no value, so a half-filled sentence never shows. */
export function fillCopy(tpl: string, vars: Record<string, string | number>): string | null {
  let missing = false
  const out = tpl.replace(/\{(\w+)\}/g, (_, k: string) => {
    const v = vars[k]
    if (v == null || v === '') { missing = true; return '' }
    return String(v)
  })
  return missing ? null : out
}

/** Fictional rows for the no-data screens ("Example · sample player"). Never a real player's. */
export const SAMPLE_ROUNDS: Proof = {
  kind: 'rounds',
  heading: 'Your 41 untraded deaths over your last 10 matches',
  groups: [{
    line: 'Ascent · 7 Dec',
    rows: [
      { label: 'Round 3: died alone in Mid, 0:39 into the round', acts: ['Report', 'Your map', 'Shooting', 'Rerun this death'] },
      { label: 'Round 5: died alone in B Site', acts: ['Report', 'Your map', 'Shooting', 'Rerun this death'] },
      { label: 'Round 8: died alone in Catwalk', acts: ['Report', 'Your map', 'Shooting'] },
      { label: 'Round 11: died alone in B Main, 0:55 into the round', acts: ['Report', 'Your map', 'Shooting', 'Rerun this death'] },
      { label: 'Round 16: died alone in Mid Top', acts: ['Report', 'Your map', 'Rerun this death'] },
    ],
  }],
  more: 36,
}
export const SAMPLE_CLUTCH: Proof = {
  kind: 'clutch',
  strip: ['Haven', 'Bind', 'Lotus', 'Split', 'Sunset', 'Bind', 'Ascent', 'Pearl', 'Lotus', 'Ascent'].map((map, k) => ({
    key: `s${k}`, map, won: [0, 1, 0, 0, 0, 0, 0, 1, 0, 1][k], lost: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1][k],
  })),
  have: 4,
  need: 5,
  rows: [{ label: 'Round 19: 1v3 clutch, lost', line: 'Ascent · 7 Dec' }, { label: 'Round 6: 1v1 clutch, won', line: 'Ascent · 7 Dec' }],
}

/** One "your patch" screen, ready to draw. `own`: the number is the player's; otherwise a muted fact + sample proof. */
export interface PersonalScreen {
  own: boolean
  number: string
  of: string | null
  sentence: string
  muted: string
  action: string
  note: string | null
  proof: Proof
  /** The proof is a fictional sample (drawn faded, labelled). */
  sample: boolean
  land: Landing
}

function fixedScreen(p: WhatsNewPersonal, c: PersonalFixedCopy): PersonalScreen {
  const proof: Proof = p.key === 'focus_rounds' ? SAMPLE_ROUNDS : p.key === 'clutch_progress' ? SAMPLE_CLUTCH : { kind: 'clip' }
  return {
    own: false, number: c.number, of: c.of ?? null, sentence: c.sentence, muted: c.muted, action: c.action, note: c.note ?? null,
    proof, sample: proof.kind !== 'clip', land: p.land,
  }
}

/**
 * What one personal highlight shows. `inputs` null (still nothing loaded, or it failed) gives the fallback.
 * A resolver that throws, a missing copy variant or an unfilled `{name}` also gives the fallback.
 */
export function personalScreen(p: WhatsNewPersonal, inputs: PersonalInputs | null, mapLabel?: (m: string) => string): PersonalScreen {
  let r: PersonalResolution = null
  try { r = inputs ? PERSONAL_RESOLVERS[p.key]?.(inputs, mapLabel) ?? null : null } catch { r = null }
  if (r === 'empty') return fixedScreen(p, p.empty ?? p.fallback)
  const copy = r ? p.copy[r.variant] : undefined
  if (!r || !copy || !Number.isFinite(r.number) || r.number < 0) return fixedScreen(p, p.fallback)
  const sentence = fillCopy(copy.sentence, r.vars)
  const muted = fillCopy(copy.muted, r.vars)
  const action = fillCopy(copy.action, r.vars)
  const note = copy.note ? fillCopy(copy.note, r.vars) : ''
  if (sentence == null || muted == null || action == null || note == null) return fixedScreen(p, p.fallback)
  return { own: true, number: String(r.number), of: r.of ?? null, sentence, muted, action, note: note || null, proof: r.proof, sample: false, land: r.land ?? p.land }
}

/** A release drawn as "your patch" (no intro; each highlight leads with the player's number). */
export function isPersonalRelease(r: HighlightRelease): boolean {
  return r.highlights.some(h => !!h.personal)
}

/** Shared takeover state: App.vue renders it; Help replays it. */
export const whatsNewPanel = reactive<{ open: boolean; takeover: Takeover | null; markOnClose: string | null }>({
  open: false,
  takeover: null,
  markOnClose: null,
})

/** Opens the takeover. `markOnClose` = version to store as seen when it closes (null when replayed from Help). */
export function openWhatsNew(takeover: Takeover, markOnClose: string | null = null): void {
  whatsNewPanel.takeover = takeover
  whatsNewPanel.markOnClose = markOnClose
  whatsNewPanel.open = true
}

export function closeWhatsNew(): void {
  if (whatsNewPanel.markOnClose) writeWhatsNewSeen(whatsNewPanel.markOnClose)
  whatsNewPanel.open = false
  whatsNewPanel.markOnClose = null
}
