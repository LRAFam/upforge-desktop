/**
 * League starting report from the player's own recent games, read from the League Client's local
 * match history (the same list the client shows on its profile page). Off unless the API turns on
 * `features.lol_local_history` (and `lol_local_reports`) for the signed-in account.
 *
 * Read-only: GET requests to the local client only, for the signed-in player's own games. It never
 * clicks, queues, accepts or changes anything in the client.
 *
 * Endpoints (community LCU references; Riot does not document or support the client API):
 * - `/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=20` — recent games
 *   (`{ games: { games: [...] } }`; each game lists only the local player).
 * - `/lol-match-history/v1/games/{gameId}` — one game with all ten players (`participants`,
 *   `participantIdentities`, `teams`; Match-V4 style stats).
 * - `/lol-game-data/assets/v1/champion-summary.json` — champion id → name.
 *
 * Each game becomes an `upforge.lol_local_match.v1` payload with `sources.history = true` and goes
 * through the same upload queue as end-of-game reports (the API stores each game once).
 * No Electron imports (unit-tested); index.ts wires auth, paths and the API.
 */
import fs from 'fs'
import path from 'path'
import { normalizeLolQueueId } from './lol-lcu-api'
import {
  LOL_LOCAL_MATCH_SCHEMA,
  lolPatchFromVersion,
  type LolLocalIdentity,
  type LolLocalMatchPayload,
  type LolLocalParticipant,
  type LolLocalTeam,
  type LolPosition,
} from './lol-local-match'
import { readLolLocalIdentity, type LolReportOutcome } from './lol-local-match-service'

type Log = { info: (...a: unknown[]) => void; warn: (...a: unknown[]) => void }

export const LOL_HISTORY_LIST_PATH = '/lol-match-history/v1/products/lol/current-summoner/matches?begIndex=0&endIndex=20'
export const lolHistoryGamePath = (gameId: number): string => `/lol-match-history/v1/games/${gameId}`
export const LOL_CHAMPION_SUMMARY_PATH = '/lol-game-data/assets/v1/champion-summary.json'

/** Ranked Solo/Duo and Flex: what the starting report reads (normals, ARAM etc. are left out). */
export const LOL_HISTORY_QUEUES: readonly number[] = [420, 440]
/** The starting report reads up to 10 games. */
export const LOL_HISTORY_MAX_GAMES = 10
/** The starting report needs at least this many ranked games. */
export const LOL_HISTORY_MIN_GAMES = 3
/** A finished import is not repeated; a short one (fewer than 3 games) is tried again after this. */
export const LOL_HISTORY_RETRY_MS = 24 * 60 * 60 * 1000

// ── LCU shapes (only the fields read) ──────────────────────────────────────────

export interface LcuHistoryStats {
  win?: boolean
  kills?: number
  deaths?: number
  assists?: number
  champLevel?: number
  totalMinionsKilled?: number
  neutralMinionsKilled?: number
  goldEarned?: number
  totalDamageDealtToChampions?: number
  totalDamageTaken?: number
  damageDealtToObjectives?: number
  visionScore?: number
  wardsPlaced?: number
  wardsKilled?: number
  visionWardsBoughtInGame?: number
  perk0?: number
  gameEndedInEarlySurrender?: boolean
  item0?: number; item1?: number; item2?: number; item3?: number; item4?: number; item5?: number; item6?: number
}

export interface LcuHistoryParticipant {
  participantId?: number
  teamId?: number
  championId?: number
  spell1Id?: number
  spell2Id?: number
  stats?: LcuHistoryStats
  timeline?: { lane?: string; role?: string }
}

export interface LcuHistoryIdentity {
  participantId?: number
  player?: { puuid?: string; gameName?: string; tagLine?: string; summonerName?: string; platformId?: string }
}

export interface LcuHistoryTeam {
  teamId?: number
  win?: string
  towerKills?: number
  dragonKills?: number
  baronKills?: number
  riftHeraldKills?: number
  inhibitorKills?: number
  hordeKills?: number
}

export interface LcuHistoryGame {
  gameId?: number
  platformId?: string
  queueId?: number
  mapId?: number
  gameMode?: string
  gameVersion?: string
  gameCreation?: number
  /** Seconds. */
  gameDuration?: number
  participants?: LcuHistoryParticipant[]
  participantIdentities?: LcuHistoryIdentity[]
  teams?: LcuHistoryTeam[]
}

export interface LcuHistoryList {
  games?: { games?: LcuHistoryGame[] }
}

export interface LcuChampionSummary {
  id?: number
  name?: string
  alias?: string
}

// ── Small readers ──────────────────────────────────────────────────────────────

function int(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** Champion id → name (Match-V5 style alias, e.g. "MonkeyKing"), from the client's own game data. */
export function lolChampionNames(summary: unknown): Map<number, string> {
  const out = new Map<number, string>()
  if (!Array.isArray(summary)) return out
  for (const c of summary as LcuChampionSummary[]) {
    const id = int(c?.id)
    const name = str(c?.alias) ?? str(c?.name)
    if (id !== null && id > 0 && name) out.set(id, name)
  }
  return out
}

/** Match-V4 style lane/role → position. Bottom lane support is UTILITY; NONE/unknown → null. */
export function lolHistoryPosition(timeline: LcuHistoryParticipant['timeline']): LolPosition | null {
  const lane = timeline?.lane?.trim().toUpperCase()
  const role = timeline?.role?.trim().toUpperCase()
  if (lane === 'TOP') return 'TOP'
  if (lane === 'JUNGLE') return 'JUNGLE'
  if (lane === 'MIDDLE' || lane === 'MID') return 'MIDDLE'
  if (lane === 'BOTTOM' || lane === 'BOT') return role === 'DUO_SUPPORT' || role === 'SUPPORT' ? 'UTILITY' : 'BOTTOM'
  return null
}

function isRemake(game: LcuHistoryGame): boolean {
  return (game.participants ?? []).some(p => p?.stats?.gameEndedInEarlySurrender === true)
}

/** Ranked, not a remake, with an id: worth reading in full. */
export function isStartingReportGame(game: LcuHistoryGame): boolean {
  const queue = int(game.queueId)
  return int(game.gameId) !== null && queue !== null && LOL_HISTORY_QUEUES.includes(queue) && !isRemake(game)
}

// ── Payload ────────────────────────────────────────────────────────────────────

/**
 * One full game from `/lol-match-history/v1/games/{id}` → contract payload. Returns null when a
 * required field is unknown (game id, platform, local puuid, or the local player is not in the game).
 * Values not in the history (timeline events, per-minute snapshots) are empty — never estimated.
 */
export function buildLolHistoryPayload(
  game: LcuHistoryGame,
  identity: LolLocalIdentity,
  champions: Map<number, string> = new Map(),
): LolLocalMatchPayload | null {
  const gameId = int(game.gameId)
  const puuid = str(identity.puuid)
  const platformId = (str(game.platformId) ?? str(identity.platformId))?.toUpperCase() ?? null
  if (!gameId || gameId <= 0 || !puuid || !platformId) return null

  const idents = new Map<number, NonNullable<LcuHistoryIdentity['player']>>()
  for (const i of game.participantIdentities ?? []) {
    const pid = int(i?.participantId)
    if (pid !== null && i?.player) idents.set(pid, i.player)
  }

  const participants: LolLocalParticipant[] = (game.participants ?? []).map((p, index) => {
    const player = idents.get(int(p.participantId) ?? -1)
    const s = p.stats ?? {}
    const name = str(player?.gameName)
    const tag = str(player?.tagLine)
    const summoner = str(player?.summonerName)
    const riotId = name && tag ? `${name}#${tag}` : summoner?.includes('#') ? summoner : null
    const championId = int(p.championId)
    const items = [s.item0, s.item1, s.item2, s.item3, s.item4, s.item5, s.item6]
      .map(int).filter((i): i is number => i !== null && i > 0)
    const spells = [int(p.spell1Id), int(p.spell2Id)].filter((x): x is number => x !== null && x > 0)
    return {
      participant_index: index,
      team_id: int(p.teamId),
      champion: championId !== null ? champions.get(championId) ?? null : null,
      champion_id: championId,
      position: lolHistoryPosition(p.timeline),
      riot_id: riotId,
      is_local: !!player?.puuid && player.puuid === puuid,
      level: int(s.champLevel),
      kills: int(s.kills),
      deaths: int(s.deaths),
      assists: int(s.assists),
      cs: int(s.totalMinionsKilled),
      neutral_cs: int(s.neutralMinionsKilled),
      gold_earned: int(s.goldEarned),
      damage_to_champions: int(s.totalDamageDealtToChampions),
      damage_taken: int(s.totalDamageTaken),
      damage_to_objectives: int(s.damageDealtToObjectives),
      vision_score: int(s.visionScore),
      wards_placed: int(s.wardsPlaced),
      wards_killed: int(s.wardsKilled),
      control_wards_bought: int(s.visionWardsBoughtInGame),
      items: items.length ? items : null,
      summoner_spells: spells.length ? spells : null,
      keystone_id: int(s.perk0) || null,
    }
  }).filter(p => p.team_id !== null)

  const local = participants.find(p => p.is_local) ?? null
  if (!local) return null

  let winningTeamId: number | null = null
  const winner = (game.teams ?? []).find(t => str(t?.win)?.toLowerCase() === 'win')
  if (winner && int(winner.teamId) !== null) winningTeamId = int(winner.teamId)
  else {
    const localWin = (game.participants ?? [])[local.participant_index]?.stats?.win
    if (typeof localWin === 'boolean' && local.team_id !== null) {
      winningTeamId = localWin ? local.team_id : (local.team_id === 100 ? 200 : 100)
    }
  }

  const teams: LolLocalTeam[] = [100, 200].filter(id => participants.some(p => p.team_id === id)).map((teamId) => {
    const members = participants.filter(p => p.team_id === teamId)
    const t = (game.teams ?? []).find(x => int(x?.teamId) === teamId)
    return {
      team_id: teamId,
      kills: members.every(m => m.kills !== null) ? members.reduce((a, m) => a + (m.kills ?? 0), 0) : null,
      towers: int(t?.towerKills),
      dragons: int(t?.dragonKills),
      barons: int(t?.baronKills),
      heralds: int(t?.riftHeraldKills),
      inhibitors: int(t?.inhibitorKills),
      grubs: int(t?.hordeKills),
    }
  })

  const queueId = int(game.queueId)
  const length = int(game.gameDuration)
  const created = int(game.gameCreation)
  const endedAt = created !== null && created > 0 ? new Date(created + (length ?? 0) * 1000).toISOString() : null
  const localRiotId = identity.gameName && identity.tagLine ? `${identity.gameName}#${identity.tagLine}` : local.riot_id

  return {
    schema: LOL_LOCAL_MATCH_SCHEMA,
    game_id: gameId,
    platform_id: platformId,
    queue_id: queueId,
    queue_label: queueId !== null ? normalizeLolQueueId(queueId).queueLabel : null,
    game_mode: str(game.gameMode),
    map_id: int(game.mapId),
    game_length_s: length,
    ended_at: endedAt,
    patch: lolPatchFromVersion(game.gameVersion),
    local_player: { puuid, riot_id: localRiotId, team_id: local.team_id, participant_index: local.participant_index },
    winning_team_id: winningTeamId,
    participants,
    teams,
    events: [],
    local_snapshots: [],
    sources: { eog: false, live_events: false, live_snapshots: false, history: true },
    recording_id: null,
  }
}

// ── Reader ─────────────────────────────────────────────────────────────────────

export interface LolHistoryReaderDeps<L> {
  findLockfile: () => L | null
  get: <T>(lockfile: L, apiPath: string) => Promise<T>
}

export type LolHistoryReadCode = 'ok' | 'client_closed' | 'no_identity' | 'history_unavailable'

export interface LolHistoryReadResult {
  code: LolHistoryReadCode
  /** Ranked, non-remake games in the list (before the cap). */
  listed: number
  payloads: LolLocalMatchPayload[]
}

/**
 * Read the signed-in player's recent ranked games from the local client (newest first, capped).
 * GET only. Never throws; a game that cannot be read is skipped.
 */
export async function readLolRecentRankedGames<L>(
  deps: LolHistoryReaderDeps<L>,
  opts: { max?: number } = {},
): Promise<LolHistoryReadResult> {
  const lockfile = deps.findLockfile()
  if (!lockfile) return { code: 'client_closed', listed: 0, payloads: [] }
  const identity = await readLolLocalIdentity(lockfile, deps.get)
  if (!identity.puuid) return { code: 'no_identity', listed: 0, payloads: [] }

  let list: LcuHistoryList | null = null
  try { list = await deps.get<LcuHistoryList>(lockfile, LOL_HISTORY_LIST_PATH) } catch { list = null }
  const games = list?.games?.games
  if (!Array.isArray(games)) return { code: 'history_unavailable', listed: 0, payloads: [] }

  const wanted = games
    .filter(isStartingReportGame)
    .sort((a, b) => (int(b.gameCreation) ?? 0) - (int(a.gameCreation) ?? 0))
  const picked = wanted.slice(0, opts.max ?? LOL_HISTORY_MAX_GAMES)

  let champions = new Map<number, string>()
  try { champions = lolChampionNames(await deps.get<unknown>(lockfile, LOL_CHAMPION_SUMMARY_PATH)) } catch { /* names stay null */ }

  const payloads: LolLocalMatchPayload[] = []
  for (const g of picked) {
    let full: LcuHistoryGame | null = null
    try { full = await deps.get<LcuHistoryGame>(lockfile, lolHistoryGamePath(int(g.gameId)!)) } catch { full = null }
    // Full game only: the list entry has just the local player, so team numbers (kill
    // participation, damage share) would be wrong. A game whose detail can't be read is skipped.
    const payload = full ? buildLolHistoryPayload(full, identity, champions) : null
    if (payload) payloads.push(payload)
  }
  return { code: 'ok', listed: wanted.length, payloads }
}

// ── Once-per-account marker ────────────────────────────────────────────────────

export interface LolHistoryMark { userId: number; puuid: string | null; at: number; sent: number }

/** Small JSON file in userData: which accounts already had their history read. */
export class LolHistoryMarker {
  constructor(private readonly file: string, private readonly log?: Log) {}

  get(userId: number): LolHistoryMark | null {
    return this.read().find(m => m.userId === userId) ?? null
  }

  set(mark: LolHistoryMark): void {
    const all = this.read().filter(m => m.userId !== mark.userId)
    all.push(mark)
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(this.file, JSON.stringify(all.slice(-20)))
    } catch (err) {
      this.log?.warn('[LolHistory] Could not save marker:', (err as Error)?.message)
    }
  }

  private read(): LolHistoryMark[] {
    try {
      const raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as unknown
      return Array.isArray(raw)
        ? raw.filter((m): m is LolHistoryMark => !!m && typeof m === 'object' && typeof (m as LolHistoryMark).userId === 'number')
        : []
    } catch {
      return []
    }
  }
}

// ── Orchestration ──────────────────────────────────────────────────────────────

export interface LolHistoryImportDeps {
  /** API flags `features.lol_local_reports` and `features.lol_local_history` for the signed-in account. */
  enabled: () => boolean
  currentUserId: () => number | null
  read: () => Promise<LolHistoryReadResult>
  queue: { submit: (userId: number, payload: LolLocalMatchPayload) => Promise<LolReportOutcome> }
  marker: Pick<LolHistoryMarker, 'get' | 'set'>
  /** Ask the API to build the League starting report (POST); resolves true once it is ready. */
  buildStartingReport: () => Promise<boolean>
  now?: () => number
  log?: Log
}

export type LolHistoryImportResult =
  | { status: 'disabled' | 'signed_out' | 'already_done' | LolHistoryReadCode }
  | { status: 'imported'; sent: number; queued: number; reportReady: boolean }

/** Already read for this account: done with enough games, or a short read less than a day ago. */
export function lolHistoryAlreadyDone(mark: LolHistoryMark | null, now: number): boolean {
  if (!mark) return false
  return mark.sent >= LOL_HISTORY_MIN_GAMES || now - mark.at < LOL_HISTORY_RETRY_MS
}

/**
 * Read recent ranked games once per account and send them; with 3 or more, ask for the starting
 * report. No-op unless the API switches are on. Safe to call often (marker + caller's in-flight guard).
 */
export async function runLolHistoryImport(deps: LolHistoryImportDeps): Promise<LolHistoryImportResult> {
  const now = deps.now ?? Date.now
  if (!deps.enabled()) return { status: 'disabled' }
  const userId = deps.currentUserId()
  if (userId === null) return { status: 'signed_out' }
  if (lolHistoryAlreadyDone(deps.marker.get(userId), now())) return { status: 'already_done' }

  const res = await deps.read()
  // Client closed or not signed in: try again on the next tick, no marker.
  if (res.code !== 'ok') return { status: res.code }
  if (deps.currentUserId() !== userId || !deps.enabled()) return { status: 'signed_out' }

  let sent = 0
  let queued = 0
  for (const p of res.payloads) {
    const outcome = await deps.queue.submit(userId, p)
    if (outcome === 'sent') sent++
    else if (outcome === 'queued') queued++
  }
  const stored = sent + queued
  deps.marker.set({ userId, puuid: res.payloads[0]?.local_player.puuid ?? null, at: now(), sent: stored })
  deps.log?.info(`[LolHistory] listed=${res.listed} read=${res.payloads.length} sent=${sent} queued=${queued}`)

  let reportReady = false
  if (sent >= LOL_HISTORY_MIN_GAMES) {
    try { reportReady = await deps.buildStartingReport() } catch { reportReady = false }
  }
  return { status: 'imported', sent, queued, reportReady }
}
