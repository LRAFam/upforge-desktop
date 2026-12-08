import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { describe, expect, it } from 'vitest'
import { renderToString } from 'vue/server-renderer'
import * as helpers from './replay-stats'
import { parseReplayStats } from '../../../../electron/main/ipc/replay-stats-ipc'
import { EMPTY_REPLAY_STATS_BODY, MATCH_REPLAY_STATS_BODY, REPLAY_STATS_BODY } from './__fixtures__/replay-stats'

// Compile the SFC by hand, as the other component tests in this repo do (no Vite Vue plugin in vitest).
function load(file: string) {
  const { descriptor } = parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
  const script = compileScript(descriptor, { id: `${file}-test`, inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: any = {}
  vm.runInNewContext(code, {
    exports,
    require: (id: string) => {
      if (id === 'vue') return vue
      if (id.endsWith('/replay-stats')) return helpers
      throw new Error(`Unexpected import: ${id}`)
    },
  })
  return exports.default
}
const Body = load('./ReplayStatsBody.vue')
const render = (props: Record<string, unknown>) => renderToString(vue.createSSRApp({ render: () => vue.h(Body, props) }))

describe('ReplayStatsBody', () => {
  it('shows the one empty line when there is no data', async () => {
    for (const stats of [null, parseReplayStats(EMPTY_REPLAY_STATS_BODY)]) {
      const html = await render({ stats })
      expect(html).toContain('data-testid="replay-stats-empty"')
      expect(html).not.toContain('Shooting')
    }
  })

  it('shows lines, weapons with both bar sets, movement and utility when loaded', async () => {
    const html = await render({ stats: parseReplayStats(REPLAY_STATS_BODY) })
    expect(html).toContain('Your first bullet hits 41% when you&#39;re still, 12% when moving.')
    expect(html).toContain('6 matches · 140 rounds with a replay')
    expect(html.match(/data-testid="replay-stats-weapon"/g)).toHaveLength(3)
    expect(html).toContain('First bullet hits')
    expect(html).toContain('Hits by bullet in a spray')
    expect(html).toContain('width:41%')
    // the coach line says it once; the Movement section doesn't repeat it
    expect(html.match(/ran close to an enemy/g)).toHaveLength(1)
    expect(html).not.toContain('You ran where an enemy could hear you')
    expect(html.match(/data-testid="replay-stats-ability"/g)).toHaveLength(4)
    expect(html).toContain('Flashpoint')
    expect(html).toContain('You died 5 times with abilities still unused.')
    expect(html).not.toMatch(/counter-strafe|\bAI\b/i)
  })

  it('hides null sections', async () => {
    const html = await render({ stats: parseReplayStats({ ...REPLAY_STATS_BODY, movement: null, utility: null, unused_ability_deaths: null }) })
    expect(html).not.toContain('aria-label="Movement"')
    expect(html).not.toContain('aria-label="Utility"')
    expect(html).toContain('aria-label="Shooting"')
  })

  it('compact (match page) keeps lines, movement and first bullet; drops spray and utility', async () => {
    const html = await render({ stats: parseReplayStats(MATCH_REPLAY_STATS_BODY), compact: true })
    expect(html).toContain('First bullet hits')
    expect(html).not.toContain('Hits by bullet in a spray')
    expect(html).not.toContain('aria-label="Utility"')
    expect(html).toContain('You ran where an enemy could hear you 3 times.')
    expect(html).not.toContain('died within 5 s')
    const full = await render({ stats: parseReplayStats(REPLAY_STATS_BODY), compact: true })
    expect(full.match(/data-testid="replay-stats-weapon"/g)).toHaveLength(2)
    expect(full).not.toContain('replay-stats-ability')
  })
})
