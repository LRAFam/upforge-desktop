import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type * as Fs from 'fs'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'

const locked = vi.hoisted(() => ({ path: '' }))
vi.mock('fs', async importOriginal => {
  const real = await importOriginal<typeof Fs>()
  const unlinkSync = (p: string) => {
    if (p === locked.path) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    real.unlinkSync(p)
  }
  return { ...real, unlinkSync, default: { ...real, unlinkSync } }
})
vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir(), isPackaged: false } }))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('@electron-toolkit/utils', () => ({ is: { dev: true } }))

import { deleteLocalRecordingFiles } from './vod-compressor'

let dir = ''
beforeEach(() => { dir = mkdtempSync(path.join(os.tmpdir(), 'uf-locked-')) })
afterEach(() => { locked.path = ''; rmSync(dir, { recursive: true, force: true }) })

it('says so when Windows has the video locked, instead of reporting it deleted', () => {
  const file = path.join(dir, 'match.mp4')
  writeFileSync(file, 'video')
  locked.path = file
  expect(() => deleteLocalRecordingFiles(file)).toThrow('open in another program')
  expect(existsSync(file)).toBe(true)
  locked.path = ''
  expect(deleteLocalRecordingFiles(file)).toBe(5)
  expect(existsSync(file)).toBe(false)
})
