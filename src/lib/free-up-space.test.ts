import { describe, expect, it } from 'vitest'
import { freeUpDeleteConfirm, freeUpRowLabel } from './free-up-space'

const at = Date.UTC(2026, 10, 22, 12)
const fmt = (n: number) => `${n} B`

describe('free up space copy', () => {
  it('labels a row with map, agent and a dated year', () => {
    expect(freeUpRowLabel({ game: 'valorant', map: 'ascent', agent: 'jett', recordedAt: at })).toBe('Ascent · Jett · 22 Nov 2026')
    expect(freeUpRowLabel({ game: 'cs2', map: null, agent: null, recordedAt: at })).toBe('CS2 recording · 22 Nov 2026')
  })
  it('the confirmation says what is lost', () => {
    const base = { id: 'r', game: 'valorant', map: 'bind', agent: null, recordedAt: at, bytes: 10 }
    expect(freeUpDeleteConfirm({ ...base, inCloud: true }, fmt)).toMatch(/cloud copy stays/)
    expect(freeUpDeleteConfirm({ ...base, inCloud: false }, fmt)).toMatch(/only on this PC.*can't be analysed/)
  })
})
