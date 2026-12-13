import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ screen: undefined }))

import { captureDisplayPixels, displayPixels, pickCaptureDisplay } from './capture-display-size'

const primary = { size: { width: 1280, height: 720 }, scaleFactor: 1.5 }
const second = { size: { width: 1366, height: 768 }, scaleFactor: 1 }

describe('capture display size', () => {
  it('uses physical pixels (size × scale)', () => {
    expect(displayPixels(primary)).toEqual({ width: 1920, height: 1080 })
    expect(displayPixels(null)).toBeNull()
  })

  it('picks the chosen monitor, else the primary', () => {
    expect(pickCaptureDisplay([primary, second], primary, 1)).toBe(second)
    expect(pickCaptureDisplay([primary, second], primary, 'auto')).toBe(primary)
    expect(pickCaptureDisplay([primary], primary, 4)).toBe(primary)
  })

  it('returns null when Electron cannot say', () => {
    expect(captureDisplayPixels('auto')).toBeNull()
  })
})
