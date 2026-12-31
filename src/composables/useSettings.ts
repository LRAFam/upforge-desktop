import { normalizeClipLengthSeconds } from '../lib/clip-length'
import { openUpgrade as startUpgrade } from '../lib/upgrade'
import { CleanupScope } from '../lib/cleanup-scope'
import { ref, computed, reactive, inject, provide, onMounted, onUnmounted, toRaw, watch, type InjectionKey } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import type { AppSettings } from '../env.d.ts'
import { PRIMARY_GAMES, type PrimaryGame } from '../lib/games'
import {
  SETTINGS_CATEGORY_META,
  resolveSettingsCategory,
  resolveSettingsSection,
  type SettingsCategoryId,
  type SettingsSectionId,
} from '../lib/settings-nav'
import { getTierBadgeClass, getTierBadgeLabel, formatGameMode } from '../lib/valorant'
import { hasProAccess as proAccessForUser } from '../lib/subscription'
import { BADGE_PREVIEW_ITEMS, getBadgeIconUrl, getSubscriptionIconUrl } from '../lib/rank-assets'
import { isPaymentPastDue, openManagePlan } from '../lib/billing'
import { uiV3 } from '../lib/ui-v3'
import { readArchiveQuota } from '../lib/archive-retention-hint'
import { usePrimaryGame } from './usePrimaryGame'
import { cs2AccountHint, cs2SteamNameToShow, followSelectedGame } from '../components/settings/settings-game'
import { isTrainerGame, switchTrainerGame } from '../lib/trainer-games'
import { TRAINER_MAX_FPS_DEFAULT } from '../lib/trainer-display'
import { DEFAULT_CROSSHAIR } from '../lib/crosshair'
import { localStorageBytes } from '../lib/count-defs'

export type RiotAccountRow = {
  id: number
  riot_name: string
  riot_tag: string
  riot_region?: string | null
  riot_platform?: string | null
  is_active: boolean
}

/** Valorant modes recorded on a new install (kept in step with DEFAULT_RECORDED_MODES_BY_GAME in the main process). */
const DEFAULT_VALORANT_RECORDED_MODES = ['COMPETITIVE', 'PREMIER', 'CLASSIC', 'SWIFTPLAY']

type UserWithUsage = {
  name: string
  email: string
  tier: string
  riot_name: string | null
  riot_tag: string | null
  riot_region?: string | null
  lol_riot_name?: string | null
  lol_riot_tag?: string | null
  lol_platform?: string | null
  deadlock_account_id?: number | null
  onboarding_target_rank?: string | null
  analyses_used?: number
  analyses_limit?: number | null
  archive_count?: number
  archive_limit?: number | null
  archive_remaining?: number | null
  archive_retention_days?: number | null
  stripe_subscription_status?: string | null
  /** Linked Discord name (Settings › Account › Discord); null when not linked. */
  discord_username?: string | null
}

export const SETTINGS_KEY: InjectionKey<ReturnType<typeof createSettings>> = Symbol('settings')

export function provideSettings() {
  const ctx = createSettings()
  provide(SETTINGS_KEY, ctx)
  return ctx
}

export function useSettings() {
  const ctx = inject(SETTINGS_KEY)
  if (!ctx) throw new Error('useSettings() must be used within SettingsView')
  return ctx
}

function createSettings() {
  const ipcScope = new CleanupScope()
  const subscribe = (channel: string, callback: (...args: unknown[]) => void) =>
    ipcScope.add(window.api.on(channel, callback))
  const router = useRouter()
  const route = useRoute()
  const user = ref<UserWithUsage | null>(null)
  const billingPortalLoading = ref(false)
  const billingMessage = ref('')
  const billingMessageError = ref(false)
  
  const paymentPastDue = computed(() => isPaymentPastDue(user.value?.stripe_subscription_status))
  
  const SETTINGS_CATEGORIES = SETTINGS_CATEGORY_META
  const activeCategory = ref<SettingsCategoryId>('account')
  const highlightSection = ref<SettingsSectionId | null>(null)

  function setActiveCategory(id: SettingsCategoryId): void {
    activeCategory.value = id
    const nextQuery: Record<string, string> = { tab: id }
    const link = route.query.link
    if (typeof link === 'string' && link) nextQuery.link = link
    if (highlightSection.value) nextQuery.section = highlightSection.value
    void router.replace({ path: '/settings', query: nextQuery })
  }
  
  const appVersion = ref(__APP_VERSION__)
  const isDev = ref(false)
  const updatePhase = ref('idle')
  const updateVersion = ref<string | undefined>(undefined)
  const updatePercent = ref(0)
  const updateUpToDate = ref(false) // brief "Up to date" flash
  let upToDateTimer: ReturnType<typeof setTimeout> | null = null
  const savedToast = ref(false)
  const storageBytes = ref(0)
  const storageCount = ref(0)
  const freeDiskBytes = ref<number | null>(null)
  const storageBreakdown = ref({
    pendingCount: 0,
    pendingBytes: 0,
    cloudBackedCount: 0,
    cloudBackedBytes: 0,
    orphanCount: 0,
    orphanBytes: 0,
    orphanScheduledCount: 0,
    orphanScheduledBytes: 0,
    orphanDeleteAt: null as number | null,
    legacyDuplicateBytes: 0,
  })
  const storageEstimate = ref<{
    estimatedGbPerMatch: number
    estimatedGbPerWeek: number
    assumedMatchesPerWeek: number
    recent: { bytesInPeriod: number; filesInPeriod: number; bytesPerDay: number; lookbackDays: number }
  } | null>(null)
  const storageBusy = ref(false)
  const storageMessage = ref('')
  const storageMessageError = ref(false)
  const storageUploadProgress = ref<{ current: number; total: number; paused?: boolean } | null>(null)
  const ffmpegOk = ref(true)
  const recordingBackend = ref<'obs'>('obs')
  const sectionOpen = reactive({
    account: true,
    usage: true,
    behavior: true,
    recordingCapture: true,
    audio: true,
    obs: true,
    mouseTrainer: true,
    crosshair: true,
    shortcuts: true,
    system: true,
  })
  const isMac = ref(navigator.userAgent.toLowerCase().includes('mac'))
  /** Settings only Windows uses (the trainer runs in a window everywhere else). */
  const isWindows = ref(navigator.userAgent.includes('Windows'))
  const audioStatus = ref<{ winAudioMode: string | false | null; audioEnabled: boolean } | null>(null)
  const fixingAudio = ref(false)
  const testingRiotApi = ref(false)
  const riotApiResult = ref<{ portOpen: boolean; gameMode: string | null; logGameMode: string | null; processRunning: boolean } | null>(null)
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  let toastTimer: ReturnType<typeof setTimeout> | null = null
  const toastMessage = ref('')
  const accountLinkFocus = ref<PrimaryGame | null>(null)
  const inGameOverlayEnabled = ref(false)
  
  // ── Dev mode unlock (tap version 5×) ─────────────────────────────────────────
  const devModeActive = ref(false)
  const devTapCount = ref(0)
  let devTapTimer: ReturnType<typeof setTimeout> | null = null
  
  async function handleVersionTap() {
    if (devModeActive.value) return
    devTapCount.value++
    if (devTapTimer) clearTimeout(devTapTimer)
    if (devTapCount.value >= 5) {
      devTapCount.value = 0
      devModeActive.value = true
      await window.api.settings.save({ devModeEnabled: true })
      showToast('Developer mode enabled — check the nav bar')
    } else {
      devTapTimer = setTimeout(() => { devTapCount.value = 0 }, 3000)
    }
  }
  
  async function disableDevMode() {
    devModeActive.value = false
    await window.api.settings.save({ devModeEnabled: false })
    showToast('Developer mode disabled')
  }
  
  // ── OBS Integration ───────────────────────────────────────────────────────────
  type OBSStatus = {
    connected: boolean
    recording: boolean
    replayBufferActive: boolean
    outputPath: string | null
    lastError: string | null
    /** obs-websocket version. */
    obsVersion: string | null
    /** OBS Studio version (older main processes may not send it). */
    obsStudioVersion?: string | null
    lastApplied?: {
      at: number
      quality: string
      fps: number
      outputWidth: number | null
      outputHeight: number | null
      manageObsVideo: boolean
      ok: boolean
      warnings: string[]
    } | null
  }
  const obsStatus = ref<OBSStatus | null>(null)
  const obsProcessState = ref<{ installed: boolean; processRunning: boolean; connected: boolean } | null>(null)
  const obsConnecting = ref(false)
  const obsSetupRunning = ref(false)
  const obsPreflightRunning = ref(false)
  const obsRepairRunning = ref(false)
  const obsTestRecordingRunning = ref(false)
  const obsPreflightMessage = ref('')
  const obsPreflightMessageError = ref(false)

  async function refreshObsProcessState(): Promise<void> {
    try {
      obsProcessState.value = await window.api.obs.getProcessState()
    } catch { /* non-critical */ }
  }

  const obsDisconnectedHint = computed(() => {
    if (obsStatus.value?.connected) return null
    if (obsStatus.value?.lastError) return obsStatus.value.lastError
    if (obsProcessState.value?.processRunning) {
      return 'OBS is open but not responding — likely stuck after a crash. Click Launch OBS + Connect to restart it.'
    }
    return null
  })
  
  async function obsConnect() {
    obsConnecting.value = true
    try {
      await window.api.settings.save({
        obsEnabled: settings.obsEnabled,
        obsHost: settings.obsHost,
        obsPort: settings.obsPort,
        obsPassword: settings.obsPassword,
        obsReplayBufferSeconds: settings.obsReplayBufferSeconds,
        obsPreserveActiveScene: settings.obsPreserveActiveScene,
      })
      const result = await window.api.obs.connect()
      if (result.ok) {
        obsStatus.value = await window.api.obs.getStatus()
        const st = await window.api.app.getStatus().catch(() => null)
        if (st?.recordingBackend) recordingBackend.value = st.recordingBackend
        const setup = result.setup
        if (setup?.sceneCreated || setup?.inputCreated) {
          showToast(`Connected to OBS v${result.version ?? '?'} — UpForge scene created`)
        } else {
          showToast(`Connected to OBS v${result.version ?? '?'}`)
        }
      } else {
        showToast(result.error ?? 'OBS connection failed')
      }
      await refreshObsProcessState()
    } finally {
      obsConnecting.value = false
    }
  }
  
  async function obsLaunchAndConnect() {
    obsConnecting.value = true
    try {
      await window.api.settings.save({
        obsHost: settings.obsHost,
        obsPort: settings.obsPort,
        obsPassword: settings.obsPassword,
        obsReplayBufferSeconds: settings.obsReplayBufferSeconds,
        obsPreserveActiveScene: settings.obsPreserveActiveScene,
      })
      const result = await window.api.obs.launchAndConnect()
      if (result.ok) {
        obsStatus.value = await window.api.obs.getStatus()
        showToast(result.alreadyConnected ? 'OBS already connected' : 'OBS launched and connected')
      } else {
        showToast(result.error ?? 'Could not launch or connect to OBS')
      }
      await refreshObsProcessState()
    } finally {
      obsConnecting.value = false
    }
  }
  
  /** "Clip length": last 30 / 60 / 90 s for the clip hotkey and replay-buffer clips. */
  async function setClipLength(seconds: number): Promise<void> {
    settings.obsReplayBufferSeconds = normalizeClipLengthSeconds(seconds)
    const saved = await window.api.settings.save({ obsReplayBufferSeconds: settings.obsReplayBufferSeconds })
    settings.obsReplayBufferSeconds = saved.obsReplayBufferSeconds
    showSaved()
  }

  async function toggleClipsInOtherModes(): Promise<void> {
    const next = settings.clipsInOtherModes !== true
    settings.clipsInOtherModes = next
    await window.api.settings.save({ clipsInOtherModes: next })
    showSaved()
  }

  async function toggleLiveAutoClips(): Promise<void> {
    const next = settings.liveAutoClips !== true
    settings.liveAutoClips = next
    await window.api.settings.save({ liveAutoClips: next })
    showSaved()
  }

  async function toggleFullMatchRecording(): Promise<void> {
    const next = settings.fullMatchRecording === false
    settings.fullMatchRecording = next
    await window.api.settings.save({ fullMatchRecording: next })
    await loadStorageUsage()
    showSaved()
  }
  
  async function obsSetupScene() {
    obsSetupRunning.value = true
    try {
      const result = await window.api.obs.setupScene()
      if (result.ok) {
        if (result.sceneCreated || result.inputCreated) {
          showToast('UpForge scene created in OBS')
        } else {
          showToast('UpForge scene is already configured')
        }
      } else {
        showToast(`Scene setup failed: ${result.error ?? 'Unknown error'}`)
      }
    } finally {
      obsSetupRunning.value = false
    }
  }

  async function obsRunPreflight() {
    obsPreflightRunning.value = true
    obsPreflightMessage.value = ''
    obsPreflightMessageError.value = false
    try {
      const result = await window.api.obs.runPreflight()
      if (result.ok) {
        settings.obsPreflightPassed = true
        settings.obsSetupPassedAt = result.obsSetupPassedAt ?? result.passedAt
        obsPreflightMessage.value = 'Recording setup verified'
        showToast('OBS recording setup passed')
      } else {
        obsPreflightMessage.value = result.error ?? result.userMessage ?? 'Recording setup check failed'
        obsPreflightMessageError.value = true
        showToast(obsPreflightMessage.value)
      }
      await refreshObsStatus()
      return result
    } finally {
      obsPreflightRunning.value = false
    }
  }

  async function obsRepairSetup() {
    obsRepairRunning.value = true
    obsPreflightMessage.value = ''
    obsPreflightMessageError.value = false
    try {
      const result = await window.api.obs.repairSetup()
      if (result.ok) {
        obsPreflightMessage.value = result.sceneCreated || result.inputCreated
          ? 'UpForge scene repaired in OBS'
          : 'UpForge scene is already configured'
        showToast(obsPreflightMessage.value)
      } else {
        obsPreflightMessage.value = result.error ?? result.userMessage ?? 'Repair setup failed'
        obsPreflightMessageError.value = true
        showToast(obsPreflightMessage.value)
      }
      await refreshObsStatus()
      return result
    } finally {
      obsRepairRunning.value = false
    }
  }

  async function obsTestRecording() {
    obsTestRecordingRunning.value = true
    obsPreflightMessage.value = ''
    obsPreflightMessageError.value = false
    try {
      const result = await window.api.obs.testRecording()
      if (result.ok) {
        const sizeKb = result.fileSizeBytes ? Math.round(result.fileSizeBytes / 1024) : 0
        obsPreflightMessage.value = `Test recording passed (${sizeKb} KB)`
        showToast('Test recording passed')
      } else {
        obsPreflightMessage.value = result.error ?? result.userMessage ?? 'Test recording failed'
        obsPreflightMessageError.value = true
        showToast(obsPreflightMessage.value)
      }
      await refreshObsStatus()
      return result
    } finally {
      obsTestRecordingRunning.value = false
    }
  }

  async function installObsProfile() {
    try {
      const result = await window.api.obs.installProfile()
      if (result.ok) {
        if (!settings.obsPassword?.trim()) {
          settings.obsPassword = 'upforge'
          await window.api.settings.save({ obsPassword: 'upforge' })
        }
        showToast(result.installed ? 'UpForge OBS profile installed' : 'OBS profile already up to date')
      } else {
        showToast(result.error ?? 'Could not install OBS profile')
      }
    } catch {
      showToast('Could not install OBS profile')
    }
  }
  
  async function obsDisconnect() {
    await window.api.obs.disconnect()
    obsStatus.value = await window.api.obs.getStatus()
    const st = await window.api.app.getStatus().catch(() => null)
    if (st?.recordingBackend) recordingBackend.value = st.recordingBackend
    showToast('Disconnected from OBS')
  }
  
  async function refreshObsStatus() {
    try {
      obsStatus.value = await window.api.obs.getStatus()
    } catch { /* not available */ }
  }
  
  // ── Hotkeys ──────────────────────────────────────────────────────────────────
  type HotkeyAction = 'save-clip' | 'toggle-overlay' | 'take-screenshot'
  const hotkeys = reactive<Record<HotkeyAction, string>>({ 'save-clip': 'F9', 'toggle-overlay': 'F10', 'take-screenshot': 'F8' })
  const hotkeyStatus = reactive<Record<HotkeyAction, boolean | null>>({ 'save-clip': null, 'toggle-overlay': null, 'take-screenshot': null })
  const rebinding = ref<HotkeyAction | null>(null)
  const conflictScanning = ref(false)
  const conflictResults = ref<{ found: Array<{ exe: string; name: string; fix: string }> } | null>(null)
  
  async function findConflict(): Promise<void> {
    conflictScanning.value = true
    conflictResults.value = null
    try {
      const result = await window.api.debug.findHotkeyConflict() as { supported: boolean; found: Array<{ exe: string; name: string; fix: string }> }
      conflictResults.value = result
    } finally {
      conflictScanning.value = false
    }
  }
  
  function formatKey(accelerator: string): string {
    return accelerator.replace('CommandOrControl', 'Ctrl').replace('Control', 'Ctrl')
  }
  
  function electronAccelerator(e: KeyboardEvent): string | null {
    const mods: string[] = []
    if (e.ctrlKey || e.metaKey) mods.push('CommandOrControl')
    if (e.altKey) mods.push('Alt')
    if (e.shiftKey) mods.push('Shift')
    const key = e.key
    // Reject modifier-only presses
    if (['Control', 'Shift', 'Alt', 'Meta', 'Escape'].includes(key)) return null
    // Allow bare function keys; otherwise require at least one modifier
    const isFKey = /^F\d+$/.test(key)
    if (!isFKey && mods.length === 0) return null
    const keyName = key.length === 1 ? key.toUpperCase() : key
    return [...mods, keyName].join('+')
  }
  
  function startRebind(action: HotkeyAction): void {
    rebinding.value = action
  }
  
  async function handleKeydown(e: KeyboardEvent): Promise<void> {
    if (!rebinding.value) return
    e.preventDefault()
    if (e.key === 'Escape') { rebinding.value = null; return }
    const acc = electronAccelerator(e)
    if (!acc) return
    const action = rebinding.value
    rebinding.value = null
    const result = await window.api.clips.setHotkey(action, acc) as { ok: boolean }
    if (result.ok) {
      hotkeys[action] = acc
      // Re-fetch status to update registration indicator
      loadHotkeyStatus()
      showSaved()
    }
  }
  
  async function loadHotkeyStatus(): Promise<void> {
    try {
      const bindings = await window.api.clips.getHotkeys() as Record<HotkeyAction, string>
      Object.assign(hotkeys, bindings)
      const status = await window.api.clips.getHotkeyStatus() as { saveClipRegistered: boolean; toggleOverlayRegistered: boolean; screenshotRegistered: boolean }
      hotkeyStatus['save-clip'] = status.saveClipRegistered
      hotkeyStatus['toggle-overlay'] = status.toggleOverlayRegistered
      hotkeyStatus['take-screenshot'] = status.screenshotRegistered
    } catch { /* non-critical */ }
  }
  
  const cs2Detecting = ref(false)
  
  const settings = reactive<AppSettings>({
    primaryGame: 'valorant',
    recordingPreset: 'coaching',
    recordingQuality: '1080p',
    recordingLight: false,
    recordingBitrate: 12,
    recordingFps: 30,
    audioEnabled: true,
    gameSoundOnly: false,
    savePath: '',
    launchOnStartup: false,
    autoDelete: true,
    recordedModes: [...DEFAULT_VALORANT_RECORDED_MODES],
    recordedModesByGame: {
      valorant: [...DEFAULT_VALORANT_RECORDED_MODES],
      lol: ['CLASSIC'],
      cs2: ['COMPETITIVE', 'PREMIER'],
      deadlock: ['COMPETITIVE'],
    },
    autoAnalyse: false,
    autoAnalyseConsentVersion: 1,
    firstRun: false,
    captureMonitor: 'auto',
    pregameKillList: [],
    clipRetentionDays: 0,
    clipKillRetentionDays: 0,
    clipCapture: { singleKills: true, multiKills: true, aces: true, clutches: true, deaths: true, objectives: true },
    showClipWatermark: true,
    recordingRetentionDays: 14,
    recordingStorageCapGb: 40,
    fullMatchRecording: true,
    clipsInOtherModes: false,
    liveAutoClips: false,
    notificationSound: true,
    discordRichPresence: true,
    autoSwitchGameTab: true,
    warmupPrompt: true,
    rankUpReminders: true,
    inGameFeedback: 'notifications',
    cachedEncoder: null,
    cachedUseDdagrab: null,
    devModeEnabled: false,
    valorantReplayUpload: true,
    valorantReplayOtherModes: false,
    obsEnabled: true,
    obsHost: 'localhost',
    obsPort: 4455,
    obsPassword: '',
    obsReplayBufferSeconds: 30,
    obsPreserveActiveScene: false,
    obsStreamerMode: false,
    obsAutoCaptureFix: false,
    trainerMouse: {
      dpi: 800,
      game: 'valorant',
      sensitivity: 0.5,
      fov: 103,
      rawInput: true,
      pollingRate: 1000,
      movementSpeed: 6.75,
      trainerVolume: 80,
      scopedMultiplier: 1.0,
      perGame: {},
      windowMode: 'fullscreen',
      vsync: false,
      maxFps: TRAINER_MAX_FPS_DEFAULT,
      targetPalette: 'default',
    },
    autoOpenBrowser: false,
    crosshairSettings: { ...DEFAULT_CROSSHAIR },
  })
  
  const GAME_MODES_BY_GAME: Record<PrimaryGame, Array<{ value: string; label: string; hint: string }>> = {
    valorant: [
      { value: 'COMPETITIVE', label: 'Competitive', hint: 'Ranked' },
      { value: 'PREMIER', label: 'Premier', hint: 'Team queue' },
      { value: 'CLASSIC', label: 'Unrated', hint: 'Casual 5v5' },
      { value: 'SPIKERUSH', label: 'Spike Rush', hint: '' },
      { value: 'SWIFTPLAY', label: 'Swift Play', hint: '' },
      { value: 'DEATHMATCH', label: 'Deathmatch', hint: 'Warm-up & practice' },
      { value: 'TEAMDEATHMATCH', label: 'Team Deathmatch', hint: 'HURM mode' },
      { value: 'SHOOTING_RANGE', label: 'The Range', hint: 'Practice range' },
      { value: 'OTHER', label: 'Other modes', hint: 'Skirmish 2v2, Snowball Fight and event modes' },
    ],
    lol: [
      { value: 'CLASSIC', label: "Summoner's Rift", hint: 'Ranked, normals and Swiftplay' },
      { value: 'ARAM', label: 'ARAM', hint: 'Includes ARAM: Mayhem' },
      { value: 'ARENA', label: 'Arena', hint: '2v2v2v2' },
      { value: 'CUSTOM', label: 'Custom / Practice', hint: 'Custom games and practice tool' },
      { value: 'BOT', label: 'Co-op vs AI', hint: 'Bot games' },
      { value: 'OTHER', label: 'Other modes', hint: 'URF, One for All and event modes' },
    ],
    cs2: [
      { value: 'COMPETITIVE', label: 'Competitive', hint: 'Ranked' },
      { value: 'PREMIER', label: 'Premier', hint: 'Team queue' },
      { value: 'WINGMAN', label: 'Wingman', hint: '2v2' },
      { value: 'CASUAL', label: 'Casual', hint: '' },
      { value: 'DEATHMATCH', label: 'Deathmatch', hint: '' },
      { value: 'OTHER', label: 'Other modes', hint: 'Arms Race, Retakes, Demolition and more' },
    ],
    deadlock: [
      // One switch: the queue is only known after the match, so it can't filter before recording.
      { value: 'COMPETITIVE', label: 'All matches', hint: 'Ranked, Standard, Street Brawl, bots and lobbies' },
    ],
  }

  const GAME_MODES = computed(() => GAME_MODES_BY_GAME[settings.primaryGame] ?? GAME_MODES_BY_GAME.valorant)

  const activeRecordedModes = computed(() => {
    const byGame = settings.recordedModesByGame
    const game = settings.primaryGame
    if (byGame?.[game] && Array.isArray(byGame[game])) return byGame[game]
    if (game === 'valorant') return settings.recordedModes
    return [] as string[]
  })
  
  const toggles: Array<{ key: keyof Pick<AppSettings, 'launchOnStartup' | 'autoDelete' | 'autoAnalyse' | 'notificationSound' | 'autoOpenBrowser' | 'discordRichPresence' | 'autoSwitchGameTab'>; label: string; hint: string | null }> = [
    { key: 'launchOnStartup', label: 'Launch on startup', hint: null },
    { key: 'autoOpenBrowser', label: 'Also open results on the website', hint: 'Results always open here in the app. Turn on to also open upforge.gg when an analysis finishes' },
    { key: 'notificationSound', label: 'Notification sound', hint: 'Play a sound for F8/F9 hotkey actions' },
    { key: 'autoSwitchGameTab', label: 'Switch game tab when a game starts', hint: 'Only when nothing is recording — a running recording keeps its game' },
    { key: 'discordRichPresence', label: 'Show status in Discord', hint: 'Advertises UpForge on your profile. Buttons only appear when someone else opens your full profile — not on your own.' },
  ]
  
  /** After-match automation: lives in Settings → Recording, next to the auto-delete rules. */
  const recordingAutomationToggles: Array<{ key: keyof Pick<AppSettings, 'autoDelete' | 'autoAnalyse'>; label: string; hint: string }> = [
    { key: 'autoAnalyse', label: 'Auto-analyse after game', hint: 'Upload and run AI coaching automatically when a match ends (uses your shared analysis pool across all games)' },
    { key: 'autoDelete', label: 'Auto-delete after analysis', hint: 'Removes the local file once coaching finishes successfully — kept on failure for review and retry' },
  ]

  const inGameFeedbackOptions: Array<{ value: AppSettings['inGameFeedback']; label: string; hint: string }> = [
    { value: 'notifications', label: 'Notifications', hint: 'Toast on F9/F8 — works in fullscreen' },
    { value: 'overlay', label: 'Overlay only', hint: 'Needs Windowed Fullscreen' },
    { value: 'all', label: 'Both', hint: 'Overlay + notifications' },
  ]

  const visibleInGameFeedbackOptions = computed(() =>
    inGameOverlayEnabled.value
      ? inGameFeedbackOptions
      : inGameFeedbackOptions.filter((opt) => opt.value === 'notifications'),
  )
  
  async function setInGameFeedback(mode: AppSettings['inGameFeedback']): Promise<void> {
    settings.inGameFeedback = mode
    await window.api.settings.save({ inGameFeedback: mode })
    showSaved()
  }
  
  function toggleSection(section: keyof typeof sectionOpen): void {
    sectionOpen[section] = !sectionOpen[section]
  }
  
  const accountInitial = computed(() => user.value?.name?.charAt(0)?.toUpperCase() ?? 'U')
  const accountRiotId = computed(() => {
    if (user.value?.riot_name) return `${user.value.riot_name}#${user.value.riot_tag}`
    return 'No Riot ID linked'
  })
  const accountSteamStatus = computed(() =>
    accountSteamLinked.value ? 'Steam profile linked' : 'Steam not linked — search by display name on web',
  )

  const accountCs2Hint = computed(() => cs2AccountHint(
    cs2FaceitLinked.value ? cs2FaceitNickname.value : null,
    cs2SteamNameField.value,
  ))
  const cs2FaceitLinked = ref(false)
  const cs2FaceitNickname = ref<string | null>(null)

  async function loadCs2Faceit(): Promise<void> {
    try {
      const faceit = await window.api.cs2.getFaceitConnection()
      if (ipcScope.disposed) return
      cs2FaceitLinked.value = !!faceit?.connected
      cs2FaceitNickname.value = faceit?.nickname ?? null
    } catch { /* optional */ }
  }

  /** The account keeps the CS2 Steam name too; this PC may have none saved (fresh install, another PC). */
  const cs2AccountSteamName = ref<string | null>(null)
  async function loadCs2AccountSteamName(): Promise<void> {
    try {
      const profile = await window.api.cs2.getProfile()
      if (!ipcScope.disposed) cs2AccountSteamName.value = profile?.identity?.steam_display_name?.trim() || null
    } catch { /* optional */ }
  }
  /** The Steam name box: this PC's name, else the account's. Typing saves a name on this PC (callers save on change). */
  const cs2SteamNameField = computed<string>({
    get: () => cs2SteamNameToShow(settings.cs2SteamName, cs2AccountSteamName.value),
    set: (value) => { settings.cs2SteamName = value },
  })
  const deadlockLinked = ref(false)
  const riotAccounts = ref<RiotAccountRow[]>([])
  const riotAccountsMax = ref(1)
  /** True once the account list call has answered (ok or not), so screens can tell "loading" from "none linked". */
  const riotAccountsLoaded = ref(false)

  const riotAccountsCapLabel = computed(() =>
    `${riotAccounts.value.length} of ${riotAccountsMax.value} accounts used`,
  )
  const riotAccountsAtCap = computed(() => riotAccounts.value.length >= riotAccountsMax.value)
  const riotAccountsCanAdd = computed(() => riotAccounts.value.length < riotAccountsMax.value)

  async function loadRiotAccounts(): Promise<void> {
    try {
      const result = await window.api.auth.listRiotAccounts()
      riotAccounts.value = result.accounts
      riotAccountsMax.value = result.max
    } catch {
      riotAccounts.value = []
      riotAccountsMax.value = 1
    } finally {
      riotAccountsLoaded.value = true
    }
  }

  async function loadDeadlockLink(): Promise<void> {
    try {
      await window.api.auth.refreshUser().catch(() => null)
      const result = await window.api.deadlock.getStats()
      deadlockLinked.value = result.linked
      const authUser = await window.api.auth.getUser() as UserWithUsage | null
      if (authUser?.deadlock_account_id && user.value) {
        user.value = { ...user.value, deadlock_account_id: authUser.deadlock_account_id }
      }
    } catch {
      deadlockLinked.value = false
    }
  }

  async function reloadAccountLinks(): Promise<void> {
    // Independent lookups: run together so the Riot list never waits on the user refresh, FACEIT or Deadlock.
    await Promise.all([
      (async () => {
        try {
          const authUser = await window.api.auth.refreshUser() as UserWithUsage | null
          if (authUser) user.value = { ...(user.value ?? authUser), ...authUser }
        } catch { /* optional */ }
      })(),
      loadCs2Faceit(),
      loadCs2AccountSteamName(),
      loadDeadlockLink(),
      loadRiotAccounts(),
    ])
  }

  const accountSteamLinked = computed(
    () => !!user.value?.deadlock_account_id || deadlockLinked.value,
  )
  
  const storageSoftLimitBytes = 50 * 1024 * 1024 * 1024
  const LOW_FREE_DISK_BYTES = 2 * 1024 * 1024 * 1024
  const CRITICAL_FREE_DISK_BYTES = 500 * 1024 * 1024
  const storageUsagePercent = computed(() => Math.min(100, Math.round((storageBytes.value / storageSoftLimitBytes) * 100)))
  const storageSoftLimitLabel = computed(() => `${formatBytes(storageBytes.value)} of ${formatBytes(storageSoftLimitBytes)}`)
  const freeDiskLabel = computed(() => {
    if (freeDiskBytes.value == null) return null
    return formatBytes(freeDiskBytes.value)
  })
  const diskSpaceCritical = computed(() => freeDiskBytes.value != null && freeDiskBytes.value < CRITICAL_FREE_DISK_BYTES)
  const diskSpaceLow = computed(() => freeDiskBytes.value != null && freeDiskBytes.value < LOW_FREE_DISK_BYTES)
  const storageSummary = computed(() => {
    if (storageBytes.value === 0) {
      const free = freeDiskLabel.value
      return free ? `No UpForge media on disk · ${free} free` : 'No UpForge media on disk'
    }
    const local = `${formatBytes(storageBytes.value)} on disk`
    if (freeDiskLabel.value == null) return local
    return `${local} · ${freeDiskLabel.value} free`
  })
  
  const storageEstimateLabel = computed(() => {
    const est = storageEstimate.value
    if (!est) return ''
    if (settings.fullMatchRecording === false) {
      if (est.recent.bytesPerDay <= 0) return 'Clips-only mode — disk use depends on highlights saved in-game.'
      return `Clips-only · ~${formatBytes(est.recent.bytesPerDay)}/day recently (${est.recent.filesInPeriod} files in ${est.recent.lookbackDays}d)`
    }
    if (est.recent.bytesPerDay > 0) {
      return `~${formatBytes(est.recent.bytesPerDay)}/day recently · ~${est.estimatedGbPerWeek.toFixed(1)} GB/week at current pace`
    }
    return `~${est.estimatedGbPerMatch.toFixed(1)} GB per match · ~${est.estimatedGbPerWeek.toFixed(0)} GB/week (${est.assumedMatchesPerWeek} matches)`
  })
  
  const hasProAccess = computed(() => proAccessForUser(user.value))
  
  function hotkeyParts(accelerator: string): string[] {
    return formatKey(accelerator).split('+')
  }
  
  const usagePercent = computed(() => {
    const u = user.value as UserWithUsage | null
    if (!u?.analyses_limit) return 0
    return Math.min(100, Math.round((Math.max(0, u.analyses_used ?? 0) / u.analyses_limit) * 100))
  })
  
  const archiveUsagePercent = computed(() => {
    const u = user.value as UserWithUsage | null
    if (!u?.archive_limit) return 0
    return Math.min(100, Math.round(((u.archive_count ?? 0) / u.archive_limit) * 100))
  })
  
  const encoderLabel = computed(() => {
    const enc = settings.cachedEncoder
    if (!enc) return null
    if (enc.includes('nvenc')) return `${enc} · NVIDIA hardware`
    if (enc.includes('amf')) return `${enc} · AMD hardware`
    if (enc.includes('qsv')) return `${enc} · Intel QuickSync`
    if (enc.includes('videotoolbox')) return `${enc} · Apple hardware`
    if (enc === 'libx264') return 'libx264 · software encoding'
    return enc
  })
  
  const captureBackendOk = computed(() => !!obsStatus.value?.connected)
  
  const captureBackendDescription = computed(() => {
    return obsStatus.value?.connected
      ? `OBS WebSocket · ${obsStatus.value.obsVersion ?? 'connected'}`
      : 'OBS not connected. Connect in the OBS recording section.'
  })
  
  // tierClass and formatMode are imported from valorant.ts (shared helpers)
  
  function showSaved(): void {
    toastMessage.value = ''
    savedToast.value = true
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { savedToast.value = false }, 2000)
  }
  
  function showToast(msg: string): void {
    toastMessage.value = msg
    savedToast.value = true
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => { savedToast.value = false; toastMessage.value = '' }, 2500)
  }
  
  async function refreshRecordingBackendStatus(): Promise<void> {
    try {
      const st = await window.api.app.getStatus()
      if (st?.recordingBackend) recordingBackend.value = st.recordingBackend
      if (typeof st?.ffmpegOk === 'boolean') ffmpegOk.value = st.ffmpegOk
      if (typeof st?.inGameOverlayEnabled === 'boolean') inGameOverlayEnabled.value = st.inGameOverlayEnabled
      const obs = await window.api.obs.getStatus()
      obsStatus.value = obs
      await refreshObsProcessState()
    } catch { /* non-critical */ }
  }
  
  // Game-specific blocks (CS2 demo folder, Deadlock diagnostics, FACEIT) follow the title-bar game, also while
  // Settings is open. The switch has already been saved, so this only mirrors it (see followSelectedGame).
  const { primaryGame: selectedGame } = usePrimaryGame()
  watch(selectedGame, (game) => {
    if (!followSelectedGame(settings, game)) return
    if (game === 'deadlock') void loadDeadlockLink()
    else if (game === 'cs2') void loadCs2Faceit()
  })

  async function selectPrimaryGame(game: PrimaryGame): Promise<void> {
    if (settings.primaryGame === game) return
    followSelectedGame(settings, game)
    await window.api.settings.save({ primaryGame: game, trainerMouse: { ...toRaw(settings.trainerMouse) } })
    if (game === 'deadlock') void loadDeadlockLink()
    else if (game === 'cs2') await loadCs2Faceit()
    showSaved()
  }
  
  async function detectCs2DemoDir(): Promise<void> {
    cs2Detecting.value = true
    try {
      const { dir, root } = await window.api.cs2.detectDemoDir()
      const settingsDir = root ?? dir
      if (settingsDir) {
        settings.cs2DemoDir = settingsDir
        await window.api.settings.save({ cs2DemoDir: settingsDir })
        showSaved()
      } else {
        showToast('Could not find CS2 demo folder')
      }
    } finally {
      cs2Detecting.value = false
    }
  }
  
  async function browseCs2DemoDir(): Promise<void> {
    const dir = await window.api.dialog.openDirectory()
    if (dir) {
      settings.cs2DemoDir = dir
      await window.api.settings.save({ cs2DemoDir: dir })
      showSaved()
    }
  }
  
  function openCs2Analyze(): void {
    window.api.cs2.openAnalyze()
  }
  
  async function saveAll(): Promise<void> {
    // toRaw strips Vue Proxy wrappers so arrays/objects serialize cleanly over IPC
    await window.api.settings.save(JSON.parse(JSON.stringify(toRaw(settings))))
    await refreshRecordingBackendStatus()
    showSaved()
  }

  function debouncedSave(): void {
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      saveTimer = null
      void saveAll()
    }, 500)
  }

  /**
   * Settings › Trainer game picker: the trainer moves to `game` with that game's own sensitivity and FOV
   * (the main process does the same move for the title bar). An edit still waiting to save is saved first,
   * so it lands on the game it was typed for.
   */
  async function selectTrainerGame(game: string): Promise<void> {
    if (!isTrainerGame(game) || settings.trainerMouse.game === game) return
    if (saveTimer) {
      clearTimeout(saveTimer)
      saveTimer = null
      try { await saveAll() } catch { /* the switch still goes ahead */ }
    }
    Object.assign(settings.trainerMouse, switchTrainerGame(settings.trainerMouse, game))
    debouncedSave()
  }
  
  // AI training: one account setting on the server (ai_training_opt_out, default false = included).
  // null = not loaded / unknown, so the toggle is disabled rather than showing a guess.
  const aiTrainingOn = ref<boolean | null>(null)
  const aiTrainingBusy = ref(false)
  const aiTrainingError = ref('')
  const aiTrainingLoaded = ref(false)

  async function loadAiTraining(): Promise<void> {
    try {
      const { optOut } = await window.api.aiTraining.get()
      aiTrainingOn.value = optOut === null ? null : !optOut
    } catch {
      aiTrainingOn.value = null
    } finally {
      aiTrainingLoaded.value = true
    }
  }

  async function toggleAiTraining(): Promise<void> {
    if (aiTrainingOn.value === null || aiTrainingBusy.value) return
    const before = aiTrainingOn.value
    const next = !before
    aiTrainingOn.value = next
    aiTrainingBusy.value = true
    aiTrainingError.value = ''
    try {
      const { optOut } = await window.api.aiTraining.set(!next)
      aiTrainingOn.value = optOut === null ? next : !optOut
      showSaved()
    } catch {
      aiTrainingOn.value = before
      aiTrainingError.value = "Couldn't save that. Check your connection and try again."
    } finally {
      aiTrainingBusy.value = false
    }
  }
  
  function toggleKey(key: keyof Pick<AppSettings, 'launchOnStartup' | 'autoDelete' | 'autoAnalyse' | 'notificationSound' | 'autoOpenBrowser' | 'discordRichPresence' | 'autoSwitchGameTab'>): void {
    settings[key] = !settings[key]
    if (key === 'autoAnalyse') { settings.autoAnalyseConsentVersion = 1; settings.autoAnalysePromptAnswered = true }
    debouncedSave()
  }

  function toggleClipCapture(key: keyof AppSettings['clipCapture']): void {
    if (!settings.clipCapture) {
      settings.clipCapture = { singleKills: true, multiKills: true, aces: true, clutches: true, deaths: true, objectives: true }
    }
    settings.clipCapture[key] = !settings.clipCapture[key]
    debouncedSave()
  }

  /** Pro only — free clips always carry the UpForge logo. */
  function toggleClipWatermark(): void {
    if (!hasProAccess.value) return
    settings.showClipWatermark = settings.showClipWatermark === false
    debouncedSave()
  }
  
  function toggleMode(value: string): void {
    const game = settings.primaryGame
    if (!settings.recordedModesByGame) {
      settings.recordedModesByGame = {
        valorant: [...settings.recordedModes],
        lol: ['CLASSIC'],
        cs2: ['COMPETITIVE', 'PREMIER'],
        deadlock: ['COMPETITIVE'],
      }
    }
    const list = settings.recordedModesByGame[game] ?? []
    const idx = list.indexOf(value)
    if (idx === -1) {
      list.push(value)
    } else {
      list.splice(idx, 1)
    }
    settings.recordedModesByGame[game] = list
    if (game === 'valorant') {
      settings.recordedModes = [...list]
    }
    debouncedSave()
  }
  
  function setRecordingPreset(preset: 'coaching' | 'creator'): void {
    if (settings.recordingPreset === preset) return
    if (preset === 'creator' && !hasProAccess.value) {
      // Locked, not a purchase: say so and let the player press See plans themselves.
      showToast('Creator recording is on Pro.')
      return
    }
    settings.recordingPreset = preset
    // Mirrors electron/main/recording-preset.ts (bitrate = typical size, for estimates only).
    if (preset === 'coaching') {
      applyCoachingQuality()
    } else {
      // Default Creator to 1080p60; Pro can switch to 720p via setCreatorQuality
      settings.recordingQuality = '1080p'
      settings.recordingBitrate = 18
      settings.recordingFps = 60
    }
    debouncedSave()
  }

  /** Coaching quality: 1080p30, or 720p30 when the player picked lighter recording. */
  function applyCoachingQuality(): void {
    settings.recordingQuality = settings.recordingLight ? '720p' : '1080p'
    settings.recordingBitrate = settings.recordingLight ? 6 : 12
    settings.recordingFps = 30
  }

  /** Lighter recording (720p30) for slower PCs — any player, coaching preset only. */
  function setRecordingLight(on: boolean): void {
    if (settings.recordingLight === on) return
    settings.recordingLight = on
    if (settings.recordingPreset === 'coaching') applyCoachingQuality()
    debouncedSave()
  }

  function setCreatorQuality(quality: '720p' | '1080p'): void {
    if (!hasProAccess.value) {
      showToast('Creator recording is on Pro.')
      return
    }
    if (settings.recordingPreset !== 'creator') {
      settings.recordingPreset = 'creator'
    }
    if (quality === '720p') {
      settings.recordingQuality = '720p'
      settings.recordingBitrate = 6
      settings.recordingFps = 30
    } else {
      settings.recordingQuality = '1080p'
      settings.recordingBitrate = 18
      settings.recordingFps = 60
    }
    debouncedSave()
  }
  
  function toggleLaunchOnStartup(): void {
    settings.launchOnStartup = !settings.launchOnStartup
    debouncedSave()
  }
  
  function toggleAudio(): void {
    settings.audioEnabled = !settings.audioEnabled
    debouncedSave()
  }
  
  async function fixAudio(): Promise<void> {
    fixingAudio.value = true
    try {
      const result = await window.api.recorder.fixAudio()
      if (!audioStatus.value) audioStatus.value = { winAudioMode: result.winAudioMode, audioEnabled: settings.audioEnabled }
      else audioStatus.value.winAudioMode = result.winAudioMode
    } catch { /* non-critical */ }
    finally { fixingAudio.value = false }
  }
  
  async function changeSavePath(): Promise<void> {
    const dir = await window.api.dialog.openDirectory()
    if (dir) {
      try {
        const saved = await window.api.settings.save({ savePath: dir })
        settings.savePath = saved.savePath
        settings.effectiveSavePath = saved.effectiveSavePath
        settings.recordingPathWarning = saved.recordingPathWarning
        showSaved()
      } catch (error) {
        showToast(error instanceof Error ? error.message : 'Could not change the recording folder.')
      }
    }
  }
  
  async function handleLogout(): Promise<void> {
    await window.api.auth.logout()
    router.push('/login')
  }
  
  async function checkForUpdates(): Promise<void> {
    updatePhase.value = 'checking'
    updateUpToDate.value = false
    if (upToDateTimer) clearTimeout(upToDateTimer)
    try {
      const result = await window.api.updater.check()
      if (result?.status === 'up-to-date') {
        updatePhase.value = 'idle'
        updateUpToDate.value = true
        upToDateTimer = setTimeout(() => { updateUpToDate.value = false }, 3000)
      }
    } catch {
      updatePhase.value = 'idle'
    }
  }
  
  async function installUpdate(): Promise<void> {
    updatePhase.value = 'installing'
    await window.api.updater.install()
  }
  
  async function testRiotApi(): Promise<void> {
    testingRiotApi.value = true
    try {
      const result = await window.api.debug.testRiotApi() as { portOpen: boolean; gameMode: string | null; logGameMode: string | null; processRunning: boolean }
      riotApiResult.value = result
    } catch {
      riotApiResult.value = { portOpen: false, gameMode: null, logGameMode: null, processRunning: false }
    } finally {
      testingRiotApi.value = false
    }
  }
  
  function showBillingError(message: string): void {
    billingMessage.value = message
    billingMessageError.value = true
  }
  
  async function openBilling(): Promise<void> {
    if (billingPortalLoading.value) return
    billingPortalLoading.value = true
    billingMessage.value = ''
    billingMessageError.value = false
    try {
      // Plan page first (reason + save offers), Stripe after: same flow as the website.
      const result = await openManagePlan()
      if (!result.ok) {
        billingMessage.value = result.error ?? 'Could not open your plan page.'
        billingMessageError.value = true
      }
    } finally {
      billingPortalLoading.value = false
    }
  }
  
  function openUpgrade(): void {
    startUpgrade('settings')
  }
  
  function openSite(): void {
    window.open('https://upforge.gg', '_blank')
  }
  
  function openPrivacyAiTraining(): void {
    window.open('https://upforge.gg/privacy#ai-training', '_blank')
  }

  function openHelp(): void {
    window.open('https://upforge.gg/help', '_blank')
  }
  
  function eDpiLabel(edpi: number): string {
    if (edpi < 200) return 'Very low'
    if (edpi < 400) return 'Low'
    if (edpi < 700) return 'Medium'
    if (edpi < 1200) return 'High'
    return 'Very high'
  }
  
  function eDpiLevelClass(edpi: number): string {
    if (edpi < 400) return 'bg-blue-500/20 text-blue-400'
    if (edpi < 700) return 'bg-green-500/20 text-green-400'
    if (edpi < 1200) return 'bg-yellow-500/20 text-yellow-400'
    return 'bg-red-500/20 text-red-400'
  }
  
  function eDpiBarClass(edpi: number): string {
    if (edpi < 400) return 'bg-blue-500'
    if (edpi < 700) return 'bg-green-500'
    if (edpi < 1200) return 'bg-yellow-500'
    return 'bg-[#ff4655]'
  }
  
  function formatBytes(bytes: number): string {
    if (bytes === 0) return '0 B'
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
  }
  
  async function loadStorageUsage(): Promise<void> {
    try {
      const [usage, breakdown, estimate] = await Promise.all([
        window.api.storage.getUsage(),
        window.api.storage.getBreakdown(),
        window.api.storage.getEstimate(),
      ])
      storageBytes.value = localStorageBytes(usage)
      storageCount.value = usage.count
      freeDiskBytes.value = usage.freeDiskBytes
      storageBreakdown.value = breakdown
      storageEstimate.value = estimate
    } catch { /* ignore */ }
  }
  
  async function purgeUntrackedRecordings(): Promise<void> {
    if (storageBusy.value || storageBreakdown.value.orphanCount === 0) return
    if (!window.confirm(
      `Remove ${storageBreakdown.value.orphanCount} untracked recording file(s) (${formatBytes(storageBreakdown.value.orphanBytes)})? These are not shown in your dashboard.`,
    )) return
  
    storageBusy.value = true
    storageMessage.value = ''
    storageMessageError.value = false
    try {
      const result = await window.api.storage.purgeOrphans()
      storageMessage.value = result.removed > 0
        ? `Freed ${formatBytes(result.freedBytes)} — removed ${result.removed} untracked file${result.removed === 1 ? '' : 's'}.`
        : 'No untracked files were removed.'
      storageMessageError.value = result.removed === 0
      await loadStorageUsage()
    } catch {
      storageMessage.value = 'Could not remove untracked files.'
      storageMessageError.value = true
    } finally {
      storageBusy.value = false
    }
  }
  
  async function purgeCloudBackedLocals(): Promise<void> {
    if (storageBusy.value || storageBreakdown.value.cloudBackedCount === 0) return
    storageBusy.value = true
    storageMessage.value = ''
    storageMessageError.value = false
    try {
      const result = await window.api.storage.purgeCloudBacked()
      storageMessage.value = result.removed > 0
        ? `Freed ${formatBytes(result.freedBytes)} — ${result.removed} local file${result.removed === 1 ? '' : 's'} removed. VODs still available from cloud.`
        : result.skipped > 0
          ? 'No local files could be removed — cloud copies may be unavailable.'
          : 'Nothing to remove.'
      storageMessageError.value = result.removed === 0
      await loadStorageUsage()
    } catch {
      storageMessage.value = 'Could not remove local files.'
      storageMessageError.value = true
    } finally {
      storageBusy.value = false
    }
  }
  
  async function uploadPendingToCloud(): Promise<void> {
    if (storageBusy.value || storageBreakdown.value.pendingCount === 0) return
    storageBusy.value = true
    storageMessage.value = ''
    storageMessageError.value = false
    storageUploadProgress.value = { current: 0, total: storageBreakdown.value.pendingCount }
    try {
      const result = await window.api.storage.uploadPending()
      if (!result.ok) {
        storageMessage.value = result.error
        storageMessageError.value = true
        return
      }
      if (result.stoppedEarly) {
        storageMessage.value = `Uploaded ${result.uploaded} — stopped: ${result.stopReason ?? 'analysis limit reached'}`
        storageMessageError.value = true
      } else if (result.uploaded > 0) {
        storageMessage.value = `Uploaded ${result.uploaded} recording${result.uploaded === 1 ? '' : 's'} to cloud and removed local copies.${result.failed > 0 ? ` ${result.failed} failed.` : ''}`
        storageMessageError.value = result.failed > 0
      } else {
        storageMessage.value = 'No recordings were uploaded.'
        storageMessageError.value = true
      }
      await loadStorageUsage()
    } catch {
      storageMessage.value = 'Upload failed — check your connection and try again.'
      storageMessageError.value = true
    } finally {
      storageBusy.value = false
      storageUploadProgress.value = null
    }
  }
  
  function openRecordingsFolder(): void {
    window.api.storage.openFolder()
  }
  
  onUnmounted(() => {
    ipcScope.dispose()
    window.removeEventListener('keydown', handleKeydown)
  })
  
  watch(
    () => route.query.tab,
    (tab) => {
      activeCategory.value = resolveSettingsCategory(tab)
    },
  )
  watch(
    () => route.query.section,
    (section) => {
      const resolved = resolveSettingsSection(section)
      highlightSection.value = resolved
      if (resolved) {
        window.setTimeout(() => {
          if (highlightSection.value === resolved) highlightSection.value = null
        }, 1000)
      }
    },
  )

  onMounted(async () => {
    activeCategory.value = resolveSettingsCategory(route.query.tab)
    highlightSection.value = resolveSettingsSection(route.query.section)
    if (highlightSection.value) {
      window.setTimeout(() => {
        highlightSection.value = null
      }, 1000)
    }
    const linkQuery = route.query.link
    if (linkQuery === 'valorant' || linkQuery === 'cs2' || linkQuery === 'deadlock') {
      accountLinkFocus.value = linkQuery
    }
    window.addEventListener('keydown', handleKeydown)
    void loadAiTraining()
    // UI v3: start the slow profile request now instead of after the other awaits below.
    const earlyProfile = uiV3.value ? window.api.profile.get().catch(() => null) : null
    try {
      const [s, savedSettings] = await Promise.all([
        window.api.app.getStatus(),
        window.api.settings.get()
      ])
      if (ipcScope.disposed) return
      isDev.value = s.isDev
      if (s.version) appVersion.value = s.version
      if (s.ffmpegOk !== undefined) ffmpegOk.value = s.ffmpegOk !== false
      if (s.recordingBackend) recordingBackend.value = s.recordingBackend
      Object.assign(settings, savedSettings)
      if (!settings.recordedModesByGame) {
        settings.recordedModesByGame = {
          valorant: [...(settings.recordedModes ?? DEFAULT_VALORANT_RECORDED_MODES)],
          lol: ['CLASSIC'],
          cs2: ['COMPETITIVE', 'PREMIER'],
          deadlock: ['COMPETITIVE'],
        }
      }
      devModeActive.value = savedSettings.devModeEnabled ?? false
      // Clips "Turn on recording" / F9 toast (?setup=obs): start OBS launch + connect once, then drop it
      // from the URL so back / refresh doesn't repeat it.
      if (route.query.setup === 'obs') {
        const query = { ...route.query }
        delete query.setup
        void router.replace({ path: route.path, query }).catch(() => {})
        void window.api.obs.getStatus()
          .then((st) => { if (!st.connected && !ipcScope.disposed) void obsLaunchAndConnect() })
          .catch(() => {})
      }
      // Use getStatus user as base
      if (s.user) user.value = { ...(s.user as UserWithUsage) }
      if (uiV3.value) {
        // v3: these network checks fill in when they land; the page doesn't wait on them.
        void window.api.auth.refreshUser()
          .then((authUser) => { if (authUser && !ipcScope.disposed) user.value = { ...user.value, ...(authUser as UserWithUsage) } })
          .catch(() => { /* non-critical */ })
        // The Account pane lists every game, so these load whatever the selected game is.
        void loadCs2Faceit()
        void loadCs2AccountSteamName()
        if (settings.primaryGame === 'deadlock') void loadDeadlockLink()
      } else {
      try {
        const authUser = await window.api.auth.refreshUser() as UserWithUsage | null
        if (authUser) user.value = { ...user.value, ...authUser }
      } catch { /* non-critical */ }
      if (settings.primaryGame === 'cs2') {
        try {
          const faceit = await window.api.cs2.getFaceitConnection()
          cs2FaceitLinked.value = !!faceit?.connected
          cs2FaceitNickname.value = faceit?.nickname ?? null
        } catch { /* optional */ }
      }
      if (settings.primaryGame === 'deadlock') {
        await loadDeadlockLink()
      }
      }
      loadStorageUsage()
      loadHotkeyStatus()
      void window.api.obs.getStatus().then((s) => { obsStatus.value = s }).catch(() => {})
      subscribe('obs:status', (...args: unknown[]) => {
        obsStatus.value = args[0] as OBSStatus
      })
      subscribe('obs:connection-changed', () => {
        void window.api.obs.getStatus().then((s) => { obsStatus.value = s }).catch(() => {})
      })
      subscribe('storage:upload-progress', (...args: unknown[]) => {
        const data = args[0] as { current: number; total: number; paused?: boolean } | null
        storageUploadProgress.value = data
      })
      subscribe('recordings:updated', () => { void loadStorageUsage() })
      subscribe('dashboard:refresh', () => { void loadDeadlockLink() })
      // Back from browser checkout: show the new plan without a restart.
      subscribe('account:billing-refreshed', (...args: unknown[]) => {
        const fresh = args[0] as UserWithUsage | null
        if (fresh) user.value = { ...(user.value ?? fresh), ...fresh }
      })
    } catch (err) {
      console.error('[Settings] Failed to load status:', err)
      try {
        const savedSettings = await window.api.settings.get()
        Object.assign(settings, savedSettings)
      } catch { /* ignore */ }
    }
  
    // Also load richer profile data (includes usage stats) independently
    try {
      const audioSt = await window.api.recorder.getAudioStatus()
      audioStatus.value = audioSt
      // If detection hasn't run yet (app just started), auto-trigger it so the UI isn't stuck on null
      if (audioSt.winAudioMode === null && (navigator.userAgent.includes('Windows') || isMac.value)) {
        fixAudio()
      }
    } catch { /* non-critical */ }
  
    try {
      const prof = earlyProfile ? await earlyProfile : await window.api.profile.get()
      if (prof?.user) {
        const archiveQuota = readArchiveQuota(prof.user.archive_stats)
        user.value = {
          ...user.value,
          name: prof.user.name,
          email: prof.user.email,
          tier: prof.user.tier,
          riot_name: prof.user.riot_name,
          riot_tag: prof.user.riot_tag,
          lol_riot_name: prof.user.lol_riot_name ?? user.value?.lol_riot_name ?? null,
          lol_riot_tag: prof.user.lol_riot_tag ?? user.value?.lol_riot_tag ?? null,
          lol_platform: prof.user.lol_platform ?? user.value?.lol_platform ?? null,
          deadlock_account_id: (prof.user as UserWithUsage).deadlock_account_id
            ?? user.value?.deadlock_account_id
            ?? null,
          analyses_used: prof.user.analysis_stats?.total,
          analyses_limit: prof.user.analysis_stats?.limit,
          archive_count: archiveQuota.count,
          archive_limit: archiveQuota.limit,
          archive_remaining: archiveQuota.remaining,
          archive_retention_days: prof.user.archive_stats?.retention_days ?? null,
          stripe_subscription_status: prof.user.stripe_subscription_status ?? null,
          discord_username: prof.user.discord_username ?? user.value?.discord_username ?? null,
        }
      }
      if (settings.primaryGame === 'deadlock') {
        await loadDeadlockLink()
      }
    } catch { /* profile load failure is non-critical */ }
  
    // Load OBS status (non-critical)
    refreshObsStatus()
  
    // Hydrate update state and listen for live events
    try {
      const us = await window.api.updater.getState()
      updatePhase.value = us.phase
      updateVersion.value = us.version
      updatePercent.value = us.percent ?? 0
    } catch { /* ignore */ }
    if (ipcScope.disposed) return
    // All subscriptions belong to this Settings instance, including late registrations.
    subscribe('updater:checking', () => { updatePhase.value = 'checking' })
    subscribe('updater:available', (...args: unknown[]) => {
      const info = args[0] as { version?: string } | undefined
      updatePhase.value = 'available'
      updateVersion.value = info?.version
    })
    subscribe('updater:progress', (...args: unknown[]) => {
      updatePhase.value = 'downloading'
      updatePercent.value = typeof args[0] === 'number' ? args[0] : 0
    })
    subscribe('updater:downloaded', (...args: unknown[]) => {
      const info = args[0] as { version?: string } | undefined
      updatePhase.value = 'ready'
      updateVersion.value = info?.version
    })
    subscribe('updater:not-available', () => { updatePhase.value = 'idle' })
    subscribe('updater:error', () => { updatePhase.value = 'idle' })
  })

  return {
    BADGE_PREVIEW_ITEMS,
    CRITICAL_FREE_DISK_BYTES,
    GAME_MODES,
    activeRecordedModes,
    LOW_FREE_DISK_BYTES,
    PRIMARY_GAMES,
    SETTINGS_CATEGORIES,
    getBadgeIconUrl,
    getSubscriptionIconUrl,
    getTierBadgeClass,
    getTierBadgeLabel,
    formatGameMode,
    accountCs2Hint,
    accountInitial,
    accountRiotId,
    accountSteamLinked,
    accountSteamStatus,
    activeCategory,
    highlightSection,
    setActiveCategory,
    appVersion,
    archiveUsagePercent,
    audioStatus,
    billingMessage,
    billingMessageError,
    billingPortalLoading,
    browseCs2DemoDir,
    captureBackendDescription,
    captureBackendOk,
    changeSavePath,
    checkForUpdates,
    conflictResults,
    conflictScanning,
    cs2Detecting,
    cs2FaceitLinked,
    cs2FaceitNickname,
    cs2SteamNameField,
    debouncedSave,
    detectCs2DemoDir,
    devModeActive,
    devTapCount,
    devTapTimer,
    disableDevMode,
    diskSpaceCritical,
    diskSpaceLow,
    eDpiBarClass,
    eDpiLabel,
    eDpiLevelClass,
    electronAccelerator,
    encoderLabel,
    ffmpegOk,
    findConflict,
    fixAudio,
    fixingAudio,
    formatBytes,
    formatKey,
    freeDiskBytes,
    freeDiskLabel,
    handleKeydown,
    handleLogout,
    handleVersionTap,
    hasProAccess,
    hotkeyParts,
    hotkeyStatus,
    hotkeys,
    inGameFeedbackOptions,
    inGameOverlayEnabled,
    visibleInGameFeedbackOptions,
    installUpdate,
    isDev,
    isMac,
    isWindows,
    loadHotkeyStatus,
    loadStorageUsage,
    obsConnect,
    obsConnecting,
    obsDisconnectedHint,
    obsDisconnect,
    obsLaunchAndConnect,
    obsPreflightMessage,
    obsPreflightMessageError,
    obsPreflightRunning,
    obsProcessState,
    obsRepairRunning,
    obsRepairSetup,
    obsRunPreflight,
    obsSetupRunning,
    obsSetupScene,
    obsTestRecording,
    obsTestRecordingRunning,
    installObsProfile,
    obsStatus,
    openBilling,
    openCs2Analyze,
    openHelp,
    openRecordingsFolder,
    openSite,
    openUpgrade,
    paymentPastDue,
    purgeCloudBackedLocals,
    purgeUntrackedRecordings,
    rebinding,
    recordingBackend,
    refreshObsProcessState,
    refreshObsStatus,
    refreshRecordingBackendStatus,
    riotApiResult,
    saveTimer,
    savedToast,
    accountLinkFocus,
    loadRiotAccounts,
    reloadAccountLinks,
    riotAccounts,
    riotAccountsLoaded,
    riotAccountsAtCap,
    riotAccountsCanAdd,
    riotAccountsCapLabel,
    riotAccountsMax,
    sectionOpen,
    selectPrimaryGame,
    selectTrainerGame,
    setInGameFeedback,
    setRecordingPreset,
    setCreatorQuality,
    setRecordingLight,
    settings,
    showBillingError,
    showSaved,
    showToast,
    startRebind,
    storageBreakdown,
    storageBusy,
    storageBytes,
    storageCount,
    storageEstimate,
    storageEstimateLabel,
    storageMessage,
    storageMessageError,
    storageSoftLimitBytes,
    storageSoftLimitLabel,
    storageSummary,
    storageUploadProgress,
    storageUsagePercent,
    testRiotApi,
    testingRiotApi,
    toastMessage,
    toastTimer,
    toggleAudio,
    toggleFullMatchRecording,
    setClipLength,
    toggleClipsInOtherModes,
    toggleLiveAutoClips,
    toggleKey,
    toggleClipCapture,
    toggleClipWatermark,
    toggleLaunchOnStartup,
    toggleMode,
    toggleSection,
    toggleAiTraining,
    openPrivacyAiTraining,
    aiTrainingOn,
    aiTrainingBusy,
    aiTrainingError,
    aiTrainingLoaded,
    toggles,
    recordingAutomationToggles,
    upToDateTimer,
    updatePercent,
    updatePhase,
    updateUpToDate,
    updateVersion,
    uploadPendingToCloud,
    usagePercent,
    user,
    router,
    route,
  }
}
