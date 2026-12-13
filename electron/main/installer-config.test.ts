import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const nsis = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).build.nsis
const updater = readFileSync(join(root, 'electron', 'main', 'updater.ts'), 'utf8')

describe('Windows installer', () => {
  it('offers "Run UpForge" on the Finish page and leaves the desktop shortcut as before (off)', () => {
    // Assisted installer: runAfterFinish only adds the Finish-page checkbox.
    // createDesktopShortcut stays false: electron-builder would also re-add it on every update.
    expect(nsis.oneClick).toBe(false)
    expect(nsis.runAfterFinish).toBe(true)
    expect(nsis.createDesktopShortcut).toBe(false)
  })

  it('auto-updates stay silent, so the Finish page (and its launch) never runs during an update', () => {
    // Silent installs skip every page; the app restarts once via --force-run only.
    const calls = updater.match(/quitAndInstall\([^)]*\)/g) ?? []
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call).toBe('quitAndInstall(true, true)')
  })
})
