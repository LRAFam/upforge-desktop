import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { HELP_LINKS, HELP_STEPS } from './help-content'

describe('in-app Help', () => {
  it('walks record → report → analyse → practise, each with an in-app link', () => {
    expect(HELP_STEPS.map(s => s.action.to)).toEqual(['/settings?tab=recording', '/recordings', '/recordings', '/training'])
    for (const s of HELP_STEPS) expect(s.text).toMatch(/\.$/)
  })
  it('web links only go to hosts the app may open, and say they open in the browser', () => {
    for (const l of HELP_LINKS) expect(new URL(l.url).hostname).toMatch(/^(upforge\.gg|discord\.gg)$/)
    const page = readFileSync(new URL('../../../views/v3/HelpV3.vue', import.meta.url), 'utf8')
    expect(page).toContain('opens in your browser')
  })
  it('the sidebar opens Help in the app and the route exists', () => {
    const side = readFileSync(new URL('../SidebarV3.vue', import.meta.url), 'utf8')
    expect(side).toContain("go('/help', $event)")
    expect(side).not.toContain('openHelp()')
    const main = readFileSync(new URL('../../../main.ts', import.meta.url), 'utf8')
    expect(main).toContain("path: '/help'")
  })
})
