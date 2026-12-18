/**
 * The API's finding → drill rulebook (GET /api/drills/rulebook, config/coach-drills.php on the API).
 * Desktop keeps no table of its own: an empty `scenarios` list means there is no proven drill for that
 * finding yet, and the app says so instead of offering an unrelated aim drill.
 */
import { ref, type Ref } from 'vue'
import { readCache, writeCache } from './stale-cache'

/**
 * The practice step for a focus with no trainer drill (newer API, behind a server switch): rerun the player's
 * own replay deaths behind that focus, or a habit to try in the next match.
 */
export interface FocusPracticeStep {
  kind: 'rerun_moments' | 'next_match'
  label: string
  text: string
  /** Asked before each try (e.g. "where was my nearest teammate?"); null when none. */
  prompt: string | null
}

export interface DrillRulebookEntry {
  trigger: string
  title: string
  scenarios: { key: string; label: string }[]
  practice?: FocusPracticeStep
}

function parsePractice(v: unknown): FocusPracticeStep | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined
  const p = v as Record<string, unknown>
  if (p.kind !== 'rerun_moments' && p.kind !== 'next_match') return undefined
  const label = typeof p.label === 'string' ? p.label.trim() : ''
  const text = typeof p.text === 'string' ? p.text.trim() : ''
  if (!label || !text) return undefined
  return { kind: p.kind, label, text, prompt: typeof p.prompt === 'string' && p.prompt.trim() ? p.prompt.trim() : null }
}

export type DrillRulebook = Record<string, DrillRulebookEntry>

/** Keep only well-formed entries (the response is untrusted JSON). */
export function parseDrillRulebook(raw: unknown): DrillRulebook | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const out: DrillRulebook = {}
  for (const [metric, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== 'object') continue
    const e = v as Record<string, unknown>
    const scenarios = Array.isArray(e.scenarios)
      ? e.scenarios.filter((s): s is { key: string; label: string } =>
        !!s && typeof s === 'object' && typeof (s as { key?: unknown }).key === 'string')
        .map(s => ({ key: s.key, label: typeof s.label === 'string' ? s.label : s.key }))
      : []
    const practice = parsePractice(e.practice)
    out[metric] = { trigger: typeof e.trigger === 'string' ? e.trigger : metric, title: typeof e.title === 'string' ? e.title : '', scenarios, ...(practice ? { practice } : {}) }
  }
  return out
}

const RULEBOOK_CACHE_KEY = 'practice:drill-rulebook'
const cache: Ref<DrillRulebook | null> = ref(null)
let inflight: Promise<void> | null = null
let hydrated = false
let fresh = false

/**
 * Shared, refreshed once per app run (retried on the next call when it failed). Valorant only for now.
 * The last rulebook is remembered between runs (stale cache), so a screen knows at once which drills a
 * finding has instead of redrawing when the request lands a few seconds later.
 */
export function useDrillRulebook(api?: { getDrillRulebook?: (game?: string) => Promise<unknown> }): Ref<DrillRulebook | null> {
  if (!hydrated) {
    hydrated = true
    const saved = parseDrillRulebook(readCache<unknown>(RULEBOOK_CACHE_KEY)?.value)
    if (saved && !cache.value) cache.value = saved
  }
  if (!fresh && !inflight && api?.getDrillRulebook) {
    inflight = api.getDrillRulebook('valorant')
      .then(raw => {
        const parsed = parseDrillRulebook(raw)
        if (!parsed) return
        cache.value = parsed
        fresh = true
        writeCache(RULEBOOK_CACHE_KEY, parsed)
      })
      .catch(() => {})
      .finally(() => { inflight = null })
  }
  return cache
}
