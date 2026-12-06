import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { demoDisplayName, deadlockRecentRecord } from './game-data'

describe('CS2 demo names', () => {
  it('never shows the raw match-id filename', () => {
    expect(demoDisplayName('cs2', 'match730_003854052043123456_1234567890_123.dem')).toBe('CS2 match')
    expect(demoDisplayName('cs2', 'faceit_de_mirage_2026.dem')).toBe('Mirage · CS2 demo')
    expect(demoDisplayName('cs2', 'de_ancient.dem')).toBe('Ancient · CS2 demo')
    expect(demoDisplayName('deadlock', '12345.dem')).toBe('12345.dem')
  })
})

describe('Deadlock Home never says "no matches" above recent results', () => {
  it('falls back to the record of the recent matches', () => {
    const stats = { recent_matches: [{ w: true }, { w: false }, { w: true }, { w: null }] } as never
    expect(deadlockRecentRecord(stats, (m) => (m as unknown as { w: boolean | null }).w)).toEqual([{ value: '2–1', caption: 'Record', sub: 'Last 3 matches' }])
    expect(deadlockRecentRecord(null, () => true)).toEqual([])
  })
  it('the summary uses it when the totals are empty', () => {
    const src = readFileSync(new URL('./GameHomeSummary.vue', import.meta.url), 'utf8')
    expect(src).toContain('deadlockRecentRecord(props.data.deadlock.stats, deadlockMatchWon)')
  })
})

describe('game tabs only show their own game', () => {
  it('the "not recorded" banner is gated on the selected game', () => {
    const src = readFileSync(new URL('../../dashboard/DashboardBanners.vue', import.meta.url), 'utf8')
    expect(src).toContain('n.game === primaryGame.value')
    expect(src).toContain('v-if="skippedNoticeShown && skippedMatchNotice"')
  })
  it('"recordings waiting" counts this game only', () => {
    const src = readFileSync(new URL('../../../views/v3/HomeV3.vue', import.meta.url), 'utf8')
    expect(src).toContain('recordingsWaiting(d.pendingRecordings.value, d.primaryGame.value)')
  })
})
