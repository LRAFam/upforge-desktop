import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'

const mocks = vi.hoisted(() => ({ spawn: vi.fn() }))
vi.mock('child_process', () => ({ spawn: mocks.spawn }))
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { ClipExtractor } from './clip-extractor'
import { backgroundWork } from './background-work'

/**
 * Shared / uploaded clips must carry only the recording's first audio track. With the UpForge
 * OBS profile that track is game sound only; a second track (e.g. a player's own multi-track
 * OBS setup with a mic track) must never be copied into a clip.
 */
let dir: string
let source: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-extract-audio-'))
  source = path.join(dir, 'source.mkv')
  fs.writeFileSync(source, Buffer.alloc(1_024, 1))
  backgroundWork.configure(() => false)
  mocks.spawn.mockReset().mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stderr: new EventEmitter(), kill: vi.fn() })
    queueMicrotask(() => child.emit('close', 0))
    return child
  })
})
afterEach(() => {
  backgroundWork.cancel()
  fs.rmSync(dir, { recursive: true, force: true })
})

function audioMaps(args: string[]): string[] {
  const maps: string[] = []
  args.forEach((a, i) => { if (a === '-map' && !String(args[i + 1]).includes('v')) maps.push(args[i + 1]!) })
  return maps
}

function lastArgs(): string[] {
  return mocks.spawn.mock.calls.at(-1)![1] as string[]
}

describe('clip audio keeps the first track only', () => {
  it('extract', async () => {
    await new ClipExtractor().extract({ sourcePath: source, outputPath: path.join(dir, 'a.mp4'), startOffsetMs: 0, durationMs: 5_000 })
    expect(audioMaps(lastArgs())).toEqual(['0:a:0?'])
  })

  it('cloud upload copy', async () => {
    await new ClipExtractor().transcodeForCloudUpload(source, path.join(dir, 'b.mp4'))
    expect(audioMaps(lastArgs())).toEqual(['0:a:0?'])
  })

  it('never maps every stream of the source', async () => {
    const ex = new ClipExtractor()
    await ex.extract({ sourcePath: source, outputPath: path.join(dir, 'c.mp4'), startOffsetMs: 0, durationMs: 5_000 })
    await ex.transcodeForCloudUpload(source, path.join(dir, 'd.mp4'))
    for (const [, args] of mocks.spawn.mock.calls) {
      const a = args as string[]
      a.forEach((v, i) => { if (v === '-map') expect(['0', '0:a']).not.toContain(a[i + 1]) })
    }
  })
})

describe('trim keeps the first audio track only', () => {
  it('stream-copy trim maps video + first audio track', async () => {
    await new ClipExtractor().trim({ sourcePath: source, outputPath: path.join(dir, 'e.mp4'), startSec: 0, endSec: 3 })
    expect(audioMaps(lastArgs())).toEqual(['0:a:0?'])
  })
})
