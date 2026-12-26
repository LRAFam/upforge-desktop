import { describe, expect, it } from 'vitest'
import {
  DUEL_WINDOW_AFTER_MS,
  DUEL_WINDOW_BEFORE_MS,
  MAX_DUEL_MOMENTS,
  MAX_WIN_DUEL_MOMENTS,
  duelMomentsForUpload,
  pickDuelMoments,
  pickWinDuelMoments,
} from './moment-picker'
import type { MatchData } from './riot-types'

function death(
  round: number,
  offsetMs: number,
  isolated = false,
  callout = 'A Site',
  opts: { alliesAlive?: number; traded?: boolean } = {},
) {
  const alliesAlive = opts.alliesAlive ?? (isolated ? 2 : 2)
  return {
    round,
    videoOffsetMs: offsetMs,
    spatial: {
      isolated,
      callout,
      alliesNearby: isolated ? 0 : 2,
      alliesAlive,
      traded: opts.traded ?? false,
    },
  }
}

function kill(round: number, offsetMs: number, weapon = 'Vandal', callout = 'A Main') {
  return {
    round,
    videoOffsetMs: offsetMs,
    weapon,
    spatial: { isolated: false, callout, alliesNearby: 1 },
  }
}

describe('moment-picker', () => {
  it('returns empty when no deaths', () => {
    expect(pickDuelMoments(null)).toEqual([])
    expect(pickDuelMoments({ playerDeaths: [] } as unknown as MatchData)).toEqual([])
  })

  it('builds 10s windows and caps at MAX_DUEL_MOMENTS', () => {
    const deaths = Array.from({ length: 12 }, (_, i) => death(i, 60_000 + i * 30_000))
    const timeline = { playerDeaths: deaths } as unknown as MatchData
    const moments = pickDuelMoments(timeline)
    expect(moments.length).toBe(MAX_DUEL_MOMENTS)
    expect(moments[0].window_start_ms).toBe(60_000 - DUEL_WINDOW_BEFORE_MS)
    expect(moments[0].window_end_ms).toBe(60_000 + DUEL_WINDOW_AFTER_MS)
    expect(moments[0].trigger).toBe('player_death')
  })

  it('prioritises isolated deaths and repeat callouts', () => {
    const timeline = {
      playerDeaths: [
        death(0, 10_000, false, 'Mid'),
        death(1, 50_000, true, 'A Site'),
        death(2, 90_000, false, 'A Site'),
        death(3, 130_000, false, 'B Site'),
      ],
    } as unknown as MatchData

    const moments = pickDuelMoments(timeline, 2)
    expect(moments.map((m) => m.video_offset_ms)).toContain(50_000)
    expect(moments.map((m) => m.video_offset_ms)).toContain(90_000)
  })

  it('does not boost last-alive deaths over untraded far deaths', () => {
    const timeline = {
      playerDeaths: [
        death(0, 10_000, true, 'Mid', { alliesAlive: 0, traded: false }),
        death(1, 50_000, true, 'A Site', { alliesAlive: 2, traded: false }),
      ],
    } as unknown as MatchData

    const moments = pickDuelMoments(timeline, 1)
    expect(moments[0].video_offset_ms).toBe(50_000)
    expect(moments[0].far_from_team).toBe(true)
    expect(moments[0].allies_alive).toBe(2)
  })

  it('down-ranks traded far deaths vs untraded', () => {
    const timeline = {
      playerDeaths: [
        death(0, 10_000, true, 'Mid', { alliesAlive: 2, traded: true }),
        death(1, 50_000, true, 'A Site', { alliesAlive: 2, traded: false }),
      ],
    } as unknown as MatchData

    const moments = pickDuelMoments(timeline, 1)
    expect(moments[0].video_offset_ms).toBe(50_000)
    expect(moments[0].traded).toBe(false)
  })

  it('picks win duel moments from player kills', () => {
    const timeline = {
      playerKills: [
        kill(0, 20_000, 'Vandal', 'A Main'),
        kill(0, 55_000, 'Operator', 'Mid'),
        kill(1, 95_000, 'Vandal', 'B Site'),
      ],
      playerDeaths: [death(0, 12_000, false, 'A Main')],
    } as unknown as MatchData

    const wins = pickWinDuelMoments(timeline)
    expect(wins.length).toBeGreaterThan(0)
    expect(wins.length).toBeLessThanOrEqual(MAX_WIN_DUEL_MOMENTS)
    expect(wins.every((m) => m.trigger === 'player_kill')).toBe(true)
    expect(wins.every((m) => m.polarity === 'positive')).toBe(true)
  })

  it('groups a multi-kill spree into one window spanning all kills', () => {
    // Ace: 5 kills ~1.5s apart in the same round.
    const timeline = {
      playerKills: [
        kill(3, 100_000, 'AK-47', 'A Site'),
        kill(3, 101_500, 'AK-47', 'A Site'),
        kill(3, 103_000, 'AK-47', 'A Site'),
        kill(3, 104_500, 'AK-47', 'A Site'),
        kill(3, 106_000, 'AK-47', 'A Site'),
      ],
      playerDeaths: [],
    } as unknown as MatchData

    const wins = pickWinDuelMoments(timeline)

    // Whole spree becomes ONE moment, not five single-kill clips.
    expect(wins.length).toBe(1)
    expect(wins[0].kill_count).toBe(5)
    // Window covers before the first kill through after the last kill.
    expect(wins[0].window_start_ms).toBe(100_000 - DUEL_WINDOW_BEFORE_MS)
    expect(wins[0].window_end_ms).toBe(106_000 + DUEL_WINDOW_AFTER_MS)
  })

  it('keeps separate rounds as separate kill windows', () => {
    const timeline = {
      playerKills: [
        kill(1, 40_000, 'Vandal', 'Mid'),
        kill(2, 90_000, 'Vandal', 'B Site'),
      ],
      playerDeaths: [],
    } as unknown as MatchData

    const wins = pickWinDuelMoments(timeline)
    expect(wins.length).toBe(2)
    expect(wins.every((m) => m.kill_count === 1)).toBe(true)
  })

  it('merges death and win moments for upload', () => {
    const timeline = {
      game: 'valorant',
      playerDeaths: [death(0, 40_000, true, 'A Site')],
      playerKills: [kill(0, 20_000)],
    } as unknown as MatchData

    const moments = duelMomentsForUpload(timeline)
    expect(moments.some((m) => m.trigger === 'player_death')).toBe(true)
    expect(moments.some((m) => m.trigger === 'player_kill')).toBe(true)
    expect(moments[0].video_offset_ms).toBeLessThan(moments[moments.length - 1].video_offset_ms)
  })

  it('builds duel moments for cs2 desktop timelines', () => {
    const timeline = {
      game: 'cs2',
      playerDeaths: [death(2, 120_000, true, 'B Site')],
      playerKills: [kill(1, 80_000, 'AK-47', 'Mid')],
    } as unknown as MatchData

    const moments = duelMomentsForUpload(timeline)
    expect(moments.length).toBeGreaterThan(0)
    expect(moments.every((m) => m.moment_id.startsWith('death-') || m.moment_id.startsWith('kill-'))).toBe(true)
  })
})

it('selects recorded events before ranking so unavailable high-value moments do not consume slots', () => {
  const recorded = Array.from({ length: 8 }, (_, i) => death(i, 20_000 + i * 30_000, false, 'Unknown'))
  const unavailable = Array.from({ length: 8 }, (_, i) => death(8 + i, 600_000 + i * 30_000, true))
  const timeline = {
    game: 'cs2', recordingDurationMs: 498_530,
    playerDeaths: [...recorded, ...unavailable], playerKills: [],
  } as unknown as MatchData
  const moments = duelMomentsForUpload(timeline)
  expect(moments).toHaveLength(8)
  expect(moments.every(m => m.video_offset_ms < 498_530)).toBe(true)
  expect(timeline.playerDeaths).toHaveLength(16)
})

it.each(['cs2', 'deadlock', 'valorant'] as const)('skips %s events clamped to frame zero (before the recording) but keeps them in the match stats', (game) => {
  const timeline = {
    game, recordingDurationMs: 1_239_800,
    playerDeaths: [death(1, 0, true), death(2, 95_000, true)],
    playerKills: [kill(1, 0, 'Vandal', 'Mid'), kill(3, 140_000, 'Vandal', 'Mid')],
  } as unknown as MatchData
  const moments = duelMomentsForUpload(timeline)
  // Before: death-r2-0 and kill-r2-0 @ 0-2000ms were requested and cut from the first two seconds of the file.
  expect(moments.map((m) => [m.moment_id, m.window_start_ms, m.window_end_ms])).toEqual([
    ['death-r3-95000', 87_000, 97_000],
    ['kill-r4-140000', 132_000, 142_000],
  ])
  expect(timeline.playerDeaths).toHaveLength(2)
  expect(timeline.playerKills).toHaveLength(2)
})

it('clips the window at the file end and excludes events outside the recording', () => {
  const timeline = {
    game: 'valorant', recordingDurationMs: 1_766_570,
    playerDeaths: [death(20, 1_793_958), death(19, 1_766_000), death(0, -1000)],
    playerKills: [],
  } as unknown as MatchData
  const moments = duelMomentsForUpload(timeline)
  expect(moments).toHaveLength(1)
  expect(moments[0].video_offset_ms).toBe(1_766_000)
  expect(moments[0].window_end_ms).toBe(1_766_570)
})

it('sends whole milliseconds only, so a fractional offset cannot reject the upload', () => {
  const timeline = {
    game: 'valorant', recordingDurationMs: 300_000.7,
    playerDeaths: [death(0, 40_123.6, true, 'A Site')],
    playerKills: [kill(1, 299_000.4), kill(1, 299_500.2)],
  } as unknown as MatchData
  const moments = duelMomentsForUpload(timeline)
  expect(moments.length).toBeGreaterThan(0)
  for (const m of moments) {
    expect(Number.isInteger(m.video_offset_ms)).toBe(true)
    expect(Number.isInteger(m.window_start_ms)).toBe(true)
    expect(Number.isInteger(m.window_end_ms)).toBe(true)
  }
  expect(moments.find(m => m.trigger === 'player_death')?.video_offset_ms).toBe(40_124)
})
