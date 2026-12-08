import { describe, expect, it } from 'vitest'
import { INBOX_LIMIT, groupInbox, inboxAge, inboxTarget, splitInbox, toInboxSnapshot } from './notification-inbox'

describe('toInboxSnapshot', () => {
  it('keeps valid rows, uses the API unread count and drops junk', () => {
    const snap = toInboxSnapshot({
      unread_count: 3,
      notifications: [
        { id: 1, type: 'review_completed', title: 'Coach review ready', message: 'Open it', read: false, created_at: '2026-11-02T10:00:00Z', data: { analysis_id: 9 } },
        { id: 2, type: 'x', title: '', message: 'Only a message', read: 1, data: null },
        { id: 'bad', title: 'no id' },
        { id: 3, title: '', message: '' },
        null,
      ],
    }, 5)
    expect(snap.unreadCount).toBe(3)
    expect(snap.fetchedAt).toBe(5)
    expect(snap.items.map(i => i.id)).toEqual([1, 2])
    expect(snap.items[1]).toMatchObject({ title: 'Only a message', message: '', read: true, data: {} })
  })

  it('counts unread itself when the API omits it, and caps the list', () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, title: `n${i}`, message: '', read: false }))
    const snap = toInboxSnapshot({ notifications: rows }, 0)
    expect(snap.items).toHaveLength(INBOX_LIMIT)
    expect(snap.unreadCount).toBe(INBOX_LIMIT)
    expect(toInboxSnapshot(null, 0)).toEqual({ items: [], unreadCount: 0, fetchedAt: 0 })
  })
})

describe('inboxTarget', () => {
  it('opens coach reviews in the app and roster replies in Coaches', () => {
    expect(inboxTarget({ type: 'review_completed', data: { analysis_id: 42 } }))
      .toEqual({ kind: 'app', path: '/vod-review', query: { timelineId: '42', coachNotes: '1' } })
    expect(inboxTarget({ type: 'review_in_progress', data: { analysis_id: 42 } }))
      .toEqual({ kind: 'app', path: '/vod-review', query: { timelineId: '42' } })
    expect(inboxTarget({ type: 'review_completed', data: { source: 'roster', review_id: 3 } })).toEqual({ kind: 'app', path: '/rosters' })
  })

  it('sends web-only items to upforge.gg paths', () => {
    expect(inboxTarget({ type: 'analysis_complete', data: { analysis_log_id: 7, game_type: 'cs2' } })).toEqual({ kind: 'analysis', analysisId: 7 })
    expect(inboxTarget({ type: 'analysis_complete', data: { analysis_log_id: '7', game_type: '../evil' } })).toEqual({ kind: 'analysis', analysisId: 7 })
    expect(inboxTarget({ type: 'analysis_complete', data: { analysis_log_id: '07x' } })).toEqual({ kind: 'app', path: '/recordings' })
    expect(inboxTarget({ type: 'review_requested', data: { review_id: 5 } })).toEqual({ kind: 'web', path: '/coach-dashboard/reviews/feed?review=5' })
    expect(inboxTarget({ type: 'review_received', data: {} })).toEqual({ kind: 'web', path: '/my-coaches' })
    expect(inboxTarget({ type: 'other', data: { guide_id: 4, action: 'view_guide' } })).toEqual({ kind: 'web', path: '/guides/4' })
    expect(inboxTarget({ type: 'other', data: { session_id: 'abc' } })).toEqual({ kind: 'web', path: '/coaching/session/abc' })
    expect(inboxTarget({ type: 'other', data: { action: 'leave_review' } })).toEqual({ kind: 'web', path: '/profile?tab=coaching' })
  })

  it('rejects unsafe ids and has no target for unknown types', () => {
    expect(inboxTarget({ type: 'other', data: { session_id: '../x' } })).toBeNull()
    expect(inboxTarget({ type: 'analysis_failed', data: {} })).toEqual({ kind: 'app', path: '/recordings' })
    expect(inboxTarget({ type: 'welcome', data: {} })).toBeNull()
  })
})

describe('inboxAge', () => {
  const now = Date.parse('2026-11-02T12:00:00Z')
  it('formats short relative ages', () => {
    expect(inboxAge('2026-11-02T11:59:40Z', now)).toBe('now')
    expect(inboxAge('2026-11-02T11:55:00Z', now)).toBe('5m')
    expect(inboxAge('2026-11-02T09:00:00Z', now)).toBe('3h')
    expect(inboxAge('2026-10-31T12:00:00Z', now)).toBe('2d')
    expect(inboxAge(null, now)).toBe('')
    expect(inboxAge('nope', now)).toBe('')
  })
})

describe('inboxTarget · cloud retention', () => {
  it('opens Cloud storage for expiring-video warnings', () => {
    expect(inboxTarget({ type: 'cloud_video_expiring', data: { kind: 'recording', id: 'a', expires_at: '2026-11-20T03:00:00Z', deep_link: 'upforge://cloud-storage' } }))
      .toEqual({ kind: 'app', path: '/cloud-storage' })
    expect(inboxTarget({ type: 'cloud_video_expiring', data: {} })).toEqual({ kind: 'app', path: '/cloud-storage' })
  })
})

describe('bell rows name the match (UX1124-19)', () => {
  const NOW = Date.parse('2026-11-25T12:00:00Z')
  const base = { id: 1, type: 'analysis_complete', title: 'Your VOD Analysis is Ready 🎯', message: 'Your AI coaching report has been generated. Click to view your insights.', read: false, createdAt: null }
  it('rebuilds old generic analysis rows from their stored fields', async () => {
    const { inboxDisplay } = await import('./notification-inbox')
    expect(inboxDisplay({ ...base, data: { game_type: 'valorant', map: 'Bind', agent: 'Jett' } }, NOW))
      .toEqual({ title: 'Valorant · Bind — match coaching ready', message: 'Your AI coaching for Bind as Jett is ready.' })
    expect(inboxDisplay({ ...base, data: { game_type: 'valorant', map: '/Game/Maps/Duality/Duality' } }, NOW).title)
      .toBe('Valorant · Bind — match coaching ready')
    expect(inboxDisplay({ ...base, data: { game_type: 'cs2', map: 'de_mirage', played_at: '2026-11-22T18:00:00Z' } }, NOW).title)
      .toBe('CS2 · Mirage · 22 Nov — match coaching ready')
    expect(inboxDisplay({ ...base, data: {} }, NOW).message).toBe('Your AI coaching for this Valorant match is ready.')
  })
  it('keeps titles the API already wrote', async () => {
    const { inboxDisplay } = await import('./notification-inbox')
    const t = { ...base, title: 'Valorant · Summit · 22 Nov — match coaching ready', message: 'x', data: {} }
    expect(inboxDisplay(t, NOW)).toEqual({ title: t.title, message: 'x' })
    expect(inboxDisplay({ ...base, type: 'review_completed', data: {} }, NOW).title).toBe(base.title)
  })
  it('collapses repeats of the same event and keeps every id to mark read', async () => {
    const { groupInbox } = await import('./notification-inbox')
    const items = [
      { ...base, id: 3, data: { analysis_log_id: 7 } },
      { ...base, id: 2, read: true, data: { analysis_log_id: 7 } },
      { ...base, id: 1, data: { analysis_log_id: 8 } },
      { ...base, id: 9, type: 'review_requested', data: {} },
    ]
    const g = groupInbox(items)
    expect(g.map(x => [x.item.id, x.ids, x.count, x.unread])).toEqual([[3, [3, 2], 2, true], [1, [1], 1, true], [9, [9], 1, true]])
  })
})

describe('focus results roll up per habit', () => {
  const focus = (id: number, type: string, metric: string, read = false) => ({
    id, type, title: `${type} ${id}`, message: 'm', read, createdAt: null, data: { game: 'valorant', metric, focus_id: id },
  })
  it('keeps the newest result per game + habit and counts older tries', () => {
    const groups = groupInbox([
      focus(9, 'focus_missed', 'opening_death_rate'),
      focus(8, 'focus_achieved', 'opening_death_rate', true),
      focus(7, 'focus_missed', 'headshot_rate'),
      focus(6, 'focus_missed', 'opening_death_rate'),
    ])
    expect(groups).toHaveLength(2)
    expect(groups[0]).toMatchObject({ count: 3, unread: true, ids: [9, 8, 6] })
    expect(groups[0].item.id).toBe(9)
    expect(groups[1].ids).toEqual([7])
  })
})

describe('expired coach request (review_request_expired)', () => {
  const message = 'Your review request to Sample Coach expired after 30 days with no reply. You can send that match to another coach.'
  const row = { id: 41, type: 'review_request_expired', title: 'Coach request expired', message, read: false, created_at: '2026-12-07T04:53:00Z', data: { review_id: 7, coach_id: 3, analysis_id: 812, action: 'send_to_coach', action_url: '/my-coaches', app_path: '/rosters' } }

  it('keeps the full title and message in the bell', async () => {
    const { inboxDisplay } = await import('./notification-inbox')
    const snap = toInboxSnapshot({ notifications: [row] }, 0)
    expect(snap.items[0].title).toBe('Coach request expired')
    expect(snap.items[0].message).toBe(message)
    expect(inboxDisplay(snap.items[0], 0)).toEqual({ title: 'Coach request expired', message })
  })

  it('opens that match with the send-to-coach sheet', () => {
    const [item] = toInboxSnapshot({ notifications: [row] }, 0).items
    expect(inboxTarget(item)).toEqual({ kind: 'app', path: '/vod-review', query: { timelineId: '812', sendToCoach: '1' } })
  })

  it('falls back to Coaches without a match id', () => {
    expect(inboxTarget({ type: 'review_request_expired', data: {} })).toEqual({ kind: 'app', path: '/rosters' })
  })
})

describe('quiet list (badges, rank changes)', () => {
  it('reads quiet from the API, falls back to the quiet types, and leaves quiet rows out of the own count', () => {
    const snap = toInboxSnapshot({ notifications: [
      { id: 4, type: 'focus_checked', title: 'Opening deaths: on target this match', message: 'm', read: false, quiet: false, data: { game: 'valorant', metric: 'opening_death_rate' } },
      { id: 3, type: 'badge_awarded', title: 'Badge', message: 'm', read: false },
      { id: 2, type: 'rank_up', title: 'Rank', message: 'm', read: false, quiet: false },
      { id: 1, type: 'review_completed', title: 'Coach replied', message: 'm', read: false, quiet: 0 },
    ] }, 0)
    expect(snap.items.map(i => i.quiet)).toEqual([false, true, false, false])
    expect(snap.unreadCount).toBe(3)
    const { loud, quiet } = splitInbox(groupInbox(snap.items))
    expect(loud.map(g => g.item.id)).toEqual([4, 2, 1])
    expect(quiet.map(g => g.item.id)).toEqual([3])
  })

  it('rolls the per-match focus line and the result for one habit into one row', () => {
    const row = (id: number, type: string) => ({ id, type, title: type, message: 'm', read: false, createdAt: null,
      data: { game: 'valorant', metric: 'traded_death_rate' } })
    const groups = groupInbox([row(3, 'focus_achieved'), row(2, 'focus_checked'), row(1, 'focus_checked')])
    expect(groups).toHaveLength(1)
    expect(groups[0]).toMatchObject({ count: 3, ids: [3, 2, 1], quiet: false })
  })
})
