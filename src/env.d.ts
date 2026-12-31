/// <reference types="vite/client" />

declare global {
  const __APP_VERSION__: string
}

export interface TrainingScenarioStats {
  comparison?: { difficulty: string; duration_seconds: number; scoring_version: number } | null
  best_score: number | null
  trend: number | null
  sessions: Array<{
    id: number
    duration_seconds: number
    metadata?: Record<string, unknown>
    scenario: string
    score: number
    accuracy_pct: number
    avg_reaction_ms: number
    consistency_score: number
    targets_hit: number
    targets_missed: number
    completed_at: string
  }>
}

export interface TrainingBenchmark {
  [scenario: string]: {
    comparison?: { difficulty: string; duration_seconds: number; scoring_version: number } | null
    user_best: number | null
    user_avg: number | null
    global_avg: number | null
    global_best: number | null
    percentile: number | null
    label: string | null
    peers: number
    global_rank: number | null
    total_ranked: number
  }
}

/** What a cloud save does before uploading (recordings:save-to-cloud-plan). */
export interface SaveToCloudPlan {
  sizeBytes: number
  step: 'none' | 'remux' | 'compress'
  uploadBytes: number | null
}

export type SaveToCloudResult =
  | { ok: true; archiveId: string; alreadySaved?: boolean }
  | {
      ok: false
      error: string
      title?: string
      hint?: string | null
      failureCode?: string
    }

/** Launch that a trainer result / session-ended belongs to (sent by main as the 2nd arg of `trainer:session-result`). */
export interface TrainerLaunchInfo {
  distances_m?: [number, number]
  launchId: number
  game?: string
  scenario: string
  duration_seconds: number
  difficulty: 'easy' | 'medium' | 'hard' | 'pro'
  user_drill_id?: number
  context?: { weakness?: string; score?: number; user_rank?: string }
  /** The trainer stays open on its end card after this run's result (R again, N next drill, Esc back to UpForge). */
  keep_open?: boolean
  /** A run the trainer started itself from its end card (R), also sent as `trainer:run-started`: the launch it repeats. */
  repeat_of?: number
  /** `rerun_this_death` only: the angle pack it played. */
  angle_pack?: Record<string, unknown>
}

/** `trainer:next-drill`: the player pressed N on the trainer's end card; the app launches the next drill. */
export interface TrainerNextDrillRequest {
  launchId: number
  scenario: string | null
  next: string | null
}

/** game_started / match_started: UpForge closed the trainer because a game opened or a match began. */
export type TrainerEndReason =
  | 'completed' | 'user_exit' | 'unknown_scenario' | 'invalid_config' | 'error' | 'crashed' | 'launch_failed'
  | 'game_started' | 'match_started'

/** `trainer:session-ended` payload: exactly one per launch. */
export interface TrainerSessionEnded {
  launchId: number
  reason: TrainerEndReason
  scenario: string | null
  message?: string
  exitCode?: number | null
}

export interface TrainerLeaderboardEntry {
  rank: number
  user_id: number
  name: string
  tag: string | null
  /** Latest Valorant snapshot of that player (API sends both; null when none). */
  player_card_id?: string | null
  current_rank?: string | null
  score: number
  accuracy_pct: number
  avg_reaction_ms: number
  is_current_user?: boolean
}


export interface TrainingHistory {
  total: number
  sessions: Array<{
    id: number
    duration_seconds: number
    metadata?: Record<string, unknown>
    scenario: string
    score: number
    accuracy_pct: number
    avg_reaction_ms: number
    consistency_score: number
    targets_hit: number
    targets_missed: number
    completed_at: string
  }>
  by_scenario: Record<string, TrainingScenarioStats>
  /** Counted from every run in the player's time zone (newer API); absent on older APIs and old caches. */
  activity?: import('./lib/trainer-achievements').TrainingActivity
}

export interface SharedTrainingPlanStep {
  distances_m?: [number, number]
  phase: 'warmup' | 'focus' | 'cooldown'
  phase_label: string
  scenario: string
  scenario_label: string
  difficulty: 'easy' | 'medium' | 'hard' | 'pro'
  duration_seconds: number
  category: string
  reason: string
  user_drill_id: number | null
}

export interface SharedTrainingPlan {
  version: 1
  source: { type: 'starter' | 'vod_drill'; drill_id: number | null }
  focus: { scenario: string; label: string; category: string; reason: string }
  total_duration_seconds: number
  steps: SharedTrainingPlanStep[]
}

export interface CoachingDrill {
  id: number
  /** Game the drill is for (valorant / cs2 / deadlock / lol). Older APIs omit it. */
  game?: string | null
  category: string
  title: string
  description?: string | null
  instructions: string | null
  success_metric: string | null
  practice_mode: string | null
  trainer_scenario?: string | null
  trainer_difficulty?: string | null
  trainer_duration_seconds?: number | null
  baseline_score: number
  target_score: number
  status: string
  attempt_count?: number
  godot_config?: {
    distances_m?: [number, number]
    scenario?: string
    difficulty?: string
    duration_seconds?: number
  } | null
  /** 'vod' or 'match_stats' (coach drills from repeated match-stat problems). Absent on older APIs. */
  source?: import('./lib/coaching-drill-stat').CoachingDrillSource | null
  source_analysis_id?: number | null
  moment_matches?: number | null
  /** Coach's reason, quoting the player's own numbers (match_stats drills). */
  why?: string | null
  stat?: import('./lib/coaching-drill-stat').CoachingDrillStat | null
  beta?: boolean
  /** Set only by match evidence on newer APIs (`verified_by`: match_stats | video_score; null = older record). */
  verified_at?: string | null
  verified_by?: string | null
  /** Practice target hit in the trainer; the drill stays active until matches decide it. Newer APIs only. */
  practice_passed_at?: string | null
  practice_passed_score?: number | null
  /** Expired rows (`status: 'expired'`, API card #836): when, and why (no_attempt | replaced). Newer APIs only. */
  expired_at?: string | null
  expired_reason?: string | null
}

/** Settings › Advanced diagnostics capture (electron/main/game-data-capture.ts). */
export interface GameDataCaptureStatus {
  armed: boolean
  armedByEnv: boolean
  dir: string
  active: { game: 'cs2' | 'deadlock'; matchStartedAt: number; bytesWritten: number; updates: number } | null
  last: {
    game: 'cs2' | 'deadlock'
    matchStartedAt: number
    endedAt: number | null
    stopReason: string | null
    bytesWritten: number
    files: string[]
    updates: number
    deadlock?: { consoleLogHint: string | null; metadataSaved: boolean }
  } | null
  cs2NeedsRestart?: boolean
}

export type PrimaryGame = 'valorant' | 'cs2' | 'deadlock' | 'lol'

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
  deaths?: boolean
  /** League objective clips (Baron, Dragon, Herald, towers), capped per match. */
  objectives?: boolean
}

export interface AppSettings {
  /** Active game context — drives dashboard, settings sections, and web links. */
  primaryGame: PrimaryGame
  /** Coaching (1080p30, everyone) or creator (Pro: 1080p60 or 720p30) recording preset. */
  recordingPreset: 'coaching' | 'creator'
  recordingQuality: '720p' | '1080p'
  /** Lighter recording (720p30) for slower PCs — coaching only. */
  recordingLight: boolean
  recordingBitrate: number
  recordingFps: 24 | 30 | 60
  audioEnabled: boolean
  /** Opt-in: record game sound only, without mic / voice chat (off = OBS sound unchanged). */
  gameSoundOnly: boolean
  /** Custom storage root; legacy default paths are resolved by the main process. */
  savePath: string
  /** Actual recordings folder for the current profile under the selected storage root. */
  effectiveSavePath?: string
  recordingPathWarning?: string | null
  launchOnStartup: boolean
  launchOnStartupPromptAnswered?: boolean
  autoDelete: boolean
  /**
   * Legacy Valorant mode list (synced with recordedModesByGame.valorant).
   * Empty array means record nothing for Valorant.
   */
  recordedModes: string[]
  /** Per-game modes to record. Empty array for a game means record nothing for that game. */
  recordedModesByGame: {
    valorant: string[]
    lol: string[]
    cs2: string[]
    deadlock: string[]
  }
  autoAnalyse: boolean
  autoAnalysePromptAnswered?: boolean
  firstRun: boolean
  onboardingComplete?: boolean
  onboardingRecordingVerified?: boolean
  onboardingCampaignSyncPending?: boolean
  lastSkippedMatch?: { game: string; message: string; at: number } | null
  onboardingMatchMission?: {
    active: boolean
    game: PrimaryGame
    startedAt: number
    previousValorantModes?: string[]
    previousAutoAnalyse?: boolean
    previousFullMatchRecording?: boolean
    adminTest?: boolean
    bonusClaimedJobId?: string
    captureConfirmedAt?: number
    captureRetryCount?: number
  } | null
  /** Which monitor to capture. 'auto' detects from game window; numbers are 0-based display index. */
  captureMonitor: 'auto' | number
  /** Process names to auto-kill when a game is detected starting */
  pregameKillList: string[]
  /** Auto-delete clips older than this many days (0 = disabled) */
  clipRetentionDays: number
  /** Auto-delete routine kill clips after N days (0 = off). Favorites and highlight triggers kept. */
  clipKillRetentionDays: number
  /** Which auto-extracted highlight clip types to keep. Manual hotkey clips are always saved. */
  clipCapture: ClipCaptureSettings
  /** Show the UpForge logo on shareable clips (Pro can turn it off; free always on). */
  showClipWatermark?: boolean
  /** Auto-delete local-only match recordings after this many days (0 = disabled) */
  recordingRetentionDays: number
  /** Local match recordings cap in GB (10–200, default 40). */
  recordingStorageCapGb: number
  /** When false, only replay-buffer highlight clips are saved (no full-match VOD). */
  fullMatchRecording: boolean
  /** Opt-in: queues not recorded in full still get a clips-only session (clip hotkey works). */
  clipsInOtherModes?: boolean
  /** Clips-only sessions: auto-save clips on kills / round ends (off = clip hotkey only) */
  liveAutoClips?: boolean
  /** Play a sound when a notification fires */
  notificationSound: boolean
  /** Show match status in Discord Rich Presence */
  discordRichPresence: boolean
  /** Switch the game tab when a game starts and nothing is recording (default on) */
  autoSwitchGameTab: boolean
  /** Offer a short trainer warm-up when a shooter opens (default on) */
  warmupPrompt: boolean
  /** Rank Up Challenge: a quiet notification when a weekly check-in opens (default on) */
  rankUpReminders?: boolean
  /** In-game hotkey feedback: notifications (default), overlay, or both */
  inGameFeedback: 'notifications' | 'overlay' | 'all'
  /** Auto-open the results page in the browser when analysis completes */
  autoOpenBrowser: boolean
  /** Opt-in: anonymised use of cloud-archived VODs for model training (separate from storage). */
  /** Versioned proof of an explicit auto-analysis choice. */
  autoAnalyseConsentVersion: 1
  /** Last detected hardware encoder — cached to skip detection on next launch */
  cachedEncoder: string | null
  /** Whether ddagrab was available last launch */
  cachedUseDdagrab: boolean | null
  /** Developer / admin mode — unlocked by tapping version 5× in Settings */
  devModeEnabled: boolean
  /** Download VALORANT replays after each match and upload them for replay-based coaching */
  valorantReplayUpload?: boolean
  /** Also sync Unrated and Swiftplay replays (default off) */
  valorantReplayOtherModes?: boolean
  /** Set to true once the first-run onboarding wizard has been completed */
  onboardingComplete?: boolean
  /** Older builds: one PC-wide list of unlocked achievement IDs → ISO dates (taken over by the first account) */
  achievements?: Record<string, string>
  /** Unlocked achievement IDs → ISO dates, per signed-in user id */
  achievementsByUser?: Record<string, Record<string, string>>
  /** OBS WebSocket recording — required for match capture */
  obsEnabled: boolean
  /** OBS WebSocket host */
  obsHost: string
  /** OBS WebSocket port */
  obsPort: number
  /** OBS WebSocket password */
  obsPassword: string
  /** Replay buffer length in seconds */
  obsReplayBufferSeconds: number
  /** Keep active OBS scene when recording starts (for stream layouts with face cam) */
  obsPreserveActiveScene: boolean
  /** Streamer mode: record the live OBS scene with the player's own settings while streaming */
  obsStreamerMode?: boolean
  /** Black/frozen capture: switch OBS to Windows Graphics Capture automatically (off = notice only) */
  obsAutoCaptureFix?: boolean
  /** Stable identity of the UpForge-created gameplay scene, scoped to its OBS collection. */
  obsGameplayScene?: {
    collectionName: string | null
    sceneName: string
    sceneUuid: string | null
  }
  /** OBS-owned, non-gameplay files that orphan recovery must not import as matches. */
  obsNonMatchRecordingPaths?: string[]
  /** One-time migration: force UpForge scene switch default (v2). */
  obsPreserveSceneDefaultV2?: boolean
  /** Milliseconds to wait for OBS outputActive after StartRecord (1–15000, default 5000). */
  obsRecordVerifyMs?: number
  /** ISO timestamp when OBS preflight last passed. */
  obsSetupPassedAt?: string
  /** True when OBS scene/capture preflight last passed. */
  obsPreflightPassed?: boolean
  /** Override path for CS2 demo directory (undefined = auto-detect via Steam) */
  cs2DemoDir?: string
  cs2SteamName?: string
  /** Mouse & trainer sensitivity settings */
  trainerMouse: {
    dpi: number
    game: import('./lib/trainer-games').TrainerGame
    /** The current game's sensitivity and FOV; each game's own are kept in `perGame`. */
    sensitivity: number
    fov: number
    rawInput: boolean
    pollingRate: 125 | 250 | 500 | 1000 | 2000 | 4000
    movementSpeed: number
    trainerVolume: number
    scopedMultiplier: number
    perGame: import('./lib/trainer-games').TrainerAimByGame
    windowMode: import('./lib/trainer-display').TrainerWindowMode
    vsync: boolean
    /** 0 = no cap. */
    maxFps: number
    /** Colour of targets and enemy heads (trainers 1.14.0 and later). */
    targetPalette: import('./lib/trainer-display').TrainerTargetPalette
  }
  /** Crosshair appearance for the aim trainer */
  crosshairSettings: {
    version: number     // 2: sizes in screen px, both offsets from the centre (src/lib/crosshair.ts)
    colorIndex: number
    customColor: string
    dotShow: boolean
    dotSize: number     // square dot width, 1–6 px
    dotOpacity: number
    innerShow: boolean
    innerThickness: number
    innerLength: number
    innerOffset: number
    innerOpacity: number
    outerShow: boolean
    outerThickness: number
    outerLength: number
    outerOffset: number
    outerOpacity: number
    shadowShow: boolean  // the outline
    outlineThickness: number
    outlineOpacity: number
  }
  /** Rolling RPG-style skill scores (desktop, updated after each analysis) */
  skillProfile?: import('./lib/skill-profile').SkillProfileSnapshot | null
  skillProfilePrevious?: import('./lib/skill-profile').SkillProfileSnapshot | null
  lastInsight?: { text: string; score: number; agent: string | null; analysisId: number | null; date: string; /** Missing on entries saved before 3.2.4 (all Valorant). */ game?: string } | null
}

/** A recording the "Free up space" list offers (storage:free-up-candidates). */
export interface FreeUpCandidate {
  id: string
  game: string
  map: string | null
  agent: string | null
  recordedAt: number
  bytes: number
  inCloud: boolean
}

export interface PendingRecording {
  id: string
  path: string
  game: string
  map: string | null
  agent: string | null
  gameMode: string
  recordedAt: number
  analysed: boolean
  jobId?: string
  analysisId?: number
  archiveId?: string
  cloudArchived?: boolean
  fileSizeBytes?: number
  pipelineStatus?: 'pending' | 'uploading' | 'analysing'
  uploadProgress?: number
  analysisProgress?: number
  analysisStep?: string | null
  lastAnalysisError?: string | null
  lastAnalysisErrorHint?: string | null
  lastFailureCode?: string | null
  lastAnalysisCreditRefunded?: boolean
  lastAnalysisFailureDiagnostics?: Record<string, unknown> | null
  pipelineDeferReason?: 'recording' | null
  pipelineArchiveOnly?: boolean
  /** Cloud save stage while it runs (compressing first, then uploading). */
  archiveStage?: 'preparing' | 'uploading'
  archiveProgress?: number | null
  clipsOnly?: boolean
  clipOnlyReason?: 'clips_only_mode' | 'no_recording' | 'demo_import'
  clipCount?: number
  matchId?: string | null
  onboardingBonus?: boolean
  onboardingAdminTest?: boolean
  /** Automatic Riot stats polling was paused after local footage deletion. */
  matchStatsSyncPaused?: boolean
  /** Deadlock cloud replay review the user started for this recording. */
  deadlockReviewJobId?: string
  /** Session-only, read-only archive mounted from the production API for developer testing. */
  productionFixture?: {
    source: 'production_archive'
    readOnly: true
    analysisState: 'not_analysed' | 'queued' | 'analysing' | 'failed' | 'analysed'
    missingFields: string[]
  }
  /** The warned auto-delete removed this recording's video; the match row and its stats are kept. */
  footageExpiredAt?: number
  /** Present on recordings:get — file still on disk. */
  hasLocalFile?: boolean
  /** Present on recordings:get — full VOD uploaded to S3. */
  cloudUploaded?: boolean
  /** Present on recordings:get / list-all — when auto-delete removes this local-only recording (warned first), else null. */
  localExpiresAt?: number | null
  analysisReadiness?: {
    ready: boolean
    state: 'ready' | 'syncing' | 'waiting_match_data' | 'no_deaths' | 'unavailable' | 'file_missing' | 'finalizing' | 'mode_unsupported' | 'file_unreadable' | 'remake'
    message: string
    duelMomentCount: number
  }
  timeline?: {
    playerName?: string | null
    agent?: string | null
    puuid?: string | null
    playerKills?: Array<{ killerName: string; victimName: string; weapon?: string; videoOffsetMs?: number; round?: number }>
    playerDeaths?: Array<{ killerName: string; victimName: string; weapon?: string; videoOffsetMs?: number; round?: number }>
    roundSummaries?: Array<{ roundNumber: number; winningTeam?: string | null }>
    teamSnapshot?: Array<{ puuid?: string | null; agent?: string | null }>
    finalStats?: {
      kills: number
      deaths: number
      assists: number
      score: number | null
      headshotPct: number | null
      won?: boolean
      agent?: string | null
    } | null
    finalScore?: { allyScore: number; enemyScore: number } | null
    roundScores?: Array<{ allyScore: number; enemyScore: number }>
  } | null
}

export interface ProductionArchiveSummary {
  archive_id: string
  analysis_state: 'not_analysed' | 'queued' | 'analysing' | 'failed' | 'analysed'
  analysis_id: number | null
  analysis_job_id: string | null
  game: string
  map: string | null
  agent: string | null
  game_mode: string | null
  match_id: string | null
  file_size_bytes: number | null
  archived_at: string | null
  retention_expires_at: string | null
  has_match_data: boolean
}

/** Valorant rank read from the Riot client (see electron/main/valorant-mmr.ts). */
export interface ValorantRankLive {
  puuid: string
  tier: number
  tierName: string
  rr: number | null
  lastChange: number | null
  seasonId: string | null
  placementsLeft: number | null
  state: 'ranked' | 'placements' | 'unranked'
  lastMatchId: string | null
  fetchedAt: number
  source: 'riot_client'
  /** Rank shields left (0–2) when known for certain, else null. */
  shields?: number | null
}

export interface RecordingTimeline {
  /** Riot/Valve match id when known (League: Match-V5 id such as EUW1_123). */
  matchId?: string | null
  id: string
  jobId?: string | null
  analysisId?: number | null
  archiveId?: string | null
  videoPath: string | null
  /** True when the local file (and remux sibling) is gone from disk. */
  localFileMissing?: boolean
  /** True when a playable local file exists on disk. */
  hasLocalFile?: boolean
  /** Cloud retention of the full video (raw API object; parse with `parseRetention`). Absent on older APIs. */
  cloudRetention?: unknown
  /** True when the VOD was uploaded for analysis or saved to cloud. */
  uploadedToCloud?: boolean
  cloudUploaded?: boolean
  map: string | null
  agent: string | null
  game: string
  gameMode: string
  recordedAt: number
  kills: Array<{ killerName: string; victimName: string; weapon?: string; videoOffsetMs?: number; round?: number; killerPuuid?: string; victimPuuid?: string }>
  deaths: Array<{ killerName: string; victimName: string; weapon?: string; videoOffsetMs?: number; round?: number; killerPuuid?: string; victimPuuid?: string }>
  roundSummaries: Array<{ roundNumber: number; winningTeam: string | null; spikePlanted: boolean; spikeDefused: boolean }>
  finalStats: { kills: number; deaths: number; assists: number; won?: boolean } | null
  /** CS2: kills/deaths/rounds are from live GSI (no demo yet) — approximate times, no victims. */
  cs2LiveOnly?: boolean
  teamSnapshot: Array<{
    summonerName: string
    agent: string | null
    team: string
    kills: number
    deaths: number
    assists: number
    score: number
    level: number
    puuid: string | null
    competitiveTier: number
    competitiveTierName: string
    abilityCasts: { grenade: number; ability1: number; ability2: number; ultimate: number } | null
  }>
  spatialSummary?: import('./lib/spatial-types').MatchSpatialSummary | null
  duelMoments?: import('./lib/duel-moments').DuelMomentManifest[]
  videoSyncOffsetMs?: number
}

export interface ValorantStats {
  player_tag: string | null
  current_rank: string | null
  peak_rank: string | null
  rr: number | null
  elo: number | null
  last_rr_change: number | null
  leaderboard_rank: number | null
  peak_season: string | null
  account_level: number | null
  seasonal_history: unknown[] | null
  kd_ratio: number | null
  win_rate: number | null
  avg_combat_score: number | null
  headshot_percentage: number | null
  most_played_agent: string | null
  most_played_map: string | null
  player_card_id: string | null
  last_updated: string | null
}

export interface ForgeRankInfo {
  level: number
  tier: number
  tier_name: string
  sub_rank: number
  sub_rank_label: string
  rank_name: string
  xp: number
  xp_for_level: number
  xp_for_next: number | null
  xp_progress: number
  xp_needed: number | null
  progress_pct: number
  prestige_stars: number
  can_prestige: boolean
  is_max_level: boolean
  prestige_xp: number
}

/** GET /api/coach/roster/students/{id}: one student on the coach's roster. */
export interface RosterStudentDetail {
  student: { id: number; name: string; riot_name?: string | null; riot_tag?: string | null }
  membership_tier: 'free' | 'paid' | null
  joined_at: string | null
  reviews_this_month: number
  reviews_per_month_limit: number
  resets_at: string
  reviews: Array<{
    id: number
    status: string
    requested_at: string | null
    completed_at: string | null
    annotation_count: number
    student_question: string | null
    analysis_id: number | null
    analysis: (import('./lib/roster-match-display').RosterMatchVisual & { id: number }) | null
  }>
}

export interface ProfileData {
  user: {
    id: number
    name: string
    email: string
    tier: string
    is_admin: boolean
    stripe_subscription_status?: string | null
    riot_name: string | null
    riot_tag: string | null
    riot_region: string | null
    lol_riot_name?: string | null
    lol_riot_tag?: string | null
    lol_platform?: string | null
    deadlock_account_id?: number | null
    discord_username: string | null
    analysis_stats: {
      purchased?: number
      total: number
      limit: number | null
      subscription_ends_at?: string | null
      /** When the monthly allowance refills (ISO). */
      reset_at?: string | null
    }
    archive_stats?: {
      count?: number
      limit?: number | null
      remaining?: number | null
      retention_days: number | null
      storage_bytes_used: number
      /** API sends these names; count/limit/remaining are older ones. */
      archived_count?: number
      archived_limit?: number | null
      archived_remaining?: number | null
      /** How long Plus really keeps cloud videos (server config). Missing on older APIs. */
      plus_retention?: {
        tier?: string
        name?: string
        keep_days: number | null
        keeps_while_subscribed: boolean
      }
    }
    forge_rank?: ForgeRankInfo
  }
  latest_stats: ValorantStats | null
}

/** A clip whose file was removed automatically: enough to find the moment again. */
export type ExpiredClip = Pick<ClipRecord,
  | 'id' | 'trigger' | 'game' | 'gameMode' | 'map' | 'agent' | 'matchId' | 'round' | 'momentOffsetMs' | 'clipStartMs'
  | 'durationSeconds' | 'killCount' | 'weapon' | 'title' | 'savedAt' | 'analysisJobId' | 'apiClipId'
  | 'recordingUid' | 'gameTimeMs' | 'roundTimeMs' | 'eventKind' | 'eventRef'
> & { expiredAt: number }

export interface ClipRecord {
  id: string
  /** Path to the extracted clip MP4 on disk */
  path: string
  /** Path to thumbnail JPG on disk, if generated */
  thumbPath: string | null
  /** Vertical 1080x1920 cover JPG on disk (shareable clips from this version on) */
  coverPath?: string | null
  trigger: 'manual' | 'kill' | 'death' | 'objective' | 'ace' | 'multikill' | 'clutch' | 'hotkey'
  map: string | null
  agent: string | null
  durationSeconds: number
  round: number | null
  /** Video offset (ms) of the key moment — used for scout timeline sync */
  momentOffsetMs: number | null
  killCount: number | null
  title: string | null
  savedAt: number
  analysisJobId: string | null
  matchId: string | null
  /** valorant | cs2 | deadlock — omitted on legacy clips (treated as valorant) */
  game?: 'valorant' | 'cs2' | 'deadlock' | null
  gameMode: string | null
  /** Weapon used on the highlighted kill, when known */
  weapon: string | null
  /** Ability slot on the highlighted kill (grenade, ability1, etc.) */
  abilitySlot: string | null
  uploadStatus: 'local' | 'uploading' | 'uploaded' | 'failed'
  apiClipId: number | null
  shareToken: string | null
  shareUrl?: string | null
  shareApiClipId?: number | null
  analysisStatus: 'none' | 'queued' | 'processing' | 'completed' | 'failed'
  verdict: string | null
  suggestion: string | null
  coachingTags: string[]
  overallScore: number | null
  published: boolean
  /** Whether the user has starred/favourited this clip */
  favorited: boolean
  /** Row id of the recording it was cut from (absent on older clips). */
  recordingUid?: string | null
  /** The moment in ms since the match started / since its round started; null when not measured. */
  gameTimeMs?: number | null
  roundTimeMs?: number | null
  /** What the clip shows, and the id of that event in the match data (e.g. `kill:12`). */
  eventKind?: 'kill' | 'death' | 'plant' | 'defuse' | 'objective' | 'other' | null
  eventRef?: string | null
}

export interface AnalysisItem {
  id: number
  /** Deadlock only: ranked · standard · street_brawl · other (game_mode is the 'DEADLOCK' marker). */
  queue?: string | null
  /** When the match was played (API `played_at`); null when unknown. Prefer it over created_at for dates. */
  played_at?: string | null
  /** Riot/Valve match id when the API knows it (League links stats coaching by it). */
  match_id?: string | null
  job_id: string | null
  status: string
  map: string | null
  agent: string | null
  game_mode: string | null
  won: boolean | null
  kills: number | null
  deaths: number | null
  assists: number | null
  kda: number | null
  combat_score: number | null
  /** The AI coach's rating, stored 0–100 (shown as "AI rating 7/10"). */
  overall_score: number | null
  /** Stats-based UpForge score 0–1000 vs players at your rank; null/absent until the API scores it. */
  upforge_score?: number | null
  /** Only on detail endpoints (GET /api/analysis/{id}). */
  upforge_score_breakdown?: import('./lib/upforge-score-breakdown').UpforgeScoreBreakdown | null
  rounds_won: number | null
  rounds_lost: number | null
  hs_pct: number | null
  rank: string | null
  created_at: string
  /** CS2 only — demo upload, FACEIT cloud, or desktop VOD coaching. */
  cs2_source?: 'demo_upload' | 'faceit_api' | 'desktop_vod'
  /** CS2 only — ADR / KAST and where the row's numbers came from (null when not measured). */
  cs2_stats?: { adr: number | null; kast_pct: number | null; source: 'demo' | 'desktop' | 'ai' | null }
}

export interface Cs2AnalysisItem {
  id: number
  job_id: string | null
  status: string
  player_name: string | null
  map: string | null
  rounds_played: number | null
  score: string | null
  kd_ratio: number | null
  /** Coach rating 1–10 (AI). */
  overall_rating: number | null
  /** Stats-based UpForge score 0–1000 (API `upforge_score`); null until scored. */
  upforge_score?: number | null
  kills?: number | null
  deaths?: number | null
  assists?: number | null
  won?: boolean | null
  created_at: string
  completed_at: string | null
  source?: 'demo_upload' | 'faceit_api' | 'desktop_vod'
  unified_id?: string
  /** API 2 Nov 2026+ (absent on older builds). */
  rounds_won?: number | null
  rounds_lost?: number | null
  adr?: number | null
  kast_pct?: number | null
  headshot_pct?: number | null
  /** Where the numbers came from: parsed demo, the desktop's live match data, or the AI review. */
  stats_source?: 'demo' | 'desktop' | 'ai' | null
}

export interface DeadlockAnalysisItem {
  id: number
  job_id: string
  status: string
  hero: string | null
  player_name: string | null
  match_result: string | null
  duration_minutes: number | null
  overall_rating: number | null
  kd_ratio: number | null
  kills: number | null
  deaths: number | null
  assists: number | null
  /** ranked · standard · street_brawl · other, from match metadata (API 9 Nov 2026+); null when unknown. */
  queue?: string | null
  created_at: string
  completed_at: string | null
}

export interface LolMatchSummary {
  match_id: string
  queue_id: number
  champion: string
  role: string
  lane: string
  win: boolean
  /** API 16 Nov 2026+: 'remake' when the game ended early; null when Riot sent no result. Absent on older builds. */
  result?: 'win' | 'loss' | 'remake' | null
  remake?: boolean
  kills: number
  deaths: number
  assists: number
  game_duration_seconds: number
  game_creation: number
  /** API 2 Nov 2026+ (absent on older builds). */
  champion_id?: number | null
  /** `item0..item6` in slot order; 0 = empty; index 6 = trinket. */
  items?: number[]
  /** Data Dragon summoner spell keys (`summoner1Id`, `summoner2Id`). */
  summoner_spells?: number[]
  profile_icon_id?: number | null
}

/** A linked League account (main or alt) from /api/lol-accounts. */
export interface LolLinkedAccount {
  id: number
  riot_name: string
  riot_tag: string
  platform: string
  is_main: boolean
  verified: boolean
}

export interface LolAnalysisItem {
  id: number
  /** Played on a League alt: coached, not counted for focus or trends. */
  is_alt?: boolean
  /** Deaths before 14:00 from the stored timeline; null when no timeline was stored. */
  early_deaths?: number | null
  first_death_sec?: number | null
  job_id: string | null
  match_id: string
  status: string
  readiness_state: string | null
  champion: string | null
  role: string | null
  lane: string | null
  queue_id: number | null
  source: string | null
  created_at: string | null
  completed_at: string | null
}

export interface DeadlockProfileStats {
  current_rank: { name: string; subtier: number | null; image: string | null } | null
  summary: { wins: number; losses: number; win_rate: number; avg_kda: string; total_matches?: number; avg_net_worth?: number; percentiles?: { kda?: number; net_worth?: number } }
  recent_matches: Array<{
    match_id: number
    match_result: number
    hero_name: string
    hero_icon: string | null
    hero_color: number[]
    player_kills: number
    player_deaths: number
    player_assists: number
    net_worth: number
    match_duration_s: number
    start_time?: number
    last_hits?: number
    denies?: number
    ranked_display_badge?: number | null
    hero_id?: number
    /** Hero card / tall portrait art (API 2 Nov 2026+). */
    hero_card?: string | null
    hero_portrait?: string | null
    /** ranked · standard · street_brawl · other (API 8 Nov 2026+); else derived from the raw modes below. */
    queue?: string | null
    game_mode?: number | null
    match_mode?: number | null
    player_team?: number | null
    player_match_outcome?: number | null
  }>
  hero_stats: Array<{
    hero_id: number
    hero_name: string
    hero_icon: string | null
    hero_color: number[]
    matches_played: number
    win_rate: number
    hero_card?: string | null
    hero_portrait?: string | null
  }>
  mmr_history: Array<{ rank: number | null; start_time?: number; match_id?: number }>
  /** The ranked season running now (API 8 Nov 2026+): unix seconds. */
  ranked_season?: { name: string; start_time: number; end_time?: number | null } | null
  meta_insights?: Array<{
    hero_id: number
    hero_name: string
    hero_icon: string | null
    player_win_rate: number
    meta_win_rate: number | null
    delta_vs_meta: number | null
    matches_played: number
    signal: 'outperforming' | 'underperforming' | 'on_par' | null
  }>
  top_meta_heroes?: Array<{
    hero_id: number
    hero_name: string
    hero_icon: string | null
    win_rate: number
    matches: number
  }>
}

declare global {
  interface Window {
    api: {
      firstSessionRecovery: {
        current: () => Promise<import('../electron/main/first-session-recovery').RecoveryTile | null>
        exposed: (id: string) => Promise<void>
        enter: (id: string) => Promise<{ ok: boolean; recordingId?: string }>
        dismiss: (id: string) => Promise<void>
        reportView: (input: { result: string; result_id: string; foreground_ms: number; event_id: string }) => Promise<'accepted' | 'ignored' | 'retry'>
      }
      rankUp: {
        state: () => Promise<import('./lib/rank-up-challenge').RankUpState | null>
        armBenchmark: (kind: import('./lib/rank-up-challenge').BenchmarkKind, scenario: string) => Promise<boolean>
        disarmBenchmark: () => Promise<boolean>
      }
      practiceAppointment: {
        current: () => Promise<import('./lib/practice-appointment').PracticeAppointment | null>
        choose: (id: number) => Promise<{ ok: boolean }>
        change: (id: string, action: 'schedule' | 'skip' | 'stop', data?: import('./lib/practice-appointment').AppointmentSchedule) => Promise<import('./lib/practice-appointment').PracticeAppointment | null>
        boundary: () => Promise<void>
        reportView: (input: { match_id: string; foreground_ms: number; event_id: string }) => Promise<'accepted' | 'retry'>
      }
      workspaceCoach: {
        history: (id: number) => Promise<import('./lib/review-notebook').NotebookResult<import('./lib/workspace-coach').CoachHistory>>
        ask: (id: number, body: import('./lib/workspace-coach').CoachQuestion) => Promise<import('./lib/review-notebook').NotebookResult<import('./lib/workspace-coach').CoachAnswer>>
        credits: (pack: string, consent: import('./lib/purchase-consent').PurchaseConsentBody) => Promise<import('./lib/review-notebook').NotebookResult<{ checkout_url: string }>>
      }
      upgradeSheet: {
        context: () => Promise<{ ok: boolean; userId?: number; data?: import('./lib/upgrade-sheet').UpgradeSheetContext }>
        viewed: (source: string) => Promise<{ ok: boolean }>
      }
      reviewAsk: {
        check: () => Promise<{ ok: boolean; userId?: number; data?: import('./lib/review-ask').ReviewAskEligibility }>
        shown: (props: { tiers?: number; reward_days?: number; again?: boolean }) => Promise<{ ok: boolean }>
      }
      personalReview: { get: (source: import('./lib/personal-review').PersonalReviewSource) => Promise<import('./lib/review-notebook').NotebookResult<unknown>>; save: (document: import('./lib/personal-review').PersonalReview) => Promise<import('./lib/review-notebook').NotebookResult<unknown>> }
      storageAddon: { request: (request: import('./lib/storage-addon').StorageAddonRequest) => Promise<{ ok: true; data: import('./lib/storage-addon').StorageAddonSnapshot | null } | { ok: false; error: string; unavailable?: boolean }> }
      cloudClip: { review: (id: number, analyse?: boolean) => Promise<{ ok: true; data: import('./lib/cloud-clip-review').CloudClipReview } | { ok: false; error: string; needsUpgrade?: boolean; refused?: boolean }> }
      cloudStorage: { download: (file: { kind: 'clip' | 'recording' | 'analysis_video'; id: string }) => Promise<{ ok: true } | { ok: false; error: string; removed?: boolean }>; playback: (file: { kind: 'clip' | 'recording' | 'analysis_video'; id: string }) => Promise<{ ok: true; url: string } | { ok: false; error: string; removed?: boolean }>; retention: () => Promise<{ ok: true; data: import('./lib/cloud-retention').RetentionSummary } | { ok: false; error: string; unavailable?: boolean }>; list: (query: import('./lib/cloud-storage').CloudQuery) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }> }
      accountUsage: { get: () => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>; buyReports: (consent: import('./lib/purchase-consent').PurchaseConsentBody) => Promise<import('./lib/review-notebook').NotebookResult<{ checkout_url: string }>> }
      roundReview: {
        allowance: () => Promise<{ ok: true; allowance: import('./lib/round-review').RoundReviewAllowance } | { ok: false; error: string; status?: number }>
        list: (jobId: string) => Promise<{ ok: true; reviews: import('./lib/round-review').RoundReview[]; allowance: import('./lib/round-review').RoundReviewAllowance; available?: boolean } | { ok: false; error: string; status?: number }>
        get: (jobId: string, round: number) => Promise<{ ok: true; review: import('./lib/round-review').RoundReview } | { ok: false; error: string; status?: number }>
        request: (jobId: string, round: number) => Promise<{ ok: true; review: import('./lib/round-review').RoundReview; charged: boolean; allowance: import('./lib/round-review').RoundReviewAllowance } | { ok: false; error: string; status?: number; allowance?: import('./lib/round-review').RoundReviewAllowance }>
        /** Follow a pending review from main: "Round N review ready" toast that reopens this match (max 3 at once). */
        watch?: (jobId: string, round: number, open: { id: string } | { timelineId: string }) => Promise<{ ok: boolean; error?: string }>
        /** The finished review was seen on the match page: skip its toast. */
        seen?: (jobId: string, round: number) => Promise<{ ok: boolean; error?: string }>
      }
      reviewNotebook: {
        remove: (id: string, revision: number) => Promise<import('./lib/review-notebook').NotebookResult<{ id: string; deleted: true }>>
        list: () => Promise<import('./lib/review-notebook').NotebookResult<{ items: import('./lib/review-notebook').SavedComparison[] }>>
        save: (id: string, document: import('./lib/review-notebook').NotebookWrite) => Promise<import('./lib/review-notebook').NotebookResult<import('./lib/review-notebook').SavedComparison>>
      }
      overstep: {
        policy: () => Promise<import('./lib/overstep-stats').OverstepRecordingPolicy>
        savePolicy: (value: import('./lib/overstep-stats').OverstepRecordingPolicy) => Promise<import('./lib/overstep-stats').OverstepRecordingPolicy>
        matches: () => Promise<ReturnType<typeof import('./lib/overstep-stats').matchStats>[]>
        status: () => Promise<import('./lib/overstep').OverstepStatus>
        enable: () => Promise<import('./lib/overstep').OverstepStatus>
        disable: () => Promise<import('./lib/overstep').OverstepStatus>
      }
      aiTraining: {
        /** optOut null = server value unknown (signed out / offline) */
        get: () => Promise<{ optOut: boolean | null }>
        set: (optOut: boolean) => Promise<{ optOut: boolean | null }>
      }
      account: {
        deletion: () => Promise<import('../electron/main/account-deletion').AccountDeletionState>
        requestDeletion: (password: string, confirmEmail: string) => Promise<import('../electron/main/account-deletion').AccountResult<{ pending: import('../electron/main/account-deletion').AccountDeletionPending | null }>>
        cancelDeletion: () => Promise<import('../electron/main/account-deletion').AccountResult<object>>
        dataExport: () => Promise<import('../electron/main/account-deletion').AccountExportState | null>
        requestDataExport: () => Promise<import('../electron/main/account-deletion').AccountResult<{ export: import('../electron/main/account-deletion').AccountExportState | null }>>
        openDataExport: () => Promise<{ ok: boolean; error?: string }>
      }
      coaching: {
        preferences: () => Promise<import('./lib/coaching-preferences').CoachingPreferences>
        savePreferences: (value: import('./lib/coaching-preferences').CoachingPreferences) => Promise<import('./lib/coaching-preferences').CoachingPreferences>
        pregame: () => Promise<{ discord_sent?: boolean; reason?: string }>
        pregameView: (ctx: import('./components/v3/home/pregame-brief').PregameContext) => Promise<import('./components/v3/home/pregame-brief').PregameBriefResponse | null>
        debrief: (id: string) => Promise<{ ok?: boolean; error?: string }>
      }
      auth: {
        login: (email: string, password: string) => Promise<{ ok: boolean; user?: unknown; error?: string; code?: string }>
        logout: () => Promise<void>
        resendVerificationEmail: (email: string) => Promise<{ ok: boolean; message?: string; error?: string }>
        /**
         * "Sign in with your browser": opens upforge.gg to approve; returns the code shown there.
         * `signUp`: "Create account" opens web sign-up first; approval follows after verification.
         */
        startBrowserLogin: (opts?: { signUp?: boolean }) => Promise<{ ok: boolean; userCode?: string; error?: string }>
        /** Resolves once the web approves (signed in), or it expires / is cancelled. */
        waitBrowserLogin: () => Promise<{ ok: boolean; error?: string; reason?: string }>
        cancelBrowserLogin: () => Promise<{ ok: boolean }>
        getUser: () => Promise<unknown>
        refreshUser: () => Promise<unknown>
        getOnboardingCampaign: () => Promise<import('./lib/desktop-onboarding-campaign').DesktopOnboardingCampaignResult>
        startOnboardingCampaign: () => Promise<import('./lib/desktop-onboarding-campaign').DesktopOnboardingCampaignResult>
        completeOnboardingCampaign: () => Promise<import('./lib/desktop-onboarding-campaign').DesktopOnboardingCampaignResult>
        getOnboardingBonus: () => Promise<{
          eligible: boolean
          claimed: boolean
          job_id: string | null
          admin_test_allowed: boolean
          error?: string
        }>
        resetOnboardingBonusTest: () => Promise<{ ok: boolean; error?: string }>
        updateRiotAccount: (payload: { riot_name: string; riot_tag: string; riot_region?: string }) => Promise<{ ok: boolean; error?: string }>
        listRiotAccounts: () => Promise<{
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
        }>
        activateRiotAccount: (id: number) => Promise<{ ok: boolean; error?: string }>
        linkRiotAccount: (payload: { riot_name: string; riot_tag: string; riot_region?: string }) => Promise<{ ok: boolean; error?: string; code?: string }>
        removeRiotAccount: (id: number) => Promise<{ ok: boolean; error?: string }>
        renameRiotAccount: (id: number, payload: { riot_name: string; riot_tag: string; riot_region?: string }) => Promise<{ ok: boolean; error?: string; code?: string }>
        linkLolAccount: (payload: { riot_name: string; riot_tag: string; lol_platform: string }) => Promise<{ ok: boolean; error?: string }>
        unlinkLolAccount: () => Promise<{ ok: boolean; error?: string }>
        loadStored: () => Promise<{ ok: boolean; user?: unknown }>
      }
      app: {
        getStatus: () => Promise<{
          recording: boolean
          recordingStartedAt: number | null
          currentGame: string | null
          waitingForMatch: boolean
          authenticated: boolean
          isDev: boolean
          firstRun: boolean
          platform: string
          version: string
          ffmpegOk: boolean
          obsConnected: boolean
          valorantClientOpen: boolean
          recordedModes: string[]
          recordingBackend: 'obs'
          currentQueueMode: string | null
          inGameOverlayEnabled: boolean
          user: {
            name: string
            email: string
            tier: string
            is_admin: boolean
            riot_name: string | null
            riot_tag: string | null
          } | null
        }>
        getActivityLog: () => Promise<{ time: number; message: string; game?: string }[]>
        /** Activity log + live DNS probes for Riot PD / UpForge API (support paste). */
        getSupportBundle: () => Promise<string>
        /** Diagnostics: raw CS2 GSI / Deadlock data for the next match (local files only). */
        gameDataCapture: {
          status: () => Promise<GameDataCaptureStatus | null>
          set: (on: boolean) => Promise<GameDataCaptureStatus | null>
          openFolder: () => Promise<{ ok: boolean; error?: string }>
        }
        showClips: () => Promise<{ ok: boolean }>
        focusAndNavigate: (
          target: string | { path: string; query?: Record<string, string> },
        ) => Promise<{ ok: boolean }>
        openUrl: (url: string) => Promise<{ ok: boolean }>
        /** Open an upforge.gg path in the authenticated in-app web shell */
        openWebShell: (path: string) => Promise<{ ok: boolean; error?: string }>
        startCheckout: (
          intent: { kind: 'plan'; tier: 'plus' | 'pro' } | { kind: 'pack'; consent?: import('./lib/purchase-consent').PurchaseConsentBody } | { kind: 'browse'; path?: string },
          source: string,
          /** 'sheet' = chosen on the in-app upgrade sheet (counted as upgrade_plan_selected, not a second click). */
          via?: 'sheet',
        ) => Promise<{ ok: boolean; opened: 'stripe' | 'pricing' | 'billing' | 'step_up'; reason?: string }>
        /** Check the plan now while a checkout is being watched (no-op otherwise). */
        checkoutCheckNow?: () => Promise<{ ok: boolean }>
        getFocus: () => Promise<import('./lib/focus').FocusResponse | null>
        /** Several focuses per game (API /api/focuses). `unavailable` when the server does not have them yet. */
        listFocuses: (game: string) => Promise<import('./lib/focuses').FocusesResult>
        addFocus: (game: string, metric: string, target?: number | null) => Promise<import('./lib/focuses').FocusesResult>
        dropFocus: (id: number) => Promise<import('./lib/focuses').FocusesResult>
        getMatchReport: (matchId: string) => Promise<{ ok: true; report: import('./lib/match-report').MatchReportResponse } | { ok: false; error: string }>
        /** "Helpful" / "Wrong fact" on one coaching line of the player's own Valorant report ("none" clears it). */
        sendLineFeedback?: (matchId: string, line: string, verdict: 'wrong' | 'helpful' | 'none', note?: string) => Promise<{ ok: true; verdicts: Record<string, import('./lib/report-line-feedback').LineVerdict> } | { ok: false; error: string }>
        getGameMatchReport: (game: 'lol' | 'deadlock', matchId: string) => Promise<{ ok: true; report: unknown } | { ok: false; error: string }>
        getGameMatchNotes: (game: 'lol' | 'deadlock' | 'cs2', matchId: string, facts?: unknown) => Promise<{ ok: true; notes: unknown; notes_source: string | null; capped: boolean; notes_status?: 'ready' | 'pending' | 'capped' | 'none' | null; focus_checks?: unknown } | { ok: false; error: string }>
        getStartingReport: (game: import('./lib/starting-report').StartingGame) => Promise<{ ok: true; report: import('./lib/starting-report').StartingReportResponse } | { ok: false; error: string }>
        generateStartingReport: (game: import('./lib/starting-report').StartingGame) => Promise<{ ok: true; report: import('./lib/starting-report').StartingReportResponse } | { ok: false; error: string }>
        dismissStartingReport: (game: import('./lib/starting-report').StartingGame) => Promise<{ ok: boolean }>
        markStartingReportViewed?: (game: import('./lib/starting-report').StartingGame) => Promise<{ ok: boolean; recorded?: boolean }>
        startStartingFocus: (game: 'valorant' | 'lol' | 'deadlock' | 'cs2') => Promise<{ ok: boolean; focus?: unknown }>
        /** CS2 first run: read the player's recent Steam matches (no recording needed). */
        importCs2Recent?: () => Promise<{ ok: boolean; imported: number; message: string }>
        onCs2ImportStatus?: (cb: (status: { running: boolean; ok: boolean; imported: number; message: string }) => void) => () => void
        onStartingReportUpdated?: (cb: (game: string) => void) => () => void
        /** Stored match reports, newest first. Ranked only unless `everyQueue` (adds Unrated, Swiftplay…). */
        listMatchReports: (limit?: number, opts?: { everyQueue?: boolean; before?: string }) => Promise<{ ok: true; reports: Array<{ match_id: string; played_at: string | null; map: string | null; agent: string | null; won: boolean | null; score: { ally: number; enemy: number } | null; headline: string | null; notes_source: string | null; game_mode?: string | null; queue?: string | null; upforge_score?: number | null }> } | { ok: false; error: string }>
        syncFocus: () => Promise<import('./lib/focus').FocusSyncResult | null>
        onFocusUpdated: (cb: (payload: import('./lib/focus').FocusUpdate) => void) => () => void
        refreshDashboard: () => Promise<{ ok: boolean }>
        openVodReview: (id: string, seekMs?: number) => Promise<{ ok: boolean }>
      }
      profile: {
        get: () => Promise<ProfileData | null>
        /** Opens Discord's authorise page in the browser (state from the API); the web callback links it. */
        linkDiscord: () => Promise<{ ok: boolean; error?: string }>
      }
      notifications: {
        /** Last /api/notifications answer from the coach poller; null before the first poll. */
        inbox: () => Promise<import('./components/v3/shell/notification-inbox').InboxSnapshot | null>
        markRead: (id: number) => Promise<{ ok: boolean }>
        /** POST /api/notifications/mark-all-as-read, then the cached inbox matches. */
        markAllRead: () => Promise<{ ok: boolean }>
      }
      billing: {
        openPortal: () => Promise<{ ok: boolean; error?: string }>
        /** Own plan set to end (scheduled cancel), from GET /api/payment/subscription. */
        planStatus: () => Promise<{ ok: true; cancelScheduled: boolean; endsAt: string | null } | { ok: false }>
        /** Undo a scheduled cancel (POST /api/subscription/keep). fallback = open the web plan page. */
        keepPlan: () => Promise<{ ok: true; renewsAt: string | null } | { ok: false; fallback: true } | { ok: false; fallback: false; message: string }>
      }
      analyses: {
        get: (limit?: number, game?: 'valorant' | 'lol') => Promise<AnalysisItem[]>
        remove: (analysisId: number, jobId?: string | null) => Promise<{ ok: boolean; removed: boolean; deletedLocal: boolean; error?: string }>
        getTimeline: (id: number) => Promise<RecordingTimeline | null>
        refreshPlayback: (id: number) => Promise<string | null>
        getDetail: (id: number) => Promise<import('./lib/analysis-enrichment').AnalysisDetailEnriched | null>
        ready: () => Promise<import('./composables/useReadyAnalyses').ReadyAnalysisItem[]>
        markSeen: (analysisId: number) => Promise<import('./composables/useReadyAnalyses').ReadyAnalysisItem[]>
        getPercentiles: (id: number) => Promise<{
          success: boolean
          percentiles: Record<string, { score: number; percentile: number; peers: number; label: string }>
          note?: string | null
          tier?: string | null
        }>
        reconcileStuck: () => Promise<{ ok: boolean; reconciled: number }>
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
        }) => Promise<{ ok: boolean; error?: string }>
      }
      achievements: {
        sync: (userId: number, list: Record<string, string>) => Promise<Record<string, string> | null>
      }
      productUsage: {
        sample: (payload: { feature: string | null; active: boolean; visit: boolean }) => Promise<void>
      }
      productActivity: {
        watched: (kind: 'clip_watched' | 'replay_watched', game: string) => Promise<{ ok: boolean }>
      }
      funnel: {
        trackReportOpened: (props?: Record<string, unknown>) => Promise<{ ok: boolean }>
        trackMatchReport: (kind: 'opened' | 'video_clicked', props: { game: string; video: string; result_id?: string }) => Promise<{ ok: boolean }>
      }
      archives: {
        review: (id: string, analyse?: boolean) => Promise<{ ok: true; timeline: import('./composables/useVodReview').RecordingTimeline } | { ok: false; error: string }>

        refreshPlayback: (archiveId: string) => Promise<string | null>
      }
      recordings: {
        get: () => Promise<PendingRecording[]>
        listAll: (opts?: { allAccounts?: boolean }) => Promise<Array<PendingRecording & { riotAccountRole?: 'main' | 'alt' | null }>>
        analyse: (id: string, focusAreas?: string[]) => Promise<{ ok?: boolean; error?: string }>
        retryMatchStats: (id: string) => Promise<{
          ok: boolean
          error?: string
          analysisReadiness: PendingRecording['analysisReadiness'] | null
        }>
        /** `keepLocal`: the copy on this PC stays, whatever the auto-delete setting says. */
        saveToCloud: (id: string, opts?: { keepLocal?: boolean }) => Promise<SaveToCloudResult>
        saveToCloudPlan: (id: string) => Promise<SaveToCloudPlan | null>
        dismiss: (
          id: string,
          opts?: { deleteLocal?: boolean; mode?: 'remove' | 'localOnly' },
        ) => Promise<{
          ok: boolean
          deletedLocal?: boolean
          freedBytes?: number
          removedFromLibrary?: boolean
          error?: string
        }>
        abortInFlight: (id: string) => Promise<{ ok: boolean; error?: string }>
        getTimeline: (id: string) => Promise<RecordingTimeline | null>
        refreshPlayback: (id: string) => Promise<string | null>
        refreshDemoTimeline: (id: string) => Promise<{
          ok: boolean
          analysisReadiness: PendingRecording['analysisReadiness'] | null
        }>
        listDemoCandidates: (id: string) => Promise<{
          candidates: Array<{
            name: string
            path: string
            sizeBytes: number
            modifiedAt: number
            score: number
            recommended: boolean
            fit: 'best' | 'possible' | 'unlikely'
            timingLabel: string
            timingDetail: string
          }>
          recording: {
            id: string
            game: string
            map: string | null
            recordedAt: number
            matchStartTime: number | null
          } | null
          recordingHint: {
            map: string | null
            kills: number | null
            deaths: number | null
            allyScore: number | null
            enemyScore: number | null
          } | null
          error?: string
        }>
        previewDemo: (recordingId: string, demoPath: string) => Promise<{
          preview: {
            ok: boolean
            error?: string
            identityWarning?: string
            configuredPlayerName?: string | null
            partialParse?: boolean
            likelyIncomplete?: boolean
            totalKillEvents: number
            matchKillSample: boolean
            map: string | null
            playerName: string | null
            kills: number | null
            deaths: number | null
            assists: number
            rounds: number
            allyScore: number
            enemyScore: number
            won: boolean | null
            killHighlights: Array<{ round: number; label: string }>
          } | null
          assessment: {
            confidence: 'strong' | 'possible' | 'weak' | 'mismatch'
            headline: string
            details: string[]
          } | null
          recordingHint: {
            map: string | null
            kills: number | null
            deaths: number | null
            allyScore: number | null
            enemyScore: number | null
          } | null
          error?: string
        }>
        attachDemo: (id: string, demoPath?: string) => Promise<{
          ok: boolean
          error?: string
          analysisReadiness: PendingRecording['analysisReadiness'] | null
        }>
        nudgeSync: (id: string, deltaMs: number) => Promise<{ ok: boolean; videoSyncOffsetMs?: number }>
        resetSync: (id: string) => Promise<{ ok: boolean; videoSyncOffsetMs?: number }>
        trim: (id: string, startSec: number, endSec: number) => Promise<{
          ok: boolean
          error?: string
          newDurationSec?: number
          cloudStale?: boolean
        }>
        previewDuelWindow: (
          id: string,
          opts: { windowStartMs: number; windowEndMs: number; momentId: string },
        ) => Promise<{ ok: true; path: string; bytes: number } | { ok: false; error: string }>
      }
      settings: {
        get: () => Promise<AppSettings>
        save: (partial: Partial<AppSettings>) => Promise<AppSettings>
        scanGameImports: () => Promise<import('./lib/game-settings-import').FoundGameSettings[]>
      }
      dialog: {
        openDirectory: () => Promise<string | null>
      }
      /** Dev only: "Replay a real match" coach-flow demo. */
      coachFlow: {
        allowances: () => Promise<import('./lib/coach-allowances').CoachAllowances | null>
        moments: (matchId: string) => Promise<{ moments: import('./lib/coach-allowances').LiveMoment[]; allowance: import('./lib/coach-allowances').Allowance | null } | null>
        onUpdate: (cb: (u: import('./lib/coach-allowances').LiveUpdate) => void) => () => void
      }
      coachFlowDemo?: {
        info: () => Promise<{ aiUrl: string; budgetUsd: number }>
        list: () => Promise<Array<{ id: number; map: string | null; agent: string | null; created_at: string | null; rounds_won: number | null; rounds_lost: number | null; status: string | null; cached?: boolean }>>
        run: (analysisId: number, opts?: { cached?: boolean; instant?: boolean }) => Promise<{ ok: boolean; error?: string; cached?: boolean }>
        clip: (key: string) => Promise<Uint8Array | null>
        reviewRound: () => Promise<{ ok: boolean; error?: string }>
        onEvent: (cb: (e: import('./lib/coach-flow-demo').FlowEvent) => void) => () => void
      }
      valorantReplay: {
        get: (matchId: string) => Promise<
          | { ok: true; status: 'parsed'; compact: import('./lib/replay-viewer').CompactReplay; rawKeptUntil?: string | null }
          | { ok: false; status: string; error?: string; rawKeptUntil?: string | null }
        >
        syncStatus: () => Promise<import('../electron/main/valorant-replay-sync').ReplaySyncSummary>
        syncNow: () => Promise<import('../electron/main/valorant-replay-sync').ReplaySyncSummary>
      }
      dev: {
        simulateGame: (game?: string, durationMs?: number) => Promise<{ ok: boolean }>
        listProductionVods: () => Promise<
          { ok: true; archives: ProductionArchiveSummary[] }
          | { ok: false; error: string }
        >
        mountProductionVod: (archiveId: string) => Promise<
          { ok: true; fixture: PendingRecording }
          | { ok: false; error: string }
        >
        getActiveProductionVod: () => Promise<{ ok: true; fixture: PendingRecording | null }>
        downloadValorantReplay: (matchId?: string) => Promise<
          | { ok: true; matchId: string; file: string; bytes: number; gameVersion: string }
          | { ok: false; error: string; matchId?: string }
        >
        syncValorantReplays: () => Promise<{
          run: { ran: boolean; reason?: string; uploaded: string[]; failed: string[]; pending: string[] }
          state: Record<string, { status: 'uploaded' | 'pending' | 'failed'; attempts: number; lastTryMs: number; error?: string; gameVersion?: string; sizeBytes?: number }>
        }>
        unmountProductionVod: () => Promise<{ ok: true; removed: boolean }>
        getDiagnostics: () => Promise<{
          app: { version: string; platform: string; arch: string; electronVersion: string; nodeVersion: string; isDev: boolean }
          riot: {
            lockfileFound: boolean
            ownPuuid: string | null
            region: string | null
            playerName: string | null
            playerTag: string | null
            accessTokenPresent: boolean
            entitlementsTokenPresent: boolean
            lastAuthAttempt?: { at: number; ok: boolean; error?: string } | null
            clientVersion: string
            matchDataActive: boolean
            currentMatchId: string | null
            circuitBreakerOpen: boolean
            sessionStateFailures: number
            lastSessionLoopState: string
            lastMatchDetailsFetch: {
              at: number
              statusCode?: number
              error?: string
            } | null
            regionSource?: string | null
            linkedAccountRegion?: string | null
          }
          lolLcu: {
            ok: boolean
            platform: string
            lockfileFound: boolean
            lockfilePath: string | null
            port: number | null
            phase: string | null
            queueId: number | null
            queueLabel: string | null
            gameMode: string | null
            mapId: number | null
            summonerName: string | null
            liveClient: {
              reachable: boolean
              inMatch: boolean
              gameMode: string | null
            } | null
            error: string | null
            probedAt: number
          }
          network: {
            at: number
            trigger: string
            region: string | null
            apiBase: string
            hosts: Array<{
              hostname: string
              role: string
              lookupAny: { ok: boolean; address?: string; family?: number; error?: string; ms: number }
              lookupV4: { ok: boolean; address?: string; family?: number; error?: string; ms: number }
            }>
            lastRiotMatchDetails: { at: number; statusCode?: number; error?: string } | null
            lastUploadError: { at: number; message: string } | null
            node: { version: string; platform: string; arch: string }
          } | null
          recording: { active: boolean; duration: number; lastError: string | null; lastPath: string | null; lastSizeMb: number }
          lastMatch: {
            timestamp: number
            matchId: string | null
            map: string | null
            agent: string | null
            gameMode: string
            recordingDuration: number
            fileSizeMb: number
            killsInTimeline: number
            clipsExtracted: number
            matchDetailsStatus: string
            correlationId: string | null
            sectorsMs: Record<string, number>
            dnf: string | null
            endReason: string | null
            pathFallback: boolean
            machineBucket: string | null
            obsSkippedFrames: number | null
            audioTracks: number | null
            outputMode: string | null
            checksumPrefix: string | null
          } | null
          clips: { total: number }
          analysisPipeline: {
            summary: string
            mode: 'idle' | 'analyse' | 'archive'
            activePollJobId: string | null
            primaryJobId: string | null
            pendingJob: {
              job_id: string
              savedAt: number
              agent?: string
              map?: string
              game?: string
              ageMs: number
            } | null
            serverStatus: {
              status: string
              progress: number
              current_step: string | null
              error: string | null
              analysis_id: number | null
            } | null
            recording: {
              id: string
              map: string | null
              agent: string | null
              game: string
              pipelineStatus: string | null
              uploadProgress: number | null
              analysisProgress: number | null
              analysisStep: string | null
              jobId: string | null
              analysisId: number | null
              cloudArchived: boolean
              archiveId: string | null
              localFileExists: boolean
            } | null
            inFlightCount: number
            steps: Array<{
              id: string
              label: string
              description: string
              state: 'pending' | 'active' | 'done' | 'error' | 'skipped'
              detail: string | null
            }>
            recentEvents: Array<{ time: number; message: string }>
          }
          activityLog: Array<{ time: number; message: string }>
        }>
      }
      window: {
        minimize: () => Promise<void>
        close: () => Promise<void>
        openPostGame?: () => Promise<void>
        setContentHeight?: (height: number) => Promise<void>
        applyLayout?: (routePath: string) => Promise<{ ok: boolean }>
        /** System clipboard via the main process: works when the window is not focused. */
        copyText?: (text: string) => Promise<boolean>
      }
      postGame: {
        sync: () => Promise<{
          phase: 'preparing' | 'uploading' | 'analysing' | 'ready' | 'error' | 'pending' | 'archived'
          game?: string
          map?: string | null
          agent?: string | null
          uploadProgress: number
          compressing: boolean
          compressKind: 'remux' | 'transcode' | 'shrink' | null
          preparingSyncMessage: string | null
          ownerUserId: number | null
          recordingId: string | null
          archiveOnly: boolean
          analysisReadiness: { ready: boolean; state: string; message: string } | null
          pendingAnalysisReady: boolean
          pendingAnalysisMessage: string | null
          pendingAnalysisState: string | null
          matchDataStatus: string | null
          killsInTimeline: number
          analysisResult: Record<string, unknown> | null
          analysisError: string | import('./lib/analysis-failure-messages').AnalysisErrorPayload | null
          analysisProgress: number
          analysisStep: string | null
          analysisJobStatus: string
          analysisElapsedMs: number
          analysisLongRunning: boolean
          analysisDeferredReason: 'recording' | 'server' | null
          debriefLoading: boolean
          debriefText: string | null
          debriefSkipReason: string | null
          debriefFailed: boolean
          debriefDiscordLinked: boolean
          updatedAt: number
        } | null>
        retryDemoScan: () => Promise<{ ok: boolean; error?: string }>
      }
      recorder: {
        stop: () => Promise<{ ok: boolean; reason?: string }>
        getAudioStatus: () => Promise<{ winAudioMode: string | false | null; audioEnabled: boolean }>
        fixAudio: () => Promise<{ winAudioMode: string | false | null }>
      }
      updater: {
        check: () => Promise<{ status: string; message: string } | undefined>
        getState: () => Promise<{ phase: string; version?: string; percent?: number; error?: string }>
        install: () => Promise<void>
      }
      debug: {
        recentMatchExportVersion: number
        testRiotApi: () => Promise<{ portOpen: boolean; gameMode: string | null; processRunning: boolean }>
        pocRecentMatches: (limit?: number) => Promise<import('../electron/main/recent-match-export').RecentMatchReport>
        openRecentMatchesFolder: () => Promise<string>
        getRecentMatchesReport: () => Promise<import('../electron/main/recent-match-export').RecentMatchReport | null>
        probeLolLcu: () => Promise<{
          ok: boolean
          platform: string
          lockfileFound: boolean
          lockfilePath: string | null
          port: number | null
          phase: string | null
          queueId: number | null
          queueLabel: string | null
          gameMode: string | null
          mapId: number | null
          summonerName: string | null
          liveClient: {
            reachable: boolean
            inMatch: boolean
            gameMode: string | null
          } | null
          error: string | null
          probedAt: number
        }>
        findHotkeyConflict: () => Promise<{ supported: boolean; found: Array<{ exe: string; name: string; fix: string }> }>
      }
      screenshots: {
        capture: () => Promise<string | null>
        save: (dataUrl: string) => Promise<{ ok: boolean; path?: string }>
      }
      desktopCapture: {
        getSources: () => Promise<Array<{ id: string; name: string }>>
        setSource: (sourceId: string) => Promise<void>
        sendChunk: (chunk: ArrayBuffer) => void
        sendStarted: (noAudio: boolean) => void
        sendComplete: () => void
        sendError: (message: string) => void
      }
      storage: {
        getUsage: () => Promise<{
          bytes: number
          count: number
          freeDiskBytes: number
          recordingsBytes: number
          recordingsCount: number
          clipsBytes: number
          clipsCount: number
          legacyRecordingsBytes: number
          orphanBytes: number
          orphanCount: number
        }>
        getBreakdown: () => Promise<{
          pendingCount: number
          pendingBytes: number
          cloudBackedCount: number
          cloudBackedBytes: number
          orphanCount: number
          orphanBytes: number
          orphanScheduledCount: number
          orphanScheduledBytes: number
          orphanDeleteAt: number | null
          legacyDuplicateBytes: number
        }>
        purgeCloudBacked: () => Promise<{ freedBytes: number; removed: number; skipped: number }>
        purgeOrphans: () => Promise<{ removed: number; freedBytes: number }>
        uploadPending: () => Promise<
          | { ok: false; error: string }
          | { ok: true; uploaded: number; failed: number; stoppedEarly: boolean; stopReason?: string }
        >
        openFolder: () => Promise<void>
        getEstimate: () => Promise<{
          estimatedGbPerMatch: number
          estimatedGbPerWeek: number
          assumedMatchesPerWeek: number
          recent: {
            bytesInPeriod: number
            filesInPeriod: number
            bytesPerDay: number
            lookbackDays: number
          }
        }>
        freeUpCandidates: () => Promise<FreeUpCandidate[]>
      }
      clips: {
        get: (opts?: { game?: string; allGames?: boolean }) => Promise<ClipRecord[]>
        /** Moment data of clips removed automatically (clip limit or age); for one match when given. */
        getExpired: (matchId?: string | null) => Promise<ExpiredClip[]>
        getThumbnail: (id: string) => Promise<string | null>
        /** Save the vertical 1080x1920 cover JPG via a save dialog. */
        saveCover: (id: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>
        /** Save a copy of the clip file via a save dialog. */
        saveFile: (id: string) => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>
        /** Encode a vertical 1080x1920 copy (TikTok, Shorts, Reels) on this PC and save it via a dialog. blur = whole frame over a blurred fill; crop = zoomed centre. */
        exportVertical: (id: string, mode: 'blur' | 'crop') => Promise<{ ok: boolean; path?: string; canceled?: boolean; error?: string }>
        /** Start a native drag of the clip file out of the window (call from dragstart). */
        startDrag: (id: string) => void
        /** Open an X or Reddit post prefilled with an UpForge share link. */
        openShareIntent: (target: 'x' | 'reddit', url: string, text: string) => Promise<{ ok: boolean; error?: string }>
        delete: (id: string) => Promise<{ ok: boolean }>
        deleteMany: (ids: string[]) => Promise<{ ok: boolean; count?: number; error?: string }>
        bulkFavorite: (ids: string[], favorited: boolean) => Promise<{ ok: boolean; count?: number }>
        updateTitle: (id: string, title: string) => Promise<{ ok: boolean }>
        openFolder: (id: string) => Promise<void>
        revealFile: (id: string) => Promise<void>
        toggleFavorite: (id: string) => Promise<{ ok: boolean; favorited?: boolean }>
        getHotkeys: () => Promise<Record<string, string>>
        getHotkeyStatus: () => Promise<{ saveClipRegistered: boolean; toggleOverlayRegistered: boolean }>
        setHotkey: (action: string, accelerator: string) => Promise<{ ok: boolean }>
        upload: (id: string) => Promise<{ ok: boolean; apiClipId?: number; error?: string; needsUpgrade?: boolean; message?: string; upgradeUrl?: string; uploadResolution?: 'hd' | '720p' }>
        requestAnalysis: (id: string) => Promise<{ ok: boolean; error?: string; needsUpgrade?: boolean; refused?: boolean; message?: string; upgradeUrl?: string }>
        share: (id: string) => Promise<{ ok: boolean; shareToken?: string; shareUrl?: string; reused?: boolean; error?: string }>
        publish: (id: string, caption?: string) => Promise<{ ok: boolean; status?: 'live' | 'pending_review'; error?: string; code?: string }>
        unpublish: (id: string) => Promise<{ ok: boolean; error?: string; code?: string }>
        saveBookmark: () => Promise<{ ok: boolean; bookmarkCount?: number; instant?: boolean; reason?: string }>
        /** cloudUpdated: the clip was already shared and its cloud copy now shows the trim (same link). */
        trim: (id: string, startSec: number, endSec: number) => Promise<{ ok: boolean; error?: string; cloudUpdated?: boolean; cloudError?: string }>
      }
      recap: {
        exportStitched: (opts: {
          recordingId: string
          highlights: Array<{ id: string; clipId?: string | null; videoOffsetMs?: number | null; rank?: number }>
          maxMoments?: number
        }) => Promise<{ ok: boolean; path?: string; clipId?: string; error?: string }>
      }
      squad: {
        getTeam: () => Promise<{
          team: { id?: number; name: string; plan?: string; max_members?: number; credits_remaining?: number; credits_total?: number; invite_code?: string; members: { id: number; name: string; riot_name?: string; riot_tag?: string; role?: string }[] } | null
          activity: { id: number; user_id: number; user_name?: string; match_id?: string | null; map?: string; agent?: string; result?: string; kills?: number | null; deaths?: number | null; assists?: number | null; share_token?: string; created_at?: string }[]
          presence: Record<number, { online: boolean; is_recording: boolean; game?: string | null }>
          stats?: { user_id: number; name: string; current_rank?: string | null; rr?: number | null; kd_ratio?: number | null; win_rate?: number | null; headshot_percentage?: number | null; most_played_agent?: string | null; has_stats?: boolean }[]
          leaderboard?: { user_id: number; name: string; analyses_count?: number; role?: string }[]
          error?: string
        } | null>
        sendPresence: (recording: boolean, game: string | null) => Promise<{ ok: boolean }>
        syncPresence: () => Promise<{ ok: boolean }>
        /** Team review of one Valorant match (state none = hide: not in that Squad or no member's replay). */
        replayReview?: (q: { teamId: number; matchId: string }) => Promise<import('../electron/main/ipc/squad-review-ipc').SquadReviewResult>
      }
      // Coach marketplace (UI v3): read-only. Shapes are validated in src/components/v3/booking/marketplace.ts.
      market: {
        listCoaches: (game?: string | null) => Promise<{ ok: true; coaches: unknown[] } | { ok: false; error: string }>
        getCoach: (coachId: number) => Promise<{ ok: true; coach: Record<string, unknown> } | { ok: false; error: string }>
        reviewPricing: (coachId: number) => Promise<Record<string, unknown> | null>
        mySessions: () => Promise<{ ok: true; sessions: unknown[] } | { ok: false; error: string }>
        myReviews: () => Promise<{ ok: true; reviews: unknown[] } | { ok: false; error: string }>
      }
      /** Warm-up playlists (Practice): raw API replies, normalised by src/lib/drill-playlists.ts. Optional: older preloads lack them. */
      playlists?: {
        /** GET /api/drill-playlists; null when signed out or offline. */
        list: () => Promise<unknown | null>
        save: (payload: { id?: number; game: string; title: string; items: unknown[] }) => Promise<{ ok: true; playlist: unknown } | { ok: false; error: string }>
        remove: (id: number) => Promise<{ ok: true } | { ok: false; error: string }>
        lookup: (code: string) => Promise<{ ok: true; playlist: unknown } | { ok: false; error: string }>
        finishAssigned: (id: number, outcome: 'complete' | 'skip') => Promise<{ ok: true } | { ok: false; error: string }>
      }
      coach: {
        /** Raw reply of GET /api/matches/{game}/{matchId}/send-to-coach (src/lib/send-match-to-coach.ts reads it); `{ not_uploaded: true }` = the API has nothing of this match yet; null = not available. */
        matchSendOptions?: (game: string, matchId: string) => Promise<unknown | null>
        getMyCoaches: () => Promise<Array<{
          coach_id: number
          display_name: string
          avatar_url: string | null
          current_rank: string | null
          specialties: string[]
          roster_is_live?: boolean
          can_request_review?: boolean
          can_request_code?: string | null
          can_request_reason?: string | null
          open_review_count?: number
          completed_review_count?: number
          roster_membership_mode?: 'free' | 'paid'
          membership_is_paid?: boolean
          review_limits?: {
            active_reviews: number
            active_reviews_limit: number
            reviews_this_month: number
            reviews_month_limit: number
          }
        }>>
        requestRosterReview: (opts: {
          analysisId: number
          coachId: number
          question?: string
          roundNumbers?: number[]
        }) => Promise<{ ok: boolean; review?: unknown; error?: string }>
        getAnalysisReview: (analysisId: number) => Promise<{
          id: number
          status: string
          source: string
          student_question: string | null
          round_numbers: number[] | null
          coach_perspective?: string | null
          coach?: { id: number; display_name: string }
          annotations?: Array<{
            id: number
            round_number: number | null
            video_offset_ms: number | null
            body: string
          }>
        } | null>
        getReviewAnnotations: (reviewId: number) => Promise<{
          status: string
          student_question: string | null
          round_numbers: number[] | null
          coach_perspective: string | null
          annotations: Array<{
            id: number
            round_number: number | null
            video_offset_ms: number | null
            replay_t_ms?: number | null
            map_x?: number | null
            map_y?: number | null
            drawing?: { from: [number, number]; to: [number, number]; arrow: boolean }[] | null
            body: string
            created_at: string
          }>
        } | null>
        getStudentHub: () => Promise<{
          success?: boolean
          coaches: Array<Record<string, unknown>>
          stats: {
            coaches_count: number
            pending_reviews: number
            completed_reviews: number
            actionable_matches: number
          }
          pending_reviews: Array<Record<string, unknown>>
          recent_completed: Array<Record<string, unknown>>
          actionable_analyses: Array<Record<string, unknown>>
        }>
        getRoster: () => Promise<{
          /** status: approved | pending | rejected (newer APIs only). */
          coach: { id: number; display_name: string; status?: string | null }
          students: Array<Record<string, unknown>>
          settings: Record<string, unknown>
        } | null>
        updateRosterSettings: (payload: {
          roster_enabled?: boolean
          roster_welcome_message?: string | null
          roster_membership_mode?: 'free' | 'paid'
          roster_membership_price_cents?: number
          roster_included_reviews_per_month?: number
        }) => Promise<{ ok: true; settings: Record<string, unknown> } | { ok: false; error: string }>
        getReviewRequests: () => Promise<Array<Record<string, unknown>>>
        /** One student on your roster (API Nov 2026+); null when not found or on an older API. */
        getRosterStudent: (studentId: number) => Promise<RosterStudentDetail | null>
        /** GET /api/coach/roster/students/{id}/training (raw; read coach_playlists / assigned_playlists). Null when not allowed. */
        getStudentTraining?: (studentId: number) => Promise<unknown | null>
        /** POST /api/coach/roster/students/{id}/playlists: send one of your playlists. */
        assignPlaylist?: (payload: { studentId: number; playlistId: number; note?: string | null }) => Promise<{ ok: true; assignment: unknown } | { ok: false; error: string }>
        startReview: (reviewId: number) => Promise<{ ok: boolean; review?: unknown; error?: string }>
        // Coach notes (desktop, UI v3)
        addAnnotation: (reviewId: number, note: { body: string; roundNumber?: number | null; videoOffsetMs?: number | null }) => Promise<{ ok: true; id: number | null } | { ok: false; error: string }>
        completeRosterReview: (reviewId: number, closingNote?: string | null) => Promise<{ ok: true } | { ok: false; error: string }>
        // Roster flow (UI v3)
        getPublicHub: (coachId: number) => Promise<{ ok: true; coach: Record<string, unknown> } | { ok: false; error: string }>
        joinRoster: (coachId: number) => Promise<{ ok: boolean; error?: string; coachName?: string }>
      }
      stats: {
        rrHistory: (range?: '7d' | '30d' | 'all') => Promise<Array<{ id: number; date: string; rank: string | null; rr: number; elo: number }>>
        valorantRank: () => Promise<ValorantRankLive | null>
        valorantRankedGames: () => Promise<Array<{ matchId: string; startTime: number; tierAfter: number; rrAfter: number; rrEarned: number }>>
        enemyHabits: (recordingId: string) => Promise<{ map: string; enemyKills: number; openingKills: number; rows: Array<{ callout: string; kills: number; openingKills: number }> } | null>
        refreshValorantRank: () => Promise<ValorantRankLive | null>
        captureValorantMmr: () => Promise<{ ok: true; file: string; fields: string[] } | { ok: false; error: string }>
        onValorantRank: (cb: (rank: ValorantRankLive) => void) => () => void
      }
      insights?: {
        /** Your map (Valorant): one map's fights, zones and facing; `matchId` = one match only. */
        map: (q: import('../electron/main/ipc/map-insights-ipc').MapInsightsQuery) => Promise<import('../electron/main/ipc/map-insights-ipc').MapInsightsResult>
        /** Maps the player has data on, with match counts. */
        maps: () => Promise<import('../electron/main/ipc/map-insights-ipc').MapsPlayedResult>
        /** Shooting, movement and utility from parsed replays; `matchId` = one match only. */
        replayStats: (q: import('../electron/main/ipc/replay-stats-ipc').ReplayStatsQuery) => Promise<import('../electron/main/ipc/replay-stats-ipc').ReplayStatsResult>
        /** "Rerun this death": the rerun spec of one of your own replay deaths. */
        rerun?: (duelId: number) => Promise<import('../electron/main/ipc/map-insights-ipc').RerunSpecResult>
        /** "Rematch: the peeks that beat you": recent replay deaths with the real enemy path. */
        rematch?: (focus?: import('../electron/main/ipc/map-insights-ipc').FocusRerunMetric) => Promise<import('../electron/main/ipc/map-insights-ipc').RematchResult>
        /** "Your N rounds": the rounds behind a Valorant focus count (one habit or all). */
        focusMoments?: (metric?: string) => Promise<import('../electron/main/ipc/focus-moments-ipc').FocusMomentsResult>
        /** What the other team kept doing in one match (Riot match id); `peeks: null` = nothing to show. */
        enemyHabits?: (matchId: string) => Promise<import('../electron/main/ipc/enemy-peeks-ipc').EnemyPeeksResult>
      }
      /** One moment of a match ("Watch this moment"); optional on older preloads. */
      moments?: {
        /** Recording or clip of the moment, best first (this PC, then the cloud). */
        footage: (moment: import('../electron/main/match-moment').MomentRequest) => Promise<import('../electron/main/match-moment').MomentFootage[]>
        /** The moment on the 2D replay's clock; null without a parsed replay. */
        replay: (moment: import('../electron/main/match-moment').MomentRequest) => Promise<import('../electron/main/match-moment').MomentReplay | null>
        /** The full recording a clip was cut from, at the clip; null when there is none to play. */
        clipSource?: (clip: { id: string; apiClipId: number | null }) => Promise<import('../electron/main/match-moment').MomentFootage | null>
      }
      /** Personal guides (Plus/Pro monthly allowance); optional on older preloads. */
      guides?: {
        usage: () => Promise<import('../electron/main/ipc/personal-guides-ipc').GuideUsageResult>
        make: (input: { focusArea: string; guideType: import('../electron/main/ipc/personal-guides-ipc').GuideType }) => Promise<import('../electron/main/ipc/personal-guides-ipc').MakeGuideResult>
        status: (id: number) => Promise<import('../electron/main/ipc/personal-guides-ipc').GuideStatusResult>
      }
      progress: {
        /** Most recurring habits from the knowledge bank; null when unavailable. */
        recurring: (limit?: number) => Promise<import('../electron/main/auth-manager').RecurringInsight[] | null>
        /** Mark a habit fixed / improving / back to active (manual status sticks). */
        setHabitStatus: (id: number, status: 'active' | 'improving' | 'resolved') => Promise<{ ok: boolean; error?: string }>
        /** The active 10-week roadmap's current week (plan null = no roadmap running). */
        weeklyPlan: () => Promise<import('../electron/main/ipc/progress-plan-ipc').WeeklyPlanResult>
        /** Category scores from coached matches (locked = not on this plan). */
        skillProfile: () => Promise<import('../electron/main/ipc/progress-plan-ipc').SkillProfileResult>
        /** The 10-week plan the player's plan already includes (offer null = running or nothing included). */
        roadmapOffer?: () => Promise<import('../electron/main/ipc/progress-plan-ipc').RoadmapOfferResult>
        /** One-tap build from match data (queued on the API). */
        roadmapBuild?: () => Promise<import('../electron/main/ipc/progress-plan-ipc').RoadmapBuildResult>
        roadmapBuildStatus?: (jobId: string) => Promise<import('../electron/main/ipc/progress-plan-ipc').RoadmapBuildStatus>
        playstyleProfile: () => Promise<{
          matches_tracked: number
          vods_analyzed?: number
          profile_milestone?: {
            level: number
            label: string
            vods: number
            next_level_vods: number | null
          }
          last_match_at: string | null
          metrics: Record<string, unknown> & {
            combat?: {
              untraded_death_rate_pct?: number
              death_hotspots?: Array<{ callout: string; count: number }>
              duel_win_rate_pct?: number
            }
          }
          focus_areas: Array<{
            id: string
            category: string
            text: string
            severity: 'low' | 'medium' | 'high'
            agent?: string
            sample?: string
            early_read?: boolean
          }>
          brain_habits?: Array<{
            id: string
            category: string
            text: string
            severity: 'low' | 'medium' | 'high'
          }>
          agent_pool: Record<string, number>
        } | null>
      }
      overlay: {
        toggle: () => Promise<void>
        setInteractive: (interactive: boolean) => void
      }
      performance: {
        getStatus: () => Promise<{ boosted: boolean; powerPlan: string; platform: string }>
        boost: () => Promise<Array<{ name: string; success: boolean; message: string }>>
        restore: () => Promise<Array<{ name: string; success: boolean; message: string }>>
        diagnostics: () => Promise<{
          gpuName: string
          gpuUsagePct: number
          gpuTempC: number
          cpuUsagePct: number
          cpuSpeedMhz: number
          cpuMaxMhz: number
          ramUsedMb: number
          ramTotalMb: number
          ramSpeedMhz: number
          topProcesses: { name: string; cpuPct: number }[]
          xmpEnabled: boolean | null
          bottleneck: 'cpu' | 'gpu' | 'none' | 'unknown'
          warnings: string[]
        } | null>
        killProcess: (name: string) => Promise<{ name: string; success: boolean; message: string }>
        getPregameKillList: () => Promise<string[]>
        setPregameKillList: (list: string[]) => Promise<string[]>
      }
      obs: {
        guidedSetup: (game: string) => Promise<
          | { ok: true; studioVersion: string }
          | { ok: false; error: string }
        >
        connect: () => Promise<{
          ok: boolean
          error?: string
          version?: string
          processRunning?: boolean
          setup?: { ok: boolean; sceneCreated: boolean; inputCreated: boolean; error?: string }
        }>
        launchAndConnect: () => Promise<
          | { ok: true; alreadyConnected?: boolean; alreadyRunning?: boolean; launched?: boolean; processRunning?: boolean }
          | { ok: false; error?: string; launched?: boolean; processRunning?: boolean; needsManualRestart?: boolean }
        >
        restartElevatedAndConnect: () => Promise<
          | { ok: true; alreadyConnected?: boolean; alreadyRunning?: boolean; launched?: boolean; processRunning?: boolean }
          | { ok: false; error?: string; launched?: boolean; processRunning?: boolean; needsManualRestart?: boolean }
        >
        disconnect: () => Promise<void>
        getProcessState: () => Promise<{
          installed: boolean
          processRunning: boolean
          connected: boolean
        }>
        getStatus: () => Promise<{
          connected: boolean
          recording: boolean
          replayBufferActive: boolean
          outputPath: string | null
          lastError: string | null
          /** obs-websocket version. */
          obsVersion: string | null
          /** OBS Studio version (older builds may not send it). */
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
        }>
        setupScene: () => Promise<{ ok: boolean; sceneCreated: boolean; inputCreated: boolean; error?: string }>
        runPreflight: (includeTestRecording?: boolean) => Promise<{
          ok: boolean
          steps: Array<{
            step: string
            ok: boolean
            code?: string
            userMessage?: string
            technicalMessage?: string
            optional?: boolean
          }>
          passedAt?: string
          obsPreflightPassed?: boolean
          obsSetupPassedAt?: string
          errorCode?: string
          error?: string
          userMessage?: string
          technicalMessage?: string
        }>
        repairSetup: () => Promise<{
          ok: boolean
          sceneCreated?: boolean
          inputCreated?: boolean
          errorCode?: string
          error?: string
          userMessage?: string
          technicalMessage?: string
        }>
        testRecording: () => Promise<{
          ok: boolean
          filePath?: string
          fileSizeBytes?: number
          errorCode?: string
          error?: string
          userMessage?: string
          technicalMessage?: string
        }>
        capturePreview: () => Promise<
          | {
              ok: true
              dataUrl: string
              quality: {
                verified: boolean
                reason: 'ok' | 'mostly_black' | 'flat_image' | 'empty_image'
                darkPixelRatio: number
                luminanceSpread: number
              }
            }
          | { ok: false; error?: string }
        >
        installProfile: () => Promise<{ ok: boolean; installed: boolean; error?: string; profilePath?: string; websocketConfigured?: boolean }>
        installStudio: () => Promise<{ ok: boolean; installed?: boolean; alreadyInstalled?: boolean; error?: string }>
        saveReplayClip: () => Promise<{ path: string | null }>
      }
      trainer: {
        /** Resolves after the trainer connected and got the config. `{ ok: false }` = it did not start (show `error`). */
        launch: (config: Record<string, unknown>) => Promise<{ ok: boolean; error?: string; launchId?: number }>
        kill: () => Promise<{ ok: boolean }>
        /** Last launched drill, kept after it ends (survives a view remount). */
        getLastLaunch: () => Promise<TrainerLaunchInfo | null>
        /** Upload state of a finished run (saved / pending retry / failed) and its effect on the assigned drill. */
        getSyncStatus: (scenario: string, completedAt: string) => Promise<import('./lib/trainer-sync').TrainerSyncOutcome | null>
        /** Signed-in account's runs waiting to upload and those not saved (changes: `trainer:upload-status`). */
        getUploadStatus: () => Promise<import('./lib/trainer-sync').TrainerUploadStatus>
        /** Signed-in account's runs that could not be saved (refused, or not uploaded within 7 days), with the reason. */
        getUnsavedRuns: () => Promise<import('./lib/trainer-sync').TrainerUnsavedRun[]>
        /** Sends those runs again, now or once online. Resolves with how many went back to the upload queue. */
        retryUnsaved: () => Promise<number>
        /** Focus metric → allowed trainer drills (API rulebook); null when signed out or offline. */
        getDrillRulebook: (game?: string) => Promise<import('./lib/drill-rulebook').DrillRulebook | null>
        getHistory: (comparison?: import('./lib/training-result-metrics').TrainingComparisonRequest) => Promise<TrainingHistory | null>
        /** `game` asks for that game's plan (newer API); League gets null (no aim trainer). */
        getPlan: (game?: string) => Promise<SharedTrainingPlan | null>
        /** `game` lists only that game's drills (newer API); without it, every game. */
        getCoachingDrills: (game?: string) => Promise<CoachingDrill[]>
        /** The signed-in player's source review/matches; null when unavailable or signed out. */
        getDrillMoments: (id: number) => Promise<unknown | null>
        /** POST /api/drills/{id}/dismiss ("Not now"). */
        dismissCoachingDrill: (id: number) => Promise<{ ok: true } | { ok: false; error: string }>
        /** DELETE /api/training/sessions/{id} (owner only, can't be undone). A run already gone counts as removed. */
        removeRun: (id: number) => Promise<{ ok: true } | { ok: false; error: string }>
        getCorrelation: () => Promise<string[]>
        getBenchmark: () => Promise<TrainingBenchmark | null>
        /** Practice's trainer data, each part "ok" or "failed" (offline) apart from empty; null when signed out. */
        getPracticeData: (game?: string) => Promise<import('./lib/practice-trainer-data').PracticeDataReply | null>
        /** `scoringVersion`: the board for those scoring rules (API ≥ Nov 2026); left out, the API's newest for the drill. */
        getLeaderboard: (scenario: string, period?: 'week' | 'month' | 'all', difficulty?: string, durationSeconds?: number, scoringVersion?: number) => Promise<TrainerLeaderboardEntry[]>
        /** Whether the account appears on leaderboards (PUT/GET /api/profile/privacy `leaderboard_opt_in`). */
        getLeaderboardVisibility: () => Promise<{ ok: true; visible: boolean } | { ok: false; error: string }>
        setLeaderboardVisibility: (visible: boolean) => Promise<{ ok: true; visible: boolean } | { ok: false; error: string }>
      }
      deadlock: {
        listReplays: () => Promise<{
          files: Array<{ name: string; path: string; sizeBytes: number; modifiedAt: number }>
          dir: string
          exists: boolean
        }>
        openReplaysFolder: () => Promise<{ ok: boolean }>
        openAnalyze: () => Promise<{ ok: boolean }>
        openResults: (jobId: string) => Promise<{ ok: boolean }>
        openDashboard: () => Promise<{ ok: boolean }>
        openConnectSteam: () => Promise<{ ok: boolean }>
        searchPlayers: (query: string) => Promise<Array<{ account_id: number; personaname: string }>>
        lookupPlayer: (accountId: number) => Promise<{ account_id: number; personaname: string } | null>
        connectAccount: (accountId: number) => Promise<{ ok: boolean; error?: string }>
        getStats: (opts?: { fresh?: boolean }) => Promise<{
          stats: DeadlockProfileStats | null
          linked: boolean
          error: 'not_authenticated' | 'fetch_failed' | null
        }>
        getAnalyses: (limit?: number) => Promise<DeadlockAnalysisItem[]>
        uploadDemo: (demoPath: string) => Promise<{ ok: true; jobId: string } | { ok: false; error: string }>
        getDetectionStatus: () => Promise<{
          phase: string
          mapName: string | null
          heroKey: string | null
          logPath: string | null
          logReceiving: boolean
          logGrowing: boolean
          lastLogLine: string
          replayLive: boolean
          condebugLikely: boolean
          replayDir: string | null
          readyToRecord: boolean
          matchLive: boolean
          liveKills: number
          liveDeaths: number
          lobbyMatchId: number | null
          logCandidates: Array<{ path: string; size: number; exists: boolean }>
          steamCacheDir?: string | null
          activeMatchId?: number | null
          hasReplaySalt?: boolean
          knownMatchCount?: number
        }>
        getAnalysisDetail: (jobId: string) => Promise<{ ok: true; detail: unknown } | { ok: false; error: string }>
        /** Starts a cloud review of this recording's replay (uses 1 analysis). Confirm with the player first. */
        reviewReplay: (recordingId: string) => Promise<{ ok: true; jobId: string } | { ok: false; error: string }>
        ensureCondebug: () => Promise<{
          ok: boolean
          alreadyConfigured: boolean
          needsGameRestart: boolean
          error?: string
        }>
      }
      cs2: {
        findFaceitMatch: (rec: { startedAtMs: number; endedAtMs?: number | null; map?: string | null }) => Promise<import('./components/v3/games/cs2-faceit-attach').FaceitLookup>
        attachFaceitMatch: (recordingId: string, matchId: string) => Promise<{ ok: boolean; jobId?: string; error?: string; already?: boolean }>
        getFaceitLink: (recordingId: string) => Promise<{ matchId: string; jobId: string; linkedAt: number } | null>
        getAnalysisDetail: (jobId: string) => Promise<{ ok: true; analysis: unknown; source: string | null } | { ok: false; error: string }>
        detectDemoDir: () => Promise<{ dir: string | null; root: string | null }>
        listDemos: () => Promise<{
          files: Array<{ name: string; path: string; sizeBytes: number; modifiedAt: number }>
          dir: string | null
          exists: boolean
        }>
        openDemosFolder: () => Promise<{ ok: boolean }>
        openAnalyze: () => Promise<{ ok: boolean }>
        openDashboard: () => Promise<{ ok: boolean }>
        openConnectFaceit: () => Promise<{ ok: boolean }>
        connectFaceit: (nickname: string) => Promise<{ ok: boolean; error?: string }>
        getAnalyses: (limit?: number) => Promise<Cs2AnalysisItem[]>
        getProfile: () => Promise<{
          identity: { steam_display_name: string | null; steam_id: string | null; linked: boolean }
          valve_stats: {
            matches_tracked: number
            avg_kd: number | null
            premier_rating: number | null
            map_breakdown: Array<{ map: string; matches: number }>
            source: string
          }
          faceit: {
            connected: boolean
            nickname?: string
            elo?: number | null
            level?: number | null
            synced_at?: string | null
          }
        } | null>
        syncIdentity: (steamDisplayName: string) => Promise<{ ok: boolean }>
        getFaceitConnection: () => Promise<{
          connected: boolean
          nickname?: string
          elo?: number | null
          level?: number | null
          synced_at?: string | null
          has_auto_sync?: boolean
        }>
      }
      lol: {
        getAnalyses: (limit?: number) => Promise<LolAnalysisItem[]>
        getRecentMatches: (force?: boolean) => Promise<LolMatchSummary[]>
        /** Same list plus the Riot error state (`riot_unavailable`, reason, partial). */
        getRecentMatchesResult?: (force?: boolean) => Promise<import('./lib/lol-recent').LolRecentResult>
        openAnalyze: () => Promise<{ ok: boolean }>
        openHistory: () => Promise<{ ok: boolean }>
        openResults: (analysisId: number | string) => Promise<{ ok: boolean }>
        openConnectRiot: () => Promise<{ ok: boolean }>
        getRank: () => Promise<import('./lib/lol-progress').LolRankPayload | null>
        listAccounts: () => Promise<{ ok: boolean; accounts: LolLinkedAccount[]; max: number | null; error?: string }>
        addAccount: (input: { riot_name: string; riot_tag: string; platform: string }) => Promise<{ ok: boolean; error?: string; limit?: boolean }>
        setMainAccount: (id: number) => Promise<{ ok: boolean; error?: string }>
        removeAccount: (id: number) => Promise<{ ok: boolean; error?: string }>
        getFocus: () => Promise<import('./lib/focus').Focus | null>
        getAnalysis: (id: number) => Promise<unknown>
        analyzeMatch: (matchId: string) => Promise<{ ok: boolean; analysis_id?: number; error?: string }>
      }
      deepLink: {
        takePending: () => Promise<{ kind: 'roster-join'; coachId: number } | { kind: 'open-analysis'; game: 'valorant' | 'cs2' | 'deadlock' | 'lol'; analysisId: number } | { kind: 'open-cloud-storage' } | null>
      }
      forgeRank: {
        prestige: () => Promise<{ success: boolean; forge_rank?: ForgeRankInfo; message?: string }>
      }
      discord: {
        setState: (state: 'idle' | 'reviewing') => Promise<void>
        getStatus: () => Promise<{
          connected: boolean
          enabled: boolean
          buttonsRegistered: boolean
          buttonLabels: string[]
          details: string | null
          state: string | null
        }>
      }
      on: (channel: string, callback: (...args: unknown[]) => void) => (() => void)
    }
  }
}
