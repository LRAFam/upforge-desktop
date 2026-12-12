/**
 * Getting a clip out of the app: save a copy of the file, drag it out of the window
 * (Discord, TikTok upload page, Explorer), or open an X / Reddit post with the share link.
 */
import { app, dialog, nativeImage, shell, type IpcMain } from 'electron'
import fs from 'fs'
import { join } from 'path'
import type { ClipStore } from '../clip-store'
import { clipShareIntentUrl, type ClipShareTarget } from '../../../src/lib/clip-share-intents'

const DRAG_ICON_FALLBACK = join(__dirname, '../../resources/icon.png')

/** File name for a saved copy: "upforge-clutch-jett-ascent-1a2b3c4d.mp4". */
export function clipSaveFileName(clip: { id: string; trigger: string; agent: string | null; map: string | null }): string {
  const parts = [clip.trigger, clip.agent, clip.map]
    .filter(Boolean)
    .join('-')
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
  return `upforge-${parts || 'clip'}-${clip.id.replace(/[^a-z0-9]/gi, '').slice(0, 8)}.mp4`
}

function isShareTarget(value: unknown): value is ClipShareTarget {
  return value === 'x' || value === 'reddit'
}

export function setupClipShareHandlers(ipcMain: IpcMain, clipStore: ClipStore): void {
  ipcMain.handle('clips:save-file', async (_e, { id }: { id: string }) => {
    const clip = clipStore.getById(id)
    if (!clip || !fs.existsSync(clip.path)) return { ok: false, error: 'Clip file not found on this PC' }
    const { canceled, filePath } = await dialog.showSaveDialog({
      title: 'Save clip',
      defaultPath: join(app.getPath('videos'), clipSaveFileName(clip)),
      filters: [{ name: 'MP4 video', extensions: ['mp4'] }],
    })
    if (canceled || !filePath) return { ok: false, canceled: true }
    try {
      fs.copyFileSync(clip.path, filePath)
      return { ok: true, path: filePath }
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  // Native drag needs a synchronous `send`, started from the renderer's dragstart.
  ipcMain.on('clips:start-drag', (event, { id }: { id: string }) => {
    const clip = clipStore.getById(id)
    if (!clip || !fs.existsSync(clip.path)) return
    let icon = clip.thumbPath && fs.existsSync(clip.thumbPath) ? nativeImage.createFromPath(clip.thumbPath) : nativeImage.createEmpty()
    if (!icon.isEmpty()) icon = icon.resize({ width: 160 })
    else icon = nativeImage.createFromPath(DRAG_ICON_FALLBACK)
    if (icon.isEmpty()) return
    try {
      event.sender.startDrag({ file: clip.path, icon })
    } catch { /* drag is best effort */ }
  })

  ipcMain.handle('clips:open-share-intent', async (_e, payload: { target: unknown; url: unknown; text: unknown }) => {
    if (!isShareTarget(payload?.target) || typeof payload.url !== 'string') return { ok: false, error: 'Unsupported share' }
    const text = typeof payload.text === 'string' ? payload.text : ''
    const intent = clipShareIntentUrl(payload.target, payload.url, text)
    if (!intent) return { ok: false, error: 'Only UpForge share links can be posted' }
    await shell.openExternal(intent)
    return { ok: true }
  })
}
