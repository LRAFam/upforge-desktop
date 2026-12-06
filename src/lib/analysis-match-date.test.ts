import { describe, expect, it } from 'vitest'
import { analysisMatchMs } from './analysis-match-date'

describe('analysisMatchMs', () => {
  const now = Date.parse('2026-12-06T12:00:00Z')
  it('dates an analysed match by when it was played, not when the analysis was created', () => {
    expect(analysisMatchMs('2026-11-24T23:10:00Z', null, '2026-11-25T00:20:00Z', now)).toBe(Date.parse('2026-11-24T23:10:00Z'))
    expect(analysisMatchMs(null, Date.parse('2026-11-24T23:10:00Z'), '2026-11-25T00:20:00Z', now)).toBe(Date.parse('2026-11-24T23:10:00Z'))
  })
  it('ignores a start time of "now" (parser fallback) and falls back to created_at', () => {
    expect(analysisMatchMs(null, now, '2026-11-25T00:20:00Z', now)).toBe(Date.parse('2026-11-25T00:20:00Z'))
    expect(analysisMatchMs('nope', 'x', 'nope', now)).toBe(0)
  })
})
