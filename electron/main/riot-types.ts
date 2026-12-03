import type { LolLocalReview } from './lol-local-review'
import type { TimerOffsetEvidence, TimerSyncFailure, VideoOffsetProvenance } from './video-offset-provenance'
/**
 * riot-types.ts
 * TypeScript interfaces for the Riot Local API data model.
 * Extracted from riot-local-api.ts to keep type definitions separate from network I/O.
 */

export interface GameEvent {
  EventID: number
  EventName: string
  EventTime: number | null
}

/** A kill/death event — populated from Riot MatchDetails API post-match */
export interface KillEvent extends GameEvent {
  EventName: 'ChampionKill'
  killerName: string
  victimName: string
  /** League identity resolved against the captured roster, independent of display names. */
  killerIsLocalPlayer?: boolean
  victimIsLocalPlayer?: boolean
  assistants: string[]
  /** Milliseconds since game start — from Riot MatchDetails timeSinceGameStartMillis */
  timeSinceGameStartMillis?: number
  /** Milliseconds since this round started — Riot MatchDetails timeSinceRoundStartMillis (Valorant). */
  timeSinceRoundStartMillis?: number
  /** Offset from recording start in ms — use this to seek video to the kill */
  videoOffsetMs?: number
  /** Weapon/damage type (e.g. "Vandal", "Ability", "Ultimate", "Spike") */
  weapon?: string
  /** valorant-api ability slot when weapon is Ability/Ultimate (grenade, ability1, ability2, ultimate) */
  abilitySlot?: 'grenade' | 'ability1' | 'ability2' | 'ultimate'
  /** Raw Riot finishingDamage — kept for ability resolution and Henrik overlay */
  finishingDamage?: {
    damageType?: string
    damageItem?: string
  }
  /** Denormalized agent names (Henrik overlay / teamSnapshot) */
  killerAgent?: string
  victimAgent?: string
  /** Raw PUUIDs for backend resolution */
  killerPuuid?: string
  victimPuuid?: string
  /** Which round this kill occurred in (0-indexed) */
  round?: number
  /** Source-engine demo user ids (CS2 / Deadlock) */
  attackerUserId?: number
  victimUserId?: number
  /** Minimap position + callout (from Riot victimLocation + zone pack). */
  spatial?: import('./spatial/types').KillSpatial
  /** CS2 demo facts for the local player's kills/deaths (cs2-round-facts.ts). Absent = unmeasured. */
  alive?: string
  afterPlant?: true
  /** Seconds since that round's freeze end. */
  roundTime?: number
  /** player_death.distance (metres). */
  distance?: number
  thruSmoke?: true
  attackerBlind?: true
  assistedFlash?: true
  /** Speed at the player's first shot of this fight (cs2-round-facts.ts shotFact). */
  firstShot?: import('./cs2-round-facts').Cs2FirstShot
  /** Deaths only: flash left on the player at death ({seconds: 0} = measured, not blind). */
  blind?: import('./cs2-round-facts').Cs2BlindFact
  /** Deaths only: a teammate killed the killer within the game's trade window (CS2 5 s). */
  traded?: boolean
}

/** Per-round plant coords kept in uploaded match_data (survives matchDetails strip). */
export interface RoundPlantSnapshot {
  round: number
  site: string | null
  plantLocation?: { x: number; y: number }
  planterPuuid?: string
}

/** Spike planted event — includes site (A/B/C) and who planted */
export interface SpikePlantedEvent extends GameEvent {
  EventName: 'SpikePlanted'
  planter: string
  planterPuuid?: string
  site: string
  round?: number
  /** Riot world coordinates of the spike plant. */
  plantLocation?: { x: number; y: number }
  /** Ms since match gameplay start (for VOD seek). */
  gameTimeMs?: number
  videoOffsetMs?: number
}

/** Spike defused event — who defused */
export interface SpikeDefusedEvent extends GameEvent {
  EventName: 'SpikeDefused'
  defuser: string
  defuserPuuid?: string
  round?: number
  gameTimeMs?: number
  videoOffsetMs?: number
}

/** Spike detonated event */
export interface SpikeDetonatedEvent extends GameEvent {
  EventName: 'SpikeDetonated'
  round?: number
  gameTimeMs?: number
  videoOffsetMs?: number
}

/** Non kill/death match objective (LoL: dragon, baron, herald, tower, inhibitor, ace, multikill). */
export type ObjectiveKind =
  | 'dragon'
  | 'baron'
  | 'herald'
  | 'tower'
  | 'inhibitor'
  | 'ace'
  | 'multikill'

/** A neutral/structure objective or team highlight — currently sourced from the LoL live client. */
export interface ObjectiveEvent extends GameEvent {
  kind: ObjectiveKind
  /** Champion/summoner who secured it — 'You' when it's the local player. */
  killerName?: string
  /** Team that benefited ('ORDER' | 'CHAOS') when the live client reports it. */
  team?: string | null
  /** Subtype detail (dragon element, multikill size, structure code). */
  detail?: string | null
  /** True when the objective was stolen (smited from the enemy). */
  stolen?: boolean
  /** Milliseconds since Riot's in-game clock zero. */
  timeSinceGameStartMillis?: number
  /** Offset from recording start in ms — use this to seek the VOD to the objective. */
  videoOffsetMs?: number
}

/** First blood event */
export interface FirstBloodEvent extends GameEvent {
  EventName: 'FirstBlood'
  killerName: string
  victimName: string
  killerPuuid?: string
  victimPuuid?: string
  /** 0-indexed round (R1 = 0) */
  round?: number
  /** Milliseconds since game start — same clock as kill events */
  timeSinceGameStartMillis?: number
  /** Offset from recording start in ms — use this to seek video to first blood */
  videoOffsetMs?: number
}

/** Ability state for a single ability slot */
export interface AbilityState {
  displayName: string
  charges: number | null
  /** For ultimates: current ult points */
  currentPoints?: number | null
  /** For ultimates: points needed to charge ult */
  maxPoints?: number | null
}

/** Snapshot of all abilities at a given moment */
export interface PlayerAbilities {
  ability1: AbilityState | null
  ability2: AbilityState | null
  grenade: AbilityState | null
  signature: AbilityState | null
  ultimate: AbilityState | null
}

/** Snapshot of the local player's stats at a specific round boundary */
export interface RoundPlayerStats {
  kills: number
  deaths: number
  assists: number
  score: number
}

/** Summary of a single completed round */
export interface RoundSummary {
  roundNumber: number
  /** The team that won — "ORDER" or "CHAOS", or null if unknown */
  winningTeam: string | null
  /** How the round ended: Elimination, BombDefused, BombDetonated, etc. */
  ceremony: string | null
  /** Null when the source does not supply a round-end timestamp. */
  endTime: number | null
  /** Player's stats for this round (not cumulative). */
  playerStats: RoundPlayerStats | null
  /** Was the spike planted this round? */
  spikePlanted: boolean
  /** Which site was the spike planted on */
  spikeSite: string | null
  /** Who planted the spike */
  spikePlanter: string | null
  spikePlanterPuuid?: string | null
  /** Was the spike defused? */
  spikeDefused: boolean
  /** Who defused the spike */
  spikeDefuser: string | null
  spikeDefuserPuuid?: string | null
  /** Did the spike detonate? */
  spikeDetonated: boolean
  /** Player's economy (credits) at round end */
  playerGold: number | null
  /** Player's ability states captured at round end */
  playerAbilities: PlayerAbilities | null
  /** Did the player get first blood this round? */
  playerGotFirstBlood: boolean
  /** Was the player the first blood victim? */
  playerWasFirstBlood: boolean
  /** Credits spent on loadout at round start */
  playerSpent: number | null
  /** Total loadout value at round start */
  playerLoadoutValue: number | null
  /** Weapon carried this round (resolved display name) */
  playerWeapon: string | null
  /** Armor type this round (e.g. "Light Shields", "Heavy Shields") */
  playerArmor: string | null
  /** Total damage dealt by the player this round (from Riot roundResults.playerStats.damage) */
  playerDamageDealt: number | null
  /** CS2 demo facts (cs2-round-facts.ts). Absent = unmeasured. */
  side?: 'CT' | 'T'
  pistolRound?: true
  /** current_equip_value at freeze end: the player's, team sum, enemy sum. */
  equipment?: { you: number; team: number; enemy: number }
  /** balance (money not spent) at freeze end. */
  money?: { you: number; team: number; enemy: number }
  lastAliveVs?: number
  lastAliveAfterPlant?: true
  /** Team grenades thrown in the 5 s before an opening duel the player was in. */
  openingUtility?: Record<string, number>
}

/** Per-player stats snapshot for the full team — captured at match end */
export interface TeamPlayerSnapshot {
  /** Recorded League identity; Live Client does not provide PUUIDs. */
  isLocalPlayer?: boolean
  creepScore?: number | null
  /** League damage dealt to champions, from Match-V5 totalDamageDealtToChampions. */
  damageDealt?: number | null
  /** League total damage taken, from Match-V5 totalDamageTaken. */
  damageTaken?: number | null
  visionScore?: number | null
  summonerName: string | null
  displayLabel?: string
  nameSource?: 'match_record' | 'current_account' | 'unavailable'
  agent: string | null
  team: string
  kills: number
  deaths: number
  assists: number
  /** Average combat score (ACS) for the match */
  score: number | null
  totalCombatScore?: number | null
  scoreKind?: 'average_combat_score' | 'total_score'
  level: number
  /** Player's PUUID — used for "you" identification in renderer */
  puuid: string | null
  /** Valorant competitive tier number (0 = Unranked … 27 = Radiant) */
  competitiveTier: number
  /** Human-readable rank string e.g. "Gold 2", "Immortal 1", "Radiant" */
  competitiveTierName: string
  /** Ability cast counts from match details */
  abilityCasts: {
    grenade: number   // C slot
    ability1: number  // Q slot
    ability2: number  // E slot (signature)
    ultimate: number  // X slot
  } | null
}

/** Final match stats for the local player, captured at match end */
export interface FinalPlayerStats {
  kills: number
  deaths: number
  assists: number
  /** Average combat score (ACS) for the match */
  score: number | null
  totalCombatScore?: number | null
  scoreKind?: 'average_combat_score' | 'total_score'
  /** Riot display name (gameName#tagLine) */
  summonerName: string | null
  /** Agent played */
  agent: string | null
  team: string | null
  level: number
  /** Headshot percentage across the match (0–100, one decimal place) */
  headshotPct: number | null
  /** Average damage per round across the match */
  adr: number | null
  /** Player's Riot account level */
  accountLevel: number | null
  /** LoL creep score (CS) from Live Client — null when unknown */
  creepScore?: number | null
  /** Match-V5 CS per minute when enriched */
  cs_per_min?: number | null
  /** Match-V5 vision score when enriched */
  visionScore?: number | null
  vision_score?: number | null
  cs?: number | null
  /** Deadlock: net worth at match end from the replay review (Valve's number) — null when unknown */
  endSouls?: number | null
}

/** Round score snapshot captured from presence polling */
export interface RoundScore {
  allyScore: number
  enemyScore: number
  /** Epoch ms when this score was detected */
  detectedAt: number
}

/** Final match score (rounds won per team). */
export interface DerivedMatchScore {
  allyScore: number
  enemyScore: number
}

/** Lockfile credentials from Riot Client */
export interface LockfileData {
  port: number
  password: string
}

/** Presence-derived session state */
export interface SessionState {
  sessionLoopState: 'MENUS' | 'PREGAME' | 'INGAME' | string
  queueId: string | null
  matchMap: string | null
  allyScore: number
  enemyScore: number
  /** True when the client is playing back a replay rather than a live match */
  isReplay: boolean
}

/** Full enriched match data — superset of MatchTimeline */
export interface MatchData {
  /** CS2 demo target corroborated by this recording’s captured GSI owner. */
  playerSteamId?: string
  /** Measured CS2 demo statistics; null fields mean unavailable, never inferred. */
  match_stats?: import('./cs2-match-stats').Cs2MatchStats | null
  /** CS2: the player's flashes from flash_duration samples (cs2-round-facts.ts). */
  playerFlashes?: import('./cs2-round-facts').Cs2PlayerFlashes
  /** CS2 kills / deaths / rounds seen live via GSI (no demo). Never counts as rich match data. */
  cs2Live?: import('./cs2-gsi-timeline').Cs2LiveSummary | null
  /**
   * Deadlock: kill rows came from the live console log, not a parsed replay/demo.
   * Live-only kill rows never unlock a demo review (hasDemoKillRows).
   */
  killRowsSource?: 'live_log'
  lolLocalReview?: LolLocalReview | null
  /** League client identity captured with this recording, independent of linked accounts. */
  lolAccount?: import('./lol-account-identity').LolAccountIdentity | null
  game: string

  // Identity
  /** Riot match UUID — from WebSocket ares-match-details event */
  matchId: string | null
  /** Player's PUUID */
  puuid: string | null
  /** Region for Riot PvP API (e.g. 'eu', 'na', 'ap') */
  region: string | null
  /** Raw Riot queue ID (e.g. 'competitive', 'swiftplay') */
  queueId: string | null

  // Match context
  map: string | null
  agent: string | null
  /** Normalised queue string (e.g. 'COMPETITIVE', 'SWIFTPLAY') */
  gameMode: string | null
  /** Player's Riot display name (gameName) */
  playerName: string | null
  /** Player's Riot tag (tagLine) */
  playerTag: string | null

  // Timing (critical for video frame mapping)
  /** Epoch ms when presence transitioned to INGAME (= loading screen start) */
  matchStartTime: number | null
  /**
   * Epoch ms when the overlay poll first sees INGAME after recording starts.
   * Used only as a fallback load-skew hint when matchStartTime is unavailable —
   * not the primary input for video offset math (poll can fire seconds late).
   */
  gameplayStartTime: number | null
  /** Epoch ms when recorder.start() was called */
  recordingStartTime: number
  /** Measured media duration from the file used for upload, not wall-clock match length. */
  recordingDurationMs?: number
  /**
   * User- or auto-tuned ms added to the computed recording offset (negative = seek earlier).
   * Persisted so VOD review and uploads stay aligned after manual sync nudges.
   */
  videoSyncOffsetMs?: number
  /**
   * Recording offset measured from the in-game round timer (ms from recording start to game-clock
   * zero). When set it replaces the loading-time estimate; manual sync nudges still apply on top.
   */
  roundTimerOffsetMs?: number
  /** Riot matchInfo.completionState ("Completed", "Surrendered", …); null when not reported. */
  completionState?: string | null
  roundTimerEvidence?: TimerOffsetEvidence
  /** Why the last round-timer read fell back to the estimate; cleared once a read succeeds. */
  roundTimerFailure?: TimerSyncFailure
  videoOffsetProvenance?: VideoOffsetProvenance
  /**
   * CS2: measured position in the recording of demo time zero (the first round_start), from GSI
   * live events (cs2-demo-video-sync). When set it replaces the match-start estimate, which is
   * taken during warmup; manual sync nudges still apply on top.
   */
  cs2DemoVideoShiftMs?: number
  /**
   * Total ms cut from the start of the recording file by VOD trims. recordingStartTime is the
   * epoch of the current file's first frame; recordingStartTime - vodTrimStartMs is when the
   * recorder actually started, which the loading-time estimates are based on.
   */
  vodTrimStartMs?: number
  cs2DemoSyncEvidence?: { pairs: number; livePoints: number }

  // Round score progression from presence polling
  roundScores: RoundScore[]
  /** Authoritative final score derived from roundSummaries (preferred over roundScores). */
  finalScore?: DerivedMatchScore | null

  // Events (populated from Riot MatchDetails API post-match)
  events: GameEvent[]
  killEvents: KillEvent[]
  /** True only after exact comparison with every saved Riot round/player kill list. */
  killEventsComplete?: boolean
  playerKills: KillEvent[]
  playerDeaths: KillEvent[]
  spikePlants: SpikePlantedEvent[]
  spikeDefuses: SpikeDefusedEvent[]
  spikeDetonations: SpikeDetonatedEvent[]
  /** Slim plant coords preserved on upload when raw matchDetails is stripped. */
  roundPlants?: RoundPlantSnapshot[]
  firstBloods: FirstBloodEvent[]
  /** Neutral/structure objectives + team highlights (LoL live client). */
  objectiveEvents?: ObjectiveEvent[]
  roundSummaries: RoundSummary[]
  finalStats: FinalPlayerStats | null
  teamSnapshot: TeamPlayerSnapshot[]

  /** Raw Riot MatchDetails API response — full fidelity data for AI coaching */
  matchDetails: Record<string, unknown> | null

  /** Minimap events + death patterns for AI and post-game UI. */
  spatialSummary?: import('./spatial/types').MatchSpatialSummary

  /** Timestamp manifest for moment-pipeline vision coaching (desktop). */
  duelMoments?: import('./moment-picker').DuelMomentManifest[]

  startTime: number
  endTime: number | null

  /** LoL: local player won the match when known from Live Client GameEnd */
  win?: boolean | null
  /** LoL: win/loss label when known from Live Client GameEnd */
  matchResult?: 'win' | 'loss' | null
  /** LoL: Match-V5 team position (e.g. MIDDLE) */
  role?: string | null
  teamPosition?: string | null
  lane?: string | null
  champion?: string | null
  cs?: number | null
  cs_per_min?: number | null
  vision_score?: number | null
  /** LoL: desktop Match-V5 enrich outcome */
  lolEnrichStatus?: 'fetched' | 'fetch_failed' | 'no_match_id' | 'no_auth'
}

/** @deprecated Use MatchData instead — kept for backwards compatibility */
export interface MatchTimeline {
  game: string
  map: string | null
  agent: string | null
  events: GameEvent[]
  startTime: number
  endTime: number | null
}
