import { describe, expect, it } from 'vitest'
import { bestPlayIds, bestPlayTier, pickBestPlay, type BestPlaySource } from './clip-best-play'

const clip = (id: string, trigger: string, extra: Partial<BestPlaySource> = {}): BestPlaySource => ({ id, trigger, ...extra })

describe('best play of the match', () => {
  it('ranks clutch > ace > 4K > 3K > bookmark > kill', () => {
    const clips = [
      clip('kill', 'kill'),
      clip('3k', 'multikill', { killCount: 3 }),
      clip('bookmark', 'hotkey'),
      clip('4k', 'multikill', { killCount: 4 }),
      clip('ace', 'ace', { killCount: 5 }),
      clip('clutch', 'clutch', { killCount: 2 }),
    ]
    const order: string[] = []
    let rest = clips
    while (rest.length) {
      const best = pickBestPlay(rest)!
      order.push(best.id)
      rest = rest.filter(c => c !== best)
    }
    expect(order).toEqual(['clutch', 'ace', '4k', '3k', 'bookmark', 'kill'])
  })

  it('treats a 5-kill multi-kill as an ace', () => {
    expect(bestPlayTier(clip('a', 'multikill', { killCount: 5 }))).toBe(bestPlayTier(clip('b', 'ace')))
  })

  it('never picks a death or objective clip', () => {
    expect(pickBestPlay([clip('d', 'death'), clip('o', 'objective')])).toBeNull()
    expect(pickBestPlay([clip('d', 'death'), clip('k', 'kill')])?.id).toBe('k')
  })

  it('breaks ties by kills, then AI score, then a starred clip, then first in the list', () => {
    expect(pickBestPlay([clip('c2', 'clutch', { killCount: 2 }), clip('c4', 'clutch', { killCount: 4 })])?.id).toBe('c4')
    expect(pickBestPlay([clip('k1', 'kill', { overallScore: 5 }), clip('k2', 'kill', { overallScore: 8 })])?.id).toBe('k2')
    expect(pickBestPlay([clip('k1', 'kill'), clip('k2', 'kill', { favorited: true })])?.id).toBe('k2')
    expect(pickBestPlay([clip('k1', 'kill'), clip('k2', 'kill')])?.id).toBe('k1')
  })

  it('returns one id per match', () => {
    const ids = bestPlayIds([
      [clip('a1', 'kill'), clip('a2', 'ace')],
      [clip('b1', 'death')],
      [clip('c1', 'multikill', { killCount: 3 }), clip('c2', 'kill')],
    ])
    expect([...ids]).toEqual(['a2', 'c1'])
  })
})
