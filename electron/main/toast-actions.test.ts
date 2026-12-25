import { describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'fs'
import { join } from 'path'
import { localRecordingsToast, matchRecordedToast, obsToast, openMainWindowAt, openReportFallback, RECORDING_SETTINGS_ROUTE } from './toast-actions'

const base = { title: 'T', body: 'B' }

describe('Match recorded toast', () => {
  it('opens the match on click and offers Analyse now when it is ready', () => {
    const open = vi.fn()
    const t = matchRecordedToast(base, { recordingId: 'rec-1', canAnalyse: true, open })
    expect(t.actions).toEqual(['Analyse now'])
    t.onClick!()
    expect(open).toHaveBeenLastCalledWith({ path: '/history', query: { recording: 'rec-1' } })
    t.onAction!(0)
    expect(open).toHaveBeenLastCalledWith({ path: '/history', query: { recording: 'rec-1', analyse: '1' } })
  })
  it('has no Analyse button when the match is not ready for it', () => {
    const t = matchRecordedToast(base, { recordingId: 'rec-1', canAnalyse: false, open: vi.fn() })
    expect(t.actions).toBeUndefined()
    expect(t.onClick).toBeTypeOf('function')
  })
})

describe('OBS toasts', () => {
  it('Launch OBS runs the connect routine and stays put when it works', async () => {
    const open = vi.fn()
    const launchObs = vi.fn(async () => true)
    const t = obsToast(base, { launchObs, open })
    expect(t.actions).toEqual(['Launch OBS'])
    t.onAction!(0)
    await vi.waitFor(() => expect(launchObs).toHaveBeenCalled())
    await Promise.resolve()
    expect(open).not.toHaveBeenCalled()
  })
  it('a failed launch, or a click on the body, opens Settings → Recording', async () => {
    const open = vi.fn()
    const t = obsToast(base, { launchObs: async () => { throw new Error('x') }, open })
    t.onAction!(0)
    await vi.waitFor(() => expect(open).toHaveBeenCalledWith(RECORDING_SETTINGS_ROUTE))
    open.mockClear()
    t.onClick!()
    expect(open).toHaveBeenCalledWith(RECORDING_SETTINGS_ROUTE)
  })
})

describe('Expiring / storage toasts', () => {
  it('open Matches on the recordings kept on this PC', () => {
    const open = vi.fn()
    const t = localRecordingsToast({ ...base, deferWhileRecording: true }, open)
    t.onClick!()
    expect(open).toHaveBeenCalledWith({ path: '/recordings', query: { status: 'local' } })
    expect(t.deferWhileRecording).toBe(true)
  })
})

describe('openMainWindowAt', () => {
  function win(loading: boolean) {
    const send = vi.fn()
    let loaded: (() => void) | null = null
    return {
      send, fireLoad: () => loaded?.(),
      w: { isDestroyed: () => false, webContents: { isLoading: () => loading, send, once: (_e: string, cb: () => void) => { loaded = cb } } },
    }
  }
  it('focuses and navigates at once when loaded', () => {
    const focus = vi.fn()
    const { w, send } = win(false)
    openMainWindowAt({ focus, window: () => w as never }, '/x')
    expect(focus).toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith('app:navigate', '/x')
  })
  it('waits for a loading window', () => {
    const { w, send, fireLoad } = win(true)
    openMainWindowAt({ focus: vi.fn(), window: () => w as never }, '/x')
    expect(send).not.toHaveBeenCalled()
    fireLoad()
    expect(send).toHaveBeenCalledWith('app:navigate', '/x')
  })
})

describe('openReportFallback', () => {
  const fallback = { route: { path: '/starting-report/cs2', query: { from: 'desktop_fallback' } }, url: 'https://upforge.gg/starting-report/cs2?from=desktop_fallback' }
  it('opens the in-app starting report, not the browser', () => {
    const send = vi.fn()
    const openExternal = vi.fn()
    const focus = vi.fn()
    const w = { isDestroyed: () => false, webContents: { isLoading: () => false, send, once: vi.fn() } }
    openReportFallback({ focus, window: () => w as never, openExternal }, fallback)
    expect(focus).toHaveBeenCalled()
    expect(send).toHaveBeenCalledWith('app:navigate', fallback.route)
    expect(openExternal).not.toHaveBeenCalled()
  })
  it('uses the web page only when there is no main window', () => {
    const openExternal = vi.fn()
    openReportFallback({ focus: vi.fn(), window: () => null, openExternal }, fallback)
    expect(openExternal).toHaveBeenCalledWith(fallback.url)
  })
  it('both fallback toasts are wired to it, never straight to the browser', () => {
    const src = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\r\n/g, '\n')
    for (const f of ['main-analysis-notifications.ts', 'main-startup.ts']) {
      expect(src(f)).toMatch(/openReportFallback\(/)
      expect(src(f)).not.toMatch(/shell\.openExternal\((payload\.)?fallback/)
    }
  })
})

describe('call sites use the action toasts', () => {
  const src = (f: string) => readFileSync(join(__dirname, f), 'utf8').replace(/\r\n/g, '\n')
  it('Match recorded, OBS and storage toasts are wired', () => {
    expect(src('main-match-detection.ts')).toMatch(/showAppNotification\(matchRecordedToast\(/)
    const index = src('index.ts')
    for (const title of ['Recording not ready', 'Match not recorded', 'OBS Disconnected']) {
      expect(index).toContain(`showObsToast('UpForge — ${title}'`)
    }
    expect(src('main-session.ts').match(/showAppNotification\(localRecordingsToast\(/g)).toHaveLength(2)
  })
})
