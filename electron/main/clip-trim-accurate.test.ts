import { describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))
import { buildAccurateClipTrimArgs } from './clip-extractor'

describe('buildAccurateClipTrimArgs', () => {
  it('re-encodes from an input seek so the file starts exactly at startSec (no keyframe snap)', () => {
    const args = buildAccurateClipTrimArgs({ sourcePath: 'in.mp4', startSec: 2.5, endSec: 9, outputPath: 'out.mp4' })
    expect(args.slice(0, 5)).toEqual(['-y', '-ss', '2.5', '-i', 'in.mp4'])
    expect(args[args.indexOf('-t') + 1]).toBe('6.5')
    expect(args).not.toContain('copy')
    expect(args[args.indexOf('-c:v') + 1]).toBe('libx264')
    expect(args.at(-1)).toBe('out.mp4')
  })

  it('refuses an empty or backwards window', () => {
    expect(() => buildAccurateClipTrimArgs({ sourcePath: 'a', startSec: 5, endSec: 5, outputPath: 'b' })).toThrow()
    expect(() => buildAccurateClipTrimArgs({ sourcePath: 'a', startSec: -1, endSec: 5, outputPath: 'b' })).toThrow()
  })
})
