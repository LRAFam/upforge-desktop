import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { describe, expect, it } from 'vitest'
import { renderToString } from 'vue/server-renderer'
import * as helpers from './your-map'
import * as watchMoment from '../../../lib/watch-moment'
import { parseMapInsights } from '../../../../electron/main/ipc/map-insights-ipc'
import { ASCENT_INSIGHTS_BODY, EMPTY_INSIGHTS_BODY } from './__fixtures__/ascent-insights'

let rematchOn = false

// Compile the SFCs by hand, as the other component tests in this repo do (no Vite Vue plugin in vitest).
function load(file: string, deps: Record<string, unknown>) {
  const { descriptor } = parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
  const script = compileScript(descriptor, { id: `${file}-test`, inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: any = {}
  vm.runInNewContext(code, {
    exports,
    require: (id: string) => {
      if (id === 'vue') return vue
      if (id.endsWith('/your-map')) return helpers
      if (id.endsWith('/rerun-launch')) {
        return { rerunDeath: async () => ({ ok: true }), rematchPeeks: async () => ({ ok: true, deaths: 3 }),
          canRematch: () => rematchOn, REMATCH_LABEL: 'Rematch the peeks that beat you' }
      }
      if (id.endsWith('/watch-moment')) return { ...watchMoment, findFootage: async () => [] }
      if (id.endsWith('/MomentPlayerV3.vue')) return { default: () => null }
      if (deps[id]) return { default: deps[id] }
      throw new Error(`Unexpected import: ${id}`)
    },
  })
  return exports.default
}
const Minimap = load('./YourMapMinimap.vue', {})
const Body = load('./YourMapBody.vue', { './YourMapMinimap.vue': Minimap })
const render = (props: Record<string, unknown>) => renderToString(vue.createSSRApp({ render: () => vue.h(Body, props) }))

describe('YourMapBody', () => {
  it('shows the one empty line when there is no data', async () => {
    for (const insights of [null, parseMapInsights(EMPTY_INSIGHTS_BODY)]) {
      const html = await render({ insights })
      expect(html).toContain('data-testid="your-map-empty"')
      expect(html).toContain('Play a few matches with the app open and this fills in.')
      expect(html).not.toContain('<svg')
    }
  })

  it('shows the headline, minimap, facing split and angles when loaded', async () => {
    const html = await render({ insights: parseMapInsights(ASCENT_INSIGHTS_BODY) })
    expect(html).toContain('On Ascent defence you die at B Main 9 times and kill there twice.')
    expect(html).toContain('9 matches · 201 rounds · 6 with a replay')
    expect(html).toContain('displayicon.png')
    expect(html.match(/class="ymm-death/g)).toHaveLength(8)
    expect(html.match(/class="ymm-kill"/g)).toHaveLength(6)
    expect(html).toContain('Stop · B Main')
    expect(html).toContain('Keep · Market')
    expect(html).toContain('7 of your 12 deaths came from your side or behind.')
    expect(html).toContain('Keep holding')
    expect(html).toContain('Market watching B Main')
    expect(html).toContain('Stop holding')
    expect(html).toContain('Click one of your 8 deaths')
    expect(html).not.toMatch(/look_off|\bAI\b/)
  })

  it('compact (match page) keeps the deaths and facing, drops zones, kills and angles', async () => {
    const html = await render({ insights: parseMapInsights(ASCENT_INSIGHTS_BODY), compact: true })
    expect(html.match(/class="ymm-death/g)).toHaveLength(8)
    expect(html).not.toContain('ymm-kill')
    expect(html).not.toContain('Keep holding')
    expect(html).not.toContain('Stop · B Main')
    expect(html).toContain('7 of your 12 deaths came from your side or behind.')
    expect(html).not.toContain('>Where you were looking<')
  })
})

describe('YourMapMinimap', () => {
  it('draws the line to the enemy for the picked death only', async () => {
    const insights = parseMapInsights(ASCENT_INSIGHTS_BODY)!
    const html = await renderToString(vue.createSSRApp({ render: () => vue.h(Minimap, { insights, selected: 0 }) }))
    expect(html.match(/class="ymm-line"/g)).toHaveLength(1)
    expect(html).toMatch(/x1="400" y1="700" x2="480" y2="690"/)
    expect(html).toContain('aria-label="Death in round 7 to Sova"')
    const none = await renderToString(vue.createSSRApp({ render: () => vue.h(Minimap, { insights, selected: null }) }))
    expect(none).not.toContain('ymm-line')
  })
})

describe('Rerun this death', () => {
  const points = parseMapInsights(ASCENT_INSIGHTS_BODY)!.points
  it('is offered for a replay death with a duel id, on a trainer that has the drill', () => {
    expect(helpers.rerunAction(points[0], true)).toEqual({ kind: 'ready', label: 'Rerun this death (10 tries)', duelId: 101 })
  })
  it('says an update is needed instead of failing on an older trainer', () => {
    const a = helpers.rerunAction(points[0], false)
    expect(a.kind).toBe('update')
    expect(a.kind === 'update' && a.label).toMatch(/Update UpForge/)
  })
  it('is hidden for kills, deaths without a replay, and deaths without a duel id', () => {
    expect(helpers.rerunAction(points[1], true).kind).toBe('hidden') // source "api": no replay
    expect(helpers.rerunAction(points[2], true).kind).toBe('hidden') // no duel id
    expect(helpers.rerunAction(points.find(p => p.kind === 'kill'), true).kind).toBe('hidden')
    expect(helpers.rerunAction(null, true).kind).toBe('hidden')
  })
  it('the bundled trainer pin decides by default (rerun_this_death needs 1.25.0)', async () => {
    const { trainerHasScenario } = await import('../../../lib/trainer-scenarios')
    expect(trainerHasScenario('1.24.0', 'rerun_this_death')).toBe(false)
    expect(trainerHasScenario('1.25.0', 'rerun_this_death')).toBe(true)
  })

  it('selects the death a focus round opened (duel id), and nothing for an unknown one', async () => {
    const insights = parseMapInsights(ASCENT_INSIGHTS_BODY)
    const picked = await render({ insights, focusDuelId: 101 })
    expect(picked).toContain('data-testid="rerun-death"')
    expect(picked).toContain('Round 7')
    const none = await render({ insights, focusDuelId: 999_999 })
    expect(none).not.toContain('data-testid="rerun-death"')
  })

  it('offers the rematch of the peeks that beat you only when the trainer can play it', async () => {
    const insights = parseMapInsights(ASCENT_INSIGHTS_BODY)
    rematchOn = false
    expect(await render({ insights })).not.toContain('data-testid="rematch-peeks"')
    rematchOn = true
    try {
      const html = await render({ insights })
      expect(html).toContain('data-testid="rematch-peeks"')
      expect(html).toContain('Rematch the peeks that beat you')
      expect(html).toContain('The enemy moves the way it really did.')
      expect(await render({ insights, compact: true })).not.toContain('data-testid="rematch-peeks"')
      expect(await render({ insights: parseMapInsights(EMPTY_INSIGHTS_BODY) })).not.toContain('rematch-peeks')
    } finally {
      rematchOn = false
    }
  })
})
