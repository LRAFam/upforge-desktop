import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

describe('Progress (UXR1206-04)', () => {
  it('remembers the picked range between visits', () => {
    const stats = read('../StatsView.vue')
    expect(stats).toMatch(/const range = ref<RangeValue>\(savedRange\(\)\)/)
    expect(stats).toMatch(/localStorage\.setItem\(RANGE_KEY, v\)/)
  })
  it('gives the starting report a visible button and passes the fixed rank window', () => {
    const view = read('./ProgressV3.vue')
    expect(view).toMatch(/class="uf-btn-secondary pv3-start">Your starting report</)
    expect(view).toMatch(/:window-days="rankInRange \? RANGE_WINDOW_DAYS\[range\]/)
    expect(view).toMatch(/heroWinRate\(props\.winRate, props\.gameCount\)/)
  })
})
