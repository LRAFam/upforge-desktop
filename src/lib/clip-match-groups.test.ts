import { describe, expect, it } from 'vitest'
import type { ClipRecord } from '../env.d.ts'
import { buildClipMatchGroups, formatTriggerBreakdown } from './clip-match-groups'

function clip(partial: Partial<ClipRecord> & Pick<ClipRecord, 'id' | 'savedAt'>): ClipRecord {
  return {
    path: '/clips/test.mp4',
    thumbPath: null,
    trigger: 'kill',
    map: 'Ascent',
    agent: 'Jett',
    durationSeconds: 12,
    round: 3,
    momentOffsetMs: null,
    killCount: null,
    title: null,
    analysisJobId: null,
    matchId: null,
    game: 'valorant',
    gameMode: null,
    weapon: null,
    abilitySlot: null,
    uploadStatus: 'local',
    apiClipId: null,
    shareToken: null,
    analysisStatus: 'none',
    verdict: null,
    suggestion: null,
    coachingTags: [],
    overallScore: null,
    published: false,
    favorited: false,
    ...partial,
  }
}

describe('buildClipMatchGroups', () => {
  it('groups clips by matchId', () => {
    const now = Date.now()
    const groups = buildClipMatchGroups([
      clip({ id: 'a', savedAt: now, matchId: 'm1', agent: 'Jett' }),
      clip({ id: 'b', savedAt: now - 1000, matchId: 'm1', agent: 'Jett', trigger: 'clutch' }),
      clip({ id: 'c', savedAt: now, matchId: 'm2', agent: 'Reyna', map: 'Bind' }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0].clips.map(c => c.id).sort()).toEqual(['a', 'b'].sort())
    expect(groups[0].triggerCounts.kill).toBe(1)
    expect(groups[0].triggerCounts.clutch).toBe(1)
    expect(groups[0].topMoments[0].trigger).toBe('clutch')
  })

  it('buckets orphan clips by agent and day', () => {
    const now = Date.now()
    const groups = buildClipMatchGroups([
      clip({ id: 'a', savedAt: now, agent: 'Jett' }),
      clip({ id: 'b', savedAt: now - 1000, agent: 'Jett' }),
      clip({ id: 'c', savedAt: now - 3 * 86_400_000, agent: 'Jett' }),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0].clips).toHaveLength(2)
    expect(groups[0].matchId).toBeNull()
  })
})

describe('two CS2 matches on one day', () => {
  const cs2 = (id: string, extra: Partial<ClipRecord>) => clip({ id, savedAt: Date.now(), game: 'cs2', agent: null, map: 'de_mirage', ...extra })
  it('stay apart by match key, or by recording before the demo is read', () => {
    const groups = buildClipMatchGroups([
      cs2('a', { matchId: 'demo-1', recordingUid: 'r1' }), cs2('b', { recordingUid: 'r1' }),
      cs2('c', { recordingUid: 'r2' }), cs2('d', { recordingUid: 'r2' }),
    ])
    expect(groups.map(g => [g.matchId, g.clips.map(c => c.id)])).toEqual([['demo-1', ['a', 'b']], [null, ['c', 'd']]])
  })
  it('older clips with neither at least stay apart by map', () => {
    expect(buildClipMatchGroups([cs2('a', {}), cs2('b', { map: 'de_nuke' })])).toHaveLength(2)
  })
})

describe('formatTriggerBreakdown', () => {
  it('formats trigger counts', () => {
    expect(formatTriggerBreakdown({ kill: 4, clutch: 1, hotkey: 1 })).toBe(
      '4 kills · 1 clutch · 1 bookmark',
    )
  })
  it('uses real plurals', () => {
    expect(formatTriggerBreakdown({ clutch: 3, multikill: 2, manual: 1 })).toBe('2 multi-kills · 3 clutches · 1 manual clip')
  })
})
