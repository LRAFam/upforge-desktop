import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// A map dot is a seek, not a buy button: pricing opens only from the "See plans" button.
const src = readFileSync(new URL('./useVodReview.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

describe('spatial map dot clicks', () => {
  it('never open pricing from onSpatialSelect', () => {
    const start = src.indexOf('function onSpatialSelect(')
    expect(start).toBeGreaterThan(-1)
    const end = src.indexOf('\n  }\n', start)
    const body = src.slice(start, end)
    expect(body).toContain('markSpatialPreviewUsed()')
    expect(body).not.toMatch(/openUpgrade|startUpgrade|startCheckout/)
  })

  it('keeps an explicit See plans button under the map', () => {
    const view = readFileSync(new URL('../components/vod-review/VodReviewBody.vue', import.meta.url), 'utf8')
    expect(view.match(/@click="openUpgrade">See plans</g)?.length).toBe(2)
  })
})
