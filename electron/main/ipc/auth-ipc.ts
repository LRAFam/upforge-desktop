/**
 * auth-ipc.ts
 * IPC handlers for authentication, profile, stats, analyses, and squad presence.
 */

import { IpcMain, BrowserWindow, shell } from 'electron'
import { openExternalSafe } from '../shell-open'
import { armBillingTripRefresh } from '../checkout-focus-refresh'
import log from 'electron-log'
import { enrichAnalysisDetail } from '../../../src/lib/analysis-enrichment'
import { AuthManager, type RecurringStatus } from '../auth-manager'
import type { MatchRecorder } from '../match-recorder'
import { GameDetector } from '../game-detector'
import { UploadManager } from '../upload-manager'
import { cancelAllPollingTimers } from './api-helpers'
import { normalizeToAcs } from '../combat-score'
import {
  fetchRecordingPlaybackUrl,
  resolveCloudFirstPlaybackUrl,
  resolveLocalRecordingFile,
} from '../recording-playback'
import {
  effectiveVideoSyncOffsetMs,
  recomputeTimelineVideoOffsets,
} from '../riot-local-api'
import { timelineDeathsForVod, timelineKillsForVod } from '../recording-sync'
import type { MatchData } from '../riot-types'
import { applyLayoutForRoute } from '../window-layouts'
import { parseDesktopOnboardingCampaignState } from '../../../src/lib/desktop-onboarding-campaign'
import { analysisMatchMs } from '../../../src/lib/analysis-match-date'
import { getLatestNotifications, markNotificationReadById, markAllNotificationsRead } from '../coach-notification-poller'
import { parseKeepPlan, parsePlanStatus } from '../plan-ending'

export function setupAuthHandlers(
  ipcMain: IpcMain,
  auth: AuthManager,
  getActiveRecorder: () => MatchRecorder,
  gameDetector: GameDetector,
  uploadManager?: UploadManager,
  endActiveMatch?: (game: string) => Promise<{ ok: boolean; reason?: string }>,
  onLoginSuccess?: () => void,
  onLogout?: () => void,
  getLocalRecordingPathByJobId?: (jobId: string) => string | null,
): void {
  // ── Auth ──────────────────────────────────────────────────────────────────

  ipcMain.handle('auth:login', async (_e, { email, password }) => {
    log.info('[IPC] auth:login invoked')
    try {
      const result = await auth.login(email, password)
      log.info('[IPC] auth:login result:', result.ok, result.error)
      if (result.ok) {
        onLoginSuccess?.()
        const win = BrowserWindow.fromWebContents(_e.sender)
        if (win) {
          applyLayoutForRoute(win, '/dashboard', { maximize: true })
        }
      }
      return result
    } catch (err) {
      log.error('[IPC] auth:login handler threw:', err)
      throw err
    }
  })

  // "Sign in with your browser": start opens the approval page; wait resolves once the web approves.
  // { signUp: true } ("Create account") opens web sign-up first; approval follows after verification.
  ipcMain.handle('auth:browser-login-start', async (_e, opts?: unknown) => {
    const signUp = typeof opts === 'object' && opts !== null && (opts as { signUp?: unknown }).signUp === true
    return auth.startBrowserLogin({ signUp })
  })

  ipcMain.handle('auth:browser-login-wait', async (_e) => {
    const result = await auth.waitBrowserLogin()
    if (result.ok) {
      onLoginSuccess?.()
      const win = BrowserWindow.fromWebContents(_e.sender)
      if (win && !win.isDestroyed()) {
        applyLayoutForRoute(win, '/dashboard', { maximize: true })
        // The player approved in the browser: bring the app back in front of it.
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
    }
    return result
  })

  ipcMain.handle('auth:browser-login-cancel', async () => {
    auth.cancelBrowserLogin()
    return { ok: true }
  })

  ipcMain.handle('auth:resend-verification-email', async (_e, email: unknown) => {
    return auth.resendVerificationEmail(typeof email === 'string' ? email : '')
  })

  ipcMain.handle('auth:logout', async () => {
    // Capture continues locally. Its owner is pinned independently of login state.
    uploadManager?.abort()
    cancelAllPollingTimers()
    onLogout?.()
    return auth.logout()
  })

  ipcMain.handle('auth:get-user', async () => {
    return auth.getUser()
  })

  ipcMain.handle('auth:refresh-user', async () => {
    // Profile refresh only — do not run login hooks (they overwrite local primaryGame from API).
    return auth.fetchUser()
  })

  const requestDesktopCampaign = async (method: 'get' | 'post', path: string) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    try {
      const response = method === 'get'
        ? await auth.getApi().get(path)
        : await auth.getApi().post(path)
      const state = parseDesktopOnboardingCampaignState(response.data)
      if (!state) return { ok: false, error: 'Invalid onboarding campaign response' }
      return { ok: true, ...state }
    } catch {
      return { ok: false, error: 'Could not load onboarding campaign' }
    }
  }

  ipcMain.handle('auth:get-onboarding-campaign', () =>
    requestDesktopCampaign('get', '/api/onboarding/desktop-campaign'))

  ipcMain.handle('auth:start-onboarding-campaign', () =>
    requestDesktopCampaign('post', '/api/onboarding/desktop-campaign/start'))

  ipcMain.handle('auth:complete-onboarding-campaign', () =>
    requestDesktopCampaign('post', '/api/onboarding/desktop-campaign/complete'))

  ipcMain.handle('auth:get-onboarding-bonus', async () => {
    if (!auth.getToken()) return { eligible: false, claimed: false, job_id: null, error: 'Not logged in' }
    try {
      const response = await auth.getApi().get('/api/onboarding/desktop-bonus')
      return response.data
    } catch {
      return { eligible: false, claimed: false, job_id: null, error: 'Could not confirm bonus eligibility' }
    }
  })

  ipcMain.handle('auth:reset-onboarding-bonus-test', async () => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    try {
      const response = await auth.getApi().post('/api/onboarding/desktop-bonus/admin-reset')
      return { ok: response.data?.success === true }
    } catch {
      return { ok: false, error: 'Could not reset the admin onboarding test' }
    }
  })

  ipcMain.handle('auth:update-riot-account', async (_e, payload: {
    riot_name: string
    riot_tag: string
    riot_region?: string
  }) => {
    return auth.updateRiotAccount(payload)
  })

  ipcMain.handle('auth:list-riot-accounts', async () => {
    if (!auth.getToken()) {
      return { accounts: [], max: 1, active_id: null }
    }
    return auth.listRiotAccounts()
  })

  ipcMain.handle('auth:activate-riot-account', async (_e, id: number) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.activateRiotAccount(id)
  })

  ipcMain.handle('auth:link-riot-account', async (_e, payload: {
    riot_name: string
    riot_tag: string
    riot_region?: string
  }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.linkRiotAccount(payload)
  })

  ipcMain.handle('auth:remove-riot-account', async (_e, id: number) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.removeRiotAccount(id)
  })

  ipcMain.handle('auth:rename-riot-account', async (_e, id: number, payload: {
    riot_name: string
    riot_tag: string
    riot_region?: string
  }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.renameRiotAccount(id, payload)
  })

  ipcMain.handle('auth:link-lol-account', async (_e, payload: {
    riot_name: string
    riot_tag: string
    lol_platform: string
  }) => {
    return auth.linkLolAccount(payload)
  })

  ipcMain.handle('auth:unlink-lol-account', async () => {
    return auth.unlinkLolAccount()
  })

  ipcMain.handle('auth:load-stored', async () => {
    return auth.loadStoredToken()
  })

  // ── Profile & stats ───────────────────────────────────────────────────────

  ipcMain.handle('profile:get', async () => {
    return auth.fetchProfile()
  })

  // Settings › Account › Discord: open Discord's authorise page (state from the API) in the browser.
  ipcMain.handle('profile:link-discord', async () => {
    return auth.discordLink.start(url => shell.openExternal(url))
  })

  // Title-bar inbox: the coach poller's last /api/notifications answer (no extra API calls).
  ipcMain.handle('notifications:inbox', () => (auth.isAuthenticated() ? getLatestNotifications() : null))
  ipcMain.handle('notifications:mark-read', async (_e, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return { ok: false }
    return markNotificationReadById(auth, id)
  })
  ipcMain.handle('notifications:mark-all-read', async () => (auth.isAuthenticated() ? markAllNotificationsRead(auth) : { ok: false }))

  // Scheduled cancel (UXQ1225-D08): is the player's own plan set to end, and undo it in the app.
  ipcMain.handle('billing:plan-status', async () => {
    if (!auth.isAuthenticated()) return { ok: false }
    const res = await auth.getApi().get('/api/payment/subscription', { validateStatus: () => true }).catch(() => null)
    return parsePlanStatus(res ? { status: res.status, data: res.data } : null)
  })
  ipcMain.handle('billing:keep-plan', async () => {
    if (!auth.isAuthenticated()) return { ok: false, fallback: true }
    const res = await auth.getApi().post('/api/subscription/keep', {}, { validateStatus: () => true }).catch(() => null)
    const reply = parseKeepPlan(res ? { status: res.status, data: res.data } : null)
    if (reply.ok) {
      const user = await auth.fetchUser().catch(() => null)
      BrowserWindow.getAllWindows().forEach(w => {
        if (!w.isDestroyed()) w.webContents.send('account:billing-refreshed', user ?? auth.getUser())
      })
    }
    return reply
  })

  ipcMain.handle('billing:open-portal', async () => {
    const result = await auth.createBillingPortalSession()
    if (!result.ok) return result
    const opened = await openExternalSafe(result.url)
    if (opened.ok) armBillingTripRefresh() // back from Stripe: past-due banner and plan update on focus
    return opened.ok ? { ok: true as const } : { ok: false as const, error: opened.error ?? 'Could not open your browser.' }
  })

  ipcMain.handle('stats:rr-history', async (_e, range?: unknown) => {
    return auth.fetchRRHistory(range === '7d' || range === 'all' ? range : '30d')
  })

  ipcMain.handle('progress:playstyle-profile', async () => {
    return auth.fetchPlaystyleProfile()
  })

  // Recurring mistakes (read-only)
  ipcMain.handle('progress:recurring', async (_e, limit?: unknown) => {
    return auth.fetchRecurringInsights(typeof limit === 'number' ? limit : 6)
  })
  ipcMain.handle('progress:set-habit-status', async (_e, id: unknown, status: unknown) => {
    if (typeof id !== 'number' || typeof status !== 'string') return { ok: false, error: 'Invalid request' }
    return auth.setRecurringInsightStatus(id, status as RecurringStatus)
  })

  // ── Analyses ──────────────────────────────────────────────────────────────

  ipcMain.handle('analyses:get', async (_e, { limit, game } = {}) => {
    return auth.fetchAnalyses(limit ?? 10, game === 'lol' ? 'lol' : 'valorant')
  })

  ipcMain.handle('analyses:submit-feedback', async (_e, {
    analysisId,
    rating,
    feedbackText,
    momentFeedback,
  }: {
    analysisId: number
    rating?: 'thumbs_up' | 'thumbs_down'
    feedbackText?: string
    momentFeedback?: {
      round: number
      timestampSeconds: number
      reason: 'wrong_action' | 'wrong_player' | 'not_visible' | 'other'
      evidenceText: string
    }
  }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.submitAnalysisFeedback(analysisId, {
      rating,
      feedback_text: feedbackText?.trim() || undefined,
      moment_feedback: momentFeedback ? {
        round: momentFeedback.round,
        timestamp_seconds: momentFeedback.timestampSeconds,
        reason: momentFeedback.reason,
        evidence_text: momentFeedback.evidenceText,
      } : undefined,
    })
  })

  ipcMain.handle('analyses:get-percentiles', async (_e, { id }: { id: number }) => {
    if (!auth.getToken()) {
      return { success: false, percentiles: {}, note: 'Not logged in' }
    }
    try {
      const res = await auth.getApi().get(`/api/analysis/${id}/percentiles`)
      return {
        success: res.data?.success ?? true,
        percentiles: res.data?.percentiles ?? {},
        note: res.data?.note ?? null,
        tier: res.data?.tier ?? null,
      }
    } catch {
      return { success: false, percentiles: {}, note: null, tier: null }
    }
  })

  ipcMain.handle('analyses:get-detail', async (_e, { id }: { id: number }) => {
    try {
      const res = await auth.getApi().get(`/api/analysis/${id}`)
      const a = res.data?.analysis
      if (!a) return null
      return enrichAnalysisDetail(a as Record<string, unknown>)
    } catch {
      return null
    }
  })

  ipcMain.handle('analyses:get-timeline', async (_e, { id }: { id: number }) => {
    const token = auth.getToken()
    if (!token) return null
    try {
      const res = await auth.getApi().get(`/api/analysis/${id}`)
      const analysis = res.data?.analysis
      if (!analysis?.match_data) return null
      const md = analysis.match_data
      const summaryRounds = (md.roundSummaries as unknown[] | undefined)?.length ?? 0
      const scoreRounds = (md.finalScore?.allyScore ?? 0) + (md.finalScore?.enemyScore ?? 0)
      const rounds = summaryRounds > 0 ? summaryRounds : (scoreRounds > 0 ? scoreRounds : null)
      const finalStats = md.finalStats
        ? {
            ...md.finalStats,
            score: normalizeToAcs(md.finalStats.score, rounds),
          }
        : null
      const teamSnapshot = (md.teamSnapshot as Array<{ score?: number }> | undefined)?.map((p) => ({
        ...p,
        score: normalizeToAcs(p.score, rounds) ?? 0,
      })) ?? []
      const jobArchiveId = typeof analysis.archive_id === 'string' ? analysis.archive_id : null
      const localFallback = analysis.job_id && getLocalRecordingPathByJobId
        ? resolveLocalRecordingFile(getLocalRecordingPathByJobId(analysis.job_id))
        : null
      const playback = await resolveCloudFirstPlaybackUrl({
        auth,
        jobId: typeof analysis.job_id === 'string' ? analysis.job_id : null,
        analysisId: id,
        archiveId: jobArchiveId,
        inlineRecordingUrl: analysis.recording_url,
        localPath: localFallback,
      })
      const videoPath = playback.url

      const game = (analysis.game as string) ?? (md.game as string) ?? 'valorant'
      const timelineForSync = {
        ...md,
        game,
        recordingStartTime: md.recordingStartTime as number,
        killEvents: md.killEvents ?? [],
        playerKills: md.playerKills ?? [],
        playerDeaths: md.playerDeaths ?? [],
        spikePlants: md.spikePlants ?? [],
        spikeDefuses: md.spikeDefuses ?? [],
        spikeDetonations: md.spikeDetonations ?? [],
        firstBloods: md.firstBloods ?? [],
        roundSummaries: md.roundSummaries ?? [],
        events: md.events ?? [],
        roundScores: md.roundScores ?? [],
        teamSnapshot: md.teamSnapshot ?? [],
        finalStats: md.finalStats ?? null,
        matchDetails: null,
        startTime: (md.startTime as number) ?? Date.now(),
        endTime: (md.endTime as number) ?? null,
      } as MatchData
      // Without the recording's start time a recompute would anchor events to "now" and scatter
      // them; keep the uploaded offsets instead.
      if (Number.isFinite(md.recordingStartTime)) recomputeTimelineVideoOffsets(timelineForSync)

      return {
        id: String(analysis.id),
        analysisId: analysis.id as number,
        archiveId: playback.archiveId,
        videoPath,
        map: analysis.map ?? md.map ?? null,
        agent: analysis.agent ?? md.agent ?? null,
        game,
        gameMode: md.gameMode ?? md.game_mode ?? null,
        // The match date, not when the analysis was created (a late match was dated the next day).
        recordedAt: analysisMatchMs(analysis.played_at, md.startTime, analysis.created_at),
        kills: timelineKillsForVod(timelineForSync),
        deaths: timelineDeathsForVod(timelineForSync),
        roundSummaries: timelineForSync.roundSummaries ?? [],
        finalStats,
        // Without these the AI coaching page can't tell which team is yours and shows every round lost.
        finalScore: md.finalScore ?? null,
        puuid: typeof md.puuid === 'string' ? md.puuid : null,
        matchId: typeof md.matchId === 'string' ? md.matchId : (analysis.match_id ?? null),
        teamSnapshot,
        spatialSummary: timelineForSync.spatialSummary ?? md.spatialSummary ?? null,
        spikePlants: timelineForSync.spikePlants ?? [],
        spikeDefuses: timelineForSync.spikeDefuses ?? [],
        spikeDetonations: timelineForSync.spikeDetonations ?? [],
        firstBloods: timelineForSync.firstBloods ?? [],
        duelMoments: Array.isArray(analysis.duel_moments) && analysis.duel_moments.length
          ? analysis.duel_moments
          : (Array.isArray(md.duelMoments) ? md.duelMoments : []),
        videoSyncOffsetMs: effectiveVideoSyncOffsetMs(timelineForSync),
        // Cloud retention of this match's full video (API `cloud_video`; absent on older APIs).
        cloudRetention: analysis.cloud_video ?? null,
      }
    } catch {
      return null
    }
  })

  ipcMain.handle('analyses:refresh-playback', async (_e, { id }: { id: number }) => {
    if (!id || Number.isNaN(id)) return null
    try {
      const res = await auth.getApi().get(`/api/analysis/${id}`)
      const analysis = res.data?.analysis
      if (!analysis) return fetchRecordingPlaybackUrl(auth, id)
      const playback = await resolveCloudFirstPlaybackUrl({
        auth,
        jobId: typeof analysis.job_id === 'string' ? analysis.job_id : null,
        analysisId: id,
        archiveId: typeof analysis.archive_id === 'string' ? analysis.archive_id : null,
        inlineRecordingUrl: analysis.recording_url,
      })
      return playback.url
    } catch {
      return fetchRecordingPlaybackUrl(auth, id)
    }
  })

  // ── Squad / Team ──────────────────────────────────────────────────────────

  ipcMain.handle('squad:get-team', async () => {
    try {
      return auth.fetchSquad()
    } catch {
      return { team: null, activity: [], presence: {}, stats: [], leaderboard: [], error: 'Authentication error — please re-login' }
    }
  })

  ipcMain.handle('squad:send-presence', async (_e, { recording, game }: { recording: boolean; game: string | null }) => {
    await auth.sendPresence(recording, game)
    return { ok: true }
  })

  ipcMain.handle('squad:sync-presence', async () => {
    await auth.sendPresence(getActiveRecorder().isActivelyRecording(), gameDetector.currentGame())
    return { ok: true }
  })

  // ── Coach Hub ─────────────────────────────────────────────────────────────

  ipcMain.handle('coach:get-my-coaches', async () => {
    if (!auth.getToken()) return []
    return auth.fetchMyCoaches()
  })

  // Paid coach review by match. Read-only: picking a coach and paying happen on upforge.gg.
  ipcMain.handle('coach:match-send-options', async (_e, { game, matchId }: { game: unknown; matchId: unknown }) => {
    if (!auth.getToken() || typeof game !== 'string' || typeof matchId !== 'string' || !matchId || matchId.length > 100) return null
    try {
      return (await auth.getApi().get(`/api/matches/${encodeURIComponent(game)}/${encodeURIComponent(matchId)}/send-to-coach`)).data ?? null
    } catch (err) {
      // "Match not found" = nothing of this match is in the cloud yet. An older API's 404 has no such message.
      const res = (err as { response?: { status?: number; data?: { error?: unknown } } } | null)?.response
      return res?.status === 404 && res.data?.error === 'Match not found' ? { not_uploaded: true } : null
    }
  })

  ipcMain.handle('coach:request-roster-review', async (_e, {
    analysisId,
    coachId,
    question,
    roundNumbers,
  }: {
    analysisId: number
    coachId: number
    question?: string
    roundNumbers?: number[]
  }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.requestRosterReview(analysisId, { coachId, question, roundNumbers })
  })

  ipcMain.handle('coach:get-analysis-review', async (_e, { analysisId }: { analysisId: number }) => {
    if (!auth.getToken()) return null
    return auth.fetchAnalysisCoachReview(analysisId)
  })

  ipcMain.handle('coach:get-review-annotations', async (_e, { reviewId }: { reviewId: number }) => {
    if (!auth.getToken()) return null
    return auth.fetchCoachReviewAnnotations(reviewId)
  })

  ipcMain.handle('coach:get-student-hub', async () => {
    if (!auth.getToken()) throw new Error('Not logged in')
    return auth.fetchStudentHub()
  })

  ipcMain.handle('coach:get-roster', async () => {
    if (!auth.getToken()) return null
    return auth.fetchCoachRoster()
  })

  ipcMain.handle('coach:update-roster-settings', async (_e, payload: {
    roster_enabled?: boolean
    roster_welcome_message?: string | null
    roster_membership_mode?: 'free' | 'paid'
    roster_membership_price_cents?: number
    roster_included_reviews_per_month?: number
  }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.updateCoachRosterSettings(payload)
  })

  ipcMain.handle('coach:get-roster-student', async (_e, payload: { studentId?: unknown }) => {
    const id = Number(payload?.studentId)
    if (!auth.getToken() || !Number.isSafeInteger(id) || id <= 0) return null
    return auth.fetchCoachRosterStudent(id)
  })

  ipcMain.handle('coach:get-review-requests', async () => {
    if (!auth.getToken()) return []
    return auth.fetchCoachReviewRequests()
  })

  // Coach notes (desktop, UI v3). Strict input checks; the API also checks the coach owns the review.
  ipcMain.handle('coach:add-annotation', async (_e, payload: { reviewId?: unknown; body?: unknown; roundNumber?: unknown; videoOffsetMs?: unknown }) => {
    if (!auth.getToken()) return { ok: false, error: 'Sign in first.' }
    const reviewId = Number(payload?.reviewId)
    const body = typeof payload?.body === 'string' ? payload.body.trim() : ''
    const round = payload?.roundNumber == null ? null : Number(payload.roundNumber)
    const offset = payload?.videoOffsetMs == null ? null : Math.round(Number(payload.videoOffsetMs))
    if (!Number.isInteger(reviewId) || reviewId <= 0) return { ok: false, error: 'Invalid review.' }
    if (!body || body.length > 500) return { ok: false, error: 'A note needs 1–500 characters.' }
    if (round !== null && (!Number.isInteger(round) || round < 1 || round > 50)) return { ok: false, error: 'Invalid round.' }
    if (offset !== null && (!Number.isFinite(offset) || offset < 0)) return { ok: false, error: 'Invalid video time.' }
    return auth.addCoachReviewAnnotation(reviewId, { body, roundNumber: round, videoOffsetMs: offset })
  })

  ipcMain.handle('coach:complete-roster-review', async (_e, payload: { reviewId?: unknown; closingNote?: unknown }) => {
    if (!auth.getToken()) return { ok: false, error: 'Sign in first.' }
    const reviewId = Number(payload?.reviewId)
    if (!Number.isInteger(reviewId) || reviewId <= 0) return { ok: false, error: 'Invalid review.' }
    const note = typeof payload?.closingNote === 'string' ? payload.closingNote.trim() : ''
    if (note.length > 1000) return { ok: false, error: 'The closing note can be up to 1,000 characters.' }
    return auth.completeCoachRosterReview(reviewId, note || null)
  })

  ipcMain.handle('coach:start-review', async (_e, { reviewId }: { reviewId: number }) => {
    if (!auth.getToken()) return { ok: false, error: 'Not logged in' }
    return auth.startCoachReview(reviewId)
  })

  // Roster flow (UI v3): invite lookup + free join. Both validate the id; join needs a session.
  ipcMain.handle('coach:get-public-hub', async (_e, { coachId }: { coachId: unknown }) => {
    return auth.fetchCoachPublicHub(Number(coachId))
  })

  ipcMain.handle('coach:join-roster', async (_e, { coachId }: { coachId: unknown }) => {
    if (!auth.getToken()) return { ok: false, error: 'Sign in first.' }
    return auth.joinCoachRoster(Number(coachId))
  })
}
