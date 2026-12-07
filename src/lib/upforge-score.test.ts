import { describe, expect, it } from 'vitest'
import { scoreTier } from './upforge-score'

describe('scoreTier', () => {
  it('never returns a letter grade', () => {
    for (const v of [0, 300, 500, 700, 900, 1000]) expect(scoreTier(v).label).not.toMatch(/^[A-FS]$/)
  })
  it('follows the API mapping (500 average, 650 top 16%, 850 top 1%)', () => {
    expect(scoreTier(500).tone).toBe('mid')
    expect(scoreTier(650).tone).toBe('good')
    expect(scoreTier(850).tone).toBe('top')
    expect(scoreTier(200).tone).toBe('low')
  })
})

describe('matchScore (stats-based, audit 2026-11-02)', () => {
  it('shows the API stats score as-is, never ×10', async () => {
    const { matchScore } = await import('./upforge-score')
    expect(matchScore({ upforge_score: 612, overall_score: 70 })).toMatchObject({ kind: 'stats', text: '612', caption: 'UpForge score' })
  })
  it('falls back to the coach rating out of 10, not under the UpForge name', async () => {
    const { matchScore } = await import('./upforge-score')
    expect(matchScore({ upforge_score: null, overall_score: 70 })).toMatchObject({ kind: 'coach', text: '7/10', caption: 'AI rating' })
    expect(matchScore({ overall_score: 65 })?.text).toBe('6.5/10')
    expect(matchScore({})).toBeNull()
  })
  it('averages only stats scores', async () => {
    const { averageMatchScore } = await import('./upforge-score')
    expect(averageMatchScore([{ upforge_score: 600 }, { upforge_score: 400 }, { overall_score: 90 }])).toMatchObject({ value: 500, count: 2 })
    expect(averageMatchScore([{ overall_score: 90 }])).toBeNull()
  })
})

describe('AI rating caption (one name for the /10 rating)', () => {
  it('is "AI rating" and every surface reads it from upforge-score', async () => {
    const { readFileSync } = await import('fs')
    const { join } = await import('path')
    const { AI_RATING_CAPTION, matchScore } = await import('./upforge-score')
    expect(AI_RATING_CAPTION).toBe('AI rating')
    expect(matchScore({ overall_score: 70 })?.caption).toBe(AI_RATING_CAPTION)
    const src = join(__dirname, '..')
    const surfaces = [
      'components/v3/matches/MatchRowV3.vue',
      'components/v3/reviews/ReviewListV3.vue',
      'components/v3/reviews/ReviewDetailV3.vue',
      'components/v3/home/recent-form.ts',
      'components/v3/coaches/RosterMatchRowV3.vue',
      'components/v3/matches/AnalysisRowV3.vue',
      'components/dashboard/DashboardBanners.vue',
      'components/analysis/AnalysisReviewDetails.vue',
      'views/StatsView.vue',
    ]
    for (const file of surfaces) {
      const text = readFileSync(join(src, file), 'utf8')
      expect(text, file).toContain('AI_RATING_CAPTION')
      expect(text, file).not.toMatch(/Coach rating|Match rating/)
    }
    // PostGame and the "Coaching ready" notification read the caption from matchScore.
    for (const file of ['views/PostGameView.vue', 'lib/analysis-ready-copy.ts']) {
      const text = readFileSync(join(src, file), 'utf8')
      expect(text, file).toContain('.caption}')
      expect(text, file).not.toMatch(/Coach rating|Match rating/)
    }
  })
})
