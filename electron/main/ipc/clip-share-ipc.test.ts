import type { IpcMain } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  showSaveDialog: vi.fn(),
  openExternal: vi.fn(async () => {}),
  videos: '',
}))
vi.mock('electron', () => ({
  app: { getPath: () => electron.videos },
  dialog: { showSaveDialog: electron.showSaveDialog },
  shell: { openExternal: electron.openExternal },
  nativeImage: { createFromPath: () => ({ isEmpty: () => false, resize: () => ({ isEmpty: () => false }) }), createEmpty: () => ({ isEmpty: () => true }) },
}))

vi.mock('../clip-watermark', () => ({ WATERMARK_OPACITY: 0.7, isWatermarkAvailable: () => true, watermarkLogoPath: () => '/logo.png' }))

import { clipSaveFileName, setupClipShareHandlers, verticalExportTimeoutMs } from './clip-share-ipc'

let dir = ''
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-clip-share-')); electron.videos = dir })
afterEach(() => { vi.clearAllMocks(); fs.rmSync(dir, { recursive: true, force: true }) })

function setup(deps?: Parameters<typeof setupClipShareHandlers>[2], clipOver: Record<string, unknown> = {}) {
  const clipPath = path.join(dir, 'clip.mp4')
  fs.writeFileSync(clipPath, 'video bytes')
  const clip = { id: 'abc-123-def', trigger: 'clutch', agent: 'Jett', map: 'Ascent', path: clipPath, thumbPath: null, durationSeconds: 20, ...clipOver }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  setupClipShareHandlers({
    handle: (ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn),
    on: (ch: string, fn: (...args: unknown[]) => unknown) => listeners.set(ch, fn),
  } as unknown as IpcMain, { getById: (id: string) => (id === clip.id ? clip : undefined) } as never, deps)
  return { clip, handlers, listeners }
}

describe('clip share IPC', () => {
  it('names a saved copy after the moment', () => {
    expect(clipSaveFileName({ id: 'abc-123-def', trigger: 'clutch', agent: 'KAY/O', map: 'Ascent' })).toBe('upforge-clutch-kayo-ascent-abc123de.mp4')
    expect(clipSaveFileName({ id: 'x', trigger: '', agent: null, map: null })).toBe('upforge-clip-x.mp4')
  })

  it('saves a copy of the clip file where the player picks', async () => {
    const { clip, handlers } = setup()
    const out = path.join(dir, 'saved.mp4')
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: out })
    expect(await handlers.get('clips:save-file')!({}, { id: clip.id })).toEqual({ ok: true, path: out })
    expect(fs.readFileSync(out, 'utf8')).toBe('video bytes')
    electron.showSaveDialog.mockResolvedValue({ canceled: true })
    expect(await handlers.get('clips:save-file')!({}, { id: clip.id })).toEqual({ ok: false, canceled: true })
    expect(await handlers.get('clips:save-file')!({}, { id: 'missing' })).toMatchObject({ ok: false })
  })

  it('drags the clip file out of the window', () => {
    const { clip, listeners } = setup()
    const startDrag = vi.fn()
    listeners.get('clips:start-drag')!({ sender: { startDrag } }, { id: clip.id })
    expect(startDrag).toHaveBeenCalledWith(expect.objectContaining({ file: clip.path }))
  })

  it('opens X and Reddit only for UpForge links', async () => {
    const { handlers } = setup()
    const open = handlers.get('clips:open-share-intent')!
    expect(await open({}, { target: 'x', url: 'https://upforge.gg/match/t', text: 'My clutch' })).toEqual({ ok: true })
    expect(electron.openExternal).toHaveBeenCalledWith(expect.stringMatching(/^https:\/\/twitter\.com\/intent\/tweet\?url=/))
    expect(await open({}, { target: 'x', url: 'https://evil.example/x', text: '' })).toMatchObject({ ok: false })
    expect(await open({}, { target: 'file', url: 'https://upforge.gg/match/t', text: '' })).toMatchObject({ ok: false })
    expect(electron.openExternal).toHaveBeenCalledTimes(1)
  })

  it('exports a vertical copy on this PC with the logo, where the player picks', async () => {
    const renderPrepared = vi.fn(async () => {})
    const { clip, handlers } = setup({ clipExtractor: { renderPrepared } as never, watermarkOn: () => true }, { watermarked: true })
    const out = path.join(dir, 'tiktok.mp4')
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: out })

    expect(await handlers.get('clips:export-vertical')!({}, { id: clip.id, mode: 'crop' })).toEqual({ ok: true, path: out })
    expect(electron.showSaveDialog.mock.calls[0][0].defaultPath).toBe(path.join(dir, 'upforge-clutch-jett-ascent-abc123de-vertical.mp4'))
    const [args, target, timeout] = renderPrepared.mock.calls[0] as unknown as [string[], string, number]
    expect(target).toBe(out)
    expect(args).toContain('/logo.png')
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('crop=1080:1920')
    expect(timeout).toBe(160_000)
  })

  it('blur layout on a clip that already has the corner logo adds no second logo; unknown mode falls back to blur', async () => {
    const renderPrepared = vi.fn(async () => {})
    const { clip, handlers } = setup({ clipExtractor: { renderPrepared } as never, watermarkOn: () => true }, { watermarked: true })
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path.join(dir, 'v.mp4') })
    await handlers.get('clips:export-vertical')!({}, { id: clip.id, mode: 'stretch' })
    const [args] = renderPrepared.mock.calls[0] as unknown as [string[]]
    expect(args).not.toContain('/logo.png')
    expect(args[args.indexOf('-filter_complex') + 1]).toContain('boxblur')
  })

  it('cancel, a failed encode, or the clip file itself as target never encode over the clip', async () => {
    const renderPrepared = vi.fn(async () => { throw new Error('ffmpeg exited 1') })
    const { clip, handlers } = setup({ clipExtractor: { renderPrepared } as never, watermarkOn: () => false })
    electron.showSaveDialog.mockResolvedValue({ canceled: true })
    expect(await handlers.get('clips:export-vertical')!({}, { id: clip.id })).toEqual({ ok: false, canceled: true })
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: clip.path })
    expect(await handlers.get('clips:export-vertical')!({}, { id: clip.id })).toEqual({ ok: false, error: 'Choose a different file name' })
    expect(renderPrepared).not.toHaveBeenCalled()
    electron.showSaveDialog.mockResolvedValue({ canceled: false, filePath: path.join(dir, 'v.mp4') })
    expect(await handlers.get('clips:export-vertical')!({}, { id: clip.id })).toEqual({ ok: false, error: 'ffmpeg exited 1' })
  })

  it('caps the vertical encode time', () => {
    expect(verticalExportTimeoutMs(5)).toBe(120_000)
    expect(verticalExportTimeoutMs(60)).toBe(480_000)
    expect(verticalExportTimeoutMs(600)).toBe(900_000)
    expect(verticalExportTimeoutMs(Number.NaN)).toBe(480_000)
  })
})
