/**
 * Product funnel event tracking — POST milestones to /api/funnel-events for admin analytics.
 */

import log from 'electron-log'
import type { AuthManager } from './auth-manager'
import { classifyActivationError, isQuotaErrorCode } from './activation-error-codes'
import type { RecordingPreparationDiagnostics } from './vod-compressor'

const SESSION_ID = `desktop-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`

let authRef: AuthManager | null = null
let appVersion = 'unknown'

export function initFunnelEvents(auth: AuthManager, version: string): void {
  authRef = auth
  appVersion = version
}

export type FunnelEventName =
  | 'first_result_viewed'
  | 'match_recorded'
  | 'drill_started'
  | 'desktop_app_opened'
  | 'desktop_login'
  | 'desktop_onboarding_complete'
  | 'desktop_obs_connected'
  | 'desktop_first_recording'
  | 'desktop_first_analysis'
  | 'desktop_second_analysis'
  | 'upgrade_clicked'
  | 'account_linked'
  | 'match_detected'
  | 'recording_started'
  | 'recording_failed'
  | 'recording_setup_started'
  | 'recording_setup_passed'
  | 'recording_setup_failed'
  | 'recording_test_started'
  | 'recording_test_passed'
  | 'preparation_started'
  | 'preparation_completed'
  | 'preparation_failed'
  | 'upload_started'
  | 'upload_failed'
  | 'upload_resumed'
  | 'quota_reached'
  | 'upgrade_prompt_shown'
  | 'pay_per_analysis_prompt_shown'
  | 'report_opened'
  | 'analysis_degraded'
  | 'ops_recording_lap'
  // Board 11b (round 7)
  | 'postgame_opened'
  | 'first_match_synced'
  // A free match report sync that did not finish (known reason codes only; once per reason per session)
  | 'match_sync_failed'
  // An unfixable failure offered the starting report instead (see report-fallback.ts)
  | 'report_fallback_shown'
  | 'recording_enabled'
  // Free match report → video (kept apart from `report_opened`, which means the video coaching report)
  | 'match_report_opened'
  | 'match_report_video_clicked'
  // Warm-up offer when a game opens (warmup-prompt.ts): how often it is shown, started and declined
  | 'warmup_prompt_shown'
  | 'warmup_prompt_started'
  | 'warmup_prompt_declined'
  // CS2 first run: recent Steam matches read without recording (cs2-recent-demo-import.ts)
  | 'cs2_demo_import'
  // Y27 #1548: rank-up review ask (same once-per-player event as the website's prompt)
  | 'review_rankup_prompt_shown'
  // In-app upgrade sheet (API switch): shown, and a plan button pressed (properties source, tier)
  | 'upgrade_sheet_viewed'
  | 'upgrade_plan_selected'

export async function trackFunnelEvent(
  event: FunnelEventName,
  properties?: Record<string, unknown>,
): Promise<void> {
  const auth = authRef
  if (!auth?.getToken()) return

  try {
    await auth.getApi().post('/api/funnel-events', {
      event,
      channel: 'desktop',
      properties,
      session_id: SESSION_ID,
      app_version: appVersion,
    })
  } catch (err) {
    log.debug('[FunnelEvents] track failed (non-fatal):', event, err)
  }
}

/** `launch_on_startup`: lets admin see the share of installs that start with Windows. */
export function trackAppOpened(launchOnStartup?: boolean): void {
  void trackFunnelEvent('desktop_app_opened', typeof launchOnStartup === 'boolean' ? { launch_on_startup: launchOnStartup } : undefined)
}

export function trackLogin(): void {
  void trackFunnelEvent('desktop_login')
}

export function trackOnboardingComplete(recordingVerified?: boolean, launchOnStartup?: boolean): void {
  void trackFunnelEvent('desktop_onboarding_complete', {
    recording_setup_status: recordingVerified === undefined
      ? 'unknown'
      : recordingVerified ? 'test_passed' : 'not_verified',
    ...(typeof launchOnStartup === 'boolean' ? { launch_on_startup: launchOnStartup } : {}),
  })
}

export function trackObsConnected(): void {
  void trackFunnelEvent('desktop_obs_connected')
}

export function trackFirstRecording(game?: string): void {
  void trackFunnelEvent('desktop_first_recording', game ? { game } : undefined)
}

export function trackFirstAnalysis(props?: Record<string, unknown>): void {
  void trackFunnelEvent('desktop_first_analysis', props)
}

export function trackSecondAnalysis(): void {
  void trackFunnelEvent('desktop_second_analysis')
}

// Note: `quota_limit_reached` is recorded server-side (DesktopSubmissionController)
// so it's captured for every client version, not just up-to-date desktop apps.

export function trackUpgradeClicked(source: string): void {
  void trackFunnelEvent('upgrade_clicked', { source })
}

export function trackMatchDetected(game = 'valorant'): void {
  void trackFunnelEvent('match_detected', { game })
}

export function trackRecordingStarted(game = 'valorant'): void {
  void trackFunnelEvent('recording_started', { game })
  // Keep legacy once-event for older admin queries during transition
  void trackFunnelEvent('desktop_first_recording', { game })
}

export function trackRecordingFailed(
  reason: string,
  phase: 'obs' | 'capture' | 'record',
  game = 'valorant',
): void {
  const classified = classifyActivationError(reason)
  void trackFunnelEvent('recording_failed', {
    game,
    reason: reason.slice(0, 120),
    failure_code: classified.code,
    phase,
  })
}

export function trackUploadStarted(game = 'valorant'): void {
  void trackFunnelEvent('upload_started', { game })
}

/**
 * A name for upload failures the shared classifier does not know, so they are not all counted as
 * "unknown". Codes only: the text itself (which may hold a path or a name) is never used as one.
 */
export function uploadFailureCode(reason: string): string {
  const code = classifyActivationError(reason).code
  if (code !== 'unknown') return code
  const text = reason.trim()
  if (!text) return 'upload_no_message'
  const s3 = /^S3 (?:part )?upload failed \(HTTP (\d{3})\)/i.exec(text)
  if (s3) return `upload_s3_http_${s3[1]}`
  if (/^S3 upload timed out/i.test(text)) return 'upload_s3_timeout'
  const http = /(?:Request failed|Unexpected server response) \((?:HTTP )?(\d{3})\)/i.exec(text)
  if (http) return `upload_http_${http[1]}`
  if (/^Too many requests/i.test(text)) return 'upload_rate_limited'
  if (/presign response missing/i.test(text)) return 'upload_bad_presign_response'
  const system = /\b(EBUSY|EACCES|EPERM|ENOENT|ENOSPC|EMFILE|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|CERT_[A-Z_]+)\b/.exec(text)
  if (system) return `upload_${system[1].toLowerCase()}`
  // The API's own machine code, e.g. "remake" or "upload_in_progress".
  if (/^[a-z][a-z0-9_]{2,38}$/.test(text)) return `api_${text}`
  if (/^The [\w.*\s]+ (?:field|must|is|has|may|format)\b/.test(text)) return 'api_validation_rejected'
  return 'unknown'
}

/** Which step and encoder failed when a recording could not be prepared. Codes only, never FFmpeg's text. */
export function preparationFailureExtras(
  diagnostics: Pick<RecordingPreparationDiagnostics, 'reason' | 'prepare_stage' | 'ffmpeg' | 'attempts'> | null | undefined,
): Record<string, unknown> | undefined {
  if (!diagnostics) return undefined
  return {
    prepare_reason: diagnostics.reason,
    prepare_stage: diagnostics.prepare_stage,
    encoder: diagnostics.ffmpeg?.encoder ?? null,
    exit_code: diagnostics.ffmpeg?.exit_code ?? null,
    encoders_tried: diagnostics.attempts.map(a => a.encoder).filter(Boolean).join(',') || null,
  }
}

/**
 * Technical upload/prep failures only. Quota walls use trackQuotaReached.
 */
export function trackUploadFailed(
  reason: string,
  game = 'valorant',
  extras?: Record<string, unknown>,
): void {
  const classified = classifyActivationError(reason)
  if (isQuotaErrorCode(classified.code)) {
    trackQuotaReached(game, { reason: reason.slice(0, 120), ...extras })
    return
  }
  const event =
    classified.definition.category === 'preparation' ? 'preparation_failed' : 'upload_failed'
  void trackFunnelEvent(event, {
    game,
    reason: reason.slice(0, 120),
    failure_code: uploadFailureCode(reason),
    recovery_action: classified.definition.recoveryAction,
    ...extras,
    app_version: appVersion,
  })
}

export function trackQuotaReached(game = 'valorant', extras?: Record<string, unknown>): void {
  void trackFunnelEvent('quota_reached', {
    game,
    failure_code: 'quota_required',
    ...extras,
  })
}

export function trackPreparationStarted(game = 'valorant'): void {
  void trackFunnelEvent('preparation_started', { game })
}

export function trackPreparationCompleted(game = 'valorant'): void {
  void trackFunnelEvent('preparation_completed', { game })
}

export function trackUpgradePromptShown(source: string, game = 'valorant'): void {
  void trackFunnelEvent('upgrade_prompt_shown', { source, game })
}

export function trackPayPerAnalysisPromptShown(source: string, game = 'valorant'): void {
  void trackFunnelEvent('pay_per_analysis_prompt_shown', { source, game })
}

export function trackReportOpened(props?: Record<string, unknown>): void {
  void trackFunnelEvent('report_opened', props)
}

export function trackRecordingSetupStarted(game = 'valorant'): void {
  void trackFunnelEvent('recording_setup_started', { game })
}

export function trackRecordingSetupPassed(game = 'valorant'): void {
  void trackFunnelEvent('recording_setup_passed', { game })
  // Board 11b "Recording on": the first time capture is verified (server keeps it once per user).
  void trackFunnelEvent('recording_enabled', { game })
}

export function trackRecordingSetupFailed(reason: string, game = 'valorant'): void {
  const classified = classifyActivationError(reason)
  void trackFunnelEvent('recording_setup_failed', {
    game,
    reason: reason.slice(0, 120),
    failure_code: classified.code,
  })
}

export function trackRecordingTestStarted(game = 'valorant'): void {
  void trackFunnelEvent('recording_test_started', { game })
}

export function trackRecordingTestPassed(game = 'valorant'): void {
  void trackFunnelEvent('recording_test_passed', { game })
}

export function trackAnalysisDegraded(props?: Record<string, unknown>): void {
  void trackFunnelEvent('analysis_degraded', props)
}

const ABS_PATH_RE = /(?:\/Users\/|[A-Za-z]:\\|\\\\)/

/** Drop path-like keys/values before cloud ops events. */
export function sanitizeOpsProperties(props: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(props)) {
    if (/path|dir|filepath|file_path/i.test(key) && key !== 'path_fallback') continue
    if (typeof value === 'string' && ABS_PATH_RE.test(value)) continue
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = sanitizeOpsProperties(value as Record<string, unknown>)
      continue
    }
    out[key] = value
  }
  return out
}

export function trackOpsRecordingLap(lap: Record<string, unknown>): void {
  const { event: _event, ...rest } = lap
  void trackFunnelEvent('ops_recording_lap', sanitizeOpsProperties(rest))
}

/** Board 11b: the post-game window showed a match (repeatable, one per match). */
export function trackPostgameOpened(game: string): void {
  void trackFunnelEvent('postgame_opened', { game })
}

/** Board 11b: the first free match note synced (server keeps it once per user). */
export function trackFirstMatchSynced(uploaded: number, game?: string): void {
  if (uploaded > 0) void trackFunnelEvent('first_match_synced', game ? { uploaded, game } : { uploaded })
}

/** Reason codes a free match report sync can end with (match-report-sync.ts); anything else is `other`. */
const MATCH_SYNC_REASONS = new Set([
  'riot_client_unavailable', 'fetch_failed', 'match_history_unavailable', 'some_matches_failed',
  'no_recent_matches', 'not_your_match', 'invalid_match', 'network_error', 'sign_in_required', 'sync_failed',
  // 422 codes from POST /api/match-report, and a match the app could not serialize locally
  'invalid_match_data', 'unsupported_mode', 'serialize_failed',
])
/**
 * Triggers that run before the Riot Client may be up: the sync is retried on client open and after
 * each match, so "Riot Client not running yet" there is expected, not a failure.
 */
const EARLY_SYNC_TRIGGERS = new Set(['startup', 'client_open'])
const MATCH_SYNC_TRIGGERS = new Set(['startup', 'client_open', 'match_end', 'match_end_retry', 'manual'])
/** Ends a sync without anything being broken: marked so reports can tell them from bugs. */
const EXPECTED_SYNC_REASONS = new Set(['riot_client_unavailable', 'no_recent_matches', 'not_your_match', 'sign_in_required'])
const reportedSyncFailures = new Set<string>()

/** Known code for a sync failure reason: http_NNN keeps its status, unknown text never leaves the app. */
export function matchSyncReasonCode(reason: string | undefined | null): string {
  const r = reason ?? ''
  if (MATCH_SYNC_REASONS.has(r)) return r
  if (/^http_\d{3}$/.test(r)) return r
  return 'other'
}

/**
 * A free match report sync ended without a clean result. Sent once per reason per app session
 * (startup and retries would otherwise repeat it); `sync_in_progress` is not a failure.
 */
export function trackMatchSyncFailed(reason: string | undefined | null, trigger: string, uploaded = 0, detail?: string): boolean {
  if (reason === 'sync_in_progress') return false
  const code = matchSyncReasonCode(reason)
  // Not remembered as sent: the same reason on a manual or after-match sync is still reported.
  if (code === 'riot_client_unavailable' && EARLY_SYNC_TRIGGERS.has(trigger)) return false
  if (reportedSyncFailures.has(code)) return false
  reportedSyncFailures.add(code)
  void trackFunnelEvent('match_sync_failed', {
    game: 'valorant',
    reason: code,
    trigger: MATCH_SYNC_TRIGGERS.has(trigger) ? trigger : 'other',
    uploaded,
    ...(detail ? { detail } : {}),
    ...(EXPECTED_SYNC_REASONS.has(code) ? { expected: true } : {}),
    app_version: appVersion,
  })
  return true
}

/** Test hook: forget which sync failures were already sent this session. */
export function resetMatchSyncFailuresForTest(): void {
  reportedSyncFailures.clear()
}

/** The web starting report was offered after a failure the player can't fix (no URLs or text sent). */
export function trackReportFallbackShown(game: string, source: 'video' | 'match_sync', failureCode: string): void {
  void trackFunnelEvent('report_fallback_shown', { game, source, failure_code: failureCode.slice(0, 64), app_version: appVersion })
}

/** CS2 first run: one import run from Steam's recent matches (counts and a known code only). */
export function trackCs2DemoImport(props: Record<string, string | number>): void {
  void trackFunnelEvent('cs2_demo_import', props)
}

const MATCH_REPORT_GAMES = new Set(['valorant', 'lol', 'cs2', 'deadlock'])
/** What the report offered for the match's recording (see src/lib/report-video.ts). */
const MATCH_REPORT_VIDEO_STATES = new Set(['none', 'open', 'working', 'waiting', 'upgrade', 'start'])

/** Only known values leave the app: the renderer can send anything over IPC. */
function matchReportProps(props: Record<string, unknown> | undefined): { game: string; video: string } | null {
  const game = typeof props?.game === 'string' ? props.game : ''
  const video = typeof props?.video === 'string' ? props.video : ''
  if (!MATCH_REPORT_GAMES.has(game) || !MATCH_REPORT_VIDEO_STATES.has(video)) return null
  return { game, video }
}

/** The free match report was shown (repeatable, one per view). `video` = what it offered for the recording. */
export function trackMatchReportOpened(props?: Record<string, unknown>): void {
  const clean = matchReportProps(props)
  if (clean) void trackFunnelEvent('match_report_opened', clean)
  // CS2 facts are built locally; the server never receives a report GET for this view.
  const resultId = props?.result_id
  if (clean?.game === 'cs2' && typeof resultId === 'string' && resultId.length > 0 && resultId.length <= 80) {
    void trackFunnelEvent('first_result_viewed', { game: 'cs2', result: 'local_match_report', result_id: resultId })
  }
}

/** A video action was pressed inside the free match report (start, retry, open or plans). */
export function trackMatchReportVideoClicked(props?: Record<string, unknown>): void {
  const clean = matchReportProps(props)
  if (clean) void trackFunnelEvent('match_report_video_clicked', clean)
}

/** A completed local milestone belongs to the capture/launch account, never a later login. */
export async function trackOwnedMilestone(
  event: 'match_recorded' | 'drill_started', properties: Record<string, unknown>, ownerId: number | null,
): Promise<void> {
  const auth = authRef
  const token = auth?.getToken()
  if (ownerId === null || !auth || !token || auth.getUser()?.id !== ownerId) return
  try {
    await auth.getApi().post('/api/funnel-events', {
      event, channel: 'desktop', properties, session_id: SESSION_ID, app_version: appVersion,
    }, { headers: { Authorization: `Bearer ${token}` } })
  } catch { log.debug('[FunnelEvents] Milestone delivery incomplete:', event) }
}

export function trackMatchRecorded(game: string, recordingId: string, ownerId: number | null): void {
  if (!MATCH_REPORT_GAMES.has(game) || !recordingId || recordingId.length > 80) return
  void trackOwnedMilestone('match_recorded', { game, recording_id: recordingId }, ownerId)
}

export function trackDrillStarted(game: string | undefined, scenario: string, launchId: string, ownerId: number | null): void {
  if (!game || !MATCH_REPORT_GAMES.has(game) || !/^[a-z0-9_]{1,80}$/.test(scenario)) return
  void trackOwnedMilestone('drill_started', { game, scenario, launch_id: launchId }, ownerId)
}
