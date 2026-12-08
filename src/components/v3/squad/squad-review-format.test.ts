import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parseSquadReview } from '../../../../electron/main/ipc/squad-review-ipc'
import { SQUAD_REVIEW_BODY } from './__fixtures__/squad-review'
import { metres, ofLabel, playerLabel, secs, squadReviewStats } from './squad-review-format'

describe('squad review format', () => {
  it('headline numbers from a real review', () => {
    expect(squadReviewStats(parseSquadReview(SQUAD_REVIEW_BODY)!)).toEqual([
      { value: '12 of 99', caption: 'Deaths traded', sub: 'within 3 s · nearest teammate 13 m' },
      { value: '28 of 128', caption: 'First fights alone', sub: 'no teammate within 25 m' },
      { value: '18.8 s', caption: 'Util to plant', sub: 'median of 8 executes, all sites' },
    ])
  })

  it('labels', () => {
    expect(secs(5.94)).toBe('5.9 s')
    expect(secs(null)).toBe('—')
    expect(metres(12.6)).toBe('13 m')
    expect(ofLabel(4, 23)).toBe('4 of 23')
    expect(ofLabel(4, null)).toBe('4')
    expect(playerLabel({ agent: 'Jett', name: null, deaths: 1, traded: 0, isolated: 0, first_contacts: null, median_nearest_teammate_m: null })).toBe('Jett')
    expect(playerLabel({ agent: 'Jett', name: 'Teammate A', deaths: 1, traded: 0, isolated: 0, first_contacts: null, median_nearest_teammate_m: null })).toBe('Teammate A')
  })

  it('Squad activity rows open the team review (Squad only, not Coaches)', () => {
    const v3 = readFileSync(join(__dirname, '..', '..', '..', 'views', 'v3', 'SquadV3.vue'), 'utf8')
    expect(v3).toContain('<SquadReviewV3 v-if="reviewOpen === a.id"')
    const comp = readFileSync(join(__dirname, 'SquadReviewV3.vue'), 'utf8')
    expect(comp).toContain('Building the team review…')
    expect(comp).not.toMatch(/roster|coach-hub/i)
  })
})
