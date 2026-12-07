import { reactive } from 'vue'
import releaseNotes from '../../release-notes.json'

/**
 * "What's new" after an app update. release-notes.json (repo root) is the one source: the in-app
 * takeover, the Help list and the GitHub release body (scripts/publish-release.cjs) all read it.
 * A version bump without an entry fails src/lib/whats-new.test.ts, so CI blocks the release tag.
 *
 * Two kinds of entry:
 * - highlight: a full-screen takeover on the first launch after the update (intro, one screen per
 *   highlight, then "Also in X"). Media lives in src/assets/whats-new/<version>/.
 * - minor: a one-line summary. Never pops up; only listed in Help → What's new.
 */
/** `position`: optional CSS object-position for the crop (default "50% 40%"). */
export interface WhatsNewMedia { image: string; video?: string; position?: string }
export interface WhatsNewHighlight {
  label: string
  title: string
  line: string
  media: WhatsNewMedia
  action: { label: string; route: string }
}
export interface WhatsNewAlso { area: string; text: string }
export interface HighlightRelease {
  version: string
  date: string
  kind: 'highlight'
  headline: string
  hero: string
  highlights: WhatsNewHighlight[]
  /** Optional big title on the "Also in X" screen. */
  alsoTitle?: string
  also: WhatsNewAlso[]
}
export interface MinorRelease { version: string; date: string; kind: 'minor'; summary: string }
export type ReleaseNote = HighlightRelease | MinorRelease

/** localStorage key: the newest version the player has seen (or skipped as a fresh install). */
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

const newestFirst = (a: ReleaseNote, b: ReleaseNote) => compareVersions(b.version, a.version)

export const RELEASE_NOTES: readonly ReleaseNote[] = [...(releaseNotes as ReleaseNote[])].sort(newestFirst)

/** Entries newer than `after` (exclusive, null = all) up to `upTo` (inclusive), newest first. */
export function notesBetween(after: string | null, upTo: string, all: readonly ReleaseNote[] = RELEASE_NOTES): ReleaseNote[] {
  return all
    .filter(e => compareVersions(e.version, upTo) <= 0 && (after === null || compareVersions(e.version, after) > 0))
    .sort(newestFirst)
}

/** One line for a version when it is listed under another update's "Also" screen. */
export function oneLine(e: ReleaseNote): string {
  return e.kind === 'minor' ? e.summary : e.headline
}

export interface Takeover { release: HighlightRelease; extra: WhatsNewAlso[] }

export interface LaunchDecision {
  /** The takeover to show now, or null. */
  takeover: Takeover | null
  /** Store `current` as seen straight away (nothing to show). Otherwise it is stored when the takeover closes. */
  markSeenNow: boolean
}

/**
 * What to show on launch.
 * - Same version as last time (or a downgrade): nothing.
 * - Never stored and not onboarded yet: a fresh install. Nothing; this version counts as seen.
 * - Never stored but already onboarded: updated from a build before this existed. This version only.
 * - Otherwise every version since the last one seen. If any is a highlight, the newest highlight's
 *   takeover, with each other version as one line on its "Also" screen. Only minor ones: nothing.
 */
export function whatsNewOnLaunch(opts: {
  lastSeen: string | null
  current: string
  onboarded: boolean
  all?: readonly ReleaseNote[]
}): LaunchDecision {
  const { lastSeen, current, onboarded, all = RELEASE_NOTES } = opts
  if (lastSeen && compareVersions(lastSeen, current) >= 0) return { takeover: null, markSeenNow: lastSeen !== current }
  if (!lastSeen && !onboarded) return { takeover: null, markSeenNow: true }
  const range = lastSeen ? notesBetween(lastSeen, current, all) : all.filter(e => e.version === current)
  const release = range.find((e): e is HighlightRelease => e.kind === 'highlight')
  if (!release) return { takeover: null, markSeenNow: true }
  const extra = range.filter(e => e !== release).map(e => ({ area: e.version, text: oneLine(e) }))
  return { takeover: { release, extra }, markSeenNow: false }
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

/** Bundled media, keyed by path under src/assets/whats-new (e.g. "3.4.48/hero.webp"). */
const mediaUrls: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob('../assets/whats-new/**/*.{webp,jpg,jpeg,png,webm,mp4}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>)
    .map(([k, v]) => [k.replace('../assets/whats-new/', ''), v]),
)

export function whatsNewMediaUrl(path: string | undefined): string | undefined {
  return path ? mediaUrls[path] : undefined
}

/** "8 Dec", or "8 Dec 2026" with the year. */
export function formatNoteDate(date: string, withYear = false): string {
  const d = new Date(`${date}T12:00:00Z`)
  if (Number.isNaN(d.getTime())) return date
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(withYear ? { year: 'numeric' } : {}), timeZone: 'UTC' })
}

/** Shared takeover state: App.vue renders it; Help replays it. */
export const whatsNewPanel = reactive<{ open: boolean; takeover: Takeover | null; markOnClose: string | null }>({
  open: false,
  takeover: null,
  markOnClose: null,
})

/** Opens the takeover. `markOnClose` = version to store as seen when it closes (null when replayed from Help). */
export function openWhatsNew(takeover: Takeover, markOnClose: string | null = null): void {
  whatsNewPanel.takeover = takeover
  whatsNewPanel.markOnClose = markOnClose
  whatsNewPanel.open = true
}

export function closeWhatsNew(): void {
  if (whatsNewPanel.markOnClose) writeWhatsNewSeen(whatsNewPanel.markOnClose)
  whatsNewPanel.open = false
  whatsNewPanel.markOnClose = null
}
