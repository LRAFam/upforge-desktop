import { describe, expect, it } from 'vitest'
import { deepLinkRoute } from './deep-link-route'

describe('deepLinkRoute', () => {
  it('opens Coaches with the invite in the new design', () => {
    expect(deepLinkRoute({ kind: 'roster-join', coachId: 12 }, true))
      .toEqual({ type: 'route', location: { path: '/rosters', query: { join: '1', invite: '12' } } })
  })
  it('falls back to the web invite page in the old design', () => {
    expect(deepLinkRoute({ kind: 'roster-join', coachId: 12 }, false)).toEqual({ type: 'web', path: '/coaches/12#join-roster' })
  })
  it('ignores anything else', () => {
    for (const bad of [null, undefined, {}, { kind: 'other', coachId: 1 }, { kind: 'roster-join', coachId: '1' }, { kind: 'roster-join', coachId: 0 }, { kind: 'roster-join', coachId: 1.5 }]) {
      expect(deepLinkRoute(bad, true)).toBeNull()
    }
  })
})

describe('deepLinkRoute · analysis results', () => {
  it('opens analyses in the app in both designs', () => {
    for (const ui of [true, false]) {
      expect(deepLinkRoute({ kind: 'open-analysis', game: 'cs2', analysisId: 77 }, ui)).toEqual({ type: 'analysis', game: 'cs2', analysisId: 77 })
    }
  })
  it('rejects bad games and ids', () => {
    for (const bad of [
      { kind: 'open-analysis', game: 'dota', analysisId: 1 },
      { kind: 'open-analysis', game: 'lol', analysisId: 0 },
      { kind: 'open-analysis', game: 'lol', analysisId: '5' },
      { kind: 'open-analysis', game: 'lol', analysisId: 1.5 },
      { kind: 'open-analysis', analysisId: 1 },
    ]) expect(deepLinkRoute(bad, true)).toBeNull()
  })
})

describe('deepLinkRoute · cloud storage', () => {
  it('opens the Cloud storage page in both designs', () => {
    for (const ui of [true, false]) {
      expect(deepLinkRoute({ kind: 'open-cloud-storage' }, ui)).toEqual({ type: 'route', location: { path: '/cloud-storage', query: {} } })
    }
  })
})

describe('deepLinkRoute · checkout complete', () => {
  it('hands the checkout return to the resume logic in both designs', () => {
    for (const ui of [true, false]) expect(deepLinkRoute({ kind: 'checkout-complete' }, ui)).toEqual({ type: 'checkout-complete' })
  })
})

describe('deepLinkRoute · home, report, practice', () => {
  const uuid = '0b1e2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d'
  it('opens Home', () => {
    expect(deepLinkRoute({ kind: 'open-home' }, true)).toEqual({ type: 'route', location: { path: '/dashboard', query: {} } })
  })
  it('opens the match report at the round', () => {
    expect(deepLinkRoute({ kind: 'open-report', game: 'valorant', matchId: uuid, round: 11 }, true))
      .toEqual({ type: 'route', location: { path: `/report/${uuid}`, query: { round: '11' } } })
    expect(deepLinkRoute({ kind: 'open-report', game: 'deadlock', matchId: '77', round: null }, false))
      .toEqual({ type: 'route', location: { path: '/report/77', query: { game: 'deadlock' } } })
  })
  it('opens the trainer on the saved drill, or the drill library', () => {
    expect(deepLinkRoute({ kind: 'open-practice', drillId: 8 }, true))
      .toEqual({ type: 'route', location: { path: '/training', query: { appointmentDrill: '8', game: 'valorant' } } })
    expect(deepLinkRoute({ kind: 'open-practice', drillId: null }, true)).toEqual({ type: 'route', location: { path: '/training', query: {} } })
  })
  it('rejects bad values', () => {
    for (const bad of [
      { kind: 'open-report', game: 'lol', matchId: uuid, round: null },
      { kind: 'open-report', game: 'valorant', matchId: '../x', round: null },
      { kind: 'open-report', game: 'valorant', matchId: uuid, round: 0 },
      { kind: 'open-report', game: 'valorant', matchId: uuid, round: 100 },
      { kind: 'open-report', game: 'valorant', matchId: uuid, round: '3' },
      { kind: 'open-practice', drillId: 0 },
      { kind: 'open-practice', drillId: '8' },
      { kind: 'open-practice', drillId: 1.5 },
    ]) expect(deepLinkRoute(bad, true)).toBeNull()
  })
})
