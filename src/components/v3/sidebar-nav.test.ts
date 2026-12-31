import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { hasCoachHistory, moreOpenFor, sidebarNav, type SidebarFacts } from './sidebar-nav'

const allowed = new Set(['/training', '/squad'])
const solo: SidebarFacts = { allowed, hasCoachHistory: false, isCoach: false, squadMember: false, devMode: false }
const labels = (f: SidebarFacts) => {
  const n = sidebarNav(f)
  return { main: n.main.map(i => i.label), more: n.more.map(i => i.label) }
}

describe('sidebarNav', () => {
  it('solo player: four primary items, the rest under More', () => {
    expect(labels(solo)).toEqual({ main: ['Coach', 'Matches', 'Practice', 'Progress'], more: ['Find a coach', 'Squad'] })
  })

  it('Find a coach and Coaches open the same route', () => {
    const find = sidebarNav(solo).more.find(i => i.label === 'Find a coach')
    const coaches = sidebarNav({ ...solo, hasCoachHistory: true }).main.find(i => i.label === 'Coaches')
    expect(find?.to).toBe('/rosters')
    expect(coaches?.to).toBe('/rosters')
  })

  it('Coaches joins the main list when the player has or had a coach', () => {
    expect(labels({ ...solo, hasCoachHistory: true })).toEqual({ main: ['Coach', 'Matches', 'Practice', 'Progress', 'Coaches'], more: ['Squad'] })
  })

  it('Students only for approved coaches, never under More', () => {
    expect(labels({ ...solo, isCoach: true }).main).toContain('Students')
    const n = labels(solo)
    expect([...n.main, ...n.more]).not.toContain('Students')
  })

  it('Squad in the main list only for squad members', () => {
    expect(labels({ ...solo, squadMember: true })).toEqual({ main: ['Coach', 'Matches', 'Practice', 'Progress', 'Squad'], more: ['Find a coach'] })
  })

  it('Developer and Overstep only in dev mode, inside More', () => {
    expect(labels(solo).more).not.toContain('Developer')
    expect(labels(solo).more).not.toContain('Overstep')
    expect(labels({ ...solo, devMode: true }).more).toEqual(['Find a coach', 'Squad', 'Developer', 'Overstep'])
  })

  it('everything relevant: More is empty (and hidden)', () => {
    expect(labels({ allowed, hasCoachHistory: true, isCoach: true, squadMember: true, devMode: false })).toEqual({
      main: ['Coach', 'Matches', 'Practice', 'Progress', 'Coaches', 'Students', 'Squad'], more: [],
    })
  })

  it('routes the current game does not allow stay hidden', () => {
    expect(labels({ ...solo, allowed: new Set() })).toEqual({ main: ['Coach', 'Matches', 'Progress'], more: ['Find a coach'] })
  })

  it('every route the old sidebar linked is still reachable for the right account', () => {
    const all = sidebarNav({ allowed, hasCoachHistory: false, isCoach: true, squadMember: false, devMode: true })
    const routes = new Set([...all.main, ...all.more].map(i => i.to))
    for (const r of ['/dashboard', '/recordings', '/training', '/stats', '/rosters', '/students', '/squad', '/dev', '/overstep']) {
      expect(routes.has(r)).toBe(true)
    }
  })

  it('Progress stays lit on its sub-pages (Your map)', () => {
    const progress = sidebarNav(solo).main.find(i => i.label === 'Progress')!
    expect(progress.match('/stats')).toBe(true)
    expect(progress.match('/stats/map')).toBe(true)
    expect(progress.match('/statsx')).toBe(false)
  })
})

describe('hasCoachHistory', () => {
  it('false for no hub or an empty hub', () => {
    expect(hasCoachHistory(null)).toBe(false)
    expect(hasCoachHistory({ coaches: [], stats: { coaches_count: 0, pending_reviews: 0, completed_reviews: 0 }, pending_reviews: [], recent_completed: [] })).toBe(false)
  })
  it('true when on a roster or with any sent or finished request', () => {
    expect(hasCoachHistory({ coaches: [{}] })).toBe(true)
    expect(hasCoachHistory({ coaches: [], pending_reviews: [{}] })).toBe(true)
    expect(hasCoachHistory({ coaches: [], recent_completed: [{}] })).toBe(true)
    expect(hasCoachHistory({ coaches: [], stats: { completed_reviews: 2 } })).toBe(true)
  })
})

describe('moreOpenFor', () => {
  const more = sidebarNav({ ...solo, devMode: true }).more
  it('opens when the current page is inside More', () => {
    expect(moreOpenFor('/overstep', more, false)).toBe(true)
    expect(moreOpenFor('/rosters', more, false)).toBe(true)
    expect(moreOpenFor('/dashboard', more, false)).toBe(false)
    expect(moreOpenFor('/dashboard', more, true)).toBe(true)
  })
})

describe('SidebarV3 wiring', () => {
  const side = readFileSync(new URL('./SidebarV3.vue', import.meta.url), 'utf8')
  it('renders both groups from sidebarNav and keeps Help and Settings at the bottom', () => {
    expect(side).toContain('v-for="i in nav.main"')
    expect(side).toContain('v-for="i in nav.more"')
    expect(side).toContain(':aria-expanded="moreOpen"')
    expect(side.indexOf('nav.more')).toBeLessThan(side.indexOf("go('/help', $event)"))
  })
})

describe('SidebarV3 plan line refresh (UXQ1225-D02)', () => {
  const side = readFileSync(new URL('./SidebarV3.vue', import.meta.url), 'utf8')
  it('reads the profile again when the plan changes, without a restart', () => {
    expect(side).toContain("'account:billing-refreshed', 'checkout:completed'")
    expect(side).toContain('refreshPlan()')
  })
})
