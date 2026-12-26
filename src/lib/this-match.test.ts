import { describe, expect, it } from 'vitest'
import {
  clipFilterFromQuery, clipInMatch, clipMatchLink, demoRead, matchClips, matchClipsRoute, matchRecording, matchReportLink,
  recordingLine, watchRoute, type MatchRow,
} from './this-match'

const M = '2f1b2a7c-1111-4222-8333-944455556666'
const row = (over: Partial<MatchRow> = {}): MatchRow => ({ id: 'rec-1', game: 'valorant', matchId: M, hasLocalFile: true, ...over })
const clip = (over: Record<string, unknown> = {}) => ({ id: 'c', game: 'valorant' as const, matchId: M, recordingUid: null, momentOffsetMs: 60_000, ...over })
const ref = { game: 'valorant', matchId: M }

describe('this match', () => {
  it('finds the recording with video first, and never one from another game', () => {
    const rows = [row({ id: 'clips', clipsOnly: true }), row({ id: 'gone', hasLocalFile: false }), row({ id: 'full', matchId: M.toUpperCase() }), row({ id: 'lol', game: 'lol' })]
    expect(matchRecording(rows, ref)?.id).toBe('full')
    expect(matchRecording(rows, { ...ref, recordingId: 'gone' })?.id).toBe('gone')
    expect(matchRecording(rows, { game: 'cs2', matchId: M })).toBeNull()
    expect(matchRecording(rows, { game: 'valorant', matchId: null })).toBeNull()
  })

  it('groups clips by recording or match id, in match order', () => {
    const clips = [
      clip({ id: 'late', momentOffsetMs: 90_000 }),
      clip({ id: 'by-recording', matchId: null, recordingUid: 'rec-1', momentOffsetMs: 10_000 }),
      clip({ id: 'legacy', game: null, momentOffsetMs: null }),
      clip({ id: 'other', matchId: 'other' }),
      clip({ id: 'unlinked', matchId: null }),
    ]
    expect(matchClips(clips, ref, row()).map(c => c.id)).toEqual(['by-recording', 'late', 'legacy'])
  })

  it('goes from a clip to its match: the video at the moment, else the report, else nothing', () => {
    expect(clipMatchLink(clip(), [row()])).toEqual({ label: 'Open match', to: { path: '/vod-review', query: { id: 'rec-1', seekMs: '55000' } } })
    expect(clipMatchLink(clip({ momentOffsetMs: 2_000 }), [row({ hasLocalFile: false, archiveId: 'a1' })])?.to)
      .toEqual({ path: '/vod-review', query: { archiveId: 'a1', seekMs: '0' } })
    expect(clipMatchLink(clip(), [row({ hasLocalFile: false })])).toEqual({ label: 'Match report', to: `/report/${M}` })
    expect(clipMatchLink(clip({ matchId: null }), [row()])).toBeNull()
  })

  it('goes from a match to its clips and back to the same set', () => {
    const to = matchClipsRoute(ref, row())
    expect(to).toEqual({ path: '/clips', query: { game: 'valorant', matchId: M, recordingId: 'rec-1' } })
    const filter = clipFilterFromQuery(to.query)!
    expect(clipInMatch(clip({ matchId: null, recordingUid: 'rec-1' }), filter)).toBe(true)
    expect(clipInMatch(clip({ matchId: 'other' }), filter)).toBe(false)
    // Links from older screens carry only the match id.
    expect(clipInMatch(clip({ game: 'cs2' }), clipFilterFromQuery({ matchId: M })!)).toBe(true)
    expect(clipFilterFromQuery({ agent: 'Jett' })).toBeNull()
  })

  it('says plainly what is left of the recording, and links only what can open', () => {
    expect(recordingLine(null)).toBe('No recording on this PC')
    expect(recordingLine(row({ hasLocalFile: false, footageExpiredAt: Date.UTC(2026, 11, 20, 12) }))).toContain('Footage expired on')
    expect(recordingLine(row({ hasLocalFile: false }))).toBe('Video is no longer on this PC')
    expect(watchRoute(row({ hasLocalFile: false }))).toBeNull()
    expect(watchRoute(row({ clipsOnly: true }))).toBeNull()
  })

  it('CS2 has a report only once its demo is read; live rows are not the demo', () => {
    const cs2 = row({ game: 'cs2', matchId: null })
    const read = { ...cs2, timeline: { killEvents: [{}] } }
    expect(matchReportLink({ game: 'cs2', recordingId: 'rec-1' }, cs2)).toBeNull()
    expect(matchReportLink({ game: 'cs2', recordingId: 'rec-1' }, read)).toBe('/report/rec-1?game=cs2')
    expect(demoRead({ ...cs2, timeline: { killEvents: [{}], killRowsSource: 'live_log' } })).toBe(false)
  })
})
