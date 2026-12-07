import { describe, expect, it } from 'vitest'
import { hasDemoKillRows, hasRichMatchData, hasRichMatchDataForGame, timelineNeedsEnrichRefresh, shouldScheduleLateClipRetry, valorantMatchStatsPollIntervalMs } from './match-data-quality'
import type { MatchData } from './riot-types'

function sparseTimeline(): MatchData {
  return {
    game: 'valorant',
    matchId: '00000000-0000-4000-8000-0000000000b1',
    puuid: 'x',
    region: 'br',
    queueId: 'competitive',
    map: 'Haven',
    agent: null,
    gameMode: 'COMPETITIVE',
    playerName: 'SamplePlayer',
    playerTag: '0000',
    matchStartTime: 1,
    gameplayStartTime: 2,
    recordingStartTime: 3,
    roundScores: [{ allyScore: 11, enemyScore: 13, detectedAt: 4 }],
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
    startTime: 1,
    endTime: 2,
    videoSyncOffsetMs: -8000,
  }
}

function roundSummary(overrides: Partial<MatchData['roundSummaries'][number]> = {}): MatchData['roundSummaries'][number] {
  return {
    roundNumber: 0,
    winningTeam: 'Blue',
    ceremony: null,
    endTime: 0,
    playerStats: null,
    spikePlanted: false,
    spikeSite: null,
    spikePlanter: null,
    spikeDefused: false,
    spikeDefuser: null,
    spikeDetonated: false,
    playerGold: null,
    playerAbilities: null,
    playerGotFirstBlood: false,
    playerWasFirstBlood: false,
    playerSpent: null,
    playerLoadoutValue: null,
    playerWeapon: null,
    playerArmor: null,
    playerDamageDealt: null,
    ...overrides,
  }
}

describe('hasRichMatchData', () => {
  it('returns false for skeleton timeline (analysis #380 case)', () => {
    expect(hasRichMatchData(sparseTimeline())).toBe(false)
  })

  it('returns true when finalStats has kills', () => {
    const tl = sparseTimeline()
    tl.finalStats = {
      kills: 14,
      deaths: 10,
      assists: 3,
      score: 220,
      summonerName: 'SamplePlayer',
      agent: 'Chamber',
      team: 'Blue',
      level: 100,
      headshotPct: 30,
      adr: 140,
      accountLevel: 200,
    }
    expect(hasRichMatchData(tl)).toBe(true)
  })

  it('returns false when finalStats are all zero', () => {
    const tl = sparseTimeline()
    tl.finalStats = {
      kills: 0,
      deaths: 0,
      assists: 0,
      score: 0,
      summonerName: 'SamplePlayer',
      agent: 'Chamber',
      team: 'Blue',
      level: 100,
      headshotPct: 0,
      adr: 0,
      accountLevel: 200,
    }
    expect(hasRichMatchData(tl)).toBe(false)
  })

  it('returns false when only roundSummaries exist (no kills)', () => {
    const tl = sparseTimeline()
    tl.roundSummaries = [roundSummary({ roundNumber: 1 })]
    expect(hasRichMatchData(tl)).toBe(false)
  })
})

describe('hasDemoKillRows (CS2 / Deadlock Analyse bar, #607)', () => {
  const kda = { kills: 14, deaths: 10, assists: 3 } as MatchData['finalStats']

  it('K/D/A totals alone are not demo data', () => {
    const tl = sparseTimeline()
    tl.finalStats = kda
    expect(hasRichMatchData(tl)).toBe(true)
    expect(hasDemoKillRows(tl)).toBe(false)
    expect(hasRichMatchDataForGame('cs2', tl)).toBe(false)
    expect(hasRichMatchDataForGame('deadlock', tl)).toBe(false)
    expect(hasRichMatchDataForGame('valorant', tl)).toBe(true)
  })

  it('an empty killEvents does not hide playerKills', () => {
    const tl = sparseTimeline()
    tl.killEvents = []
    tl.playerKills = [{ EventID: 1 } as MatchData['playerKills'][number]]
    expect(hasDemoKillRows(tl)).toBe(true)
  })

  it('live console-log kill rows do not count', () => {
    const tl = sparseTimeline()
    tl.killEvents = [{ EventID: 1 } as MatchData['killEvents'][number]]
    tl.killRowsSource = 'live_log'
    expect(hasDemoKillRows(tl)).toBe(false)
  })
})

describe('timelineNeedsEnrichRefresh', () => {
  it('needs refresh when there are no kills or rounds', () => {
    expect(timelineNeedsEnrichRefresh(sparseTimeline())).toBe(true)
  })

  it('does not need refresh once kill events exist', () => {
    const tl = sparseTimeline()
    tl.killEvents = [{ EventID: 1, EventName: 'ChampionKill', EventTime: 1 } as MatchData['killEvents'][number]]
    expect(timelineNeedsEnrichRefresh(tl)).toBe(false)
  })

  it('does not block on missing plant coords or spatial plants when kills exist', () => {
    const tl = sparseTimeline()
    tl.killEvents = [{ EventID: 1, EventName: 'ChampionKill', EventTime: 1 } as MatchData['killEvents'][number]]
    tl.roundSummaries = [roundSummary({
      roundNumber: 1,
      spikePlanted: true,
      spikeSite: 'A',
      spikePlanter: 'You',
    })]
    tl.spikePlants = [{
      EventID: 110,
      EventName: 'SpikePlanted',
      EventTime: 1,
      planter: 'You',
      site: 'A',
      plantLocation: null,
      round: 1,
    } as unknown as MatchData['spikePlants'][number]]
    expect(timelineNeedsEnrichRefresh(tl)).toBe(false)
  })

  it('does not need refresh when only round summaries exist', () => {
    const tl = sparseTimeline()
    tl.roundSummaries = [roundSummary()]
    expect(timelineNeedsEnrichRefresh(tl)).toBe(false)
  })
})

describe('shouldScheduleLateClipRetry', () => {
  it('returns false when timeline already has kills', () => {
    const tl = sparseTimeline()
    tl.playerKills = [{ EventID: 1, EventName: 'ChampionKill', EventTime: 1 } as MatchData['playerKills'][number]]
    expect(shouldScheduleLateClipRetry('valorant', tl, 'match-1')).toBe(false)
  })

  it('returns true for sparse valorant timeline', () => {
    expect(shouldScheduleLateClipRetry('valorant', sparseTimeline(), null)).toBe(true)
  })

  it('returns true for sparse cs2/deadlock timelines', () => {
    expect(shouldScheduleLateClipRetry('cs2', sparseTimeline(), null)).toBe(true)
    expect(shouldScheduleLateClipRetry('deadlock', sparseTimeline(), null)).toBe(true)
  })
})

describe('valorantMatchStatsPollIntervalMs', () => {
  it('backs off as the recording ages', () => {
    expect(valorantMatchStatsPollIntervalMs(60_000)).toBe(15_000)
    expect(valorantMatchStatsPollIntervalMs(5 * 60_000)).toBe(30_000)
    expect(valorantMatchStatsPollIntervalMs(15 * 60_000)).toBe(60_000)
    expect(valorantMatchStatsPollIntervalMs(45 * 60_000)).toBe(120_000)
  })

  it('slows further while OBS is recording', () => {
    expect(valorantMatchStatsPollIntervalMs(30_000, true)).toBe(60_000)
  })
})
