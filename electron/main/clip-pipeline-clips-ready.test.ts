import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

const runtime = vi.hoisted(() => ({ root: '', notify: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => runtime.root } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))
vi.mock('./app-notifications', () => ({ showAppNotification: runtime.notify }))
vi.mock('./error-reporter', () => ({ reportError: vi.fn() }))
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), info: vi.fn() } }))

import { ClipPipeline } from './clip-pipeline'
import { ClipStore } from './clip-store'
import type { ClipExtractor, ExtractOptions, ThumbnailOptions } from './clip-extractor'

beforeEach(() => { runtime.root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-clips-ready-')) })
afterEach(() => { vi.clearAllMocks(); fs.rmSync(runtime.root, { recursive: true, force: true }) })

function setup(openClip?: (id: string | null, opts?: { share?: boolean }) => void) {
  const source = path.join(runtime.root, 'source.mp4')
  fs.writeFileSync(source, 'recording')
  const extractor = {
    probeWithRetry: vi.fn(async () => ({ ok: true, reason: undefined as string | undefined })),
    probeDurationMs: vi.fn(async () => 120_000),
    extract: vi.fn(async ({ outputPath }: ExtractOptions) => {
      fs.mkdirSync(path.dirname(outputPath), { recursive: true })
      fs.writeFileSync(outputPath, 'clip')
    }),
    thumbnail: vi.fn(async ({ outputPath }: ThumbnailOptions) => { fs.writeFileSync(outputPath, 'thumb') }),
  }
  const pipeline = new ClipPipeline({
    clipStore: new ClipStore(), clipExtractor: extractor as unknown as ClipExtractor,
    hotkeyBookmarks: [42_000], getRecordingStartTime: () => 10_000,
    getClipCapture: () => ({ singleKills: true, multiKills: true, aces: true, clutches: true, deaths: true, objectives: true }),
    logActivity: vi.fn(), notifySilent: () => true, notifyMainWindow: vi.fn(), openClip,
  })
  return { source, pipeline }
}

describe('Clips Ready toast', () => {
  it('names the best play, opens it on click and shares it from the Share button', async () => {
    const openClip = vi.fn()
    const { source, pipeline } = setup(openClip)
    await pipeline.extractMatchClips(source, null, null)
    const id = new ClipStore().getAll()[0].id

    expect(runtime.notify).toHaveBeenCalledTimes(1)
    const toast = runtime.notify.mock.calls[0][0]
    expect(toast.body).toMatch(/^Best play: Bookmark/)
    expect(toast.actions).toEqual(['Share'])
    toast.onClick()
    expect(openClip).toHaveBeenLastCalledWith(id)
    toast.onAction(0)
    expect(openClip).toHaveBeenLastCalledWith(id, { share: true })
  })

  it('still shows a plain toast when the app cannot open clips', async () => {
    const { source, pipeline } = setup()
    await pipeline.extractMatchClips(source, null, null)
    const toast = runtime.notify.mock.calls[0][0]
    expect(toast.onClick).toBeUndefined()
    expect(toast.actions).toBeUndefined()
  })
})
