/**
 * Where a "What's new" action lands. The takeover closes, routes to the screen, and leaves one pending
 * landing; the screen that owns the target takes it (once) and opens / outlines the exact thing:
 * - focus_rounds: Coach, the focus rounds list open, its first row outlined.
 * - focus_choose: Coach, Change focus open, that habit's row outlined.
 * - drill: Practice › Drills, that drill's tile outlined.
 * A landing nobody takes expires, so it never fires later on an unrelated visit.
 */
import { reactive } from 'vue'

export type Landing =
  | { kind: 'focus_rounds' }
  | { kind: 'focus_choose'; metric: string }
  | { kind: 'drill'; scenario: string }

/** How long the red outline stays on the landed row. */
export const LANDING_FLASH_MS = 2000
/** A pending landing older than this is dropped (the screen never showed it). */
export const LANDING_MAX_AGE_MS = 15_000

export const landingState = reactive<{ pending: (Landing & { at: number }) | null }>({ pending: null })

/** The route a landing opens. */
export function landingRoute(l: Landing): { path: string; query?: Record<string, string> } {
  return l.kind === 'drill' ? { path: '/training' } : { path: '/dashboard' }
}

export function setLanding(l: Landing, now = Date.now()): void {
  landingState.pending = { ...l, at: now }
}

/** The pending landing of this kind (and matching `match`), cleared as it is taken. Null when none or stale. */
export function takeLanding<K extends Landing['kind']>(
  kind: K,
  match: (l: Extract<Landing, { kind: K }>) => boolean = () => true,
  now = Date.now(),
): Extract<Landing, { kind: K }> | null {
  const p = landingState.pending
  if (!p) return null
  if (now - p.at > LANDING_MAX_AGE_MS || now < p.at) { landingState.pending = null; return null }
  if (p.kind !== kind) return null
  const { at: _at, ...l } = p
  if (!match(l as Extract<Landing, { kind: K }>)) return null
  landingState.pending = null
  return l as Extract<Landing, { kind: K }>
}

/** Pending landing kind, for a watcher (reactive). */
export function pendingLandingKind(): Landing['kind'] | null {
  return landingState.pending?.kind ?? null
}

const reducedMotion = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * Scrolls the element into view and outlines it in red for LANDING_FLASH_MS (class `uf-landed`).
 * Reduced motion: jumps instead of scrolling and the outline doesn't fade.
 */
export function flashLanded(el: Element | null | undefined, ms = LANDING_FLASH_MS): void {
  if (!el) return
  const still = reducedMotion()
  ;(el as HTMLElement).scrollIntoView?.({ block: 'center', behavior: still ? 'auto' : 'smooth' })
  el.classList.add('uf-landed')
  if (still) el.classList.add('uf-landed--still')
  setTimeout(() => el.classList.remove('uf-landed', 'uf-landed--still'), ms)
}
