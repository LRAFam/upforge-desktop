import { lockedPregamePlayers, type PregamePlayer } from './pregame-roster'
import https from 'https'
import tls from 'tls'
import fs from 'fs'
import path from 'path'
import {
  resolveAgentName,
  resolveWeaponName,
  resolveFinishingDamage,
  resolveMapName,
  resolveTierName,
  resolveEconomyWeapon,
  resolveEconomyArmor,
} from './riot-lookup-tables'
export {
  resolveAgentName,
  resolveWeaponName,
  resolveFinishingDamage,
  resolveMapName,
  resolveTierName,
  resolveEconomyWeapon,
  resolveEconomyArmor,
} from './riot-lookup-tables'
import { applySpatialEnrichment } from './spatial/enrich'
import { inferValorantModeFromLog, resolveValorantGameMode, valorantQueueIdWithFlow } from './riot-queue-id'
export { normalizeQueueId } from './riot-queue-id'
import { isCombatPlayerKill, matchesScoreboardDeaths } from './is-combat-kill'
import { parsePlayerAbilitiesFromRoundStats } from './player-abilities'
import { deriveMatchScore } from './match-score'
import { riotStatsToAcs } from './combat-score'
import { observedRoundStarts } from './riot-event-time'
import { resolvePlantLocationFromRound } from './plant-location'
import { logPlantCoordStats } from './match-plant-telemetry'
import { emptyMatchData, gameTimeToVideoOffsetMs, lolGameTimeToVideoOffsetMs } from './recording-sync'
import {
  recoveredMatchStartAligns,
  shouldApplyMatchDetails,
  shouldApplyRecoveredMatchDetails,
  shouldUseMatchHistoryFallback,
} from './match-details-validation'
import { timelineNeedsEnrichRefresh } from './match-data-quality'
export { timelineNeedsEnrichRefresh } from './match-data-quality'
import { stashMatchIdFields } from './riot-match-id-stash'
import { riotPdHostname } from './riot-pd-shard'
import {
  normalizeValorantRegion,
  resolveValorantGameRegion,
  type ValorantRegionSource,
} from './riot-region'
import { applyMenuWatchTick } from './menu-watch'
import { parseRiotMatchHistory, pickHistoryMatchIdForRecording, type RiotMatchHistoryEntry } from './riot-match-history'
import { downloadReplay, type ReplayDownloadResult } from './valorant-replay-download'
import type { RecentMatchFetchResult } from './recent-match-export'
import { createTtlSingleFlight } from './ttl-single-flight'
import { RIOT_WS_SUBSCRIBE_EVENTS, WsFrameReader, isRelevantRiotWsPayload } from './riot-ws-frames'
export type {
  GameEvent,
  KillEvent,
  SpikePlantedEvent,
  SpikeDefusedEvent,
  SpikeDetonatedEvent,
  FirstBloodEvent,
  AbilityState,
  PlayerAbilities,
  RoundPlayerStats,
  RoundSummary,
  TeamPlayerSnapshot,
  FinalPlayerStats,
  RoundScore,
  LockfileData,
  SessionState,
  MatchData,
  MatchTimeline,
} from './riot-types'

export type OrphanTimelineRecoveryResult =
  | { status: 'recovered'; matchId: string }
  | { status: 'missing'; reason: 'recording_timing_missing' | 'history_timing_missing' | 'no_aligned_match' }
  | { status: 'unavailable'; reason: 'riot_auth_missing' | 'match_details_unavailable' }
import type {
  GameEvent,
  KillEvent,
  SpikePlantedEvent,
  SpikeDefusedEvent,
  SpikeDetonatedEvent,
  LockfileData,
  SessionState,
  MatchData,
  RoundScore,
  FinalPlayerStats,
  TeamPlayerSnapshot,
  RoundSummary,
} from './riot-types'

export class RiotLocalApi {
  private tlsAgent = new https.Agent({ rejectUnauthorized: false })
  private lockfileData: LockfileData | null = null
  private ownPuuid: string | null = null
  private accessToken: string | null = null
  private entitlementsToken: string | null = null
  /** Outcome of the last token fetch — lets the app say why Riot data/replays are unavailable. */
  private lastAuthAttempt: { at: number; ok: boolean; error?: string } | null = null
  private region: string | null = null
  /** How `region` was chosen — surfaced in support bundles. */
  private regionSource: ValorantRegionSource | null = null
  /** UpForge linked account region (eu/na/…) — preferred over chat affinity. */
  private linkedAccountRegion: string | null = null
  private playerName: string | null = null
  private playerTag: string | null = null
  /** Current Riot client version — fetched from valorant-api.com at init, used in PVP API headers. */
  private clientVersion = 'release-09.08-shipping-15-2656652'
  private matchData: MatchData | null = null
  /** Lightweight INGAME→MENUS watcher when recording was skipped (no matchData / no start()). */
  private menuWatchInterval: ReturnType<typeof setInterval> | null = null
  private menuWatchGeneration = 0
  private wsGeneration = 0
  private wsSocket: tls.TLSSocket | null = null
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null
  private lastSessionLoopState: string = 'MENUS'
  private matchEnded = false
  /** True after at least one INGAME presence poll this match — avoids false end on startup flakes. */
  private _seenIngameSinceStart = false
  /** Consecutive MENUS polls while in-match — debounces transient presence glitches. */
  private _consecutiveMenusPolls = 0
  /** Consecutive polls with no core-game / pregame session while we were in-match. */
  private _externalEndPolls = 0
  /** Missing sessions only prove an end after core-game was observed for this match. */
  private _seenCoreGameSinceStart = false
  /** Highest round count seen this match (ally+enemy) — detects stale INGAME + 0-0 in lobby. */
  private _peakRoundCount = 0
  /** Shipping.exe was seen while tracking — used when process exits before presence updates. */
  private _shippingSeen = false
  private _shippingGoneStreak = 0
  /** Last time core-game / pregame end heuristics ran (avoid hammering every 1s overlay tick). */
  private _lastExternalEndCheckAt = 0
  private static readonly EXTERNAL_END_CHECK_MS = 3_000
  /** Last agent fetch attempt — agent REST is polled slowly, not every overlay tick. */
  private _lastAgentFetchAt = 0
  private static readonly AGENT_FETCH_INTERVAL_MS = 3_000
  /** Debounce transient MENUS presence during a live match (overlay polls every 1s). */
  private static readonly MENUS_END_POLLS = 8
  /** Shipping.exe must be gone for this many overlay polls before match-end. */
  private static readonly SHIPPING_EXIT_POLLS = 8
  /** Ignore presence/core-game end heuristics until the match has been tracked this long. */
  private static readonly MIN_PRESENCE_END_MS = 90_000
  /** Consecutive external-end polls required once rounds have been seen. */
  private static readonly EXTERNAL_END_POLLS = 5
  /** Longer streak while core-game is still warming up (404 during loading). */
  private static readonly EXTERNAL_END_POLLS_LOADING = 15
  private currentMatchId: string | null = null
  private lastGameMode: string | null = null
  /** Last MatchDetails HTTP outcome — surfaced in activity logs during enrich waits. */
  private _lastMatchDetailsFetch: {
    at: number
    statusCode?: number
    error?: string
  } | null = null
  /** Counts how many times core-game agent fetch has been attempted this match. */
  private agentFetchAttempts = 0
  /** Max retries for agent fetch — covers ~3 mins of polling (every 3 s) during loading + early game. */
  private readonly MAX_AGENT_FETCH_ATTEMPTS = 60
  /** Circuit breaker: consecutive getSessionState failures */
  private _sessionStateFailures = 0
  private readonly SESSION_STATE_CB_THRESHOLD = 10
  private _sessionStateCbOpen = false
  private _sessionStateCbResetAt = 0
  static readonly SHARED_SESSION_STATE_TTL_MS = 2_000
  /** Presence snapshot shared by the in-match session loop and background match probe. */
  private readonly _sharedSessionState = createTtlSingleFlight(
    () => this.getSessionState(),
    RiotLocalApi.SHARED_SESSION_STATE_TTL_MS,
  )

  /**
   * Fired when presence transitions INGAME -> MENUS (match ended).
   * Set this before calling start() to stop recording promptly.
   */
  public onMatchEnded: (() => void | Promise<void>) | null = null

  /**
   * Poll presence until the player returns to menus after a skipped match.
   * Unlike onMatchEnded, this works without start() / matchData (recording was skipped).
   */
  watchUntilMenus(
    onReturn: () => void | Promise<void>,
    isGameProcessRunning?: () => Promise<boolean>,
  ): void {
    this.cancelMenuWatch()
    const gen = ++this.menuWatchGeneration
    let watchState = { sawIngame: false, lastLoop: null as string | null }
    let missingPresencePolls = 0

    const tick = async () => {
      if (gen !== this.menuWatchGeneration) return
      try {
        const state = await this.getSharedSessionState()
        // Missing presence must not default to MENUS — that re-arms mid-match.
        if (!state?.sessionLoopState) {
          missingPresencePolls++
          if (missingPresencePolls % 5 === 0) await this.initAuth().catch(() => false)
          if (
            missingPresencePolls >= 3
            && isGameProcessRunning
            && !await isGameProcessRunning()
          ) {
            this.cancelMenuWatch()
            console.log('[RiotLocalApi] Menu watch ended — game process exited')
            await Promise.resolve(onReturn())
          }
          return
        }
        missingPresencePolls = 0
        const result = applyMenuWatchTick(watchState, state.sessionLoopState)
        watchState = result.state
        if (result.returnedToMenus) {
          this.cancelMenuWatch()
          console.log('[RiotLocalApi] Skipped match ended — player returned to menus')
          await Promise.resolve(onReturn())
        }
      } catch { /* Riot API flake — keep polling */ }
    }

    this.menuWatchInterval = setInterval(() => { void tick() }, 2000)
    void tick()
  }

  cancelMenuWatch(): void {
    this.menuWatchGeneration++
    if (this.menuWatchInterval) {
      clearInterval(this.menuWatchInterval)
      this.menuWatchInterval = null
    }
  }

  /** Live round end from the score (0-indexed round that just finished). */
  onRoundEnded: ((roundIndex: number) => void) | null = null

  /** Live map/agent/mode for clips and Rich Presence during an active match. */
  getLiveMatchContext(): {
    map: string | null
    agent: string | null
    gameMode: string | null
    matchId: string | null
  } {
    return {
      map: this.matchData?.map ?? null,
      agent: this.matchData?.agent ?? null,
      gameMode: this.matchData?.gameMode ?? null,
      matchId: this.currentMatchId ?? this.matchData?.matchId ?? null,
    }
  }

  /** 0-indexed round from live overlay scores (rounds completed = current round index). */
  getLiveRoundIndex(): number | null {
    const scores = this.matchData?.roundScores
    if (!scores?.length) return null
    const last = scores[scores.length - 1]!
    return last.allyScore + last.enemyScore
  }

  /** Evidence for confirming stale INGAME after a session or scored match ends. */
  hasMatchEndSessionEvidence(): boolean {
    return this.matchData !== null && (this._seenCoreGameSinceStart || this._peakRoundCount >= 2)
  }

  /** Map live-client EventTime (seconds) to absolute recording offset ms. */
  estimateLiveEventVideoOffsetMs(eventTimeSec: number): number | null {
    if (!this.matchData || !Number.isFinite(eventTimeSec)) return null
    return gameTimeToEventVideoOffsetMs(this.matchData, eventTimeSec * 1000)
  }

  /** Return a snapshot of internal state for the developer diagnostics panel. */
  getDiagnostics(): {
    lockfileFound: boolean
    ownPuuid: string | null
    region: string | null
    regionSource: ValorantRegionSource | null
    linkedAccountRegion: string | null
    playerName: string | null
    playerTag: string | null
    accessTokenPresent: boolean
    entitlementsTokenPresent: boolean
    lastAuthAttempt: { at: number; ok: boolean; error?: string } | null
    clientVersion: string
    matchDataActive: boolean
    currentMatchId: string | null
    circuitBreakerOpen: boolean
    sessionStateFailures: number
    lastSessionLoopState: string
    lastMatchDetailsFetch: { at: number; statusCode?: number; error?: string } | null
  } {
    return {
      lockfileFound: this.lockfileData !== null,
      ownPuuid: this.ownPuuid,
      region: this.region,
      regionSource: this.regionSource,
      linkedAccountRegion: this.linkedAccountRegion,
      playerName: this.playerName,
      playerTag: this.playerTag,
      accessTokenPresent: !!this.accessToken,
      entitlementsTokenPresent: !!this.entitlementsToken,
      lastAuthAttempt: this.lastAuthAttempt ? { ...this.lastAuthAttempt } : null,
      clientVersion: this.clientVersion,
      matchDataActive: this.matchData !== null,
      currentMatchId: this.currentMatchId ?? this.matchData?.matchId ?? null,
      circuitBreakerOpen: this._sessionStateCbOpen,
      sessionStateFailures: this._sessionStateFailures,
      lastSessionLoopState: this.lastSessionLoopState,
      lastMatchDetailsFetch: this._lastMatchDetailsFetch
        ? { ...this._lastMatchDetailsFetch }
        : null,
    }
  }

  /** UpForge profile riot_region — used when Riot chat affinity disagrees with the game account. */
  setLinkedAccountRegion(region: string | null | undefined): void {
    this.linkedAccountRegion = normalizeValorantRegion(region)
    if (!this.linkedAccountRegion) return
    // Upgrade chat/unknown region to the linked account; never override ares-deployment.
    if (this.regionSource === 'deployment') return
    if (!this.region || this.regionSource === 'chat' || this.regionSource == null) {
      this.region = this.linkedAccountRegion
      this.regionSource = 'account'
    }
  }

  getLastMatchDetailsFetch(): { at: number; statusCode?: number; error?: string } | null {
    return this._lastMatchDetailsFetch ? { ...this._lastMatchDetailsFetch } : null
  }



  readLockfile(): LockfileData | null {
    if (process.platform !== 'win32') return null
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) return null
    const lockfilePath = path.join(localAppData, 'Riot Games', 'Riot Client', 'Config', 'lockfile')
    try {
      const content = fs.readFileSync(lockfilePath, 'utf8').trim()
      const parts = content.split(':')
      if (parts.length < 5) return null
      const port = parseInt(parts[2], 10)
      if (isNaN(port)) return null
      this.lockfileData = { port, password: parts[3] }
      return this.lockfileData
    } catch (err) {
      // Riot Client closed (lockfile deleted): forget the old port so diagnostics don't report it as found.
      // Other read errors may be transient while the client is up, so keep the last good data then.
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') this.lockfileData = null
      return null
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // HTTP CLIENT (Riot Client Local API)
  // ──────────────────────────────────────────────────────────────────────

  private _fetchLocal<T>(apiPath: string): Promise<T> {
    const lf = this.lockfileData
    if (!lf) return Promise.reject(new Error('Lockfile not available'))
    const auth = Buffer.from(`riot:${lf.password}`).toString('base64')
    return new Promise((resolve, reject) => {
      const req = https.get(
        { hostname: '127.0.0.1', port: lf.port, path: apiPath,
          headers: { Authorization: `Basic ${auth}` }, agent: this.tlsAgent },
        (res) => {
          let body = ''
          res.on('data', (chunk) => (body += chunk))
          res.on('end', () => {
            if (res.statusCode !== 200) { reject(new Error(`HTTP ${res.statusCode} for ${apiPath}`)); return }
            try { resolve(JSON.parse(body) as T) } catch { reject(new Error('Invalid JSON')) }
          })
        }
      )
      req.on('error', reject)
      req.setTimeout(5000, () => { req.destroy(); reject(new Error('Timeout')) })
    })
  }

  // ──────────────────────────────────────────────────────────────────────
  // AUTHENTICATION & IDENTITY
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Read the lockfile and fetch auth tokens + player identity from the Riot Client.
   * Call once when the game process starts. Returns true if successful.
   */
  async initAuth(): Promise<boolean> {
    const lf = this.readLockfile()
    if (!lf) {
      console.log('[RiotLocalApi] Lockfile not found')
      this.lastAuthAttempt = { at: Date.now(), ok: false, error: 'riot_client_closed' }
      return false
    }
    try {
      const ent = await this._fetchLocal<{ subject: string; accessToken: string; token: string }>(
        '/entitlements/v1/token'
      )
      if (this.ownPuuid?.toLowerCase() !== ent.subject?.toLowerCase()) {
        this.playerName = null
        this.playerTag = null
        this.region = null
      }
      this.ownPuuid = ent.subject
      this.accessToken = ent.accessToken
      this.entitlementsToken = ent.token
      this.lastAuthAttempt = { at: Date.now(), ok: true }
    } catch (err) {
      console.log('[RiotLocalApi] Failed to fetch entitlements token:', err)
      this.lastAuthAttempt = { at: Date.now(), ok: false, error: describeLocalAuthError(err) }
      return false
    }

    // Player name from chat; game region prefers ares-deployment (Valorant affinity)
    // over chat session region (can be short codes like "la" or disagree with the account).
    let chatRegion: string | null = null
    try {
      const sess = await this._fetchLocal<{
        game_name: string; game_tag: string; region: string; puuid: string
      }>('/chat/v1/session')
      if (!sess.puuid || sess.puuid.toLowerCase() === this.ownPuuid?.toLowerCase()) {
        if (sess.game_name?.trim()) this.playerName = sess.game_name.trim()
        if (sess.game_tag?.trim()) this.playerTag = sess.game_tag.trim()
      }
      if (sess.region) chatRegion = sess.region
    } catch { /* name/region filled from deployment fallback below */ }

    let deploymentRegion: string | null = null
    try {
      const ext = await this._fetchLocal<
        Record<string, { launchConfiguration?: { arguments?: string[] } }>
      >('/product-session/v1/external-sessions')
      for (const v of Object.values(ext)) {
        for (const arg of v?.launchConfiguration?.arguments ?? []) {
          const m = arg.match(/^-ares-deployment=(.+)$/)
          if (m) {
            deploymentRegion = m[1]
            break
          }
        }
        if (deploymentRegion) break
      }
    } catch { /* ignore */ }

    const resolved = resolveValorantGameRegion({
      deploymentRegion,
      accountRegion: this.linkedAccountRegion,
      chatRegion,
    })
    if (resolved) {
      this.region = resolved.region
      this.regionSource = resolved.source
    }

    console.log(
      `[RiotLocalApi] Auth ready — puuid=${this.ownPuuid?.slice(0, 8)}... ` +
      `region=${this.region} source=${this.regionSource ?? 'none'} ` +
      `account=${this.linkedAccountRegion ?? 'null'} ` +
      `player=${this.playerName}#${this.playerTag}`
    )
    // Fetch current client version for Riot PVP API headers (non-blocking)
    this._fetchClientVersion().catch(() => {})
    return true
  }

  private async _refreshRegionFromClient(reason: string): Promise<void> {
    let chatRegion: string | null = null
    let deploymentRegion: string | null = null
    try {
      const sess = await this._fetchLocal<{ region: string }>('/chat/v1/session')
      if (sess.region) chatRegion = sess.region
    } catch { /* ignore */ }
    try {
      const ext = await this._fetchLocal<
        Record<string, { launchConfiguration?: { arguments?: string[] } }>
      >('/product-session/v1/external-sessions')
      for (const v of Object.values(ext)) {
        for (const arg of v?.launchConfiguration?.arguments ?? []) {
          const m = arg.match(/^-ares-deployment=(.+)$/)
          if (m) {
            deploymentRegion = m[1]
            break
          }
        }
        if (deploymentRegion) break
      }
    } catch { /* ignore */ }

    const resolved = resolveValorantGameRegion({
      deploymentRegion,
      accountRegion: this.linkedAccountRegion,
      chatRegion,
    })
    if (!resolved) return
    this.region = resolved.region
    this.regionSource = resolved.source
    console.log(
      `[RiotLocalApi] Region recovered (${reason}): ${this.region} source=${this.regionSource}`,
    )
  }

  private async _refreshTokens(): Promise<void> {
    if (!this.lockfileData) return
    const fetchTokens = async () => {
      const ent = await this._fetchLocal<{ subject: string; accessToken: string; token: string }>(
        '/entitlements/v1/token'
      )
      this.accessToken = ent.accessToken
      this.entitlementsToken = ent.token
    }
    try {
      await fetchTokens()
    } catch {
      // Riot Client restarted (new port/password in the lockfile) or closed. Without re-reading,
      // every later refresh used the old port and kept an expired token, so a match waiting
      // from before Valorant was closed never fetched again in this app session.
      const previous = this.lockfileData
      const reread = this.readLockfile()
      if (!reread || (previous && reread.port === previous.port && reread.password === previous.password)) return
      try { await fetchTokens() } catch { /* use cached tokens */ }
    }
  }

  /** Fetch the current Riot client version from valorant-api.com (non-blocking). */
  private async _fetchClientVersion(): Promise<void> {
    try {
      const res = await fetch('https://valorant-api.com/v1/version')
      const data = await res.json() as { data?: { riotClientVersion?: string } }
      if (data?.data?.riotClientVersion) {
        this.clientVersion = data.data.riotClientVersion
        console.log(`[RiotLocalApi] Client version: ${this.clientVersion}`)
      }
    } catch { /* keep fallback version */ }
  }

  // ──────────────────────────────────────────────────────────────────────
  // PRESENCE / SESSION STATE
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Poll /chat/v4/presences and return own Valorant session state.
   * The `private` field is base64-encoded JSON containing matchPresenceData.
   */
  async getSessionState(): Promise<SessionState | null> {
    if (!this.lockfileData || !this.ownPuuid) return null

    // Circuit breaker — stop hammering the local API after repeated failures
    if (this._sessionStateCbOpen) {
      if (Date.now() < this._sessionStateCbResetAt) return null
      this._sessionStateCbOpen = false
      this._sessionStateFailures = 0
    }

    try {
      const data = await this._fetchLocal<{
        presences: Array<{ puuid: string; product: string; private: string }>
      }>('/chat/v4/presences')
      if (!this._validateShape(data, ['presences'])) {
        this._sessionStateFailures++
        if (this._sessionStateFailures >= this.SESSION_STATE_CB_THRESHOLD) {
          this._sessionStateCbOpen = true
          this._sessionStateCbResetAt = Date.now() + 30_000
        }
        return null
      }
      const own = data.presences?.find((p) => p.puuid === this.ownPuuid && p.product === 'valorant')
      if (!own?.private) return null
      const decoded = JSON.parse(Buffer.from(own.private, 'base64').toString()) as Record<string, unknown>
      const mpd = (decoded.matchPresenceData ?? {}) as Record<string, unknown>
      const provisioningFlow = (decoded.provisioningFlow ?? mpd.provisioningFlow ?? '') as string
      const isReplay = provisioningFlow.toLowerCase() === 'replay'
      this._sessionStateFailures = 0
      const loopState = (mpd.sessionLoopState ?? decoded.sessionLoopState ?? 'MENUS') as string
      // Back in menus with nothing tracked → any stashed pregame id belongs to a dodged lobby.
      if (loopState === 'MENUS' && !this.matchData) this.currentMatchId = null
      return {
        sessionLoopState: loopState,
        queueId: valorantQueueIdWithFlow((mpd.queueId ?? decoded.queueId ?? null) as string | null, provisioningFlow),
        matchMap: (mpd.matchMap ?? decoded.matchMap ?? null) as string | null,
        allyScore: (decoded.partyOwnerMatchScoreAllyTeam ?? 0) as number,
        enemyScore: (decoded.partyOwnerMatchScoreEnemyTeam ?? 0) as number,
        isReplay,
      }
    } catch {
      this._sessionStateFailures++
      if (this._sessionStateFailures >= this.SESSION_STATE_CB_THRESHOLD) {
        this._sessionStateCbOpen = true
        this._sessionStateCbResetAt = Date.now() + 30_000
      }
      return null
    }
  }

  /**
   * Presence state shared between periodic loops: one /chat/v4/presences request per
   * ~2 s however many loops ask, and concurrent callers join the request in flight.
   * Confirmation checks that need a fresh read keep calling getSessionState().
   */
  getSharedSessionState(opts?: { fresh?: boolean }): Promise<SessionState | null> {
    if (opts?.fresh) this._sharedSessionState.invalidate()
    return this._sharedSessionState.get()
  }

  private _validateShape(obj: unknown, keys: string[]): obj is Record<string, unknown> {
    if (typeof obj !== 'object' || obj === null) return false
    return keys.every(k => k in (obj as Record<string, unknown>))
  }

  // ──────────────────────────────────────────────────────────────────────
  // WEBSOCKET (match-end signal + matchId detection)
  // ──────────────────────────────────────────────────────────────────────

  /** Frames JSON-parsed since construction (tests / diagnostics). */
  private _wsParsedFrames = 0

  private _disconnectWebSocket(): void {
    this.wsGeneration++
    if (this.wsReconnectTimer) clearTimeout(this.wsReconnectTimer)
    this.wsReconnectTimer = null
    const socket = this.wsSocket
    this.wsSocket = null
    socket?.destroy()
  }

  private _connectWebSocket(): void {
    if (!this.lockfileData || this.wsSocket) return
    const generation = this.wsGeneration
    const { port, password } = this.lockfileData
    const authHeader = `Basic ${Buffer.from(`riot:${password}`).toString('base64')}`
    const wsKey = Buffer.from(Math.random().toString(36)).toString('base64')

    const socket = tls.connect(
      { host: '127.0.0.1', port, rejectUnauthorized: false },
      () => {
        if (generation !== this.wsGeneration || socket !== this.wsSocket) { socket.destroy(); return }
        socket.write(
          [`GET / HTTP/1.1`, `Host: 127.0.0.1:${port}`, `Upgrade: websocket`,
           `Connection: Upgrade`, `Sec-WebSocket-Key: ${wsKey}`, `Sec-WebSocket-Version: 13`,
           `Authorization: ${authHeader}`, ``, ``].join('\r\n')
        )
      }
    )

    this.wsSocket = socket
    const reader = new WsFrameReader()
    let handshakeDone = false

    socket.on('data', (chunk: Buffer) => {
      if (generation !== this.wsGeneration || socket !== this.wsSocket) return
      reader.push(chunk)
      if (!handshakeDone) {
        if (!reader.takeHandshake()) return
        handshakeDone = true
        // Only the Riot Messaging Service events _handleWsEvent uses — not every client event.
        for (const event of RIOT_WS_SUBSCRIBE_EVENTS) this._wsSend(socket, JSON.stringify([5, event]))
      }
      // Parse RFC 6455 frames (server->client, no masking)
      for (let frame = reader.next(); frame; frame = reader.next()) {
        if (frame.opcode === 8) break // close
        if (!frame.payload.length || !isRelevantRiotWsPayload(frame.payload)) continue
        this._wsParsedFrames++
        try {
          const msg = JSON.parse(frame.payload.toString('utf8')) as unknown[]
          if (Array.isArray(msg) && msg[0] === 8) this._handleWsEvent(msg[2] as Record<string, unknown>)
        } catch { /* ignore malformed frames */ }
      }
    })

    socket.on('error', (err: Error) => console.log('[RiotLocalApi] WS error:', err.message))
    socket.on('close', () => {
      if (generation !== this.wsGeneration || socket !== this.wsSocket) return
      this.wsSocket = null
      console.log('[RiotLocalApi] WS closed')
      if (this.matchData && !this.matchEnded) {
        this.wsReconnectTimer = setTimeout(() => {
          this.wsReconnectTimer = null
          if (generation === this.wsGeneration && this.matchData && !this.matchEnded) this._connectWebSocket()
        }, 5000)
      }
    })
  }

  /** Send masked WebSocket frame (RFC 6455 — client->server frames must be masked) */
  private _wsSend(socket: tls.TLSSocket, payload: string): void {
    const data = Buffer.from(payload, 'utf8')
    const mask = Buffer.from([
      Math.floor(Math.random() * 256), Math.floor(Math.random() * 256),
      Math.floor(Math.random() * 256), Math.floor(Math.random() * 256),
    ])
    const masked = Buffer.alloc(data.length)
    for (let i = 0; i < data.length; i++) masked[i] = data[i] ^ mask[i % 4]
    let header: Buffer
    if (data.length < 126) {
      header = Buffer.from([0x81, 0x80 | data.length, ...mask])
    } else if (data.length < 65536) {
      header = Buffer.from([0x81, 0x80 | 126, data.length >> 8, data.length & 0xff, ...mask])
    } else { return }
    socket.write(Buffer.concat([header, masked]))
  }

  /** Called when Riot pushes an MMR change for this player (match end). */
  private _mmrListener: (() => void) | null = null
  setMmrChangedListener(fn: (() => void) | null): void { this._mmrListener = fn }

  private _handleWsEvent(event: Record<string, unknown>): void {
    if (!event) return
    const uri = (event.uri as string) ?? ''
    const data = (event.data as Record<string, unknown>) ?? {}
    // Rank changed: Riot pushes `ares-mmr/mmr/v1/players/{puuid}` (empty payload) at match end.
    if (uri.includes('ares-mmr/mmr/v1/players') && this._mmrListener) {
      const own = this.ownPuuid?.toLowerCase()
      if (!own || uri.toLowerCase().includes(own)) {
        try { this._mmrListener() } catch { /* listener errors never break the socket */ }
      }
    }
    // Match end: ares-match-details event fires with matchId as payload
    if (uri.includes('ares-match-details/match-details/v1/matches')) {
      const matchId = data.payload as string
      if (matchId && matchId.length > 10) {
        console.log(`[RiotLocalApi] Match ID from WS: ${matchId}`)
        this.currentMatchId = matchId
        if (this.matchData) this.matchData.matchId = matchId
      }
    }
    // Extract matchId from core-game URI during match (backup)
    if (uri.includes('/core-game/v1/matches/')) {
      if (!this.currentMatchId) {
        const m = uri.match(/core-game\/v1\/matches\/([0-9a-f-]{36})/i)
        if (m) {
          this.currentMatchId = m[1]
          if (this.matchData) this.matchData.matchId = m[1]
          console.log(`[RiotLocalApi] Match ID from WS URI: ${m[1]}`)
        }
      }
      // Extract agent from the WS payload if not yet captured
      if (this.matchData && !this.matchData.agent) {
        const players = data.Players as Array<{ Subject?: string; CharacterID?: string }> | undefined
        const own = players?.find(p => p.Subject?.toLowerCase() === this.ownPuuid?.toLowerCase())
        if (own?.CharacterID) {
          const agentName = resolveAgentName(own.CharacterID)
          if (agentName) {
            this.matchData.agent = agentName
            console.log(`[RiotLocalApi] Agent from WS core-game event: ${agentName}`)
          }
        }
      }
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // ACTIVE MATCH POLLING (presence, scores, match-end signals)
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Poll session state while a match is tracked. Called from the 1s overlay loop
   * (with optional Shipping.exe status). All Valorant match-end signals live here.
   */
  async pollActiveMatch(opts?: {
    shippingProcessRunning?: boolean
    /** Reuse a session snapshot when the caller already fetched it (overlay loop). */
    state?: SessionState | null
  }): Promise<void> {
    if (opts?.shippingProcessRunning != null) {
      this._noteShippingProcess(opts.shippingProcessRunning)
    }
    if (!this.matchData || this.matchEnded) return
    const state = opts?.state !== undefined ? opts.state : await this.getSessionState()
    if (!state) return
    await this._processActiveMatchState(state)
  }

  private _noteShippingProcess(running: boolean): void {
    if (!this._seenIngameSinceStart || this.matchEnded) return
    if (running) {
      this._shippingSeen = true
      this._shippingGoneStreak = 0
      return
    }
    if (!this._shippingSeen) return
    this._shippingGoneStreak++
    if (this._shippingGoneStreak >= RiotLocalApi.SHIPPING_EXIT_POLLS) {
      void this._fireMatchEnded('VALORANT-Win64-Shipping.exe exited')
    }
  }

  private _matchTrackingElapsedMs(): number {
    if (!this.matchData) return 0
    const base = this.matchData.recordingStartTime ?? this.matchData.startTime
    return Date.now() - base
  }

  /** Presence/API heuristics can flake early — require a minimum tracked duration. */
  private _canAcceptPresenceEnd(reason: string): boolean {
    if (this._peakRoundCount >= 3) return true
    const elapsed = this._matchTrackingElapsedMs()
    if (elapsed >= RiotLocalApi.MIN_PRESENCE_END_MS) return true
    console.log(
      `[RiotLocalApi] Match-end debounced (${reason}) — ${Math.round(elapsed / 1000)}s tracked ` +
      `(min ${RiotLocalApi.MIN_PRESENCE_END_MS / 1000}s, rounds=${this._peakRoundCount})`,
    )
    return false
  }

  /** Last-chance guard — presence/core-game can disagree with process heuristics mid-match. */
  private async _confirmMatchEnded(reason: string): Promise<boolean> {
    const state = await this.getSessionState().catch(() => null)
    if (state?.sessionLoopState === 'INGAME') {
      const coreActive = await this.isCoreGameSessionActive()
      if (coreActive === true) {
        console.log(`[RiotLocalApi] Match-end suppressed (${reason}) — still INGAME with core-game`)
        return false
      }
    }
    return true
  }

  private _backoffEndHeuristic(reason: string): void {
    if (reason.includes('Shipping.exe')) {
      this._shippingGoneStreak = Math.floor(RiotLocalApi.SHIPPING_EXIT_POLLS / 2)
    } else if (reason.includes('MENUS')) {
      this._consecutiveMenusPolls = Math.floor(RiotLocalApi.MENUS_END_POLLS / 2)
    } else {
      this._externalEndPolls = Math.max(0, Math.floor(RiotLocalApi.EXTERNAL_END_POLLS / 2))
    }
  }

  private async _processActiveMatchState(state: SessionState): Promise<void> {
    if (!this.matchData || this.matchEnded) return
    const { sessionLoopState, queueId, matchMap, allyScore, enemyScore } = state

    if (!this.matchData.map && matchMap && matchMap.length > 1) {
      this.matchData.map = resolveMapName(matchMap)
      console.log(`[RiotLocalApi] Map: ${this.matchData.map}`)
    }
    if (!this.matchData.queueId && queueId) {
      this.matchData.queueId = queueId
    }
    // Re-evaluate when the map arrives after the queue; Range can retain a stale queue id.
    const normalized = resolveValorantGameMode(this.matchData.queueId, this.matchData.map)
    if (normalized && normalized !== this.matchData.gameMode) {
      this.matchData.gameMode = normalized
      this.lastGameMode = normalized
      console.log(`[RiotLocalApi] Queue: ${this.matchData.queueId ?? 'unknown'} -> ${normalized}`)
    }

    // If agent still unknown, try core-game REST API — throttled during overlay poll.
    if (
      !this.matchData.agent
      && this.agentFetchAttempts < this.MAX_AGENT_FETCH_ATTEMPTS
      && this.ownPuuid
      && Date.now() - this._lastAgentFetchAt >= RiotLocalApi.AGENT_FETCH_INTERVAL_MS
    ) {
      this._lastAgentFetchAt = Date.now()
      this.agentFetchAttempts++
      this._fetchAgentFromCoreGame().catch(() => { /* swallow — not fatal */ })
    }

    const last = this.matchData.roundScores[this.matchData.roundScores.length - 1]
    if (!last || last.allyScore !== allyScore || last.enemyScore !== enemyScore) {
      this.matchData.roundScores.push({ allyScore, enemyScore, detectedAt: Date.now() })
      // A score that went up by one round is a live round end (not a reset to 0-0 or a jump on rejoin).
      const prevRounds = last ? last.allyScore + last.enemyScore : 0
      if (sessionLoopState === 'INGAME' && last && allyScore + enemyScore === prevRounds + 1) {
        try { this.onRoundEnded?.(prevRounds) } catch { /* listeners never break match polling */ }
      }
      if (sessionLoopState === 'INGAME' && (allyScore > 0 || enemyScore > 0))
        console.log(`[RiotLocalApi] Score: ${allyScore}-${enemyScore}`)
    }
    const roundCount = allyScore + enemyScore
    if (roundCount > this._peakRoundCount) this._peakRoundCount = roundCount

    if (sessionLoopState === 'INGAME') {
      this._seenIngameSinceStart = true
      this._consecutiveMenusPolls = 0
    } else if (sessionLoopState === 'MENUS' && this._seenIngameSinceStart) {
      this._consecutiveMenusPolls++
      if (this._consecutiveMenusPolls >= RiotLocalApi.MENUS_END_POLLS) {
        const confirm = await this.getSessionState()
        if (confirm?.sessionLoopState === 'INGAME') {
          console.log('[RiotLocalApi] MENUS end debounced — presence back to INGAME')
          this._consecutiveMenusPolls = 0
          this.lastSessionLoopState = 'INGAME'
          return
        }
        void this._fireMatchEnded(`presence returned to MENUS (${this._consecutiveMenusPolls} polls)`)
        return
      }
    } else if (sessionLoopState !== 'MENUS') {
      this._consecutiveMenusPolls = 0
    }

    // Presence often stays INGAME in lobby — fall back to core-game / score signals.
    if (this._seenIngameSinceStart && !this.matchEnded) {
      const externalEnd = await this._checkExternalMatchEndSignals(
        sessionLoopState,
        allyScore,
        enemyScore,
      )
      if (externalEnd) {
        void this._fireMatchEnded(externalEnd)
        return
      }
    }

    this.lastSessionLoopState = sessionLoopState
  }

  /**
   * True when the player is in an active core-game or pregame match.
   * Returns null when the local API cannot be queried.
   */
  async isCoreGameSessionActive(): Promise<boolean | null> {
    return this._isPlayerSessionActive(`/core-game/v1/players/${this.ownPuuid}`)
  }

  /** True when the player is in agent select / pregame (not post-match lobby). */
  async isPregameSessionActive(): Promise<boolean | null> {
    return this._isPlayerSessionActive(`/pregame/v1/players/${this.ownPuuid}`)
  }

  private async _isPlayerSessionActive(apiPath: string): Promise<boolean | null> {
    if (!this.lockfileData || !this.ownPuuid) return null
    try {
      const player = await this._fetchLocal<{ MatchID?: string }>(apiPath)
      return !!(player?.MatchID)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/HTTP 404/.test(msg)) return false
      return null
    }
  }

  private async _checkExternalMatchEndSignals(
    sessionLoopState: string,
    allyScore: number,
    enemyScore: number,
  ): Promise<string | null> {
    const now = Date.now()
    if (now - this._lastExternalEndCheckAt < RiotLocalApi.EXTERNAL_END_CHECK_MS) {
      return null
    }
    this._lastExternalEndCheckAt = now

    // Stale INGAME with 0-0 after real rounds — common post-match lobby quirk.
    if (
      sessionLoopState === 'INGAME'
      && this._peakRoundCount >= 2
      && allyScore === 0
      && enemyScore === 0
    ) {
      this._externalEndPolls++
      if (this._externalEndPolls >= RiotLocalApi.EXTERNAL_END_POLLS) {
        return `scores reset to 0-0 after ${this._peakRoundCount} rounds (stale INGAME presence)`
      }
    } else {
      const coreActive = await this.isCoreGameSessionActive()
      const pregameActive = coreActive === false
        ? await this.isPregameSessionActive()
        : null

      if (coreActive === true || pregameActive === true) {
        if (coreActive === true) this._seenCoreGameSinceStart = true
        this._externalEndPolls = 0
      } else if (coreActive === false && pregameActive === false && this._seenCoreGameSinceStart) {
        // Range and unsupported routes may return 404 for the entire session.
        // Absence without a previously observed live core-game is not an end.
        this._externalEndPolls++
        const required = this._peakRoundCount >= 1
          ? RiotLocalApi.EXTERNAL_END_POLLS
          : RiotLocalApi.EXTERNAL_END_POLLS_LOADING
        if (this._externalEndPolls >= required) {
          return 'core-game and pregame sessions ended (presence may still show INGAME)'
        }
      } else {
        // An unavailable probe breaks the consecutive confirmed-absence streak.
        this._externalEndPolls = 0
      }
    }
    return null
  }

  private async _fireMatchEnded(reason: string): Promise<void> {
    if (this.matchEnded) return
    if (!this._canAcceptPresenceEnd(reason)) return
    if (!(await this._confirmMatchEnded(reason))) {
      this._backoffEndHeuristic(reason)
      return
    }
    console.log(`[RiotLocalApi] Match ended — ${reason}`)
    this.matchEnded = true
    const endedCb = this.onMatchEnded
    this.onMatchEnded = null
    if (endedCb) {
      Promise.resolve(endedCb()).catch((err) => {
        console.error('[RiotLocalApi] onMatchEnded handler error:', err)
      })
    }
  }

  /** Undo a false match-end so overlay polling and onMatchEnded can resume. */
  clearSuppressedMatchEnd(): void {
    if (!this.matchEnded) return
    this.matchEnded = false
    console.log('[RiotLocalApi] Match-end reversed — resuming active match tracking')
  }

  // ──────────────────────────────────────────────────────────────────────
  // MATCH LIFECYCLE
  // ──────────────────────────────────────────────────────────────────────

  /** Fetch agent from the local core-game (or pre-game) API during a live/loading match. */
  private async _fetchAgentFromCoreGame(): Promise<void> {
    if (!this.matchData || !this.ownPuuid) return
    try {
      // Core-game endpoint is available once the game has fully loaded into the match
      const player = await this._fetchLocal<{ Subject: string; MatchID: string }>(
        `/core-game/v1/players/${this.ownPuuid}`
      )
      if (!player?.MatchID) {
        // Fall back to pre-game endpoint (agent select / loading screen phase)
        await this._fetchAgentFromPreGame()
        return
      }
      this._stashMatchId(player.MatchID, 'core-game REST')
      const match = await this._fetchLocal<{
        Players?: Array<{ Subject?: string; CharacterID?: string }>
      }>(`/core-game/v1/matches/${player.MatchID}`)
      const own = match?.Players?.find(
        (p) => p.Subject?.toLowerCase() === this.ownPuuid?.toLowerCase()
      )
      if (own?.CharacterID && this.matchData) {
        const agentName = resolveAgentName(own.CharacterID)
        if (agentName) {
          this.matchData.agent = agentName
          console.log(`[RiotLocalApi] Agent from core-game REST: ${agentName}`)
        }
      }
    } catch (err) {
      // Core-game not yet available — try pre-game instead
      console.log(
        `[RiotLocalApi] Core-game attempt ${this.agentFetchAttempts} failed: ` +
        `${err instanceof Error ? err.message : String(err)}`
      )
      try { await this._fetchAgentFromPreGame() } catch { /* ignore */ }
    }
  }

  private _stashMatchId(matchId: string | null | undefined, source: string): void {
    const stashed = stashMatchIdFields(matchId, {
      timelineMatchId: this.matchData?.matchId ?? null,
      currentMatchId: this.currentMatchId,
      trackingMatch: this.matchData != null,
    })
    this.currentMatchId = stashed.currentMatchId
    if (this.matchData && stashed.timelineMatchId) {
      this.matchData.matchId = stashed.timelineMatchId
    }
    if (stashed.changed) {
      console.log(`[RiotLocalApi] Match ID from ${source}: ${stashed.currentMatchId}`)
    }
  }

  /** Try pre-game API for agent during agent select / loading screen. */
  private async _fetchAgentFromPreGame(): Promise<void> {
    if (!this.matchData || !this.ownPuuid) return
    try {
      const player = await this._fetchLocal<{ Subject: string; MatchID: string }>(
        `/pregame/v1/players/${this.ownPuuid}`
      )
      if (!player?.MatchID) return
      this._stashMatchId(player.MatchID, 'pre-game REST')
      const match = await this._fetchLocal<{
        AllyTeam?: { Players?: Array<{ Subject?: string; CharacterID?: string }> }
      }>(`/pregame/v1/matches/${player.MatchID}`)
      const own = match?.AllyTeam?.Players?.find(
        (p) => p.Subject?.toLowerCase() === this.ownPuuid?.toLowerCase()
      )
      if (own?.CharacterID && this.matchData) {
        const agentName = resolveAgentName(own.CharacterID)
        if (agentName) {
          this.matchData.agent = agentName
          console.log(`[RiotLocalApi] Agent from pre-game REST: ${agentName}`)
        }
      }
    } catch { /* pre-game not available */ }
  }

  /** Clear pre-match id captured during agent select before a new Valorant session starts. */
  clearPendingMatchId(): void {
    if (!this.matchData) this.currentMatchId = null
  }

  /**
   * Start tracking a match.
   * @param game           'valorant' or 'cs2'
   * @param matchStartTime  Epoch ms when presence transitioned to INGAME
   */
  start(game: string, matchStartTime?: number): void {
    if (this.matchData && !this.matchEnded) {
      console.warn('[RiotLocalApi] start() called while match already active — ignoring duplicate start')
      return
    }
    this._disconnectWebSocket()
    this.matchEnded = false
    const earlyMatchId = this.currentMatchId
    this.agentFetchAttempts = 0
    this._seenIngameSinceStart = false
    this._consecutiveMenusPolls = 0
    this._externalEndPolls = 0
    this._seenCoreGameSinceStart = false
    this._peakRoundCount = 0
    this._shippingSeen = false
    this._shippingGoneStreak = 0
    this._lastExternalEndCheckAt = 0
    this._lastAgentFetchAt = 0
    this.lastSessionLoopState = 'MENUS'
    this.matchData = {
      game,
      matchId: earlyMatchId,
      puuid: this.ownPuuid,
      region: this.region,
      queueId: null,
      map: null,
      agent: null,
      gameMode: null,
      playerName: this.playerName,
      playerTag: this.playerTag,
      matchStartTime: matchStartTime ?? null,
      gameplayStartTime: null,
      recordingStartTime: Date.now(),
      roundScores: [],
      events: [],
      killEvents: [],
      playerKills: [],
      playerDeaths: [],
      spikePlants: [],
      spikeDefuses: [],
      spikeDetonations: [],
      firstBloods: [],
      roundSummaries: [],
      finalStats: null,
      teamSnapshot: [],
      matchDetails: null,
      startTime: Date.now(),
      endTime: null,
      videoSyncOffsetMs: DEFAULT_VIDEO_SYNC_OFFSET_MS,
    }
    this._connectWebSocket()
    void this.pollActiveMatch()
    // Attempt agent fetch immediately (game is already INGAME by the time start() is called)
    setTimeout(() => this._fetchAgentFromCoreGame().catch(() => {}), 500)
    console.log(`[RiotLocalApi] Match tracking started (game=${game} matchStartTime=${matchStartTime})`)
  }

  /** Update the recording start time once the recorder has actually begun capturing. */
  setRecordingStartTime(ts: number): void {
    if (this.matchData) this.matchData.recordingStartTime = ts
  }

  /**
   * Mark the moment actual gameplay began (buy phase of round 1).
   * Called by the overlay poll the first time it sees INGAME state after recording starts.
   * This corrects for the loading screen gap between INGAME presence and real game start.
   */
  setGameplayStartTime(ts: number): void {
    if (this.matchData && this.matchData.gameplayStartTime == null) {
      this.matchData.gameplayStartTime = ts
      console.log(`[RiotLocalApi] Gameplay start time captured: offset from recording = ${ts - this.matchData.recordingStartTime}ms`)
    }
  }

  /**
   * Stop tracking and return enriched MatchData.
   * Fetches Riot MatchDetails API post-match if matchId + region are available.
   */
  async stop(): Promise<MatchData | null> {
    this._disconnectWebSocket()
    if (!this.matchData) return null
    this.matchData.endTime = Date.now()
    if (!this.matchData.matchId && this.currentMatchId) this.matchData.matchId = this.currentMatchId

    console.log(
      `[RiotLocalApi] Stop — matchId=${this.matchData.matchId} region=${this.region} ` +
      `agent=${this.matchData.agent} agentAttempts=${this.agentFetchAttempts}`
    )

    await this._refreshTokens()

    // If auth was never initialized (lockfile missing at game-start), try once more now —
    // the Riot Client is still running in post-game lobby.
    if (!this.accessToken || !this.entitlementsToken) {
      console.log('[RiotLocalApi] stop() — no tokens, attempting late initAuth')
      await this.initAuth()
    }

    // If region is still unknown, re-resolve from deployment / account / chat.
    if (!this.region && this.lockfileData) {
      await this._refreshRegionFromClient('match-end')
    }

    // If we still don't have a matchId, look it up via match history (not for custom/practice).
    if (
      !this.matchData.matchId
      && this.region
      && this.ownPuuid
      && shouldUseMatchHistoryFallback(this.matchData)
    ) {
      console.log('[RiotLocalApi] No matchId captured — trying match history fallback')
      const latestId = await this._fetchLatestMatchId(this.matchData.recordingStartTime)
      if (latestId) {
        this.matchData.matchId = latestId
        console.log(`[RiotLocalApi] matchId from history: ${latestId}`)
      }
    } else if (!this.matchData.matchId) {
      console.log(
        `[RiotLocalApi] Skipping match history fallback (mode=${this.matchData.gameMode} map=${this.matchData.map})`
      )
    }

    if (this.matchData.matchId && this.region) {
      const applied = await this._fetchMatchDetailsWithRetries(this.matchData, [0, 10_000, 20_000])
      if (!applied) {
        console.log('[RiotLocalApi] MatchDetails not ready at match end — will retry before upload')
      }
    } else {
      console.log(
        `[RiotLocalApi] Skipping MatchDetails — matchId=${this.matchData.matchId} region=${this.region} ` +
        `accessToken=${!!this.accessToken} entitlementsToken=${!!this.entitlementsToken} — clips will NOT be extracted`
      )
    }

    const result = this.matchData
    this.matchData = null
    this.currentMatchId = null
    console.log(
      `[RiotLocalApi] Stop complete — kills=${result.killEvents.length} ` +
      `rounds=${result.roundSummaries.length} matchId=${result.matchId} agent=${result.agent}`
    )
    return result
  }

  // ──────────────────────────────────────────────────────────────────────
  // POST-MATCH: RIOT MATCH DETAILS API
  // ──────────────────────────────────────────────────────────────────────

  private async _fetchMatchDetails(matchId: string): Promise<Record<string, unknown> | null> {
    this._lastMatchDetailsFetch = { at: Date.now() }
    if (!this.region || !this.accessToken || !this.entitlementsToken) {
      this._lastMatchDetailsFetch = {
        at: Date.now(),
        error: !this.region ? 'missing_region' : 'missing_auth',
      }
      return null
    }
    const pdHost = riotPdHostname(this.region)
    if (!pdHost) {
      this._lastMatchDetailsFetch = { at: Date.now(), error: 'missing_region' }
      return Promise.resolve(null)
    }
    return new Promise((resolve) => {
      const req = https.get(
        {
          hostname: pdHost,
          port: 443,
          family: 4,
          path: `/match-details/v1/matches/${matchId}`,
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'X-Riot-Entitlements-JWT': this.entitlementsToken!,
            // Standard Valorant client platform header (required by Riot PvP API)
            'X-Riot-ClientPlatform':
              'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9',
            'X-Riot-ClientVersion': this.clientVersion,
          },
        },
        (res) => {
          let body = ''
          res.on('data', (chunk) => (body += chunk))
          res.on('end', () => {
            if (res.statusCode !== 200) {
              this._lastMatchDetailsFetch = { at: Date.now(), statusCode: res.statusCode ?? undefined }
              console.log(`[RiotLocalApi] MatchDetails HTTP ${res.statusCode}`)
              resolve(null); return
            }
            try {
              this._lastMatchDetailsFetch = { at: Date.now(), statusCode: 200 }
              resolve(JSON.parse(body) as Record<string, unknown>)
            } catch {
              this._lastMatchDetailsFetch = { at: Date.now(), error: 'invalid_json' }
              resolve(null)
            }
          })
        }
      )
      req.on('error', (err: Error) => {
        this._lastMatchDetailsFetch = { at: Date.now(), error: err.message }
        console.log(`[RiotLocalApi] MatchDetails error: ${err.message}`)
        resolve(null)
      })
      req.setTimeout(15000, () => {
        this._lastMatchDetailsFetch = { at: Date.now(), error: 'timeout' }
        req.destroy()
        resolve(null)
      })
    })
  }

  /**
   * The signed-in player's MMR body from Riot (`pd/mmr/v1/players/{puuid}`), the same call the game
   * makes after each match. Read-only; returns null when the Riot client isn't available.
   */
  /** Own competitive-update history (last 20 competitive games), used to work out rank shields. */
  async fetchOwnCompetitiveUpdates(): Promise<unknown | null> {
    const res = await this.fetchOwnPd('/competitiveupdates?startIndex=0&endIndex=20&queue=competitive', 'Competitive updates')
    return res?.raw ?? null
  }

  async fetchOwnMmr(): Promise<{ puuid: string; raw: unknown } | null> {
    return this.fetchOwnPd('', 'MMR')
  }

  /** GET `pd/mmr/v1/players/{own puuid}{suffix}` with the client's auth headers. */
  private async fetchOwnPd(suffix: string, label: string): Promise<{ puuid: string; raw: unknown } | null> {
    if (!this.accessToken || !this.entitlementsToken || !this.ownPuuid) {
      await this.initAuth().catch(() => false)
    } else {
      try { await this._refreshTokens() } catch { /* best-effort */ }
    }
    if (!this.region && this.lockfileData) await this._refreshRegionFromClient('mmr')
    const puuid = this.ownPuuid
    if (!this.region || !puuid || !this.accessToken || !this.entitlementsToken) return null
    const pdHost = riotPdHostname(this.region)
    if (!pdHost) return null
    return new Promise((resolve) => {
      const req = https.get(
        {
          hostname: pdHost,
          port: 443,
          family: 4,
          path: `/mmr/v1/players/${encodeURIComponent(puuid)}${suffix}`,
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'X-Riot-Entitlements-JWT': this.entitlementsToken!,
            'X-Riot-ClientPlatform':
              'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9',
            'X-Riot-ClientVersion': this.clientVersion,
          },
        },
        (res) => {
          let body = ''
          res.on('data', (chunk: Buffer) => (body += chunk))
          res.on('end', () => {
            if (res.statusCode !== 200) {
              console.log(`[RiotLocalApi] ${label} HTTP ${res.statusCode}`)
              resolve(null); return
            }
            try { resolve({ puuid, raw: JSON.parse(body) as unknown }) } catch { resolve(null) }
          })
        },
      )
      req.on('error', (err: Error) => { console.log(`[RiotLocalApi] ${label} error: ${err.message}`); resolve(null) })
      req.setTimeout(15000, () => { req.destroy(); resolve(null) })
    })
  }

  /** Fetch recent Riot history with its canonical match start timestamp. */
  private async _fetchRecentMatchHistory(
    limit: number,
  ): Promise<RiotMatchHistoryEntry[] | null> {
    if (!this.region || !this.ownPuuid || !this.accessToken || !this.entitlementsToken) return null
    const pdHost = riotPdHostname(this.region)
    if (!pdHost) return null
    return new Promise((resolve) => {
      const req = https.get(
        {
          hostname: pdHost,
          port: 443,
          family: 4,
          path: `/match-history/v1/history/${this.ownPuuid}?startIndex=0&endIndex=${limit}`,
          headers: {
            Authorization: `Bearer ${this.accessToken}`,
            'X-Riot-Entitlements-JWT': this.entitlementsToken!,
            'X-Riot-ClientPlatform':
              'ew0KCSJwbGF0Zm9ybVR5cGUiOiAiUEMiLA0KCSJwbGF0Zm9ybU9TIjogIldpbmRvd3MiLA0KCSJwbGF0Zm9ybU9TVmVyc2lvbiI6ICIxMC4wLjE5MDQyLjEuMjU2LjY0Yml0IiwNCgkicGxhdGZvcm1DaGlwc2V0IjogIlVua25vd24iDQp9',
            'X-Riot-ClientVersion': this.clientVersion,
          },
        },
        (res) => {
          let body = ''
          res.on('data', (chunk: Buffer) => (body += chunk))
          res.on('end', () => {
            if (res.statusCode !== 200) {
              console.log(`[RiotLocalApi] MatchHistory HTTP ${res.statusCode}: ${body.slice(0, 200)}`)
              resolve(null); return
            }
            try {
              const history = parseRiotMatchHistory(JSON.parse(body))
              console.log(`[RiotLocalApi] MatchHistory returned ${history.length} match(es)`)
              resolve(history)
            } catch { resolve(null) }
          })
        }
      )
      req.on('error', (err: Error) => { console.log(`[RiotLocalApi] MatchHistory error: ${err.message}`); resolve(null) })
      req.setTimeout(15000, () => { req.destroy(); resolve(null) })
    })
  }

  /** Fetch the recent-history matchId whose start aligns with this recording (never just the latest). */
  private async _fetchLatestMatchId(recordingStartMs: number): Promise<string | null> {
    const history = await this._fetchRecentMatchHistory(3)
    if (!history) return null
    const matchId = pickHistoryMatchIdForRecording(history, recordingStartMs)
    if (!matchId && history.length > 0) {
      console.log('[RiotLocalApi] History fallback: no match aligned with recording start — skipping')
    }
    return matchId
  }

  /**
   * Recover a timeline for an orphaned VOD. Unlike the normal latest-match fallback,
   * this requires Riot history and MatchDetails timing to align with the file interval.
   */
  async recoverOrphanedTimelineMatchDetails(
    timeline: MatchData,
  ): Promise<OrphanTimelineRecoveryResult> {
    if (
      !Number.isFinite(timeline.recordingStartTime)
      || timeline.endTime == null
      || !Number.isFinite(timeline.endTime)
    ) {
      return { status: 'missing', reason: 'recording_timing_missing' }
    }

    await this._refreshTokens()
    if (!this.accessToken || !this.entitlementsToken) await this.initAuth()
    if (!this.region && this.lockfileData) await this._refreshRegionFromClient('orphan-recovery')
    if (!this.region || !this.ownPuuid || !this.accessToken || !this.entitlementsToken) {
      return { status: 'unavailable', reason: 'riot_auth_missing' }
    }

    // Match id saved while it recorded: ask for that match, not the last 10 history entries
    // (the player may have played more since). Still guarded by the recording-time checks.
    const knownMatchId = timeline.matchId?.trim()
    if (knownMatchId) {
      const details = await this._fetchMatchDetails(knownMatchId)
      if (!details) return { status: 'unavailable', reason: 'match_details_unavailable' }
      const validation = shouldApplyRecoveredMatchDetails(timeline, details)
      if (!validation.apply) {
        console.warn(`[RiotLocalApi] Saved match id ${knownMatchId} does not fit this recording: ${validation.reason}`)
        return { status: 'missing', reason: 'no_aligned_match' }
      }
      this._applyRecoveredMatchDetails(timeline, knownMatchId, details)
      return { status: 'recovered', matchId: knownMatchId }
    }

    const history = await this._fetchRecentMatchHistory(10)
    if (!history) return { status: 'unavailable', reason: 'match_details_unavailable' }
    if (history.every((entry) => entry.gameStartTimeMs == null)) {
      return { status: 'missing', reason: 'history_timing_missing' }
    }

    const aligned = history
      .filter((entry): entry is { matchId: string; gameStartTimeMs: number } => (
        entry.gameStartTimeMs != null
        && recoveredMatchStartAligns(timeline.recordingStartTime, entry.gameStartTimeMs)
      ))
      .sort((a, b) => (
        Math.abs(a.gameStartTimeMs - timeline.recordingStartTime)
        - Math.abs(b.gameStartTimeMs - timeline.recordingStartTime)
      ))

    if (aligned.length === 0) return { status: 'missing', reason: 'no_aligned_match' }

    let fetchedAnyDetails = false
    for (const candidate of aligned) {
      const details = await this._fetchMatchDetails(candidate.matchId)
      if (!details) continue
      fetchedAnyDetails = true

      const validation = shouldApplyRecoveredMatchDetails(timeline, details)
      if (!validation.apply) {
        console.warn(
          `[RiotLocalApi] Rejected orphan recovery candidate ${candidate.matchId}: ${validation.reason}`,
        )
        continue
      }

      this._applyRecoveredMatchDetails(timeline, candidate.matchId, details)
      return { status: 'recovered', matchId: candidate.matchId }
    }

    return fetchedAnyDetails
      ? { status: 'missing', reason: 'no_aligned_match' }
      : { status: 'unavailable', reason: 'match_details_unavailable' }
  }

  private _applyRecoveredMatchDetails(timeline: MatchData, matchId: string, details: Record<string, unknown>): void {
    timeline.matchId = matchId
    timeline.matchDetails = details
    const matchInfo = details.matchInfo as Record<string, unknown>
    // Validation requires this canonical Riot field to be a finite number.
    timeline.matchStartTime = matchInfo.gameStartMillis as number
    const previous = this.matchData
    this.matchData = timeline
    try {
      this._populateFromMatchDetails(details)
    } finally {
      this.matchData = previous
    }
    console.log(`[RiotLocalApi] Recovered orphan recording as match ${matchId}`)
  }

  /**
   * Populate MatchData from Riot MatchDetails.
   * Every kill gets a precise videoOffsetMs for seeking the recording to that exact moment.
   */
  private _populateFromMatchDetails(details: Record<string, unknown>): void {
    if (!this.matchData) return
    const matchInfo = details.matchInfo as Record<string, unknown> | undefined
    const players = details.players as Array<Record<string, unknown>> | undefined
    const roundResults = details.roundResults as Array<Record<string, unknown>> | undefined
    const allKills = details.kills as Array<Record<string, unknown>> | undefined

    // Replace event streams — do not append onto presence/WS data from a different match.
    this.matchData.killEvents = []
    this.matchData.events = []
    this.matchData.playerKills = []
    this.matchData.playerDeaths = []
    this.matchData.roundSummaries = []
    this.matchData.teamSnapshot = []
    this.matchData.spikePlants = []
    this.matchData.spikeDefuses = []
    this.matchData.spikeDetonations = []
    this.matchData.firstBloods = []

    // Surrender / remake detection needs Riot's completion state (it used to be dropped here).
    this.matchData.completionState = typeof matchInfo?.completionState === 'string' ? matchInfo.completionState : null

    if (matchInfo?.mapId) {
      this.matchData.map = resolveMapName(matchInfo.mapId as string)
    }
    const detailsQueueId = valorantQueueIdWithFlow(
      matchInfo?.queueID as string | undefined,
      matchInfo?.provisioningFlowID as string | undefined,
    )
    if (detailsQueueId && !this.matchData.queueId) {
      const queueId = detailsQueueId
      this.matchData.queueId = queueId
    }
    const mode = resolveValorantGameMode(this.matchData.queueId, this.matchData.map)
    if (mode) {
      this.matchData.gameMode = mode
      this.lastGameMode = mode
    }

    const ownLower = (this.matchData.puuid ?? this.ownPuuid)?.toLowerCase()
    const ownPlayer = players?.find((p) => (p.subject as string)?.toLowerCase() === ownLower)
    const fallbackRounds = roundResults?.length ?? 1

    if (ownPlayer) {
      this.matchData.agent = resolveAgentName(ownPlayer.characterId as string) ?? this.matchData.agent
      const gameName = (ownPlayer.gameName as string)?.trim() || this.matchData.playerName
      const tagLine = (ownPlayer.tagLine as string)?.trim() || this.matchData.playerTag
      if (gameName) this.matchData.playerName = gameName
      if (tagLine) this.matchData.playerTag = tagLine
      const stats = ownPlayer.stats as Record<string, number> | undefined
      if (stats) {
        this.matchData.finalStats = {
          kills: stats.kills ?? 0, deaths: stats.deaths ?? 0, assists: stats.assists ?? 0,
          score: riotStatsToAcs(stats, fallbackRounds),
          summonerName: gameName ? (tagLine ? `${gameName}#${tagLine}` : gameName) : null,
          agent: this.matchData.agent,
          team: (ownPlayer.teamId as string) ?? null,
          level: (ownPlayer.accountLevel as number) ?? 0,
          // HS% and ADR are computed later once we've processed all round damage events
          headshotPct: null, adr: null,
          accountLevel: (ownPlayer.accountLevel as number) ?? null,
        }
      }
    }

    if (players && players.length > 0) {
      this.matchData.teamSnapshot = players.map((p) => {
        const stats = p.stats as Record<string, unknown> | undefined
        const casts = (stats?.abilityCasts) as Record<string, number> | undefined
        const agentName = resolveAgentName(p.characterId as string) ?? null
        const isOwnPlayer = (p.subject as string)?.toLowerCase() === ownLower
        const gameName = (p.gameName as string)?.trim()
          || (isOwnPlayer ? this.matchData!.playerName : null)
        const tier = (p.competitiveTier as number) ?? 0
        return {
          summonerName: gameName ?? agentName ?? `Player ${((p.subject as string) ?? '').slice(0, 6)}`,
          agent: agentName,
          team: (p.teamId as string) ?? 'Unknown',
          kills: (stats?.kills as number) ?? 0,
          deaths: (stats?.deaths as number) ?? 0,
          assists: (stats?.assists as number) ?? 0,
          score: riotStatsToAcs(stats, fallbackRounds),
          level: (p.accountLevel as number) ?? 0,
          puuid: (p.subject as string) ?? null,
          competitiveTier: tier,
          competitiveTierName: resolveTierName(tier),
          abilityCasts: casts ? {
            grenade: casts.grenadeCasts ?? 0,
            ability1: casts.ability1Casts ?? 0,
            ability2: casts.ability2Casts ?? 0,
            ultimate: casts.ultimateCasts ?? 0,
          } : null,
        }
      })
    }

    // Kill events — map Riot game-clock ms to position in the local recording file.
    // timeSinceGameStartMillis tracks in-round time (after loading), closer to gameplayStartTime
    // than INGAME presence (matchStartTime, which includes the loading screen).
    const { offset: recordingOffset, recordingLagMs, clockSkewMs, loadSkewMs, reference } =
      computeRecordingOffsetMeta(this.matchData)
    console.log(
      `[RiotLocalApi] videoOffset base — matchStart=${this.matchData.matchStartTime} ` +
      `gameplayStart=${this.matchData.gameplayStartTime} recordingStart=${this.matchData.recordingStartTime} ` +
      `recordingLag=${recordingLagMs}ms clockSkew=${clockSkewMs}ms loadSkew=${loadSkewMs}ms ` +
      `offset=${recordingOffset}ms (using ${reference})`
    )

    // PUUID → display label (Riot name, else agent — never raw UUID in UI)
    const puuidToAgent = new Map<string, string>()
    const puuidToName = new Map<string, string>()
    for (const p of (players ?? [])) {
      const sub = p.subject as string | undefined
      if (!sub) continue
      const agent = resolveAgentName(p.characterId as string)
      const gameName = (p.gameName as string) || null
      if (agent) puuidToAgent.set(sub, agent)
      if (gameName) puuidToName.set(sub, gameName)
      else if (agent) puuidToName.set(sub, agent)
    }

    const _resolveName = (puuid: string | undefined): string => {
      if (!puuid) return 'Unknown'
      if (puuid.toLowerCase() === ownLower) return 'You'
      return puuidToName.get(puuid) ?? puuidToAgent.get(puuid) ?? 'Enemy'
    }

    if (allKills && allKills.length > 0) {
      let eventId = 1
      for (const k of allKills) {
        // `timeSinceGameStartMillis` is populated for competitive/unrated.
        // For TDM/hurm Riot returns 0; use `gameTime` (also ms since game start) as fallback.
        const rawTsgm = k.timeSinceGameStartMillis as number | undefined
        const tsgm = (rawTsgm != null && rawTsgm > 0) ? rawTsgm : ((k.gameTime as number) ?? 0)
        const videoOffsetMs = Math.max(0, recordingOffset + tsgm)
        const killerPuuid = k.killer as string
        const victimPuuid = k.victim as string
        const finishing = resolveFinishingDamage(
          (k.finishingDamage as Record<string, unknown>)?.damageType as string | undefined,
          (k.finishingDamage as Record<string, unknown>)?.damageItem as string | undefined,
        )
        const rawFinishing = k.finishingDamage as Record<string, unknown> | undefined
        const ev: KillEvent = {
          EventID: eventId++,
          EventName: 'ChampionKill',
          EventTime: tsgm / 1000,
          killerName: _resolveName(killerPuuid),
          victimName: _resolveName(victimPuuid),
          assistants: (k.assistants as string[]) ?? [],
          timeSinceGameStartMillis: tsgm,
          // Round-timer sync derives each round's start from this; without it the sync never runs.
          ...(typeof k.timeSinceRoundStartMillis === 'number' ? { timeSinceRoundStartMillis: k.timeSinceRoundStartMillis } : {}),
          videoOffsetMs,
          weapon: finishing.weapon ?? undefined,
          abilitySlot: finishing.abilitySlot ?? undefined,
          finishingDamage: rawFinishing?.damageType
            ? {
                damageType: rawFinishing.damageType as string,
                damageItem: rawFinishing.damageItem as string | undefined,
              }
            : undefined,
          killerPuuid,
          victimPuuid,
          round: (k.round as number) ?? 0,
        }
        this.matchData.killEvents.push(ev)
        // `events` is kept in-memory for legacy readers only; upload uses killEvents only.
        this.matchData.events.push(ev)
        // Case-insensitive PUUID comparison — Riot occasionally returns mixed-case UUIDs
        // Spike / bomb self-kills are not combat kills (would inflate aces to "6-kill").
        if (
          killerPuuid?.toLowerCase() === ownLower
          && isCombatPlayerKill(ev)
        ) {
          this.matchData.playerKills.push(ev)
        }
        if (victimPuuid?.toLowerCase() === ownLower) this.matchData.playerDeaths.push(ev)
      }
    }

    // TDM and Deathmatch have no rounds, no economy, no spike
    const isTDM = this.matchData.gameMode === 'TEAMDEATHMATCH'
    const isDM = this.matchData.gameMode === 'DEATHMATCH'
    const roundStartGameMs = observedRoundStarts(allKills)

    if (!isTDM && !isDM && roundResults && roundResults.length > 0) {
      // Pre-build a per-round death count for the own player from the top-level kills array.
      // roundResults.playerStats only has kills/assists — deaths must be cross-referenced here.
      const deathsPerRound = new Map<number, number>()
      const assistsPerRound = new Map<number, number>()
      for (const k of (allKills ?? [])) {
        const r = (k.round as number) ?? 0
        if ((k.victim as string)?.toLowerCase() === ownLower) {
          deathsPerRound.set(r, (deathsPerRound.get(r) ?? 0) + 1)
        }
        if ((k.assistants as string[] | undefined)?.some((id) => id.toLowerCase() === ownLower)) {
          assistsPerRound.set(r, (assistsPerRound.get(r) ?? 0) + 1)
        }
      }

      const firstBloodByRound = buildFirstBloodByRound(allKills ?? [])

      // Pre-compute HS% and ADR from per-round damage events.
      let totalDamage = 0
      let totalHeadshots = 0
      let totalShotsLanded = 0
      let hasDamageData = false

      for (const round of roundResults) {
        const prs = (round.playerStats as Array<Record<string, unknown>> | undefined)
          ?.find((ps) => (ps.subject as string)?.toLowerCase() === ownLower)
        const damage = prs?.damage as Array<Record<string, unknown>> | undefined
        if (damage) {
          hasDamageData = true
          for (const d of damage) {
            const hs = (d.headshots as number) ?? 0
            const bs = (d.bodyshots as number) ?? 0
            const ls = (d.legshots as number) ?? 0
            totalHeadshots += hs
            totalShotsLanded += hs + bs + ls
            totalDamage += (d.damage as number) ?? 0
          }
        }
      }

      const roundCount = roundResults.length
      if (this.matchData.finalStats) {
        this.matchData.finalStats.adr = hasDamageData && roundCount > 0
          ? Math.round((totalDamage / roundCount) * 10) / 10
          : null
        this.matchData.finalStats.headshotPct = totalShotsLanded > 0
          ? Math.round((totalHeadshots / totalShotsLanded) * 1000) / 10
          : null
      }

      for (let roundIndex = 0; roundIndex < roundResults.length; roundIndex++) {
        const round = roundResults[roundIndex]!
        const roundNum = (round.roundNum as number)
          ?? (round.roundNumber as number)
          ?? roundIndex
        const winningTeam = (round.winningTeam as string) ?? null
        const resultCode = (round.roundResultCode as string) ?? (round.roundResult as string) ?? null
        const spikeDetonated = ['detonate', 'bombdetonated', 'bomb detonated']
          .includes(resultCode?.toLowerCase() ?? '')
        const bombPlanterRaw = (round.bombPlanter as string) ?? null
        const bombDefuserRaw = (round.bombDefuser as string) ?? null
        const bombPlanter = bombPlanterRaw ? _resolveName(bombPlanterRaw) : null
        const bombDefuser = bombDefuserRaw ? _resolveName(bombDefuserRaw) : null
        const plantSite = (round.plantSite as string) ?? null
        const plantLocation = resolvePlantLocationFromRound(round, bombPlanterRaw)
        const prs = (round.playerStats as Array<Record<string, unknown>> | undefined)
          ?.find((ps) => (ps.subject as string)?.toLowerCase() === ownLower)
        const economy = prs?.economy as Record<string, unknown> | undefined
        const playerAbilities = parsePlayerAbilitiesFromRoundStats(prs)
        let playerDamageDealt = 0
        const roundDamageRows = prs?.damage as Array<Record<string, unknown>> | undefined
        if (roundDamageRows?.length) {
          for (const d of roundDamageRows) {
            playerDamageDealt += (d.damage as number) ?? 0
          }
        }
        const fb = firstBloodByRound.get(roundNum)
        const fbKiller = fb?.killer?.toLowerCase()
        const fbVictim = fb?.victim?.toLowerCase()
        const plantLocal = (round.plantRoundTime as number) ?? (round.plantRoundMsec as number)
        const defuseLocal = (round.defuseRoundTime as number) ?? (round.defuseRoundMsec as number)
        const detonateLocal = (round.detonateRoundTime as number) ?? (round.detonateRoundMsec as number)
        const roundStart = roundStartGameMs.get(roundNum)
        this.matchData.roundSummaries.push({
          roundNumber: roundNum,
          winningTeam,
          ceremony: resultCode,
          // A plant is not the end of a round. Riot often omits its actual end time.
          endTime: bombDefuser ? (defuseLocal ?? null) : spikeDetonated ? (detonateLocal ?? null) : null,
          playerStats: prs ? {
            kills: this.matchData.playerKills.filter((kill) => kill.round === roundNum).length,
            deaths: deathsPerRound.get(roundNum) ?? 0,
            assists: typeof prs.assists === 'number' ? prs.assists
              : Array.isArray(prs.assists) ? prs.assists.length : assistsPerRound.get(roundNum) ?? 0,
            score: (prs.score as number) ?? 0,
          } : null,
          spikePlanted: !!bombPlanter, spikeSite: plantSite, spikePlanter: bombPlanter, spikePlanterPuuid: bombPlanterRaw,
          spikeDefused: !!bombDefuser, spikeDefuser: bombDefuser, spikeDefuserPuuid: bombDefuserRaw,
          spikeDetonated,
          playerGold: (economy?.remaining as number) ?? null,
          playerAbilities,
          playerGotFirstBlood: !!ownLower && fbKiller === ownLower,
          playerWasFirstBlood: !!ownLower && fbVictim === ownLower,
          playerSpent: (economy?.spent as number) ?? null,
          playerLoadoutValue: (economy?.loadoutValue as number) ?? null,
          playerWeapon: resolveEconomyWeapon(economy?.weapon) ?? null,
          playerArmor: resolveEconomyArmor(economy?.armor) ?? null,
          playerDamageDealt: Array.isArray(roundDamageRows) ? playerDamageDealt : null,
        })
        if (bombPlanter) {
          const gameTimeMs = roundStart != null && plantLocal != null ? roundStart + plantLocal : undefined
          this.matchData.spikePlants.push({
            EventID: roundNum * 100 + 10, EventName: 'SpikePlanted',
            EventTime: gameTimeMs != null ? gameTimeMs / 1000 : null,
            planter: bombPlanter, planterPuuid: bombPlanterRaw ?? undefined,
            site: plantSite ?? '', plantLocation,
            round: roundNum, gameTimeMs,
            videoOffsetMs: gameTimeMs != null ? Math.max(0, recordingOffset + gameTimeMs) : undefined,
          })
        }
        if (bombDefuser) {
          const gameTimeMs = roundStart != null && defuseLocal != null ? roundStart + defuseLocal : undefined
          this.matchData.spikeDefuses.push({
            EventID: roundNum * 100 + 20, EventName: 'SpikeDefused',
            EventTime: gameTimeMs != null ? gameTimeMs / 1000 : null, defuser: bombDefuser, defuserPuuid: bombDefuserRaw ?? undefined,
            round: roundNum, gameTimeMs,
            videoOffsetMs: gameTimeMs != null ? Math.max(0, recordingOffset + gameTimeMs) : undefined,
          })
        }
        // Keep the round outcome even when Riot supplies no timed detonation event.
        if (spikeDetonated && detonateLocal != null && roundStart != null) {
          const gameTimeMs = roundStart + detonateLocal
          this.matchData.spikeDetonations.push({
            EventID: roundNum * 100 + 30, EventName: 'SpikeDetonated',
            EventTime: gameTimeMs / 1000, round: roundNum, gameTimeMs,
            videoOffsetMs: Math.max(0, recordingOffset + gameTimeMs),
          })
        }
      }

      for (const [roundNum, fb] of firstBloodByRound) {
        this.matchData.firstBloods.push({
          EventID: roundNum,
          EventName: 'FirstBlood',
          EventTime: fb.tsgm / 1000,
          killerName: _resolveName(fb.killer),
          victimName: _resolveName(fb.victim),
          killerPuuid: fb.killer,
          victimPuuid: fb.victim,
          round: roundNum,
          timeSinceGameStartMillis: fb.tsgm,
        })
      }
    }

    try {
      applySpatialEnrichment(this.matchData)
    } catch (err) {
      console.warn('[RiotLocalApi] Spatial enrichment failed:', err)
    }

    const derived = deriveMatchScore(this.matchData)
    if (derived) {
      this.matchData.finalScore = derived
      // Presence roundScores can lag by one round — append authoritative final snapshot.
      const last = this.matchData.roundScores[this.matchData.roundScores.length - 1]
      if (
        !last
        || last.allyScore !== derived.allyScore
        || last.enemyScore !== derived.enemyScore
      ) {
        this.matchData.roundScores.push({
          allyScore: derived.allyScore,
          enemyScore: derived.enemyScore,
          detectedAt: this.matchData.endTime ?? Date.now(),
        })
      }
    }

    recomputeTimelineVideoOffsets(this.matchData)
    logPlantCoordStats(this.matchData, 'match-details')
  }

  // ──────────────────────────────────────────────────────────────────────
  // BACKWARD COMPATIBILITY & FALLBACKS
  // ──────────────────────────────────────────────────────────────────────

  getLastGameMode(): string | null { return this.lastGameMode }

  /**
   * Download the player's own replay (.vrf) for a finished match: the latest one when no id is given.
   * Post-game only (never while in a match), and only from the player's own match history.
   */
  async downloadOwnReplay(matchId?: string): Promise<ReplayDownloadResult & { matchId?: string }> {
    if (!(await this.ensureFreshAuth())) return { ok: false, error: 'riot_client_not_ready' }
    if (await this.isMatchActive()) return { ok: false, error: 'match_in_progress' }
    const history = await this._fetchRecentMatchHistory(20)
    if (!history) return { ok: false, error: 'match_history_unavailable' }
    const id = matchId ?? history[0]?.matchId
    if (!id) return { ok: false, error: 'no_recent_match' }
    if (!history.some((h) => h.matchId.toLowerCase() === id.toLowerCase())) {
      return { ok: false, error: 'not_own_recent_match', matchId: id }
    }
    const res = await downloadReplay(id, {
      region: this.region!,
      accessToken: this.accessToken!,
      entitlementsToken: this.entitlementsToken!,
      clientVersion: this.clientVersion,
    })
    return { ...res, matchId: id }
  }

  /** The player's recent matches (newest first), or null when the Riot client isn't ready. */
  async listRecentMatches(limit = 10): Promise<RiotMatchHistoryEntry[] | null> {
    if (!(await this.ensureFreshAuth())) return null
    return this._fetchRecentMatchHistory(limit)
  }

  /**
   * Make sure the cached Riot tokens are current before a PD / replay call made outside a match.
   * Riot access tokens expire after about an hour, and these background callers used to reuse the
   * cached token forever once it existed — so every replay-sync run after that hour got an auth error
   * from Riot, `listRecentMatches` returned null and the sync quietly skipped until the next match
   * start re-fetched tokens. The local entitlements call is cheap, so refresh every time.
   */
  private async ensureFreshAuth(): Promise<boolean> {
    if (this.accessToken && this.entitlementsToken && this.region && this.lockfileData) {
      try {
        const ent = await this._fetchLocal<{ subject: string; accessToken: string; token: string }>('/entitlements/v1/token')
        if (ent.subject?.toLowerCase() === this.ownPuuid?.toLowerCase()) {
          this.accessToken = ent.accessToken
          this.entitlementsToken = ent.token
          this.lastAuthAttempt = { at: Date.now(), ok: true }
          return true
        }
        // A different Riot account signed in: full re-init resets name/region for that account.
      } catch { /* client restarted or closed — re-read the lockfile below */ }
    }
    // initAuth re-reads the lockfile (new port after a client restart) and records why it failed.
    return this.initAuth()
  }

  /** Why Riot data is unavailable right now, for user-facing status (null = last attempt worked). */
  getAuthProblem(): string | null {
    if (this.lastAuthAttempt && !this.lastAuthAttempt.ok) return this.lastAuthAttempt.error ?? 'riot_auth_failed'
    return null
  }

  async isMatchActive(): Promise<boolean> {
    const state = await this.getSessionState()
    return state?.sessionLoopState === 'INGAME'
  }

  async getGameMode(): Promise<string | null> {
    const state = await this.getSessionState()
    const mode = resolveValorantGameMode(state?.queueId, state?.matchMap)
    if (mode) this.lastGameMode = mode
    return mode
  }

  /**
   * Best-effort: read the Valorant log file and infer game mode from queue-related strings.
   * Fallback when lockfile API is unavailable.
   */
  async getGameModeFromLog(): Promise<string | null> {
    if (process.platform !== 'win32') return null
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) return null
    const logPath = path.join(localAppData, 'VALORANT', 'Saved', 'Logs', 'VALORANT.log')
    try {
      const stat = fs.statSync(logPath)
      const readSize = Math.min(100_000, stat.size)
      const fd = fs.openSync(logPath, 'r')
      const buf = Buffer.alloc(readSize)
      fs.readSync(fd, buf, 0, readSize, stat.size - readSize)
      fs.closeSync(fd)
      return inferValorantModeFromLog(buf.toString('utf8'))
    } catch {
      return null
    }
  }

  // ──────────────────────────────────────────────────────────────────────
  // LATE POST-MATCH HELPERS
  // ──────────────────────────────────────────────────────────────────────

  /**
   * Keep retrying Riot MatchDetails until timeline has rounds/kills, or delays exhaust.
   * Call before upload — compression/upload time often covers Riot's post-match delay.
   */
  async enrichTimelineMatchDetails(
    timeline: MatchData,
    options?: { maxWaitMs?: number; onStatus?: (message: string) => void; forceRefresh?: boolean },
  ): Promise<boolean> {
    if (!options?.forceRefresh && !timelineNeedsEnrichRefresh(timeline)) {
      return (timeline.killEvents?.length ?? 0) > 0 || (timeline.roundSummaries?.length ?? 0) > 0
    }

    const hasCoreData = (timeline.killEvents?.length ?? 0) > 0
      || (timeline.roundSummaries?.length ?? 0) > 0

    await this._refreshTokens()
    if (!this.accessToken || !this.entitlementsToken) {
      await this.initAuth()
    }
    if (!this.region && this.lockfileData) {
      await this._refreshRegionFromClient('enrich')
    }

    if (!timeline.matchId && this.region && this.ownPuuid && shouldUseMatchHistoryFallback(timeline)) {
      const latestId = await this._fetchLatestMatchId(timeline.recordingStartTime)
      if (latestId) {
        timeline.matchId = latestId
        console.log(`[RiotLocalApi] enrich — matchId from history: ${latestId}`)
      }
    }

    if (!timeline.matchId || !this.region) {
      const missing = [
        !timeline.matchId ? 'match ID' : null,
        !this.region ? 'region' : null,
      ].filter(Boolean).join(' + ')
      options?.onStatus?.(
        `Cannot fetch Riot match stats — missing ${missing}. Keep Riot Client open next match.`,
      )
      return false
    }

    if (!this.accessToken || !this.entitlementsToken) {
      options?.onStatus?.(
        'Cannot fetch Riot match stats — Riot Client auth missing. Open Valorant / Riot Client and retry.',
      )
      return false
    }

    const maxWaitMs = options?.maxWaitMs ?? 120_000
    const delays = hasCoreData
      ? [0, 15_000, 30_000, 45_000]
      : maxWaitMs >= 180_000
        ? [0, 15_000, 30_000, 45_000, 60_000, 90_000, 120_000, 150_000]
        : [0, 15_000, 30_000, 45_000, 60_000, 90_000]
    const started = Date.now()

    for (const delay of delays) {
      const elapsed = Date.now() - started
      if (elapsed >= maxWaitMs) break
      if (delay > 0) {
        const sleepMs = Math.min(delay, maxWaitMs - elapsed)
        if (sleepMs <= 0) break
        options?.onStatus?.(
          `Waiting for Riot match stats (${Math.round(sleepMs / 1000)}s)…`,
        )
        await new Promise((r) => setTimeout(r, sleepMs))
      }
      if (await this._fetchMatchDetailsWithRetries(timeline, [0], options?.onStatus)) {
        return true
      }
      // DNS will not heal by waiting — unlock Retry sync instead of burning the full window.
      if (this._isMatchDetailsDnsFailure()) break
    }
    const hasCore = (timeline.killEvents?.length ?? 0) > 0 || (timeline.roundSummaries?.length ?? 0) > 0
    if (!hasCore) {
      const detail = this._matchDetailsFailureStatus()
      options?.onStatus?.(
        `Riot match stats still unavailable (${detail}). Tap Retry sync when network DNS can reach Riot.`,
      )
    }
    return hasCore && !timelineNeedsEnrichRefresh(timeline)
  }

  private _matchDetailsFailureStatus(): string {
    const last = this._lastMatchDetailsFetch
    if (!last) return 'no response yet'
    if (last.statusCode === 404) return 'HTTP 404 — Riot has not published this match yet'
    if (last.statusCode === 401 || last.statusCode === 403) {
      return `HTTP ${last.statusCode} — Riot auth expired`
    }
    if (last.statusCode != null) return `HTTP ${last.statusCode}`
    if (last.error === 'missing_auth') return 'Riot Client auth missing'
    if (last.error === 'missing_region') return 'region missing'
    if (last.error && /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(last.error)) {
      return 'DNS failed reaching Riot servers — try another network DNS (1.1.1.1) or disable Secure DNS'
    }
    if (last.error) return last.error
    return 'unknown error'
  }

  private _isMatchDetailsDnsFailure(): boolean {
    const err = this._lastMatchDetailsFetch?.error
    return Boolean(err && /ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(err))
  }

  private async _fetchMatchDetailsWithRetries(
    timeline: MatchData,
    delaysMs: number[],
    onStatus?: (message: string) => void,
  ): Promise<boolean> {
    const matchId = timeline.matchId
    if (!matchId || !this.region) return false

    for (const delay of delaysMs) {
      if (delay > 0) await new Promise((r) => setTimeout(r, delay))

      // Re-auth when tokens drop mid-wait (common after long post-match idle).
      if (!this.accessToken || !this.entitlementsToken) {
        onStatus?.('Refreshing Riot Client auth…')
        await this.initAuth()
      } else {
        try { await this._refreshTokens() } catch { /* best-effort */ }
      }

      const details = await this._fetchMatchDetails(matchId)
      if (!details) {
        const reason = this._matchDetailsFailureStatus()
        if (this._isMatchDetailsDnsFailure()) {
          onStatus?.(`Riot match stats fetch failed (${reason})`)
          return false
        }
        if (reason.includes('auth')) {
          onStatus?.(`${reason} — retrying…`)
          await this.initAuth()
        } else if (reason.includes('404')) {
          console.log(`[RiotLocalApi] MatchDetails not ready: ${reason}`)
        } else {
          onStatus?.(`Riot match stats fetch failed (${reason})`)
        }
        continue
      }
      const validation = shouldApplyMatchDetails(timeline, details)
      if (!validation.apply) {
        console.warn(
          `[RiotLocalApi] Rejected MatchDetails for ${matchId}: ${validation.reason}`,
        )
        onStatus?.(`Skipped Riot stats: ${validation.reason}`)
        continue
      }
      timeline.matchDetails = details
      const prev = this.matchData
      this.matchData = timeline
      try {
        this._populateFromMatchDetails(details)
      } finally {
        this.matchData = prev
      }
      if ((timeline.killEvents?.length ?? 0) > 0 || (timeline.roundSummaries?.length ?? 0) > 0) {
        if (!timelineNeedsEnrichRefresh(timeline)) {
          console.log(
            `[RiotLocalApi] MatchDetails applied — kills=${timeline.killEvents.length} rounds=${timeline.roundSummaries.length} agent=${timeline.agent}`,
          )
          onStatus?.(
            `Riot match stats ready — ${timeline.killEvents.length} kills`
            + (timeline.agent ? ` · ${timeline.agent}` : ''),
          )
          return true
        }
        console.log('[RiotLocalApi] MatchDetails partial — still waiting for core kill/round data')
        continue
      }
    }
    return false
  }

  /**
   * One-shot match details fetch using stored tokens. Riot takes 1-3 minutes
   * to process match data after a game ends — callers should delay 60-120s before calling.
   */
  async fetchMatchDetailsLate(matchId: string): Promise<Record<string, unknown> | null> {
    // If auth was never initialized (e.g. lockfile wasn't available at game start),
    // try once more now — the Riot Client is still running post-match.
    if (!this.accessToken || !this.entitlementsToken) {
      console.log('[RiotLocalApi] fetchMatchDetailsLate — no tokens, attempting initAuth')
      await this.initAuth()
    } else {
      try { await this._refreshTokens() } catch { /* best-effort token refresh */ }
    }
    // Recover region if not yet set
    if (!this.region && this.lockfileData) {
      await this._refreshRegionFromClient('late-fetch')
    }
    if (!this.region || !this.accessToken || !this.entitlementsToken) {
      console.log(`[RiotLocalApi] fetchMatchDetailsLate — still no auth after retry (region=${this.region} token=${!!this.accessToken}) — clips cannot be extracted`)
      return null
    }
    return this._fetchMatchDetails(matchId)
  }

  /**
   * Dev proof of concept: build debrief-ready timelines for recent matches straight
   * from Riot history, with no recording. Uses the same conversion as uploads.
   */
  async fetchRecentMatchTimelines(limit: number = 10): Promise<RecentMatchFetchResult> {
    // Refresh the identity as well as tokens: the user may have switched Riot accounts.
    const authenticated = await this.initAuth()
    if (!this.region && this.lockfileData) await this._refreshRegionFromClient('poc-recent')
    if (!authenticated || !this.region || !this.ownPuuid || !this.accessToken || !this.entitlementsToken) {
      return { ok: false, reason: 'riot_auth_missing — open the Riot Client and sign in', matches: [] }
    }

    const count = typeof limit === 'number' && Number.isFinite(limit)
      ? Math.max(1, Math.min(Math.floor(limit), 20)) : 10
    const history = await this._fetchRecentMatchHistory(count)
    if (!history) return { ok: false, reason: 'match_history_unavailable', matches: [] }
    if (!history.length) return { ok: false, reason: 'no_recent_matches', matches: [] }

    const identity = { puuid: this.ownPuuid, name: this.playerName, tag: this.playerTag, region: this.region }
    const matches: RecentMatchFetchResult['matches'] = []
    for (const entry of history.slice(0, count)) {
      const started = Date.now()
      let gameStartTimeMs = entry.gameStartTimeMs
      try {
        const details = await this._fetchMatchDetails(entry.matchId)
        if (!details) throw new Error('match_details_unavailable')
        const info = details.matchInfo as Record<string, unknown> | undefined
        if (info?.matchId && String(info.matchId).toLowerCase() !== entry.matchId.toLowerCase()) {
          throw new Error('match_id_mismatch')
        }
        if (info?.isCompleted === false) throw new Error('match_not_completed')
        const own = (details.players as Array<Record<string, unknown>> | undefined)
          ?.find((player) => (player.subject as string)?.toLowerCase() === identity.puuid.toLowerCase())
        if (!own) throw new Error('player_missing_from_match')
        const stats = own.stats as Record<string, unknown> | undefined
        if (!stats || !['kills', 'deaths', 'assists'].every((key) => (
          typeof stats[key] === 'number' && Number.isInteger(stats[key]) && (stats[key] as number) >= 0
        ))) throw new Error('player_stats_missing')

        // History can omit timing; MatchDetails contains the authoritative historical date.
        const detailsStart = info?.gameStartMillis
        if (typeof detailsStart === 'number' && Number.isFinite(detailsStart) && detailsStart > 0) {
          gameStartTimeMs = detailsStart
        }
        if (gameStartTimeMs == null || !Number.isFinite(gameStartTimeMs) || gameStartTimeMs <= 0) {
          throw new Error('match_start_time_missing')
        }
        const timeline = emptyMatchData('valorant', gameStartTimeMs)
        timeline.matchId = entry.matchId
        timeline.puuid = identity.puuid
        timeline.region = identity.region
        timeline.playerName = (own.gameName as string)?.trim() || identity.name
        timeline.playerTag = (own.tagLine as string)?.trim() || identity.tag
        timeline.matchStartTime = gameStartTimeMs
        timeline.startTime = gameStartTimeMs
        const duration = info?.gameLengthMillis
        timeline.endTime = typeof duration === 'number' && Number.isFinite(duration) && duration > 0
          ? gameStartTimeMs + duration : null
        this.populateMatchDataFromDetails(timeline, details)
        if (!timeline.playerName || !timeline.playerTag) throw new Error('player_identity_missing')
        if (!timeline.finalStats) throw new Error('player_stats_missing')
        if (!timeline.killEvents.length && !timeline.roundSummaries.length) throw new Error('conversion_empty')

        const warnings: string[] = []
        if (timeline.playerKills.length !== timeline.finalStats.kills) warnings.push('player_kill_event_count_mismatch')
        if (!matchesScoreboardDeaths(timeline.playerDeaths.length, timeline.playerDeaths, timeline.finalStats.deaths)) warnings.push('player_death_event_count_mismatch')
        if (timeline.roundSummaries.length) {
          const fields = ['kills', 'deaths', 'assists'] as const
          if (fields.some((key) => {
            const total = timeline.roundSummaries.reduce((sum, round) => sum + (round.playerStats?.[key] ?? 0), 0)
            return key === 'deaths'
              ? !matchesScoreboardDeaths(total, timeline.playerDeaths, timeline.finalStats!.deaths)
              : total !== timeline.finalStats![key]
          })) warnings.push('player_round_totals_mismatch')
        }
        if (timeline.endTime == null) warnings.push('match_duration_missing')
        matches.push({ matchId: entry.matchId, gameStartTimeMs, fetchMs: Date.now() - started, timeline, warnings })
      } catch (err) {
        // One unavailable/malformed match must not discard the rest of the batch.
        matches.push({
          matchId: entry.matchId, gameStartTimeMs, fetchMs: Date.now() - started, timeline: null,
          error: err instanceof Error ? err.message : 'match_conversion_failed',
        })
      }
    }
    const ok = matches.every((match) => match.timeline !== null)
    return { ok, reason: ok ? undefined : 'some_matches_failed', matches }
  }

  /**
   * Populate an existing MatchData's kills/rounds from a late-fetched MatchDetails response.
   * Used to backfill kill events after Riot has finished processing the match.
   */
  populateMatchDataFromDetails(matchData: MatchData, details: Record<string, unknown>): void {
    const validation = shouldApplyMatchDetails(matchData, details)
    if (!validation.apply) {
      console.warn(
        `[RiotLocalApi] Late MatchDetails rejected for ${matchData.matchId}: ${validation.reason}`
      )
      return
    }
    const prev = this.matchData
    const prevMode = this.lastGameMode
    matchData.matchDetails = details
    this.matchData = matchData
    try { this._populateFromMatchDetails(details) } finally {
      this.matchData = prev
      this.lastGameMode = prevMode
    }
  }

  /**
   * Fetch agent and map directly from the pregame REST endpoint.
   * Available from the moment agent select begins through the loading screen.
   * Returns null if the pregame endpoint is not reachable (e.g. game hasn't loaded yet).
   */
  async getPregameContext(): Promise<{
    matchId: string
    agent: string | null
    map: string | null
    mode: string | null
    allyAgents: string[]
    enemyAgents: string[]
  } | null> {
    if (!this.lockfileData || !this.ownPuuid) return null
    try {
      const player = await this._fetchLocal<{ Subject: string; MatchID: string }>(
        `/pregame/v1/players/${this.ownPuuid}`
      )
      if (!player?.MatchID) return null

      this._stashMatchId(player.MatchID, 'pre-game context')

      const match = await this._fetchLocal<{
        MapID?: string
        QueueID?: string
        AllyTeam?: { Players?: PregamePlayer[] }
        EnemyTeam?: { Players?: PregamePlayer[] }
      }>(`/pregame/v1/matches/${player.MatchID}`)

      const mapName = match?.MapID ? resolveMapName(match.MapID) : null
      const mode = resolveValorantGameMode(match?.QueueID, match?.MapID)
      const lockedAllies = lockedPregamePlayers(match?.AllyTeam?.Players)
      const own = lockedAllies.find(
        (p) => p.Subject?.toLowerCase() === this.ownPuuid?.toLowerCase()
      )
      const agentName = own?.CharacterID ? resolveAgentName(own.CharacterID) : null
      const allyAgents = this._pregameAgentsFromTeam(lockedAllies)
      const enemyAgents = this._pregameAgentsFromTeam(lockedPregamePlayers(match?.EnemyTeam?.Players))

      return { matchId: player.MatchID, agent: agentName, map: mapName, mode, allyAgents, enemyAgents }
    } catch {
      return null
    }
  }

  private _pregameAgentsFromTeam(
    players: Array<{ CharacterID?: string }> | undefined,
  ): string[] {
    if (!players?.length) return []
    const agents: string[] = []
    for (const p of players) {
      if (!p.CharacterID) continue
      const name = resolveAgentName(p.CharacterID)
      if (name && name !== p.CharacterID) agents.push(name)
    }
    return agents
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Map Riot game-clock ms to position in the local recording file.
 *
 * Riot kill timestamps (`timeSinceGameStartMillis`) count from round gameplay, not INGAME
 * presence (loading screen). The ms from recording start to that clock-zero moment is:
 *   loadSkewMs - setupDelayMs
 * where setupDelayMs = recordingStart − matchStart (INGAME) and loadSkewMs ≈ loading duration.
 *
 * Do not use overlay `gameplayStartTime` directly — it is stamped when the first session poll
 * succeeds (often seconds late), which shifts every seek forward.
 */
function computeRecordingOffsetMeta(timeline: Pick<MatchData, 'gameplayStartTime' | 'matchStartTime' | 'recordingStartTime'>): {
  offset: number
  recordingLagMs: number
  clockSkewMs: number
  loadSkewMs: number
  reference: 'setupDelay' | 'pollLoad' | 'typicalLoad' | 'gameplayStartTime' | 'recordingLag'
} {
  const { gameplayStartTime, matchStartTime, recordingStartTime } = timeline
  const recordingLagMs = (matchStartTime != null && recordingStartTime != null)
    ? recordingStartTime - matchStartTime
    : 0
  const clockSkewMs = (gameplayStartTime != null && matchStartTime != null)
    ? gameplayStartTime - matchStartTime
    : 0

  const TYPICAL_LOAD_MS = 10_000
  const MIN_TRUSTED_POLL_LOAD_MS = 8_000
  const MAX_LOAD_MS = 22_000
  const MIN_SETUP_FOR_SYNC_MS = 5_000
  const MAX_SETUP_FOR_SYNC_MS = 20_000

  let loadSkewMs = TYPICAL_LOAD_MS
  let reference: ReturnType<typeof computeRecordingOffsetMeta>['reference'] = 'typicalLoad'

  if (matchStartTime != null) {
    if (
      recordingLagMs >= MIN_SETUP_FOR_SYNC_MS
      && recordingLagMs <= MAX_SETUP_FOR_SYNC_MS
    ) {
      // Recorder spun up near the end of loading — guns-up aligns with recording start.
      loadSkewMs = recordingLagMs
      reference = 'setupDelay'
    } else if (
      clockSkewMs >= MIN_TRUSTED_POLL_LOAD_MS
      && clockSkewMs <= MAX_LOAD_MS
      && clockSkewMs > recordingLagMs + 4_000
    ) {
      // Poll fired well after match start (plausibly near gameplay), not just recorder lag.
      loadSkewMs = clockSkewMs
      reference = 'pollLoad'
    }
    const offset = loadSkewMs - recordingLagMs
    return { offset, recordingLagMs, clockSkewMs, loadSkewMs, reference }
  }

  if (gameplayStartTime != null) {
    const offset = gameplayStartTime - recordingStartTime
    return { offset, recordingLagMs, clockSkewMs, loadSkewMs, reference: 'gameplayStartTime' }
  }

  return { offset: -recordingLagMs, recordingLagMs, clockSkewMs, loadSkewMs, reference: 'recordingLag' }
}

/**
 * True when MatchDetails still needs to supply core kill/round stats.
 * Implementation lives in match-data-quality.ts (re-exported above).
 */

/** Keep spatial heatmap seek times aligned after offset recalculation. */
function syncSpatialVideoOffsets(timeline: MatchData): void {
  const events = timeline.spatialSummary?.events
  if (!events?.length) return
  let deathIdx = 0
  let killIdx = 0
  let plantIdx = 0
  let defuseIdx = 0
  for (const ev of events) {
    if (ev.type === 'death') {
      const src = timeline.playerDeaths[deathIdx++]
      if (src?.videoOffsetMs != null) ev.videoOffsetMs = src.videoOffsetMs
    } else if (ev.type === 'kill') {
      const src = timeline.playerKills[killIdx++]
      if (src?.videoOffsetMs != null) ev.videoOffsetMs = src.videoOffsetMs
    } else if (ev.type === 'plant') {
      const src = timeline.spikePlants?.[plantIdx++]
      if (src?.videoOffsetMs != null) ev.videoOffsetMs = src.videoOffsetMs
    } else if (ev.type === 'defuse') {
      const src = timeline.spikeDefuses?.[defuseIdx++]
      if (src?.videoOffsetMs != null) ev.videoOffsetMs = src.videoOffsetMs
    }
  }
}

/** Default VOD sync nudge — Valorant events sit ~8s late without this on typical recordings. */
export const DEFAULT_VIDEO_SYNC_OFFSET_MS = -8_000

export function isValorantTimeline(timeline: Pick<MatchData, 'game'>): boolean {
  return timeline.game === 'valorant'
}

/** Baseline sync nudge when the user has not adjusted offsets. */
export function defaultVideoSyncOffsetMs(timeline: Pick<MatchData, 'game'>): number {
  return isValorantTimeline(timeline) ? DEFAULT_VIDEO_SYNC_OFFSET_MS : 0
}

export function effectiveVideoSyncOffsetMs(timeline: MatchData): number {
  if (timeline.videoSyncOffsetMs != null) return timeline.videoSyncOffsetMs
  return defaultVideoSyncOffsetMs(timeline)
}

/** Total ms from recording start to Riot game-clock zero, including manual nudge. */
export function totalRecordingOffsetMs(timeline: MatchData): number {
  if (timeline.roundTimerOffsetMs != null) {
    // Measured from the round timer; a manual nudge is the change from the default sync offset.
    return timeline.roundTimerOffsetMs + manualSyncNudgeMs(timeline)
  }
  const { offset } = computeRecordingOffsetMeta(untrimmedTiming(timeline))
  return offset + effectiveVideoSyncOffsetMs(timeline) - vodTrimStartMs(timeline)
}

/** ms cut from the start of the recording file by VOD trims (0 when never trimmed). */
function vodTrimStartMs(timeline: Pick<MatchData, 'vodTrimStartMs'>): number {
  const ms = timeline.vodTrimStartMs
  return typeof ms === 'number' && Number.isFinite(ms) ? ms : 0
}

/** Timing as it was before any VOD trim, for the estimates that are based on when the recorder started. */
function untrimmedTiming(timeline: MatchData): MatchData {
  const trim = vodTrimStartMs(timeline)
  if (!trim || timeline.recordingStartTime == null) return timeline
  return { ...timeline, recordingStartTime: timeline.recordingStartTime - trim }
}

/** How far the user has nudged sync away from the default (0 when untouched or reset). */
export function manualSyncNudgeMs(timeline: MatchData): number {
  return effectiveVideoSyncOffsetMs(timeline) - defaultVideoSyncOffsetMs(timeline)
}

function gameTimeToEventVideoOffsetMs(timeline: MatchData, gameTimeMs: number): number {
  if (isValorantTimeline(timeline)) {
    // Negative offsets mean the event happened before recording; never map it to frame zero.
    return totalRecordingOffsetMs(timeline) + gameTimeMs
  }
  if (timeline.game === 'lol') {
    // LoL anchors to the in-game clock zero (stored on matchStartTime), so the
    // loading-screen gap is added back and events land at the right video time.
    const untrimmed = untrimmedTiming(timeline)
    return Math.max(0, lolGameTimeToVideoOffsetMs(gameTimeMs, {
      gameClockZeroEpoch: untrimmed.matchStartTime,
      recordingStartTime: untrimmed.recordingStartTime,
      syncOffset: effectiveVideoSyncOffsetMs(timeline),
    }) - vodTrimStartMs(timeline))
  }
  if (timeline.game === 'cs2' && timeline.cs2DemoVideoShiftMs != null) {
    // The demo shift is measured against the current file, and the VOD trim moves it directly.
    return Math.max(0, gameTimeMs + timeline.cs2DemoVideoShiftMs + effectiveVideoSyncOffsetMs(timeline))
  }
  return Math.max(0, gameTimeToVideoOffsetMs(gameTimeMs, untrimmedTiming(timeline)) + effectiveVideoSyncOffsetMs(timeline) - vodTrimStartMs(timeline))
}

/** Shift all event timestamps by deltaMs and persist on the timeline object. */
export function nudgeTimelineSyncOffset(timeline: MatchData, deltaMs: number): void {
  timeline.videoSyncOffsetMs = effectiveVideoSyncOffsetMs(timeline) + deltaMs
  recomputeTimelineVideoOffsets(timeline)
}

/** Recompute kill/death videoOffsetMs (fixes stored timelines + VOD review sync). */
export function recomputeTimelineVideoOffsets(timeline: MatchData): void {
  const patchKill = (ev: KillEvent) => {
    const tsgm = ev.timeSinceGameStartMillis
    if (tsgm != null && !isNaN(tsgm)) {
      ev.videoOffsetMs = gameTimeToEventVideoOffsetMs(timeline, tsgm)
    }
  }
  for (const k of timeline.killEvents ?? []) patchKill(k)
  for (const k of timeline.playerKills ?? []) patchKill(k)
  for (const k of timeline.playerDeaths ?? []) patchKill(k)

  for (const fb of timeline.firstBloods ?? []) {
    const tsgm = fb.timeSinceGameStartMillis
      ?? (fb.EventTime != null && fb.EventTime > 0 ? Math.round(fb.EventTime * 1000) : null)
    if (tsgm != null && !isNaN(tsgm)) {
      fb.videoOffsetMs = gameTimeToEventVideoOffsetMs(timeline, tsgm)
    }
  }

  const patchSpike = (ev: { gameTimeMs?: number; videoOffsetMs?: number }) => {
    if (ev.gameTimeMs != null && !isNaN(ev.gameTimeMs)) {
      ev.videoOffsetMs = gameTimeToEventVideoOffsetMs(timeline, ev.gameTimeMs)
    }
  }
  for (const p of timeline.spikePlants ?? []) patchSpike(p)
  for (const d of timeline.spikeDefuses ?? []) patchSpike(d)
  for (const d of timeline.spikeDetonations ?? []) patchSpike(d)

  for (const obj of timeline.objectiveEvents ?? []) {
    const tsgm = obj.timeSinceGameStartMillis
      ?? (obj.EventTime != null && obj.EventTime > 0 ? Math.round(obj.EventTime * 1000) : null)
    if (tsgm != null && !isNaN(tsgm)) {
      obj.videoOffsetMs = gameTimeToEventVideoOffsetMs(timeline, tsgm)
    }
  }

  syncSpatialVideoOffsets(timeline)
}

interface FirstBloodRound {
  killer: string
  victim: string
  tsgm: number
}

/** Earliest kill per round from Riot MatchDetails — used for first-death playstyle metrics. */
export function buildFirstBloodByRound(
  kills: Array<Record<string, unknown>>,
): Map<number, FirstBloodRound> {
  const map = new Map<number, FirstBloodRound>()
  for (const k of kills) {
    const killer = (k.killer as string) ?? ''
    const victim = (k.victim as string) ?? ''
    if (!killer || !victim) continue
    if (!isCombatPlayerKill({
      killerPuuid: killer, victimPuuid: victim,
      finishingDamage: k.finishingDamage as { damageType?: string } | undefined,
    })) continue
    const round = (k.round as number) ?? 0
    const rawTsgm = k.timeSinceGameStartMillis as number | undefined
    const tsgm = (rawTsgm != null && rawTsgm > 0)
      ? rawTsgm
      : (k.gameTime as number | undefined)
    if (tsgm == null || !Number.isFinite(tsgm) || tsgm < 0 || tsgm >= Number.MAX_SAFE_INTEGER) continue
    const prev = map.get(round)
    if (!prev || tsgm < prev.tsgm) {
      map.set(round, { killer, victim, tsgm })
    }
  }
  return map
}

/** Short code for a failed local entitlements call (`HTTP 404 for /entitlements/v1/token` → riot_signed_out). */
export function describeLocalAuthError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err)
  const http = msg.match(/HTTP (\d{3})/)
  if (http) return http[1] === '404' || http[1] === '401' || http[1] === '403' ? 'riot_signed_out' : `riot_local_http_${http[1]}`
  if (/ECONNREFUSED|Lockfile not available/i.test(msg)) return 'riot_client_closed'
  if (/Timeout/i.test(msg)) return 'riot_client_timeout'
  return 'riot_auth_failed'
}
