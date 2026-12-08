import { describe, expect, it } from 'vitest'
import { pinLabel, pinsAt, replayPinsFrom } from './replay-pins'

// Shaped like the coach review annotations the API returns once a roster review is sent.
const notes = [
  { id: 3, round_number: 7, video_offset_ms: null, replay_t_ms: 512340, map_x: 0.31, map_y: 0.62,
    drawing: [{ from: [0.3, 0.6], to: [0.35, 0.5], arrow: true }], body: 'Hold the corner.' },
  { id: 1, round_number: 2, video_offset_ms: 5000, replay_t_ms: null, body: 'Video note' },
  { id: 2, round_number: 2, replay_t_ms: 90000, map_x: '0.5', map_y: '0.4', drawing: null, body: 'Early' },
  { id: 4, round_number: null, replay_t_ms: 1000, body: 'No round' },
  { id: 5, round_number: 3, replay_t_ms: 2000, map_x: 1.4, map_y: 0.2, drawing: [{ from: [0.1], to: [0.2, 0.2] }], body: 'Bad' },
]

describe('coach replay pins', () => {
  it('keeps notes with a replay moment and round, in match order', () => {
    const pins = replayPinsFrom(notes)
    expect(pins.map((p) => p.id)).toEqual([2, 5, 3])
    expect(pins[0]).toEqual({ id: 2, round: 2, t: 90000, x: 0.5, y: 0.4, lines: [], body: 'Early' })
    expect(pins[1]).toMatchObject({ x: null, y: null, lines: [] })
    expect(replayPinsFrom(undefined)).toEqual([])
  })

  it('shows a pin near its moment in its round only', () => {
    const pins = replayPinsFrom(notes)
    expect(pinsAt(pins, 7, 512340).map((p) => p.id)).toEqual([3])
    expect(pinsAt(pins, 7, 509000)).toEqual([])
    expect(pinsAt(pins, 6, 512340)).toEqual([])
  })

  it('labels with the round clock the viewer shows', () => {
    const r = { n: 7, start_ms: 400000, buy_end_ms: 429000, end_ms: 560000, attacker: null, winner: null, result: null,
      plant_ms: null, defuse_ms: null, plant_x: null, plant_y: null }
    expect(pinLabel({ round: 7, t: 512340 }, r)).toBe('R7 · 0:16')
    expect(pinLabel({ round: 7, t: 520000 }, { ...r, plant_ms: 510000 })).toBe('R7 · 0:35 spike')
    expect(pinLabel({ round: 7, t: 1 }, null)).toBe('R7')
  })
})
