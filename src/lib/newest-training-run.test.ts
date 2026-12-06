import { describe, expect, it } from 'vitest'
import { newestTrainingRun } from './training-result-metrics'

describe('newestTrainingRun (Coach page "Last drill")', () => {
  it('picks the newest run from a newest-first API page, not the last element', () => {
    const page = [
      { scenario: 'microflick', score: 59, completed_at: '2026-12-05T20:00:00Z' },
      { scenario: 'strafe_track', score: 70, completed_at: '2026-12-01T20:00:00Z' },
      { scenario: 'flick', score: 48, completed_at: '2026-10-01T20:00:00Z' },
    ]
    expect(newestTrainingRun(page)?.scenario).toBe('microflick')
    expect(newestTrainingRun([...page].reverse())?.scenario).toBe('microflick')
  })
  it('handles empty lists and missing dates', () => {
    expect(newestTrainingRun([])).toBeNull()
    expect(newestTrainingRun([{ completed_at: null }, { completed_at: '2026-01-01 10:00:00' }])?.completed_at).toBe('2026-01-01 10:00:00')
  })
})
