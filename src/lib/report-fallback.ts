/**
 * When a match can't become a report and the player can't fix it, offer the free starting report
 * instead (built from their recent matches by Riot ID / account, no recording needed), so a failed
 * match still ends with something to read. It opens in the app (`/starting-report/:game`, already
 * signed in); the web page is only a backup when the main window can't be reached.
 *
 * Server switch: `user.features.report_fallback` (absent = off).
 */
import { WEB_BASE } from './web-explore-links'

export interface ReportFallback {
  /** Button text. */
  label: string
  /** One plain line under the error. */
  line: string
  /** In-app screen to open (main window). */
  route: { path: string; query: Record<string, string> }
  /** Web page, only used when the in-app screen can't be opened. */
  url: string
}

/** Games with a starting report (/starting-report/{game} in the app and on the web). */
const STARTING_REPORT_GAMES = new Set(['valorant', 'lol', 'cs2', 'deadlock'])

/**
 * Video pipeline failures a retry or setting change won't fix for this match: the file is gone or
 * broken, or the analysis gave up. Retryable / resumable / quota / still-running codes are left out.
 */
export const UNFIXABLE_VIDEO_FAILURES: ReadonlySet<string> = new Set([
  'recording_file_missing',
  'recording_file_incomplete',
  'recording_file_too_large',
  'clip_extraction_failed',
  'insufficient_video_observations',
  'analysis_permanently_failed',
])

/**
 * Free match report sync reasons that won't clear by waiting: the Riot account in the game isn't the
 * linked one, or Riot's match data was rejected. Other reasons are retried by the app.
 */
export const UNFIXABLE_SYNC_REASONS: ReadonlySet<string> = new Set([
  'not_your_match', 'invalid_match', 'invalid_match_data', 'unsupported_mode', 'serialize_failed',
])

export function reportFallbackEnabled(
  user: { features?: { report_fallback?: unknown } | null } | null | undefined,
): boolean {
  return user?.features?.report_fallback === true
}

function sourceLine(game: string): string {
  if (game === 'valorant' || game === 'lol') return 'It reads your recent matches from your Riot ID, so no recording is needed.'
  return 'It reads your recent matches, so no recording is needed.'
}

export function startingReportUrl(game: string): string {
  return `${WEB_BASE}/starting-report/${game}?from=desktop_fallback`
}

/** In-app starting report for a game (main window router). */
export function startingReportRoute(game: string): ReportFallback['route'] {
  return { path: `/starting-report/${game}`, query: { from: 'desktop_fallback' } }
}

function build(game: string): ReportFallback | null {
  if (!STARTING_REPORT_GAMES.has(game)) return null
  return {
    label: 'Get your free starting report',
    line: `You can still get a free starting report. ${sourceLine(game)}`,
    route: startingReportRoute(game),
    url: startingReportUrl(game),
  }
}

/** Fallback for a failed video report, or null when the player can fix it or the switch is off. */
export function videoReportFallback(input: {
  enabled: boolean
  failureCode: string | null | undefined
  game: string | null | undefined
}): ReportFallback | null {
  if (!input.enabled || !input.failureCode || !UNFIXABLE_VIDEO_FAILURES.has(input.failureCode)) return null
  return build(input.game || 'valorant')
}

/**
 * Fallback after the app stopped trying to make the free match report for a finished match:
 * the last retry ended failed, or the reason will not clear by itself.
 */
export function matchSyncFallback(input: {
  enabled: boolean
  reason: string | null | undefined
  /** True when no more automatic retries are planned for this match. */
  finalAttempt: boolean
  uploaded: number
}): ReportFallback | null {
  if (!input.enabled || !input.reason || input.uploaded > 0) return null
  if (input.reason === 'sync_in_progress' || input.reason === 'sign_in_required') return null
  if (!input.finalAttempt && !UNFIXABLE_SYNC_REASONS.has(input.reason)) return null
  return build('valorant')
}

/** Plain "what happened" line for a free match report sync that gave up. */
export function matchSyncFailureLine(reason: string | null | undefined): string {
  if (reason === 'not_your_match') return 'The Riot account playing Valorant is not the one linked to UpForge, so we could not make a report for that match.'
  if (reason === 'invalid_match' || reason === 'invalid_match_data' || reason === 'serialize_failed') {
    return 'Riot sent incomplete data for that match, so we could not make a report for it.'
  }
  if (reason === 'unsupported_mode') return 'Match reports are not available for that game mode yet.'
  if (reason === 'riot_client_unavailable' || reason === 'fetch_failed') return 'We could not read that match from the Riot Client, so there is no report for it yet.'
  if (reason === 'match_history_unavailable' || reason === 'some_matches_failed' || reason === 'no_recent_matches') {
    return 'Riot has not released that match yet, so there is no report for it yet.'
  }
  return 'We could not make a report for that match.'
}
