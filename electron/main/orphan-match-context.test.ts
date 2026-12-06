import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RiotLocalApi } from './riot-local-api'
import { RecordingSessionLog, orphanRecordingMatchContext } from './recording-session-log'
import {
  ORPHAN_RECOVERY_RETRY_MAX_AGE_MS,
  buildOrphanValorantTimeline,
  orphanRecordingTimingFromStat,
  seedOrphanValorantTimeline,
  shouldRetryOrphanRecovery,
} from './orphan-recording-recovery'
import { valorantModule } from './analyse-modules/valorant'
import { hasRichMatchData } from './match-data-quality'
import { readMainRuntimeSource } from './__tests__/main-runtime-source'
import type { MatchData } from './riot-types'

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd() } }))

const ME = '30d439c3-44dd-514e-9c38-13d1301ba0b0'
const ENEMY = '659c42ea-73f7-5ad0-926e-7f5364b5fe75'
const MATCH_ID = 'a1b2c3d4-0000-4000-8000-000000000001'
const JETT = 'add6443a-41bd-e414-f6ad-e58d267f4e95'
const START = Date.parse('2026-11-29T20:00:00Z')
const END = START + 32 * 60_000
const FILE = 'C:\\Videos\\UpForge\\2026-11-29 20-00-00.mp4'

function matchDetails(gameStartMillis = START + 60_000): Record<string, unknown> {
  return {
    matchInfo: {
      matchId: MATCH_ID, mapId: '/Game/Maps/Ascent/Ascent', queueID: 'competitive',
      gameStartMillis, gameLengthMillis: 30 * 60_000,
    },
    players: [
      { subject: ME, teamId: 'Blue', characterId: JETT, gameName: 'Player', tagLine: 'EUW', stats: { kills: 1, deaths: 0, assists: 0 } },
      { subject: ENEMY, teamId: 'Red', characterId: '', stats: { kills: 0, deaths: 1, assists: 0 } },
    ],
    kills: [{
      round: 0, timeSinceGameStartMillis: 60_000, timeSinceRoundStartMillis: 20_000,
      killer: ME, victim: ENEMY, assistants: [], finishingDamage: { damageType: 'Weapon', damageItem: '' },
    }],
    roundResults: [],
  }
}

type RiotInternals = {
  region: string | null
  ownPuuid: string | null
  accessToken: string | null
  entitlementsToken: string | null
  lockfileData: { port: number; password: string } | null
}

/** Riot Client closed: no lockfile, no tokens (a fresh app start after the PC was off). */
function closedRiotClient(): RiotLocalApi {
  const api = new RiotLocalApi()
  vi.spyOn(api, 'initAuth').mockResolvedValue(false)
  return api
}

function openRiotClient(api: RiotLocalApi): void {
  Object.assign(api as unknown as RiotInternals, {
    region: 'eu', ownPuuid: ME, accessToken: 'access', entitlementsToken: 'ent',
  })
}

describe('a match whose save was cut off when the player closed Valorant and the PC went off', () => {
  let dir: string
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-orphan-ctx-'))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Pin "now" to just after the match: readiness depends on the recording's age, and a real
    // clock made this test start failing once the fixed match date left the sync window.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(END + 5 * 60_000)
  })
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function recordAndStopBeforeSave(): RecordingSessionLog {
    const logPath = path.join(dir, 'recording-sessions.json')
    const live = new RecordingSessionLog(logPath)
    live.begin('valorant', START)
    // In-match notes (overlay poll) and the match-end note before stop() waits for Riot.
    live.noteMatch('valorant', START, { map: 'Ascent', gameMode: 'COMPETITIVE' })
    live.noteMatch('valorant', START, { matchId: MATCH_ID, agent: 'Jett', puuid: ME, region: 'eu', playerName: 'Player', playerTag: 'EUW' })
    // App/PC stopped here: no end(), no recordings.json row. Next launch reads the log from disk.
    return new RecordingSessionLog(logPath)
  }

  it('keeps map, agent and Riot match id for the stranded file, then finishes once Riot Client is open', async () => {
    const restarted = recordAndStopBeforeSave()
    const context = orphanRecordingMatchContext({ path: FILE, modifiedAtMs: END }, restarted.list())
    expect(context).toMatchObject({ map: 'Ascent', agent: 'Jett', matchId: MATCH_ID, puuid: ME })

    const timing = orphanRecordingTimingFromStat({ birthtimeMs: START, mtimeMs: END })
    if (timing.status !== 'ok') throw new Error('expected timing')
    const timeline = seedOrphanValorantTimeline(buildOrphanValorantTimeline(timing, { name: null, tag: null }), context)
    expect(timeline.matchId).toBe(MATCH_ID)
    expect(timeline.map).toBeNull() // Riot's details fill this; the row label comes from context

    const row = {
      game: 'valorant', recordedAt: START, timeline, orphanedImport: true as const,
      orphanRecoveryError: null as string | null, clipsOnly: false, matchId: MATCH_ID, path: '',
      gameMode: 'COMPETITIVE',
    }
    expect(valorantModule.isReady(row).state).toBe('waiting_match_data')

    // 1) Riot Client still closed: a retryable failure, never a terminal "unknown".
    const api = closedRiotClient()
    const history = vi.spyOn(api as unknown as { _fetchRecentMatchHistory: () => Promise<unknown> }, '_fetchRecentMatchHistory')
    const first = await api.recoverOrphanedTimelineMatchDetails(timeline)
    expect(first).toEqual({ status: 'unavailable', reason: 'riot_auth_missing' })
    row.orphanRecoveryError = first.status === 'recovered' ? null : first.reason
    expect(shouldRetryOrphanRecovery(row, hasRichMatchData, END + 60_000)).toBe(true)
    const waiting = valorantModule.isReady(row)
    expect(waiting.state).toBe('waiting_match_data')
    expect(waiting.message).toMatch(/next time Valorant or Riot Client is open/)

    // 2) Next time Riot Client is open: fetch that exact match (no history guess) and fill map/agent.
    openRiotClient(api)
    const fetchDetails = vi.spyOn(api as unknown as { _fetchMatchDetails: (id: string) => Promise<unknown> }, '_fetchMatchDetails')
      .mockResolvedValue(matchDetails())
    const second = await api.recoverOrphanedTimelineMatchDetails(timeline)
    expect(second).toEqual({ status: 'recovered', matchId: MATCH_ID })
    expect(fetchDetails).toHaveBeenCalledWith(MATCH_ID)
    expect(history).not.toHaveBeenCalled()
    expect(timeline.map).toBe('Ascent')
    expect(timeline.agent).toBe('Jett')
    expect(hasRichMatchData(timeline)).toBe(true)
  })

  it('stops retrying and says so when the saved match id does not fit the recording', async () => {
    const timing = orphanRecordingTimingFromStat({ birthtimeMs: START, mtimeMs: END })
    if (timing.status !== 'ok') throw new Error('expected timing')
    const timeline = seedOrphanValorantTimeline(buildOrphanValorantTimeline(timing, { name: null, tag: null }), { matchId: MATCH_ID })
    const api = closedRiotClient()
    openRiotClient(api)
    vi.spyOn(api as unknown as { _fetchMatchDetails: (id: string) => Promise<unknown> }, '_fetchMatchDetails')
      .mockResolvedValue(matchDetails(START + 5 * 60 * 60_000))
    const result = await api.recoverOrphanedTimelineMatchDetails(timeline)
    expect(result).toEqual({ status: 'missing', reason: 'no_aligned_match' })
    const row = {
      game: 'valorant', recordedAt: START, timeline, orphanedImport: true, orphanRecoveryError: 'no_aligned_match',
      clipsOnly: false, matchId: MATCH_ID, path: '', gameMode: 'COMPETITIVE',
    }
    expect(shouldRetryOrphanRecovery(row, hasRichMatchData, END)).toBe(false)
    expect(valorantModule.isReady(row).state).toBe('unavailable')
  })

  it('bounds automatic retries by age', () => {
    const timeline = buildOrphanValorantTimeline({ status: 'ok', startTimeMs: START, endTimeMs: END, source: 'fs.birthtimeMs+fs.mtimeMs' }, { name: null, tag: null })
    const row = { game: 'valorant', recordedAt: START, timeline, orphanedImport: true, orphanRecoveryError: 'riot_auth_missing' }
    expect(shouldRetryOrphanRecovery(row, hasRichMatchData, START + ORPHAN_RECOVERY_RETRY_MAX_AGE_MS - 1)).toBe(true)
    expect(shouldRetryOrphanRecovery(row, hasRichMatchData, START + ORPHAN_RECOVERY_RETRY_MAX_AGE_MS + 1)).toBe(false)
    expect(shouldRetryOrphanRecovery({ ...row, game: 'cs2' }, hasRichMatchData, START)).toBe(false)
    expect(shouldRetryOrphanRecovery({ ...row, matchStatsSyncPaused: true }, hasRichMatchData, START)).toBe(false)
  })
})

describe('session log match context', () => {
  let dir: string
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-session-ctx-')) })
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }) })

  it('never writes a match onto another session and never erases known values', () => {
    const log = new RecordingSessionLog(path.join(dir, 's.json'))
    log.begin('valorant', 1_000)
    log.end('C:\\rec\\first.mp4', 2_000)
    // A match that never started recording carries no session start: nothing is written.
    log.noteMatch('valorant', null, { map: 'Bind' })
    log.noteMatch('valorant', 5_000, { map: 'Bind' })
    log.noteMatch('cs2', 1_000, { map: 'de_dust2' })
    expect(log.list()[0]!.match).toBeUndefined()

    log.noteMatch('valorant', 1_000, { map: 'Ascent', agent: 'Jett' })
    log.noteMatch('valorant', 1_000, { map: '', agent: null, matchId: MATCH_ID })
    expect(log.list()[0]!.match).toEqual({ map: 'Ascent', agent: 'Jett', matchId: MATCH_ID })
  })

  it('only copies context onto a file the session surely owned', () => {
    const sessions = [
      { game: 'valorant', startedAt: 1_000, endedAt: 3_000_000, outputPath: 'C:\\rec\\other.mp4', match: { map: 'Bind' } },
    ]
    // Covered by time, but that session stopped into a different file: another match.
    expect(orphanRecordingMatchContext({ path: 'C:\\rec\\this.mp4', modifiedAtMs: 2_000_000 }, sessions)).toBeNull()
    expect(orphanRecordingMatchContext({ path: 'C:\\rec\\other_upforge.mp4', modifiedAtMs: null }, sessions)).toEqual({ map: 'Bind' })
    const unfinished = [{ game: 'valorant', startedAt: 1_000, endedAt: null, outputPath: null, match: { agent: 'Sova' } }]
    expect(orphanRecordingMatchContext({ path: 'C:\\rec\\this.mp4', modifiedAtMs: 2_000_000 }, unfinished)).toEqual({ agent: 'Sova' })
  })
})

describe('Riot token refresh after Riot Client restarts', () => {
  afterEach(() => vi.restoreAllMocks())

  it('re-reads the lockfile when the saved port no longer answers', async () => {
    const api = new RiotLocalApi()
    const internals = api as unknown as RiotInternals & { _refreshTokens: () => Promise<void>; _fetchLocal: (p: string) => Promise<unknown> }
    internals.lockfileData = { port: 1111, password: 'old' }
    internals.accessToken = 'expired'
    vi.spyOn(api, 'readLockfile').mockImplementation(() => {
      internals.lockfileData = { port: 2222, password: 'new' }
      return internals.lockfileData
    })
    vi.spyOn(internals, '_fetchLocal').mockImplementation(async () => {
      if (internals.lockfileData?.port === 1111) throw new Error('ECONNREFUSED')
      return { subject: ME, accessToken: 'fresh', token: 'ent' }
    })
    await internals._refreshTokens()
    expect(internals.accessToken).toBe('fresh')
  })
})

describe('match-end wiring (source)', () => {
  const source = readMainRuntimeSource('main-match-detection.ts', 'main-session.ts')
  it('saves the live match context before stop() waits for Riot stats', () => {
    const fn = source.slice(source.indexOf('async function handleMatchEndSerial('))
    const note = fn.indexOf('noteLiveMatchContext(game)')
    const stop = fn.indexOf('stopValorantTimeline: () => mainProcess.riotLocalApi.stop()', fn.indexOf('Promise.all(['))
    expect(note).toBeGreaterThan(-1)
    expect(note).toBeLessThan(stop)
  })
  it('labels stranded files from the saved context', () => {
    const fn = source.slice(source.indexOf('function scanForOrphanedRecordings('), source.indexOf('function isLegacyBareValorantOrphan('))
    expect(fn).toContain('orphanRecordingMatchContext(')
    expect(fn).toContain('map: context?.map ?? null')
    expect(fn).toContain('seedOrphanValorantTimeline(')
  })
})
