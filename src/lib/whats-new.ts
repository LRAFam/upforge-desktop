import { reactive } from 'vue'
import releaseNotes from '../../release-notes.json'

/**
 * "What's new" after an app update. release-notes.json (repo root) is the one source: this panel
 * and the GitHub release body (scripts/publish-release.cjs) both read it. A version bump without
 * an entry fails src/lib/whats-new.test.ts, so CI blocks the release tag.
 */
export interface ReleaseNote { version: string; date: string; notes: string[] }

/** Most versions the panel lists at once (newest first) when several updates were skipped. */
export const MAX_WHATS_NEW_ENTRIES = 3
/** localStorage key: the newest version whose notes the player has seen (or skipped as a fresh install). */
export const WHATS_NEW_SEEN_KEY = 'upforge_whats_new_seen'

/** Compares x.y.z versions numerically; pre-release tails are ignored. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('-')[0].split('.').map(n => Number(n) || 0)
  const pb = b.split('-')[0].split('.').map(n => Number(n) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d
  }
  return 0
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [...(releaseNotes as ReleaseNote[])]
  .sort((a, b) => compareVersions(b.version, a.version))

/** Entries newer than `after` (exclusive, null = none) up to `upTo` (inclusive), newest first, capped. */
export function notesBetween(
  after: string | null,
  upTo: string,
  all: readonly ReleaseNote[] = RELEASE_NOTES,
  cap = MAX_WHATS_NEW_ENTRIES,
): ReleaseNote[] {
  return [...all]
    .filter(e => compareVersions(e.version, upTo) <= 0 && (after === null || compareVersions(e.version, after) > 0))
    .sort((a, b) => compareVersions(b.version, a.version))
    .slice(0, cap)
}

export interface LaunchDecision {
  /** Notes to show now (empty = show nothing). */
  entries: ReleaseNote[]
  /** Store `current` as seen straight away (nothing to show). Otherwise it is stored when the panel is dismissed. */
  markSeenNow: boolean
}

/**
 * What to show on launch.
 * - Same version as last time: nothing.
 * - Never stored and not onboarded yet: a fresh install. Nothing; this version counts as seen.
 * - Never stored but already onboarded: updated from a build before this panel existed. This version's notes only.
 * - Otherwise: every version since the last one seen, newest first, capped. No notes: nothing, marked seen.
 */
export function whatsNewOnLaunch(opts: {
  lastSeen: string | null
  current: string
  onboarded: boolean
  all?: readonly ReleaseNote[]
}): LaunchDecision {
  const { lastSeen, current, onboarded, all = RELEASE_NOTES } = opts
  if (lastSeen && compareVersions(lastSeen, current) >= 0) return { entries: [], markSeenNow: lastSeen !== current }
  if (!lastSeen && !onboarded) return { entries: [], markSeenNow: true }
  const entries = lastSeen
    ? notesBetween(lastSeen, current, all)
    : all.filter(e => e.version === current)
  return { entries, markSeenNow: entries.length === 0 }
}

export function readWhatsNewSeen(store: Pick<Storage, 'getItem'> | null = safeStorage()): string | null {
  try { return store?.getItem(WHATS_NEW_SEEN_KEY) || null } catch { return null }
}

export function writeWhatsNewSeen(version: string, store: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { store?.setItem(WHATS_NEW_SEEN_KEY, version) } catch { /* ignore */ }
}

function safeStorage(): Storage | null {
  return typeof localStorage === 'undefined' ? null : localStorage
}

/** Shared panel state: App.vue renders the panel; Help reopens it. */
export const whatsNewPanel = reactive<{ open: boolean; entries: ReleaseNote[]; markOnClose: string | null }>({
  open: false,
  entries: [],
  markOnClose: null,
})

/** Opens the panel. `markOnClose` = version to store as seen when it is dismissed. */
export function openWhatsNew(entries: ReleaseNote[], markOnClose: string | null = null): void {
  if (!entries.length) return
  whatsNewPanel.entries = entries
  whatsNewPanel.markOnClose = markOnClose
  whatsNewPanel.open = true
}

export function closeWhatsNew(): void {
  if (whatsNewPanel.markOnClose) writeWhatsNewSeen(whatsNewPanel.markOnClose)
  whatsNewPanel.open = false
  whatsNewPanel.markOnClose = null
}
