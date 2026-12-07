/**
 * Coach ↔ student roster flow (UI v3): pure helpers shared by Home, the match page,
 * post-game, Coaches and the sidebar badge. No network here — callers pass API payloads in.
 */

/** Student hub payload, as returned by `window.api.coach.getStudentHub()` (loosely typed rows). */
export interface StudentHub {
  coaches: Array<Record<string, unknown>>
  stats?: { coaches_count?: number; pending_reviews?: number; completed_reviews?: number; actionable_matches?: number }
  pending_reviews?: Array<Record<string, unknown>>
  recent_completed?: Array<Record<string, unknown>>
  actionable_analyses?: Array<Record<string, unknown>>
}

export interface CoachReply {
  reviewId: number
  analysisId: number | null
  coachName: string
  map: string | null
  score: string | null
  completedAt: string | null
}

export interface SendCoach {
  coach_id: number
  display_name: string
  avatar_url: string | null
  current_rank: string | null
  can_request_review?: boolean
  can_request_code?: string | null
  can_request_reason?: string | null
  /** Send sheet facts: reviews left this month and typical reply time (absent on older APIs). */
  review_limits?: { active_reviews: number; active_reviews_limit: number; reviews_this_month: number; reviews_month_limit: number } | null
  roster_metrics?: { avg_response_hours?: number | null; completed_reviews?: number | null } | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/**
 * Coach id from an invite the coach shared: `https://upforge.gg/coaches/123#join-roster`,
 * any host with `/coaches/123`, the bare path, or just the number. Anything else → null.
 */
export function parseCoachInvite(input: string): number | null {
  const text = input.trim()
  if (!text) return null
  if (/^\d{1,9}$/.test(text)) {
    const n = Number(text)
    return n > 0 ? n : null
  }
  const m = /(?:^|\/)coaches\/(\d{1,9})(?=$|[/?#])/.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return n > 0 ? n : null
}

function replyFrom(row: Record<string, unknown>): CoachReply | null {
  const reviewId = num(row.id)
  if (reviewId == null) return null
  const coach = (row.coach ?? null) as Record<string, unknown> | null
  const analysis = (row.analysis ?? null) as Record<string, unknown> | null
  const won = num(analysis?.rounds_won)
  const lost = num(analysis?.rounds_lost)
  return {
    reviewId,
    analysisId: num(analysis?.id) ?? num(row.analysis_id),
    coachName: str(coach?.display_name) ?? 'Your coach',
    map: str(analysis?.map) ?? str(analysis?.map_name),
    score: won != null && lost != null ? `${won}–${lost}` : null,
    completedAt: str(row.completed_at),
  }
}

/** Completed coach reviews, newest first. */
export function coachReplies(hub: StudentHub | null | undefined): CoachReply[] {
  const rows = (hub?.recent_completed ?? []).map(replyFrom).filter((r): r is CoachReply => r != null)
  return rows.sort((a, b) => Date.parse(b.completedAt ?? '') - Date.parse(a.completedAt ?? '') || b.reviewId - a.reviewId)
}

/** Replies the student hasn't opened yet, within `maxAgeDays` (default 14). */
export function unseenReplies(
  hub: StudentHub | null | undefined,
  seen: ReadonlySet<number>,
  now = Date.now(),
  maxAgeDays = 14,
): CoachReply[] {
  const cutoff = now - maxAgeDays * 86_400_000
  return coachReplies(hub).filter((r) => {
    if (seen.has(r.reviewId)) return false
    const at = Date.parse(r.completedAt ?? '')
    return Number.isNaN(at) || at >= cutoff
  })
}

/** Replies that weren't in the previous poll (for one desktop notification each). */
export function newReplyIds(previous: ReadonlySet<number>, hub: StudentHub | null | undefined): number[] {
  return coachReplies(hub).map(r => r.reviewId).filter(id => !previous.has(id))
}

/** Coaches as the send sheet expects them. */
export function sendCoaches(hub: StudentHub | null | undefined): SendCoach[] {
  return (hub?.coaches ?? []).flatMap((c) => {
    const id = num(c.coach_id)
    if (id == null) return []
    return [{
      coach_id: id,
      display_name: str(c.display_name) ?? 'Coach',
      avatar_url: str(c.avatar_url),
      current_rank: str(c.current_rank),
      can_request_review: typeof c.can_request_review === 'boolean' ? c.can_request_review : undefined,
      can_request_code: str(c.can_request_code),
      can_request_reason: str(c.can_request_reason),
      ...(c.review_limits && typeof c.review_limits === 'object' ? { review_limits: c.review_limits as SendCoach['review_limits'] } : {}),
      ...(c.roster_metrics && typeof c.roster_metrics === 'object' ? { roster_metrics: c.roster_metrics as SendCoach['roster_metrics'] } : {}),
    }]
  })
}

export type SendState =
  | { kind: 'hidden' }
  | { kind: 'already'; status: string; coachName: string }
  | { kind: 'blocked'; reason: string; coachName: string | null; code: string | null }
  | { kind: 'ready'; coaches: SendCoach[] }

/**
 * Whether this analysis can be sent to a coach. Hidden when the player has no coach or no analysis,
 * "already" when a review for it exists, "blocked" when every coach is at a limit.
 */
export function sendStateFor(hub: StudentHub | null | undefined, analysisId: number | null | undefined): SendState {
  if (!hub || analysisId == null) return { kind: 'hidden' }
  const coaches = sendCoaches(hub)
  if (!coaches.length) return { kind: 'hidden' }
  const existing = [...(hub.pending_reviews ?? []), ...(hub.recent_completed ?? [])].find((r) => {
    const a = (r.analysis ?? null) as Record<string, unknown> | null
    return (num(a?.id) ?? num(r.analysis_id)) === analysisId
  })
  if (existing) {
    const coach = (existing.coach ?? null) as Record<string, unknown> | null
    return { kind: 'already', status: str(existing.status) ?? 'pending', coachName: str(coach?.display_name) ?? 'your coach' }
  }
  const eligible = coaches.filter(c => c.can_request_review !== false)
  if (!eligible.length) {
    const first = coaches.find(c => c.can_request_reason) ?? coaches[0]
    return {
      kind: 'blocked',
      reason: first?.can_request_reason ?? 'Your coaches can’t take another match right now.',
      coachName: coaches.length === 1 ? coaches[0].display_name : null,
      code: coaches.length === 1 ? (coaches[0].can_request_code ?? null) : null,
    }
  }
  return { kind: 'ready', coaches }
}

/**
 * Sidebar badges, one per job (Option A, coaches-flow-proposal.md):
 * Coaches = coach notes ready for you that you haven't opened; Students = matches waiting for your notes.
 */
export function coachBadgeCounts(unseen: number, coachRequests: unknown): { coaches: number; students: number } {
  const students = Array.isArray(coachRequests)
    ? coachRequests.filter((r) => {
        const s = (r as { status?: unknown })?.status
        return s === 'pending' || s === 'in_progress'
      }).length
    : 0
  return { coaches: Math.max(0, unseen), students }
}

/**
 * Approved coach = a coach profile the API hasn't marked as pending/rejected. Older APIs send no
 * status on /coach/roster, so a profile without one counts (same as before).
 */
export function isApprovedCoachProfile(roster: { coach?: { id?: number | null; status?: string | null } | null } | null | undefined): boolean {
  const coach = roster?.coach
  if (!coach?.id) return false
  return coach.status == null || coach.status === 'approved'
}

/** The Students nav item exists only for accounts with a coach profile. Never a toggle. */
export function showStudentsNav(hasCoachProfile: boolean | null | undefined): boolean {
  return hasCoachProfile === true
}

/** Human coaches are always named: "Send to astar", or "Send to a coach" when there are 2+. */
export function sendLabel(coaches: ReadonlyArray<{ display_name: string; can_request_review?: boolean }>): string {
  const eligible = coaches.filter(c => c.can_request_review !== false)
  return eligible.length === 1 ? `Send to ${eligible[0].display_name}` : 'Send to a coach'
}

/** One plain sentence for a reply: "astar left notes on your Lotus 8–13 match." */
export function replySentence(r: CoachReply): string {
  const match = [r.map, r.score].filter(Boolean).join(' ')
  return match ? `${r.coachName} left notes on your ${match} match.` : `${r.coachName} left notes on your match.`
}

/** Home / notification title for a reply: the coach by name. */
export function replyTitle(r: Pick<CoachReply, 'coachName'>): string {
  return `${r.coachName} replied`
}

// ---- seen-reply memory (per viewer convenience; safe if storage is unavailable) ----
const SEEN_KEY = 'uf.coachReplies.seen'
const NOTIFIED_KEY = 'uf.coachReplies.notified'
const MAX_IDS = 200

function readIds(key: string, storage: Storage | null): Set<number> {
  try {
    const raw = storage?.getItem(key)
    const arr = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(arr) ? arr.filter((n): n is number => Number.isInteger(n)) : [])
  } catch {
    return new Set()
  }
}

function writeIds(key: string, ids: Set<number>, storage: Storage | null): void {
  try { storage?.setItem(key, JSON.stringify([...ids].slice(-MAX_IDS))) } catch { /* ignore */ }
}

function store(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export const readSeenReplies = (s: Storage | null = store()) => readIds(SEEN_KEY, s)
export function markReplySeen(id: number, s: Storage | null = store()): void {
  const ids = readIds(SEEN_KEY, s); ids.add(id); writeIds(SEEN_KEY, ids, s)
}
export const readNotifiedReplies = (s: Storage | null = store()) => readIds(NOTIFIED_KEY, s)
export function markRepliesNotified(idsToAdd: number[], s: Storage | null = store()): void {
  const ids = readIds(NOTIFIED_KEY, s); idsToAdd.forEach(i => ids.add(i)); writeIds(NOTIFIED_KEY, ids, s)
}

// ---- "I have a coach" reminder set during onboarding ----
const INVITE_LATER_KEY = 'uf.rosterFlow.joinCoachLater'
export function readJoinCoachLater(s: Storage | null = store()): boolean {
  try { return s?.getItem(INVITE_LATER_KEY) === '1' } catch { return false }
}
export function setJoinCoachLater(on: boolean, s: Storage | null = store()): void {
  try { if (on) s?.setItem(INVITE_LATER_KEY, '1'); else s?.removeItem(INVITE_LATER_KEY) } catch { /* ignore */ }
}
