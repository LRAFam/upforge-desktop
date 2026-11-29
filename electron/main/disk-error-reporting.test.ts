import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('electron', () => ({ app: { getVersion: () => 'test' } }))
vi.mock('electron-log', () => ({ default: { error: vi.fn(), warn: vi.fn(), debug: vi.fn() } }))
vi.mock('./app-notifications', () => ({ showAppNotification: vi.fn() }))
import {
  DISK_FULL_NOTICE_COOLDOWN_MS,
  handleDiskFullError,
  resetDiskFullStateForTests,
  setDiskFullAction,
  setupMainProcessErrorHandlers,
} from './error-reporter'
import { reportRecordingError } from './recording-errors'
import { showAppNotification } from './app-notifications'

function enospc(path: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`ENOSPC: no space left on device, write '${path}'`), { code: 'ENOSPC', syscall: 'write', path })
}

let existingException: NodeJS.UncaughtExceptionListener[] = []
let existingRejection: NodeJS.UnhandledRejectionListener[] = []
let fetchMock: ReturnType<typeof vi.fn>
const postedBodies = () => fetchMock.mock.calls.map(call => JSON.parse((call[1] as { body: string }).body))

function installHandlers() {
  setupMainProcessErrorHandlers({ getUser: () => null } as never)
  return {
    uncaught: process.listeners('uncaughtException').find(fn => !existingException.includes(fn))!,
    rejection: process.listeners('unhandledRejection').find(fn => !existingRejection.includes(fn))!,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resetDiskFullStateForTests()
  existingException = process.listeners('uncaughtException')
  existingRejection = process.listeners('unhandledRejection')
  fetchMock = vi.fn().mockResolvedValue({ ok: true })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => {
  for (const fn of process.listeners('uncaughtException')) if (!existingException.includes(fn)) process.removeListener('uncaughtException', fn)
  for (const fn of process.listeners('unhandledRejection')) if (!existingRejection.includes(fn)) process.removeListener('unhandledRejection', fn)
  vi.unstubAllGlobals()
})

describe('drive full (card 1034, report #41 signature)', () => {
  it('shows a plain-English storage action and reports the uncaught ENOSPC once, as non-fatal', async () => {
    const { uncaught } = installHandlers()
    uncaught(enospc('C:\\Users\\player\\Videos\\UpForge\\match.mkv'), 'uncaughtException')
    await Promise.resolve()
    expect(showAppNotification).toHaveBeenCalledTimes(1)
    expect(showAppNotification).toHaveBeenCalledWith(expect.objectContaining({
      title: 'UpForge — Drive Full',
      body: expect.stringMatching(/Recordings already saved are kept\. Free up space, or pick another drive in Settings → Recording\./),
      deferWhileRecording: true,
    }))
    const [body] = postedBodies()
    expect(body).toMatchObject({
      message: 'ENOSPC: no space left on device',
      component: 'main:diskFull',
      extra: { source: 'main:uncaughtException', syscall: 'write', writer: 'video', fatal: false },
    })
    // The redacted report must not carry the player's path.
    expect(JSON.stringify(body)).not.toContain('player')
  })

  it('does not repeat the toast or the report when every later write also fails', async () => {
    const { uncaught, rejection } = installHandlers()
    uncaught(enospc('C:\\a\\main.log'), 'uncaughtException')
    uncaught(enospc('C:\\b\\catalogue.json'), 'uncaughtException')
    rejection(enospc('C:\\c\\clip.mp4'), Promise.resolve())
    await Promise.resolve()
    expect(showAppNotification).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(postedBodies()[0].extra.writer).toBe('log')
  })

  it('reminds the player again after the cooldown but still reports only once per session', () => {
    handleDiskFullError(enospc('C:\\x.mkv'), 'test', { now: 0 })
    handleDiskFullError(enospc('C:\\x.mkv'), 'test', { now: DISK_FULL_NOTICE_COOLDOWN_MS - 1 })
    expect(showAppNotification).toHaveBeenCalledTimes(1)
    handleDiskFullError(enospc('C:\\x.mkv'), 'test', { now: DISK_FULL_NOTICE_COOLDOWN_MS })
    expect(showAppNotification).toHaveBeenCalledTimes(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('handles an ENOSPC promise rejection as a full drive, not a generic rejection', async () => {
    const { rejection } = installHandlers()
    rejection(enospc('C:\\d\\settings.json'), Promise.resolve())
    await Promise.resolve()
    expect(showAppNotification).toHaveBeenCalledWith(expect.objectContaining({ title: 'UpForge — Drive Full' }))
    expect(postedBodies()[0]).toMatchObject({ component: 'main:diskFull', extra: { source: 'main:unhandledRejection', writer: 'app-data' } })
  })

  it('opens the storage settings when the notice is clicked', () => {
    const action = vi.fn()
    setDiskFullAction(action)
    handleDiskFullError(enospc('C:\\x.mkv'), 'test')
    const options = vi.mocked(showAppNotification).mock.calls[0]![0]
    options.onClick?.()
    expect(action).toHaveBeenCalledTimes(1)
  })

  it('still reports other uncaught exceptions as fatal with their own message', async () => {
    const { uncaught } = installHandlers()
    uncaught(new Error('boom'), 'uncaughtException')
    await Promise.resolve()
    expect(showAppNotification).not.toHaveBeenCalled()
    expect(postedBodies()[0]).toMatchObject({ message: 'boom', component: 'main:uncaughtException', extra: { fatal: true } })
  })
})

describe('recording errors on a full drive', () => {
  it('reports an ENOSPC recording failure once without a second toast', async () => {
    reportRecordingError('mid-match', enospc('C:\\v\\match.mkv'))
    reportRecordingError('stop', enospc('C:\\v\\match2.mkv'))
    await Promise.resolve()
    expect(showAppNotification).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(postedBodies()[0]).toMatchObject({ component: 'main:diskFull', extra: { source: 'recording:mid-match' } })
  })

  it('does not send the free-space start refusal to error intake (the player already sees it)', async () => {
    reportRecordingError('start', new Error('Disk full: only 120 MB free. Free up disk space before recording.'))
    reportRecordingError('start', new Error('Disk full: only 80 MB free. Free up disk space before recording.'))
    await Promise.resolve()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
