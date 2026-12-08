import { existsSync, readFileSync, statSync } from 'node:fs'
import vm from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { describe, expect, it } from 'vitest'
import { renderToString } from 'vue/server-renderer'
import pkg from '../../package.json'
import releaseNotes from '../../release-notes.json'
import * as whatsNew from './whats-new'
import * as landing from './whats-new-landing'
import {
  RELEASE_NOTES, SAMPLE_CLUTCH, SAMPLE_ROUNDS, WHATS_NEW_SEEN_KEY, closeWhatsNew, compareVersions, fillCopy, isPersonalRelease,
  loadPersonalInputs, notesBetween, openWhatsNew, personalScreen, readWhatsNewSeen, resolveClutchProgress, resolveFocusRounds,
  resolveUntradedLastMatch, whatsNewMediaUrl, whatsNewOnLaunch, whatsNewPanel,
  type HighlightRelease, type MinorRelease, type PersonalInputs, type ReleaseNote, type WhatsNewPersonal,
} from './whats-new'
import { focusSamples, selectActiveFocus, type HistoryRow } from './active-focus'
import { parseFocusMoments, type FocusMomentsHabit } from '../../electron/main/ipc/focus-moments-ipc'
import { TRAINER_SCENARIOS } from './trainer-scenarios'

const minor = (version: string): MinorRelease => ({ version, date: '2026-01-01', kind: 'minor', summary: `Fixes in ${version}.` })
const big = (version: string): HighlightRelease => ({
  version, date: '2026-01-01', kind: 'highlight', headline: `Big ${version}.`, hero: `${version}/hero.webp`,
  highlights: [{ label: 'Progress', title: 'A thing', line: 'It does this.', media: { image: `${version}/a.webp` }, action: { label: 'Open Progress', route: '/stats' } }],
  also: [{ area: 'Matches', text: 'Smaller fix.' }],
})
const all: ReleaseNote[] = [minor('3.5.1'), big('3.5.0'), minor('3.4.49'), big('3.4.48'), minor('3.4.47')]

const MEDIA_DIR = new URL('../assets/whats-new/', import.meta.url)
const IMAGE_MAX = 400 * 1024
const VIDEO_MAX = 4 * 1024 * 1024
const entries = releaseNotes as ReleaseNote[]

/** Every player-facing string in an entry. */
function texts(e: ReleaseNote): string[] {
  if (e.kind === 'minor') return [e.summary]
  const personal = (p: WhatsNewPersonal | undefined) => (p
    ? [...Object.values(p.copy), p.fallback, ...(p.empty ? [p.empty] : [])].flatMap(c => [c.sentence, c.muted, c.action, c.note ?? ''])
    : [])
  return [e.headline, e.alsoTitle ?? '', ...e.highlights.flatMap(h => [h.label, h.title, h.line, h.action.label, ...personal(h.personal)]), ...e.also.flatMap(a => [a.area, a.text])]
}
function mediaPaths(e: ReleaseNote): string[] {
  if (e.kind === 'minor') return []
  return [e.hero, ...e.highlights.flatMap(h => [h.media.image, h.media.video ?? '']).filter(Boolean)]
}

describe('release-notes.json (release gate)', () => {
  it('has an entry for the package.json version — add one to release-notes.json before bumping', () => {
    const entry = RELEASE_NOTES.find(e => e.version === pkg.version)
    expect(entry, `release-notes.json has no entry for ${pkg.version}`).toBeTruthy()
  })

  it('the released version (and anything older) uses no TODO-capture placeholder media — capture real screenshots first', () => {
    for (const e of entries.filter(x => compareVersions(x.version, pkg.version) <= 0)) {
      for (const p of mediaPaths(e)) expect(p, `${e.version} still uses ${p}`).not.toMatch(/TODO-capture/i)
    }
  })

  it('every entry has a unique version, a date and a known kind', () => {
    const seen = new Set<string>()
    for (const e of entries) {
      expect(e.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(seen.has(e.version), `duplicate ${e.version}`).toBe(false)
      seen.add(e.version)
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(['highlight', 'minor']).toContain(e.kind)
    }
  })

  it('minor: one short summary line', () => {
    for (const e of entries.filter((x): x is MinorRelease => x.kind === 'minor')) {
      expect(e.summary.trim().length).toBeGreaterThan(0)
      expect(e.summary.length).toBeLessThanOrEqual(140)
    }
  })

  it('highlight: headline, hero, 1–4 highlights each with media and an in-app action, short also list', () => {
    const routes = readFileSync(new URL('../main.ts', import.meta.url), 'utf8')
    for (const e of entries.filter((x): x is HighlightRelease => x.kind === 'highlight')) {
      expect(e.headline.trim().length).toBeGreaterThan(0)
      expect(e.headline.length).toBeLessThanOrEqual(90)
      expect(e.hero, `${e.version} needs a hero image`).toBeTruthy()
      expect(e.highlights.length).toBeGreaterThanOrEqual(1)
      expect(e.highlights.length).toBeLessThanOrEqual(4)
      for (const h of e.highlights) {
        for (const k of ['label', 'title', 'line'] as const) expect(h[k].trim().length, `${e.version} ${k}`).toBeGreaterThan(0)
        expect(h.title.length).toBeLessThanOrEqual(48)
        expect(h.line.length).toBeLessThanOrEqual(160)
        expect(h.media?.image, `${e.version} "${h.title}" needs an image`).toBeTruthy()
        if (h.media.position) expect(h.media.position).toMatch(/^\d{1,3}% \d{1,3}%$/)
        expect(h.action.label.trim().length).toBeGreaterThan(0)
        expect(routes, `${h.action.route} is not an app route`).toContain(`path: '${h.action.route}'`)
      }
      expect(Array.isArray(e.also)).toBe(true)
      expect(e.also.length).toBeLessThanOrEqual(8)
      for (const a of e.also) expect(a.area.length && a.text.length).toBeTruthy()
    }
  })

  it('media files exist under src/assets/whats-new/<version>/ and stay small (images ≤ 400 KB, video ≤ 4 MB)', () => {
    for (const e of entries) {
      for (const p of mediaPaths(e)) {
        expect(p.startsWith(`${e.version}/`), `${p} must live in ${e.version}/`).toBe(true)
        const file = new URL(p, MEDIA_DIR)
        expect(existsSync(file), `missing ${p}`).toBe(true)
        const size = statSync(file).size
        if (/\.(webp|jpe?g)$/i.test(p)) expect(size, `${p} is over 400 KB`).toBeLessThanOrEqual(IMAGE_MAX)
        else if (/\.(webm|mp4)$/i.test(p)) expect(size, `${p} is over 4 MB`).toBeLessThanOrEqual(VIDEO_MAX)
        else throw new Error(`${p}: use webp/jpg images or webm/mp4 video`)
      }
    }
  })

  it('text is player-facing and safe for a public repo: no links, handles, ticket ids or PR numbers', () => {
    for (const e of entries) {
      for (const n of texts(e)) {
        expect(n, n).not.toMatch(/https?:\/\/|www\.|@\w|#\d|\b[A-Z]{2,}\d{3,}\b|trello/i)
      }
    }
  })
})

describe('compareVersions / notesBetween', () => {
  it('compares numerically and lists a range newest first', () => {
    expect(compareVersions('3.4.10', '3.4.9')).toBeGreaterThan(0)
    expect(compareVersions('3.4.47', '3.4.47')).toBe(0)
    expect(notesBetween('3.4.47', '3.5.0', all).map(e => e.version)).toEqual(['3.5.0', '3.4.49', '3.4.48'])
    expect(notesBetween(null, '3.4.48', all).map(e => e.version)).toEqual(['3.4.48', '3.4.47'])
  })
})

describe('whatsNewOnLaunch', () => {
  it('fresh install: nothing, marked seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.48', onboarded: false, all })).toEqual({ takeover: null, markSeenNow: true })
  })

  it('same version, or a downgrade: nothing', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.4.48', current: '3.4.48', onboarded: true, all })).toEqual({ takeover: null, markSeenNow: false })
    expect(whatsNewOnLaunch({ lastSeen: '3.5.0', current: '3.4.48', onboarded: true, all }).takeover).toBeNull()
  })

  it('a highlight update: its takeover, stored as seen only when it closes', () => {
    const d = whatsNewOnLaunch({ lastSeen: '3.4.47', current: '3.4.48', onboarded: true, all })
    expect(d.takeover?.release.version).toBe('3.4.48')
    expect(d.takeover?.extra).toEqual([])
    expect(d.markSeenNow).toBe(false)
  })

  it('a minor update: no popup (Help only), marked seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.4.48', current: '3.4.49', onboarded: true, all })).toEqual({ takeover: null, markSeenNow: true })
  })

  it('skipped versions: newest highlight takeover, every other version one line in its Also list', () => {
    const d = whatsNewOnLaunch({ lastSeen: '3.4.47', current: '3.5.1', onboarded: true, all })
    expect(d.takeover?.release.version).toBe('3.5.0')
    expect(d.takeover?.extra).toEqual([
      { area: '3.5.1', text: 'Fixes in 3.5.1.' },
      { area: '3.4.49', text: 'Fixes in 3.4.49.' },
      { area: '3.4.48', text: 'Big 3.4.48.' },
    ])
  })

  it('updated from a build before this existed: this version only', () => {
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.48', onboarded: true, all }).takeover?.release.version).toBe('3.4.48')
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.49', onboarded: true, all }).takeover).toBeNull()
  })
})

describe('takeover state', () => {
  it('closing stores the version as seen; a replay from Help stores nothing', () => {
    const store = new Map<string, string>()
    ;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
    try {
      openWhatsNew({ release: big('3.4.48'), extra: [] }, '3.4.48')
      expect(whatsNewPanel.open).toBe(true)
      closeWhatsNew()
      expect(whatsNewPanel.open).toBe(false)
      expect(store.get(WHATS_NEW_SEEN_KEY)).toBe('3.4.48')
      expect(readWhatsNewSeen()).toBe('3.4.48')
      store.clear()
      openWhatsNew({ release: big('3.4.48'), extra: [] })
      closeWhatsNew()
      expect(store.size).toBe(0)
    } finally {
      delete (globalThis as any).localStorage
    }
  })

  it('bundled media resolve to URLs', () => {
    const hero = entries.find((e): e is HighlightRelease => e.kind === 'highlight')?.hero
    if (hero) expect(whatsNewMediaUrl(hero)).toBeTruthy()
    expect(whatsNewMediaUrl('0.0.0/missing.webp')).toBeUndefined()
  })

  it('App renders the takeover and Help lists every version with Open for highlights', () => {
    const app = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
    expect(app).toContain('<WhatsNewTakeoverV3')
    expect(app).toContain('whatsNewOnLaunch(')
    const help = readFileSync(new URL('../views/v3/HelpV3.vue', import.meta.url), 'utf8')
    expect(help).toContain('notesBetween(null, __APP_VERSION__)')
    expect(help).toContain('@click="replay(r)"')
  })
})

/** What the stubbed useWhatsNewPersonal hands the takeover in the SSR tests. */
let personalInputs: PersonalInputs | null = null

// Compile the SFC by hand, as the other component tests in this repo do (no Vite Vue plugin in vitest).
function loadTakeover(push: (to: string) => Promise<void>) {
  const { descriptor } = parse(readFileSync(new URL('../components/v3/shell/WhatsNewTakeoverV3.vue', import.meta.url), 'utf8'))
  const script = compileScript(descriptor, { id: 'wn-test', inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: any = {}
  const modules: Record<string, unknown> = {
    vue, 'vue-router': { useRouter: () => ({ push }) }, '../../../lib/whats-new': whatsNew, '../../../lib/whats-new-landing': landing,
    '../../../composables/useWhatsNewPersonal': { useWhatsNewPersonal: (on: boolean) => ({ inputs: vue.shallowRef(on ? personalInputs : null), settled: vue.ref(true), mapLabel: (m: string) => m }) },
  }
  vm.runInNewContext(code, { exports, window: undefined, document: undefined, require: (id: string) => {
    if (id in modules) return modules[id]
    throw new Error(`Unexpected import: ${id}`)
  } })
  return exports.default
}

describe('WhatsNewTakeoverV3', () => {
  it('opens on the intro: version, headline, story segments, Skip and the red action', async () => {
    const Takeover = loadTakeover(async () => {})
    const release = big('3.4.48')
    const ctx: any = {}
    await renderToString(vue.createSSRApp({ render: () => vue.h(Takeover, { takeover: { release, extra: [] } }) }), ctx)
    const html = String(ctx.teleports?.body ?? '')
    expect(html).toContain('role="dialog"')
    expect(html).toContain('What&#39;s new in 3.4.48')
    expect(html).toContain('>3.4.48</h1>')
    expect(html).toContain('Big 3.4.48.')
    expect(html.match(/class="wn-seg"/g)).toHaveLength(3) // intro + 1 highlight + also
    expect(html).toContain('>Skip<')
    expect(html).toContain('See what&#39;s new')
  })
})

// ── Your patch ───────────────────────────────────────────────────────────────

const DAY = 86_400_000
const NOW = Date.parse('2026-12-08T12:00:00Z')
const mid = (i: number) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`
/** Fictional player: 10 ranked matches, untraded share ~0.5, clutch counts on some matches. */
function fixture(opts: { clutches?: Array<[number, number]>; counts?: boolean; deaths?: number } = {}) {
  const clutches = opts.clutches ?? [[0, 1], [1, 2], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]]
  const history: HistoryRow[] = clutches.map((c, i) => ({
    match_id: mid(i + 1),
    played_at: new Date(NOW - (10 - i) * DAY).toISOString(),
    metrics: { traded_death_rate: 0.5, opening_death_rate: 0.12, zero_damage_round_rate: 0.1, headshot_hit_rate: 0.2, leg_hit_rate: 0.15 },
    ...(opts.counts === false ? {} : { counts: (c[1] ? { clutch_win_rate: { n: c[0], of: c[1] } } : {}) as Record<string, { n: number; of: number }> }),
  }))
  const reports = history.map((h, i) => ({ match_id: h.match_id, map: i % 2 ? 'Ascent' : 'Bind', score: { ally: 13, enemy: 9 }, kda: { kills: 15, deaths: opts.deaths ?? 14, assists: 4 } }))
  const samples = focusSamples(history, reports)
  const focus = selectActiveFocus({ samples, stored: null, now: NOW }).focus
  return { samples, reports, focus }
}
function momentsFor(metric: string, n: number): FocusMomentsHabit {
  const r = parseFocusMoments({ success: true, window: { matches: 10 }, habits: { [metric]: {
    label: 'x', per_moment: true, matches_counted: 10,
    moments: Array.from({ length: n }, (_, k) => ({ match_id: mid(10 - Math.floor(k / 4)), played_at: null, map: 'Ascent', round: k + 2, label: `Round ${k + 2}: died alone in Mid`, kind: 'untraded_death', opens: { report: true, map: { duel_id: 100 + k }, replay_stats: true, rerun: k % 2 ? { duel_id: 100 + k } : null } })),
    missing: [],
  } } })
  if (!r.ok) throw new Error('fixture')
  return r.habits[metric]
}
function inputs(over: Partial<PersonalInputs> = {}, fx = fixture()): PersonalInputs {
  return { hasData: true, focus: fx.focus, samples: fx.samples, reports: fx.reports, moments: { traded_death_rate: momentsFor('traded_death_rate', 9) }, ...over }
}
const entry355 = () => entries.find((e): e is HighlightRelease => e.version === '3.4.55')!
const personalOf = (key: string) => entry355().highlights.find(h => h.personal?.key === key)!.personal!

describe('your patch: resolvers', () => {
  it('fixture picks untraded deaths as the focus (sanity)', () => {
    expect(fixture().focus?.habit.metric).toBe('traded_death_rate')
  })

  it('focus_rounds: the listed rounds behind the focus, newest first, first 6 shown', () => {
    const r = resolveFocusRounds(inputs())
    expect(r && r !== 'empty' && r.number).toBe(9)
    if (!r || r === 'empty' || r.proof.kind !== 'rounds') throw new Error('expected rounds')
    expect(r.variant).toBe('default')
    expect(r.vars).toEqual({ many: 'untraded deaths', matches: '10 matches' })
    expect(r.proof.heading).toBe('Your 9 untraded deaths over your last 10 matches')
    expect(r.proof.groups.flatMap(g => g.rows)).toHaveLength(6)
    expect(r.proof.more).toBe(3)
    expect(r.proof.groups[0].rows[0].acts).toEqual(['Report', 'Your map', 'Shooting'])
  })

  it('focus_rounds: zero listed → the "none" copy; no matches → empty; error / no list → fallback', () => {
    const none = resolveFocusRounds(inputs({ moments: { traded_death_rate: momentsFor('traded_death_rate', 0) } }))
    expect(none && none !== 'empty' && [none.number, none.variant]).toEqual([0, 'none'])
    expect(resolveFocusRounds(inputs({ samples: [], focus: null }))).toBe('empty')
    expect(resolveFocusRounds(inputs({ hasData: false }))).toBeNull()
    expect(resolveFocusRounds(inputs({ moments: {} }))).toBeNull()
    const noPer = { ...momentsFor('traded_death_rate', 3), perMoment: false, count: null }
    expect(resolveFocusRounds(inputs({ moments: { traded_death_rate: noPer } }))).toBeNull()
  })

  it('clutch_progress: counts clutches over the window, locked below 5, lands on Change focus', () => {
    const r = resolveClutchProgress(inputs({ moments: {} }))
    if (!r || r === 'empty' || r.proof.kind !== 'clutch') throw new Error('expected clutch')
    expect([r.number, r.of, r.variant]).toEqual([3, '/ 5', 'locked'])
    expect(r.vars).toMatchObject({ left: 2, matches: '10 ranked matches' })
    expect(r.proof.strip.slice(0, 2).map(s => [s.map, s.won, s.lost])).toEqual([['Bind', 0, 1], ['Ascent', 1, 1]])
    expect(r.land).toEqual({ kind: 'focus_choose', metric: 'clutch_win_rate' })
  })

  it('clutch_progress: 5+ unlocked; as the focus it lands on the rounds list', () => {
    const fx = fixture({ clutches: [[1, 2], [1, 2], [0, 2], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]] })
    const r = resolveClutchProgress(inputs({}, fx))
    expect(r && r !== 'empty' && [r.number, r.variant]).toEqual([6, 'unlocked'])
    const asFocus = resolveClutchProgress(inputs({ focus: { ...fx.focus!, habit: { ...fx.focus!.habit, metric: 'clutch_win_rate' } } }, fx))
    expect(asFocus && asFocus !== 'empty' && [asFocus.variant, asFocus.land]).toEqual(['focus', { kind: 'focus_rounds' }])
  })

  it('clutch_progress: an API without clutch counts is never read as 0 clutches', () => {
    expect(resolveClutchProgress(inputs({}, fixture({ counts: false })))).toBeNull()
    expect(resolveClutchProgress(inputs({ hasData: false }))).toBeNull()
    expect(resolveClutchProgress(inputs({ samples: [] }))).toBe('empty')
  })

  it('untraded_last_match: untraded deaths of the newest match', () => {
    const r = resolveUntradedLastMatch(inputs())
    expect(r && r !== 'empty' && [r.number, r.vars]).toEqual([7, { deaths: 14 }])
    expect(resolveUntradedLastMatch(inputs({ samples: [] }))).toBe('empty')
    expect(resolveUntradedLastMatch(inputs({ hasData: false }))).toBeNull()
    const noDeaths = inputs({}, fixture())
    expect(resolveUntradedLastMatch({ ...noDeaths, samples: noDeaths.samples.map(s => ({ ...s, deaths: null })) })).toBeNull()
  })
})

describe('your patch: screens from release-notes.json', () => {
  it('with data: the player\'s number and filled copy, own proof, resolver landing', () => {
    const s = personalScreen(personalOf('focus_rounds'), inputs())
    expect(s).toMatchObject({ own: true, number: '9', sample: false, action: 'Show my rounds', land: { kind: 'focus_rounds' } })
    expect(s.sentence).toBe('untraded deaths in your last 10 matches. Every one is now listed by round.')
    const c = personalScreen(personalOf('clutch_progress'), inputs())
    expect([c.number, c.of, c.sentence]).toEqual(['3', '/ 5', 'clutches in your last 10 ranked matches. 2 more and you can pick Clutches won as your focus.'])
    const d = personalScreen(personalOf('untraded_last_match'), inputs())
    expect([d.number, d.sentence, d.land]).toEqual(['7', 'of your 14 deaths last match went untraded. No teammate got the kill back.', { kind: 'drill', scenario: 'stay_tradable' }])
  })

  it('no matches yet: muted 0 and the faded sample, labelled as such', () => {
    const s = personalScreen(personalOf('focus_rounds'), inputs({ samples: [], focus: null }))
    expect(s).toMatchObject({ own: false, number: '0', sample: true, proof: SAMPLE_ROUNDS })
    expect(personalScreen(personalOf('clutch_progress'), inputs({ samples: [] }))).toMatchObject({ own: false, number: '0', of: '/ 5', proof: SAMPLE_CLUTCH })
    // The drill has no sample: its clip is the proof either way.
    expect(personalScreen(personalOf('untraded_last_match'), inputs({ samples: [] }))).toMatchObject({ own: false, number: '3 s', sample: false, proof: { kind: 'clip' } })
  })

  it('API error / nothing loaded: the fallback fact, never a number of zero', () => {
    for (const key of ['focus_rounds', 'clutch_progress', 'untraded_last_match']) {
      const p = personalOf(key)
      for (const i of [null, inputs({ hasData: false })]) {
        const s = personalScreen(p, i)
        expect(s.own).toBe(false)
        expect(s.number).toBe(p.fallback.number)
        expect(s.number).not.toBe('0')
        expect(s.land).toEqual(p.land)
      }
    }
  })

  it('a missing copy variant, an unfilled {name} or a throwing resolver falls back', () => {
    const p = personalOf('focus_rounds')
    expect(personalScreen({ ...p, copy: {} }, inputs()).own).toBe(false)
    expect(personalScreen({ ...p, copy: { default: { ...p.copy.default, sentence: '{nope} rounds' } } }, inputs()).own).toBe(false)
    const boom = { ...inputs(), get samples(): never { throw new Error('boom') } }
    expect(personalScreen(p, boom as PersonalInputs).own).toBe(false)
    expect(fillCopy('{a} of {b}', { a: 1, b: 'x' })).toBe('1 of x')
    expect(fillCopy('{a} of {b}', { a: 1 })).toBeNull()
  })

  it('loadPersonalInputs: the focus and its moments; an error in either never throws', async () => {
    const fx = fixture()
    const ok = await loadPersonalInputs({
      focus: async () => ({ hasData: true, ...fx }),
      moments: async m => (m === 'traded_death_rate' ? { ok: true, window: 10, habits: { [m]: momentsFor(m, 2) } } : { ok: false, error: 'x' }),
    })
    expect(Object.keys(ok.moments)).toEqual(['traded_death_rate'])
    expect(resolveFocusRounds(ok)).toMatchObject({ number: 2 })
    const focusDown = await loadPersonalInputs({ focus: async () => { throw new Error('offline') } })
    expect(focusDown.hasData).toBe(false)
    const momentsDown = await loadPersonalInputs({ focus: async () => ({ hasData: true, ...fx }), moments: async () => { throw new Error('500') } })
    expect(momentsDown.moments).toEqual({})
    expect(personalScreen(personalOf('focus_rounds'), momentsDown).own).toBe(false)
    expect(personalScreen(personalOf('untraded_last_match'), momentsDown).own).toBe(true)
  })

  it('release-notes personal blocks are complete: known key, every copy part, a fallback, a real landing', () => {
    const vars: Record<string, string[]> = { focus_rounds: ['many', 'matches'], clutch_progress: ['matches', 'left', 'need'], untraded_last_match: ['deaths'] }
    const variants: Record<string, string[]> = { focus_rounds: ['default', 'none'], clutch_progress: ['locked', 'unlocked', 'focus'], untraded_last_match: ['default', 'none'] }
    for (const e of entries.filter((x): x is HighlightRelease => x.kind === 'highlight')) {
      for (const h of e.highlights) {
        const p = h.personal
        if (!p) continue
        expect(Object.keys(vars)).toContain(p.key)
        expect(Object.keys(p.copy).sort()).toEqual([...variants[p.key]].sort())
        for (const c of Object.values(p.copy)) {
          for (const t of [c.sentence, c.muted, c.action]) {
            expect(t.trim().length).toBeGreaterThan(0)
            for (const [, k] of t.matchAll(/\{(\w+)\}/g)) expect(vars[p.key], `${e.version} {${k}}`).toContain(k)
          }
          expect(c.sentence.length).toBeLessThanOrEqual(110)
          expect(c.action.length).toBeLessThanOrEqual(22)
        }
        for (const f of [p.fallback, p.empty].filter(Boolean)) {
          expect(f!.number.trim().length).toBeGreaterThan(0)
          expect(f!.sentence).not.toMatch(/\{/)
        }
        if (p.land.kind === 'drill') expect(TRAINER_SCENARIOS.map(s => s.key)).toContain(p.land.scenario)
        if (p.land.kind === 'focus_choose') expect(p.land.metric).toMatch(/^[a-z_]+$/)
      }
    }
  })

  it('3.4.55 is a "your patch" release; 3.4.54 and older keep the old layout', () => {
    expect(isPersonalRelease(entry355())).toBe(true)
    for (const e of entries.filter((x): x is HighlightRelease => x.kind === 'highlight' && compareVersions(x.version, '3.4.54') <= 0)) {
      expect(isPersonalRelease(e), e.version).toBe(false)
    }
  })
})

describe('WhatsNewTakeoverV3 · your patch', () => {
  async function render(i: PersonalInputs | null, extra: Array<{ area: string; text: string }> = []) {
    personalInputs = i
    const Takeover = loadTakeover(async () => {})
    const ctx: any = {}
    await renderToString(vue.createSSRApp({ render: () => vue.h(Takeover, { takeover: { release: entry355(), extra } }) }), ctx)
    personalInputs = null
    return String(ctx.teleports?.body ?? '')
  }

  it('no intro: opens on the first highlight with the player\'s number, sentence, red action and live rows', async () => {
    const html = await render(inputs())
    expect(html.match(/class="wn-seg"/g)).toHaveLength(3)
    expect(html).not.toContain('See what&#39;s new')
    expect(html).toContain('1 of 3 · Focus rounds')
    expect(html).toMatch(/class="wn-you-num[^"]*"[^>]*>9</)
    expect(html).toContain('Show my rounds')
    expect(html).toContain('Your 9 untraded deaths over your last 10 matches')
    expect(html).not.toContain('Example · sample player')
  })

  it('without data: muted 0 and the sample list, labelled', async () => {
    const html = await render(inputs({ samples: [], focus: null }))
    expect(html).toMatch(/class="wn-you-num[^"]*is-muted[^"]*"[^>]*>0</)
    expect(html).toContain('Example · sample player')
  })

  it('other skipped versions still get their Also screen', async () => {
    expect((await render(inputs(), [{ area: '3.4.54', text: 'Older.' }])).match(/class="wn-seg"/g)).toHaveLength(4)
  })
})
