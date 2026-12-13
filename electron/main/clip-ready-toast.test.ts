import { describe, expect, it } from 'vitest'
import { clipsReadyNotice } from './clip-ready-toast'

describe('clips ready toast', () => {
  it('leads with the best play and offers Share', () => {
    const notice = clipsReadyNotice([
      { id: 'k', trigger: 'kill', round: 2 },
      { id: 'c', trigger: 'clutch', killCount: 3, round: 13 },
    ], 2)
    expect(notice.bestClipId).toBe('c')
    expect(notice.body).toBe('Best play: Clutch · 3 kills · R14. 2 highlight clips saved. Click to watch.')
    expect(notice.actions).toEqual(['Share'])
  })

  it('falls back to a count when nothing is shareable', () => {
    const notice = clipsReadyNotice([{ id: 'd', trigger: 'death' }], 1, true)
    expect(notice).toEqual({ title: 'UpForge — Clips Ready', body: '1 highlight clip saved from your match', bestClipId: null, actions: [] })
  })
})
