import { describe, expect, it } from 'vitest'
import { linkableMatchId, matchLinkFields, recordingForMatch } from './match-link-fields'

const RIOT = '2f1b2a7c-1111-4222-8333-944455556666'

describe('match link fields', () => {
  it('sends only ids the server can link, and never guesses', () => {
    expect(linkableMatchId('valorant', RIOT.toUpperCase())).toBe(RIOT.toUpperCase())
    expect(linkableMatchId('valorant', 'm-1')).toBeNull()
    expect(linkableMatchId('deadlock', 136745267)).toBe('136745267')
    expect(linkableMatchId('lol', 'EUW1_7123456789')).toBe('EUW1_7123456789')
    // A bare League game id has no region; CS2 has no agreed match id yet.
    expect(linkableMatchId('lol', '7123456789')).toBeNull()
    expect(linkableMatchId('cs2', '3000000000000000001')).toBe('3000000000000000001')
    expect(linkableMatchId('cs2', 'demo-0a1b')).toBe('demo-0a1b')
    expect(linkableMatchId('cs2', 'my match')).toBeNull()
    expect(matchLinkFields({ recordingUid: 'rec', game: 'cs2', matchId: null })).toEqual({ recording_uid: 'rec' })
    expect(matchLinkFields({ recordingUid: ' ', game: 'valorant', matchId: '' })).toEqual({})
  })

  it('finds the full recording of a match before a clips-only session, whatever the id case', () => {
    const rows = [
      { id: 'clips', game: 'valorant', matchId: RIOT, clipsOnly: true },
      { id: 'full', game: 'valorant', matchId: RIOT.toUpperCase() },
      { id: 'other', game: 'lol', matchId: RIOT },
    ]
    expect(recordingForMatch(rows, 'valorant', RIOT)?.id).toBe('full')
    expect(recordingForMatch(rows, 'cs2', RIOT)).toBeNull()
    expect(recordingForMatch(rows, 'valorant', null)).toBeNull()
  })
})
