import { describe, expect, it, vi } from 'vitest'
import { copyText } from './copy-text'

describe('copyText', () => {
  it('uses the browser clipboard when it works', async () => {
    const browser = { writeText: vi.fn().mockResolvedValue(undefined) }
    const desktop = vi.fn()
    expect(await copyText('https://upforge.gg/match/x', { browser, desktop })).toBe(true)
    expect(desktop).not.toHaveBeenCalled()
  })

  it('falls back to the main process when the window is not focused', async () => {
    const browser = { writeText: vi.fn().mockRejectedValue(new DOMException('Document is not focused.')) }
    const desktop = vi.fn().mockResolvedValue(true)
    expect(await copyText('link', { browser, desktop })).toBe(true)
    expect(desktop).toHaveBeenCalledWith('link')
  })

  it('never throws, and reports failure', async () => {
    const browser = { writeText: vi.fn().mockRejectedValue(new Error('no')) }
    const desktop = vi.fn().mockRejectedValue(new Error('no'))
    expect(await copyText('link', { browser, desktop })).toBe(false)
    expect(await copyText('', { browser, desktop })).toBe(false)
  })
})
