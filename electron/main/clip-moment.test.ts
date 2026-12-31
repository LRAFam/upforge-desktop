import { describe, expect, it } from 'vitest'
import { bookmarkMoment, eventMoment } from './clip-moment'
import type { KillEvent, MatchData } from './riot-types'

const kill = (round: number, gameMs: number, roundMs: number): KillEvent => ({
  EventID: 1, EventName: 'ChampionKill', EventTime: null, killerName: 'x', victimName: 'y', assistants: [],
  round, timeSinceGameStartMillis: gameMs, timeSinceRoundStartMillis: roundMs, videoOffsetMs: gameMs + 10_000,
})
// Rounds start at 0 s, 100 s and 300 s; the round after 100 s is number 1, then 3 (2 had no kills).
const timeline = { killEvents: [kill(0, 30_000, 30_000), kill(1, 120_000, 20_000), kill(3, 320_000, 20_000)] } as unknown as MatchData

describe('clip moment', () => {
  it('leaves out event ids that a later fetch renumbers, and times nobody measured', () => {
    const event = { EventID: 900_003, EventName: 'k', EventTime: null }
    expect(eventMoment('cs2', 'kill', event)).toEqual({ gameTimeMs: null, roundTimeMs: null, eventKind: 'kill', eventRef: null })
    expect(eventMoment('deadlock', 'kill', { ...event, EventID: 4 }).eventRef).toBeNull()
    expect(eventMoment('lol', 'objective', { ...event, EventID: 4 }).eventRef).toBe('objective:4')
  })

  it('gives a hotkey clip a round only when it is certain', () => {
    expect(bookmarkMoment(timeline, 60_000)).toMatchObject({ gameTimeMs: 50_000, round: 0, roundTimeMs: 50_000 })
    // Seconds from the round change, and after a round whose end is unknown.
    expect(bookmarkMoment(timeline, 108_000)).toMatchObject({ gameTimeMs: 98_000, round: null, roundTimeMs: null })
    expect(bookmarkMoment(timeline, 230_000)).toMatchObject({ gameTimeMs: 220_000, round: null })
    expect(bookmarkMoment(null, 60_000)).toMatchObject({ gameTimeMs: null, round: null, eventKind: 'other' })
  })
})
