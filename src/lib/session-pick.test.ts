import { describe, expect, it } from 'vitest'
import type { PendingRecording } from '../env.d.ts'
import { habitDef, type FocusSample } from './active-focus'
import { lastSession, pickSessionReview } from './session-pick'

const MIN = 60_000
const NOW = 1_800_000_000_000
const rec = (id: string, minutesAgo: number, over: Partial<PendingRecording> = {}) => ({
  id, game: 'valorant', matchId: id.toUpperCase(), map: 'Ascent', agent: 'Jett', recordedAt: NOW - minutesAgo * MIN,
  hasLocalFile: true, analysisReadiness: { ready: true, state: 'ready' }, ...over,
}) as PendingRecording
const sample = (id: string, traded: number | null, deaths: number | null, over: Partial<FocusSample> = {}): FocusSample => ({
  matchId: id, playedAt: null, metrics: { traded_death_rate: traded }, rounds: 20, deaths, ...over,
})
const recordings = [rec('a', 200), rec('b', 140), rec('c', 80)]
const samples = [sample('a', 0.6, 15), sample('b', 0.5, 16), sample('c', 0.8, 10)]
const base = { recordings, samples, habit: habitDef('traded_death_rate'), reviewed: [], now: NOW }

describe('pickSessionReview', () => {
  it('suggests the match with the most of the focus habit, and says why', () => {
    expect(pickSessionReview(base)).toMatchObject({ recordingId: 'b', matchId: 'B', reason: '8 untraded deaths, the most of the 3 matches checked.' })
  })
  it('compares shares when a match has no count', () => {
    const shares = [sample('a', 0.6, null), sample('b', 0.5, 16), sample('c', 0.2, 10)]
    expect(pickSessionReview({ ...base, samples: shares })).toMatchObject({ recordingId: 'c', reason: 'Untraded deaths: 80%, the highest of the 3 matches checked.' })
  })
  it('clutches: the match with the most lost', () => {
    const s = (id: string, n: number, of: number) => sample(id, null, null, { counts: { clutch_win_rate: { n, of } } })
    expect(pickSessionReview({ ...base, habit: habitDef('clutch_win_rate'), samples: [s('a', 1, 2), s('b', 0, 3)] }))
      .toMatchObject({ recordingId: 'b', reason: '3 clutches lost, the most of the 2 matches checked.' })
  })
  it('waits until the session is over and does not bring up an old one', () => {
    expect(pickSessionReview({ ...base, recordings: [...recordings, rec('d', 30)] })).toBeNull()
    expect(pickSessionReview({ ...base, now: NOW + 25 * 60 * MIN })).toBeNull()
  })
  it('one a session: nothing once one is reviewed, on its way, or answered', () => {
    expect(pickSessionReview({ ...base, reviewed: ['c'] })).toBeNull()
    expect(pickSessionReview({ ...base, recordings: [recordings[0], recordings[1], rec('c', 80, { pipelineStatus: 'analysing' })] })).toBeNull()
    expect(pickSessionReview({ ...base, answeredAt: NOW - 10 * MIN })).toBeNull()
    expect(pickSessionReview({ ...base, answeredAt: NOW - 300 * MIN })).not.toBeNull()
  })
  it('stays quiet without a focus, with one measured match, or when the habit never happened', () => {
    expect(pickSessionReview({ ...base, habit: null })).toBeNull()
    expect(pickSessionReview({ ...base, samples: [samples[0]] })).toBeNull()
    expect(pickSessionReview({ ...base, samples: samples.map(s => ({ ...s, metrics: { traded_death_rate: 1 } })) })).toBeNull()
  })
  it('never suggests a match whose video is gone or not ready', () => {
    expect(pickSessionReview({ ...base, recordings: [recordings[0], rec('b', 140, { hasLocalFile: false }), recordings[2]] })?.recordingId).toBe('a')
  })
})

it('lastSession stops at a long gap', () => {
  expect(lastSession([rec('old', 600), ...recordings]).map(r => r.id)).toEqual(['a', 'b', 'c'])
})
