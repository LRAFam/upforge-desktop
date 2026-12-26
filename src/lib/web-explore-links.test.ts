import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { WEB_EXPLORE_LINKS, webMoreLinks } from './web-explore-links'

describe('webMoreLinks', () => {
  it('shows the Valorant improvement loop and libraries', () => {
    expect(webMoreLinks('valorant').map(l => l.label)).toEqual([
      'Roadmap', 'Weekly goals', 'Skill profile', 'Rank challenge', 'Trends', 'Playstyle', 'Mental', 'Lineups', 'Playbooks', 'Guides',
    ])
  })

  it('adds My guides to the Valorant menu for paid players only (UXQ1225-D05)', () => {
    expect(webMoreLinks('valorant', { paid: true }).map(l => l.path).slice(-2)).toEqual(['/guides', '/my-guides'])
    expect(webMoreLinks('valorant', { paid: false }).some(l => l.path === '/my-guides')).toBe(false)
    expect(webMoreLinks('cs2', { paid: true }).map(l => l.path)).toEqual(['/guides'])
    expect(webMoreLinks('lol', { paid: true })).toEqual([])
  })

  it('shows only game-relevant links for other games', () => {
    expect(webMoreLinks('cs2').map(l => l.path)).toEqual(['/guides'])
    expect(webMoreLinks('deadlock').map(l => l.path)).toEqual(['/guides'])
    expect(webMoreLinks('lol')).toEqual([])
  })

  it('never links the retired /valorant/playstyle redirect', () => {
    expect(webMoreLinks('valorant').some(l => l.path === '/valorant/playstyle')).toBe(false)
  })

  it('never links the retired /valorant/pregame-brief page (Home has the native brief)', () => {
    expect(WEB_EXPLORE_LINKS.some(l => l.path === '/valorant/pregame-brief')).toBe(false)
  })

  // When the web repo sits next to the desktop (monorepo checkout), every link must be a real page.
  const pages = join(__dirname, '../../../upforge-frontend/app/pages')
  const hasWeb = (() => { try { return statSync(pages).isDirectory() } catch { return false } })()
  it.runIf(hasWeb)('every link is a page on the web', () => {
    const names = new Set(readdirSync(pages))
    for (const game of ['valorant', 'cs2', 'deadlock', 'lol'] as const) {
      for (const l of webMoreLinks(game, { paid: true })) {
        const seg = l.path.slice(1)
        expect(names.has(`${seg}.vue`) || names.has(seg), l.path).toBe(true)
      }
    }
  })
})
