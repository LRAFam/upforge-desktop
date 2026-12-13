import { describe, expect, it } from 'vitest'
import { assessCaptureFrame } from './capture-frame-quality'
import {
  captureHealthMessage,
  decideCaptureHealthAction,
  fingerprintDistance,
  frameFingerprint,
  judgeCaptureHealth,
  type CaptureHealthSample,
} from './capture-health'
import { obsCaptureConfig, setObsCaptureFallbackGames } from './game-config'

const W = 160
const H = 90

/** BGRA frame; `paint(x, y)` returns a grey level. */
function frame(paint: (x: number, y: number) => number): Uint8Array {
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

function sample(bitmap: Uint8Array): CaptureHealthSample {
  return { quality: assessCaptureFrame(bitmap, W, H), fingerprint: frameFingerprint(bitmap, W, H) }
}

const black = () => sample(frame(() => 2))
const scene = (shift: number) => sample(frame((x, y) => ((x * 3 + y * 2 + shift) % 200) + 20))

describe('judgeCaptureHealth', () => {
  it('calls a capture black only when every frame is black', () => {
    expect(judgeCaptureHealth([black(), black(), black()])).toBe('black')
  })

  it('treats one dark frame (fade, death screen) as unknown, not a fault', () => {
    expect(judgeCaptureHealth([scene(0), black(), scene(40)])).toBe('unknown')
  })

  it('calls identical gameplay frames frozen', () => {
    expect(judgeCaptureHealth([scene(5), scene(5), scene(5)])).toBe('frozen')
  })

  it('calls moving gameplay ok', () => {
    expect(judgeCaptureHealth([scene(0), scene(30), scene(60)])).toBe('ok')
  })

  it('never acts on a missing frame', () => {
    expect(judgeCaptureHealth([black(), null, black()])).toBe('unknown')
    expect(judgeCaptureHealth([black()])).toBe('unknown')
  })

  it('fingerprints compare equal frames at zero distance', () => {
    const f = frameFingerprint(frame(() => 80), W, H)
    expect(f).toHaveLength(16 * 9)
    expect(fingerprintDistance(f, f)).toBe(0)
    expect(fingerprintDistance(f, [])).toBe(Infinity)
  })
})

describe('decideCaptureHealthAction', () => {
  const win = { platform: 'win32' as const }

  it('does nothing for a healthy or unclear picture', () => {
    expect(decideCaptureHealthAction('ok', { ...win, inputKind: 'game_capture', method: null }, { alreadySwitched: false })).toBe('none')
    expect(decideCaptureHealthAction('unknown', { ...win, inputKind: 'window_capture', method: 0 }, { alreadySwitched: false })).toBe('none')
  })

  it('by default (automatic fix off) only tells the player and changes nothing', () => {
    expect(decideCaptureHealthAction('black', { ...win, inputKind: 'window_capture', method: 0 }, { alreadySwitched: false })).toBe('notify')
    expect(decideCaptureHealthAction('frozen', { ...win, inputKind: 'game_capture', method: null }, { alreadySwitched: false })).toBe('notify')
    expect(decideCaptureHealthAction('black', { ...win, inputKind: 'window_capture', method: 0 }, { alreadySwitched: false, autoFix: false })).toBe('notify')
    expect(captureHealthMessage('black', 'notify', 'CS2')).toMatch(/CS2 recording looks black\. Open OBS/)
  })

  it('switches window capture to WGC in place (CS2 / Deadlock)', () => {
    expect(decideCaptureHealthAction('black', { ...win, inputKind: 'window_capture', method: 0 }, { alreadySwitched: false, autoFix: true })).toBe('switch_to_wgc')
  })

  it('never recreates game capture mid-match: uses WGC from the next match (Valorant)', () => {
    expect(decideCaptureHealthAction('frozen', { ...win, inputKind: 'game_capture', method: null }, { alreadySwitched: false, autoFix: true })).toBe('use_wgc_next_match')
  })

  it('only warns once WGC is already in use, after a switch, or off Windows', () => {
    expect(decideCaptureHealthAction('black', { ...win, inputKind: 'window_capture', method: 2 }, { alreadySwitched: false, autoFix: true })).toBe('warn')
    expect(decideCaptureHealthAction('black', { ...win, inputKind: 'window_capture', method: 0 }, { alreadySwitched: true, autoFix: true })).toBe('warn')
    expect(decideCaptureHealthAction('black', { platform: 'darwin', inputKind: 'window_capture', method: null }, { alreadySwitched: false, autoFix: true })).toBe('warn')
    expect(decideCaptureHealthAction('black', { ...win, inputKind: null, method: null }, { alreadySwitched: false, autoFix: true })).toBe('warn')
  })

  it('tells the player plainly, naming the game', () => {
    expect(captureHealthMessage('black', 'switch_to_wgc', 'CS2')).toMatch(/CS2 recording looked black.*Recording carries on/)
    expect(captureHealthMessage('frozen', 'use_wgc_next_match', 'Valorant')).toMatch(/Valorant recording looks frozen.*next match/)
    expect(captureHealthMessage('black', 'warn', 'Deadlock')).toMatch(/still looks black/)
  })
})

describe('per-game WGC fallback', () => {
  it('uses WGC window capture for a game that recorded black, and only that game', () => {
    try {
      setObsCaptureFallbackGames(['valorant', 'not-a-game'])
      expect(obsCaptureConfig('valorant')).toEqual({ useWindowCapture: true, windowCaptureMethod: 2 })
      expect(obsCaptureConfig('cs2')).toEqual({ useWindowCapture: true, windowCaptureMethod: 0 })
      setObsCaptureFallbackGames(undefined)
      expect(obsCaptureConfig('valorant')).toEqual({ useWindowCapture: false, windowCaptureMethod: 0 })
    } finally {
      setObsCaptureFallbackGames([])
    }
  })
})
