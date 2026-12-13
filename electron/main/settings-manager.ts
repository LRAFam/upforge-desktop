import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import { recordingDirectoryProblem } from './recording-save-safety'
import { normalizeClipLengthSeconds } from '../../src/lib/clip-length'
import { DEFAULT_CROSSHAIR_SETTINGS, mergeTrainerMouse, normalizeCrosshairSettings, normalizeTrainerMouse } from './trainer-settings'
import type { TrainerAimByGame, TrainerGame } from '../../src/lib/trainer-games'
import type { TrainerTargetPalette, TrainerWindowMode } from '../../src/lib/trainer-display'
import {
  migrateOnboardingFlags,
  withOnboardingComplete,
} from './onboarding-settings'
import { migrateObsPreserveSceneDefaultV2 } from './obs-preserve-scene-migrate'
import { migrateAutoOpenBrowserInApp } from './auto-open-browser-migrate'
import { DEFAULT_RECORDING_STORAGE_CAP_GB, normalizeRecordingStorageCapGb } from './recording-storage-cap'
import {
  resolveRecordingOutput,
  type RecordingPresetId,
} from './recording-preset'
import {
  DEFAULT_RECORDED_MODES_BY_GAME,
  defaultRecordedModesByGame,
  migrateRecordedModesByGame,
  type RecordedModesByGame,
} from './recorded-modes-filter'
import { AUTO_ANALYSE_CONSENT_VERSION, migrateAutoAnalyseConsent } from './auto-analyse-consent'
import type { ObsSceneIdentity } from './obs-scene-identity'

export type PrimaryGame = 'valorant' | 'cs2' | 'deadlock' | 'lol'

/** Toggle which highlight clip types are auto-extracted from a match recording. */
export interface ClipCaptureSettings {
  /** Single-kill highlights (routine frags). */
  singleKills: boolean
  /** Multi-kills — 3K and 4K rounds. */
  multiKills: boolean
  /** Aces — 5K rounds. */
  aces: boolean
  /** Clutch rounds (1vX won). */
  clutches: boolean
  /** Your own deaths (Valorant), opening deaths first — capped per match. */
  deaths: boolean
  /** League objectives (Baron, Dragon, Herald, towers) — capped per match. */
  objectives: boolean
}

export const DEFAULT_CLIP_CAPTURE: ClipCaptureSettings = {
  singleKills: true,
  multiKills: true,
  aces: true,
  clutches: true,
  deaths: true,
  objectives: true,
}

export interface AppSettings {
  /** Active game context — drives dashboard copy, settings sections, and web links. */
  primaryGame: PrimaryGame
  /** Coaching (1080p30, everyone) or creator (Pro: 1080p60 or 720p30) recording preset. */
  recordingPreset: RecordingPresetId
  recordingQuality: '720p' | '1080p'
  /** Player chose lighter recording (720p30) for a slower PC. Coaching only; off by default. */
  recordingLight: boolean
  recordingBitrate: number // typical Mbps for size estimates — derived from recordingPreset
  recordingFps: 24 | 30 | 60
  audioEnabled: boolean
  /**
   * Opt-in: record game sound only (no mic / Discord), so clips can be shared without anyone's
   * voice (OBS 28+ on Windows; in-game voice chat is part of game sound). Off (default) = OBS
   * records whatever it captures, exactly as before, and UpForge changes no audio settings.
   */
  gameSoundOnly: boolean
  /** Custom storage root; the capture owner's profile folder is appended at runtime. */
  savePath: string
  launchOnStartup: boolean
  /** Setup asked "Start UpForge with Windows?" and stored the answer (launch-on-startup-choice.ts). */
  launchOnStartupPromptAnswered?: boolean
  autoDelete: boolean // delete recording after successful upload
  /**
   * Legacy Valorant-only mode list. Kept in sync with recordedModesByGame.valorant
   * for older dashboard / IPC consumers.
   */
  recordedModes: string[]
  /** Per-game modes to record. Empty array for a game means record nothing for that game. */
  recordedModesByGame: RecordedModesByGame
  autoAnalyse: boolean // automatically upload & analyse after game ends
  /** Versioned proof that auto-analysis was chosen after the explicit-consent migration. */
  autoAnalyseConsentVersion: 1
  /** The player answered the onboarding / first post-game "analyse automatically?" choice. */
  autoAnalysePromptAnswered?: boolean
  firstRun: boolean
  /** Set after welcome / onboarding wizard — avoids re-prompting on every launch */
  onboardingComplete?: boolean
  /** Recording verification in this wizard session at completion; absent for older clients. */
  onboardingRecordingVerified?: boolean
  /** Onboarding finished locally but the API campaign-complete call has not succeeded yet. */
  onboardingCampaignSyncPending?: boolean
  /** Why the latest match was not recorded; shown on Home until dismissed (a toast is missed in-game). */
  lastSkippedMatch?: { game: string; message: string; at: number } | null
  /** Resumable guided match that grants one server-authorised bonus analysis. */
  onboardingMatchMission?: {
    active: boolean
    game: PrimaryGame
    startedAt: number
    previousValorantModes?: string[]
    previousAutoAnalyse?: boolean
    previousFullMatchRecording?: boolean
    adminTest?: boolean
    /** Server accepted the one-time bonus; keep mission UI active while analysis finishes. */
    bonusClaimedJobId?: string
    /** The player has confirmed that the live OBS preview shows Valorant. */
    captureConfirmedAt?: number
    /** Capture recovery attempts during this guided mission. */
    captureRetryCount?: number
  } | null
  /** Which monitor to capture. 'auto' detects from the game window; numbers are 0-based display index. */
  captureMonitor: 'auto' | number
  /** Last completed analysis insight — persisted for dashboard display */
  lastInsight?: { text: string; score: number; agent: string | null; analysisId: number | null; date: string; /** Missing on entries saved before 3.2.4 (all Valorant). */ game?: string } | null
  /** Rolling RPG-style skill scores updated after each analysis */
  skillProfile?: import('../../src/lib/skill-profile').SkillProfileSnapshot | null
  /** Previous snapshot for trend arrows on dashboard */
  skillProfilePrevious?: import('../../src/lib/skill-profile').SkillProfileSnapshot | null
  /** Process names to auto-kill when a game is detected starting */
  pregameKillList: string[]
  /** Auto-delete local-only clips older than this many days (0 = disabled) */
  clipRetentionDays: number
  /** Auto-delete routine kill clips older than this many days (0 = disabled). Clutches, aces, bookmarks, and favorites are kept. */
  clipKillRetentionDays: number
  /**
   * Which auto-extracted highlight clips to keep after a match.
   * Manual hotkey bookmarks are always saved regardless of these toggles.
   */
  clipCapture: ClipCaptureSettings
  /**
   * Burn the UpForge logo into shareable clips. Pro only — free clips always show it.
   * Default on.
   */
  showClipWatermark: boolean
  /** Auto-delete local-only match recordings older than this many days (0 = disabled) */
  recordingRetentionDays: number
  /** Cap on local match recordings, GB (10–200). Over it, analysed matches already in the cloud are cleared oldest first. */
  recordingStorageCapGb: number
  /** Rebound global hotkeys (action → Electron accelerator). Missing actions use F8/F9/F10. */
  hotkeyBindings?: Partial<Record<'save-clip' | 'toggle-overlay' | 'take-screenshot', string>>
  /** When false, only save replay-buffer highlight clips (no full-match VOD). */
  fullMatchRecording: boolean
  /**
   * Opt-in: queues left out of "Record game modes" (Deathmatch, Wingman…) still get a clips-only
   * session (replay buffer, no full video), so the clip hotkey works there. Default off.
   */
  clipsInOtherModes?: boolean
  /**
   * Opt-in (default off): in clips-only sessions, save the replay buffer automatically on live
   * game events (CS2 kills, Valorant round ends). Off = only the clip hotkey saves.
   */
  liveAutoClips?: boolean
  /** Play a sound when a notification fires */
  notificationSound: boolean
  /** Show match status in Discord Rich Presence (requires Discord desktop + activity sharing on) */
  discordRichPresence: boolean
  /** Switch the game tab when a game's in-game process starts and nothing is recording (default on). */
  autoSwitchGameTab: boolean
  /** Offer a short trainer warm-up when Valorant, CS2 or Deadlock opens (default on; warmup-prompt.ts). */
  warmupPrompt: boolean
  /** Rank Up Challenge v2: a quiet notification when a weekly check-in opens (default on; rank-up-challenge.ts). */
  rankUpReminders?: boolean
  /**
   * How in-game hotkey feedback is delivered.
   * - notifications: Windows toasts + beep (works in Valorant fullscreen)
   * - overlay: in-game overlay only (needs Windowed Fullscreen in Valorant)
   * - all: both channels
   */
  inGameFeedback: 'notifications' | 'overlay' | 'all'
  /** Last detected hardware encoder — cached to skip detection on next launch */
  cachedEncoder: string | null
  /** Whether ddagrab was available last launch */
  cachedUseDdagrab: boolean | null
  /** Override path for the CS2 demo directory (undefined = auto-detect via Steam registry) */
  cs2DemoDir?: string
  /** Override Steam/in-game name for CS2 demo kill matching (undefined = auto-detect) */
  cs2SteamName?: string
  /** Per-install secret CS2 GSI must echo in auth.token (written into the GSI cfg). */
  cs2GsiAuthToken?: string
  /** Port the CS2 GSI server last bound (fallback when 3001 is busy); written into the GSI cfg. */
  cs2GsiPort?: number
  /** Developer / admin mode — unlocked by tapping the version number 5 times in Settings */
  devModeEnabled: boolean
  /** Download VALORANT match replays from Riot after each match and upload them for replay-based coaching */
  valorantReplayUpload: boolean
  /** Also sync Unrated and Swiftplay replays (default off: Competitive and Premier only). Counts toward the replay limit. */
  valorantReplayOtherModes: boolean
  /** OBS WebSocket recording — always on; kept for settings migration */
  obsEnabled: boolean
  /** OBS WebSocket host (default: localhost) */
  obsHost: string
  /** OBS WebSocket port (default: 4455, OBS 28+) */
  obsPort: number
  /** OBS WebSocket password (leave empty if auth is disabled in OBS) */
  obsPassword: string
  /** Replay buffer length in seconds — how much footage to save per kill clip */
  obsReplayBufferSeconds: number
  /** Keep the streamer's active OBS scene when a match starts (do not auto-switch to UpForge). */
  obsPreserveActiveScene: boolean
  /**
   * Streamer mode (off by default): when OBS is streaming or the virtual camera is on, record the
   * live program scene with the player's own OBS settings instead of refusing the match.
   */
  obsStreamerMode: boolean
  /** Games whose default capture recorded black/frozen in a match; UpForge uses WGC for them. */
  obsCaptureFallbackGames?: string[]
  /**
   * Off by default: a black/frozen capture mid-match only shows a notice. On: UpForge switches
   * that game's OBS capture to Windows Graphics Capture automatically.
   */
  obsAutoCaptureFix: boolean
  /** Stable identity of the UpForge-created gameplay scene, scoped to its OBS collection. */
  obsGameplayScene?: ObsSceneIdentity
  /** OBS-owned, non-gameplay files that orphan recovery must not import as matches. */
  obsNonMatchRecordingPaths?: string[]
  /** One-time migration: force UpForge scene switch default (v2). */
  obsPreserveSceneDefaultV2?: boolean
  /** One-time migration: old installs had "Open results in browser" on by default; turned off once. */
  autoOpenBrowserInAppV1?: boolean
  /** Milliseconds to wait for OBS outputActive after StartRecord (env UPFORGE_OBS_RECORD_VERIFY_MS overrides). */
  obsRecordVerifyMs?: number
  /** ISO timestamp when OBS preflight last passed. */
  obsSetupPassedAt?: string
  /** True when OBS scene/capture preflight last passed. */
  obsPreflightPassed?: boolean
  /** Mouse & trainer sensitivity settings */
  trainerMouse: {
    dpi: number
    /** The game whose sensitivity scale the trainer copies (src/lib/trainer-games.ts). */
    game: TrainerGame
    /** The current game's sensitivity and FOV; every game's own are kept in `perGame`. */
    sensitivity: number
    fov: number
    rawInput: boolean
    pollingRate: 125 | 250 | 500 | 1000 | 2000 | 4000
    movementSpeed: number   // m/s — how fast the player moves in trainer scenarios
    trainerVolume: number   // 0–100 — hit/miss sound volume
    scopedMultiplier: number // 0.1–3.0 — in-game Scoped Sensitivity Multiplier (Operator Hold)
    /** Sensitivity and FOV last used for each game, so a game switch never keeps another game's number. */
    perGame: TrainerAimByGame
    /** `windowed` starts the trainer in a window (`--upforge-windowed`); `fullscreen` is the trainer's own choice. */
    windowMode: TrainerWindowMode
    vsync: boolean
    /** Frame cap: 0 = no cap, else 30–1000 (trainer default 360). */
    maxFps: number
    /** Colour of targets and enemy heads (`target_palette`; trainers 1.14.0 and later). */
    targetPalette: TrainerTargetPalette
  }
  /** Crosshair appearance for the aim trainer */
  crosshairSettings: {
    version: number     // 2: sizes in screen px, both offsets from the centre (src/lib/crosshair.ts)
    colorIndex: number  // 0=white, 1=green, 2=yellow, 3=cyan, 4=pink, 5=red, 6=custom
    customColor: string // hex without '#', e.g. '00FF6B'
    dotShow: boolean
    dotSize: number     // square dot width, 1–6 px
    dotOpacity: number  // 0–1
    innerShow: boolean
    innerThickness: number // 0–10 px
    innerLength: number    // 0–20 px
    innerOffset: number    // 0–20 px from the centre
    innerOpacity: number   // 0–1
    outerShow: boolean
    outerThickness: number // 0–10 px
    outerLength: number    // 0–10 px
    outerOffset: number    // 0–40 px from the centre
    outerOpacity: number
    shadowShow: boolean  // the outline
    outlineThickness: number
    outlineOpacity: number
  }
  /** Auto-open the results page in the browser when analysis completes */
  autoOpenBrowser: boolean
  /**
   * When true, cloud-archived VODs may be used for anonymised model training (separate from storage).
   * Does not affect analysis quota.
   */
}

export type InGameFeedbackMode = AppSettings['inGameFeedback']

function applyRecordingPresetFields(
  settings: Partial<AppSettings>,
  allowCreator = true,
): Pick<
  AppSettings,
  'recordingPreset' | 'recordingQuality' | 'recordingBitrate' | 'recordingFps'
> {
  const resolved = resolveRecordingOutput({
    recordingPreset: settings.recordingPreset,
    recordingQuality: settings.recordingQuality,
    lightRecording: settings.recordingLight,
    allowCreator,
  })
  return {
    recordingPreset: resolved.recordingPreset,
    recordingQuality: resolved.quality,
    recordingBitrate: resolved.bitrate,
    recordingFps: resolved.fps,
  }
}

const DEFAULTS: AppSettings = {
  primaryGame: 'valorant',
  ...applyRecordingPresetFields({ recordingPreset: 'coaching' }),
  recordingLight: false,
  audioEnabled: true,
  gameSoundOnly: false,
  savePath: '',
  launchOnStartup: false,
  autoDelete: true,
  recordedModes: [...DEFAULT_RECORDED_MODES_BY_GAME.valorant],
  recordedModesByGame: defaultRecordedModesByGame(),
  autoAnalyse: false,
  autoAnalyseConsentVersion: AUTO_ANALYSE_CONSENT_VERSION,
  firstRun: true,
  onboardingMatchMission: null,
  captureMonitor: 'auto',
  pregameKillList: [],
  clipRetentionDays: 0,
  clipKillRetentionDays: 0,
  clipCapture: { ...DEFAULT_CLIP_CAPTURE },
  showClipWatermark: true,
  recordingRetentionDays: 14,
  recordingStorageCapGb: DEFAULT_RECORDING_STORAGE_CAP_GB,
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
  obsHost: '127.0.0.1',
  obsPort: 4455,
  obsPassword: '',
  obsReplayBufferSeconds: 30,
  obsPreserveActiveScene: false,
  obsStreamerMode: false,
  obsAutoCaptureFix: false,
  trainerMouse: normalizeTrainerMouse(null),
  crosshairSettings: { ...DEFAULT_CROSSHAIR_SETTINGS },
  autoOpenBrowser: false,
}

export class SettingsManager {
  private settings: AppSettings
  private filePath: string

  constructor() {
    const userDataPath = app.getPath('userData')
    this.filePath = path.join(userDataPath, 'settings.json')
    DEFAULTS.savePath = path.join(userDataPath, 'recordings')
    this.settings = this.load()
  }

  private load(): AppSettings {
    try {
      let parsed = this.readSettingsJson()
      // Migrate from old recordingMode field
      if (parsed.recordingMode !== undefined && parsed.recordedModes === undefined) {
        const ALL_MODES = [
          'COMPETITIVE', 'PREMIER', 'CLASSIC', 'DEATHMATCH', 'SPIKERUSH',
          'SWIFTPLAY', 'TEAMDEATHMATCH', 'SNOWBALL', 'SHOOTING_RANGE',
        ]
        parsed.recordedModes = parsed.recordingMode === 'all' ? ALL_MODES : ['COMPETITIVE', 'PREMIER']
        delete parsed.recordingMode
      }
      // Guard against null/non-array recordedModes from corrupted saves
      if (!Array.isArray(parsed.recordedModes)) {
        delete parsed.recordedModes
      }
      // localhost → 127.0.0.1: on Windows localhost often resolves to IPv6 while OBS listens on IPv4
      if (parsed.obsHost === 'localhost') {
        parsed.obsHost = '127.0.0.1'
      }
      parsed = migrateOnboardingFlags(parsed)
      const autoAnalyseConsent = migrateAutoAnalyseConsent(parsed)
      parsed = autoAnalyseConsent.settings
      const beforeMigrate = parsed.obsPreserveSceneDefaultV2 === true
      parsed = migrateObsPreserveSceneDefaultV2(parsed)
      const autoOpenBrowserMigrate = migrateAutoOpenBrowserInApp(parsed)
      parsed = autoOpenBrowserMigrate.settings
      // Migrate trainerMouse.game → primaryGame for existing installs
      if (!parsed.primaryGame && parsed.trainerMouse?.game) {
        const g = parsed.trainerMouse.game
        if (g === 'valorant' || g === 'cs2' || g === 'deadlock') {
          parsed.primaryGame = g
        }
      }
      const merged = { ...DEFAULTS, ...parsed, obsEnabled: true }
      // Nested object — deep-merge so partial/legacy saves keep sensible defaults.
      merged.clipCapture = { ...DEFAULT_CLIP_CAPTURE, ...(parsed.clipCapture ?? {}) }
      merged.trainerMouse = normalizeTrainerMouse(parsed.trainerMouse)
      merged.crosshairSettings = normalizeCrosshairSettings(parsed.crosshairSettings)
      merged.recordedModesByGame = migrateRecordedModesByGame(
        Array.isArray(parsed.recordedModes) ? parsed.recordedModes : merged.recordedModes,
        parsed.recordedModesByGame,
      )
      // Keep legacy flat field aligned with Valorant for older UI/IPC.
      merged.recordedModes = [...merged.recordedModesByGame.valorant]
      if (!String(merged.savePath ?? '').trim()) {
        merged.savePath = DEFAULTS.savePath
      }
      merged.obsReplayBufferSeconds = normalizeClipLengthSeconds(merged.obsReplayBufferSeconds)
      merged.recordingStorageCapGb = normalizeRecordingStorageCapGb(merged.recordingStorageCapGb)
      const result = { ...merged, ...applyRecordingPresetFields(merged) }
      if (!beforeMigrate || autoAnalyseConsent.migrated || autoOpenBrowserMigrate.migrated) {
        try {
          this.writeFileAtomic(JSON.stringify(result, null, 2))
        } catch (err: unknown) {
          console.error('[SettingsManager] Failed to persist obs preserve-scene migration:', err)
        }
      }
      return result
    } catch {
      return {
        ...DEFAULTS,
        obsPreserveSceneDefaultV2: true,
        autoOpenBrowserInAppV1: true,
      }
    }
  }

  /** Write to a temp file and rename over settings.json so a crash mid-write can't truncate it. */
  private writeFileAtomic(contents: string): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    const tmp = `${this.filePath}.${process.pid}.tmp`
    try {
      const fd = fs.openSync(tmp, 'w')
      try {
        fs.writeFileSync(fd, contents, 'utf-8')
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      fs.renameSync(tmp, this.filePath)
      // Last good copy: the fallback if settings.json is ever unreadable on launch.
      try { fs.copyFileSync(this.filePath, `${this.filePath}.bak`) } catch { /* best effort */ }
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }) } catch { /* best effort */ }
      throw err
    }
  }

  /** settings.json, or the last good copy (settings.json.bak) when it is unreadable. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- migrated field by field below
  private readSettingsJson(): any {
    try {
      return JSON.parse(fs.readFileSync(this.filePath, 'utf-8'))
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw err
      this.preserveCorruptFile(err)
      const parsed = JSON.parse(fs.readFileSync(`${this.filePath}.bak`, 'utf-8'))
      console.warn('[SettingsManager] Restored settings from settings.json.bak')
      return parsed
    }
  }

  /** Unreadable settings fall back to defaults, but keep the original file so nothing is lost silently. */
  private preserveCorruptFile(err: unknown): void {
    const backup = path.join(path.dirname(this.filePath), `settings.corrupt-${Date.now()}.json`)
    try {
      fs.copyFileSync(this.filePath, backup)
      console.error(`[SettingsManager] settings.json unreadable — using defaults; original kept at ${backup}:`, err)
    } catch (copyErr: unknown) {
      console.error('[SettingsManager] settings.json unreadable and could not be backed up:', err, copyErr)
    }
  }

  get(): AppSettings {
    return { ...this.settings }
  }

  save(partial: Partial<AppSettings>, opts?: { allowCreator?: boolean }): AppSettings {
    if (partial.savePath !== undefined && partial.savePath !== this.settings.savePath) {
      const problem = recordingDirectoryProblem(partial.savePath)
      if (problem) throw new Error(problem)
    }
    const allowCreator = opts?.allowCreator ?? true
    const normalizedPartial = withOnboardingComplete(partial)
    const prevByGame = this.settings.recordedModesByGame
    const prevTrainerMouse = this.settings.trainerMouse
    const prevCrosshair = this.settings.crosshairSettings
    this.settings = {
      ...this.settings,
      ...normalizedPartial,
      ...applyRecordingPresetFields({ ...this.settings, ...normalizedPartial }, allowCreator),
    }
    // Trainer mouse / crosshair: a partial save keeps the other fields (and defaults for missing ones).
    // A game switch loads that game's own sensitivity and FOV (mergeTrainerMouse).
    if (normalizedPartial.trainerMouse) {
      this.settings.trainerMouse = mergeTrainerMouse(prevTrainerMouse, normalizedPartial.trainerMouse)
    }
    if (normalizedPartial.crosshairSettings) {
      this.settings.crosshairSettings = normalizeCrosshairSettings({ ...prevCrosshair, ...normalizedPartial.crosshairSettings })
    }
    // Deep-merge per-game modes when a partial map is saved.
    if (normalizedPartial.recordedModesByGame) {
      this.settings.recordedModesByGame = {
        ...prevByGame,
        ...normalizedPartial.recordedModesByGame,
      }
    } else if (!this.settings.recordedModesByGame) {
      this.settings.recordedModesByGame = defaultRecordedModesByGame()
    }
    // Keep Valorant legacy list in sync either direction.
    if (normalizedPartial.recordedModesByGame?.valorant) {
      this.settings.recordedModes = [...normalizedPartial.recordedModesByGame.valorant]
    } else if (Array.isArray(normalizedPartial.recordedModes)) {
      this.settings.recordedModesByGame = {
        ...this.settings.recordedModesByGame,
        valorant: [...normalizedPartial.recordedModes],
      }
      this.settings.recordedModes = [...normalizedPartial.recordedModes]
    } else {
      this.settings.recordedModes = [...(this.settings.recordedModesByGame?.valorant ?? this.settings.recordedModes)]
    }
    if (!String(this.settings.savePath ?? '').trim()) {
      this.settings.savePath = DEFAULTS.savePath
    }
    // Clip length / replay buffer: 10–90 s (memory grows with length; see clip-length.ts).
    this.settings.obsReplayBufferSeconds = normalizeClipLengthSeconds(this.settings.obsReplayBufferSeconds)
    this.settings.recordingStorageCapGb = normalizeRecordingStorageCapGb(this.settings.recordingStorageCapGb)
    try {
      this.writeFileAtomic(JSON.stringify(this.settings, null, 2))
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOSPC') {
        console.error('[SettingsManager] Disk full — could not save settings')
      } else {
        console.error('[SettingsManager] Failed to save settings:', err)
      }
    }
    return this.settings
  }
}
