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

import { clipSaveFileName, setupClipShareHandlers } from './clip-share-ipc'

let dir = ''
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uf-clip-share-')); electron.videos = dir })
afterEach(() => { vi.clearAllMocks(); fs.rmSync(dir, { recursive: true, force: true }) })

function setup() {
  const clipPath = path.join(dir, 'clip.mp4')
  fs.writeFileSync(clipPath, 'video bytes')
  const clip = { id: 'abc-123-def', trigger: 'clutch', agent: 'Jett', map: 'Ascent', path: clipPath, thumbPath: null }
  const handlers = new Map<string, (...args: unknown[]) => unknown>()
  const listeners = new Map<string, (...args: unknown[]) => unknown>()
  setupClipShareHandlers({
    handle: (ch: string, fn: (...args: unknown[]) => unknown) => handlers.set(ch, fn),
    on: (ch: string, fn: (...args: unknown[]) => unknown) => listeners.set(ch, fn),
  } as unknown as IpcMain, { getById: (id: string) => (id === clip.id ? clip : undefined) } as never)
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
})
