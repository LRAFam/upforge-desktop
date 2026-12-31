/**
 * "Send this match to a coach" (paid, by match). The app gets the match ready (recording and clips in the
 * cloud, where the coach can watch them); choosing the coach and paying happen on upforge.gg.
 * Pure rules over the API reply, so the match page stays a thin view.
 */
export interface SendCoach { id: number; name: string; price: string; turnaround: string }

export type SendMatchState =
  | { kind: 'hidden' }
  | { kind: 'sent'; coachName: string; line: string; readPath: string | null }
  /**
   * `needsUpload`: the only video of this match is on this PC. `coaches` are the ones to pick from (after the
   * upload, when it needs one). `unseen`: the API has nothing of this match, so it cannot name coaches or prices yet.
   */
  | { kind: 'offer'; price: string | null; coaches: SendCoach[]; needsUpload: boolean; unseen: boolean; webPath: string }

const HIDDEN: SendMatchState = { kind: 'hidden' }
const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null)

function price(cents: number): string {
  return cents % 100 === 0 ? `$${cents / 100}` : `$${(cents / 100).toFixed(2)}`
}

function sendCoaches(v: unknown): SendCoach[] {
  return (Array.isArray(v) ? v : []).flatMap((raw): SendCoach[] => {
    const c = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const id = posInt(c.id)
    const cents = posInt(c.price_cents)
    if (!id || !cents || typeof c.display_name !== 'string' || !c.display_name) return []
    const hours = posInt(c.turnaround_hours) ?? 48
    return [{ id, name: c.display_name, price: price(cents), turnaround: hours <= 24 ? 'within a day' : `within ${Math.ceil(hours / 24)} days` }]
  })
}

/** The page where the player picks a coach and pays: the analysed match, else its stats report (Valorant only). */
function sendPage(game: string, matchId: string, analysisId: number | null): string | null {
  if (analysisId) return `/valorant/results/${analysisId}`
  return game === 'valorant' ? `/report/${encodeURIComponent(matchId)}` : null
}

export function sendMatchState(reply: unknown, match: { game: string; matchId: string; hasLocalVideo: boolean }): SendMatchState {
  if (!reply || typeof reply !== 'object') return HIDDEN
  const r = reply as Record<string, unknown>
  // A review already paid for always shows, even when sending is off now.
  const open = r.open_review as { id?: unknown; status?: unknown; coach?: { display_name?: unknown } | null } | null | undefined
  if (open && typeof open === 'object') {
    const name = typeof open.coach?.display_name === 'string' && open.coach.display_name ? open.coach.display_name : 'your coach'
    const done = open.status === 'completed'
    const id = posInt(open.id)
    return {
      kind: 'sent',
      coachName: name,
      line: done ? 'review ready' : open.status === 'in_progress' ? 'coach is reviewing' : 'waiting for the coach',
      readPath: done && id ? `/coach-feedback/${id}` : null,
    }
  }
  const webPath = sendPage(match.game, match.matchId, posInt(r.analysis_id))
  if (!webPath) return HIDDEN
  const offer = { kind: 'offer' as const, price: null, coaches: [], needsUpload: true, unseen: false, webPath }
  if (r.not_uploaded === true) return match.hasLocalVideo ? { ...offer, unseen: true } : HIDDEN
  const from = posInt(r.from_price_cents)
  if (r.enabled === true) {
    if (!Array.isArray(r.coaches) || !r.coaches.length) return HIDDEN
    return { ...offer, price: from ? price(from) : null, coaches: sendCoaches(r.coaches), needsUpload: r.has_video !== true && match.hasLocalVideo }
  }
  // Off only because the coach would have nothing to watch, and this PC has the video.
  if (r.reason !== 'no_video' || !match.hasLocalVideo) return HIDDEN
  const after = r.after_upload as { from_price_cents?: unknown; coaches?: unknown } | null | undefined
  // An older API does not say who takes it after the upload.
  if (!after || typeof after !== 'object' || !Array.isArray(after.coaches)) return { ...offer, price: from ? price(from) : null }
  // Nobody to send it to: never ask for an upload.
  if (!after.coaches.length) return HIDDEN
  const afterFrom = posInt(after.from_price_cents)
  return { ...offer, price: afterFrom ? price(afterFrom) : null, coaches: sendCoaches(after.coaches) }
}
