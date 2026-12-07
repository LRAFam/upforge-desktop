/**
 * UI v3 sidebar structure for solo players (UX review #18).
 * Primary nav is always Coach · Matches · Practice · Progress. Coaches, Students and Squad join
 * the main list only when they are relevant to this account; otherwise they (and the dev tools)
 * sit in a collapsible "More" group at the bottom, so no route becomes unreachable.
 * Coaches (getting coached), Students (coaching others) and Squad (paid team plan) stay separate.
 */
import type { UfIconName } from './uf-icons'

export interface SidebarItem {
  to: string
  label: string
  icon: UfIconName
  match: (path: string) => boolean
  /** Route that must be allowed for the current game (see v3AllowedRoutes). */
  needs?: string
}

export interface SidebarFacts {
  /** Routes allowed for the current game. */
  allowed: ReadonlySet<string>
  /** Has or had a coach: on a roster, or any sent/finished coach request. */
  hasCoachHistory: boolean
  /** Approved coach profile (coaching others). */
  isCoach: boolean
  /** In a squad (the paid team plan). */
  squadMember: boolean
  /** Developer mode is on in Settings. */
  devMode: boolean
}

const PRIMARY: SidebarItem[] = [
  { to: '/dashboard', label: 'Coach', icon: 'home', match: p => p === '/dashboard' },
  { to: '/recordings', label: 'Matches', icon: 'matches', match: p => ['/recordings', '/matches', '/history', '/vod-review', '/clips', '/cloud-storage'].includes(p) },
  { to: '/training', label: 'Practice', icon: 'practice', match: p => p.startsWith('/training'), needs: '/training' },
  { to: '/stats', label: 'Progress', icon: 'progress', match: p => p === '/stats' || p.startsWith('/stats/') },
]
const COACHES: SidebarItem = { to: '/rosters', label: 'Coaches', icon: 'chat', match: p => p === '/rosters' }
const FIND_COACH: SidebarItem = { ...COACHES, label: 'Find a coach' }
const STUDENTS: SidebarItem = { to: '/students', label: 'Students', icon: 'list', match: p => p === '/students' }
const SQUAD: SidebarItem = { to: '/squad', label: 'Squad', icon: 'team', match: p => p.startsWith('/squad'), needs: '/squad' }
const DEVELOPER: SidebarItem = { to: '/dev', label: 'Developer', icon: 'code', match: p => p === '/dev' || p.startsWith('/dev/') }
// Overstep is a lab recorder; it is only reachable for users with developer mode on.
const OVERSTEP: SidebarItem = { to: '/overstep', label: 'Overstep', icon: 'lab', match: p => p === '/overstep' }

export function sidebarNav(f: SidebarFacts): { main: SidebarItem[]; more: SidebarItem[] } {
  const ok = (i: SidebarItem) => !i.needs || f.allowed.has(i.needs)
  const main = PRIMARY.filter(ok)
  const more: SidebarItem[] = []
  if (f.hasCoachHistory) main.push(COACHES)
  else more.push(FIND_COACH)
  if (f.isCoach) main.push(STUDENTS)
  if (ok(SQUAD)) (f.squadMember ? main : more).push(SQUAD)
  if (f.devMode) more.push(DEVELOPER, OVERSTEP)
  return { main, more }
}

/** Has or had a coach: any coach on the roster hub, or any pending/finished coach request. */
export function hasCoachHistory(hub: {
  coaches?: unknown[] | null
  stats?: { coaches_count?: number; pending_reviews?: number; completed_reviews?: number } | null
  pending_reviews?: unknown[] | null
  recent_completed?: unknown[] | null
} | null | undefined): boolean {
  if (!hub) return false
  const s = hub.stats ?? {}
  return (hub.coaches?.length ?? 0) > 0
    || (hub.pending_reviews?.length ?? 0) > 0
    || (hub.recent_completed?.length ?? 0) > 0
    || (s.coaches_count ?? 0) > 0
    || (s.pending_reviews ?? 0) > 0
    || (s.completed_reviews ?? 0) > 0
}

/** "More" opens by itself when the current page lives inside it. */
export function moreOpenFor(path: string, more: readonly SidebarItem[], stored: boolean): boolean {
  return stored || more.some(i => i.match(path))
}
