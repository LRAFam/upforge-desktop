import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { describe, expect, it } from 'vitest'
import * as practice from '../../components/v3/practice/practice-v3'
import * as focusDrills from '../../components/v3/practice/focus-drills'
import * as focusHelpers from '../../lib/focus'
import { parseDrillRulebook } from '../../lib/drill-rulebook'
import * as rankUpLib from '../../lib/rank-up-challenge'
import * as practiceFocus from '../../components/v3/practice/practice-focus'
import { habitDef } from '../../lib/active-focus'
import * as landing from '../../lib/whats-new-landing'

// The "Do this next" hero must not depend on the drill category. The hub gives Practice the game's
// whole drill list, and Practice builds its hero, today's drills and the Drills groups from it.
const Stub = { name: 'Stub' }
const Hero = { name: 'PracticeHeroV3' }
const Tile = { name: 'PracticeDrillTileV3' }
const Moments = { name: 'TrainingDrillMoments' }
const categories = ['all', 'aim', 'reaction', 'precision', 'duel'] as const
const catalogue = [
  { scenario: 'head_height', label: 'Head Height' },
  { scenario: 'flick', label: 'Flick' },
  { scenario: 'hold_angle', label: 'Hold Angle' },
  { scenario: 'microflick', label: 'Micro Flick' },
].map(d => ({ ...d, description: '', difficulty: 'medium', durationSeconds: 60, personalBest: null, oldBest: null, globalRank: null, completed: false }))

const focus: focusHelpers.Focus = {
  id: 1, metric: 'headshot_hit_rate', label: 'Raise your head-hit rate', better: 'higher', baseline: 0.2, target: 0.3,
  checks: [], progress: { games_played: 0, hits: 0, games_required: 3, hits_required: 2, status: 'active' },
  started_at: null, completed_at: null,
}
const rulebook = parseDrillRulebook({
  headshot_hit_rate: { title: 'Practise head height', scenarios: [{ key: 'head_height', label: 'Head Height' }] },
  traded_death_rate: { title: 'Fewer than half your deaths were traded', scenarios: [] },
})

const { descriptor } = parse(readFileSync(new URL('./PracticeV3.vue', import.meta.url), 'utf8'))
const compiled = compileScript(descriptor, { id: 'practice-category-test', inlineTemplate: true })
const code = ts.transpileModule(compiled.content, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText

// Run the real compiled component and its click handlers without Electron or a DOM.
function setup(options: { active?: string | null; focus?: focusHelpers.Focus | null; query?: Record<string, string>; matchDrills?: practice.MatchDrillRow[]; rankUp?: rankUpLib.RankUpState | null; ranToday?: boolean; expiredDrills?: unknown[] } = {}) {
  const exports: any = {}
  vm.runInNewContext(code, {
    exports,
    require: (id: string) => {
      if (id === 'vue') return { ...vue, onMounted: () => {}, onBeforeUnmount: () => {} }
      if (id === 'vue-router') return { RouterLink: Stub, useRoute: () => ({ query: options.query ?? {} }), useRouter: () => ({}) }
      if (id.endsWith('/PracticeHeroV3.vue')) return { default: Hero }
      if (id.endsWith('/PracticeDrillTileV3.vue')) return { default: Tile }
      if (id.endsWith('/TrainingDrillMoments.vue')) return { default: Moments }
      if (id.endsWith('.vue')) return { default: Stub }
      if (id.endsWith('.css')) return {}
      if (id.endsWith('/practice-v3')) return practice
      if (id.endsWith('/focus-drills')) return focusDrills
      if (id.endsWith('/drill-frames')) return { drillFrame: () => null, frameLayout: () => ({ width: 100, left: 0, top: 0 }) }
      if (id.endsWith('/lib/focus')) return focusHelpers
      if (id.endsWith('/lib/focuses')) return { hasFocusLoop: () => true }
      if (id.endsWith('/usePracticeFocus')) return { usePracticeFocus: () => ({ focus: vue.ref(options.focus ?? null), ready: vue.ref(true) }) }
      if (id.endsWith('/usePrimaryGame')) return { usePrimaryGame: () => ({ primaryGame: vue.ref('valorant') }) }
      if (id.endsWith('/drill-rulebook')) return { useDrillRulebook: () => vue.ref(rulebook) }
      if (id.endsWith('/lib/rank-up-challenge')) return rankUpLib
      if (id.endsWith('/practice-focus')) return practiceFocus
      if (id.endsWith('/whats-new-landing')) return landing
      if (id.endsWith('/useActiveFocus')) {
        const habit = habitDef(options.active ?? null)
        return { useActiveFocus: () => ({ result: vue.ref({ focus: habit ? { habit } : null, parked: [] }), start() {}, release() {} }) }
      }
      throw new Error(`Unexpected import: ${id}`)
    },
  })
  const props = vue.reactive({
    activeTab: 'train' as practice.PracticeTab, stats: { streak: 0, thisWeekCount: 0, improvement: null, totalSessions: 0, comparisonLabel: '' },
    sessionSteps: [], sessionFocusReason: null, sessionDisabled: false, matchDrills: options.matchDrills ?? [],
    scoringNote: null, showCalibration: false, categories: categories.map(id => ({ id, label: id })),
    activeCategory: 'all' as typeof categories[number], drills: catalogue,
    runningScenario: null, busy: false, daily: { scenarioLabel: 'Flick', target: 50, completed: false },
    freePlayOptions: [], freePlayScenario: 'flick', insights: [], scenarioLabel: (s: string) => s,
    rankUp: options.rankUp ?? null, rankUpRanToday: options.ranToday ?? false, rankUpNotice: null, expiredDrills: options.expiredDrills ?? [],
  })
  const emitted: unknown[][] = []
  const scope = vue.effectScope()
  const render = scope.run(() => exports.default.setup(props, { expose() {}, emit: (...args: unknown[]) => emitted.push(args) }))
  return {
    select(category: typeof categories[number], tab: practice.PracticeTab = 'train') {
      props.activeCategory = category
      props.activeTab = tab
      return render({}, [])
    },
    emitted,
    stop: () => scope.stop(),
  }
}

function children(node: any): any[] {
  if (Array.isArray(node)) return node
  const child = node?.children
  if (child && !Array.isArray(child) && typeof child.default === 'function') return [child.default()]
  return child == null ? [] : [child]
}
function text(node: any): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (node?.type === vue.Comment) return ''
  return children(node).map(text).join(' ').replace(/\s+/g, ' ').trim()
}
function findAll(node: any, predicate: (n: any) => boolean, out: any[] = []): any[] {
  if (node && !Array.isArray(node) && typeof node === 'object' && predicate(node)) out.push(node)
  for (const child of children(node)) findAll(child, predicate, out)
  return out
}
const hero = (tree: any) => findAll(tree, n => n.type === Hero)[0]
const start = (tree: any) => findAll(hero(tree), n => n.props?.variant === 'primary' && n.props?.icon === 'play')[0]
const tiles = (tree: any) => findAll(tree, n => n.type === Tile).map(n => n.props.drill.scenario)

describe('Practice hero is the same under every drill category', () => {
  it('keeps the focus session, its drill and its Start action', () => {
    const view = setup({ focus })
    try {
      const expected = text(hero(view.select('all')))
      expect(expected).toContain('Today’s session · from your focus')
      for (const category of categories) {
        const tree = view.select(category)
        expect(text(hero(tree)), category).toBe(expected)
        expect(hero(tree).props.scenario, category).toBe('head_height')
        expect(text(start(tree)), category).toBe('Start with Head Height')
        start(tree).props.onClick()
        expect(view.emitted.at(-1)).toEqual(['play-drill', 'head_height'])
      }
    } finally { view.stop() }
  })

  it('keeps the drill picked from the match report', () => {
    const view = setup({ query: { drill: 'Hold head height before clearing', scenario: 'head_height', why: 'Review this next match' } })
    try {
      const expected = text(hero(view.select('all')))
      expect(expected).toContain('Do this next · from your last match')
      for (const category of categories) {
        const tree = view.select(category)
        expect(text(hero(tree)), category).toBe(expected)
        expect(text(start(tree)), category).toBe('Start Head Height')
        start(tree).props.onClick()
        expect(view.emitted.at(-1)).toEqual(['play-drill', 'head_height'])
      }
    } finally { view.stop() }
  })

  it('keeps the drill name of a match drill and starts that match drill', () => {
    const view = setup({ matchDrills: [{ id: 7, title: 'Practice from this match', meta: '', trainerScenario: 'head_height', steps: null, goal: null, fromMatches: true, why: null, stat: null, beta: false }] })
    try {
      for (const category of categories) {
        const tree = view.select(category)
        expect(text(start(tree)), category).toBe('Start Head Height')
        start(tree).props.onClick()
        expect(view.emitted.at(-1)).toEqual(['play-match-drill', 7])
      }
    } finally { view.stop() }
  })

  it('leads with the one active focus, not a coach drill for another habit (UXR1206-D1)', () => {
    const view = setup({
      active: 'headshot_hit_rate',
      matchDrills: [{ id: 9, title: 'Hold the angle', meta: '', trainerScenario: 'hold_angle', steps: null, goal: null, fromMatches: true, why: null, stat: null, beta: false }],
    })
    try {
      const tree = view.select('all')
      expect(text(hero(tree))).toContain('Today’s session · from your focus')
      expect(text(hero(tree))).toContain('Hits on the head')
      expect(text(start(tree))).toBe('Start with Head Height')
    } finally { view.stop() }
  })

  it('never shows the server’s focus on a different habit next to the active one', () => {
    const other = { ...focus, metric: 'opening_death_rate', label: 'Opening deaths' }
    const view = setup({ active: 'headshot_hit_rate', focus: other })
    try {
      const all = text(view.select('all'))
      expect(all).toContain('Hits on the head')
      expect(all).not.toContain('Opening deaths')
    } finally { view.stop() }
  })

  it('a focus with no trainer drill still leads, and says so plainly', () => {
    const view = setup({
      active: 'traded_death_rate',
      matchDrills: [{ id: 9, title: 'Hold the angle', meta: '', trainerScenario: 'hold_angle', steps: null, goal: null, fromMatches: true, why: null, stat: null, beta: false }],
    })
    try {
      const h = text(hero(view.select('all')))
      expect(h).toContain('Untraded deaths')
      expect(start(view.select('all'))).toBeUndefined()
    } finally { view.stop() }
  })

  it('lists every drill on the Drills tab', () => {
    const view = setup({ focus })
    try {
      for (const category of categories) {
        expect(tiles(view.select(category, 'drills')).sort(), category).toEqual(catalogue.map(d => d.scenario).sort())
      }
    } finally { view.stop() }
  })

  it('wires the source viewer only to drill rows with recorded evidence', () => {
    const base = { title: 'Drill', meta: '', trainerScenario: 'head_height', steps: null, goal: null, fromMatches: true, why: null, stat: null, beta: false }
    const view = setup({ matchDrills: [{ ...base, id: 7, hasMoments: true }, { ...base, id: 8 }] })
    try {
      const sources = findAll(view.select('all'), n => n.type === Moments)
      expect(sources.map(n => n.props['drill-id'])).toEqual([7])
    } finally { view.stop() }
  })
})

describe('the hub gives Practice the whole drill list for the game', () => {
  const hub = readFileSync(new URL('../TrainingHubView.vue', import.meta.url), 'utf8')
  const between = (from: string, to: string) => {
    const start = hub.indexOf(from)
    expect(start, from).toBeGreaterThan(-1)
    return hub.slice(start, hub.indexOf(to, start))
  }

  it('passes the unfiltered list, and keeps the category filter to the classic library', () => {
    expect(between('<PracticeV3', '/>')).toMatch(/:drills="practiceDrills"/)
    const all = between('const availableScenarioCards', 'const scenarioCards')
    expect(all).toMatch(/\.filter\(def => isScenarioForGame\(def\.key, primaryGame\.value\)\)/)
    expect(all).not.toMatch(/matchesScenarioCategory|activeDrillCategory/)
    const drills = between('const practiceDrills', 'function launchScenarioCard')
    expect(drills).toMatch(/availableScenarioCards\.value\.map\(/)
    expect(drills).not.toMatch(/matchesScenarioCategory|activeDrillCategory/)
  })
})

describe('actual assigned-drill measurement display', () => {
  it.each([
    ['waiting_for_matches', 2, 120, 20, 'Waiting for matches (2/3)'],
    ['insufficient_hits', 3, 60, 10, 'Not enough hit data (60/80 hits)'],
    ['target_not_met', 3, 10000, 1895, 'Target not met in this window'],
    ['target_met', 3, 100, 20, 'Target met in this window'],
    ['unavailable', 0, 0, 0, 'Match measurement unavailable'],
  ] as const)('renders %s from the API without treating rounded percentages as completion', (status, matches, hits, numerator, label) => {
    const rows = practice.matchDrillRows([{ id: 7, category: 'mechanics', title: 'Measured task', instructions: null, success_metric: null, practice_mode: 'ranked', source: 'match_stats', trainer_scenario: 'head_height',
      stat: { label: 'HS', better: 'higher', baseline_pct: 16, target_pct: 19, current_pct: status === 'target_met' ? 20 : 19, matches: 8,
        measurement: 'pooled_hits_latest_eligible_ranked', current_matches: matches, matches_needed: 3, current_hits: hits, current_numerator: numerator,
        minimum_hits: 80, window_started_at: '2026-11-24T10:00:00Z', progress_status: status } }], () => 'Head Height')
    const view = setup({ matchDrills: rows })
    try {
      const row = findAll(view.select('all'), n => n.props?.class === 'uf-mrow-what')[0]
      const shown = text(row)
      expect(shown).toContain(label)
      if (status !== 'unavailable') { expect(shown).toContain('latest 3 eligible ranked Valorant matches'); expect(shown).toContain('Match statistics and trainer scores are tracked separately.') }
      if (status === 'target_not_met') expect(shown).toContain('observed just below target')
      expect(shown).not.toMatch(/consecutive|streak|verified improvement/i)
    } finally { view.stop() }
  })
})

describe('Rank Up Challenge on Practice', () => {
  const due = { kind: 'day1', scenario: 'head_height', label: 'Head Height Corridor', difficulty: 'medium', duration_seconds: 60, from_day: 1, to_day: 2, text: '' }
  const rankUp = (benchmarkDue: unknown): rankUpLib.RankUpState => ({
    challenge: rankUpLib.parseRankUpChallenge({ challenge: { id: 1, game: 'valorant', status: 'active', day: 1, week: 1, weekly_target: 3, checkins: [],
      cold_benchmark: { scenario: 'head_height', label: 'Head Height Corridor', due: benchmarkDue, recorded: [] } } }),
    schedule: rankUpLib.parseRankUpSchedule({ schedule: { week: 1, mode: 'blocked', mode_text: 'Week 1: repeat one drill so it gets familiar.', target: 3, sessions_done: 0,
      sessions: [{ number: 1, done: false, minutes: { min: 10, max: 20 }, items: [{ scenario: 'microflick', sets: 3, label: 'Micro Flick', difficulty: 'medium', duration_seconds: 60 }] }], benchmark_due: benchmarkDue } }),
  })

  it('the cold benchmark leads the hero over the focus, as the one red action', () => {
    const view = setup({ focus, rankUp: rankUp(due) })
    try {
      const tree = view.select('all')
      expect(text(hero(tree))).toContain('Day 1 cold benchmark')
      expect(hero(tree).props.scenario).toBe('head_height')
      expect(text(start(tree))).toBe('Start Head Height Corridor')
      start(tree).props.onClick()
      expect(view.emitted.at(-1)?.[0]).toBe('rank-up-step')
      expect((view.emitted.at(-1)?.[1] as rankUpLib.RankUpNextStep).kind).toBe('benchmark')
    } finally { view.stop() }
  })

  it('after a run today the schedule’s session leads instead, and the benchmark waits', () => {
    const view = setup({ focus, rankUp: rankUp(due), ranToday: true })
    try {
      const tree = view.select('all')
      expect(text(hero(tree))).toContain('Session 1')
      expect(text(start(tree))).toBe('Start Micro Flick')
    } finally { view.stop() }
  })

  it('a match report drill the player opened still leads', () => {
    const view = setup({ rankUp: rankUp(due), query: { drill: 'Hold head height before clearing', scenario: 'head_height', why: 'Review this next match' } })
    try {
      expect(text(hero(view.select('all')))).toContain('Do this next · from your last match')
    } finally { view.stop() }
  })

  it('expired drills are listed as Expired', () => {
    const view = setup({ expiredDrills: [{ id: 4, title: 'Old drill', when: 'Expired 20 Nov', reason: 'Not tried for 30 days, so it no longer takes a drill slot.' }] })
    try {
      expect(text(view.select('all'))).toContain('Expired Old drill Expired Expired 20 Nov · Not tried for 30 days')
    } finally { view.stop() }
  })
})
