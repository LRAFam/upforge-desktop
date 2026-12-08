import { APP_VERSION } from './app-version'
import { ERROR_REPORTING_KEY } from './error-reporting-key'
/**
 * trainer-bridge.ts
 * Electron main-process module that manages the Godot training process.
 * - Picks a free localhost port and spawns the Godot trainer with `-- --upforge-port=<N>`
 * - Connects to its TCP socket (IPC)
 * - Sends drill config, receives session results and lifecycle events
 * - Forwards results to the renderer via IPC, plus exactly one `trainer:session-ended` per launch
 * - Trainers that stay open between runs (`keep_open`): a run the trainer starts itself (R) is a new launch
 *   (`trainer:run-started`), and the next drill it asks for (N, `trainer:next-drill`) goes on the same socket
 */

import { spawn as nodeSpawn, ChildProcess } from 'child_process'
import { app, BrowserWindow } from 'electron'
import net from 'net'
import path from 'path'
import fs from 'fs'
import log from 'electron-log'
import type { AuthManager } from './auth-manager'
import { withLaunchGame } from './trainer-payload'
import type { TrainerTargetPalette } from '../../src/lib/trainer-display'
import { isBotTier, type BotTier, type BotTierSource } from '../../src/lib/bot-tier'

/** Legacy fixed port (trainer builds before the per-launch port). Not used for new launches. */
export const LEGACY_TRAINER_PORT = 7891
const TRAINER_HOST = '127.0.0.1'
const CONNECT_RETRY_MS = 300
/** ~20s: a cold Godot start or a Windows Defender scan can take well over 6s. */
const CONNECT_TIMEOUT_MS = 20_000
/**
 * After N on the trainer's end card, the next launch goes to that open window for this long (the trainer waits
 * 10 s too). Any other launch starts a fresh trainer: an open window behind UpForge may not come forward by itself.
 */
const NEXT_DRILL_REUSE_MS = 10_000

export type TrainerScenario =
  | 'flick' | 'tracking' | 'microadjust' | 'switching' | 'duel'
  | 'gridshot' | 'sixshot' | 'microflick' | 'strafe_track' | 'strafe_aim' | 'head_height' | 'angle_clearing' | 'distance_switching'
  | 'hold_angle' | 'jiggle_peek' | 'trade_window' | 'stay_tradable' | 'clear_site'
  | 'flash_swing' | 'operator_hold' | 'defuse_decision' | 'retake_crossfire' | 'angle_route'
  | 'spray_control'
  | 'rerun_this_death'

/** "Rerun this death": the angle pack built by src/lib/rerun-pack.ts (one angle + a `rerun` block). */
export type RerunAnglePackConfig = Record<string, unknown>

export interface DrillConfig {
  distances_m?: [number, number]
  scenario: TrainerScenario
  duration_seconds: number
  difficulty: 'easy' | 'medium' | 'hard' | 'pro'
  target_size_override?: number
  /** Assigned/user drill this run counts towards (never set for free play). Sent to the API in metadata. */
  user_drill_id?: number
  /** Only for `rerun_this_death`: the pack to play (trainer 1.25.0 and later). */
  angle_pack?: RerunAnglePackConfig
  /**
   * `true` runs the drill's guided lesson before the clock even when this PC has seen it ("Show the lesson").
   * Left out, the trainer shows a lesson the first time only. Drills without a lesson ignore it.
   */
  lesson?: boolean
  /** Colour of targets and enemy heads. Left out = each drill's own colours; sent only to trainers 1.14.0 and later. */
  target_palette?: TrainerTargetPalette
  /**
   * `true`: after the result the trainer stays open on its end card (R again, N next drill, Esc back to UpForge)
   * instead of closing. Sent only to trainers that read it (trainerStaysOpen).
   */
  keep_open?: boolean
  /** The drill the end card offers next (a guided session's next step). Sent only with `keep_open`. */
  next_scenario?: TrainerScenario
  /** Bot tier, Iron to Radiant (src/lib/bot-tier.ts): from the player's rank, or their own pick in the trainer. */
  bot_tier?: BotTier
  bot_tier_source?: BotTierSource
  context?: {
    weakness?: string
    score?: number
    user_rank?: string
  }
  mouse_settings?: {
    dpi: number
    game: string
    sensitivity: number
    fov: number
    movement_speed?: number
    trainer_volume?: number
    /** In-game Scoped Sensitivity Multiplier (Operator Hold). */
    scoped_multiplier?: number
    /** V-Sync on or off for the drill (trainer default: off). */
    vsync?: boolean
    /** Frame cap; 0 = no cap (trainer default: 360). */
    max_fps?: number
  }
  crosshair_settings?: {
    /** 2: outer_offset from the centre, dot_size / outline_* read (trainer CrosshairConfig.VERSION). */
    version: number
    color: [number, number, number]
    outline_show: boolean
    outline_thickness: number
    outline_opacity: number
    dot_show: boolean
    dot_size: number
    dot_opacity: number
    inner_show: boolean
    inner_thickness: number
    inner_length: number
    inner_offset: number
    inner_opacity: number
    outer_show: boolean
    outer_thickness: number
    outer_length: number
    outer_offset: number
    outer_opacity: number
  }
}

export interface SessionResult {
  scenario: string
  duration_seconds: number
  score: number
  accuracy_pct: number
  avg_reaction_ms: number
  consistency_score: number
  targets_hit: number
  targets_missed: number
  heatmap: Array<{ x: number; y: number; hit: boolean }>
  completed_at: string
  max_streak?: number
  min_reaction_ms?: number
  max_reaction_ms?: number
  metadata?: Record<string, unknown>
  targets_per_minute?: number
}

/** What the renderer needs to replay / attribute a run (no mouse or crosshair settings). */
export interface TrainerLaunchInfo {
  distances_m?: [number, number]
  launchId: number
  game?: string
  scenario: string
  duration_seconds: number
  difficulty: DrillConfig['difficulty']
  user_drill_id?: number
  context?: DrillConfig['context']
  /** The trainer stays open after this run's result (it was sent `keep_open`). */
  keep_open?: boolean
  /** Set on a run the trainer started itself from its end card (R): the launchId of the run it repeats. */
  repeat_of?: number
  /** `rerun_this_death` only: the pack it played, so "Play again" reruns the same death. */
  angle_pack?: RerunAnglePackConfig
}

/** `trainer:next-drill`: the player pressed N on the trainer's end card. The app sends the next drill (a launch). */
export interface TrainerNextDrillRequest {
  /** The run whose end card asked. */
  launchId: number
  scenario: string | null
  next: string | null
}

/** game_started / match_started: UpForge closed the trainer because a game opened or a match began. */
export type TrainerEndReason =
  | 'completed' | 'user_exit' | 'unknown_scenario' | 'invalid_config' | 'error' | 'crashed' | 'launch_failed'
  | 'game_started' | 'match_started'

export interface TrainerSessionEnded {
  launchId: number
  reason: TrainerEndReason
  scenario: string | null
  message?: string
  exitCode?: number | null
}

const ABORT_REASONS = new Set(['user_exit', 'unknown_scenario', 'invalid_config', 'error'])

/** Parse one line from Godot: lifecycle event, session result, or garbage. */
export function parseTrainerLine(line: string):
  | { kind: 'event'; event: string; reason: string; scenario: string | null; message?: string; next?: string; bot_tier?: string }
  | { kind: 'result'; result: SessionResult }
  | null {
  let parsed: unknown
  try { parsed = JSON.parse(line) } catch { return null }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const obj = parsed as Record<string, unknown>
  if ('event' in obj) {
    return {
      kind: 'event',
      event: String(obj.event),
      reason: typeof obj.reason === 'string' ? obj.reason : 'error',
      scenario: typeof obj.scenario === 'string' ? obj.scenario : null,
      ...(typeof obj.message === 'string' ? { message: obj.message } : {}),
      ...(typeof obj.next === 'string' ? { next: obj.next } : {}),
      ...(typeof obj.bot_tier === 'string' ? { bot_tier: obj.bot_tier } : {}),
    }
  }
  return { kind: 'result', result: obj as unknown as SessionResult }
}

// ── Launch failures: plain text with one action ─────────────────────────────────

export const TRAINER_MISSING_MESSAGE = 'The aim trainer is missing from your UpForge install. Reinstall UpForge to restore it.'
export const TRAINER_BLOCKED_MESSAGE = 'Your antivirus or security settings blocked the aim trainer. Allow UpForge in your antivirus, then try again.'
export const TRAINER_START_FAILED_MESSAGE = 'The aim trainer did not start. Try again, or restart UpForge.'

/** A launch failure whose message is already written for players (shown as is). */
export class TrainerLaunchError extends Error {
  constructor(readonly code: 'missing' | 'no_response' | 'exited' | 'superseded' | 'stopped', message: string) {
    super(message)
    this.name = 'TrainerLaunchError'
  }
}

/**
 * What the player sees when a launch fails. System errors from starting the process become one plain
 * action; anything else is generic in a packaged app (paths and developer steps stay in the log).
 */
export function trainerLaunchErrorMessage(err: unknown, packaged: boolean = app.isPackaged): string {
  if (err instanceof TrainerLaunchError) return err.message
  const code = (err as { code?: unknown } | null)?.code
  if (code === 'ENOENT') return TRAINER_MISSING_MESSAGE
  // Windows reports a process an antivirus refused to start as UNKNOWN; macOS / Linux as EACCES / EPERM.
  if (code === 'EACCES' || code === 'EPERM' || code === 'UNKNOWN') return TRAINER_BLOCKED_MESSAGE
  // A drill this build's trainer does not have yet: the message is written for players (one action: update).
  if (code === 'outdated' && (err as Error).message) return (err as Error).message
  const detail = (err as Error | null)?.message
  return !packaged && detail ? detail : TRAINER_START_FAILED_MESSAGE
}

/**
 * The command that starts the trainer: the bundled binary, or in development the Godot editor (Mac /
 * Linux). A packaged app that lost its binary (e.g. removed by antivirus) never falls back to the editor.
 */
export function resolveTrainerSpawn(opts: {
  packaged: boolean
  platform: NodeJS.Platform
  trainerPath: string
  appPath: string
  exists: (p: string) => boolean
}): { cmd: string; args: string[] } {
  if (opts.exists(opts.trainerPath)) return { cmd: opts.trainerPath, args: [] }
  if (opts.packaged) throw new TrainerLaunchError('missing', TRAINER_MISSING_MESSAGE)

  if (opts.platform === 'win32') {
    throw new Error(
      `UpForge Trainer binary not found at: ${opts.trainerPath}\n\n` +
      'To fix: export the Godot project (upforge-trainer) for Windows ' +
      'and place upforge-trainer.exe in resources/trainer/, ' +
      'or install the full UpForge release which bundles it automatically.'
    )
  }

  // Mac/Linux dev fallback: run the Godot project directly via editor CLI.
  // Check absolute paths — Electron's main process doesn't inherit shell PATH.
  const godotCandidates = [
    '/Applications/Godot.app/Contents/MacOS/Godot',
    '/opt/homebrew/bin/godot',
    '/usr/local/bin/godot',
  ]
  const godotBin = godotCandidates.find(c => {
    try { return opts.exists(c) } catch { return false }
  })
  if (!godotBin) {
    throw new Error('Godot engine not found. Install from godotengine.org or: brew install godot')
  }
  return { cmd: godotBin, args: ['--path', path.resolve(opts.appPath, '..', 'upforge-trainer')] }
}

/** How to start the trainer process. Read by the trainer at start, before any drill config arrives. */
export interface TrainerSpawnOptions {
  /** `--upforge-windowed`: a maximized window instead of the trainer's own choice (exclusive fullscreen on Windows). */
  windowed?: boolean
}

/** The trainer's own arguments (after `--`): the connection port, then the window mode (scripts/Main.gd). */
export function trainerUserArgs(port: number, opts: TrainerSpawnOptions = {}): string[] {
  return [`--upforge-port=${port}`, ...(opts.windowed ? ['--upforge-windowed'] : [])]
}

/** Ask the OS for a free localhost port. */
export function getFreePort(host = TRAINER_HOST): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.unref()
    srv.once('error', reject)
    srv.listen(0, host, () => {
      const addr = srv.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      srv.close(() => (port ? resolve(port) : reject(new Error('Could not pick a free port'))))
    })
  })
}

interface LaunchState {
  id: number
  config: DrillConfig
  info: TrainerLaunchInfo
  port: number
  proc: ChildProcess | null
  socket: net.Socket | null
  ended: boolean
  connected: boolean
  /** Set when the pre-connect phase must stop (spawn error, early exit, superseded). */
  connectAbort: ((err: Error) => void) | null
  /** When the trainer, open on its end card, asked for the next drill (N); null when it has not. */
  nextAskedAt: number | null
}

export interface TrainerBridgeOptions {
  spawn?: typeof nodeSpawn
  resolveSpawnArgs?: () => { cmd: string; args: string[] }
  getPort?: () => Promise<number>
  connectTimeoutMs?: number
  connectRetryMs?: number
  nextDrillReuseMs?: number
  now?: () => number
}

export class TrainerBridge {
  private _launch: LaunchState | null = null
  private _generation = 0
  private _buffer: string = ''
  private _mainWindow: (() => BrowserWindow | null)
  private _authManager: AuthManager | null = null
  private _opts: TrainerBridgeOptions
  private _lastLaunch: TrainerLaunchInfo | null = null

  private _onResultCallback?: (result: SessionResult, launch: TrainerLaunchInfo | null) => void
  private _onEndedCallback?: (ended: TrainerSessionEnded) => void
  private _onRunStartedCallback?: (launch: TrainerLaunchInfo) => void
  private _onBotTierChangedCallback?: (tier: BotTier) => void

  constructor(getMainWindow: () => BrowserWindow | null, authManager?: AuthManager, opts: TrainerBridgeOptions = {}) {
    this._mainWindow = getMainWindow
    this._authManager = authManager ?? null
    this._opts = opts
  }

  setResultCallback(cb: (result: SessionResult, launch: TrainerLaunchInfo | null) => void): void {
    this._onResultCallback = cb
  }

  setEndedCallback(cb: (ended: TrainerSessionEnded) => void): void {
    this._onEndedCallback = cb
  }

  /** A run the trainer started itself from its end card (R): a new launch with the same drill (`repeat_of` set). */
  setRunStartedCallback(cb: (launch: TrainerLaunchInfo) => void): void {
    this._onRunStartedCallback = cb
  }

  /** ← → on the trainer's start or end card picked another bot tier (the next launches keep it this session). */
  setBotTierChangedCallback(cb: (tier: BotTier) => void): void {
    this._onBotTierChangedCallback = cb
  }

  setAuthManager(authManager: AuthManager): void {
    this._authManager = authManager
  }

  /** Last launched drill (kept after it ends so a result view can replay it). */
  get lastLaunch(): TrainerLaunchInfo | null {
    return this._lastLaunch
  }

  /** True while the trainer is open: starting, running a drill, or on its end card between runs. */
  get isRunning(): boolean {
    return this._launch !== null
  }

  /** Resolve path to the bundled Godot trainer binary */
  private _trainerPath(): string {
    const base = app.isPackaged
      ? path.join(process.resourcesPath, 'trainer')
      : path.join(app.getAppPath(), 'resources', 'trainer')

    if (process.platform === 'win32') return path.join(base, 'upforge-trainer.exe')
    if (process.platform === 'darwin') return path.join(base, 'UpForge Trainer.app', 'Contents', 'MacOS', 'UpForge Trainer')
    return path.join(base, 'upforge-trainer')
  }

  /**
   * Resolve the binary to spawn. On production the bundled binary is used.
   * In dev on Mac, falls back to running the Godot project via the editor CLI.
   * On Windows dev, the bundled .exe must exist — it's gitignored so devs need
   * to either export it from Godot or build the installer.
   */
  private _resolveSpawnArgs(): { cmd: string; args: string[] } {
    if (this._opts.resolveSpawnArgs) return this._opts.resolveSpawnArgs()
    const trainerPath = this._trainerPath()
    try {
      const spawnArgs = resolveTrainerSpawn({
        packaged: app.isPackaged,
        platform: process.platform,
        trainerPath,
        appPath: app.getAppPath(),
        exists: (p) => fs.existsSync(p),
      })
      if (spawnArgs.cmd === trainerPath) log.info('[TrainerBridge] Using bundled binary:', trainerPath)
      else log.warn('[TrainerBridge] No binary — running project via Godot editor (dev):', spawnArgs.args[1])
      return spawnArgs
    } catch (err) {
      log.error('[TrainerBridge] Trainer binary not found at:', trainerPath)
      throw err
    }
  }

  /**
   * Launch a drill: kills any previous trainer, spawns a fresh one on its own port and sends the config.
   * Resolves once the config is sent; rejects (after killing the process) when it cannot connect.
   * Every launch ends with exactly one `trainer:session-ended`.
   * The one exception to a fresh trainer: the next drill a trainer asked for from its end card (N) is sent to that
   * open window, on the same socket, as a new launch.
   */
  async launch(config: DrillConfig, spawnOpts: TrainerSpawnOptions = {}): Promise<void> {
    const open = this._launch
    if (open && config.keep_open === true && this._waitsForNextDrill(open)) {
      this._beginRun(open, config)
      log.info('[TrainerBridge] Sending the next drill to the open trainer:', config.scenario)
      this._sendConfig(open.socket!, config)
      return
    }
    // Otherwise always kill any lingering process before spawning a fresh one (a previous drill may be in its
    // post-completion quit delay, and a new config sent to a dying process would end mid-countdown).
    if (this._launch) {
      log.info('[TrainerBridge] Killing previous trainer before new drill')
      this.kill('user_exit')
    }

    const id = ++this._generation
    const info = launchInfo(id, config)
    const state: LaunchState = {
      id, config, info, port: 0, proc: null, socket: null, ended: false, connected: false, connectAbort: null, nextAskedAt: null,
    }
    this._launch = state
    this._lastLaunch = info
    this._buffer = ''

    try {
      const { cmd, args } = this._resolveSpawnArgs()
      state.port = await (this._opts.getPort ?? getFreePort)()
      if (this._launch !== state) throw supersededError()
      const fullArgs = [...args, '--', ...trainerUserArgs(state.port, spawnOpts)]
      log.info('[TrainerBridge] Spawning trainer:', cmd, fullArgs)
      const proc = (this._opts.spawn ?? nodeSpawn)(cmd, fullArgs, { detached: false })
      state.proc = proc

      proc.on('error', (err) => {
        log.error('[TrainerBridge] Trainer process error:', err.message)
        if (state.connectAbort) state.connectAbort(err)
        else this._end(state, { reason: 'launch_failed', message: err.message })
      })
      proc.on('exit', (code) => {
        log.info('[TrainerBridge] Trainer exited with code:', code)
        state.proc = null
        if (!state.connected && state.connectAbort) {
          state.connectAbort(new TrainerLaunchError('exited', exitCodeMessage(code)))
        } else {
          this._end(state, { reason: 'crashed', exitCode: code, message: exitCodeMessage(code) })
        }
        if (this._launch === state) {
          state.socket?.destroy()
          this._launch = null
        }
      })
      proc.stderr?.on('data', (d) => log.warn('[Godot]', d.toString()))

      await this._connect(state)
    } catch (err) {
      const message = (err as Error)?.message ?? 'Failed to launch trainer'
      this._end(state, { reason: 'launch_failed', message })
      this._teardown(state)
      throw err instanceof Error ? err : new Error(message)
    }
  }

  private _connect(state: LaunchState): Promise<void> {
    const timeoutMs = this._opts.connectTimeoutMs ?? CONNECT_TIMEOUT_MS
    const retryMs = this._opts.connectRetryMs ?? CONNECT_RETRY_MS
    const deadline = Date.now() + timeoutMs
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null
      let settled = false
      const fail = (err: Error) => {
        if (settled) return
        settled = true
        state.connectAbort = null
        if (timer) clearTimeout(timer)
        reject(err)
      }
      state.connectAbort = fail

      const tryConnect = () => {
        if (settled) return
        if (this._launch !== state || state.ended) {
          fail(supersededError())
          return
        }
        const socket = new net.Socket()
        const onConnectError = () => {
          socket.destroy()
          if (settled) return
          if (Date.now() >= deadline) {
            fail(new TrainerLaunchError('no_response', 'Could not connect to the aim trainer. It may be blocked by antivirus — try again.'))
          } else {
            timer = setTimeout(tryConnect, retryMs)
          }
        }
        socket.once('error', onConnectError)
        socket.connect(state.port, TRAINER_HOST, () => {
          socket.removeListener('error', onConnectError)
          if (settled || this._launch !== state || state.ended) {
            socket.destroy()
            fail(supersededError())
            return
          }
          settled = true
          state.connectAbort = null
          state.connected = true
          state.socket = socket
          log.info('[TrainerBridge] Connected to Godot IPC socket on port', state.port)

          socket.on('data', (data) => {
            if (this._launch === state) this._onData(state, data.toString())
          })
          socket.on('close', () => {
            log.info('[TrainerBridge] Godot socket closed')
            if (state.socket === socket) state.socket = null
          })
          socket.on('error', (err) => log.warn('[TrainerBridge] Socket error:', err.message))

          this._sendConfig(socket, state.config)
          resolve()
        })
      }
      tryConnect()
    })
  }

  private _sendConfig(socket: net.Socket, config: DrillConfig): void {
    if (socket.destroyed) return
    // Inject user context and error reporting key so Godot can report errors
    const user = this._authManager?.getUser() ?? null
    const enriched = {
      ...config,
      _upforge_meta: {
        user_id: user?.id ?? null,
        user_email: user?.email ?? null,
        user_name: user?.name ?? null,
        app_version: APP_VERSION,
        error_key: ERROR_REPORTING_KEY,
      },
    }
    socket.write(JSON.stringify(enriched) + '\n', 'utf8')
    log.info('[TrainerBridge] Sent drill config:', config.scenario)
  }

  private _onData(state: LaunchState, chunk: string): void {
    this._buffer += chunk
    const lines = this._buffer.split('\n')
    this._buffer = lines.pop() ?? ''
    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      const msg = parseTrainerLine(trimmed)
      if (!msg) {
        log.warn('[TrainerBridge] Bad JSON from Godot:', trimmed)
        continue
      }
      if (msg.kind === 'event') {
        log.info('[TrainerBridge] Trainer event:', msg.event, msg.reason)
        if (msg.event === 'aborted') {
          const reason = (ABORT_REASONS.has(msg.reason) ? msg.reason : 'error') as TrainerEndReason
          this._end(state, { reason, scenario: msg.scenario, message: msg.message })
        } else if (msg.event === 'run_started') {
          this._onRunStarted(state)
        } else if (msg.event === 'next_drill') {
          this._onNextDrillAsked(state, msg.scenario, msg.next ?? null)
        } else if (msg.event === 'back_to_app') {
          this._showMainWindow()
        } else if (msg.event === 'bot_tier_changed' && isBotTier(msg.bot_tier)) {
          // A run the trainer starts again (R) plays the new tier: keep the launch's config in step with it.
          state.config = { ...state.config, bot_tier: msg.bot_tier, bot_tier_source: 'player' }
          this._onBotTierChangedCallback?.(msg.bot_tier)
        }
        continue
      }
      if (state.ended) continue // never forward a result after the launch already ended
      const result = withLaunchGame(msg.result, state.config)
      log.info('[TrainerBridge] Received result, score:', result.score)
      this._mainWindow()?.webContents.send('trainer:session-result', result, state.info)
      this._onResultCallback?.(result, state.info)
      this._end(state, { reason: 'completed' })
    }
  }

  /**
   * The trainer started a run by itself (R). Mid-run it is the same launch, still waiting for its one result. After a
   * result it is a new launch of the same drill, so that run's result is sent and saved once, as its own run.
   */
  private _onRunStarted(state: LaunchState): void {
    if (!state.ended) return
    if (state.config.keep_open !== true) return // a trainer that closes after its result cannot start another run
    const repeatOf = state.id
    this._beginRun(state, state.config, repeatOf)
    log.info('[TrainerBridge] Trainer started the drill again:', state.config.scenario, 'launch', state.id)
    try { this._mainWindow()?.webContents.send('trainer:run-started', state.info) } catch { /* window gone */ }
    this._onRunStartedCallback?.(state.info)
  }

  /** N on the end card: the next launch goes to this window (see launch()). The app decides what the next drill is. */
  private _onNextDrillAsked(state: LaunchState, scenario: string | null, next: string | null): void {
    if (!state.ended || state.config.keep_open !== true) return
    state.nextAskedAt = this._now()
    const request: TrainerNextDrillRequest = { launchId: state.id, scenario, next }
    try { this._mainWindow()?.webContents.send('trainer:next-drill', request) } catch { /* window gone */ }
  }

  /** The trainer is open on its end card, connected, and asked for the next drill moments ago. */
  private _waitsForNextDrill(state: LaunchState): boolean {
    const reuseMs = this._opts.nextDrillReuseMs ?? NEXT_DRILL_REUSE_MS
    return state.ended && state.connected && !!state.proc && !!state.socket && !state.socket.destroyed
      && state.config.keep_open === true && state.nextAskedAt !== null && this._now() - state.nextAskedAt <= reuseMs
  }

  /** A new run in the trainer that is already open: a fresh launch id, its own config, one session-ended to come. */
  private _beginRun(state: LaunchState, config: DrillConfig, repeatOf?: number): void {
    state.id = ++this._generation
    state.config = config
    state.info = { ...launchInfo(state.id, config), ...(repeatOf !== undefined ? { repeat_of: repeatOf } : {}) }
    state.ended = false
    state.nextAskedAt = null
    this._lastLaunch = state.info
  }

  /** Esc on the trainer's end card: bring UpForge forward (the trainer closes itself). */
  private _showMainWindow(): void {
    const win = this._mainWindow()
    if (!win || win.isDestroyed?.()) return
    try {
      if (win.isMinimized?.()) win.restore()
      win.show?.()
      win.focus?.()
    } catch { /* window gone */ }
  }

  private _now(): number {
    return this._opts.now ? this._opts.now() : Date.now()
  }

  /** Emit `trainer:session-ended` once per launch. */
  private _end(state: LaunchState, ended: Omit<TrainerSessionEnded, 'launchId' | 'scenario'> & { scenario?: string | null }): void {
    if (state.ended) return
    state.ended = true
    const payload: TrainerSessionEnded = {
      launchId: state.id,
      reason: ended.reason,
      scenario: ended.scenario ?? state.config.scenario,
      ...(ended.message ? { message: ended.message } : {}),
      ...(ended.exitCode !== undefined ? { exitCode: ended.exitCode } : {}),
    }
    log.info('[TrainerBridge] Session ended:', payload.reason, payload.scenario)
    try { this._mainWindow()?.webContents.send('trainer:session-ended', payload) } catch { /* window gone */ }
    this._onEndedCallback?.(payload)
  }

  private _teardown(state: LaunchState): void {
    state.connectAbort?.(new TrainerLaunchError('stopped', 'The trainer was closed before the drill started.'))
    state.socket?.destroy()
    state.socket = null
    try { state.proc?.kill() } catch { /* already gone */ }
    if (this._launch === state) this._launch = null
  }

  /** Kill the trainer process. A launch that had not finished ends with `reason` (default user_exit). */
  kill(reason: TrainerEndReason = 'user_exit'): void {
    const state = this._launch
    if (!state) return
    this._end(state, { reason })
    this._teardown(state)
  }
}

/** What the renderer gets with each result of a launch (no mouse or crosshair settings). */
function launchInfo(id: number, config: DrillConfig): TrainerLaunchInfo {
  return {
    launchId: id,
    ...(config.mouse_settings?.game ? { game: config.mouse_settings.game } : {}),
    scenario: config.scenario,
    duration_seconds: config.duration_seconds,
    difficulty: config.difficulty,
    ...(config.distances_m ? { distances_m: [...config.distances_m] as [number, number] } : {}),
    ...(config.user_drill_id ? { user_drill_id: config.user_drill_id } : {}),
    ...(config.context ? { context: config.context } : {}),
    ...(config.keep_open === true ? { keep_open: true } : {}),
    ...(config.angle_pack ? { angle_pack: config.angle_pack } : {}),
  }
}

function supersededError(): TrainerLaunchError {
  return new TrainerLaunchError('superseded', 'A newer drill started instead.')
}

function exitCodeMessage(code: number | null): string {
  if (code === 2) return 'The aim trainer could not open its connection port. Try again.'
  if (code === 3) return 'The aim trainer closed because UpForge did not connect in time. Try again.'
  if (code === 0) return 'The aim trainer closed before the drill finished.'
  return 'The aim trainer closed unexpectedly.'
}
