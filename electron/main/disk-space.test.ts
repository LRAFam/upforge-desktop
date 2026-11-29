import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getFreeDiskSpace, getFreeDiskSpaceIfKnown, isDiskFullError } from './disk-space'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true }) })

describe('free space on a recording folder that does not exist yet', () => {
  it('measures the nearest existing parent instead of reporting 0 bytes free', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'upforge-disk-space-'))
    roots.push(root)
    const missing = path.join(root, 'users', '3', 'recordings')
    const free = await getFreeDiskSpaceIfKnown(missing)
    expect(free).not.toBeNull()
    expect(free!).toBeGreaterThan(0)
    expect(await getFreeDiskSpace(missing)).toBeGreaterThan(0)
    // Measuring never creates the folder.
    expect(fs.existsSync(missing)).toBe(false)
  })
})

describe('isDiskFullError', () => {
  it.each([
    [Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })],
    [new Error('ENOSPC: no space left on device, write')],
    [new Error('There is not enough space on the disk.')],
    ['Error: disk is full'],
  ])('recognises %s', (error) => {
    expect(isDiskFullError(error)).toBe(true)
  })

  it.each([
    [new Error('EACCES: permission denied')],
    [new Error('Disk full: only 120 MB free. Free up disk space before recording.')],
    [null],
    [undefined],
  ])('ignores %s', (error) => {
    expect(isDiskFullError(error)).toBe(false)
  })
})
