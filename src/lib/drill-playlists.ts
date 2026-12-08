/**
 * Warm-up playlists: trainer drills queued to play in one go (API /api/drill-playlists).
 * A playlist is shared by a random code; a coach can send one to a student on their roster.
 * Pure helpers only (no Vue, no IPC): normalising API replies, the share code, and the guided-session plan.
 */
import {
  drillDisplayName,
  isScenarioForGame,
  trainerScenarioRole,
  TRAINER_SCENARIOS,
  type TrainerDifficulty,
  type TrainerScenarioKey,
} from './trainer-scenarios'
import type { SessionStep } from './structured-session'

export interface PlaylistItem {
  trainer_scenario: TrainerScenarioKey
  trainer_difficulty: TrainerDifficulty
  trainer_duration_seconds: number
}

export interface DrillPlaylist {
  id: number
  game: string
  title: string
  items: PlaylistItem[]
  share_code: string
}

/** A playlist a coach sent (snapshot) — played like any other, then marked done or skipped. */
export interface AssignedPlaylist {
  id: number
  game: string
  title: string
  items: PlaylistItem[]
  note: string | null
  coachName: string | null
  assignedAt: string | null
}

export interface PlaylistsReply {
  playlists: DrillPlaylist[]
  assigned: AssignedPlaylist[]
  maxItems: number
  maxPlaylists: number
}

/** A playlist found by code: drills only (the API never says who made it). */
export interface SharedPlaylist {
  game: string
  title: string
  items: PlaylistItem[]
  share_code: string
}

/** Same numbers as the API's config/drill-playlists.php (the API reply wins when it sends its own). */
export const PLAYLIST_MAX_ITEMS = 8
export const PLAYLIST_MAX_PLAYLISTS = 20
export const PLAYLIST_TITLE_MAX = 60
export const PLAYLIST_DURATIONS = [30, 60, 90, 120] as const
const DIFFICULTIES: readonly TrainerDifficulty[] = ['easy', 'medium', 'hard', 'pro']
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 8

const PLAYLIST_ROLES = ['recommended', 'variant', 'free_play'] as const

/** Drills a playlist may hold for a game: recommended first, then variants and free play (no beta, unlisted or retired). */
export function playlistScenarioOptions(game: string): Array<{ key: TrainerScenarioKey; label: string }> {
  const rank = (key: string) => PLAYLIST_ROLES.indexOf(trainerScenarioRole(key) as (typeof PLAYLIST_ROLES)[number])
  return TRAINER_SCENARIOS
    .filter(def => !def.retired && isScenarioForGame(def.key, game) && rank(def.key) >= 0)
    .sort((a, b) => rank(a.key) - rank(b.key))
    .map(def => ({ key: def.key, label: def.label }))
}

/** "abcd 2345" / "ABCD-2345" → "ABCD2345"; null when it cannot be a code. */
export function normaliseShareCode(raw: string): string | null {
  const code = raw.replace(/[\s-]+/g, '').toUpperCase()
  if (code.length !== CODE_LENGTH) return null
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null
  return code
}

/** "ABCD2345" → "ABCD-2345" (easier to read out or type). */
export function formatShareCode(code: string): string {
  return code.length === CODE_LENGTH ? `${code.slice(0, 4)}-${code.slice(4)}` : code
}

export function playlistSeconds(items: ReadonlyArray<Pick<PlaylistItem, 'trainer_duration_seconds'>>): number {
  return items.reduce((sum, i) => sum + i.trainer_duration_seconds, 0)
}

/** "4 drills · 3 min" (under a minute: "45 s"). */
export function playlistSummary(items: ReadonlyArray<Pick<PlaylistItem, 'trainer_duration_seconds'>>): string {
  const secs = playlistSeconds(items)
  const time = secs < 60 ? `${secs} s` : `${Math.round(secs / 60)} min`
  return `${items.length} ${items.length === 1 ? 'drill' : 'drills'} · ${time}`
}

/** "Gridshot, Micro Flick, Strafe Track" (first three, then "+2"). */
export function playlistDrillNames(items: ReadonlyArray<Pick<PlaylistItem, 'trainer_scenario'>>): string {
  const names = items.map(i => drillDisplayName(i.trainer_scenario))
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} +${names.length - 3}` : names.join(', ')
}

/** The guided-session plan: every drill is a warm-up step, in order. */
export function playlistSessionSteps(title: string, items: readonly PlaylistItem[]): SessionStep[] {
  return items.map((item, i) => ({
    phase: 'warmup',
    phaseLabel: `${i + 1} of ${items.length}`,
    scenario: item.trainer_scenario,
    difficulty: item.trainer_difficulty,
    duration_seconds: item.trainer_duration_seconds,
    weakness: 'playlist',
    weakness_score: 0,
    reason: `Playlist: ${title}`,
  }))
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : ''
}

function posInt(v: unknown): number | null {
  return typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null
}

/** Rows this build cannot launch are dropped (an older trainer, or a drill added after this release). */
export function toPlaylistItems(raw: unknown): PlaylistItem[] {
  if (!Array.isArray(raw)) return []
  const items: PlaylistItem[] = []
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue
    const r = row as Record<string, unknown>
    const scenario = str(r.trainer_scenario)
    const difficulty = str(r.trainer_difficulty) as TrainerDifficulty
    const duration = Number(r.trainer_duration_seconds)
    if (!TRAINER_SCENARIOS.some(d => d.key === scenario) || !DIFFICULTIES.includes(difficulty)) continue
    if (!Number.isInteger(duration) || duration < 30 || duration > 300) continue
    items.push({ trainer_scenario: scenario as TrainerScenarioKey, trainer_difficulty: difficulty, trainer_duration_seconds: duration })
  }
  return items
}

export function toSharedPlaylist(raw: unknown): SharedPlaylist | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const items = toPlaylistItems(r.items)
  const code = normaliseShareCode(str(r.share_code))
  if (!items.length || !code || !str(r.title)) return null
  return { game: str(r.game) || 'valorant', title: str(r.title), items, share_code: code }
}

/** GET /api/drill-playlists → own playlists and active coach-sent ones; empty playlists are dropped. */
export function toPlaylistsReply(raw: unknown): PlaylistsReply {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const playlists: DrillPlaylist[] = []
  for (const row of Array.isArray(body.playlists) ? body.playlists : []) {
    const r = (row ?? {}) as Record<string, unknown>
    const id = posInt(r.id)
    const shared = toSharedPlaylist(r)
    if (id && shared) playlists.push({ id, ...shared })
  }
  const assigned: AssignedPlaylist[] = []
  for (const row of Array.isArray(body.assigned) ? body.assigned : []) {
    const r = (row ?? {}) as Record<string, unknown>
    const id = posInt(r.id)
    const items = toPlaylistItems(r.items)
    if (!id || !items.length) continue
    const coach = (r.coach && typeof r.coach === 'object' ? r.coach : {}) as Record<string, unknown>
    assigned.push({
      id, game: str(r.game) || 'valorant', title: str(r.title) || 'Playlist', items,
      note: str(r.note) || null, coachName: str(coach.name) || null, assignedAt: str(r.assigned_at) || null,
    })
  }
  const limits = (body.limits && typeof body.limits === 'object' ? body.limits : {}) as Record<string, unknown>
  return {
    playlists,
    assigned,
    maxItems: posInt(limits.max_items) ?? PLAYLIST_MAX_ITEMS,
    maxPlaylists: posInt(limits.max_playlists) ?? PLAYLIST_MAX_PLAYLISTS,
  }
}

/** Client-side check before saving; the API checks again. Null when fine. */
export function playlistDraftError(title: string, items: readonly PlaylistItem[], maxItems = PLAYLIST_MAX_ITEMS): string | null {
  if (!title.trim()) return 'Name the playlist.'
  if (title.trim().length > PLAYLIST_TITLE_MAX) return `Keep the name under ${PLAYLIST_TITLE_MAX} characters.`
  if (!items.length) return 'Add at least one drill.'
  if (items.length > maxItems) return `A playlist holds up to ${maxItems} drills.`
  return null
}

/** Coach view of the student's training panel: own playlists to send, and the ones already sent. */
export interface CoachPlaylistPanel {
  options: Array<{ id: number; title: string; itemCount: number }>
  sent: Array<{ id: number; title: string; status: 'active' | 'completed' | 'skipped'; assignedAt: string | null }>
}

const SENT_STATUS: Record<string, CoachPlaylistPanel['sent'][number]['status']> = { active: 'active', completed: 'completed', skipped: 'skipped' }

/** GET /api/coach/roster/students/{id}/training → the playlist part (older APIs: empty lists). */
export function toCoachPlaylistPanel(raw: unknown, game?: string | null): CoachPlaylistPanel {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const options: CoachPlaylistPanel['options'] = []
  for (const row of Array.isArray(body.coach_playlists) ? body.coach_playlists : []) {
    const r = (row ?? {}) as Record<string, unknown>
    const id = posInt(r.id)
    const count = typeof r.item_count === 'number' ? r.item_count : 0
    if (!id || count < 1 || (game && str(r.game) && str(r.game) !== game)) continue
    options.push({ id, title: str(r.title) || 'Playlist', itemCount: count })
  }
  const sent: CoachPlaylistPanel['sent'] = []
  for (const row of Array.isArray(body.assigned_playlists) ? body.assigned_playlists : []) {
    const r = (row ?? {}) as Record<string, unknown>
    const id = posInt(r.id)
    const status = SENT_STATUS[str(r.status)]
    if (!id || !status) continue
    sent.push({ id, title: str(r.title) || 'Playlist', status, assignedAt: str(r.assigned_at) || null })
  }
  return { options, sent }
}

/** "Waiting" / "Played" / "Skipped" — what the student did with a sent playlist. */
export function sentPlaylistStatus(status: CoachPlaylistPanel['sent'][number]['status']): string {
  return status === 'completed' ? 'Played' : status === 'skipped' ? 'Skipped' : 'Waiting'
}
