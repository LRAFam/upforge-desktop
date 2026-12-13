import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OBSRecorder } from './obs-recorder'

const W = 160
const H = 90

/** BGRA frame; `paint(x, y)` returns a grey level. */
function bitmap(paint: (x: number, y: number) => number): Uint8Array {
  const out = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = paint(x, y)
      const o = (y * W + x) * 4
      out[o] = v; out[o + 1] = v; out[o + 2] = v; out[o + 3] = 255
    }
  }
  return out
}

const mock = vi.hoisted(() => ({ call: vi.fn(), on: vi.fn(), frames: [] as string[] }))
vi.mock('obs-websocket-js', () => ({ OBSWebSocket: class { call = mock.call; on = mock.on } }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp', getAppPath: () => '/tmp' },
  nativeImage: {
    createFromDataURL: (url: string) => ({
      getSize: () => ({ width: W, height: H }),
      toBitmap: () => url === 'black'
        ? bitmap(() => 2)
        : bitmap((x, y) => ((x * 3 + y * 2 + Number(url.replace('scene-', ''))) % 200) + 20),
    }),
  },
}))
vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
vi.mock('./obs-setup', () => ({
  UPFORGE_SCENE_NAME: 'UpForge',
  UPFORGE_INPUT_NAME: 'UpForge Capture',
  retargetUpForgeCapture: vi.fn(),
  fitUpForgeCaptureToCanvas: vi.fn(),
  getUpForgeSceneIdentity: vi.fn(async () => null),
}))

const originalPlatform = process.platform

function fakeObs(input: { inputKind: string; method?: number }, frames: () => string) {
  let method = input.method
  mock.call.mockImplementation(async (request: string, args?: { inputSettings?: { method?: number } }) => {
    if (request === 'GetSourceScreenshot') return { imageData: frames() }
    if (request === 'GetInputSettings') return { inputKind: input.inputKind, inputSettings: method === undefined ? {} : { method } }
    if (request === 'SetInputSettings') { method = args?.inputSettings?.method; return {} }
    return { outputActive: true }
  })
}

function recordingRecorder(game: string, opts: { autoFix?: boolean } = { autoFix: true }) {
  const rec = new OBSRecorder(() => ({ host: 'localhost', port: 4455, password: '', replayBufferSeconds: 30, obsPreserveActiveScene: false, obsAutoCaptureFix: opts.autoFix === true }))
  Object.assign(rec, { _connected: true, _recording: true, _matchOwnedRecording: true, _startedAt: Date.now() })
  rec.resetRecordingDiagnostics(game)
  rec.onCaptureHealth = vi.fn()
  const schedule = () => (rec as unknown as { _scheduleCaptureHealthCheck(game: string): void })._scheduleCaptureHealthCheck(game)
  return { rec, schedule }
}

beforeEach(() => {
  vi.useFakeTimers(); vi.clearAllMocks()
  Object.defineProperty(process, 'platform', { value: 'win32' })
})
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers()
  Object.defineProperty(process, 'platform', { value: originalPlatform })
})

describe('in-match capture health check', () => {
  it('default (automatic fix off): a black capture only gets a notice, OBS is not changed', async () => {
    fakeObs({ inputKind: 'window_capture', method: 0 }, () => 'black')
    const { rec, schedule } = recordingRecorder('cs2', {})
    schedule()
    await vi.advanceTimersByTimeAsync(80_000)
    expect(mock.call).not.toHaveBeenCalledWith('SetInputSettings', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.onCaptureHealth).toHaveBeenCalledTimes(1)
    expect(rec.onCaptureHealth).toHaveBeenCalledWith(expect.objectContaining({
      game: 'cs2', verdict: 'black', action: 'notify', message: expect.stringMatching(/CS2 recording looks black/),
    }))
    expect(rec.getRecordingDiagnostics()).toMatchObject({ capture_health: 'black', capture_health_action: 'notify' })
  })

  it('waits ~45 s, then switches a black CS2 window capture to WGC in place and checks again', async () => {
    fakeObs({ inputKind: 'window_capture', method: 0 }, () => 'black')
    const { rec, schedule } = recordingRecorder('cs2')
    schedule()
    await vi.advanceTimersByTimeAsync(40_000)
    expect(mock.call).not.toHaveBeenCalledWith('GetSourceScreenshot', expect.anything())
    await vi.advanceTimersByTimeAsync(15_000)
    expect(mock.call).toHaveBeenCalledWith('SetInputSettings', { inputName: 'UpForge Capture', inputSettings: { method: 2 }, overlay: true })
    expect(mock.call).not.toHaveBeenCalledWith('RemoveInput', expect.anything())
    expect(mock.call).not.toHaveBeenCalledWith('StopRecord')
    expect(rec.onCaptureHealth).toHaveBeenCalledWith(expect.objectContaining({
      game: 'cs2', verdict: 'black', action: 'switch_to_wgc', message: expect.stringMatching(/CS2 recording looked black/),
    }))
    expect(rec.getRecordingDiagnostics()).toMatchObject({ capture_health: 'black', capture_health_action: 'switch_to_wgc' })
    // Still black after the switch: nothing left to change, so the player is told.
    await vi.advanceTimersByTimeAsync(25_000)
    expect(rec.onCaptureHealth).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'warn', message: expect.stringMatching(/still looks black/) }))
    expect(mock.call).toHaveBeenCalledTimes(3 + 1 + 1 + 3 + 1)
  })

  it('never recreates Valorant game capture mid-match; asks for WGC from the next match', async () => {
    let n = 0
    fakeObs({ inputKind: 'game_capture' }, () => (n++, 'scene-7'))
    const { rec, schedule } = recordingRecorder('valorant')
    schedule()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(n).toBe(3)
    expect(rec.onCaptureHealth).toHaveBeenCalledWith(expect.objectContaining({ game: 'valorant', verdict: 'frozen', action: 'use_wgc_next_match' }))
    expect(mock.call).not.toHaveBeenCalledWith('SetInputSettings', expect.anything())
  })

  it('stays quiet when the game is moving', async () => {
    let n = 0
    fakeObs({ inputKind: 'game_capture' }, () => `scene-${(n++) * 30}`)
    const { rec, schedule } = recordingRecorder('valorant')
    schedule()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(rec.onCaptureHealth).not.toHaveBeenCalled()
    expect(rec.getRecordingDiagnostics()).toMatchObject({ capture_health: 'ok', capture_health_action: null })
  })

  it('does nothing once the match recording has ended', async () => {
    fakeObs({ inputKind: 'window_capture', method: 0 }, () => 'black')
    const { rec, schedule } = recordingRecorder('cs2')
    schedule()
    Object.assign(rec, { _matchOwnedRecording: false, _recording: false })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.call).not.toHaveBeenCalled()
    expect(rec.onCaptureHealth).not.toHaveBeenCalled()
  })

  it('skips streamer-mode sessions (the live scene is the player layout)', async () => {
    fakeObs({ inputKind: 'window_capture', method: 0 }, () => 'black')
    const { rec, schedule } = recordingRecorder('cs2')
    Object.assign(rec, { _streamerSession: true })
    schedule()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(mock.call).not.toHaveBeenCalled()
  })
})
