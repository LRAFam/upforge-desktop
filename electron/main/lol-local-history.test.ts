import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import {
  buildLolHistoryPayload,
  isStartingReportGame,
  LOL_CHAMPION_SUMMARY_PATH,
  LOL_HISTORY_LIST_PATH,
  LOL_HISTORY_RETRY_MS,
  lolChampionNames,
  lolHistoryAlreadyDone,
  lolHistoryGamePath,
  lolHistoryPosition,
  LolHistoryMarker,
  readLolRecentRankedGames,
  runLolHistoryImport,
  type LcuHistoryGame,
  type LcuHistoryList,
  type LolHistoryImportDeps,
  type LolHistoryReadResult,
} from './lol-local-history'
import { lolLocalHistoryEnabled, LOL_LOCAL_MATCH_SCHEMA, type LolLocalIdentity, type LolLocalMatchPayload } from './lol-local-match'

const fixture = <T>(name: string) => JSON.parse(fs.readFileSync(path.join(__dirname, '__fixtures__', name), 'utf8')) as T
const LIST = fixture<LcuHistoryList>('lol-match-history-list.json')
const GAME = fixture<LcuHistoryGame>('lol-match-history-game.json')
const CHAMPS = [{ id: 103, name: 'Ahri', alias: 'Ahri' }, { id: 222, name: 'Jinx', alias: 'Jinx' }, { id: 62, name: 'Wukong', alias: 'MonkeyKing' }]

const IDENTITY: LolLocalIdentity = {
  puuid: 'fixture-local-puuid-0001', gameName: 'Adam Plays', tagLine: 'UPF', platformId: 'EUW1', gameVersion: '16.23.725.1234',
}

/** Fake League client: answers the read-only GETs from the fixtures; full game for every listed id. */
function fakeClient(opts: { list?: unknown; failGame?: number; noPuuid?: boolean } = {}) {
  const calls: string[] = []
  const get = async <T>(_lock: string, apiPath: string): Promise<T> => {
    calls.push(apiPath)
    if (apiPath === '/lol-summoner/v1/current-summoner') {
      return (opts.noPuuid ? {} : { puuid: IDENTITY.puuid, gameName: 'Adam Plays', tagLine: 'UPF' }) as T
    }
    if (apiPath === '/lol-platform-config/v1/namespaces/LoginDataPacket/platformId') return 'EUW1' as T
    if (apiPath === '/lol-patch/v1/game-version') return IDENTITY.gameVersion as T
    if (apiPath === LOL_HISTORY_LIST_PATH) {
      if (opts.list === 'throw') throw new Error('HTTP 404')
      return (opts.list ?? LIST) as T
    }
    if (apiPath === LOL_CHAMPION_SUMMARY_PATH) return CHAMPS as T
    const m = /\/lol-match-history\/v1\/games\/(\d+)$/.exec(apiPath)
    if (m) {
      const id = Number(m[1])
      if (id === opts.failGame) throw new Error('HTTP 500')
      return { ...GAME, gameId: id } as T
    }
    throw new Error(`unexpected ${apiPath}`)
  }
  return { get, calls }
}

describe('League match history helpers', () => {
  it('maps champion ids to Match-V5 style names', () => {
    const names = lolChampionNames(CHAMPS)
    expect(names.get(62)).toBe('MonkeyKing')
    expect(names.get(103)).toBe('Ahri')
    expect(lolChampionNames(null).size).toBe(0)
  })

  it('maps lane + role to a position', () => {
    expect(lolHistoryPosition({ lane: 'BOTTOM', role: 'DUO_SUPPORT' })).toBe('UTILITY')
    expect(lolHistoryPosition({ lane: 'BOTTOM', role: 'DUO_CARRY' })).toBe('BOTTOM')
    expect(lolHistoryPosition({ lane: 'MIDDLE', role: 'SOLO' })).toBe('MIDDLE')
    expect(lolHistoryPosition({ lane: 'NONE', role: 'NONE' })).toBeNull()
    expect(lolHistoryPosition(undefined)).toBeNull()
  })

  it('keeps ranked games and leaves out normals, ARAM and remakes', () => {
    const kept = LIST.games!.games!.filter(isStartingReportGame).map(g => g.gameId)
    expect(kept).toEqual([7400000001, 7400000003, 7400000005])
  })

  it('needs both API switches', () => {
    expect(lolLocalHistoryEnabled({ features: { lol_local_reports: true, lol_local_history: true } })).toBe(true)
    expect(lolLocalHistoryEnabled({ features: { lol_local_reports: true } })).toBe(false)
    expect(lolLocalHistoryEnabled({ features: { lol_local_history: true } })).toBe(false)
    expect(lolLocalHistoryEnabled(null)).toBe(false)
  })
})

describe('buildLolHistoryPayload', () => {
  const payload = buildLolHistoryPayload(GAME, IDENTITY, lolChampionNames(CHAMPS))!

  it('builds the local match contract from one full game', () => {
    expect(payload.schema).toBe(LOL_LOCAL_MATCH_SCHEMA)
    expect(payload.game_id).toBe(7400000003)
    expect(payload.platform_id).toBe('EUW1')
    expect(payload.queue_id).toBe(420)
    expect(payload.queue_label).toBe('Ranked Solo/Duo')
    expect(payload.patch).toBe('16.23')
    expect(payload.game_length_s).toBe(1800)
    expect(payload.ended_at).toBe(new Date(1765400000000 + 1800 * 1000).toISOString())
    expect(payload.sources).toEqual({ eog: false, live_events: false, live_snapshots: false, history: true })
    expect(payload.events).toEqual([])
    expect(payload.local_snapshots).toEqual([])
    expect(payload.participants).toHaveLength(10)
    expect(payload.winning_team_id).toBe(100)
  })

  it('marks the local player by puuid and reads their line', () => {
    const me = payload.participants.filter(p => p.is_local)
    expect(me).toHaveLength(1)
    expect(me[0]).toMatchObject({
      champion: 'Ahri', champion_id: 103, position: 'MIDDLE', riot_id: 'Adam Plays#UPF', team_id: 100,
      kills: 7, deaths: 2, assists: 8, cs: 210, neutral_cs: 12, vision_score: 22, keystone_id: 8010,
      items: [3071, 3047, 6630, 1036, 3340], summoner_spells: [4, 14],
    })
    expect(payload.local_player).toEqual({ puuid: IDENTITY.puuid, riot_id: 'Adam Plays#UPF', team_id: 100, participant_index: 2 })
  })

  it('reads team objectives and never sends other players by puuid', () => {
    expect(payload.teams.find(t => t.team_id === 100)).toMatchObject({ kills: 25, towers: 8, dragons: 3, barons: 1, grubs: 4 })
    expect(JSON.stringify(payload.participants)).not.toContain('fixture-other-puuid')
  })

  it('unknown champion names stay null, never guessed', () => {
    const p = buildLolHistoryPayload(GAME, IDENTITY)!
    expect(p.participants.every(x => x.champion === null)).toBe(true)
  })

  it('returns null without the local player, puuid or platform', () => {
    expect(buildLolHistoryPayload(GAME, { ...IDENTITY, puuid: 'someone-else' })).toBeNull()
    expect(buildLolHistoryPayload(GAME, { ...IDENTITY, puuid: null })).toBeNull()
    expect(buildLolHistoryPayload({ ...GAME, platformId: undefined }, { ...IDENTITY, platformId: null })).toBeNull()
  })

  it('falls back to the local win flag when teams are missing', () => {
    const p = buildLolHistoryPayload({ ...GAME, teams: [] }, IDENTITY)!
    expect(p.winning_team_id).toBe(100)
  })
})

describe('readLolRecentRankedGames', () => {
  it('reads only GET endpoints and returns ranked games newest first', async () => {
    const { get, calls } = fakeClient()
    const res = await readLolRecentRankedGames({ findLockfile: () => 'lock', get })
    expect(res.code).toBe('ok')
    expect(res.listed).toBe(3)
    expect(res.payloads.map(p => p.game_id)).toEqual([7400000005, 7400000003, 7400000001])
    expect(calls).toContain(lolHistoryGamePath(7400000005))
    expect(calls).not.toContain(lolHistoryGamePath(7400000002))
    expect(calls).not.toContain(lolHistoryGamePath(7400000004))
  })

  it('skips a game whose details cannot be read', async () => {
    const { get } = fakeClient({ failGame: 7400000003 })
    const res = await readLolRecentRankedGames({ findLockfile: () => 'lock', get })
    expect(res.payloads.map(p => p.game_id)).toEqual([7400000005, 7400000001])
  })

  it('caps the number of games read', async () => {
    const { get } = fakeClient()
    const res = await readLolRecentRankedGames({ findLockfile: () => 'lock', get }, { max: 1 })
    expect(res.payloads).toHaveLength(1)
  })

  it('reports why nothing was read', async () => {
    expect((await readLolRecentRankedGames({ findLockfile: () => null, get: fakeClient().get })).code).toBe('client_closed')
    expect((await readLolRecentRankedGames({ findLockfile: () => 'lock', get: fakeClient({ noPuuid: true }).get })).code).toBe('no_identity')
    expect((await readLolRecentRankedGames({ findLockfile: () => 'lock', get: fakeClient({ list: 'throw' }).get })).code).toBe('history_unavailable')
    expect((await readLolRecentRankedGames({ findLockfile: () => 'lock', get: fakeClient({ list: {} }).get })).code).toBe('history_unavailable')
  })
})

describe('runLolHistoryImport', () => {
  const payloads = (n: number): LolLocalMatchPayload[] =>
    Array.from({ length: n }, (_, i) => ({ ...buildLolHistoryPayload(GAME, IDENTITY)!, game_id: 7400000100 + i }))

  function deps(over: Partial<LolHistoryImportDeps> & { read?: () => Promise<LolHistoryReadResult> } = {}) {
    let mark: ReturnType<LolHistoryImportDeps['marker']['get']> = null
    const submit = vi.fn(async (_userId: number, _payload: LolLocalMatchPayload) => 'sent' as const)
    const buildStartingReport = vi.fn(async () => true)
    const d: LolHistoryImportDeps = {
      enabled: () => true,
      currentUserId: () => 7,
      read: async () => ({ code: 'ok', listed: 3, payloads: payloads(3) }),
      queue: { submit },
      marker: { get: () => mark, set: (m) => { mark = m } },
      buildStartingReport,
      now: () => 1_000_000_000,
      ...over,
    }
    return { d, submit, buildStartingReport, mark: () => mark }
  }

  it('does nothing when the switch is off', async () => {
    const read = vi.fn()
    const { d, submit } = deps({ enabled: () => false, read })
    expect(await runLolHistoryImport(d)).toEqual({ status: 'disabled' })
    expect(read).not.toHaveBeenCalled()
    expect(submit).not.toHaveBeenCalled()
  })

  it('does nothing when signed out', async () => {
    const { d } = deps({ currentUserId: () => null })
    expect(await runLolHistoryImport(d)).toEqual({ status: 'signed_out' })
  })

  it('sends each game once, asks for the starting report and remembers the account', async () => {
    const { d, submit, buildStartingReport, mark } = deps()
    expect(await runLolHistoryImport(d)).toEqual({ status: 'imported', sent: 3, queued: 0, reportReady: true })
    expect(submit).toHaveBeenCalledTimes(3)
    expect(submit.mock.calls[0]![0]).toBe(7)
    expect(buildStartingReport).toHaveBeenCalledTimes(1)
    expect(mark()).toMatchObject({ userId: 7, sent: 3 })
    // Second run: already done, nothing read or sent.
    expect(await runLolHistoryImport(d)).toEqual({ status: 'already_done' })
    expect(submit).toHaveBeenCalledTimes(3)
  })

  it('with fewer than 3 games: no report request, tried again after a day', async () => {
    const { d, buildStartingReport, mark } = deps({ read: async () => ({ code: 'ok', listed: 1, payloads: payloads(1) }) })
    expect(await runLolHistoryImport(d)).toMatchObject({ status: 'imported', sent: 1 })
    expect(buildStartingReport).not.toHaveBeenCalled()
    expect(lolHistoryAlreadyDone(mark(), 1_000_000_000 + 60_000)).toBe(true)
    expect(lolHistoryAlreadyDone(mark(), 1_000_000_000 + LOL_HISTORY_RETRY_MS + 1)).toBe(false)
  })

  it('client closed: nothing remembered, tried again next time', async () => {
    const { d, mark } = deps({ read: async () => ({ code: 'client_closed', listed: 0, payloads: [] }) })
    expect(await runLolHistoryImport(d)).toEqual({ status: 'client_closed' })
    expect(mark()).toBeNull()
  })

  it('stops if the account changes while reading', async () => {
    let user = 7
    const { d, submit } = deps({
      currentUserId: () => user,
      read: async () => { user = 8; return { code: 'ok', listed: 3, payloads: payloads(3) } },
    })
    expect(await runLolHistoryImport(d)).toEqual({ status: 'signed_out' })
    expect(submit).not.toHaveBeenCalled()
  })
})

describe('LolHistoryMarker', () => {
  it('keeps one mark per account on disk', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lol-history-')), 'mark.json')
    const m = new LolHistoryMarker(file)
    expect(m.get(1)).toBeNull()
    m.set({ userId: 1, puuid: 'p', at: 1, sent: 2 })
    m.set({ userId: 1, puuid: 'p', at: 2, sent: 4 })
    m.set({ userId: 2, puuid: null, at: 3, sent: 0 })
    const again = new LolHistoryMarker(file)
    expect(again.get(1)).toEqual({ userId: 1, puuid: 'p', at: 2, sent: 4 })
    expect(again.get(2)?.sent).toBe(0)
  })
})
