/**
 * "Your match report is ready": the notice shown after a match once its free report has synced.
 * Without it, a match that was not recorded ended in silence: the report was made a couple of
 * minutes later and only showed up on Home. Pure rules; the caller shows the notification.
 */
import type { FocusUpdate } from '../../src/lib/focus'

export interface ReportReadyInput {
  /** Why the sync ran (runFocusSync): only syncs that follow a match announce a report. */
  reason: string
  /** The newest report this sync created, if any. */
  latest: FocusUpdate | null
  /** The after-match window is on screen: it already links this report. */
  postGameShowing: boolean
  /** Match ids already announced in this app session. */
  announced: ReadonlySet<string>
  /** This sync made the player's first report ever (no earlier sync for this account on this PC). */
  firstReport?: boolean
  /** The main window is visible and focused: the player is already looking at the app. */
  appInFront?: boolean
}

export interface ReportReadyNotice {
  matchId: string
  title: string
  body: string
  /** Route the main window opens when the notice is clicked. */
  path: string
}

const AFTER_MATCH = new Set(['match_end', 'match_end_retry'])
const FIRST_SYNC = new Set(['startup', 'client_open'])
const MATCH_ID = /^[A-Za-z0-9_-]{1,64}$/
const MAX_BODY = 140

function clip(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > MAX_BODY ? `${clean.slice(0, MAX_BODY - 1).trimEnd()}…` : clean
}

/** A headline that says the focus was hit / met / achieved. */
const FOCUS_HIT_CLAIM = /\b(hit|met|achieved|reached|smashed|nailed)\b[^.]{0,24}\bfocus\b|\bfocus\b[^.]{0,12}\b(hit|met|achieved|reached|done|complete)\b/i

/**
 * True when this match's focus check says the target was NOT met (or the focus was missed). A "hit"
 * is only ever the API's check against the target, never a drop from the starting point.
 */
export function focusNotMet(latest: FocusUpdate | null | undefined): boolean {
  if (!latest?.focus) return false
  if (latest.focus_event === 'missed') return true
  const check = latest.focus.checks.find(c => c.match_id === latest.match_id)
  return !!check && check.hit !== true
}

/** The headline to announce, unless it claims a focus hit the check doesn't back up. */
export function safeHeadline(text: unknown, latest: FocusUpdate | null | undefined): string | null {
  if (typeof text !== 'string' || !text.trim()) return null
  if (FOCUS_HIT_CLAIM.test(text) && focusNotMet(latest)) return null
  return text
}

/** The notice to show, or null when this sync should stay quiet. */
export function reportReadyNotice(input: ReportReadyInput): ReportReadyNotice | null {
  // The first report usually comes from the startup sync, often while the app sits in the tray
  // behind the game: announce that one too, unless the player is already looking at the app.
  // Valorant opening after the app counts as startup: that sync usually makes the first report.
  const firstOnStartup = FIRST_SYNC.has(input.reason) && input.firstReport === true && input.appInFront === false
  if ((!AFTER_MATCH.has(input.reason) && !firstOnStartup) || input.postGameShowing) return null
  const matchId = input.latest?.match_id
  if (typeof matchId !== 'string' || !MATCH_ID.test(matchId) || input.announced.has(matchId)) return null
  // Lead with what the coach found when there is a note; otherwise just say the report is there.
  // A headline that claims the focus was hit when this match's check missed the target is dropped.
  const headline = safeHeadline(input.latest?.report?.notes?.headline?.text, input.latest)
  return {
    matchId,
    title: firstOnStartup ? 'Your first match report is ready' : 'Your match report is ready',
    body: headline ? clip(headline) : 'See what decided your last match.',
    path: `/report/${matchId}`,
  }
}
