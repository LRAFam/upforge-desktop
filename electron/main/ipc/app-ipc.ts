import { setupProductUsageHandlers, trackUsageAction } from './product-usage-ipc'
import { APP_VERSION } from '../app-version'
import { PRODUCT_ACTIVITY_GAMES, trackProductActivity } from '../product-activity'
/**
 * app-ipc.ts
 * IPC handlers for app state, settings, storage, dialog, dev tools, updater, and window controls.
 */

import { IpcMain, BrowserWindow, app, clipboard, dialog, shell, screen } from 'electron'
import { is } from '@electron-toolkit/utils'
import { autoUpdater } from 'electron-updater'
import log from 'electron-log'
import { getUpdateState, installUpdate } from '../updater'
import { AuthManager } from '../auth-manager'
import type { MatchRecorder } from '../match-recorder'
import { GameDetector } from '../game-detector'
import { SettingsManager } from '../settings-manager'
import { defaultScanRoots, scanGameSettings } from '../game-settings-scan'
import type { OBSRecorder } from '../obs-recorder'
import { buildRecorderConfig } from '../obs-output-settings'
import { hasProAccess } from '../subscription'
import { shouldSyncPrimaryGame } from '../primary-game-sync'
import { loginItemUpdates } from '../login-item'
import { getActiveUserId } from '../user-session'
import { resolveRecordingSavePath, recordingSavePathProblem } from '../user-data-paths'
import { prepareRecordingDirectory } from '../recording-save-safety'
import { openPathSafe } from '../shell-open'
import { trackMatchReportOpened, trackMatchReportVideoClicked, trackOnboardingComplete, trackReportOpened, trackUpgradeClicked, trackFunnelEvent } from '../funnel-events'
import { startCheckout, type CheckoutIntent } from '../billing-checkout'
import { createCheckoutFocusRefresh, setBillingTripArm } from '../checkout-focus-refresh'
import { createCheckoutPaidWatch, planBecamePaid, planName } from '../checkout-paid-watch'
import { getFrontendBaseUrl } from '../api-base'
import { applyLayoutForRoute } from '../window-layouts'
import { isInGameOverlayEnabled } from '../in-game-overlay'
import { closeWebShell, openWebShell } from '../web-shell'
import { getRecordedModesForGame } from '../recorded-modes-filter'
import { isTrustedExternalUrl, isTrustedRendererUrl } from '../renderer-trust'

export function setupAppHandlers(
  ipcMain: IpcMain,
  auth: AuthManager,
  getActiveRecorder: () => MatchRecorder,
  gameDetector: GameDetector,
  settingsManager: SettingsManager,
  openPostGameFn?: () => void,
  getFFmpegOk?: () => boolean,
  getWaitingForMatch?: () => boolean,
  getActivityLog?: () => { time: number; message: string; game?: string }[],
  showClipsFn?: () => void,
  focusNavigateFn?: (target: string | { path: string; query?: Record<string, string> }) => void,
  getRecordingBackend?: () => 'obs',
  getCurrentQueueMode?: () => string | null,
  getObsConnected?: () => boolean,
  getValorantClientOpen?: () => boolean,
  obsRecorder?: OBSRecorder,
  onSettingsSaved?: (settings: ReturnType<SettingsManager['get']>) => void,
): void {
  setupProductUsageHandlers(ipcMain, auth)

  // ── App state ─────────────────────────────────────────────────────────────

  ipcMain.handle('app:get-status', () => {
    const settings = settingsManager.get()
    const recorder = getActiveRecorder()
    const recording = recorder.isActivelyRecording()
    return {
      recording,
      recordingStartedAt: recorder.getRecordingStartedAt(),
      currentGame: gameDetector.currentGame(),
      waitingForMatch: getWaitingForMatch ? getWaitingForMatch() : false,
      authenticated: auth.isAuthenticated(),
      user: auth.getUser(),
      platform: process.platform,
      isDev: is.dev,
      version: APP_VERSION,
      firstRun: settings.firstRun,
      ffmpegOk: getFFmpegOk ? getFFmpegOk() : true,
      obsConnected: getObsConnected ? getObsConnected() : false,
      valorantClientOpen: getValorantClientOpen ? getValorantClientOpen() : false,
      recordedModes: getRecordedModesForGame(
        settings.recordedModesByGame,
        settings.primaryGame ?? 'valorant',
        settings.recordedModes,
      ),
      recordingBackend: getRecordingBackend ? getRecordingBackend() : 'obs',
      currentQueueMode: recording && getCurrentQueueMode ? getCurrentQueueMode() : null,
      inGameOverlayEnabled: isInGameOverlayEnabled(),
    }
  })

  ipcMain.handle('product-activity:watched', (event, payload: unknown) => {
    if (!isTrustedRendererUrl(event.senderFrame?.url ?? '')) return { ok: false }
    if (typeof payload !== 'object' || payload === null) return { ok: false }
    const { kind, game } = payload as { kind?: unknown; game?: unknown }
    if (kind !== 'clip_watched' && kind !== 'replay_watched') return { ok: false }
    if (typeof game !== 'string' || !PRODUCT_ACTIVITY_GAMES.includes(game as typeof PRODUCT_ACTIVITY_GAMES[number])) return { ok: false }
    trackProductActivity(kind, game)
    trackUsageAction(event.sender.id, kind === 'clip_watched' ? 'clips' : 'report')
    return { ok: true }
  })

  ipcMain.handle('funnel:track-report-opened', (_e, props?: Record<string, unknown>) => {
    if (!isTrustedRendererUrl(_e.senderFrame?.url ?? '')) return { ok: false }
    trackUsageAction(_e.sender.id, 'report')
    trackReportOpened(props)
    return { ok: true as const }
  })

  // Free match report (data): its own events, so `report_opened` keeps meaning the video coaching report.
  ipcMain.handle('funnel:track-match-report', (_e, kind: unknown, props?: Record<string, unknown>) => {
    if (!isTrustedRendererUrl(_e.senderFrame?.url ?? '')) return { ok: false }
    if (kind === 'opened') {
      trackUsageAction(_e.sender.id, 'report')
      trackMatchReportOpened(props)
    } else if (kind === 'video_clicked') trackMatchReportVideoClicked(props)
    else return { ok: false }
    return { ok: true as const }
  })

  ipcMain.handle('app:get-activity-log', () => {
    return getActivityLog ? getActivityLog() : []
  })

  ipcMain.handle('app:show-clips', () => {
    showClipsFn?.()
    return { ok: true }
  })

  ipcMain.handle(
    'app:focus-navigate',
    (_e, target: string | { path: string; query?: Record<string, string> }) => {
      focusNavigateFn?.(target)
      return { ok: true }
    },
  )

  ipcMain.handle('app:open-url', async (event, { url }: { url: string }) => {
    const senderWindow = BrowserWindow.fromWebContents(event.sender)
    const senderUrl = event.senderFrame?.url
    if (
      !senderWindow
      || senderWindow.isDestroyed()
      || !senderUrl
      || !isTrustedRendererUrl(senderUrl)
      || !isTrustedExternalUrl(url)
    ) {
      return { ok: false, error: 'Untrusted external URL request' }
    }
    await shell.openExternal(url)
    return { ok: true }
  })

  ipcMain.handle('app:open-web-shell', async (e, { path }: { path: string }) => {
    try {
      const parent = BrowserWindow.fromWebContents(e.sender)
      return await openWebShell(auth, path, parent)
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  })

  // After checkout opens in the browser, refresh the user + usage when the app regains focus (10 min).
  let checkoutOwner: number | null = null
  const checkoutRefresh = createCheckoutFocusRefresh(async () => {
    if (!auth.isAuthenticated() || auth.getUser()?.id !== checkoutOwner) return checkoutRefresh.cancel()
    const user = await auth.fetchUser()
    if (!user || user.id !== checkoutOwner) return
    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('account:billing-refreshed', user)
    })
  })
  app.on('browser-window-focus', () => checkoutRefresh.onFocus())
  /** Any browser payment trip for the signed-in player: refresh on the next return to the app. */
  function armCheckoutRefresh(): void {
    if (!auth.isAuthenticated()) return
    checkoutOwner = auth.getUser()?.id ?? null
    checkoutRefresh.checkoutStarted()
  }
  setBillingTripArm(armCheckoutRefresh)

  // Plan checkout open in the browser: check the plan every 5 s (max 15 min). When it lands, bring the
  // app back to the front and tell the renderer, which returns to the screen the player paid from.
  let paidWatchStartTier: string | null = null
  let paidWatchWindow: BrowserWindow | null = null
  const paidWatch = createCheckoutPaidWatch({
    checkPaid: async () => {
      if (!auth.isAuthenticated() || auth.getUser()?.id !== checkoutOwner) return null
      const user = await auth.fetchUser()
      if (!user || user.id !== checkoutOwner) return null
      return planBecamePaid(paidWatchStartTier, user.tier)
    },
    onPaid: () => {
      const win = paidWatchWindow
      paidWatchWindow = null
      announcePlanChanged(win)
    },
  })
  /** New plan on the account: every window refreshes the profile; `win` shows what unlocked. */
  function announcePlanChanged(target: BrowserWindow | null): void {
    const user = auth.getUser()
    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('account:billing-refreshed', user)
    })
    const win = target && !target.isDestroyed() ? target : null
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.webContents.send('checkout:completed', { plan: planName(user?.tier) })
  }
  app.on('before-quit', () => paidWatch.stop())
  ipcMain.handle('billing:checkout-check-now', () => {
    paidWatch.checkNow()
    return { ok: true }
  })

  // Upgrade buttons: Stripe checkout for the logged-in user, or the logged-in pricing page.
  ipcMain.handle('billing:start-checkout', async (e, { intent, source, via }: { intent: CheckoutIntent; source: string; via?: unknown }) => {
    const parent = BrowserWindow.fromWebContents(e.sender)
    const safeSource = typeof source === 'string' ? source.slice(0, 40) : 'unknown'
    const result = await startCheckout(intent, safeSource, {
      post: auth.isAuthenticated()
        ? async (path, body) => {
            const res = await auth.getApi().post(path, body, { validateStatus: () => true })
            return { status: res.status, data: res.data }
          }
        : null,
      get: auth.isAuthenticated()
        ? async path => {
            const res = await auth.getApi().get(path, { validateStatus: () => true })
            return { status: res.status, data: res.data }
          }
        : null,
      stepUpDialog: {
        confirm: async text => {
          const opts = { type: 'question' as const, title: text.title, message: text.message, detail: text.detail,
            buttons: [text.confirmLabel, text.cancelLabel], defaultId: 0, cancelId: 1, noLink: true }
          const { response } = parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts)
          return response === 0
        },
        failed: async message => {
          const opts = { type: 'warning' as const, title: 'Plan not changed', message: 'Your plan was not changed', detail: message, buttons: ['OK'] }
          if (parent) await dialog.showMessageBox(parent, opts)
          else await dialog.showMessageBox(opts)
        },
      },
      onPlanChanged: async () => {
        await auth.fetchUser().catch(() => null)
        announcePlanChanged(parent)
      },
      openExternal: url => shell.openExternal(url),
      openWebPath: async path => {
        const opened = await openWebShell(auth, path, parent).catch(() => ({ ok: false }))
        if (!opened.ok) await shell.openExternal(`${getFrontendBaseUrl().replace(/\/$/, '')}${path}`)
      },
      trackUpgradeClicked,
      trackPlanSelected: (src, tier) => { void trackFunnelEvent('upgrade_plan_selected', { source: src, tier }) },
    }, { via: via === 'sheet' ? 'sheet' : undefined })
    if (result.ok && auth.isAuthenticated()) {
      armCheckoutRefresh()
      if (intent.kind === 'plan' && result.opened === 'stripe') {
        paidWatchStartTier = auth.getUser()?.tier ?? null
        paidWatchWindow = parent
        paidWatch.start()
      }
    }
    return result
  })

  ipcMain.handle('web-shell:close', () => {
    closeWebShell()
    return { ok: true }
  })

  ipcMain.handle('app:refresh-dashboard', () => {
    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('dashboard:refresh')
    })
    return { ok: true }
  })

  // ── Settings ──────────────────────────────────────────────────────────────

  ipcMain.handle('settings:get', () => {
    const allowCreator = hasProAccess(auth.getUser())
    const current = settingsManager.get()
    const settings = current.recordingPreset === 'creator' && !allowCreator
      ? settingsManager.save({ recordingPreset: 'coaching' }, { allowCreator: false })
      : current
    return {
      ...settings,
      effectiveSavePath: resolveRecordingSavePath(settings.savePath, getActiveUserId()),
      recordingPathWarning: recordingSavePathProblem(settings.savePath, getActiveUserId()),
    }
  })

  // Settings › Trainer › Import from your game: reads the player's own settings files, read-only, parsed numbers only.
  ipcMain.handle('settings:scan-game-imports', async () => scanGameSettings(await defaultScanRoots()))

  ipcMain.handle('settings:save', (_e, partial: Record<string, unknown>) => {
    const prev = settingsManager.get()
    if (typeof partial.savePath === 'string' && partial.savePath !== prev.savePath) {
      const problem = recordingSavePathProblem(partial.savePath, getActiveUserId())
      if (problem) throw new Error(problem)
      prepareRecordingDirectory(resolveRecordingSavePath(partial.savePath, getActiveUserId()))
    }
    const allowCreator = hasProAccess(auth.getUser())
    const wantsCreator = partial.recordingPreset === 'creator'
    const result = settingsManager.save(partial as Partial<import('../settings-manager').AppSettings>, { allowCreator })
    if ('launchOnStartup' in partial && partial.launchOnStartup !== prev.launchOnStartup) {
      for (const update of loginItemUpdates(!!partial.launchOnStartup, process.platform)) app.setLoginItemSettings(update)
    }
    if (obsRecorder?.isConnected()) {
      void obsRecorder.applyRecordingSettings(buildRecorderConfig(result, allowCreator, getActiveUserId())).then(() => {
        BrowserWindow.getAllWindows().forEach(w => {
          if (!w.isDestroyed()) w.webContents.send('obs:status', obsRecorder.getOBSStatus())
        })
      })
    }
    BrowserWindow.getAllWindows().forEach(w => {
      if (!w.isDestroyed()) w.webContents.send('settings:changed', result)
    })
    onSettingsSaved?.(result)
    if ('primaryGame' in partial && partial.primaryGame !== prev.primaryGame && auth.isAuthenticated()) {
      const game = String(partial.primaryGame)
      // Dev builds run against the real account: switching games while testing must not change the
      // account's primary game on upforge.gg. Set UPFORGE_SYNC_PRIMARY_GAME=1 to test the sync itself.
      if (shouldSyncPrimaryGame(is.dev, process.env['UPFORGE_SYNC_PRIMARY_GAME'])) void auth.syncPrimaryGameToApi(game)
      else log.info(`[Settings] Dev build: primary game ${game} kept local (not synced to the account)`)
    }
    if (partial.onboardingComplete === true && !prev.onboardingComplete) {
      trackOnboardingComplete(typeof partial.onboardingRecordingVerified === 'boolean'
        ? partial.onboardingRecordingVerified : undefined, result.launchOnStartup)
    }
    if ('cs2SteamName' in partial && partial.cs2SteamName !== prev.cs2SteamName && auth.isAuthenticated()) {
      void auth.syncCs2Identity(String(partial.cs2SteamName ?? ''))
    }
    return {
      ...result,
      effectiveSavePath: resolveRecordingSavePath(result.savePath, getActiveUserId()),
      recordingPathWarning: recordingSavePathProblem(result.savePath, getActiveUserId()),
      creatorPresetRequiresPro: wantsCreator && !allowCreator,
    }
  })

  ipcMain.handle('settings:mark-first-run-done', async () => {
    trackOnboardingComplete()
    return settingsManager.save({ firstRun: false, onboardingComplete: true })
  })

  // ── Storage (usage/open-folder handlers live in index.ts where recordingsStore is available) ──

  ipcMain.handle('storage:open-folder', async () => {
    const settings = settingsManager.get()
    return openPathSafe(resolveRecordingSavePath(settings.savePath, getActiveUserId()), {
      createIfMissing: true,
    })
  })

  // ── Dialog ────────────────────────────────────────────────────────────────

  ipcMain.handle('dialog:open-directory', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const result = await dialog.showOpenDialog(win!, { properties: ['openDirectory'] })
    return result.canceled ? null : result.filePaths[0]
  })

  // ── Dev ───────────────────────────────────────────────────────────────────

  ipcMain.handle('dev:simulate-game', (_e, { game: gameName, durationMs } = {}) => {
    if (process.platform === 'win32' && !is.dev) return { error: 'Simulate not available on Windows production' }
    gameDetector.simulateGame(gameName ?? 'valorant', durationMs ?? 10000)
    return { ok: true }
  })

  // ── Updater ───────────────────────────────────────────────────────────────

  ipcMain.handle('updater:check', async () => {
    if (is.dev) return { status: 'dev', message: 'Updates disabled in dev mode' }
    try {
      const result = await autoUpdater.checkForUpdates()
      if (!result) return { status: 'up-to-date', message: 'You\'re on the latest version' }
      const newVersion = result.updateInfo?.version
      if (newVersion && newVersion !== APP_VERSION) {
        return { status: 'available', message: `v${newVersion} is downloading...` }
      }
      return { status: 'up-to-date', message: 'You\'re on the latest version' }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      log.error('[Updater] checkForUpdates failed:', msg)
      if (msg.includes('404') || msg.includes('not found')) {
        return { status: 'error', message: 'No update metadata found — release may still be building' }
      }
      if (msg.includes('ENOTFOUND') || msg.includes('ECONNREFUSED') || msg.includes('network')) {
        return { status: 'error', message: 'No internet connection' }
      }
      return { status: 'error', message: `Update check failed: ${msg}` }
    }
  })

  ipcMain.handle('updater:getState', () => getUpdateState())

  ipcMain.handle('updater:install', () => {
    if (is.dev) return
    installUpdate()
  })

  // ── Window controls (frameless window) ───────────────────────────────────

  ipcMain.handle('window:minimize', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    win?.minimize()
  })

  ipcMain.handle('window:close', (e) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    win?.hide()
  })

  // navigator.clipboard refuses when the window lost focus (e.g. during a share upload).
  ipcMain.handle('window:copy-text', (_e, text: unknown) => {
    if (typeof text !== 'string' || text.length === 0 || text.length > 10_000) return false
    clipboard.writeText(text)
    return true
  })

  ipcMain.handle('window:open-post-game', () => {
    if (openPostGameFn) openPostGameFn()
  })

  ipcMain.handle('window:apply-layout', (e, routePath: string) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return { ok: false }
    applyLayoutForRoute(win, typeof routePath === 'string' ? routePath : '/dashboard')
    return { ok: true }
  })

  /** Resize the calling window to fit compact post-game content (title bar is added automatically). */
  ipcMain.handle('window:set-content-height', (e, contentHeight: number) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win || win.isDestroyed()) return
    const bounds = win.getBounds()
    const workArea = screen.getDisplayMatching(bounds).workArea
    const titleBarPx = 44
    const desiredHeight = Math.min(
      workArea.height - 32,
      380,
      Math.max(240, Math.round(Number(contentHeight) + titleBarPx)),
    )
    if (Math.abs(bounds.height - desiredHeight) < 6) return
    win.setBounds({
      x: bounds.x,
      y: workArea.y + workArea.height - desiredHeight - 20,
      width: bounds.width,
      height: desiredHeight,
    })
  })
}
