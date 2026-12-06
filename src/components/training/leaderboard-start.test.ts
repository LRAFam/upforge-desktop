import { describe, expect, it } from 'vitest'
import { DEFAULT_LEADERBOARD_START, leaderboardStart } from './leaderboard-start'

const run = (scenario: string, completed_at: string, difficulty = 'hard', duration_seconds = 30) => ({ scenario, completed_at, duration_seconds, metadata: { difficulty } })

describe('leaderboardStart', () => {
  it('opens on the newest run’s drill and settings (the board Practice ranks you on)', () => {
    const s = leaderboardStart([run('flick', '2026-12-01T10:00:00Z'), run('microflick', '2026-12-05T10:00:00Z')], ['flick', 'microflick'])
    expect(s).toEqual({ scenario: 'microflick', difficulty: 'hard', duration_seconds: 30 })
  })
  it('skips drills not on the board for this game and unknown settings', () => {
    expect(leaderboardStart([run('valo_only', '2026-12-05T10:00:00Z')], ['flick'])).toEqual(DEFAULT_LEADERBOARD_START)
    expect(leaderboardStart([run('flick', '2026-12-05T10:00:00Z', 'weird', 45)], ['flick'])).toEqual({ scenario: 'flick', difficulty: 'medium', duration_seconds: 60 })
  })
  it('falls back to the default with no runs', () => {
    expect(leaderboardStart(null, ['flick'])).toEqual(DEFAULT_LEADERBOARD_START)
  })
})
