import { contextBridge, ipcRenderer } from 'electron'
import type { PurchaseConsentBody } from '../../src/lib/purchase-consent'

const api = {
  firstSessionRecovery: {
    current: () => ipcRenderer.invoke('first-session-recovery:current'),
    exposed: (id: string) => ipcRenderer.invoke('first-session-recovery:exposed', id),
    enter: (id: string) => ipcRenderer.invoke('first-session-recovery:enter', id),
    dismiss: (id: string) => ipcRenderer.invoke('first-session-recovery:dismiss', id),
    reportView: (input: { result: string; result_id: string; foreground_ms: number; event_id: string }) => ipcRenderer.invoke('first-session-recovery:report-view', input),
  },
  rankUp: {
    /** Rank Up Challenge v2 and this week's drill plan; null when signed out or offline. */
    state: () => ipcRenderer.invoke('rank-up:state'),
    /** Record the next saved run of this drill as the cold benchmark (outcome on `rank-up:benchmark-recorded`). */
    armBenchmark: (kind: string, scenario: string) => ipcRenderer.invoke('rank-up:arm-benchmark', kind, scenario),
    disarmBenchmark: () => ipcRenderer.invoke('rank-up:disarm-benchmark'),
  },
  practiceAppointment: {
    current: () => ipcRenderer.invoke('practice-appointment:current'),
    choose: (id: number) => ipcRenderer.invoke('practice-appointment:choose', id),
    change: (id: string, action: 'schedule' | 'skip' | 'stop', data?: unknown) => ipcRenderer.invoke('practice-appointment:change', id, action, data),
    boundary: () => ipcRenderer.invoke('practice-appointment:boundary'),
    reportView: (input: unknown) => ipcRenderer.invoke('practice-appointment:report-view', input),
  },
  storageAddon: { request: (request: import('../../src/lib/storage-addon').StorageAddonRequest) => ipcRenderer.invoke('storage-addon:request', request) },
  cloudClip: { review: (id: number, analyse = false) => ipcRenderer.invoke('cloud-clip:review', id, analyse) },
  cloudStorage: { download: (file: { kind: 'clip' | 'recording' | 'analysis_video'; id: string }) => ipcRenderer.invoke('cloud-storage:download', file), playback: (file: { kind: 'clip' | 'recording' | 'analysis_video'; id: string }) => ipcRenderer.invoke('cloud-storage:playback', file), retention: () => ipcRenderer.invoke('cloud-storage:retention'), list: (query: import('../../src/lib/cloud-storage').CloudQuery) => ipcRenderer.invoke('cloud-storage:list', query) },
  workspaceCoach: {
    history: (id: number) => ipcRenderer.invoke('workspace-coach:history', id),
    ask: (id: number, body: import('../../src/lib/workspace-coach').CoachQuestion) => ipcRenderer.invoke('workspace-coach:ask', id, body),
    credits: (pack: string, consent: PurchaseConsentBody) => ipcRenderer.invoke('workspace-coach:credits', pack, consent),
  },
  /** Y27 #1548: rank-up review ask (the API decides; off until its desktop_ask switch is on). */
  reviewAsk: {
    check: () => ipcRenderer.invoke('review-ask:check') as Promise<{ ok: boolean; userId?: number; data?: import('../../src/lib/review-ask').ReviewAskEligibility }>,
    shown: (props: { tiers?: number; reward_days?: number; again?: boolean }) => ipcRenderer.invoke('review-ask:shown', props) as Promise<{ ok: boolean }>,
  },
  /** In-app upgrade sheet (the API decides; off until DESKTOP_UPGRADE_SHEET_ENABLED is on). */
  upgradeSheet: {
    context: () => ipcRenderer.invoke('upgrade-sheet:context') as Promise<{ ok: boolean; userId?: number; data?: import('../../src/lib/upgrade-sheet').UpgradeSheetContext }>,
    viewed: (source: string) => ipcRenderer.invoke('upgrade-sheet:viewed', source) as Promise<{ ok: boolean }>,
  },
  personalReview: { get: (source: unknown) => ipcRenderer.invoke('personal-review:get', source), save: (document: unknown) => ipcRenderer.invoke('personal-review:save', document) },
  accountUsage: { get: () => ipcRenderer.invoke('account:usage'), buyReports: (consent: PurchaseConsentBody) => ipcRenderer.invoke('account:report-checkout', consent) },
  roundReview: {
    allowance: () => ipcRenderer.invoke('round-review:allowance'),
    list: (jobId: string) => ipcRenderer.invoke('round-review:list', jobId),
    get: (jobId: string, round: number) => ipcRenderer.invoke('round-review:get', jobId, round),
    request: (jobId: string, round: number) => ipcRenderer.invoke('round-review:request', jobId, round),
    watch: (jobId: string, round: number, open: { id: string } | { timelineId: string }) => ipcRenderer.invoke('round-review:watch', jobId, round, open),
    seen: (jobId: string, round: number) => ipcRenderer.invoke('round-review:seen', jobId, round),
  },
  reviewNotebook: {
    remove: (id: string, revision: number) => ipcRenderer.invoke('review-notebook:remove', id, revision),
    list: () => ipcRenderer.invoke('review-notebook:list'),
    save: (id: string, document: import('../../src/lib/review-notebook').NotebookWrite) => ipcRenderer.invoke('review-notebook:save', id, document),
  },
  overstep: {
    policy: () => ipcRenderer.invoke('overstep:policy'),
    savePolicy: (value: import('../../src/lib/overstep-stats').OverstepRecordingPolicy) => ipcRenderer.invoke('overstep:save-policy', value),
    matches: () => ipcRenderer.invoke('overstep:matches'),
    status: () => ipcRenderer.invoke('overstep:status'),
    enable: () => ipcRenderer.invoke('overstep:enable'),
    disable: () => ipcRenderer.invoke('overstep:disable'),
  },
  aiTraining: {
    get: () => ipcRenderer.invoke('ai-training:get'),
    set: (optOut: boolean) => ipcRenderer.invoke('ai-training:set', optOut),
  },
  account: {
    deletion: () => ipcRenderer.invoke('account:deletion-get'),
    requestDeletion: (password: string, confirmEmail: string) => ipcRenderer.invoke('account:deletion-request', password, confirmEmail),
    cancelDeletion: () => ipcRenderer.invoke('account:deletion-cancel'),
    dataExport: () => ipcRenderer.invoke('account:export-get'),
    requestDataExport: () => ipcRenderer.invoke('account:export-request'),
    openDataExport: () => ipcRenderer.invoke('account:export-open'),
  },
  coaching: {
    preferences: () => ipcRenderer.invoke('coaching:preferences'),
    savePreferences: (value: import('../../src/lib/coaching-preferences').CoachingPreferences) => ipcRenderer.invoke('coaching:save-preferences', value),
    pregame: () => ipcRenderer.invoke('coaching:pregame'),
    pregameView: (ctx: unknown) => ipcRenderer.invoke('coaching:pregame-view', ctx),
    debrief: (id: string) => ipcRenderer.invoke('coaching:debrief', id),
  },
  auth: {
    login: (email: string, password: string) =>
      ipcRenderer.invoke('auth:login', { email, password }),
    logout: () => ipcRenderer.invoke('auth:logout'),
    resendVerificationEmail: (email: string) =>
      ipcRenderer.invoke('auth:resend-verification-email', email) as Promise<{ ok: boolean; message?: string; error?: string }>,
    startBrowserLogin: (opts?: { signUp?: boolean }) =>
      ipcRenderer.invoke('auth:browser-login-start', opts ?? {}) as Promise<{ ok: boolean; userCode?: string; error?: string }>,
    waitBrowserLogin: () =>
      ipcRenderer.invoke('auth:browser-login-wait') as Promise<{ ok: boolean; error?: string; reason?: string }>,
    cancelBrowserLogin: () => ipcRenderer.invoke('auth:browser-login-cancel') as Promise<{ ok: boolean }>,
    getUser: () => ipcRenderer.invoke('auth:get-user'),
    refreshUser: () => ipcRenderer.invoke('auth:refresh-user'),
    getOnboardingCampaign: () => ipcRenderer.invoke('auth:get-onboarding-campaign'),
    startOnboardingCampaign: () => ipcRenderer.invoke('auth:start-onboarding-campaign'),
    completeOnboardingCampaign: () => ipcRenderer.invoke('auth:complete-onboarding-campaign'),
    getOnboardingBonus: () => ipcRenderer.invoke('auth:get-onboarding-bonus') as Promise<{
      eligible: boolean
      claimed: boolean
      job_id: string | null
      admin_test_allowed: boolean
      error?: string
    }>,
    resetOnboardingBonusTest: () => ipcRenderer.invoke('auth:reset-onboarding-bonus-test') as Promise<{
      ok: boolean
      error?: string
    }>,
    updateRiotAccount: (payload: { riot_name: string; riot_tag: string; riot_region?: string }) =>
      ipcRenderer.invoke('auth:update-riot-account', payload) as Promise<{ ok: boolean; error?: string }>,
    listRiotAccounts: () =>
      ipcRenderer.invoke('auth:list-riot-accounts') as Promise<{
        accounts: Array<{
          id: number
          riot_name: string
          riot_tag: string
          riot_region?: string | null
          riot_platform?: string | null
          is_active: boolean
        }>
        max: number
        active_id: number | null
      }>,
    activateRiotAccount: (id: number) =>
      ipcRenderer.invoke('auth:activate-riot-account', id) as Promise<{ ok: boolean; error?: string }>,
    linkRiotAccount: (payload: { riot_name: string; riot_tag: string; riot_region?: string }) =>
      ipcRenderer.invoke('auth:link-riot-account', payload) as Promise<{ ok: boolean; error?: string; code?: string }>,
    removeRiotAccount: (id: number) =>
      ipcRenderer.invoke('auth:remove-riot-account', id) as Promise<{ ok: boolean; error?: string }>,
    renameRiotAccount: (id: number, payload: { riot_name: string; riot_tag: string; riot_region?: string }) =>
      ipcRenderer.invoke('auth:rename-riot-account', id, payload) as Promise<{ ok: boolean; error?: string; code?: string }>,
    linkLolAccount: (payload: { riot_name: string; riot_tag: string; lol_platform: string }) =>
      ipcRenderer.invoke('auth:link-lol-account', payload) as Promise<{ ok: boolean; error?: string }>,
    unlinkLolAccount: () =>
      ipcRenderer.invoke('auth:unlink-lol-account') as Promise<{ ok: boolean; error?: string }>,
    loadStored: () => ipcRenderer.invoke('auth:load-stored')
  },
  app: {
    getStatus: () => ipcRenderer.invoke('app:get-status'),
    getActivityLog: () => ipcRenderer.invoke('app:get-activity-log'),
    getSupportBundle: () => ipcRenderer.invoke('app:get-support-bundle') as Promise<string>,
    /** Diagnostics: raw CS2 GSI / Deadlock data for the next match (local files only). */
    gameDataCapture: {
      status: () => ipcRenderer.invoke('diagnostics:game-capture-status'),
      set: (on: boolean) => ipcRenderer.invoke('diagnostics:game-capture-set', on),
      openFolder: () => ipcRenderer.invoke('diagnostics:game-capture-open-folder') as Promise<{ ok: boolean; error?: string }>,
    },
    showClips: () => ipcRenderer.invoke('app:show-clips'),
    focusAndNavigate: (target: string | { path: string; query?: Record<string, string> }) =>
      ipcRenderer.invoke('app:focus-navigate', target),
    openUrl: (url: string) => ipcRenderer.invoke('app:open-url', { url }),
    openWebShell: (path: string) => ipcRenderer.invoke('app:open-web-shell', { path }),
    startCheckout: (
      intent: { kind: 'plan'; tier: 'plus' | 'pro' } | { kind: 'pack'; consent?: { accept_no_refund: true; accept_immediate_start: true } } | { kind: 'browse'; path?: string },
      source: string,
      via?: 'sheet',
    ) => ipcRenderer.invoke('billing:start-checkout', { intent, source, via }),
    /** Back from the website's checkout page: check the plan now instead of on the next 5 s tick. */
    checkoutCheckNow: () => ipcRenderer.invoke('billing:checkout-check-now'),
    getFocus: () => ipcRenderer.invoke('focus:get'),
    /** Several focuses per game: list, add one of the measured habits (optional own target), drop one. */
    listFocuses: (game: string) => ipcRenderer.invoke('focuses:list', game),
    addFocus: (game: string, metric: string, target?: number | null) => ipcRenderer.invoke('focuses:add', { game, metric, target: target ?? null }),
    dropFocus: (id: number) => ipcRenderer.invoke('focuses:drop', id),
    getMatchReport: (matchId: string) => ipcRenderer.invoke('match-report:get', matchId),
    sendLineFeedback: (matchId: string, line: string, verdict: 'wrong' | 'helpful' | 'none', note?: string) => ipcRenderer.invoke('match-report:line-feedback', matchId, line, verdict, note ?? null),
    listMatchReports: (limit?: number, opts?: { everyQueue?: boolean; before?: string }) => ipcRenderer.invoke('match-report:list', limit, opts),
    getGameMatchReport: (game: 'lol' | 'deadlock', matchId: string) => ipcRenderer.invoke('match-report:get-game', game, matchId),
    getGameMatchNotes: (game: 'lol' | 'deadlock' | 'cs2', matchId: string, facts?: unknown) => ipcRenderer.invoke('match-report:game-notes', game, matchId, facts),
    getStartingReport: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => ipcRenderer.invoke('starting-report:get', game),
    generateStartingReport: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => ipcRenderer.invoke('starting-report:generate', game),
    dismissStartingReport: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => ipcRenderer.invoke('starting-report:dismiss', game),
    markStartingReportViewed: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => ipcRenderer.invoke('starting-report:viewed', game),
    startStartingFocus: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => ipcRenderer.invoke('starting-report:start-focus', game),
    /** CS2 first run: read the player's recent Steam matches (no recording needed). */
    importCs2Recent: () => ipcRenderer.invoke('cs2:import-recent'),
    onCs2ImportStatus: (cb: (status: { running: boolean; ok: boolean; imported: number; message: string }) => void) => {
      const listener = (_e: unknown, status: { running: boolean; ok: boolean; imported: number; message: string }) => cb(status)
      ipcRenderer.on('cs2:import-status', listener)
      return () => { ipcRenderer.removeListener('cs2:import-status', listener) }
    },
    onStartingReportUpdated: (cb: (game: string) => void) => {
      const listener = (_e: unknown, game: string) => cb(game)
      ipcRenderer.on('starting-report:updated', listener)
      return () => { ipcRenderer.removeListener('starting-report:updated', listener) }
    },
    syncFocus: () => ipcRenderer.invoke('focus:sync'),
    onFocusUpdated: (cb: (payload: unknown) => void) => {
      const listener = (_e: unknown, payload: unknown) => cb(payload)
      ipcRenderer.on('focus:updated', listener)
      return () => { ipcRenderer.removeListener('focus:updated', listener) }
    },
    refreshDashboard: () => ipcRenderer.invoke('app:refresh-dashboard'),
    openVodReview: (id: string, seekMs?: number) =>
      ipcRenderer.invoke('app:open-vod-review', { id, seekMs }),
  },
  profile: {
    get: () => ipcRenderer.invoke('profile:get'),
    linkDiscord: () => ipcRenderer.invoke('profile:link-discord') as Promise<{ ok: boolean; error?: string }>,
  },
  notifications: {
    inbox: () => ipcRenderer.invoke('notifications:inbox'),
    markRead: (id: number) => ipcRenderer.invoke('notifications:mark-read', id) as Promise<{ ok: boolean }>,
    markAllRead: () => ipcRenderer.invoke('notifications:mark-all-read') as Promise<{ ok: boolean }>,
  },
  billing: {
    openPortal: () => ipcRenderer.invoke('billing:open-portal') as Promise<{ ok: boolean; error?: string }>,
    planStatus: () => ipcRenderer.invoke('billing:plan-status'),
    keepPlan: () => ipcRenderer.invoke('billing:keep-plan'),
  },
  analyses: {
    get: (limit?: number, game?: 'valorant' | 'lol') => ipcRenderer.invoke('analyses:get', { limit, game }),
    remove: (analysisId: number, jobId?: string | null) =>
      ipcRenderer.invoke('analyses:remove', { analysisId, jobId }),
    getTimeline: (id: number) => ipcRenderer.invoke('analyses:get-timeline', { id }),
    refreshPlayback: (id: number) => ipcRenderer.invoke('analyses:refresh-playback', { id }),
    getDetail: (id: number) => ipcRenderer.invoke('analyses:get-detail', { id }),
    /** Finished analyses not opened yet (newest first). */
    ready: () => ipcRenderer.invoke('analyses:ready'),
    markSeen: (analysisId: number) => ipcRenderer.invoke('analyses:mark-seen', analysisId),
    getPercentiles: (id: number) => ipcRenderer.invoke('analyses:get-percentiles', { id }),
    reconcileStuck: () => ipcRenderer.invoke('analysis:reconcile-stuck') as Promise<{ ok: boolean; reconciled: number }>,
    submitFeedback: (opts: {
      analysisId: number
      rating?: 'thumbs_up' | 'thumbs_down'
      feedbackText?: string
      momentFeedback?: {
        round: number
        timestampSeconds: number
        reason: 'wrong_action' | 'wrong_player' | 'not_visible' | 'other'
        evidenceText: string
      }
    }) => ipcRenderer.invoke('analyses:submit-feedback', opts),
  },
  achievements: {
    sync: (userId: number, list: Record<string, string>) => ipcRenderer.invoke('achievements:sync', userId, list) as Promise<Record<string, string> | null>,
  },
  productUsage: {
    sample: (payload: { feature: string | null; active: boolean; visit: boolean }) => ipcRenderer.invoke('product-usage:sample', payload) as Promise<void>,
  },
  productActivity: {
    watched: (kind: 'clip_watched' | 'replay_watched', game: string) =>
      ipcRenderer.invoke('product-activity:watched', { kind, game }) as Promise<{ ok: boolean }>,
  },
  funnel: {
    trackReportOpened: (props?: Record<string, unknown>) =>
      ipcRenderer.invoke('funnel:track-report-opened', props) as Promise<{ ok: boolean }>,
    /** Free match report: shown ('opened') or a video action pressed in it ('video_clicked'). */
    trackMatchReport: (kind: 'opened' | 'video_clicked', props: { game: string; video: string; result_id?: string }) =>
      ipcRenderer.invoke('funnel:track-match-report', kind, props) as Promise<{ ok: boolean }>,
  },
  archives: {
    review: (id: string, analyse = false) => ipcRenderer.invoke('archives:review', id, analyse),
    refreshPlayback: (archiveId: string) =>
      ipcRenderer.invoke('archives:refresh-playback', { archiveId }),
  },
  recordings: {
    get: () => ipcRenderer.invoke('recordings:get'),
    listAll: (opts?: { allAccounts?: boolean }) => ipcRenderer.invoke('recordings:list-all', opts),
    analyse: (id: string, focusAreas?: string[]) => ipcRenderer.invoke('recordings:analyse', { id, focusAreas }),
    retryMatchStats: (id: string) => ipcRenderer.invoke('recordings:retry-match-stats', { id }),
    saveToCloud: (id: string, opts?: { keepLocal?: boolean }) =>
      ipcRenderer.invoke('recordings:save-to-cloud', { id, keepLocal: opts?.keepLocal === true }) as Promise<import('../../src/env').SaveToCloudResult>,
    saveToCloudPlan: (id: string) =>
      ipcRenderer.invoke('recordings:save-to-cloud-plan', { id }) as Promise<import('../../src/env').SaveToCloudPlan | null>,
    dismiss: (id: string, opts?: { deleteLocal?: boolean; mode?: 'remove' | 'localOnly' }) =>
      ipcRenderer.invoke('recordings:dismiss', {
        id,
        deleteLocal: opts?.deleteLocal,
        mode: opts?.mode,
      }),
    abortInFlight: (id: string) => ipcRenderer.invoke('recordings:abort-in-flight', { id }),
    getTimeline: (id: string) => ipcRenderer.invoke('recordings:get-timeline', { id }),
    refreshPlayback: (id: string) => ipcRenderer.invoke('recordings:refresh-playback', { id }),
    refreshDemoTimeline: (id: string) => ipcRenderer.invoke('recordings:refresh-demo-timeline', { id }),
    listDemoCandidates: (id: string) => ipcRenderer.invoke('recordings:list-demo-candidates', { id }),
    previewDemo: (recordingId: string, demoPath: string) =>
      ipcRenderer.invoke('recordings:preview-demo', { recordingId, demoPath }),
    attachDemo: (id: string, demoPath?: string) =>
      ipcRenderer.invoke('recordings:attach-demo', { id, demoPath }),
        nudgeSync: (id: string, deltaMs: number) => ipcRenderer.invoke('recordings:nudge-sync', { id, deltaMs }),
        resetSync: (id: string) => ipcRenderer.invoke('recordings:reset-sync', { id }),
        trim: (id: string, startSec: number, endSec: number) =>
          ipcRenderer.invoke('recordings:trim', { id, startSec, endSec }),
    previewDuelWindow: (
      id: string,
      opts: { windowStartMs: number; windowEndMs: number; momentId: string },
    ) => ipcRenderer.invoke('recordings:preview-duel-window', { id, ...opts }),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (partial: Record<string, unknown>) => ipcRenderer.invoke('settings:save', partial),
    /** Sensitivity / crosshair read from this PC's Valorant, CS2 and Deadlock settings files (read-only). */
    scanGameImports: () => ipcRenderer.invoke('settings:scan-game-imports'),
  },
  dialog: {
    openDirectory: () => ipcRenderer.invoke('dialog:open-directory')
  },
  // After-match coach flow (production): allowances, key-moment results, live updates.
  coachFlow: {
    allowances: () => ipcRenderer.invoke('coach:allowances'),
    moments: (matchId: string) => ipcRenderer.invoke('coach-flow:moments', matchId),
    onUpdate: (cb: (u: unknown) => void) => {
      const listener = (_e: unknown, u: unknown) => cb(u)
      ipcRenderer.on('coach-flow:update', listener)
      return () => { ipcRenderer.removeListener('coach-flow:update', listener) }
    },
  },
  coachFlowDemo: {
    info: () => ipcRenderer.invoke('coach-flow-demo:info'),
    list: () => ipcRenderer.invoke('coach-flow-demo:list'),
    run: (analysisId: number, opts?: { cached?: boolean; instant?: boolean }) => ipcRenderer.invoke('coach-flow-demo:run', analysisId, opts),
    clip: (key: string) => ipcRenderer.invoke('coach-flow-demo:clip', key) as Promise<Uint8Array | null>,
    reviewRound: () => ipcRenderer.invoke('coach-flow-demo:review-round'),
    onEvent: (cb: (e: unknown) => void) => {
      const listener = (_: unknown, e: unknown) => cb(e)
      ipcRenderer.on('coach-flow-demo:event', listener)
      return () => { ipcRenderer.removeListener('coach-flow-demo:event', listener) }
    },
  },
  dev: {
    simulateGame: (game?: string, durationMs?: number) =>
      ipcRenderer.invoke('dev:simulate-game', { game, durationMs }),
    listProductionVods: () => ipcRenderer.invoke('dev:production-vods:list'),
    mountProductionVod: (archiveId: string) =>
      ipcRenderer.invoke('dev:production-vods:mount', { archiveId }),
    getActiveProductionVod: () => ipcRenderer.invoke('dev:production-vods:active'),
    unmountProductionVod: () => ipcRenderer.invoke('dev:production-vods:unmount'),
    getDiagnostics: () => ipcRenderer.invoke('dev:get-diagnostics'),
    downloadValorantReplay: (matchId?: string) =>
      ipcRenderer.invoke('dev:valorant-replay:download', { matchId }),
    syncValorantReplays: () => ipcRenderer.invoke('dev:valorant-replay:sync'),
  },
  valorantReplay: {
    /** The parsed replay of one of the player's matches (for the 2D round viewer). */
    get: (matchId: string) => ipcRenderer.invoke('valorant-replay:get', { matchId }),
    /** Background replay sync health for Settings (status, last upload, reason when stuck). */
    syncStatus: () => ipcRenderer.invoke('valorant-replay:sync-status'),
    /** Run a sync pass now (Retry) and return the new status. */
    syncNow: () => ipcRenderer.invoke('valorant-replay:sync-now'),
  },
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    close: () => ipcRenderer.invoke('window:close'),
    openPostGame: () => ipcRenderer.invoke('window:open-post-game'),
    setContentHeight: (height: number) => ipcRenderer.invoke('window:set-content-height', height),
    applyLayout: (routePath: string) => ipcRenderer.invoke('window:apply-layout', routePath),
    copyText: (text: string) => ipcRenderer.invoke('window:copy-text', text),
  },
  postGame: {
    sync: () => ipcRenderer.invoke('post-game:sync'),
    retryDemoScan: () => ipcRenderer.invoke('post-game:retry-demo-scan'),
  },
  recorder: {
    stop: () => ipcRenderer.invoke('recorder:stop'),
    getAudioStatus: () => ipcRenderer.invoke('recorder:audio-status'),
    fixAudio: () => ipcRenderer.invoke('recorder:fix-audio'),
  },
  updater: {
    check: () => ipcRenderer.invoke('updater:check'),
    getState: () => ipcRenderer.invoke('updater:getState'),
    install: () => ipcRenderer.invoke('updater:install'),
  },
  debug: {
    recentMatchExportVersion: 3,
    testRiotApi: () => ipcRenderer.invoke('debug:test-riot-api'),
    probeLolLcu: () => ipcRenderer.invoke('debug:probe-lol-lcu'),
    pocRecentMatches: (limit?: number) => ipcRenderer.invoke('debug:poc-recent-matches', limit),
    openRecentMatchesFolder: () => ipcRenderer.invoke('debug:poc-open-folder'),
    getRecentMatchesReport: () => ipcRenderer.invoke('debug:poc-latest-report'),
    findHotkeyConflict: () => ipcRenderer.invoke('debug:find-hotkey-conflict'),
  },
  storage: {
    getUsage: () => ipcRenderer.invoke('storage:get-usage'),
    getEstimate: () => ipcRenderer.invoke('storage:get-estimate'),
    getBreakdown: () => ipcRenderer.invoke('storage:get-breakdown'),
    /** Biggest unanalysed recordings on this PC, for "Free up space". Read-only. */
    freeUpCandidates: () => ipcRenderer.invoke('storage:free-up-candidates') as Promise<import('../../src/env').FreeUpCandidate[]>,
    purgeCloudBacked: () => ipcRenderer.invoke('storage:purge-cloud-backed'),
    purgeOrphans: () => ipcRenderer.invoke('storage:purge-orphans'),
    uploadPending: () => ipcRenderer.invoke('storage:upload-pending'),
    openFolder: () => ipcRenderer.invoke('storage:open-folder')
  },
  clips: {
    get: (opts?: { game?: string; allGames?: boolean }) => ipcRenderer.invoke('clips:get', opts ?? {}),
    /** Clips whose file was removed automatically (clip limit or age): moment data only, optionally for one match. */
    getExpired: (matchId?: string | null) => ipcRenderer.invoke('clips:get-expired', { matchId: matchId ?? null }),
    getThumbnail: (id: string) => ipcRenderer.invoke('clips:get-thumbnail', { id }),
    saveCover: (id: string) => ipcRenderer.invoke('clips:save-cover', { id }),
    saveFile: (id: string) => ipcRenderer.invoke('clips:save-file', { id }),
    exportVertical: (id: string, mode: 'blur' | 'crop') => ipcRenderer.invoke('clips:export-vertical', { id, mode }),
    startDrag: (id: string) => ipcRenderer.send('clips:start-drag', { id }),
    openShareIntent: (target: 'x' | 'reddit', url: string, text: string) => ipcRenderer.invoke('clips:open-share-intent', { target, url, text }),
    delete: (id: string) => ipcRenderer.invoke('clips:delete', { id }),
    deleteMany: (ids: string[]) => ipcRenderer.invoke('clips:delete-many', { ids }),
    bulkFavorite: (ids: string[], favorited: boolean) => ipcRenderer.invoke('clips:bulk-favorite', { ids, favorited }),
    updateTitle: (id: string, title: string) => ipcRenderer.invoke('clips:update-title', { id, title }),
    openFolder: (id: string) => ipcRenderer.invoke('clips:open-folder', { id }),
    revealFile: (id: string) => ipcRenderer.invoke('clips:reveal-file', { id }),
    toggleFavorite: (id: string) => ipcRenderer.invoke('clips:toggle-favorite', { id }),
    getHotkeys: () => ipcRenderer.invoke('clips:get-hotkeys'),
    getHotkeyStatus: () => ipcRenderer.invoke('clips:get-hotkey-status'),
    setHotkey: (action: string, accelerator: string) => ipcRenderer.invoke('clips:set-hotkey', { action, accelerator }),
    upload: (id: string) => ipcRenderer.invoke('clips:upload', { id }),
    requestAnalysis: (id: string) => ipcRenderer.invoke('clips:request-analysis', { id }),
    share: (id: string) => ipcRenderer.invoke('clips:share', { id }),
    publish: (id: string, caption?: string) => ipcRenderer.invoke('clips:publish', { id, caption }),
    unpublish: (id: string) => ipcRenderer.invoke('clips:unpublish', { id }),
    saveBookmark: () => ipcRenderer.invoke('clips:save-bookmark'),
    trim: (id: string, startSec: number, endSec: number) => ipcRenderer.invoke('clips:trim', { id, startSec, endSec }),
  },
  recap: {
    exportStitched: (opts: {
      recordingId: string
      highlights: Array<{ id: string; clipId?: string | null; videoOffsetMs?: number | null; rank?: number }>
      maxMoments?: number
    }) => ipcRenderer.invoke('recap:export-stitched', opts),
  },
  squad: {
    getTeam: () => ipcRenderer.invoke('squad:get-team'),
    sendPresence: (recording: boolean, game: string | null) => ipcRenderer.invoke('squad:send-presence', { recording, game }),
    syncPresence: () => ipcRenderer.invoke('squad:sync-presence'),
    /** Team review of one Valorant match for the user's Squad (team id + Riot match id). */
    replayReview: (q: { teamId: number; matchId: string }) => ipcRenderer.invoke('squad:replay-review', q),
  },
  // Coach marketplace (UI v3): read-only browse + my bookings. Booking/payment stays on the web.
  market: {
    listCoaches: (game?: string | null) => ipcRenderer.invoke('market:list-coaches', game ?? null),
    getCoach: (coachId: number) => ipcRenderer.invoke('market:get-coach', coachId),
    reviewPricing: (coachId: number) => ipcRenderer.invoke('market:review-pricing', coachId),
    mySessions: () => ipcRenderer.invoke('market:my-sessions'),
    myReviews: () => ipcRenderer.invoke('market:my-reviews'),
  },
  // Warm-up playlists: trainer drills played in one go, shared by code.
  playlists: {
    list: () => ipcRenderer.invoke('playlists:list'),
    save: (payload: { id?: number; game: string; title: string; items: unknown[] }) => ipcRenderer.invoke('playlists:save', payload),
    remove: (id: number) => ipcRenderer.invoke('playlists:remove', id),
    lookup: (code: string) => ipcRenderer.invoke('playlists:lookup', code),
    finishAssigned: (id: number, outcome: 'complete' | 'skip') => ipcRenderer.invoke('playlists:finish-assigned', { id, outcome }),
  },
  coach: {
    getMyCoaches: () => ipcRenderer.invoke('coach:get-my-coaches'),
    /** Paid coach review of one match: who takes it, the price, and a review already sent. Read-only. */
    matchSendOptions: (game: string, matchId: string) => ipcRenderer.invoke('coach:match-send-options', { game, matchId }),
    requestRosterReview: (opts: {
      analysisId: number
      coachId: number
      question?: string
      roundNumbers?: number[]
    }) => ipcRenderer.invoke('coach:request-roster-review', opts),
    getAnalysisReview: (analysisId: number) =>
      ipcRenderer.invoke('coach:get-analysis-review', { analysisId }),
    getReviewAnnotations: (reviewId: number) =>
      ipcRenderer.invoke('coach:get-review-annotations', { reviewId }),
    getStudentHub: () => ipcRenderer.invoke('coach:get-student-hub'),
    getRoster: () => ipcRenderer.invoke('coach:get-roster'),
    updateRosterSettings: (payload: {
      roster_enabled?: boolean
      roster_welcome_message?: string | null
      roster_membership_mode?: 'free' | 'paid'
      roster_membership_price_cents?: number
      roster_included_reviews_per_month?: number
    }) => ipcRenderer.invoke('coach:update-roster-settings', payload),
    getReviewRequests: () => ipcRenderer.invoke('coach:get-review-requests'),
    getRosterStudent: (studentId: number) => ipcRenderer.invoke('coach:get-roster-student', { studentId }),
    /** The student's training panel: your playlists to send and the ones already sent. */
    getStudentTraining: (studentId: number) => ipcRenderer.invoke('coach:get-student-training', studentId),
    assignPlaylist: (payload: { studentId: number; playlistId: number; note?: string | null }) =>
      ipcRenderer.invoke('coach:assign-playlist', payload),
    startReview: (reviewId: number) => ipcRenderer.invoke('coach:start-review', { reviewId }),
    // Coach notes (desktop, UI v3)
    addAnnotation: (reviewId: number, note: { body: string; roundNumber?: number | null; videoOffsetMs?: number | null }) =>
      ipcRenderer.invoke('coach:add-annotation', { reviewId, ...note }),
    completeRosterReview: (reviewId: number, closingNote?: string | null) =>
      ipcRenderer.invoke('coach:complete-roster-review', { reviewId, closingNote }),
    // Roster flow (UI v3)
    getPublicHub: (coachId: number) => ipcRenderer.invoke('coach:get-public-hub', { coachId }),
    joinRoster: (coachId: number) => ipcRenderer.invoke('coach:join-roster', { coachId }),
  },
  stats: {
    rrHistory: (range?: '7d' | '30d' | 'all') => ipcRenderer.invoke('stats:rr-history', range),
    /** Valorant rank from the Riot client (live or last seen). */
    valorantRank: () => ipcRenderer.invoke('valorant:get-rank'),
    /** Enemy habits for one Valorant recording (this match only, local data). */
    enemyHabits: (recordingId: string) => ipcRenderer.invoke('valorant:enemy-habits', recordingId),
    refreshValorantRank: () => ipcRenderer.invoke('valorant:refresh-rank'),
    /** The player's logged ranked Valorant games (from the Riot client), oldest first. */
    valorantRankedGames: () => ipcRenderer.invoke('valorant:ranked-games'),
    /** Dev builds only: save one raw Riot MMR body to userData/riot-captures. */
    captureValorantMmr: () => ipcRenderer.invoke('valorant:capture-mmr'),
    onValorantRank: (cb: (rank: unknown) => void) => {
      const listener = (_e: unknown, rank: unknown) => cb(rank)
      ipcRenderer.on('valorant:rank-updated', listener)
      return () => { ipcRenderer.removeListener('valorant:rank-updated', listener) }
    },
  },
  progress: {
    playstyleProfile: () => ipcRenderer.invoke('progress:playstyle-profile'),
    recurring: (limit?: number) => ipcRenderer.invoke('progress:recurring', limit),
    setHabitStatus: (id: number, status: 'active' | 'improving' | 'resolved') => ipcRenderer.invoke('progress:set-habit-status', id, status),
    weeklyPlan: () => ipcRenderer.invoke('progress:weekly-plan'),
    skillProfile: () => ipcRenderer.invoke('progress:skill-profile'),
    roadmapOffer: () => ipcRenderer.invoke('progress:roadmap-offer'),
    roadmapBuild: () => ipcRenderer.invoke('progress:roadmap-build'),
    roadmapBuildStatus: (jobId: string) => ipcRenderer.invoke('progress:roadmap-build-status', jobId),
  },
  guides: {
    usage: () => ipcRenderer.invoke('guides:usage'),
    make: (input: { focusArea: string; guideType: 'mechanics' | 'game_sense' }) => ipcRenderer.invoke('guides:make', input),
    status: (id: number) => ipcRenderer.invoke('guides:status', id),
  },
  insights: {
    /** Your map (Valorant): one map's fights, zones and facing; `matchId` = one match only. */
    map: (q: { map: string; side?: 'all' | 'attack' | 'defense'; days?: number; matchId?: string }) => ipcRenderer.invoke('insights:map', q),
    /** Maps the player has data on, with match counts (to pick a default). */
    maps: () => ipcRenderer.invoke('insights:maps'),
    /** Shooting, movement and utility from parsed replays; `matchId` = one match only. */
    replayStats: (q: { days?: number; matchId?: string }) => ipcRenderer.invoke('insights:replay-stats', q),
    /** "Rerun this death": the rerun spec of one of your own replay deaths (duel id from a Your map death point). */
    rerun: (duelId: number) => ipcRenderer.invoke('insights:rerun', duelId),
    /** "Rematch: the peeks that beat you": recent replay deaths with the real enemy path; `focus` = that focus's deaths. */
    rematch: (focus?: string) => ipcRenderer.invoke('insights:rematch', focus),
    /** "Your N rounds": the rounds behind a Valorant focus count, with what to open at each (one habit or all). */
    focusMoments: (metric?: string) => ipcRenderer.invoke('insights:focus-moments', metric),
    /** What the other team kept doing in one Valorant match (Riot match id). */
    enemyHabits: (matchId: string) => ipcRenderer.invoke('insights:enemy-habits', matchId),
  },
  /** One moment of a match ("Watch this moment"): where it can be watched, and where it is on the 2D replay. */
  moments: {
    footage: (moment: import('../main/match-moment').MomentRequest) => ipcRenderer.invoke('moments:footage', moment),
    replay: (moment: import('../main/match-moment').MomentRequest) => ipcRenderer.invoke('moments:replay', moment),
    clipSource: (clip: { id: string; apiClipId: number | null }) => ipcRenderer.invoke('moments:clip-source', clip),
  },
  overlay: {
    toggle: () => ipcRenderer.invoke('overlay:toggle'),
    setInteractive: (interactive: boolean) => ipcRenderer.send('overlay:set-interactive', interactive),
  },
  screenshots: {
    capture: async (): Promise<string | null> => {
      const result = await ipcRenderer.invoke('screenshots:capture-screen') as { ok?: boolean; dataUrl?: string }
      return result?.ok ? (result.dataUrl ?? null) : null
    },
    save: (dataUrl: string) => ipcRenderer.invoke('screenshots:save', { dataUrl }),
  },
  desktopCapture: {
    /** Returns available screen sources for getUserMedia capture. Only screens are returned
     *  (not individual application windows) so fullscreen games are always captured whole. */
    getSources: async (): Promise<{ id: string; name: string }[]> => {
      const result = await ipcRenderer.invoke('desktop-capturer:get-sources', ['screen']) as {
        ok?: boolean; sources?: { id: string; name: string }[]
      }
      return result?.ok && result.sources ? result.sources : []
    },
    /** Tell the main process which source to capture before calling getUserMedia (required Electron 20+). */
    setSource: (sourceId: string, audioEnabled?: boolean): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke('desktop-capturer:set-source', sourceId, audioEnabled),
    /** Send a recorded chunk (ArrayBuffer) to the main process for disk writing. */
    sendChunk: (chunk: ArrayBuffer) => ipcRenderer.send('desktop-recording:chunk', chunk),
    /** Notify main process that MediaRecorder has started (and whether audio is available). */
    sendStarted: (noAudio: boolean) => ipcRenderer.send('desktop-recording:started', noAudio),
    /** Notify main process that MediaRecorder has fully stopped and all data is flushed. */
    sendComplete: () => ipcRenderer.send('desktop-recording:complete'),
    /** Notify main process of a fatal recording error. */
    sendError: (message: string) => ipcRenderer.send('desktop-recording:error', message),
  },
  performance: {
    getStatus: () => ipcRenderer.invoke('performance:get-status'),
    boost: () => ipcRenderer.invoke('performance:boost'),
    restore: () => ipcRenderer.invoke('performance:restore'),
    diagnostics: () => ipcRenderer.invoke('performance:diagnostics'),
    killProcess: (name: string) => ipcRenderer.invoke('performance:kill-process', name),
    getPregameKillList: () => ipcRenderer.invoke('performance:get-pregame-kill-list'),
    setPregameKillList: (list: string[]) => ipcRenderer.invoke('performance:set-pregame-kill-list', list),
  },
  obs: {
    guidedSetup: (game: string) => ipcRenderer.invoke('obs:guided-setup', game),
    connect: () => ipcRenderer.invoke('obs:connect'),
    launchAndConnect: () => ipcRenderer.invoke('obs:launch-and-connect'),
    restartElevatedAndConnect: () => ipcRenderer.invoke('obs:restart-elevated-and-connect'),
    disconnect: () => ipcRenderer.invoke('obs:disconnect'),
    getStatus: () => ipcRenderer.invoke('obs:get-status'),
    getProcessState: () => ipcRenderer.invoke('obs:get-process-state'),
    setupScene: () => ipcRenderer.invoke('obs:setup-scene'),
    runPreflight: (includeTestRecording = false) => ipcRenderer.invoke('obs:run-preflight', { includeTestRecording }),
    repairSetup: () => ipcRenderer.invoke('obs:repair-setup'),
    testRecording: () => ipcRenderer.invoke('obs:test-recording'),
    capturePreview: () => ipcRenderer.invoke('obs:capture-preview'),
        saveReplayClip: () => ipcRenderer.invoke('obs:save-replay-clip'),
    installProfile: () => ipcRenderer.invoke('obs:install-profile'),
    installStudio: () => ipcRenderer.invoke('obs:install-studio'),
  },
  trainer: {
    launch: (config: Record<string, unknown>) => ipcRenderer.invoke('trainer:launch', config),
    kill: () => ipcRenderer.invoke('trainer:kill'),
    getLastLaunch: () => ipcRenderer.invoke('trainer:get-last-launch'),
    /** Upload state of a finished run (saved / pending retry / failed) and what it did to the assigned drill. */
    getSyncStatus: (scenario: string, completedAt: string) => ipcRenderer.invoke('trainer:get-sync-status', scenario, completedAt),
    /** Signed-in account's runs waiting to upload / not saved. Changes arrive on `trainer:upload-status`. */
    getUploadStatus: () => ipcRenderer.invoke('trainer:get-upload-status'),
    /** Signed-in account's runs that could not be saved, with the reason. */
    getUnsavedRuns: () => ipcRenderer.invoke('trainer:get-unsaved-runs'),
    /** Sends those runs again (now, or once online). Resolves with how many went back to the upload queue. */
    retryUnsaved: () => ipcRenderer.invoke('trainer:retry-unsaved'),
    /** Focus metric → allowed trainer drills, from the API rulebook (null when offline). */
    getDrillRulebook: (game?: string) => ipcRenderer.invoke('trainer:get-drill-rulebook', game),
    getHistory: (comparison?: import('../../src/lib/training-result-metrics').TrainingComparisonRequest) => ipcRenderer.invoke('trainer:get-history', comparison),
    getPlan: (game?: string) => ipcRenderer.invoke('trainer:get-plan', game),
    getCoachingDrills: (game?: string) => ipcRenderer.invoke('trainer:get-coaching-drills', game),
    getDrillMoments: (id: number) => ipcRenderer.invoke('trainer:get-drill-moments', id),
    dismissCoachingDrill: (id: number) => ipcRenderer.invoke('trainer:dismiss-coaching-drill', id),
    /** DELETE /api/training/sessions/{id}: removes one of your runs (history, bests, leaderboards). */
    removeRun: (id: number) => ipcRenderer.invoke('trainer:remove-run', id),
    getCorrelation: () => ipcRenderer.invoke('trainer:get-correlation'),
    getBenchmark: () => ipcRenderer.invoke('trainer:get-benchmark'),
    /** Practice's history, plan, drills, insights and benchmark, each "ok" or "failed" (null when signed out). */
    getPracticeData: (game?: string) => ipcRenderer.invoke('trainer:get-practice-data', game),
    getLeaderboard: (scenario: string, period?: 'week' | 'month' | 'all', difficulty?: string, durationSeconds?: number, scoringVersion?: number) =>
      ipcRenderer.invoke('trainer:get-leaderboard', scenario, period, difficulty, durationSeconds, scoringVersion),
    getLeaderboardVisibility: () =>
      ipcRenderer.invoke('trainer:get-leaderboard-visibility') as Promise<{ ok: true; visible: boolean } | { ok: false; error: string }>,
    setLeaderboardVisibility: (visible: boolean) =>
      ipcRenderer.invoke('trainer:set-leaderboard-visibility', visible) as Promise<{ ok: true; visible: boolean } | { ok: false; error: string }>,
  },
      deadlock: {
        listReplays: () => ipcRenderer.invoke('deadlock:list-replays'),
        openReplaysFolder: () => ipcRenderer.invoke('deadlock:open-replays-folder'),
        openAnalyze: () => ipcRenderer.invoke('deadlock:open-analyze'),
        openResults: (jobId: string) => ipcRenderer.invoke('deadlock:open-results', jobId),
        openDashboard: () => ipcRenderer.invoke('deadlock:open-dashboard'),
        openConnectSteam: () => ipcRenderer.invoke('deadlock:open-connect-steam'),
        searchPlayers: (query: string) => ipcRenderer.invoke('deadlock:search-players', query),
        lookupPlayer: (accountId: number) => ipcRenderer.invoke('deadlock:lookup-player', accountId),
        connectAccount: (accountId: number) => ipcRenderer.invoke('deadlock:connect-account', accountId),
        getStats: (opts?: { fresh?: boolean }) => ipcRenderer.invoke('deadlock:get-stats', opts),
        getAnalyses: (limit?: number) => ipcRenderer.invoke('deadlock:get-analyses', limit),
        uploadDemo: (demoPath: string) => ipcRenderer.invoke('deadlock:upload-demo', demoPath),
        getDetectionStatus: () => ipcRenderer.invoke('deadlock:get-detection-status'),
        ensureCondebug: () => ipcRenderer.invoke('deadlock:ensure-condebug'),
        getAnalysisDetail: (jobId: string) => ipcRenderer.invoke('deadlock:get-analysis-detail', jobId),
        reviewReplay: (recordingId: string) => ipcRenderer.invoke('deadlock:review-replay', recordingId),
      },
  cs2: {
    findFaceitMatch: (rec: { startedAtMs: number; endedAtMs?: number | null; map?: string | null }) => ipcRenderer.invoke('cs2:find-faceit-match', rec),
    attachFaceitMatch: (recordingId: string, matchId: string) => ipcRenderer.invoke('cs2:attach-faceit-match', recordingId, matchId),
    getFaceitLink: (recordingId: string) => ipcRenderer.invoke('cs2:get-faceit-link', recordingId),
    getAnalysisDetail: (jobId: string) => ipcRenderer.invoke('cs2:get-analysis-detail', jobId),
    detectDemoDir: () => ipcRenderer.invoke('cs2:detect-demo-dir'),
    listDemos: () => ipcRenderer.invoke('cs2:list-demos'),
    openDemosFolder: () => ipcRenderer.invoke('cs2:open-demos-folder'),
    openAnalyze: () => ipcRenderer.invoke('cs2:open-analyze'),
    openDashboard: () => ipcRenderer.invoke('cs2:open-dashboard'),
    openConnectFaceit: () => ipcRenderer.invoke('cs2:open-connect-faceit'),
    connectFaceit: (nickname: string) => ipcRenderer.invoke('cs2:connect-faceit', nickname) as Promise<{ ok: boolean; error?: string }>,
    getAnalyses: (limit?: number) => ipcRenderer.invoke('cs2:get-analyses', limit),
    getProfile: () => ipcRenderer.invoke('cs2:get-profile'),
    syncIdentity: (steamDisplayName: string) => ipcRenderer.invoke('cs2:sync-identity', steamDisplayName),
    getFaceitConnection: () => ipcRenderer.invoke('cs2:get-faceit-connection'),
  },
  lol: {
    getAnalyses: (limit?: number) => ipcRenderer.invoke('lol:get-analyses', limit),
    getRecentMatches: (_force?: boolean) => ipcRenderer.invoke('lol:get-recent-matches'),
    getRecentMatchesResult: (_force?: boolean) => ipcRenderer.invoke('lol:get-recent-matches-result'),
    openAnalyze: () => ipcRenderer.invoke('lol:open-analyze'),
    openHistory: () => ipcRenderer.invoke('lol:open-history'),
    openResults: (analysisId: number | string) => ipcRenderer.invoke('lol:open-results', analysisId),
    openConnectRiot: () => ipcRenderer.invoke('lol:open-connect-riot'),
    getRank: () => ipcRenderer.invoke('lol:get-rank'),
    listAccounts: () => ipcRenderer.invoke('lol:list-accounts'),
    addAccount: (input: { riot_name: string; riot_tag: string; platform: string }) => ipcRenderer.invoke('lol:add-account', input),
    setMainAccount: (id: number) => ipcRenderer.invoke('lol:set-main-account', id),
    removeAccount: (id: number) => ipcRenderer.invoke('lol:remove-account', id),
    getFocus: () => ipcRenderer.invoke('lol:get-focus'),
    getAnalysis: (id: number) => ipcRenderer.invoke('lol:get-analysis', id),
    analyzeMatch: (matchId: string) => ipcRenderer.invoke('lol:analyze-match', matchId),
  },
  /** upforge:// links: the held action, handed over once and only to a signed-in session. */
  deepLink: {
    takePending: () => ipcRenderer.invoke('deep-link:take-pending'),
  },
  forgeRank: {
    prestige: () => ipcRenderer.invoke('forge-rank:prestige'),
  },
  discord: {
    setState: (state: 'idle' | 'reviewing') => ipcRenderer.invoke('discord:set-state', state),
    getStatus: () => ipcRenderer.invoke('discord:get-status') as Promise<{
      connected: boolean
      enabled: boolean
      buttonsRegistered: boolean
      buttonLabels: string[]
      details: string | null
      state: string | null
    }>,
  },
  on: (channel: string, callback: (...args: unknown[]) => void): (() => void) => {
    const allowed = [
      'post-game:preparing',
      'pregame:context',
      'post-game:prep-step',
      'post-game:upload-start',
      'post-game:compress-start',
      'post-game:compress-progress',
      'post-game:upload-progress',
      'post-game:upload-complete',
      'post-game:analysis-progress',
      'post-game:analysis-long-running',
      'post-game:analysis-deferred',
      'post-game:upload-deferred',
      'post-game:analysis-ready',
      'post-game:debrief',
      'post-game:debrief-loading',
      'post-game:upload-error',
      'dashboard:analysis-progress',
      'dashboard:analysis-failed',
      'dashboard:upload-progress',
      'dashboard:open-latest-analysis',
      'dashboard:analyse-recording',
      'post-game:pending',
      'post-game:analysis-readiness',
      'dashboard:refresh',
      'dashboard:last-insight',
      'analyses:ready-changed',
      'recordings:updated',
      'storage:upload-progress',
      'recording:status-changed',
      'recording:waiting-for-match',
      'recording:starting',
      'recording:match-skipped',
      'game:status-changed',
      'game:client-changed',
      'app:warning',
      'app:activity-log',
      'app:activity-entry',
      'app:activity-toast',
      'app:connection-restored',
      'updater:checking',
      'updater:available',
      'updater:progress',
      'updater:downloaded',
      'updater:not-available',
      'updater:error',
      'clips:new',
      'overlay:data',
      'overlay:clip-bookmarked',
      'overlay:clip-not-recording',
      'overlay:screenshot',
      'overlay:screenshot-saved',
      'overlay:trainer-started',
      'overlay:trainer-result',
      'overlay:trainer-ended',
      'app:navigate',
      'analysis:timeout',
      'auth:session-expired',
      'deep-link:available',
      'session:user-changed',
      'riot:prompt-link',
      'clips:updated',
      'recordings:updated',
      'dashboard:refresh',
      'app:hotkey-status',
      'settings:changed',
      'desktop-recording:start',
      'desktop-recording:stop',
      'obs:replay-saved',
      'obs:connection-changed',
      'obs:setup-progress',
      'obs:install-progress',
      'obs:status',
      'trainer:session-result',
      'trainer:session-ended',
      'trainer:run-started',
      'trainer:next-drill',
      'trainer:session-synced',
      'trainer:upload-status',
      'rank-up:benchmark-recorded',
      'post-game:demo-status',
      'post-game:demo-progress',
      'post-game:demo-download-progress',
      'deadlock:upload-progress',
      'spatial:population-updated',
      'account:billing-refreshed',
      'checkout:completed',
    ]
    if (allowed.includes(channel)) {
      const handler = (_e: Electron.IpcRendererEvent, ...args: unknown[]) => callback(...args)
      ipcRenderer.on(channel, handler)
      return () => ipcRenderer.removeListener(channel, handler)
    }
    return () => {}
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
} else {
  // @ts-ignore
  window.api = api
}
