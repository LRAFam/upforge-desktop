import { trackPracticeAppointmentStart } from '../practice-appointment-start'
/**
 * gaming-ipc.ts
 * IPC handlers for performance boost, aim trainer, Deadlock replays, CS2 detection,
 * and ForgeRank prestige. Also holds the crosshair→Godot conversion helper.
 */

import { app, BrowserWindow, IpcMain } from 'electron'
import fs from 'fs'
import { randomUUID } from 'node:crypto'
import { trackDrillStarted } from '../funnel-events'
import { trackDiscordPracticeTaskStart } from '../discord-practice-task-start'
import path from 'path'
import log from 'electron-log'
import { AuthManager } from '../auth-manager'
import { getApiBaseUrl, getFrontendBaseUrl } from '../api-base'
import { GameDetector } from '../game-detector'
import { SettingsManager } from '../settings-manager'
import { openExternalSafe, openPathSafe } from '../shell-open'
import { openUpforgeLink } from '../signed-in-web'
import { PerformanceManager } from '../performance-manager'
import { TrainerBridge, trainerLaunchErrorMessage } from '../trainer-bridge'
import { buildTrainingSessionPayload, correlationInsightsFrom, drillConfigFromRequest, drillReadConfig } from '../trainer-payload'
import { trainerSpawnOptions } from '../trainer-settings'
import { BotTierRanks } from '../bot-tier-ranks'
import { sendOverlayData } from '../overlay-window'
import { APP_VERSION } from '../app-version'
import { TRAINER_VERSION } from '../trainer-version'
import { apiPost } from './api-helpers'
import { TrainerSessionQueue, trainerRunKey } from '../trainer-session-queue'
import { dismissCoachingDrill } from '../coaching-drill-dismiss'
import { removeTrainingRun } from '../training-run-remove'
import { collectPracticeData, historyTimeZoneParams } from '../../../src/lib/practice-trainer-data'
import { listRecentDemosInDir } from '../demo-finder'
import { SourceReplayUploader } from '../source-replay-uploader'
import { getDeadlockDetectionStatus } from '../deadlock-match-watcher'
import { ensureDeadlockSteamLaunchOptions } from '../deadlock-steam-setup'
import { resolveDeadlockReplayDirs } from '../deadlock-paths'
import { validateReplayUploadPath } from '../replay-upload-path'
import { isTrustedRendererUrl } from '../renderer-trust'
import { normalizeTrainingHistory } from '../../../src/lib/training-result-metrics'
import { splitDrillLists } from '../../../src/lib/expired-drills'
import { RankUpChallengeDesktop, fileShownStore } from '../rank-up-challenge'
import { showAppNotification } from '../app-notifications'

// ── Main-process trainer access ───────────────────────────────────────────────

let launchTrainerDrillRef: ((config: Record<string, unknown>, opts?: TrainerLaunchOptions) => Promise<{ ok: boolean; error?: string; launchId?: number }>) | null = null
/** Game that was open when the current/last drill was launched (null = none). */
let trainerLaunchGame: string | null = null
let trainerRunFinishedListener: (() => void) | null = null
let loadWarmupDataRef: ((game: string) => Promise<import('../warmup-prompt').WarmupData>) | null = null

/** Drills, plan and history for the warm-up offer (null parts when signed out or offline). */
export function loadWarmupData(game: string): Promise<import('../warmup-prompt').WarmupData> {
  return loadWarmupDataRef ? loadWarmupDataRef(game) : Promise.resolve({ drills: null, plan: null, history: null })
}

/**
 * `keepOpen`: the trainer stays open on its end card after the result (trainers that read it). Practice launches keep
 * it open; a drill started from the main process (the warm-up offer, with a game open) closes after its result, so the
 * player is back in their game.
 */
export interface TrainerLaunchOptions {
  keepOpen?: boolean
}

/** Launch a drill from the main process as Practice's `trainer:launch` does, except it closes after its result. */
export function launchTrainerDrill(config: Record<string, unknown>): Promise<{ ok: boolean; error?: string; launchId?: number }> {
  return launchTrainerDrillRef ? launchTrainerDrillRef(config, { keepOpen: false }) : Promise.resolve({ ok: false, error: 'Trainer not available' })
}

export function trainerLaunchedWhileGameOpen(): string | null {
  return trainerLaunchGame
}

/** The game closed: a drill started while it was open no longer counts as "started with the game open". */
export function clearTrainerLaunchGame(game: string): void {
  if (trainerLaunchGame === game) trainerLaunchGame = null
}

export function onTrainerRunFinished(fn: (() => void) | null): void {
  trainerRunFinishedListener = fn
}

let rankUpRef: RankUpChallengeDesktop | null = null
/** Rank Up Challenge v2 (check-in reminder, cold benchmark); null until the handlers are set up. */
export function rankUpChallenge(): RankUpChallengeDesktop | null {
  return rankUpRef
}

// ── Setup ─────────────────────────────────────────────────────────────────────

export function setupGamingHandlers(
  ipcMain: IpcMain,
  auth: AuthManager,
  settingsManager: SettingsManager,
  gameDetector: GameDetector,
  performanceManager?: PerformanceManager,
  trainerBridge?: TrainerBridge,
): void {
  const apiBase = getApiBaseUrl()

  // ── Rank Up Challenge v2 ──────────────────────────────────────────────────
  const rankUpShown = fileShownStore(path.join(app.getPath('userData'), 'rank-up-reminders.json'))
  const rankUp = new RankUpChallengeDesktop({
    isSignedIn: () => !!auth.getToken(),
    accountId: () => auth.getUser()?.id ?? null,
    get: async (p) => (await auth.getApi().get(p, { timeout: 10_000 })).data,
    post: async (p, body) => (await auth.getApi().post(p, body, { timeout: 10_000 })).data,
    remindersEnabled: () => settingsManager.get().rankUpReminders !== false,
    // Automated notifications are silent (index.ts notifySilent); dropped while a match records.
    notify: (title, body, onClick) => showAppNotification({ title, body, silent: true, onClick }),
    openPractice: () => {
      const w = BrowserWindow.getAllWindows().find(x => !x.isDestroyed())
      if (!w) return
      w.show()
      w.focus()
      w.webContents.send('app:navigate', '/training')
    },
    sendBenchmarkOutcome: (outcome) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('rank-up:benchmark-recorded', outcome)
      }
    },
    readShown: () => rankUpShown.read(),
    writeShown: (keys) => rankUpShown.write(keys),
    log: (msg) => log.warn(msg),
  })
  rankUpRef = rankUp
  ipcMain.handle('rank-up:state', () => rankUp.state())
  ipcMain.handle('rank-up:arm-benchmark', (_e, kind: unknown, scenario: unknown) => rankUp.arm(kind, scenario))
  ipcMain.handle('rank-up:disarm-benchmark', () => { rankUp.disarm(); return true })

  // ── Performance ───────────────────────────────────────────────────────────

  ipcMain.handle('performance:get-status', async () => {
    if (!performanceManager) return { boosted: false, powerPlan: 'Unknown', platform: process.platform }
    return performanceManager.getStatus()
  })

  ipcMain.handle('performance:boost', async () => {
    if (!performanceManager) return []
    const currentGame = gameDetector.currentGame() ?? undefined
    return performanceManager.boost(currentGame)
  })

  ipcMain.handle('performance:restore', async () => {
    if (!performanceManager) return []
    return performanceManager.restore()
  })

  ipcMain.handle('performance:diagnostics', async () => {
    if (!performanceManager) return null
    return performanceManager.getDiagnostics()
  })

  ipcMain.handle('performance:kill-process', async (_e, name: string) => {
    if (!performanceManager) return { name: `Kill ${name}`, success: false, message: 'Not available' }
    return performanceManager.killProcess(name)
  })

  ipcMain.handle('performance:get-pregame-kill-list', async () => {
    return settingsManager.get().pregameKillList ?? []
  })

  ipcMain.handle('performance:set-pregame-kill-list', async (_e, list: string[]) => {
    settingsManager.save({ pregameKillList: list })
    return list
  })

  // ── Aim Trainer ───────────────────────────────────────────────────────────

  // Runs that could not be uploaded are kept on disk and retried, so practice is never silently lost.
  // Runs the API refuses (or still unsent after a week) move to the unsaved file instead of being deleted.
  const trainerQueue = new TrainerSessionQueue({
    file: path.join(app.getPath('userData'), 'trainer-pending-sessions.json'),
    unsavedFile: path.join(app.getPath('userData'), 'trainer-unsaved-sessions.json'),
    post: (payload) => {
      const token = auth.getToken()
      if (!token) return Promise.reject(Object.assign(new Error('Signed out'), { status: 401 }))
      return apiPost(apiBase, '/api/training/sessions', JSON.stringify(payload), token)
    },
    hasToken: () => !!auth.getToken(),
    currentUserId: () => auth.getUser()?.id ?? null,
    notify: (outcome) => {
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed()) w.webContents.send('trainer:session-synced', outcome)
      }
      void rankUp.onRunSynced(outcome)
    },
    onChange: () => sendUploadStatus(),
    log,
  })
  // "N runs waiting to upload": sent only when the signed-in account's counts change.
  let lastUploadStatus = ''
  function sendUploadStatus(): void {
    const status = trainerQueue.uploadStatus()
    const key = JSON.stringify(status)
    if (key === lastUploadStatus) return
    lastUploadStatus = key
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.webContents.send('trainer:upload-status', status)
    }
  }
  void trainerQueue.flush()

  // The account that started each trainer launch owns its result, even if the login changes mid-run.
  // A run the trainer starts again from its end card (R) belongs to the account of the run it repeats.
  const launchOwners = new Map<number, number | null>()
  const setLaunchOwner = (launchId: number, owner: number | null) => {
    launchOwners.set(launchId, owner)
    if (launchOwners.size > 20) launchOwners.delete(launchOwners.keys().next().value as number)
  }
  trainerBridge?.setResultCallback((result, launch) => {
    trainerRunFinishedListener?.()
    sendOverlayData('overlay:trainer-result', result)
    void trainerQueue.flush() // earlier runs first, e.g. after signing back in
    const owner = launch && launchOwners.has(launch.launchId)
      ? launchOwners.get(launch.launchId) ?? null
      : auth.getUser()?.id ?? null
    // Kept while the trainer stays open: a run started again from its end card takes this owner.
    if (launch && !launch.keep_open) launchOwners.delete(launch.launchId)
    void trainerQueue.submit(buildTrainingSessionPayload(result, launch, { app_version: APP_VERSION, trainer_version: TRAINER_VERSION }), owner)
  })
  trainerBridge?.setRunStartedCallback((launch) => {
    const repeated = launch.repeat_of
    setLaunchOwner(launch.launchId, repeated !== undefined && launchOwners.has(repeated)
      ? launchOwners.get(repeated) ?? null
      : auth.getUser()?.id ?? null)
    const milestoneLaunchId = randomUUID()
    const owner = launchOwners.get(launch.launchId) ?? null
    trackDrillStarted(launch.game, launch.scenario, milestoneLaunchId, owner)
    trackDiscordPracticeTaskStart(auth, owner, launch.user_drill_id, milestoneLaunchId)
    trackPracticeAppointmentStart(auth, owner, launch.user_drill_id, milestoneLaunchId)
    sendOverlayData('overlay:trainer-started', {
      scenario: launch.scenario,
      difficulty: launch.difficulty,
      duration_seconds: launch.duration_seconds,
    })
  })

  ipcMain.handle('trainer:get-sync-status', (_e, scenario: unknown, completedAt: unknown) =>
    trainerQueue.outcomeFor(trainerRunKey(scenario, completedAt)))

  ipcMain.handle('trainer:get-upload-status', () => trainerQueue.uploadStatus())

  // Signed-in account's runs in the unsaved file (reason included), and the result screen's Retry for them.
  ipcMain.handle('trainer:get-unsaved-runs', () => trainerQueue.unsavedRuns())
  ipcMain.handle('trainer:retry-unsaved', (event) => {
    // Resends runs: only the app's own windows may ask.
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return 0
    return trainerQueue.retryUnsaved()
  })

  // Bot tier by rank (src/lib/bot-tier.ts): Valorant rank or CS2 Premier rating, or the player's own pick this session.
  const botTierRanks = new BotTierRanks({
    userId: () => auth.getUser()?.id ?? null,
    fetchRanks: async () => {
      const [profile, cs2] = await Promise.all([auth.fetchProfile(), auth.fetchCs2Profile()])
      return { valorantRank: profile?.latest_stats?.current_rank ?? null, cs2PremierRating: cs2?.valve_stats?.premier_rating ?? null }
    },
  })
  trainerBridge?.setBotTierChangedCallback((tier) => botTierRanks.setPlayerPick(tier))

  // A drill that ends without a result must clear the overlay's "in progress" card.
  trainerBridge?.setEndedCallback((ended) => {
    if (ended.reason !== 'completed') sendOverlayData('overlay:trainer-ended', ended)
  })

  // One launch path for Practice (IPC) and the main process (the warm-up offer when a game opens).
  async function launchDrill(config: Record<string, unknown>, opts: TrainerLaunchOptions = {}): Promise<{ ok: boolean; error?: string; launchId?: number }> {
    if (!trainerBridge) return { ok: false, error: 'Trainer not available' }
    try {
      const saved = settingsManager.get()
      const request = config ?? {}
      const tier = request.bot_tier === undefined ? await botTierRanks.forLaunch(saved.trainerMouse?.game) : {}
      const enrichedConfig = drillConfigFromRequest({ ...request, ...tier }, saved, TRAINER_VERSION, { keepOpen: opts.keepOpen !== false })
      const ownerAtLaunch = auth.getUser()?.id ?? null
      const milestoneLaunchId = randomUUID()
      // Before the await: a game-started during the launch must already see it.
      trainerLaunchGame = gameDetector.currentGame()
      await trainerBridge.launch(enrichedConfig, trainerSpawnOptions(saved.trainerMouse))
      const launchId = trainerBridge.lastLaunch?.launchId
      if (launchId != null) setLaunchOwner(launchId, ownerAtLaunch)
      trackDrillStarted(enrichedConfig.mouse_settings?.game, enrichedConfig.scenario, milestoneLaunchId, ownerAtLaunch)
      trackDiscordPracticeTaskStart(auth, ownerAtLaunch, enrichedConfig.user_drill_id, milestoneLaunchId)
      trackPracticeAppointmentStart(auth, ownerAtLaunch, enrichedConfig.user_drill_id, milestoneLaunchId)
      sendOverlayData('overlay:trainer-started', {
        scenario: enrichedConfig.scenario,
        difficulty: enrichedConfig.difficulty,
        duration_seconds: enrichedConfig.duration_seconds,
      })
      return { ok: true, launchId: trainerBridge.lastLaunch?.launchId }
    } catch (err: any) {
      log.error('[IPC] trainer:launch error:', err)
      // Plain text with one action; paths and developer steps stay in the log.
      return { ok: false, error: trainerLaunchErrorMessage(err) }
    }
  }
  launchTrainerDrillRef = launchDrill

  ipcMain.handle('trainer:launch', (_e, config: Record<string, unknown>) => launchDrill(config))

  ipcMain.handle('trainer:get-last-launch', () => trainerBridge?.lastLaunch ?? null)

  ipcMain.handle('trainer:kill', () => {
    trainerBridge?.kill()
    return { ok: true }
  })

  // Practice's reads. They throw when the API can't be reached; the single-part handlers below answer
  // null / [] then (unchanged), and trainer:get-practice-data reports "failed" apart from "empty".
  // Active drills only: `expired` rows (card #836) are listed apart and never count as active.
  const readDrillLists = async (game?: unknown) => splitDrillLists((await auth.getApi().get('/api/drills', drillReadConfig(game))).data)
  const trainerReads = {
    // Practice's own history read (no comparison filter); the trainer:get-history handler below is unchanged.
    history: async () => {
      const res = await auth.getApi().get('/api/training/sessions', { params: { limit: 50, ...historyTimeZoneParams() } })
      return res.data ?? null
    },
    plan: async (game?: unknown) => {
      const res = await auth.getApi().get('/api/training/plan', drillReadConfig(game))
      return res.data?.plan ?? null
    },
    drillLists: readDrillLists,
    drills: async (game?: unknown) => (await readDrillLists(game)).active,
    insights: async () => correlationInsightsFrom((await auth.getApi().get('/api/training/correlation')).data),
    benchmark: async () => (await auth.getApi().get('/api/training/benchmark')).data?.benchmark ?? null,
  }

  // Warm-up offer (warmup-prompt.ts): the same reads as Practice; a part that fails is null.
  loadWarmupDataRef = async (game: string) => {
    const part = <T>(name: string, p: Promise<T>) => p.catch((err: any) => {
      log.warn(`[Warmup] Failed to fetch ${name}:`, err?.message)
      return null
    })
    const [history, plan, drills] = await Promise.all([
      part('history', trainerReads.history().then(h => normalizeTrainingHistory(h))),
      part('plan', trainerReads.plan(game)),
      part('drills', trainerReads.drills(game)),
    ])
    return {
      history: history as import('../../../src/env').TrainingHistory | null,
      plan: plan as import('../../../src/env').SharedTrainingPlan | null,
      drills: Array.isArray(drills) ? drills as import('../../../src/env').CoachingDrill[] : null,
    }
  }

  ipcMain.handle('trainer:get-practice-data', async (_e, game?: unknown) => {
    if (!auth.getToken()) return null
    // One GET /api/drills for both lists.
    let lists: ReturnType<typeof trainerReads.drillLists> | null = null
    const drillLists = () => (lists ??= trainerReads.drillLists(game))
    return collectPracticeData({
      history: () => trainerReads.history(),
      plan: () => trainerReads.plan(game),
      drills: async () => (await drillLists()).active,
      expiredDrills: async () => (await drillLists()).expired,
      insights: () => trainerReads.insights(),
      benchmark: () => trainerReads.benchmark(),
    }, (part, err: any) => log.warn(`[Trainer] Failed to fetch practice ${part}:`, err?.message))
  })

  ipcMain.handle('trainer:get-history', async (_event, comparison?: import('../../../src/lib/training-result-metrics').TrainingComparisonRequest) => {
    const token = auth.getToken()
    if (!token) return null
    try {
      const res = await auth.getApi().get('/api/training/sessions', { params: { limit: 50, ...historyTimeZoneParams(), ...(comparison ? { scenario: comparison.scenario, difficulty: comparison.difficulty, duration_seconds: comparison.duration_seconds, scoring_version: comparison.scoring_version, before: comparison.before, ...(comparison.comparison_model ? { comparison_model: comparison.comparison_model } : {}) } : {}) } })
      // MySQL sends the API's DECIMAL columns as strings ("72.50"); every screen gets numbers.
      return normalizeTrainingHistory(res.data ?? null)
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch training history:', err?.message)
      return null
    }
  })

  // `game` (valorant / cs2 / deadlock / lol) asks for that game's plan; League answers plan: null.
  ipcMain.handle('trainer:get-plan', async (_e, game?: unknown) => {
    const token = auth.getToken()
    if (!token) return null
    try {
      return await trainerReads.plan(game)
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch shared training plan:', err?.message)
      return null
    }
  })

  ipcMain.handle('trainer:get-coaching-drills', async (_e, game?: unknown) => {
    const token = auth.getToken()
    if (!token) return []
    try {
      return await trainerReads.drills(game)
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch coaching drills:', err?.message)
      return []
    }
  })

  ipcMain.handle('trainer:get-drill-rulebook', async (_e, game?: unknown) => {
    const token = auth.getToken()
    if (!token) return null
    try {
      const res = await auth.getApi().get('/api/drills/rulebook', { ...drillReadConfig(undefined), params: { game: typeof game === 'string' ? game : 'valorant' } })
      const metrics = (res.data as { metrics?: unknown } | null)?.metrics
      return metrics && typeof metrics === 'object' ? metrics : null
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch drill rulebook:', err?.message)
      return null
    }
  })

  ipcMain.handle('trainer:get-drill-moments', async (_e, id: unknown) => {
    const token = auth.getToken()
    if (!token || typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) return null
    try {
      const res = await auth.getApi().get(`/api/drills/${id}/moments`, drillReadConfig(undefined))
      // A reply for the previous account must not reach the current renderer.
      return auth.getToken() === token ? res.data : null
    } catch {
      return null
    }
  })

  ipcMain.handle('trainer:dismiss-coaching-drill', async (_e, id: unknown) => {
    const result = await dismissCoachingDrill(auth.getApi(), auth.getToken(), id)
    if (!result.ok) log.warn('[Trainer] Failed to dismiss coaching drill:', id, result.error)
    return result
  })

  ipcMain.handle('trainer:remove-run', async (_e, id: unknown) => {
    const result = await removeTrainingRun(auth.getApi(), auth.getToken(), id)
    if (!result.ok) log.warn('[Trainer] Failed to remove run:', id)
    return result
  })

  ipcMain.handle('trainer:get-correlation', async () => {
    const token = auth.getToken()
    if (!token) return []
    try {
      return await trainerReads.insights()
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch correlation insights:', err?.message)
      return []
    }
  })

  ipcMain.handle('trainer:get-benchmark', async () => {
    const token = auth.getToken()
    if (!token) return null
    try {
      return await trainerReads.benchmark()
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch benchmark:', err?.message)
      return null
    }
  })

  ipcMain.handle('trainer:get-leaderboard', async (_e, scenario: string, period = 'week', difficulty = 'medium', durationSeconds = 60, scoringVersion?: unknown) => {
    const token = auth.getToken()
    if (!token) return []
    try {
      const res = await auth.getApi().get('/api/leaderboard/trainer', {
        params: { scenario, period, difficulty, duration_seconds: durationSeconds, limit: 50,
          ...(Number.isInteger(scoringVersion) ? { scoring_version: scoringVersion } : {}) },
      })
      return Array.isArray(res.data?.leaderboard) ? res.data.leaderboard : []
    } catch (err: any) {
      log.warn('[Trainer] Failed to fetch leaderboard:', err?.message)
      return []
    }
  })

  // Leaderboard visibility (all boards): the account's privacy setting, read and changed in the app.
  ipcMain.handle('trainer:get-leaderboard-visibility', async () => {
    if (!auth.getToken()) return { ok: false, error: 'Sign in to change this.' }
    try {
      const res = await auth.getApi().get('/api/profile/privacy')
      return { ok: true, visible: res.data?.leaderboard_opt_in !== false }
    } catch (err: any) {
      log.warn('[Trainer] Failed to read leaderboard visibility:', err?.message)
      return { ok: false, error: 'Couldn’t check your leaderboard setting.' }
    }
  })
  ipcMain.handle('trainer:set-leaderboard-visibility', async (_e, visible: unknown) => {
    if (typeof visible !== 'boolean') return { ok: false, error: 'Invalid setting.' }
    if (!auth.getToken()) return { ok: false, error: 'Sign in to change this.' }
    try {
      const res = await auth.getApi().put('/api/profile/privacy', { leaderboard_opt_in: visible })
      return { ok: true, visible: res.data?.leaderboard_opt_in !== false }
    } catch (err: any) {
      log.warn('[Trainer] Failed to change leaderboard visibility:', err?.message)
      return { ok: false, error: 'Couldn’t save that. Try again.' }
    }
  })

  // ── Deadlock replays ──────────────────────────────────────────────────────

  ipcMain.handle('deadlock:list-replays', async () => {
    const { resolveDeadlockReplayDirs } = await import('../deadlock-paths')
    const dirs = await resolveDeadlockReplayDirs()
    const seen = new Set<string>()
    const files: Array<{ name: string; path: string; sizeBytes: number; modifiedAt: number }> = []

    for (const dir of dirs) {
      const listed = listRecentDemosInDir(dir, 20)
      for (const f of listed.files) {
        if (seen.has(f.path)) continue
        seen.add(f.path)
        files.push(f)
      }
    }

    files.sort((a, b) => b.modifiedAt - a.modifiedAt)
    const primaryDir = dirs.find((d) => fs.existsSync(d)) ?? dirs[0] ?? ''
    return { files: files.slice(0, 20), dir: primaryDir, exists: dirs.some((d) => fs.existsSync(d)) }
  })

  ipcMain.handle('deadlock:open-replays-folder', async () => {
    const { resolveDeadlockReplayDirs } = await import('../deadlock-paths')
    const dirs = await resolveDeadlockReplayDirs()
    const dir = dirs.find((d) => fs.existsSync(d)) ?? dirs[0]
    if (dir && fs.existsSync(dir)) {
      return openPathSafe(dir)
    }
    return { ok: false, error: 'Deadlock replays folder not found' }
  })

  ipcMain.handle('deadlock:open-analyze', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/deadlock/analyze`, getFrontendBaseUrl())
  })

  ipcMain.handle('deadlock:open-results', (_event, jobId: unknown) => {
    if (typeof jobId !== 'string' || jobId === 'undefined' || !/^[A-Za-z0-9-]{8,64}$/.test(jobId)) {
      return { ok: false }
    }
    return openUpforgeLink(`${getFrontendBaseUrl()}/deadlock/results/${jobId}`, getFrontendBaseUrl())
  })

  ipcMain.handle('deadlock:open-dashboard', () => {
    return openExternalSafe(`${getFrontendBaseUrl()}/deadlock`)
  })

  ipcMain.handle('deadlock:open-connect-steam', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/profile?tab=games`, getFrontendBaseUrl())
  })

  ipcMain.handle('deadlock:get-analyses', async (_event, limit = 10) => {
    return auth.fetchDeadlockAnalyses(limit)
  })

  // Full replay review (souls curve, items, abilities, Mid Boss, lobby, kill events) for the v3
  // desktop view, so players don't have to leave the app. Read-only GET of the user's own analysis.
  ipcMain.handle('deadlock:get-analysis-detail', async (_event, jobId: unknown) => {
    if (typeof jobId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(jobId)) return { ok: false as const, error: 'invalid_job' }
    if (!auth.getToken()) return { ok: false as const, error: 'not_authenticated' }
    try {
      const res = await auth.getApi().get(`/api/deadlock/demo/${encodeURIComponent(jobId)}`)
      if (res.status === 202) return { ok: false as const, error: 'not_ready', status: res.data?.status ?? null }
      return { ok: true as const, detail: res.data ?? null }
    } catch (err: unknown) {
      const status = (err as { status?: number; response?: { status?: number } })?.status
        ?? (err as { response?: { status?: number } })?.response?.status
      return { ok: false as const, error: status === 404 ? 'not_found' : 'fetch_failed' }
    }
  })

  ipcMain.handle('deadlock:search-players', async (_event, query: string) => {
    return auth.searchDeadlockPlayers(query)
  })

  ipcMain.handle('deadlock:lookup-player', async (_event, accountId: number) => {
    return auth.lookupDeadlockPlayer(accountId)
  })

  ipcMain.handle('deadlock:connect-account', async (_event, accountId: number) => {
    return auth.connectDeadlockAccount(accountId)
  })

  ipcMain.handle('deadlock:upload-demo', async (event, demoPath: string) => {
    const sender = event.sender
    const senderWindow = BrowserWindow.fromWebContents(sender)
    const senderUrl = event.senderFrame?.url
    if (!senderWindow || senderWindow.isDestroyed() || !senderUrl || !isTrustedRendererUrl(senderUrl)) {
      return { ok: false as const, error: 'Untrusted upload request' }
    }
    const validated = validateReplayUploadPath(demoPath, await resolveDeadlockReplayDirs())
    if (!validated.ok) {
      return { ok: false as const, error: validated.error }
    }
    try {
      const user = auth.getUser()
      const steamId = user?.deadlock_account_id != null
        ? String(BigInt(user.deadlock_account_id) + BigInt('76561197960265728'))
        : null
      const uploader = new SourceReplayUploader(auth)
      const { jobId } = await uploader.upload({
        game: 'deadlock',
        demoPath: validated.path,
        steamId,
        onProgress: (pct) => {
          try { sender.send('deadlock:upload-progress', { demoPath: validated.path, pct }) } catch { /* ignore */ }
        },
      })
      return { ok: true as const, jobId }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      log.warn('[Deadlock] upload-demo failed:', msg)
      return { ok: false as const, error: msg }
    }
  })

  ipcMain.handle('deadlock:get-detection-status', () => getDeadlockDetectionStatus())

  ipcMain.handle('deadlock:ensure-condebug', async () => ensureDeadlockSteamLaunchOptions())

  ipcMain.handle('deadlock:get-stats', async (_event, opts?: { fresh?: boolean }) => {
    if (!auth.getToken()) {
      return { stats: null, linked: false, error: 'not_authenticated' as const }
    }
    try {
      // Refresh cached user so link state matches web (user may have connected on upforge.gg).
      await auth.fetchUser().catch(() => null)
      const res = await auth.getApi().get('/api/deadlock/stats', {
        params: opts?.fresh ? { fresh: 1 } : undefined,
      })
      return { stats: res.data ?? null, linked: true, error: null }
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status
      if (status === 404) {
        return { stats: null, linked: false, error: null }
      }
      log.warn('[Deadlock] get-stats failed:', (err as Error)?.message)
      const linked = !!auth.getUser()?.deadlock_account_id
      return { stats: null, linked, error: 'fetch_failed' as const }
    }
  })

  // ── CS2 ───────────────────────────────────────────────────────────────────

  ipcMain.handle('cs2:detect-demo-dir', async () => {
    const { getCs2CsgoRoot, getCs2PreferredOpenFolder } = await import('../cs2-demo-dirs')
    const custom = settingsManager.get().cs2DemoDir
    const root = await getCs2CsgoRoot(custom)
    const dir = await getCs2PreferredOpenFolder(custom)
    return { dir, root }
  })

  ipcMain.handle('cs2:list-demos', async () => {
    const { listRecentCS2Demos } = await import('../cs2-demo-finder')
    const demoDir = settingsManager.get().cs2DemoDir
    return listRecentCS2Demos(demoDir)
  })

  ipcMain.handle('cs2:open-demos-folder', async () => {
    const { getCs2PreferredOpenFolder } = await import('../cs2-demo-dirs')
    const custom = settingsManager.get().cs2DemoDir
    const dir = await getCs2PreferredOpenFolder(custom)
    if (dir && fs.existsSync(dir)) {
      return openPathSafe(dir)
    }
    return { ok: false, error: 'CS2 demo folder not found' }
  })

  ipcMain.handle('cs2:open-analyze', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/cs2/analyze`, getFrontendBaseUrl())
  })

  ipcMain.handle('cs2:open-dashboard', () => {
    return openExternalSafe(`${getFrontendBaseUrl()}/cs2`)
  })

  ipcMain.handle('cs2:open-connect-faceit', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/profile?tab=games`, getFrontendBaseUrl())
  })

  ipcMain.handle('cs2:connect-faceit', async (_event, nickname: string) => {
    return auth.connectCs2Faceit(nickname)
  })

  // Round 7 (CS2): one analysed demo for the in-app result view. Read-only.
  ipcMain.handle('cs2:get-analysis-detail', async (_event, jobId: unknown) => {
    if (typeof jobId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(jobId)) return { ok: false as const, error: 'invalid_job' }
    if (!auth.getToken()) return { ok: false as const, error: 'not_authenticated' }
    try {
      const res = await auth.getApi().get(`/api/cs2/analyses/${encodeURIComponent(jobId)}`)
      return { ok: true as const, analysis: res.data?.analysis ?? null, source: res.data?.source ?? null }
    } catch (err: unknown) {
      const status = (err as { status?: number; response?: { status?: number } })?.status
        ?? (err as { response?: { status?: number } })?.response?.status
      return { ok: false as const, error: status === 404 ? 'not_found' : 'fetch_failed' }
    }
  })

  ipcMain.handle('cs2:get-analyses', async (_event, limit = 10) => {
    return auth.fetchCs2Analyses(limit)
  })

  ipcMain.handle('cs2:get-profile', async () => {
    return auth.fetchCs2Profile()
  })

  ipcMain.handle('cs2:sync-identity', async (_event, steamDisplayName: string) => {
    await auth.syncCs2Identity(steamDisplayName)
    return { ok: true }
  })

  ipcMain.handle('cs2:get-faceit-connection', async () => {
    try {
      const api = auth.getApi()
      if (!api) return { connected: false }
      const res = await api.get('/api/cs2/faceit/connection')
      const user = auth.getUser()
      const hasAutoSync = !!user?.is_admin
        || user?.tier === 'admin'
        || user?.tier === 'pro'
        || user?.cs2_tier === 'cs2_pro'
      return {
        connected: !!res.data?.connected,
        nickname: res.data?.nickname ?? undefined,
        elo: res.data?.elo ?? null,
        level: res.data?.level ?? null,
        synced_at: res.data?.synced_at ?? null,
        has_auto_sync: hasAutoSync,
      }
    } catch (err: unknown) {
      log.warn('[CS2] get-faceit-connection failed:', (err as Error)?.message)
      throw err
    }
  })

  // ── League of Legends ─────────────────────────────────────────────────────

  ipcMain.handle('lol:get-analyses', async (_event, limit = 10) => {
    return auth.fetchLolAnalyses(limit)
  })

  ipcMain.handle('lol:get-recent-matches', async () => {
    return auth.fetchLolRecentMatches()
  })

  ipcMain.handle('lol:get-recent-matches-result', async () => auth.fetchLolRecentMatchesResult())

  ipcMain.handle('lol:get-rank', () => auth.fetchLolRank())
  // League accounts (main + alts). Changes come only from the app's own windows.
  ipcMain.handle('lol:list-accounts', () => auth.listLolAccounts())
  ipcMain.handle('lol:add-account', (event, input: { riot_name: string; riot_tag: string; platform: string }) => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    return auth.addLolAccount(input)
  })
  ipcMain.handle('lol:set-main-account', (event, id: number) => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    return auth.setMainLolAccount(Number(id))
  })
  ipcMain.handle('lol:remove-account', (event, id: number) => {
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    return auth.removeLolAccount(Number(id))
  })
  ipcMain.handle('lol:get-focus', () => auth.fetchLolFocus())
  ipcMain.handle('lol:get-analysis', (_event, id: number) => auth.fetchLolAnalysis(Number(id)))
  ipcMain.handle('lol:analyze-match', (event, matchId: string) => {
    // Spends an analysis: only the app's own windows may ask.
    if (!event.senderFrame || !isTrustedRendererUrl(event.senderFrame.url)) return { ok: false, error: 'Untrusted request' }
    return auth.analyzeLolMatch(String(matchId))
  })
  ipcMain.handle('lol:open-analyze', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/lol/analyze`, getFrontendBaseUrl())
  })

  ipcMain.handle('lol:open-history', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/lol/history`, getFrontendBaseUrl())
  })

  ipcMain.handle('lol:open-results', (_event, analysisId: number | string) => {
    // Desktop LoL coaching rows live in analysis_logs, not lol_analyses.
    return openUpforgeLink(`${getFrontendBaseUrl()}/lol/results/${analysisId}`, getFrontendBaseUrl())
  })

  ipcMain.handle('lol:open-connect-riot', () => {
    return openUpforgeLink(`${getFrontendBaseUrl()}/profile?tab=games`, getFrontendBaseUrl())
  })

  // ── ForgeRank ─────────────────────────────────────────────────────────────

  ipcMain.handle('forge-rank:prestige', async () => {
    try {
      const api = auth.getApi()
      if (!api) return { success: false }
      const res = await api.post('/api/forge-rank/prestige')
      return res.data
    } catch {
      return { success: false }
    }
  })
}
