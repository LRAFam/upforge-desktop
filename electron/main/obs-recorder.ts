import { waitForObsReady } from './obs-readiness'
import { boundObsRequests } from './obs-request-timeout'
import { describeObsError } from './obs-errors'
import { OBSWebSocket } from 'obs-websocket-js'
import { app, nativeImage } from 'electron'
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import https from 'https'
import log from 'electron-log'
import { applyReplayBufferLength } from './obs-replay-buffer-length'
import {
  CRITICAL_FREE_DISK_BYTES,
  STOP_RECORDING_FREE_DISK_BYTES,
  WARN_FREE_DISK_BYTES,
  getFreeDiskSpace,
  getFreeDiskSpaceIfKnown,
} from './disk-space'
import {
  setupUpForgeScene,
  getUpForgeSceneIdentity,
  UPFORGE_SCENE_NAME,
  UPFORGE_INPUT_NAME,
  retargetUpForgeCapture,
  fitUpForgeCaptureToCanvas,
  refitCaptureWithSettle,
  type ObsSetupResult,
  type ObsSceneSwitchOptions,
} from './obs-setup'
import { applyCrashSafeObsRecFormat, supportsHybridMp4 } from './obs-rec-format'
import { markOwnedRecordingFile } from './owned-recording-files'
import { findObsWindowString } from './game-window-finder'
import { formatObsConnectError, isObsAuthenticationFailure, obsConnectHosts } from './obs-connect'
import {
  ensureObsProfileInstalled,
  resolveObsWebSocketPassword,
} from './obs-profile-installer'
import { applyObsRecordingSettings, type ObsApplyResult } from './obs-output-settings'
import {
  applyObsAudioRouting,
  buildObsAudioRoutingPlan,
  readAudioRestoreList,
  needsGameOnlyUndo,
  readObsAudioInputs,
  resolveRecordingAudioMode,
  restoreObsAudioRouting,
  writeAudioRestoreList,
} from './obs-audio-routing'
import {
  anyObsOutputActive,
  describeLiveObsOutputs,
  enterUpForgeObsProfile,
  isAnyObsOutputLive,
  isUpForgeProfileActive,
  liveOutputsBlockSceneSwitch,
  readObsLiveOutputs,
  restorePlayerObsState,
  type PlayerObsRestore,
} from './obs-player-settings-guard'
import { prepareRecordingDirectory } from './recording-save-safety'
import {
  shouldKeepMatchOwnershipWhileDisconnected,
  shouldReleaseOwnershipAfterReconnect,
} from './obs-disconnect-guard'
import { nextUnownedClearAction } from './obs-unowned-clear'
import { resolveObsRecordVerifyMs, waitForObsRecordArmed } from './obs-start-verify'
import { ActivationError, classifyActivationError } from './activation-error-codes'
import {
  buildRetargetMutationFlags,
  buildSetupMutationFlags,
  shouldReclaimAfterProcessDeath,
} from './obs-watchdog-policy'
import { isObsProcessRunning } from './obs-process'
import { obsLifecycleAges } from './obs-lifecycle-stamps'
import type { RecorderConfig } from './recorder'
import { assessCaptureFrame, type CaptureFrameQuality } from './capture-frame-quality'
import { withTimeout } from './promise-timeout'
import { readStatusPatiently, waitForRecordingProgress, waitForRecordingStopped } from './obs-record-progress'
import { OutputBytesTrail, classifyOutputStall, fileGrew, type OutputSample, type OutputStallKind } from './obs-output-stall'
import { clearObsTestRecording, isObsTestRecording, withObsRecordingOperation } from './obs-recording-operation'
import { isRegisteredObsScene, type ObsSceneIdentity } from './obs-scene-identity'
import {
  CAPTURE_HEALTH_FIRST_CHECK_MS,
  CAPTURE_HEALTH_RECHECK_MS,
  CAPTURE_HEALTH_SAMPLES,
  CAPTURE_HEALTH_SAMPLE_GAP_MS,
  WGC_WINDOW_CAPTURE_METHOD,
  captureHealthMessage,
  decideCaptureHealthAction,
  frameFingerprint,
  judgeCaptureHealth,
  type CaptureHealthAction,
  type CaptureHealthSample,
  type CaptureHealthVerdict,
} from './capture-health'
import { gameLabel, setObsCaptureFallbackGames } from './game-config'

type CapturePreviewResult =
  | { ok: true; dataUrl: string; quality: CaptureFrameQuality }
  | { ok: false; error: string }

export interface OBSSettings {
  host: string
  port: number
  password: string
  replayBufferSeconds: number
  /** When true, do not switch OBS to the UpForge scene on connect/record (for custom stream layouts). */
  obsPreserveActiveScene: boolean
  /** Milliseconds to wait for outputActive after StartRecord. */
  obsRecordVerifyMs?: number
  obsGameplayScene?: ObsSceneIdentity
  /**
   * Streamer mode (off by default): while OBS is streaming or the virtual camera is on and the
   * program scene is not the UpForge scene, record the player's own program output with their
   * own OBS settings instead of refusing the match. The stream itself is never touched.
   */
  obsStreamerMode?: boolean
  /** Games whose default capture recorded black/frozen in a match; they use WGC window capture. */
  obsCaptureFallbackGames?: string[]
  /**
   * Off by default: a black/frozen capture only gets a notice. On: UpForge switches that game's
   * capture to Windows Graphics Capture (and keeps obsCaptureFallbackGames in use).
   */
  obsAutoCaptureFix?: boolean
}

/** What the in-match capture check found and did. */
export interface CaptureHealthEvent {
  game: string
  verdict: 'black' | 'frozen'
  action: Exclude<CaptureHealthAction, 'none'>
  message: string
}

export interface OBSStatus {
  connected: boolean
  recording: boolean
  replayBufferActive: boolean
  outputPath: string | null
  lastError: string | null
  /** obs-websocket version (kept under this name for older callers). */
  obsVersion: string | null
  /** OBS Studio version from GetVersion. */
  obsStudioVersion: string | null
  /** Last UpForge → OBS recording sync (resolution / fps). */
  lastApplied: {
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

interface LiveKillEvent {
  EventID: number
  EventName: string
  EventTime: number
  KillerName?: string
  VictimName?: string
  Assistants?: string[]
}

/**
 * OBSRecorder — match recording via OBS WebSocket (obs-websocket v5, OBS 28+).
 *
 * Provides two complementary recording modes running simultaneously:
 *   1. Full match VOD: StartRecord on game start, StopRecord on game end.
 *      Output is H.264 in a crash-safe container (Hybrid MP4 on OBS 30.2+, MKV otherwise).
 *   2. Replay buffer: A rolling N-second buffer. SaveReplayBuffer is triggered
 *      automatically on each player kill detected via the Riot Live Client API,
 *      giving near-instant clips during the match.
 *
 * Public interface is intentionally compatible with DesktopRecorder so index.ts
 * can use either without branching. OBS-specific extras (saveReplayClip,
 * connectOBS, getOBSStatus) are additive.
 */
export interface ReplayClipSavedMeta {
  eventTimeSec?: number
  victimName?: string
  /** Clip label; default 'kill' (Live Client kill poll). */
  trigger?: 'kill' | 'multikill' | 'ace' | 'hotkey' | 'manual'
  title?: string
  killCount?: number
  round?: number | null
  /** ms into the capture when the moment happened (end of the saved buffer for hotkey saves). */
  momentOffsetMs?: number
}

type RecordingDiagnostics = {
  game: string | null; stage: string | null; output_active: boolean | null;
  output_bytes: number | null; verify_ms: number | null;
  output_paused: boolean | null; no_progress_ms: number | null;
  /** Age of the last successful GetRecordStatus sample when the latest one failed. */
  output_sample_age_ms: number | null; output_sample_failed: boolean | null;
  /** WebSocket close details from the last OBS disconnect (code 1006 = socket lost, 1001 = OBS closing). */
  obs_close_code: number | null; obs_close_reason: string | null;
  /** How long the WebSocket had been up, and when UpForge last launched or closed OBS (null = never). */
  obs_connected_for_ms: number | null;
  obs_launched_by_upforge_ms_ago: number | null; obs_closed_by_upforge_ms_ago: number | null;
  /** Recording file size on disk at the last progress check (null = unknown). */
  file_bytes: number | null;
  /** OBS byte counter and file size around a stall, oldest first (numbers only). */
  output_bytes_trail: OutputSample[] | null;
  /** Why the recording was declared stalled; null when it was not. */
  output_stall_kind: OutputStallKind | null;
  /** OBS's counter went flat while the file kept growing, so the recording was kept going. */
  status_stale_while_file_grew: boolean | null;
  /** Bytes of the partial recording left on disk after a stall (it is never deleted). */
  partial_file_bytes: number | null;
  /** Why UpForge did not switch OBS to its gameplay scene at match start (null = it did). */
  scene_switch_skipped: string | null;
  /** OBS's answer when the gameplay scene switch was refused (no scene names). */
  scene_switch_error: string | null;
  /** After the failed scene check: the program scene is named "UpForge" (identity mismatch) or not. */
  program_scene_named_upforge: boolean | null;
  /** Last RecordStateChanged outputState from OBS (e.g. OBS_WEBSOCKET_OUTPUT_STOPPED). */
  obs_record_state: string | null;
  /** How long before the output was found inactive OBS reported that state. */
  obs_record_state_age_ms: number | null;
  /**
   * OBS reported STOPPING before the output ended: something asked it to stop (the OBS stop
   * button, a hotkey, another plugin). False = OBS ended the output itself (encoder or write error).
   */
  obs_stop_requested_in_obs: boolean | null;
  /** UpForge kept the file OBS ended early and passed it on for the match (no data was lost). */
  obs_ended_file_kept: boolean | null;
  /** Free space on the recording drive when OBS ended the output (bytes; null = unknown). */
  free_disk_bytes_at_end: number | null;
  /** Last in-match capture check (black / frozen / ok / unknown); null = not run yet. */
  capture_health: CaptureHealthVerdict | null;
  /** In-match capture fix UpForge applied (or asked for), if any. */
  capture_health_action: CaptureHealthAction | null;
  /** Streamer mode recorded the player's own program output (OBS was live). */
  streamer_mode: boolean | null;
}

function emptyRecordingDiagnostics(game: string | null): RecordingDiagnostics {
  return {
    game, stage: game === null ? null : 'preflight', output_active: null, output_bytes: null, verify_ms: null,
    output_paused: null, no_progress_ms: null, output_sample_age_ms: null, output_sample_failed: null,
    obs_close_code: null, obs_close_reason: null,
    obs_connected_for_ms: null, obs_launched_by_upforge_ms_ago: null, obs_closed_by_upforge_ms_ago: null,
    file_bytes: null, output_bytes_trail: null, output_stall_kind: null,
    status_stale_while_file_grew: null, partial_file_bytes: null,
    scene_switch_skipped: null, scene_switch_error: null, program_scene_named_upforge: null,
    obs_record_state: null, obs_record_state_age_ms: null, obs_stop_requested_in_obs: null,
    obs_ended_file_kept: null, free_disk_bytes_at_end: null,
    capture_health: null, capture_health_action: null, streamer_mode: null,
  }
}

/**
 * Match start could not land on the UpForge scene. Says why UpForge did not switch itself, so
 * the player (and the error report) can tell a setting from a live stream or a refused switch.
 */
export function wrongGameplaySceneMessage(keepSceneSetting: boolean, liveOutputs: string | null): string {
  const base = 'Switch OBS to the registered UpForge gameplay scene before starting match capture.'
  if (keepSceneSetting) return `${base} "Keep my active OBS scene" is on in UpForge settings.`
  if (liveOutputs) return `${base} UpForge leaves your scene alone while OBS is live (${liveOutputs}).`
  return `${base} OBS did not switch to it.`
}

const MAX_CLOSE_REASON_CHARS = 120

/** obs-websocket-js passes an OBSWebSocketError ({ code, message }) to ConnectionClosed. */
function describeObsClose(err: unknown): { code: number | null; reason: string | null } {
  if (!err || typeof err !== 'object') return { code: null, reason: null }
  const { code, message } = err as { code?: unknown; message?: unknown }
  const reason = typeof message === 'string' && message.trim() ? message.trim().slice(0, MAX_CLOSE_REASON_CHARS) : null
  return { code: typeof code === 'number' && Number.isFinite(code) ? code : null, reason }
}

/** How long a clips-only start waits for OBS to confirm the replay buffer is running. */
const CLIPS_ONLY_REPLAY_VERIFY_MS = 5_000

export class OBSRecorder {
  private _obs = boundObsRequests(new OBSWebSocket())
  private _capturePreviewInFlight: Promise<CapturePreviewResult> | null = null
  private _connected = false
  private _recording = false
  /** True only when UpForge called start() — ignores manual OBS recordings for promo/streaming. */
  private _matchOwnedRecording = false
  /** Blocks reclaiming OBS output briefly after stop — avoids mux tail being treated as a new match. */
  private _reclaimBlockedUntil = 0
  private _recordingFailure: string | null = null
  private _stopInFlight: Promise<string | null> | null = null
  private _progressTimer: ReturnType<typeof setTimeout> | null = null
  private _progressGeneration = 0
  private _verifyingStart = false

  private static readonly POST_STOP_RECLAIM_COOLDOWN_MS = 45_000

  private _noteRecordingStopped(): void {
    this._reclaimBlockedUntil = Date.now() + OBSRecorder.POST_STOP_RECLAIM_COOLDOWN_MS
  }
  private _replayBufferActive = false
  private _startedAt: number | null = null
  private _gameplayRefitDone = false
  private _outputPath: string | null = null
  /** File from our match after OBS confirmed idle, before the match-end caller finalized it. */
  private _releasedMatchOutputPath: string | null = null
  /** When the released match file started recording (for timeline offsets if it is chosen). */
  private _releasedMatchStartedAt: number | null = null
  /**
   * Earlier files of the current match: the output ended (OBS stopped it, or the drive ran low)
   * and the player then started recording again on the gameplay scene. The match end uploads the
   * most complete part instead of only the last one; the others stay on disk.
   */
  private _earlierMatchParts: Array<{ path: string; startedAt: number | null }> = []
  private _matchPartChoice: Promise<string | null> | null = null
  /** Start time of the part the match end chose when it was not the last one (read once). */
  private _chosenPartStartedAt: number | null = null
  /** Folder the current match records into — watched for free space while recording. */
  private _recordingSaveDir: string | null = null
  private _finalizingOutputPath: string | null = null
  /** Player profile/scene UpForge switched away from for a match; put back after stop. */
  private _playerObsRestore: PlayerObsRestore | null = null
  private _lastError: string | null = null
  private _obsVersion: string | null = null
  /** OBS Studio version from GetVersion — used for crash-safe recording format. */
  private _obsStudioVersion: string | null = null
  private _noAudio = false
  private _startupWarning: string | null = null
  private _lastApplied: OBSStatus['lastApplied'] = null

  // Live kill polling state
  private _liveKillGeneration = 0
  private _killPollInFlight: number | null = null
  private _playerFetchInFlight: number | null = null
  private _liveKillPollTimer: ReturnType<typeof setInterval> | null = null
  private _seenKillIds = new Set<number>()
  private _localPlayerName: string | null = null
  /** Wall-clock recording offsets stamped when Live Client reports a kill. */
  private _liveKillStamps: Array<{
    eventTimeSec: number
    recordingOffsetMs: number
    victimName?: string
    stampedAt: number
  }> = []

  // Replay clip save — resolves when ReplayBufferSaved fires
  private _pendingReplaySave: ((path: string) => void) | null = null
  private _pendingReplayMeta: ReplayClipSavedMeta | undefined
  // Guard: only one SaveReplayBuffer in-flight at a time — prevents _pendingReplaySave clobber
  private _savingReplay = false
  /** Last RecordStateChanged state OBS sent for the match output, and when. */
  private _lastRecordState: { state: string; at: number; sawStopping: boolean } | null = null
  /** Debounce transient RecordStateChanged outputActive=false while OBS is still muxing. */
  private _recordInactiveSettleTimer: ReturnType<typeof setTimeout> | null = null
  private _replayInactiveSettleTimer: ReturnType<typeof setTimeout> | null = null
  /** Retry WebSocket connect while a match-owned session lost OBS control. */
  private _reconnectTimer: ReturnType<typeof setInterval> | null = null

  private _disconnectedDuringRecording = false
  /** Set when OBS process exits while match-owned — avoids double reclaim. */
  private _obsProcessDiedDuringMatch = false
  private _clipsOnlySession = false
  /** This match records the player's live program output (streamer mode), not the UpForge scene. */
  private _streamerSession = false
  private _captureHealthTimer: ReturnType<typeof setTimeout> | null = null
  private _captureHealthGeneration = 0
  private _lastConnectWarnAt = 0
  /** Last game OBS capture was pointed at — used to force refresh on game switches. */
  private _lastCaptureGame: string | null = null
  private _gameplaySceneIdentity: ObsSceneIdentity | null = null
  /** Scene classification captured when an OBS-owned recording starts. */
  private _unownedRecordingStartedOnGameplay: boolean | null = null
  private _unownedRecordingSceneCheck: Promise<boolean> | null = null
  private _unownedRecordingPath: string | null = null

  onStatusChange?: (recording: boolean, error?: string, phase?: 'start' | 'stop') => void
  onReplayClipSaved?: (path: string, trigger: string, meta?: ReplayClipSavedMeta) => void
  /** Fired when connection state changes. `error` is set only for unexpected disconnects. */
  onConnectionChange?: (connected: boolean, error?: string | null) => void
  /** Fired when WebSocket reconnects mid-match and OBS output is reclaimed. */
  onRecoveredDuringMatch?: () => void
  /** Fired once when OBS process exits while match-owned (not mere WS drop). */
  onObsProcessDiedDuringMatch?: () => void
  /** Every stop retry failed while OBS may still be recording — ownership is kept. */
  onStopGaveUp?: (message: string) => void
  /**
   * The drive ran low mid-match, so UpForge stopped the recording cleanly. `outputPath` is
   * the footage recorded so far (kept for the match end), or null when the stop failed.
   */
  onDiskSpaceStop?: (info: { freeBytes: number; outputPath: string | null }) => void
  /**
   * OBS ended the match recording on its own (stop button, encoder or write error). The file it
   * finished is kept for the match end (`outputPath`), or null when it could not be finalised.
   */
  onObsEndedRecording?: (info: { outputPath: string | null; stopRequestedInObs: boolean | null }) => void
  /** A stalled recording was stopped cleanly after all: the recorded part goes to the match end. */
  onStalledRecordingKept?: () => void
  /** The in-match capture check found a black or frozen picture (see capture-health.ts). */
  onCaptureHealth?: (event: CaptureHealthEvent) => void

  /** Suppress ConnectionClosed while we intentionally tear down before reconnecting. */
  private _suppressConnectionEvents = false
  private _connectInFlight: Promise<{ ok: boolean; error?: string; version?: string; setup?: ObsSetupResult }> | null = null

  constructor(
    private getSettings: () => OBSSettings,
    private getRecordingConfig?: () => RecorderConfig | undefined,
    private getPrimaryGame?: () => string,
    private onGameplaySceneIdentity?: (identity: ObsSceneIdentity) => void,
    private onNonGameplayRecordingPath?: (filePath: string) => void,
  ) {
    this._obs.on('ReplayBufferSaved', ({ savedReplayPath }) => {
      log.info('[OBSRecorder] Replay buffer saved:', savedReplayPath)
      if (this._pendingReplaySave) {
        const resolve = this._pendingReplaySave
        this._pendingReplaySave = null
        resolve(savedReplayPath)
      }
      this.onReplayClipSaved?.(savedReplayPath, 'replay-buffer', this._pendingReplayMeta)
      this._pendingReplayMeta = undefined
    })

    this._obs.on('RecordStateChanged', ({ outputActive, outputPath, outputState }) => {
      if (isObsTestRecording(this._obs)) return
      if (outputPath) this._outputPath = outputPath
      this._noteRecordState(outputState)
      // STOPPING events can still report active. The stop operation owns state until confirmed.
      if (this._verifyingStart || this._stopInFlight || this._recordingFailure) return
      if (!this._matchOwnedRecording) {
        if (outputActive) {
          this._unownedRecordingPath = outputPath ?? null
          const sceneCheck = this.isCurrentProgramSceneGameplay()
          this._unownedRecordingSceneCheck = sceneCheck
          void sceneCheck.then((isGameplay) => {
            if (this._unownedRecordingSceneCheck !== sceneCheck) return
            this._unownedRecordingStartedOnGameplay = isGameplay
            log.info('[OBSRecorder] OBS-owned recording started on', isGameplay ? 'UpForge gameplay scene' : 'non-gameplay scene')
            if (!isGameplay && this._unownedRecordingPath) {
              this.onNonGameplayRecordingPath?.(this._unownedRecordingPath)
            }
          })
        } else {
          const startedOnGameplay = this._unownedRecordingStartedOnGameplay
          const sceneCheck = this._unownedRecordingSceneCheck
          const finishedPath = outputPath ?? this._unownedRecordingPath
          if (finishedPath && (startedOnGameplay === false || (startedOnGameplay == null && sceneCheck))) {
            void Promise.resolve(startedOnGameplay ?? sceneCheck).then((isGameplay) => {
              if (!isGameplay) {
                log.info('[OBSRecorder] Excluding non-gameplay OBS recording from match recovery:', finishedPath)
                this.onNonGameplayRecordingPath?.(finishedPath)
              }
            })
          }
          this._unownedRecordingStartedOnGameplay = null
          this._unownedRecordingSceneCheck = null
          this._unownedRecordingPath = null
        }
        return
      }

      if (outputActive) {
        if (this._recordInactiveSettleTimer) {
          clearTimeout(this._recordInactiveSettleTimer)
          this._recordInactiveSettleTimer = null
        }
        const wasRecording = this._recording
        this._recording = true
        if (!wasRecording) this.onStatusChange?.(true)
        return
      }

      // OBS can emit transient outputActive=false while still recording — confirm before UI updates.
      if (this._recordInactiveSettleTimer) clearTimeout(this._recordInactiveSettleTimer)
      this._recordInactiveSettleTimer = setTimeout(() => {
        this._recordInactiveSettleTimer = null
        void this._confirmRecordingInactive()
      }, 1_500)
    })

    this._obs.on('ReplayBufferStateChanged', ({ outputActive }) => {
      this._replayBufferActive = outputActive
      if (this._replayInactiveSettleTimer) {
        clearTimeout(this._replayInactiveSettleTimer)
        this._replayInactiveSettleTimer = null
      }
      // In clips-only mode the replay buffer is the only capture output: losing it mid-match
      // means no clips, so confirm (transient events happen) and then report it truthfully.
      if (outputActive || !this._clipsOnlySession || !this._matchOwnedRecording || this._verifyingStart) return
      this._replayInactiveSettleTimer = setTimeout(() => {
        this._replayInactiveSettleTimer = null
        void this._confirmReplayBufferInactive()
      }, 1_500)
    })

    this._obs.on('ConnectionClosed', (closeError?: unknown) => {
      if (this._suppressConnectionEvents) return
      const close = describeObsClose(closeError)
      // Close code tells socket loss (1006) from OBS shutting down (1001) in the error report.
      Object.assign(this._startDiagnostics, {
        obs_close_code: close.code,
        obs_close_reason: close.reason,
        obs_connected_for_ms: this._connectedAt === null ? null : Math.max(0, Date.now() - this._connectedAt),
        ...obsLifecycleAges(),
      })
      this._connectedAt = null
      log.warn('[OBSRecorder] OBS disconnected', close.code ?? '', close.reason ?? '')
      const wasConnected = this._connected
      this._connected = false
      if (this._matchOwnedRecording && (this._recording || this._startedAt)) {
        this._disconnectedDuringRecording = true
        // Keep _startedAt — OBS often keeps recording locally after WebSocket drops.
        if (this._recording) {
          this._recording = false
          this._stopLiveKillPoll()
          this.onStatusChange?.(false, 'OBS disconnected during recording')
        }
        // Do NOT release ownership here — "can't reach OBS" ≠ "OBS stopped".
        // Reconnect loop reclaims if output is still active; match-end stop() finalizes.
        this._startReconnectLoop()
      }
      if (wasConnected) {
        this.onConnectionChange?.(false, 'OBS disconnected')
      }
    })
  }

  // ── Connection ──────────────────────────────────────────────────────────────

  async connect(): Promise<{ ok: boolean; error?: string; version?: string; setup?: ObsSetupResult }> {
    if (this._connectInFlight) return this._connectInFlight
    if (this._connected) {
      return { ok: true, version: this._obsVersion ?? undefined }
    }

    this._connectInFlight = this._connectOnce()
    try {
      return await this._connectInFlight
    } finally {
      this._connectInFlight = null
    }
  }

  private async _connectOnce(): Promise<{ ok: boolean; error?: string; version?: string; setup?: ObsSetupResult }> {
    const { host, port, password, replayBufferSeconds } = this.getSettings()
    const effectivePassword = resolveObsWebSocketPassword(password)
    ensureObsProfileInstalled(effectivePassword, port || 4455)
    const hosts = obsConnectHosts(host)
    let lastRawError = 'OBS not reachable'

    // Clear stale socket state from a prior failed attempt (do not treat as user-visible disconnect).
    this._suppressConnectionEvents = true
    try {
      await this._obs.disconnect()
    } catch { /* not connected */ }
    this._suppressConnectionEvents = false
    this._connected = false

    for (const tryHost of hosts) {
      const url = `ws://${tryHost}:${port}`
      try {
        log.info('[OBSRecorder] Connecting to', url)
        const { obsWebSocketVersion } = await this._obs.connect(
          url,
          effectivePassword || undefined,
          { rpcVersion: 1 },
        )
        const versionInfo = await waitForObsReady(() => this._obs.call('GetVersion'))
        this._connected = true
        this._connectedAt = Date.now()
        this._obsVersion = obsWebSocketVersion
        this._obsStudioVersion = versionInfo.obsVersion
        this._lastError = null
        log.info('[OBSRecorder] OBS ready:', this._obsStudioVersion, 'via', tryHost)

        const { allowRecreate, outputsHot } = await this.captureSetupMutationFlags()
        // Never write into the player's own profile; only UpForge's profile is ours to change.
        const onUpForgeProfile = await isUpForgeProfileActive(this._obs)
        if (replayBufferSeconds > 0 && onUpForgeProfile) {
          this._obs.call('SetProfileParameter', {
            parameterCategory: 'SimpleOutput',
            parameterName: 'RecRBTime',
            parameterValue: String(replayBufferSeconds),
          }).catch((err) => {
            log.warn('[OBSRecorder] Could not set RecRBTime (non-fatal):', err)
          })
        }

        this._gameplaySceneIdentity = this.getSettings().obsGameplayScene ?? null
        const setup = await setupUpForgeScene(this._obs, this.getPrimaryGame?.() ?? 'valorant', {
          // Connecting never changes the player's program scene; a match switches it and puts it back.
          switchScene: false,
          writeProfile: onUpForgeProfile,
          allowRecreate,
        })
        this._registerGameplayScene(setup.sceneIdentity)
        if (!setup.ok) {
          log.warn('[OBSRecorder] Scene setup incomplete:', setup.error)
        }
        this._lastCaptureGame = this.getPrimaryGame?.() ?? 'valorant'

        const recConfig = this.getRecordingConfig?.()
        if (recConfig && onUpForgeProfile) {
          const applyResult = await applyObsRecordingSettings(
            this._obs,
            recConfig,
            this._obsStudioVersion,
            { outputsHot },
          )
          this._noteAppliedSettings(recConfig, applyResult)
        }

        this.onConnectionChange?.(true)
        if (!this._matchOwnedRecording && !this._recording) {
          // Also finishes a track restore left over from a crash or a lost connection.
          void this._restorePlayerObsState()
        }
        if (this._disconnectedDuringRecording && this._matchOwnedRecording) {
          void this.reclaimActiveRecording().then((ok) => {
            if (ok) this.onRecoveredDuringMatch?.()
          })
        } else {
          // OBS just connected idle — drop leftover match-owned state from a prior session.
          void this.releaseStaleMatchOwnership()
        }
        return { ok: true, version: obsWebSocketVersion, setup }
      } catch (err) {
        lastRawError = err instanceof Error ? err.message : String(err)
        const now = Date.now()
        if (now - this._lastConnectWarnAt >= 5 * 60 * 1000) {
          log.warn('[OBSRecorder] Connection failed for', url, ':', lastRawError)
          this._lastConnectWarnAt = now
        } else {
          log.debug('[OBSRecorder] Connection failed for', url, ':', lastRawError)
        }
        this._suppressConnectionEvents = true
        try {
          await this._obs.disconnect()
        } catch { /* ignore */ }
        this._suppressConnectionEvents = false
        this._connected = false
        if (isObsAuthenticationFailure(lastRawError)) break
      }
    }

    const friendly = formatObsConnectError(lastRawError)
    this._lastError = friendly
    // Failed probe — update UI via lastError; do not pass error (avoids disconnect notifications).
    this.onConnectionChange?.(false)
    return { ok: false, error: friendly }
  }

  async disconnect(): Promise<void> {
    this._stopProgressWatch()
    this._suppressConnectionEvents = true
    try { await this._obs.disconnect() } catch { /* ignore */ }
    this._suppressConnectionEvents = false
    this._connected = false
    this._lastCaptureGame = null
    this.onConnectionChange?.(false)
  }

  isConnected(): boolean { return this._connected }
  private _startDiagnostics: RecordingDiagnostics = emptyRecordingDiagnostics(null)
  private _connectedAt: number | null = null

  resetRecordingDiagnostics(game: string): void {
    this._startDiagnostics = emptyRecordingDiagnostics(game)
  }

  /** Whitelisted diagnostics only: no OBS password, output path, or arbitrary settings. */
  getRecordingDiagnostics(): Record<string, unknown> {
    return {
      ...this._startDiagnostics,
      backend: 'obs',
      obs_studio_version: this._obsStudioVersion,
      obs_websocket_version: this.getOBSStatus().obsVersion,
      obs_connected: this._connected,
    }
  }

  getObsStudioVersion(): string | null { return this._obsStudioVersion }
  getObsClient(): OBSWebSocket { return this._obs }

  async captureSourcePreview(): Promise<CapturePreviewResult> {
    if (!this._connected) return { ok: false, error: 'obs_not_connected' }

    let operation = this._capturePreviewInFlight
    if (!operation) {
      operation = this._captureSourcePreviewOnce()
      this._capturePreviewInFlight = operation
      void operation.finally(() => {
        if (this._capturePreviewInFlight === operation) this._capturePreviewInFlight = null
      })
    }

    try {
      return await withTimeout(operation, 4_000, 'capture_preview_timeout', () => {
        // OBS WebSocket requests cannot be cancelled. Abandon a timed-out request so
        // the onboarding retry starts a fresh screenshot instead of reusing it forever.
        if (this._capturePreviewInFlight === operation) this._capturePreviewInFlight = null
      })
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  /** One frame of the UpForge gameplay scene as a BGRA bitmap (null when OBS sent no image). */
  private async _grabUpForgeFrame(): Promise<{ dataUrl: string; bitmap: Uint8Array; width: number; height: number } | null> {
    const result = await this._obs.call('GetSourceScreenshot', {
      sourceName: UPFORGE_SCENE_NAME,
      imageFormat: 'jpg',
      imageWidth: 960,
      imageHeight: 540,
      imageCompressionQuality: 72,
    }) as { imageData?: string }
    if (!result.imageData) return null
    const image = nativeImage.createFromDataURL(result.imageData)
    const size = image.getSize()
    return { dataUrl: result.imageData, bitmap: image.toBitmap(), width: size.width, height: size.height }
  }

  private async _captureSourcePreviewOnce(): Promise<CapturePreviewResult> {
    try {
      const frame = await this._grabUpForgeFrame()
      if (!frame) return { ok: false, error: 'preview_missing' }
      const quality = assessCaptureFrame(frame.bitmap, frame.width, frame.height)
      return { ok: true, dataUrl: frame.dataUrl, quality }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  // ── In-match capture health ────────────────────────────────────────────────

  private _stopCaptureHealthCheck(): void {
    this._captureHealthGeneration++
    if (this._captureHealthTimer) clearTimeout(this._captureHealthTimer)
    this._captureHealthTimer = null
  }

  /**
   * Look at the recording a short while after it starts. Skipped for streamer sessions (the
   * program scene is the player's own layout) and for Overstep (UpForge's own trainer window).
   */
  private _scheduleCaptureHealthCheck(game: string, delayMs = CAPTURE_HEALTH_FIRST_CHECK_MS, alreadySwitched = false): void {
    if (game === 'overstep' || this._streamerSession) return
    if (this._captureHealthTimer) clearTimeout(this._captureHealthTimer)
    const generation = ++this._captureHealthGeneration
    this._captureHealthTimer = setTimeout(() => {
      this._captureHealthTimer = null
      void this._runCaptureHealthCheck(game, generation, alreadySwitched).catch((err) => {
        log.warn('[OBSRecorder] Capture health check failed:', err instanceof Error ? err.message : err)
      })
    }, delayMs)
  }

  /** Saved WGC fallbacks only apply while the automatic capture fix is on (off by default). */
  private _syncCaptureFallbacks(): void {
    const s = this.getSettings()
    setObsCaptureFallbackGames(s.obsAutoCaptureFix === true ? s.obsCaptureFallbackGames : [])
  }

  private _captureHealthOwned(generation: number): boolean {
    return generation === this._captureHealthGeneration
      && this._connected
      && this._matchOwnedRecording
      && this._recording
      && !this._streamerSession
      && !this._stopInFlight
      && !this._recordingFailure
  }

  private async _sampleCaptureHealth(): Promise<CaptureHealthSample | null> {
    try {
      const frame = await withTimeout(this._grabUpForgeFrame(), 4_000, 'capture_health_timeout')
      if (!frame) return null
      return {
        quality: assessCaptureFrame(frame.bitmap, frame.width, frame.height),
        fingerprint: frameFingerprint(frame.bitmap, frame.width, frame.height),
      }
    } catch (err) {
      log.warn('[OBSRecorder] Capture health frame unavailable:', err instanceof Error ? err.message : err)
      return null
    }
  }

  private async _readCaptureInput(): Promise<{ inputKind: string | null; method: number | null }> {
    try {
      const res = await withTimeout(
        this._obs.call('GetInputSettings', { inputName: UPFORGE_INPUT_NAME }),
        3000,
        'OBS input settings timed out',
      ) as { inputKind?: string; inputSettings?: { method?: unknown } }
      const method = res.inputSettings?.method
      return { inputKind: res.inputKind ?? null, method: typeof method === 'number' ? method : null }
    } catch {
      return { inputKind: null, method: null }
    }
  }

  private async _runCaptureHealthCheck(game: string, generation: number, alreadySwitched: boolean): Promise<void> {
    const samples: Array<CaptureHealthSample | null> = []
    for (let i = 0; i < CAPTURE_HEALTH_SAMPLES; i++) {
      if (!this._captureHealthOwned(generation)) return
      if (i > 0) {
        await new Promise((resolve) => setTimeout(resolve, CAPTURE_HEALTH_SAMPLE_GAP_MS))
        if (!this._captureHealthOwned(generation)) return
      }
      samples.push(await this._sampleCaptureHealth())
    }
    if (!this._captureHealthOwned(generation)) return
    const verdict = judgeCaptureHealth(samples)
    this._startDiagnostics.capture_health = verdict
    if (verdict === 'ok' || verdict === 'unknown') {
      log.info('[OBSRecorder] Capture health check:', verdict)
      return
    }
    const input = await this._readCaptureInput()
    if (!this._captureHealthOwned(generation)) return
    let action = decideCaptureHealthAction(verdict, { platform: process.platform, ...input }, {
      alreadySwitched,
      autoFix: this.getSettings().obsAutoCaptureFix === true,
    })
    if (action === 'none') return
    if (action === 'switch_to_wgc') {
      try {
        // Same source, only its method changes: no remove/recreate while the match records.
        await withTimeout(this._obs.call('SetInputSettings', {
          inputName: UPFORGE_INPUT_NAME,
          inputSettings: { method: WGC_WINDOW_CAPTURE_METHOD },
          overlay: true,
        }), 3000, 'OBS input settings timed out')
      } catch (err) {
        log.warn('[OBSRecorder] Could not switch capture method mid-match:', err instanceof Error ? err.message : err)
        action = 'warn'
      }
    }
    this._startDiagnostics.capture_health_action = action
    log.warn('[OBSRecorder] Capture looks', verdict, 'during the match — action:', action, input)
    this.onCaptureHealth?.({ game, verdict, action, message: captureHealthMessage(verdict, action, gameLabel(game)) })
    if (action === 'switch_to_wgc') this._scheduleCaptureHealthCheck(game, CAPTURE_HEALTH_RECHECK_MS, true)
  }

  async setupScene(game = 'valorant', forceSwitchScene = false): Promise<ObsSetupResult> {
    if (!this._connected) {
      const result = await this.connect()
      if (!result.ok) {
        return { ok: false, sceneCreated: false, inputCreated: false, error: result.error }
      }
      return result.setup ?? { ok: true, sceneCreated: false, inputCreated: false }
    }
    const { allowRecreate, outputsHot } = await this.captureSetupMutationFlags()
    // A live stream or replay buffer keeps its scene; only an explicit repair may switch.
    const live = outputsHot || await anyObsOutputActive(this._obs)
    const setup = await setupUpForgeScene(this._obs, game, {
      switchScene: !live && forceSwitchScene,
      writeProfile: await isUpForgeProfileActive(this._obs),
      allowRecreate,
    })
    this._registerGameplayScene(setup.sceneIdentity)
    return setup
  }

  private _registerGameplayScene(identity?: ObsSceneIdentity): void {
    if (!identity) return
    const previous = this._gameplaySceneIdentity
    this._gameplaySceneIdentity = identity
    if (
      previous?.collectionName !== identity.collectionName
      || previous?.sceneName !== identity.sceneName
      || previous?.sceneUuid !== identity.sceneUuid
    ) this.onGameplaySceneIdentity?.(identity)
  }

  private async _getCurrentProgramSceneIdentity(): Promise<ObsSceneIdentity | null> {
    try {
      const [program, collections] = await Promise.all([
        withTimeout(this._obs.call('GetCurrentProgramScene'), 3000, 'OBS scene status timed out') as Promise<{
          currentProgramSceneName?: string
          currentProgramSceneUuid?: string
        }>,
        (withTimeout(this._obs.call('GetSceneCollectionList'), 3000, 'OBS scene collection status timed out') as Promise<{
          currentSceneCollectionName?: string
        }>).catch((): { currentSceneCollectionName?: string } => ({})),
      ])
      if (!program.currentProgramSceneName) return null
      return {
        collectionName: collections.currentSceneCollectionName ?? null,
        sceneName: program.currentProgramSceneName,
        sceneUuid: program.currentProgramSceneUuid ?? null,
      }
    } catch (err) {
      log.warn('[OBSRecorder] Could not query current program scene:', err)
      return null
    }
  }

  /**
   * One recovery attempt before refusing a match: after an OBS restart or repair the
   * UpForge scene can have a new UUID, and the scene switch inside retarget is best-effort.
   * Re-read the UpForge scene in the current collection and, when switching is allowed,
   * select it again. Never adopts any other scene.
   */
  private async _recoverGameplayScene(allowSwitch: boolean): Promise<boolean> {
    let switched = false
    try {
      const identity = await getUpForgeSceneIdentity(this._obs)
      if (identity) this._registerGameplayScene(identity)
      if (allowSwitch) {
        await withTimeout(
          this._obs.call('SetCurrentProgramScene', { sceneName: UPFORGE_SCENE_NAME }),
          3000,
          'OBS scene switch timed out',
        )
        switched = true
      }
    } catch (err) {
      this._startDiagnostics.scene_switch_error = describeObsError(err).slice(0, 160)
      log.warn('[OBSRecorder] Gameplay scene recovery failed:', err)
    }
    // OBS applies a program scene change on its UI thread after answering the request, so the
    // first read can still show the old scene. Give a switch that OBS accepted a moment to land.
    let ok = await this.isCurrentProgramSceneGameplay()
    for (let i = 0; !ok && switched && i < OBSRecorder.SCENE_SWITCH_SETTLE_POLLS; i++) {
      await new Promise((resolve) => setTimeout(resolve, OBSRecorder.SCENE_SWITCH_SETTLE_MS))
      ok = await this.isCurrentProgramSceneGameplay()
    }
    if (ok) {
      log.info('[OBSRecorder] Recovered the UpForge gameplay scene before recording')
    } else {
      const current = await this._getCurrentProgramSceneIdentity()
      this._startDiagnostics.program_scene_named_upforge = current ? current.sceneName === UPFORGE_SCENE_NAME : null
    }
    return ok
  }

  /** Re-reads of the program scene after OBS accepted a switch (about 2 s in total). */
  static readonly SCENE_SWITCH_SETTLE_POLLS = 8
  static readonly SCENE_SWITCH_SETTLE_MS = 250

  /** Fail closed: only the registered UpForge gameplay scene may become a match session. */
  async isCurrentProgramSceneGameplay(): Promise<boolean> {
    const registered = this._gameplaySceneIdentity ?? this.getSettings().obsGameplayScene ?? null
    return isRegisteredObsScene(await this._getCurrentProgramSceneIdentity(), registered)
  }

  /** Hot-session guard for connect/setup — queries live OBS output when connected. */
  private async captureSetupMutationFlags(): Promise<{ allowRecreate: boolean; outputsHot: boolean }> {
    let outputActive = false
    if (this._connected) {
      const status = await withTimeout(
        this._obs.call('GetRecordStatus'),
        5000,
        'OBS recording status timed out during capture setup',
      )
      // Unknown output state must not authorize rebuilding a potentially live scene.
      if (typeof status.outputActive !== 'boolean') {
        throw new Error('OBS recording status is missing outputActive')
      }
      outputActive = status.outputActive
    }
    const { allowRecreate } = buildSetupMutationFlags({
      matchOwned: this._matchOwnedRecording,
      recording: this._recording,
      disconnectedDuringRecording: this._disconnectedDuringRecording,
      outputActive,
    })
    return { allowRecreate, outputsHot: !allowRecreate }
  }

  private obsSceneOptions(): ObsSceneSwitchOptions {
    return { switchScene: !this.getSettings().obsPreserveActiveScene }
  }

  private retargetOptionsForGame(game: string, forRecording = false): ObsSceneSwitchOptions {
    const gameChanged = this._lastCaptureGame !== null && this._lastCaptureGame !== game
    const { forceRecreate, allowRecreate } = buildRetargetMutationFlags({
      gameChanged,
      matchOwned: this._matchOwnedRecording,
      recording: this._recording,
      disconnectedDuringRecording: this._disconnectedDuringRecording,
    })
    return {
      ...this.obsSceneOptions(),
      forceRecreate,
      allowRecreate,
      refitAfterSettle: gameChanged || forRecording,
    }
  }

  getOBSStatus(): OBSStatus {
    return {
      connected: this._connected,
      recording: this._matchOwnedRecording && this._recording,
      replayBufferActive: this._replayBufferActive,
      outputPath: this._outputPath,
      lastError: this._lastError,
      obsVersion: this._obsVersion,
      obsStudioVersion: this._obsStudioVersion,
      lastApplied: this._lastApplied ? { ...this._lastApplied, warnings: [...this._lastApplied.warnings] } : null,
    }
  }

  // ── Recording interface (DesktopRecorder-compatible) ────────────────────────

  /** True while UpForge owns an active match capture session (until stop() completes). */
  isRecording(): boolean { return this._matchOwnedRecording }

  /**
   * True only when OBS is *confirmed* to be writing a match recording right now.
   *
   * Stricter than {@link isRecording}: requires both match ownership AND an OBS-confirmed
   * active output, so it stays false while the game merely sits in a menu/lobby or after a
   * WebSocket disconnect left the ownership flag stale. This is the signal that should gate
   * heavy background work (VOD compression/upload) — that's the real NVENC/FPS contention.
   */
  isActivelyRecording(): boolean { return this._matchOwnedRecording && this._recording }
  isClipsOnlySession(): boolean { return this._clipsOnlySession }
  getLastRecordingPath(): string | null { return this._outputPath }
  getFinalizingRecordingPath(): string | null { return this._finalizingOutputPath }
  getLastError(): string | null { return this._lastError }
  hasRecordingFailure(): boolean { return this._recordingFailure !== null }
  wasNoAudio(): boolean { return this._noAudio }
  getStartupWarning(): string | null { return this._startupWarning }
  getRecordingDuration(): number {
    if (this._startedAt) {
      return Math.floor((Date.now() - this._startedAt) / 1000)
    }
    return 0
  }
  hadDisconnectedDuringRecording(): boolean { return this._disconnectedDuringRecording }
  hadObsProcessDiedDuringMatch(): boolean { return this._obsProcessDiedDuringMatch }
  getRecordingStartedAt(): number | null { return this._startedAt }

  /** Measure OBS output time, including round-trip uncertainty; never use startup request time. */
  async measureVideoAnchor(): Promise<import('../../src/lib/overstep').VideoAnchor> {
    if (!this.isActivelyRecording() || !this._connected || this._disconnectedDuringRecording || this._obsProcessDiedDuringMatch) throw new Error('OBS recording continuity is unavailable.')
    const before = Date.now()
    const status = await withTimeout(this._obs.call('GetRecordStatus'), 2000, 'OBS sync measurement timed out')
    const after = Date.now()
    if (!status.outputActive || status.outputPaused || !Number.isFinite(status.outputDuration) || after < before) throw new Error('OBS recording clock is unavailable or paused.')
    return { epochMs: (before + after) / 2, videoMs: status.outputDuration, uncertaintyMs: (after - before) / 2 }
  }

  /** Live kill stamps for this session (cleared on next start). */
  getLiveKillStamps(): Array<{
    eventTimeSec: number
    recordingOffsetMs: number
    victimName?: string
    stampedAt: number
  }> {
    return this._liveKillStamps.map((s) => ({ ...s }))
  }

  /** Query OBS directly — catches sessions where UpForge lost its recording flag. */
  async isObsOutputActive(): Promise<boolean> {
    if (!this._connected) {
      const result = await this.connect().catch(() => ({ ok: false as const }))
      if (!result.ok) return false
    }
    try {
      const status = await withTimeout(this._obs.call('GetRecordStatus'), 3000, 'OBS recording status timed out')
      return status.outputActive === true
    } catch {
      return false
    }
  }

  /** True when UpForge or OBS still has an active match recording to finalize. */
  async isCaptureActive(): Promise<boolean> {
    if (isObsTestRecording(this._obs)) return false
    if (this.isRecording()) return true
    if (!(await this.isObsOutputActive())) return false
    const gameplay = this._unownedRecordingStartedOnGameplay ?? await this.isCurrentProgramSceneGameplay()
    return !isObsTestRecording(this._obs) && gameplay
  }

  /** Wait for setup's temporary recording before deciding whether to recover a match. */
  prepareMatchCapture(
    canStart: () => Promise<boolean> = async () => true,
    options?: { matchStartedAt: number },
  ): Promise<'idle' | 'reclaimed' | 'blocked' | 'cancelled'> {
    return withObsRecordingOperation(this._obs, async () => {
      if (!(await canStart())) return 'cancelled'
      if (!(await this.isObsOutputActive())) return 'idle'
      const wasMatchOwned = this._matchOwnedRecording
      if (!(await this.reclaimActiveRecording())) return 'blocked'
      if (!wasMatchOwned && options && Number.isFinite(options.matchStartedAt)
        && this._startedAt !== null && this._startedAt < options.matchStartedAt - 15_000) {
        // The gameplay scene can be selected for hours in the launcher. Preserve
        // that file, but never label its idle lead-in as this League match.
        // A reconnect to a recording we already own must keep its original clock.
        const preservedPath = await this._requestStop(true)
        if (!preservedPath) return 'blocked'
        log.info('[OBSRecorder] Saved pre-match OBS recording separately:', preservedPath)
        return await canStart() ? 'idle' : 'cancelled'
      }
      return 'reclaimed'
    })
  }

  /**
   * Clear match ownership when OBS is idle but UpForge still thinks a session is active
   * (common after WebSocket disconnect, or when `_recording` stuck true while OBS stopped).
   * Returns true if ownership was released.
   */
  async releaseStaleMatchOwnership(): Promise<boolean> {
    if (!this._matchOwnedRecording) return false
    if (this._stopInFlight) return false

    // WebSocket down mid-match: cannot confirm idle — keep ownership for reconnect / match-end.
    if (shouldKeepMatchOwnershipWhileDisconnected({
      matchOwned: this._matchOwnedRecording,
      connected: this._connected,
      disconnectedDuringRecording: this._disconnectedDuringRecording,
    })) {
      log.info(
        '[OBSRecorder] Keeping match ownership — disconnected mid-recording, OBS state unknown',
      )
      return false
    }

    // Prefer a live OBS query — don't trust stale `_recording` alone.
    try {
      if (!this._connected) return false
      const status = await withTimeout(this._obs.call('GetRecordStatus'), 3000, 'OBS recording status timed out')
      if (status.outputActive !== false) return false
    } catch {
      // A failed query must never release ownership of an output that could still be active.
      return false
    }

    // Clips-only sessions keep Replay Buffer running without GetRecordStatus=true.
    if (this._clipsOnlySession) {
      let replayActive = this._replayBufferActive
      if (this._connected) {
        try {
          const rb = await this._obs.call('GetReplayBufferStatus') as { outputActive?: boolean }
          replayActive = rb.outputActive === true
          this._replayBufferActive = replayActive
        } catch { /* ignore — fall back to cached flag */ }
      }
      if (replayActive) return false
    }

    log.info(
      '[OBSRecorder] Released stale match ownership — OBS idle '
      + `(was recordingFlag=${this._recording} clipsOnly=${this._clipsOnlySession})`,
    )
    // Snapshot while ownership is still known. Later unowned OBS events may
    // replace _outputPath, but must not become this match's completed recording.
    this._releasedMatchOutputPath = this._clipsOnlySession ? null : this._outputPath
    this._releasedMatchStartedAt = this._startedAt
    markOwnedRecordingFile(this._releasedMatchOutputPath)
    this._matchOwnedRecording = false
    this._recording = false
    this._startedAt = null
    this._disconnectedDuringRecording = false
    this._clipsOnlySession = false
    this._streamerSession = false
    this._stopCaptureHealthCheck()
    this._replayBufferActive = false
    this.onStatusChange?.(false)
    return true
  }

  /**
   * Re-attach to an OBS recording that is still running after UpForge lost ownership
   * (e.g. transient outputActive=false during stop/start glitches).
   */
  async reclaimActiveRecording(): Promise<boolean> {
    if (isObsTestRecording(this._obs)) return false
    if (this._recordingFailure || this._stopInFlight) return false
    if (Date.now() < this._reclaimBlockedUntil) {
      log.info('[OBSRecorder] Reclaim skipped — recent recording stop (mux may still be settling)')
      return false
    }
    // Already owning a live session: restore recording flag after WebSocket drop.
    if (this._matchOwnedRecording && this._recording && !this._disconnectedDuringRecording) {
      return true
    }
    if (!(await this.isObsOutputActive())) return false
    // A streamer-mode match records the player's own scene, so its scene check is not "UpForge".
    const startedOnGameplay = (this._streamerSession && this._matchOwnedRecording)
      || (this._unownedRecordingStartedOnGameplay ?? await this.isCurrentProgramSceneGameplay())
    if (!startedOnGameplay) {
      log.info('[OBSRecorder] Leaving active OBS recording unowned — it started on a non-gameplay scene')
      return false
    }
    let recordingStartedAt = this._startedAt
    try {
      const status = await readStatusPatiently(() => this._obs.call('GetRecordStatus')) as {
        outputActive?: boolean
        outputPath?: string
        outputDuration?: number
        outputPaused?: boolean
      }
      if (status.outputPath) this._outputPath = status.outputPath
      if (!status.outputActive) return false
      if (recordingStartedAt == null) {
        // OBS reports elapsed output time in milliseconds. Reclaiming the file
        // must retain its existing lead-in, not reset its origin to this instant.
        if (!Number.isFinite(status.outputDuration) || status.outputDuration! < 0 || status.outputPaused) {
          log.warn('[OBSRecorder] Cannot recover recording without a valid running output clock')
          return false
        }
        recordingStartedAt = Date.now() - status.outputDuration!
      }
      await waitForRecordingProgress(() => this._obs.call('GetRecordStatus'))
    } catch {
      this._markRecordingFailure('OBS recording could not be verified. Restart OBS before recording another match.')
      return false
    }
    if (isObsTestRecording(this._obs)) return false
    // The player started recording again during the same match: keep the earlier file as a
    // part of this match instead of dropping it.
    const earlier = this._releasedMatchOutputPath
    if (earlier && earlier !== this._outputPath && !this._earlierMatchParts.some((part) => part.path === earlier)) {
      this._earlierMatchParts.push({ path: earlier, startedAt: this._releasedMatchStartedAt })
      log.info('[OBSRecorder] Kept the earlier recording of this match as a part:', earlier)
    }
    this._releasedMatchOutputPath = null
    this._releasedMatchStartedAt = null
    this._matchOwnedRecording = true
    this._recording = true
    this._startedAt = recordingStartedAt
    this._disconnectedDuringRecording = false
    this._unownedRecordingStartedOnGameplay = null
    this._unownedRecordingSceneCheck = null
    this._unownedRecordingPath = null
    this._stopReconnectLoop()
    this._startProgressWatch()
    this.onStatusChange?.(true)
    log.info('[OBSRecorder] Reclaimed active OBS recording for current match')
    return true
  }

  getLastRecordingSize(): number {
    if (!this._outputPath || !existsSync(this._outputPath)) return 0
    try { return statSync(this._outputPath).size } catch { return 0 }
  }

  async getFreeDiskSpace(savePath: string): Promise<number> {
    const { statfs } = await import('fs/promises')
    try {
      const { bavail, bsize } = await statfs(savePath)
      return bavail * bsize
    } catch { return 0 }
  }

  async preflight(): Promise<{ ok: boolean; error?: string }> {
    if (!this._connected) {
      const result = await this.connect()
      if (!result.ok) return { ok: false, error: `OBS not reachable: ${result.error}` }
    }
    return { ok: true }
  }

  getAudioMode(): string | false | null { return 'obs-websocket' }

  async redetectAudio(): Promise<string | false> { return 'obs-websocket' }

  setStartupEncoder(_e: string, _d: boolean | null): void {}
  pause(): void {}
  isPaused(): boolean { return false }

  deleteRecording(filePath: string): void {
    try {
      const { unlinkSync } = require('fs')
      if (existsSync(filePath)) unlinkSync(filePath)
    } catch {}
  }

  private _noteAppliedSettings(config: RecorderConfig, result: ObsApplyResult): void {
    this._lastApplied = {
      at: Date.now(),
      quality: config.quality,
      fps: config.fps ?? 30,
      outputWidth: result.outputWidth,
      outputHeight: result.outputHeight,
      manageObsVideo: config.manageObsVideo !== false,
      ok: result.ok,
      warnings: [...result.warnings],
    }
  }

  async applyRecordingSettings(config: RecorderConfig): Promise<ObsApplyResult | null> {
    if (!this._connected) return null
    // Settings land at the next match start, once UpForge's own profile is active.
    if (!(await isUpForgeProfileActive(this._obs))) return null
    const { outputsHot } = await this.captureSetupMutationFlags()
    const result = await applyObsRecordingSettings(this._obs, config, this._obsStudioVersion, { outputsHot })
    this._noteAppliedSettings(config, result)
    return result
  }

  /** Re-fit capture once the Valorant viewport is stable (after loading / agent select). */
  async refitCaptureForGameplay(reason: string): Promise<void> {
    if (!this._connected || !this._recording || this._gameplayRefitDone) return
    this._gameplayRefitDone = true
    log.info('[OBSRecorder] Refitting capture for gameplay:', reason)
    try {
      await refitCaptureWithSettle(this._obs, [1000, 4000, 10000, 18000])
    } catch (err) {
      log.warn('[OBSRecorder] Gameplay capture refit failed:', err instanceof Error ? err.message : err)
    }
  }

  /** Point OBS capture at the active title (no-op while recording). */
  async retargetCapture(game?: string): Promise<{ ok: boolean; captureWindow?: string }> {
    if (!this._connected || this._recording) {
      return { ok: false }
    }
    const target = game ?? this.getPrimaryGame?.() ?? 'valorant'
    this._syncCaptureFallbacks()
    try {
      const { captureWindow } = await retargetUpForgeCapture(
        this._obs,
        target,
        // Scene switching belongs to match start, which restores the player's scene after.
        { ...this.retargetOptionsForGame(target), switchScene: false },
      )
      this._lastCaptureGame = target
      log.info('[OBSRecorder] Capture retargeted to', target, '→', captureWindow)
      return { ok: true, captureWindow }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      log.warn('[OBSRecorder] retargetCapture failed:', msg)
      this._lastError = msg
      return { ok: false }
    }
  }

  /**
   * Retry capture setup until the game window exists (CS2/Deadlock often start after the process).
   */
  async retargetCaptureWithRetry(
    game?: string,
    opts?: { maxAttempts?: number; intervalMs?: number },
  ): Promise<{ ok: boolean; captureWindow?: string; liveWindow?: boolean }> {
    const target = game ?? this.getPrimaryGame?.() ?? 'valorant'
    const maxAttempts = opts?.maxAttempts ?? 15
    const intervalMs = opts?.intervalMs ?? 2000

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (!this._connected) {
        const connect = await this.connect()
        if (!connect.ok) return { ok: false }
      }
      if (this._recording) return { ok: false }

      const liveWindow = await findObsWindowString(target)
      const result = await this.retargetCapture(target)
      if (result.ok && liveWindow) {
        return { ok: true, captureWindow: result.captureWindow, liveWindow: true }
      }
      if (result.ok && attempt === maxAttempts) {
        return { ok: true, captureWindow: result.captureWindow, liveWindow: false }
      }
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, intervalMs))
      }
    }
    return { ok: false }
  }

  /**
   * OBS can leave outputActive=true after a crash or WebSocket drop even when the UI
   * shows idle. Clear unowned stale state before refusing match capture.
   */
  private async _resolveUnownedObsRecordState(): Promise<'idle' | 'cleared' | 'blocked'> {
    type RecordStatus = { outputActive?: boolean }
    let status: RecordStatus
    try {
      status = await readStatusPatiently(() => this._obs.call('GetRecordStatus'))
    } catch (err) {
      log.warn('[OBSRecorder] GetRecordStatus before start failed:', err)
      throw err
    }

    if (typeof status.outputActive !== 'boolean') throw new Error('OBS recording status is missing outputActive')
    if (!status.outputActive) {
      clearObsTestRecording(this._obs)
      return 'idle'
    }
    if (isObsTestRecording(this._obs)) return 'blocked'
    if (this._matchOwnedRecording) return 'idle'

    const startedOnGameplay = this._unownedRecordingStartedOnGameplay
      ?? await this.isCurrentProgramSceneGameplay()
    if (!startedOnGameplay) {
      log.info('[OBSRecorder] Active OBS recording belongs to a non-gameplay scene — leaving it untouched')
      return 'blocked'
    }

    log.warn('[OBSRecorder] Unowned OBS outputActive — attempting StopRecord to clear stale state')
    await new Promise((r) => setTimeout(r, 1000))

    const maxStopAttempts = 2
    let didStop = false
    for (let attempt = 0; ; attempt++) {
      let recheck: RecordStatus
      try {
        recheck = await readStatusPatiently(() => this._obs.call('GetRecordStatus'))
      } catch (err) {
        log.warn('[OBSRecorder] GetRecordStatus while clearing stale state failed:', err)
        return 'blocked'
      }
      if (typeof recheck.outputActive !== 'boolean') return 'blocked'

      const action = nextUnownedClearAction({
        attempt,
        maxStopAttempts,
        outputActive: !!recheck.outputActive,
      })
      if (action === 'cleared') {
        if (didStop) {
          log.info('[OBSRecorder] Cleared stale OBS record state')
          return 'cleared'
        }
        log.info('[OBSRecorder] OBS outputActive cleared after settle wait')
        return 'idle'
      }
      if (action === 'blocked') return 'blocked'

      try {
        await withTimeout(this._obs.call('StopRecord'), 5000, 'OBS stop request timed out')
      } catch (err) {
        log.warn('[OBSRecorder] StopRecord while clearing stale state failed:', err)
      }
      didStop = true
      await new Promise((r) => setTimeout(r, 800))
    }
  }

  /** One verified stop of a match output a failed stop left running; the caller re-checks OBS. */
  private async _stopStuckOwnedOutput(): Promise<void> {
    log.warn('[OBSRecorder] Previous match output is still active — stopping it before the next match')
    const attempt = this._stopAttempt(undefined, true).catch((err) => {
      log.warn('[OBSRecorder] Could not stop the stuck OBS output:', describeObsError(err))
      return null
    })
    this._stopInFlight = attempt
    try {
      await attempt
    } finally {
      if (this._stopInFlight === attempt) this._stopInFlight = null
    }
  }

  private _startInFlight: Promise<void> | null = null
  private _startContext: { cancelled: boolean; isCancelled: () => boolean } | null = null

  start(game: string, config?: RecorderConfig, options?: { signal?: AbortSignal; isCancelled?: () => boolean }): Promise<void> {
    if (this._startInFlight && !this._startContext?.isCancelled()) return this._startInFlight
    this._releasedMatchOutputPath = null
    this._releasedMatchStartedAt = null
    this._earlierMatchParts = []
    this._chosenPartStartedAt = null
    const context = {
      cancelled: false,
      isCancelled: (): boolean => context.cancelled || options?.signal?.aborted === true || options?.isCancelled?.() === true,
    }
    this._startContext = context
    // Own all asynchronous setup, not only StartRecord verification. A duplicate
    // request must not fail and stop the recording started by the first caller.
    this._startInFlight = withObsRecordingOperation(this._obs, () => this._startRecording(game, config, context.isCancelled)).finally(() => {
      if (this._startContext === context) {
        this._startInFlight = null
        this._startContext = null
      }
    })
    return this._startInFlight
  }

  private async _startRecording(game: string, config: RecorderConfig | undefined, isCancelled: () => boolean): Promise<void> {
    const checkCancelled = (): void => {
      if (isCancelled()) throw new Error('OBS recording startup cancelled.')
    }
    checkCancelled()
    if (this._verifyingStart) throw new Error('OBS recording startup is still being verified.')
    this.resetRecordingDiagnostics(game)
    if (!this._connected) {
      const result = await this.connect()
      checkCancelled()
      if (!result.ok) throw new Error(`Cannot connect to OBS: ${result.error}`)
    }

    if (this._stopInFlight) throw new Error('OBS is still stopping the previous recording.')
    if (this._recordingFailure) {
      let status = await withTimeout(this._obs.call('GetRecordStatus'), 3000, this._recordingFailure)
      checkCancelled()
      if (status.outputActive !== false && this._matchOwnedRecording) {
        // An earlier stop gave up while OBS kept writing our match file. Stop it here
        // rather than refusing every later match until the player restarts OBS.
        await this._stopStuckOwnedOutput()
        checkCancelled()
        status = await withTimeout(this._obs.call('GetRecordStatus'), 3000, this._recordingFailure)
        checkCancelled()
      }
      if (status.outputActive !== false) throw new Error(this._recordingFailure)
      this._recordingFailure = null
      this._matchOwnedRecording = false
      this._recording = false
      this._startedAt = null
    }

    if (this._matchOwnedRecording && this._recording) {
      log.warn('[OBSRecorder] Already recording — ignoring start()')
      return
    }

    const obsRecordState = await this._resolveUnownedObsRecordState()
    checkCancelled()
    if (obsRecordState === 'blocked') {
      throw new Error('OBS is already recording — stop the current OBS recording before a match capture starts.')
    }

    this._lastError = null
    this._noAudio = false
    this._startupWarning = null
    this._outputPath = null
    this._disconnectedDuringRecording = false
    this._obsProcessDiedDuringMatch = false
    this._clipsOnlySession = config?.clipsOnly === true
    this._streamerSession = false
    this._stopCaptureHealthCheck()
    this._syncCaptureFallbacks()

    const saveDir = config?.savePath ?? join(app.getPath('userData'), 'recordings')
    this._recordingSaveDir = saveDir
    try {
      prepareRecordingDirectory(saveDir)
    } catch (error) {
      this._lastError = error instanceof Error ? error.message : String(error)
      log.error('[OBSRecorder] Recording directory unavailable:', error)
      this.onStatusChange?.(false, this._lastError, 'start')
      throw error
    }
    const freeBytes = await getFreeDiskSpace(saveDir)
    checkCancelled()
    if (freeBytes < CRITICAL_FREE_DISK_BYTES) {
      const freeMB = (freeBytes / (1024 * 1024)).toFixed(0)
      this._lastError = `Disk full: only ${freeMB} MB free. Free up disk space before recording.`
      log.error(`[OBSRecorder] ${this._lastError}`)
      this.onStatusChange?.(false, this._lastError, 'start')
      throw new Error(this._lastError)
    }
    if (freeBytes < WARN_FREE_DISK_BYTES) {
      const freeGB = (freeBytes / (1024 ** 3)).toFixed(1)
      this._startupWarning = `Low disk space: ${freeGB} GB free. Recordings may fail — upload pending VODs in Settings.`
      log.warn(`[OBSRecorder] ${this._startupWarning}`)
    } else {
      this._startupWarning = null
    }

    try {
      if (game === 'overstep' && !supportsHybridMp4(this._obsStudioVersion)) throw new Error('Overstep playback requires OBS Studio 30.2 or later for crash-safe MP4 recording. Update OBS before starting a new match.')
      // Game/window capture only — never desktop (privacy / policy safe when alt-tabbing)
      this._startDiagnostics.stage = 'capture_setup'
      // Anything live (stream, player recording, replay buffer) keeps the player's
      // profile untouched, and a stream or virtual camera also keeps their scene.
      // Otherwise UpForge uses its own profile and scene and remembers what to put
      // back once the match output stops.
      const liveOutputs = await readObsLiveOutputs(this._obs)
      const live = isAnyObsOutputLive(liveOutputs)
      checkCancelled()
      const sceneOptions = this.retargetOptionsForGame(game, true)
      // A player's replay buffer must not stop UpForge selecting its gameplay scene: only a
      // stream, virtual camera or unknown output state keeps the player's scene on screen.
      const sceneSwitchBlocked = liveOutputsBlockSceneSwitch(liveOutputs)
      const canSwitchScene = sceneOptions.switchScene !== false && !sceneSwitchBlocked
      // Streamer mode only covers a stream or virtual camera. A player's own recording is refused
      // earlier, and an unknown output state stays hands-off.
      const streamerMode = this.getSettings().obsStreamerMode === true
        && (liveOutputs.streaming || liveOutputs.virtualCam)
        && !liveOutputs.unknown && !liveOutputs.recording
      this._startDiagnostics.scene_switch_skipped = sceneOptions.switchScene === false
        ? 'keep_scene_setting'
        : sceneSwitchBlocked ? describeLiveObsOutputs(liveOutputs) : null
      const previousScene = canSwitchScene
        ? await this._currentProgramSceneName()
        : null
      const profile = live ? null : await enterUpForgeObsProfile(this._obs)
      const ownProfile = profile?.active === true
      this._rememberPlayerObsState({
        profileName: profile?.active ? profile.previousProfile : null,
        sceneName: previousScene,
      })
      checkCancelled()
      const retargetOptions = { ...sceneOptions, switchScene: canSwitchScene }
      try {
        await retargetUpForgeCapture(this._obs, game, retargetOptions)
      } catch (err) {
        // A missing scene or a source OBS will not add back can usually be repaired.
        // Rebuild the UpForge scene and capture once, then fail with OBS's own detail.
        // Timeouts and socket errors carry no OBS status code: a repair would hang too.
        const code = (err as { code?: unknown } | null)?.code
        if (typeof code !== 'number' || code < 200 || code >= 1000) throw err
        checkCancelled()
        log.warn('[OBSRecorder] Capture setup failed — repairing the UpForge scene and retrying once:', describeObsError(err))
        const repair = await setupUpForgeScene(this._obs, game, {
          switchScene: retargetOptions.switchScene,
          writeProfile: false,
          allowRecreate: retargetOptions.allowRecreate,
        })
        this._registerGameplayScene(repair.sceneIdentity)
        if (!repair.ok) log.warn('[OBSRecorder] UpForge scene repair incomplete:', repair.error)
        checkCancelled()
        await retargetUpForgeCapture(this._obs, game, retargetOptions)
      }
      checkCancelled()
      this._lastCaptureGame = game
      if (
        !(await this.isCurrentProgramSceneGameplay())
        && !(await this._recoverGameplayScene(canSwitchScene))
      ) {
        if (!streamerMode) {
          throw new Error(wrongGameplaySceneMessage(sceneOptions.switchScene === false, sceneSwitchBlocked ? describeLiveObsOutputs(liveOutputs) : null))
        }
        // Record what the player is already sending live: their scene, overlay and camera, with
        // their OBS settings. Only StartRecord/StopRecord are used; the stream is never touched.
        this._streamerSession = true
        this._startDiagnostics.streamer_mode = true
        log.info('[OBSRecorder] Streamer mode — recording the live program scene with the player OBS settings')
      }
      checkCancelled()

      if (config && !ownProfile) {
        // Player profile is active (OBS was live or would not switch): record with their settings.
        log.info('[OBSRecorder] Recording with the player OBS profile unchanged')
        this._startupWarning = this._streamerSession
          ? 'You are live in OBS, so UpForge is recording your stream scene with your own OBS settings and folder.'
          : 'OBS was busy, so UpForge recorded with your own OBS settings and folder.'
      } else if (config) {
        this._startDiagnostics.stage = 'output_settings'
        const applyResult = await applyObsRecordingSettings(this._obs, config, this._obsStudioVersion)
        checkCancelled()
        this._noteAppliedSettings(config, applyResult)
        if (applyResult.blocking) {
          const msg = applyResult.warnings[0]
            ?? 'OBS Output Mode is Advanced — switch to Simple and restart OBS before recording.'
          this._lastError = msg
          throw new Error(msg)
        }
        this._startupWarning = applyResult.warnings[0] ?? null
        // Game sound only when the player opted in (UpForge profile only); otherwise untouched.
        await this._applyAudioRouting(config)
        checkCancelled()
        const resLabel = applyResult.outputWidth && applyResult.outputHeight
          ? `${applyResult.outputWidth}×${applyResult.outputHeight}`
          : config.quality
        log.info(`[OBSRecorder] Recording canvas synced: ${resLabel} @ ${config.fps ?? 30} fps (${config.quality})`)
      } else if (ownProfile) {
        const savePath = join(app.getPath('userData'), 'recordings')
        await this._obs.call('SetProfileParameter', {
          parameterCategory: 'SimpleOutput',
          parameterName: 'FilePath',
          parameterValue: savePath,
        }).catch(() => { /* non-fatal */ })
        await fitUpForgeCaptureToCanvas(this._obs)
      }
      checkCancelled()

      // Start the full-match recording (skipped in clips-only mode)
      if (!this._clipsOnlySession) {
        log.info('[OBSRecorder] Sending StartRecord command')
        // Own the request before awaiting its reply: a timed-out request may still start OBS.
        this._matchOwnedRecording = true
        this._outputPath = null
        this._startedAt = Date.now()
        this._verifyingStart = true
        this._startDiagnostics.stage = 'start_request'
        try {
          await withTimeout(this._obs.call('StartRecord'), 5000, 'OBS StartRecord timed out')
        } catch (err) {
          // A protocol rejection proves this request did not acquire the output.
          // In particular, code 500 means an external recording won the race.
          // Socket errors and timeouts are ambiguous and still require cleanup.
          const code = (err as { code?: unknown } | null)?.code
          if (typeof code === 'number' && code >= 200 && code < 1000) {
            this._matchOwnedRecording = false
            this._recording = false
            this._startedAt = null
            this._outputPath = null
            if (code === 500 && (!(err instanceof Error) || !err.message.trim())) {
              throw Object.assign(new Error('OBS is already recording. Stop the current OBS recording before a match capture starts.', { cause: err }), { code })
            }
          }
          throw err
        }
        checkCancelled()
        const verifyMs = resolveObsRecordVerifyMs({
          settingsMs: this.getSettings().obsRecordVerifyMs,
        })
        this._startDiagnostics.stage = 'wait_output_active'
        this._startDiagnostics.verify_ms = verifyMs
        const armed = await waitForObsRecordArmed({
          getOutputActive: async () => {
            checkCancelled()
            const s = await withTimeout(this._obs.call('GetRecordStatus'), 3000, 'OBS recording status timed out')
            this._startDiagnostics.output_active = s.outputActive
            this._startDiagnostics.output_bytes = typeof s.outputBytes === 'number' ? s.outputBytes : null
            return s.outputActive
          },
          timeoutMs: verifyMs,
        })
        checkCancelled()
        if (!armed.armed) {
          const technical = `OBS StartRecord did not become active within ${Math.round(verifyMs / 1000)}s`
          const classified = classifyActivationError(technical)
          log.warn(
            '[OBSRecorder] StartRecord sent but outputActive never armed within',
            verifyMs,
            'ms — code:',
            classified.code,
            'technical:',
            classified.technicalMessage,
          )
          throw new ActivationError('obs_recording_start_timeout', technical)
        }
        log.info('[OBSRecorder] StartRecord armed — outputActive=true after', verifyMs, 'ms budget')
        this._startDiagnostics.stage = 'wait_output_progress'
        await waitForRecordingProgress(() => this._obs.call('GetRecordStatus'))
        checkCancelled()
        if (this._stopInFlight || this._recordingFailure || !this._matchOwnedRecording) {
          throw new Error('OBS recording was stopped during startup verification.')
        }
      }
      if (this._clipsOnlySession) await this._startClipsOnlyReplayBuffer(checkCancelled)
      this._verifyingStart = false
      this._matchOwnedRecording = true
      this._gameplayRefitDone = false
      this._startedAt ??= Date.now()
      this._recording = true
      this._startDiagnostics.stage = 'recording'
      if (!this._clipsOnlySession) {
        markOwnedRecordingFile(this._outputPath)
        this._startProgressWatch()
      }
      this.onStatusChange?.(true)
      log.info(
        `[OBSRecorder] ${this._clipsOnlySession ? 'Clips-only session' : 'Recording'} started for game:`,
        game,
      )
      this._scheduleCaptureHealthCheck(game)

      // Full VOD sessions use timestamp bookmarks and post-game extraction, so they never
      // start the replay buffer. Clips-only sessions started and verified it above.

      // Begin polling Riot Live Client API for kill events
      if (game !== 'overstep') this._startLiveKillPoll()
    } catch (err) {
      const msg = describeObsError(err)
      this._lastError = msg
      // Cleanup belongs to this operation; it must not cancel a newer queued start.
      if (this._matchOwnedRecording) await this._requestStop(isCancelled())
      else await this._restorePlayerObsState()
      this._verifyingStart = false
      if (!isCancelled() && !this._recordingFailure) this.onStatusChange?.(false, msg, 'start')
      if (err instanceof ActivationError) {
        throw new ActivationError(err.code, err.technicalMessage, `OBS recording failed to start: ${msg}`, { cause: err })
      }
      throw new Error(`OBS recording failed to start: ${msg}`, { cause: err })
    }
  }

  private _startReconnectLoop(): void {
    if (this._reconnectTimer) return
    this._reconnectTimer = setInterval(() => {
      void this._attemptReconnectDuringRecording()
    }, 15_000)
    void this._attemptReconnectDuringRecording()
  }

  private _stopReconnectLoop(): void {
    if (!this._reconnectTimer) return
    clearInterval(this._reconnectTimer)
    this._reconnectTimer = null
  }

  private async _attemptReconnectDuringRecording(): Promise<void> {
    if (!this._matchOwnedRecording) {
      this._stopReconnectLoop()
      return
    }
    if (this._connected && !this._disconnectedDuringRecording) {
      this._stopReconnectLoop()
      return
    }

    const processRunning = await isObsProcessRunning()
    if (shouldReclaimAfterProcessDeath({
      processRunning,
      matchOwned: this._matchOwnedRecording,
      activelyRecording: this._recording,
      disconnectedDuringRecording: this._disconnectedDuringRecording,
      outputActive: false,
    })) {
      if (!this._obsProcessDiedDuringMatch) {
        this._obsProcessDiedDuringMatch = true
        this._stopReconnectLoop()
        log.warn('[OBSRecorder] OBS process exited during match — reclaiming')
        this.onStatusChange?.(false, 'OBS process exited during recording')
        this.onObsProcessDiedDuringMatch?.()
      }
      return
    }

    const result = await this.connect()
    if (!result.ok) return
    log.info('[OBSRecorder] Reconnected to OBS during match')
    const outputActive = await this.isObsOutputActive()
    if (outputActive) {
      const reclaimed = await this.reclaimActiveRecording()
      if (reclaimed) {
        this.onRecoveredDuringMatch?.()
      }
      return
    }
    if (shouldReleaseOwnershipAfterReconnect({
      matchOwned: this._matchOwnedRecording,
      disconnectedDuringRecording: this._disconnectedDuringRecording,
      outputActive: false,
    })) {
      log.warn('[OBSRecorder] Reconnected but OBS output idle — releasing match ownership')
      await this.releaseStaleMatchOwnership()
      this._stopReconnectLoop()
    }
  }

  /**
   * Clips-only capture: the replay buffer is the session's only output, so the session is not
   * "recording" until OBS confirms the buffer is active. Never falls back to a full VOD.
   */
  private async _startClipsOnlyReplayBuffer(checkCancelled: () => void): Promise<void> {
    this._startDiagnostics.stage = 'start_replay_buffer'
    // Own the request before awaiting its reply: a timed-out request may still start OBS.
    this._matchOwnedRecording = true
    this._startedAt = Date.now()
    this._verifyingStart = true
    await applyReplayBufferLength(this._obs, this.getSettings().replayBufferSeconds)
    try {
      await withTimeout(this._obs.call('StartReplayBuffer'), 5000, 'OBS StartReplayBuffer timed out')
    } catch (err) {
      // A protocol rejection proves this request did not start the buffer.
      const code = (err as { code?: unknown } | null)?.code
      if (typeof code === 'number' && code >= 200 && code < 1000) {
        this._matchOwnedRecording = false
        this._startedAt = null
        if (code === 500) {
          throw Object.assign(new Error('OBS Replay Buffer is already running. Stop it in OBS before a clips-only match capture starts.', { cause: err }), { code })
        }
        throw Object.assign(new Error(
          `OBS Replay Buffer could not start (${describeObsError(err)}). Enable Replay Buffer in OBS → Settings → Output, or turn on full-match recording.`,
          { cause: err },
        ), { code })
      }
      throw err
    }
    checkCancelled()
    this._startDiagnostics.stage = 'wait_replay_buffer_active'
    const deadline = Date.now() + CLIPS_ONLY_REPLAY_VERIFY_MS
    for (;;) {
      checkCancelled()
      const status = await withTimeout(this._obs.call('GetReplayBufferStatus'), 3000, 'OBS replay buffer status timed out') as { outputActive?: boolean }
      if (status.outputActive === true) break
      if (Date.now() >= deadline) {
        throw new Error(`OBS Replay Buffer did not become active within ${Math.round(CLIPS_ONLY_REPLAY_VERIFY_MS / 1000)}s, so no clips would be captured.`)
      }
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    checkCancelled()
    this._replayBufferActive = true
  }

  private async _confirmReplayBufferInactive(): Promise<void> {
    if (!this._clipsOnlySession || !this._matchOwnedRecording) return
    if (this._stopInFlight || this._recordingFailure || this._verifyingStart) return
    if (this._connected) {
      try {
        const status = await this._obs.call('GetReplayBufferStatus') as { outputActive?: boolean }
        if (status.outputActive) {
          this._replayBufferActive = true
          return
        }
      } catch {
        // WebSocket may have dropped — ConnectionClosed handles user-facing state.
        return
      }
    }
    if (!this._clipsOnlySession || !this._matchOwnedRecording || this._stopInFlight || this._recordingFailure) return
    this._markRecordingFailure('OBS Replay Buffer stopped during the match, so clips are no longer being captured. Restart OBS before your next match.')
  }

  private async _confirmRecordingInactive(): Promise<void> {
    if (this._stopInFlight || this._recordingFailure) return
    if (!this._matchOwnedRecording) return
    if (this._connected) {
      try {
        const status = await this._obs.call('GetRecordStatus') as { outputActive?: boolean }
        if (status.outputActive) {
          this._recording = true
          return
        }
      } catch {
        // WebSocket may have dropped — ConnectionClosed handles user-facing state.
        return
      }
    }
    this._recording = false
    this.onStatusChange?.(false)
    this._stopLiveKillPoll()
  }

  private _stopProgressWatch(): void {
    this._progressGeneration++
    if (this._progressTimer) clearTimeout(this._progressTimer)
    this._progressTimer = null
  }

  private _markRecordingFailure(message: string, phase?: 'stop'): void {
    this._stopProgressWatch()
    this._stopCaptureHealthCheck()
    this._recordingFailure = message
    this._lastError = message
    this._recording = false
    log.error('[OBSRecorder]', message)
    // Preserve ownership while OBS may still be active; never announce a successful stop.
    this.onStatusChange?.(false, message, this._verifyingStart ? 'start' : phase)
  }

  private async _isDriveFull(): Promise<boolean> {
    const dir = this._recordingSaveDir
    if (!dir) return false
    const free = await getFreeDiskSpaceIfKnown(dir)
    return free !== null && free < STOP_RECORDING_FREE_DISK_BYTES
  }

  /**
   * Stop cleanly while there is still room for OBS to close the file. A file cut off by a
   * full drive may not play, so stopping a little early keeps the footage already recorded.
   * Returns true when the progress watch must not schedule another check.
   */
  private async _stopIfDriveNearlyFull(generation: number): Promise<boolean> {
    const dir = this._recordingSaveDir
    if (!dir) return false
    const freeBytes = await getFreeDiskSpaceIfKnown(dir)
    if (generation !== this._progressGeneration || !this._matchOwnedRecording || this._stopInFlight || this._recordingFailure) return true
    // Unknown free space (statfs failed) is not a reason to end a recording.
    if (freeBytes === null || freeBytes >= STOP_RECORDING_FREE_DISK_BYTES) return false
    log.warn(`[OBSRecorder] Drive nearly full (${Math.round(freeBytes / (1024 * 1024))} MB free) — stopping the recording to keep what is saved`)
    const partStartedAt = this._startedAt
    const outputPath = await this._requestStop(false, true)
    // Ownership is released by the stop; keep the file for the match end to pick up.
    if (outputPath && !this._matchOwnedRecording && !this._recordingFailure) {
      this._releasedMatchOutputPath = outputPath
      this._releasedMatchStartedAt = partStartedAt
    }
    this.onDiskSpaceStop?.({ freeBytes, outputPath })
    return true
  }

  /** Size of the current recording file on disk; null when the path is unknown or unreadable. */
  private _outputFileBytes(): number | null {
    const filePath = this._outputPath
    if (!filePath) return null
    try {
      return existsSync(filePath) ? statSync(filePath).size : null
    } catch { return null }
  }

  /**
   * Mark a mid-match stall with its evidence. The partial file is left where OBS wrote it:
   * nothing on this path deletes it, and the report says how much of it survived.
   */
  private async _failStalledRecording(
    trail: OutputBytesTrail,
    sample: { outputActive: boolean | null; statusFailed: boolean; fileBytes: number | null },
  ): Promise<void> {
    const driveFull = await this._isDriveFull()
    const kind = classifyOutputStall({ driveFull, ...sample })
    const partialBytes = sample.fileBytes !== null && sample.fileBytes > 0 ? sample.fileBytes : null
    Object.assign(this._startDiagnostics, {
      output_stall_kind: kind,
      output_bytes_trail: trail.list(),
      partial_file_bytes: partialBytes,
    })
    log.warn(`[OBSRecorder] Recording stalled (${kind}); output trail:`, JSON.stringify(trail.list()))
    const kept = partialBytes !== null ? ' What was recorded so far stays on your drive.' : ''
    this._markRecordingFailure(
      kind === 'drive_full'
        ? 'Recording stopped because the drive is full. UpForge has not deleted anything. Free up space, or pick another drive in Settings → Recording, before the next match.'
        : kind === 'status_unavailable'
          ? `OBS recording is unresponsive. Restart OBS before recording another match.${kept}`
          : `OBS stopped producing recording data. Restart OBS before recording another match.${kept}`,
    )
    if (partialBytes !== null) log.info(`[OBSRecorder] Partial recording kept on disk (${partialBytes} bytes)`)
  }

  private _noteRecordState(state: unknown): void {
    if (typeof state !== 'string' || !state) return
    const previous = this._lastRecordState
    const startedAgain = state === 'OBS_WEBSOCKET_OUTPUT_STARTING' || state === 'OBS_WEBSOCKET_OUTPUT_STARTED'
    this._lastRecordState = {
      state,
      at: Date.now(),
      sawStopping: !startedAgain && (state === 'OBS_WEBSOCKET_OUTPUT_STOPPING' || previous?.sawStopping === true),
    }
  }

  /**
   * OBS reports the match output inactive while UpForge never asked it to stop. A stopped output
   * means OBS closed the file, so this is not a stall: finish the file and keep it for the match
   * end, which analyses the part that was recorded. Returns false when it could not be kept (the
   * caller then reports the failure as before).
   */
  private async _keepRecordingEndedByObs(
    trail: OutputBytesTrail,
    fileBytes: number | null,
    generation: number,
  ): Promise<boolean> {
    if (await this._isDriveFull()) return false
    const freeBytes = this._recordingSaveDir ? await getFreeDiskSpaceIfKnown(this._recordingSaveDir) : null
    if (generation !== this._progressGeneration || !this._matchOwnedRecording || this._stopInFlight || this._recordingFailure) return true
    const recordState = this._lastRecordState
    const stopRequestedInObs = recordState ? recordState.sawStopping : null
    Object.assign(this._startDiagnostics, {
      output_stall_kind: 'output_inactive' satisfies OutputStallKind,
      output_bytes_trail: trail.list(),
      partial_file_bytes: fileBytes !== null && fileBytes > 0 ? fileBytes : null,
      obs_record_state: recordState?.state ?? null,
      obs_record_state_age_ms: recordState ? Math.max(0, Date.now() - recordState.at) : null,
      obs_stop_requested_in_obs: stopRequestedInObs,
      free_disk_bytes_at_end: freeBytes,
    })
    log.warn(
      '[OBSRecorder] OBS ended the match recording itself —',
      stopRequestedInObs ? 'a stop was requested in OBS' : 'without a stop request',
      `(state ${recordState?.state ?? 'unknown'}) — keeping the file`,
    )
    // The output is already stopped, so this sends no StopRecord: it confirms idle, finishes
    // the file and releases ownership.
    const partStartedAt = this._startedAt
    const outputPath = await this._requestStop(false, true)
    const kept = outputPath !== null && !this._matchOwnedRecording && !this._recordingFailure
    if (kept) {
      this._releasedMatchOutputPath = outputPath
      this._releasedMatchStartedAt = partStartedAt
    }
    this._startDiagnostics.obs_ended_file_kept = kept
    this.onObsEndedRecording?.({ outputPath: kept ? outputPath : null, stopRequestedInObs })
    return true
  }

  /**
   * Stop a stalled or unresponsive recording. When OBS then confirms the stop and the file is
   * finished, the part recorded so far belongs to the match like any other: without this the
   * match end sees only the failure and drops it. A drive that filled up may have cut the file.
   */
  private async _stopStalledRecording(): Promise<void> {
    const partStartedAt = this._startedAt
    // Earlier parts wait for the match end, which picks the most complete one.
    const earlierParts = this._earlierMatchParts
    this._earlierMatchParts = []
    const outputPath = await this.stop()
    this._earlierMatchParts = earlierParts
    if (!outputPath || this._matchOwnedRecording || this._finalizingOutputPath === outputPath) return
    if (this._startDiagnostics.output_stall_kind === 'drive_full' || !this._startDiagnostics.partial_file_bytes) return
    this._recordingFailure = null
    this._releasedMatchOutputPath = outputPath
    this._releasedMatchStartedAt = partStartedAt
    log.info('[OBSRecorder] Stalled recording stopped cleanly — keeping the recorded part for the match end')
    this.onStalledRecordingKept?.()
  }

  private _startProgressWatch(): void {
    this._stopProgressWatch()
    const generation = this._progressGeneration
    let lastBytes: number | undefined
    let lastFileBytes: number | null = this._outputFileBytes()
    let lastProgressAt = Date.now()
    let lastSampleAt: number | null = null
    let staleStatusLogged = false
    const trail = new OutputBytesTrail()
    const owned = () => generation === this._progressGeneration && this._matchOwnedRecording && !this._stopInFlight && !this._recordingFailure
    // The file on disk growing is progress even when OBS's counter (or status call) is stuck.
    const noteFile = (counterMoved: boolean): number | null => {
      const fileBytes = this._outputFileBytes()
      if (fileGrew(lastFileBytes, fileBytes)) {
        lastProgressAt = Date.now()
        if (!counterMoved) {
          this._startDiagnostics.status_stale_while_file_grew = true
          if (!staleStatusLogged) {
            staleStatusLogged = true
            log.warn('[OBSRecorder] OBS status counter is not moving but the recording file is growing — keeping the recording')
          }
        }
      }
      if (fileBytes !== null) lastFileBytes = fileBytes
      this._startDiagnostics.file_bytes = fileBytes
      return fileBytes
    }
    const check = async () => {
      if (!owned()) return
      try {
        const status = await withTimeout(this._obs.call('GetRecordStatus'), 3000, 'OBS recording status timed out')
        if (!owned()) return
        const counterMoved = !!status.outputPaused || (Number.isFinite(status.outputBytes) &&
          (lastBytes === undefined || status.outputBytes !== lastBytes))
        if (counterMoved) lastProgressAt = Date.now()
        // A missing sample must not reset the last known counter: seeing that
        // same counter again is not evidence that the file grew.
        if (Number.isFinite(status.outputBytes)) lastBytes = status.outputBytes
        lastSampleAt = Date.now()
        const fileBytes = noteFile(counterMoved)
        const outputActive = typeof status.outputActive === 'boolean' ? status.outputActive : null
        trail.push({ obs_bytes: Number.isFinite(status.outputBytes) ? status.outputBytes : null, file_bytes: fileBytes, output_active: outputActive, status_failed: false })
        Object.assign(this._startDiagnostics, {
          stage: 'recording',
          output_active: outputActive,
          output_bytes: Number.isFinite(status.outputBytes) ? status.outputBytes : null,
          output_paused: typeof status.outputPaused === 'boolean' ? status.outputPaused : null,
          no_progress_ms: Date.now() - lastProgressAt,
          output_sample_age_ms: 0,
          output_sample_failed: false,
        })
        if (!status.outputActive || Date.now() - lastProgressAt >= 60_000) {
          const obsBytes = Number.isFinite(status.outputBytes) ? status.outputBytes : null
          if (outputActive === false && ((fileBytes ?? 0) > 0 || (obsBytes ?? 0) > 0)
            && await this._keepRecordingEndedByObs(trail, fileBytes, generation)) return
          await this._failStalledRecording(trail, { outputActive, statusFailed: false, fileBytes })
          await this._stopStalledRecording()
          return
        }
        if (await this._stopIfDriveNearlyFull(generation)) return
      } catch {
        if (generation !== this._progressGeneration) return
        const fileBytes = noteFile(false)
        trail.push({ obs_bytes: null, file_bytes: fileBytes, output_active: null, status_failed: true })
        // Keep the last good sample: a status call failing as the socket drops must not
        // erase the evidence of whether OBS was still writing.
        Object.assign(this._startDiagnostics, {
          stage: 'recording',
          no_progress_ms: Date.now() - lastProgressAt,
          output_sample_age_ms: lastSampleAt === null ? null : Date.now() - lastSampleAt,
          output_sample_failed: true,
        })
        // Connection recovery owns disconnects. A connected but unresponsive OBS is unhealthy.
        if (this._connected && owned() && Date.now() - lastProgressAt >= 60_000) {
          await this._failStalledRecording(trail, { outputActive: null, statusFailed: true, fileBytes })
          await this._stopStalledRecording()
          return
        }
      }
      if (owned()) {
        this._progressTimer = setTimeout(() => { void check() }, 10_000)
      }
    }
    this._progressTimer = setTimeout(() => { void check() }, 10_000)
  }

  stop(): Promise<string | null> {
    if (this._matchPartChoice) return this._matchPartChoice
    if (this._earlierMatchParts.length === 0) return this._stopLastPart()
    const lastStartedAt = this._matchOwnedRecording ? this._startedAt : this._releasedMatchStartedAt
    const choice = this._stopLastPart()
      .then((lastPath) => this._chooseMatchPart(lastPath, lastStartedAt))
      .finally(() => { if (this._matchPartChoice === choice) this._matchPartChoice = null })
    this._matchPartChoice = choice
    return choice
  }

  /**
   * The match had more than one file. Hand the match end the most complete one (largest on
   * disk), so a short restart after OBS stopped does not replace most of the match. Nothing is
   * deleted. Returns null only when the last stop failed (the failure is already reported).
   */
  private _chooseMatchPart(lastPath: string | null, lastStartedAt: number | null): string | null {
    const parts = this._earlierMatchParts
    this._earlierMatchParts = []
    if (!lastPath || this._recordingFailure) return lastPath
    const sizeOf = (filePath: string): number => {
      try { return existsSync(filePath) ? statSync(filePath).size : 0 } catch { return 0 }
    }
    let best = { path: lastPath, startedAt: lastStartedAt, bytes: sizeOf(lastPath) }
    for (const part of parts) {
      const bytes = sizeOf(part.path)
      if (bytes > best.bytes) best = { ...part, bytes }
    }
    if (best.path !== lastPath) {
      log.info(`[OBSRecorder] Match had ${parts.length + 1} recording parts — using the most complete one (${best.bytes} bytes)`)
      this._chosenPartStartedAt = best.startedAt
    }
    return best.path
  }

  /**
   * When the match end used an earlier part, when that part started recording (null otherwise).
   * Read once: timeline offsets must be measured from the file that is uploaded.
   */
  takeChosenMatchPartStartedAt(): number | null {
    const startedAt = this._chosenPartStartedAt
    this._chosenPartStartedAt = null
    return startedAt
  }

  private _stopLastPart(): Promise<string | null> {
    if (this._startContext) {
      this._startContext.cancelled = true
      // A queued match does not own an onboarding check's output.
      if (!this._matchOwnedRecording && !this._recording) return Promise.resolve(null)
    }
    // Match-end and watchdog callers must never stop an unrelated OBS recording.
    // Keep returning an existing operation while our own file finishes closing.
    if (!this._matchOwnedRecording && !this._stopInFlight) {
      const filePath = this._releasedMatchOutputPath
      if (!filePath) return Promise.resolve(null)
      this._stopInFlight = this._finalizeReleasedMatchFile(filePath)
        .finally(() => { this._stopInFlight = null })
      return this._stopInFlight
    }
    return this._requestStop(false, true)
  }

  /** Finalize only the saved match file; current OBS output may belong to the user. */
  private async _finalizeReleasedMatchFile(filePath: string): Promise<string | null> {
    this._stopRecordingMonitors()
    this._noteRecordingStopped()
    try {
      await this._finalizeRecordingFile(filePath, true)
      return filePath
    } catch (err) {
      this._markRecordingFailure(describeObsError(err), 'stop')
      return null
    }
  }

  /** `retry`: keep retrying (match end / watchdog). Start-path cleanup fails fast instead. */
  private _requestStop(suppressStoppedStatus = false, retry = false): Promise<string | null> {
    if (this._stopInFlight) return this._stopInFlight
    this._stopInFlight = (retry
      ? this._stopWithRetry(suppressStoppedStatus)
      : this._stopRecording(undefined, suppressStoppedStatus)
    ).finally(() => { this._stopInFlight = null })
    return this._stopInFlight
  }

  /** Backoff between stop attempts while OBS has not confirmed idle (card 232). */
  static readonly STOP_RETRY_DELAYS_MS: readonly number[] = [5_000, 15_000, 45_000]

  /**
   * A single timed-out StopRecord used to strand ownership for hours. Retry while UpForge
   * still owns the output; ownership is released only once OBS confirms idle.
   */
  private async _stopWithRetry(suppressStoppedStatus: boolean): Promise<string | null> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this._stopAttempt(undefined, suppressStoppedStatus)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        const delay = OBSRecorder.STOP_RETRY_DELAYS_MS[attempt]
        // Ownership already released (e.g. file finalisation failed): nothing to retry.
        if (!this._matchOwnedRecording || delay === undefined) {
          this._markRecordingFailure(message, 'stop')
          if (this._matchOwnedRecording) {
            log.warn(`[OBSRecorder] Giving up on stop after ${attempt + 1} attempts — OBS may still be recording: ${message}`)
            this.onStopGaveUp?.(message)
          }
          return null
        }
        log.warn(`[OBSRecorder] Stop attempt ${attempt + 1} failed (${message}) — retrying in ${delay / 1000}s`)
        await new Promise((resolve) => setTimeout(resolve, delay))
      }
    }
  }

  private async _stopRecording(shutdownRequest?: Promise<{ outputPath?: string }>, suppressStoppedStatus = false): Promise<string | null> {
    try {
      return await this._stopAttempt(shutdownRequest, suppressStoppedStatus)
    } catch (err) {
      this._markRecordingFailure(err instanceof Error ? err.message : String(err), 'stop')
      return null
    }
  }

  /** One stop attempt; throws on failure without marking the recording failed. */
  private async _stopAttempt(shutdownRequest?: Promise<{ outputPath?: string }>, suppressStoppedStatus = false): Promise<string | null> {
    const ownsMatchFile = this._matchOwnedRecording && !this._clipsOnlySession
    this._stopRecordingMonitors()
    if (shutdownRequest) {
      const response = await withTimeout(shutdownRequest, 5000, 'OBS stop request timed out. Restart OBS.')
      if (response.outputPath) this._outputPath = response.outputPath
    }
    // OBS crashed mid-match: no process means no output, so the file it left (crash-safe MKV /
    // hybrid MP4) is final. Release ownership and hand back that path instead of failing the match.
    let obsGone = false
    if (!this._connected && this._obsProcessDiedDuringMatch && !(await isObsProcessRunning())) {
      obsGone = true
      log.warn('[OBSRecorder] OBS exited during the match — treating recording as stopped:', this._outputPath)
    }
    if (!this._connected && !obsGone) {
      const result = await withTimeout(this.connect(), 5000, 'OBS reconnect timed out')
      if (!result.ok) throw new Error('Cannot reach OBS to confirm recording stopped. Restart OBS.')
    }
    if (obsGone) {
      if (this._clipsOnlySession) this._outputPath = null
      this._replayBufferActive = false
    } else if (this._clipsOnlySession) {
      if (!shutdownRequest) {
        // 501 = output not running: the buffer already stopped (e.g. reported mid-match).
        await withTimeout(this._obs.call('StopReplayBuffer'), 5000, 'OBS replay buffer stop timed out')
          .catch((err) => { if ((err as { code?: unknown } | null)?.code !== 501) throw err })
      }
      await waitForRecordingStopped(() => this._obs.call('GetReplayBufferStatus'))
      this._replayBufferActive = false
      this._outputPath = null
    } else {
      const status = await readStatusPatiently(() => this._obs.call('GetRecordStatus'))
      const sendStop = async (): Promise<void> => {
        const response = await withTimeout(this._obs.call('StopRecord'), 5000, 'OBS stop request timed out. Restart OBS.')
        if (response.outputPath) this._outputPath = response.outputPath
      }
      if (status.outputActive && !shutdownRequest) await sendStop()
      await waitForRecordingStopped(() => this._obs.call('GetRecordStatus'), undefined, {
        resendStop: shutdownRequest ? undefined : sendStop,
        // A start failure keeps the stage it failed at; only a plain stop reports its own samples.
        onSample: (sample) => {
          if (this._verifyingStart) return
          Object.assign(this._startDiagnostics, {
            stage: 'stop_confirm',
            output_active: typeof sample.outputActive === 'boolean' ? sample.outputActive : null,
            output_bytes: Number.isFinite(sample.outputBytes) ? sample.outputBytes : null,
          })
        },
      })
    }
    if (ownsMatchFile) markOwnedRecordingFile(this._outputPath)
    // It is now safe to release ownership. File finalization is a separate success condition.
    this._recording = false
    this._matchOwnedRecording = false
    this._startedAt = null
    this._clipsOnlySession = false
    this._streamerSession = false
    this._stopCaptureHealthCheck()
    this._disconnectedDuringRecording = false
    this._noteRecordingStopped()
    // After a crash the file only exists if OBS got to write it; the match-end path scan handles the rest.
    if (this._outputPath && (!obsGone || existsSync(this._outputPath))) {
      await this._finalizeRecordingFile(this._outputPath, ownsMatchFile && !suppressStoppedStatus)
    }
    // A capture failure already sent the stopped state and its error. Successful
    // cleanup must not report that same failure again as a separate stop error.
    if (!this._recordingFailure && !suppressStoppedStatus) {
      this.onStatusChange?.(false, undefined, this._verifyingStart ? 'start' : 'stop')
    }
    await this._restorePlayerObsState()
    log.info('[OBSRecorder] Recording stop confirmed. Output:', this._outputPath)
    return this._outputPath
  }

  private async _currentProgramSceneName(): Promise<string | null> {
    try {
      const program = await this._obs.call('GetCurrentProgramScene') as { currentProgramSceneName?: string }
      const name = program.currentProgramSceneName ?? null
      return name && name !== UPFORGE_SCENE_NAME ? name : null
    } catch {
      return null
    }
  }

  /** Keep the earliest player state: a retried start must not remember UpForge's own profile. */
  private _rememberPlayerObsState(next: PlayerObsRestore): void {
    const pending = this._playerObsRestore
    const merged = {
      profileName: pending?.profileName ?? next.profileName,
      sceneName: pending?.sceneName ?? next.sceneName,
    }
    this._playerObsRestore = merged.profileName || merged.sceneName ? merged : null
  }

  private _audioRestorePath(): string {
    return join(app.getPath('userData'), 'obs-audio-restore.json')
  }

  /** Choose what sound the recording holds. Never blocks a recording: failures are logged. */
  private async _applyAudioRouting(config: RecorderConfig): Promise<void> {
    try {
      let mode = resolveRecordingAudioMode(config)
      if (mode === null) {
        // Not opted in: leave OBS sound as it is. Only undo an earlier opt-in on UpForge's own
        // profile (track 6 recording); player sources are never touched in this path.
        const current = await this._obs.call('GetProfileParameter', {
          parameterCategory: 'SimpleOutput',
          parameterName: 'RecTracks',
        }) as { parameterValue?: unknown }
        if (!needsGameOnlyUndo(current?.parameterValue)) return
        mode = 'voice'
      }
      const inputs = await readObsAudioInputs(this._obs)
      const plan = buildObsAudioRoutingPlan({
        mode,
        platform: process.platform,
        obsStudioVersion: this._obsStudioVersion,
        inputs,
      })
      const result = await applyObsAudioRouting(this._obs, plan)
      if (result.cleared.length) {
        const restorePath = this._audioRestorePath()
        writeAudioRestoreList(restorePath, [...readAudioRestoreList(restorePath), ...result.cleared])
      }
    } catch (err) {
      log.warn('[OBSRecorder] Audio routing skipped (non-fatal):', describeObsError(err))
    }
  }

  /** Put back the track ticks UpForge took off the player's sources, once nothing UpForge owns records. */
  private async _restoreAudioRouting(): Promise<void> {
    if (!this._connected || this._recording || this._matchOwnedRecording) return
    try {
      const restorePath = this._audioRestorePath()
      const names = readAudioRestoreList(restorePath)
      if (!names.length) return
      writeAudioRestoreList(restorePath, await restoreObsAudioRouting(this._obs, names))
    } catch (err) {
      log.warn('[OBSRecorder] Audio track restore failed (will retry):', describeObsError(err))
    }
  }

  /** Best effort: put back the player's OBS profile and scene once nothing UpForge owns is live. */
  private async _restorePlayerObsState(): Promise<void> {
    await this._restoreAudioRouting()
    const pending = this._playerObsRestore
    if (!pending || !this._connected) return
    if (await restorePlayerObsState(this._obs, pending, UPFORGE_SCENE_NAME)) {
      if (this._playerObsRestore === pending) this._playerObsRestore = null
    }
  }

  private _stopRecordingMonitors(): void {
    this._stopProgressWatch()
    this._stopReconnectLoop()
    if (this._recordInactiveSettleTimer) {
      clearTimeout(this._recordInactiveSettleTimer)
      this._recordInactiveSettleTimer = null
    }
    if (this._replayInactiveSettleTimer) {
      clearTimeout(this._replayInactiveSettleTimer)
      this._replayInactiveSettleTimer = null
    }
    this._stopLiveKillPoll()
  }

  private async _finalizeRecordingFile(filePath: string, allowDeferred: boolean): Promise<void> {
    const ready = await this._waitForRecordingFile(filePath)
    if (!ready) {
      if (!allowDeferred || this._recordingFailure) {
        throw new Error(`OBS recording file did not finalize: ${filePath}. Restart OBS before recording another match.`)
      }
      this._finalizingOutputPath = filePath
      log.info('[OBSRecorder] Stopped output is still finalizing; retaining it for background recovery:', filePath)
    } else this._finalizingOutputPath = null
  }

  forceStop(): void {
    if (this._stopInFlight) return
    // Quit/update must never stop a recording the user started in OBS themselves.
    if (!this._matchOwnedRecording && !this._clipsOnlySession) return
    // Send immediately: before-quit callers cannot keep Electron alive to await a status query.
    const request = this._clipsOnlySession
      ? this._obs.call('StopReplayBuffer').then(() => ({}))
      : this._obs.call('StopRecord')
    this._stopInFlight = this._stopRecording(request).finally(() => { this._stopInFlight = null })
  }

  /** Wait until the muxed file exists and size has stabilized (OBS writes async after StopRecord). */
  private async _waitForRecordingFile(filePath: string): Promise<boolean> {
    const pollMs = 500
    const maxWaitMs = 45_000
    let lastSize = -1
    let stableChecks = 0
    const deadline = Date.now() + maxWaitMs

    while (Date.now() < deadline) {
      if (!existsSync(filePath)) {
        await new Promise((r) => setTimeout(r, pollMs))
        continue
      }
      let size = 0
      try {
        size = statSync(filePath).size
      } catch {
        await new Promise((r) => setTimeout(r, pollMs))
        continue
      }
      if (size > 0 && size === lastSize) {
        stableChecks++
        if (stableChecks >= 2) return true
      } else {
        stableChecks = 0
      }
      lastSize = size
      await new Promise((r) => setTimeout(r, pollMs))
    }

    return false
  }

  // ── Replay buffer clip saving ────────────────────────────────────────────────

  /**
   * Trigger OBS to save the current replay buffer contents as a clip file.
   * Returns the path to the saved file, or null if it times out / fails.
   */
  async saveReplayClip(timeoutMs = 10_000): Promise<string | null> {
    if (!this._connected || !this._replayBufferActive) return null

    // Serialize saves — if a save is already in flight, skip.
    // A multikill produces overlapping footage anyway; the last save covers the full sequence.
    if (this._savingReplay) {
      log.info('[OBSRecorder] saveReplayClip: save already in progress — skipping (multikill)')
      return null
    }

    this._savingReplay = true
    try {
      const clipPath = await new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('ReplayBufferSaved timeout')), timeoutMs)
        this._pendingReplaySave = (path) => { clearTimeout(timer); resolve(path) }
        this._obs.call('SaveReplayBuffer').catch((err) => {
          clearTimeout(timer)
          this._pendingReplaySave = null
          reject(err)
        })
      })
      return clipPath
    } catch (err) {
      log.warn('[OBSRecorder] saveReplayClip failed:', err)
      return null
    } finally {
      this._savingReplay = false
    }
  }

  /** True while the replay buffer is running (clips-only sessions). */
  isReplayBufferActive(): boolean {
    return this._connected && this._replayBufferActive
  }

  /**
   * Save the replay buffer and attach `meta` to the ReplayBufferSaved callback.
   * Returns null without touching another save's meta when one is already in flight.
   */
  async saveReplayClipWithMeta(meta: ReplayClipSavedMeta, timeoutMs = 10_000): Promise<string | null> {
    if (!this._connected || !this._replayBufferActive || this._savingReplay) return null
    this._pendingReplayMeta = meta
    const clipPath = await this.saveReplayClip(timeoutMs)
    if (!clipPath && this._pendingReplayMeta === meta) this._pendingReplayMeta = undefined
    return clipPath
  }

  // ── Live kill detection via Riot Local Client API ────────────────────────────

  private _startLiveKillPoll(): void {
    this._stopLiveKillPoll()
    const generation = this._liveKillGeneration
    this._seenKillIds.clear()
    this._localPlayerName = null
    this._liveKillStamps = []

    // Port 2999 Live Client API is deprecated in modern Valorant — probe once before polling.
    void this._riotGet<{ riotId?: string }>('/liveclientdata/activeplayer')
      .then((data) => {
        if (generation !== this._liveKillGeneration) return
        this._localPlayerName = data?.riotId?.split('#')[0] ?? null
        this._liveKillPollTimer = setInterval(() => {
          this._pollKillEvents()
        }, 2_000)
      })
      .catch(() => {
        log.info('[OBSRecorder] Live Client API unavailable — live kill stamps disabled; post-match extraction will still run')
      })
  }

  private _stopLiveKillPoll(): void {
    this._liveKillGeneration++
    this._killPollInFlight = null
    this._playerFetchInFlight = null
    if (this._liveKillPollTimer) {
      clearInterval(this._liveKillPollTimer)
      this._liveKillPollTimer = null
    }
    this._seenKillIds.clear()
    this._localPlayerName = null
    // Keep _liveKillStamps until the next start() so post-match extract can use them.
  }

  private _fetchLocalPlayerName(): void {
    const generation = this._liveKillGeneration
    if (this._playerFetchInFlight === generation) return
    this._playerFetchInFlight = generation
    this._riotGet<{ riotId: string }>('/liveclientdata/activeplayer')
      .then((data) => {
        if (generation !== this._liveKillGeneration) return
        if (data?.riotId) {
          this._localPlayerName = data.riotId.split('#')[0]
          log.info('[OBSRecorder] Local player name:', this._localPlayerName)
        }
      })
      .catch(() => { /* pre-game — retry via poll loop */ })
      .finally(() => { if (this._playerFetchInFlight === generation) this._playerFetchInFlight = null })
  }

  private async _pollKillEvents(): Promise<void> {
    // Stamp kills whenever we own a recording session (full VOD or clips-only).
    if (!this._matchOwnedRecording || !this._startedAt) return
    const generation = this._liveKillGeneration
    if (this._killPollInFlight === generation) return
    this._killPollInFlight = generation

    try {
      const data = await this._riotGet<{ Events: LiveKillEvent[] }>('/liveclientdata/eventdata')
      if (generation !== this._liveKillGeneration || !this._matchOwnedRecording || !this._startedAt) return
      if (!data?.Events) return

      // Resolve player name if we don't have it yet
      if (!this._localPlayerName) {
        this._fetchLocalPlayerName()
        return
      }

      for (const evt of data.Events) {
        if (evt.EventName !== 'Kill') continue
        if (this._seenKillIds.has(evt.EventID)) continue
        this._seenKillIds.add(evt.EventID)

        // Only trigger on kills made BY the local player
        if (!evt.KillerName?.toLowerCase().includes(this._localPlayerName.toLowerCase())) continue

        const recordingOffsetMs = Math.max(0, Date.now() - this._startedAt)
        this._liveKillStamps.push({
          eventTimeSec: evt.EventTime,
          recordingOffsetMs,
          victimName: evt.VictimName,
          stampedAt: Date.now(),
        })
        log.info(
          `[OBSRecorder] Kill stamped EventID=${evt.EventID} eventTime=${evt.EventTime.toFixed(1)}s recordingOffset=${recordingOffsetMs}ms`,
        )

        // Replay-buffer save only in clips-only mode.
        if (!this._replayBufferActive) continue

        log.info(`[OBSRecorder] Kill detected (EventID=${evt.EventID}) — saving replay buffer`)
        this._pendingReplayMeta = {
          eventTimeSec: evt.EventTime,
          victimName: evt.VictimName,
        }
        const clipPath = await this.saveReplayClip()
        if (generation !== this._liveKillGeneration) return
        if (clipPath) {
          log.info('[OBSRecorder] Replay clip saved:', clipPath)
        } else {
          this._pendingReplayMeta = undefined
        }
      }
    } catch {
      // Riot API not available between rounds / after match — normal, suppress
    } finally {
      if (this._killPollInFlight === generation) this._killPollInFlight = null
    }
  }

  private _riotGet<T>(path: string): Promise<T> {
    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: '127.0.0.1',
          port: 2999,
          path,
          method: 'GET',
          rejectUnauthorized: false,
          timeout: 1_500,
        },
        (res) => {
          let body = ''
          res.on('data', (d) => { body += d })
          res.on('end', () => {
            try { resolve(JSON.parse(body)) }
            catch { reject(new Error('JSON parse error')) }
          })
        },
      )
      req.on('error', reject)
      req.on('timeout', () => { req.destroy(); reject(new Error('timeout')) })
      req.end()
    })
  }
}
