import { describe, expect, it } from 'vitest'
import {
  formatShareCode,
  normaliseShareCode,
  playlistDraftError,
  playlistDrillNames,
  playlistScenarioOptions,
  playlistSessionSteps,
  playlistSummary,
  sentPlaylistStatus,
  toCoachPlaylistPanel,
  toPlaylistsReply,
  toSharedPlaylist,
  type PlaylistItem,
} from './drill-playlists'

const items: PlaylistItem[] = [
  { trainer_scenario: 'gridshot', trainer_difficulty: 'easy', trainer_duration_seconds: 30 },
  { trainer_scenario: 'microflick', trainer_difficulty: 'medium', trainer_duration_seconds: 60 },
  { trainer_scenario: 'strafe_track', trainer_difficulty: 'hard', trainer_duration_seconds: 90 },
]

describe('share codes', () => {
  it('accepts codes typed with spaces, dashes or lower case', () => {
    expect(normaliseShareCode('abcd-2345')).toBe('ABCD2345')
    expect(normaliseShareCode(' ABCD 2345 ')).toBe('ABCD2345')
  })
  it('rejects look-alike characters and wrong lengths', () => {
    expect(normaliseShareCode('ABCD0345')).toBeNull() // 0
    expect(normaliseShareCode('ABCD1345')).toBeNull() // 1
    expect(normaliseShareCode('ABC2345')).toBeNull()
    expect(normaliseShareCode("' OR 1=1")).toBeNull()
  })
  it('prints with a dash in the middle', () => {
    expect(formatShareCode('ABCD2345')).toBe('ABCD-2345')
  })
})

describe('playlist lines', () => {
  it('sums the time and names the drills', () => {
    expect(playlistSummary(items)).toBe('3 drills · 3 min')
    expect(playlistSummary([items[0]])).toBe('1 drill · 30 s')
    expect(playlistDrillNames(items)).toBe('Gridshot, Micro Flick, Strafe Track')
    expect(playlistDrillNames([...items, items[0], items[1]])).toMatch(/\+2$/)
  })
})

describe('playlistSessionSteps', () => {
  it('turns every drill into a warm-up step, in order, at its own settings', () => {
    const steps = playlistSessionSteps('Before ranked', items)
    expect(steps.map(s => s.scenario)).toEqual(['gridshot', 'microflick', 'strafe_track'])
    expect(steps.every(s => s.phase === 'warmup')).toBe(true)
    expect(steps[1]).toMatchObject({ phaseLabel: '2 of 3', difficulty: 'medium', duration_seconds: 60, reason: 'Playlist: Before ranked' })
  })
})

describe('playlistScenarioOptions', () => {
  it('offers recommended, variant and free-play drills only', () => {
    const keys = playlistScenarioOptions('valorant').map(o => o.key)
    expect(keys).toContain('gridshot')
    expect(keys).toContain('microflick')
    expect(keys).not.toContain('tracking') // unlisted
    expect(keys).not.toContain('hold_angle') // beta
    expect(keys.indexOf('gridshot')).toBeLessThan(keys.indexOf('duel')) // recommended before free play
  })
  it('follows the drill’s games', () => {
    expect(playlistScenarioOptions('deadlock').map(o => o.key)).not.toContain('head_height')
  })
})

describe('API replies', () => {
  it('normalises own and coach-sent playlists and drops rows this build cannot play', () => {
    const reply = toPlaylistsReply({
      playlists: [
        { id: 4, game: 'valorant', title: 'Mine', share_code: 'ABCD2345', items },
        { id: 5, game: 'valorant', title: 'Unknown drills', share_code: 'ABCD2346', items: [{ trainer_scenario: 'not_a_drill', trainer_difficulty: 'easy', trainer_duration_seconds: 30 }] },
      ],
      assigned: [{ id: 9, game: 'valorant', title: 'From coach', note: 'Before ranked', items, coach: { id: 2, name: 'Coach Ada' }, assigned_at: '2026-12-08T10:00:00Z' }],
      limits: { max_items: 6, max_playlists: 10 },
    })
    expect(reply.playlists.map(p => p.id)).toEqual([4])
    expect(reply.assigned[0]).toMatchObject({ id: 9, coachName: 'Coach Ada', note: 'Before ranked' })
    expect(reply).toMatchObject({ maxItems: 6, maxPlaylists: 10 })
    expect(toPlaylistsReply(null)).toEqual({ playlists: [], assigned: [], maxItems: 8, maxPlaylists: 20 })
  })
  it('reads a code lookup without any owner fields', () => {
    expect(toSharedPlaylist({ game: 'cs2', title: 'Team warm-up', share_code: 'WXYZ2345', items })).toEqual({ game: 'cs2', title: 'Team warm-up', share_code: 'WXYZ2345', items })
    expect(toSharedPlaylist({ title: 'Empty', share_code: 'WXYZ2345', items: [] })).toBeNull()
  })
  it('reads the coach panel and the sent status', () => {
    const panel = toCoachPlaylistPanel({
      coach_playlists: [{ id: 1, game: 'valorant', title: 'Before ranked', item_count: 3 }, { id: 2, title: 'Empty', item_count: 0 }],
      assigned_playlists: [{ id: 7, title: 'Before ranked', status: 'completed', assigned_at: '2026-12-08T10:00:00Z' }, { id: 8, status: 'weird' }],
    })
    expect(panel.options).toEqual([{ id: 1, title: 'Before ranked', itemCount: 3 }])
    expect(panel.sent).toEqual([{ id: 7, title: 'Before ranked', status: 'completed', assignedAt: '2026-12-08T10:00:00Z' }])
    expect(sentPlaylistStatus('completed')).toBe('Played')
    expect(sentPlaylistStatus('skipped')).toBe('Skipped')
    expect(sentPlaylistStatus('active')).toBe('Waiting')
    expect(toCoachPlaylistPanel({})).toEqual({ options: [], sent: [] })
  })
})

describe('playlistDraftError', () => {
  it('needs a name and 1 to max drills', () => {
    expect(playlistDraftError(' ', items)).toBe('Name the playlist.')
    expect(playlistDraftError('x', [])).toBe('Add at least one drill.')
    expect(playlistDraftError('x', Array(9).fill(items[0]))).toMatch(/up to 8/)
    expect(playlistDraftError('x', items)).toBeNull()
  })
})
