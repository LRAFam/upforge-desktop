/**
 * Coach replay pins (replay plan idea 10, coach review room): roster-review notes pinned to a moment of the
 * match's 2D replay (student side on the match page). Pure helpers; the web has the same file plus coach tools.
 * Times are replay ms (the compact file's clock); points are minimap 0..1 (same uv as the viewer).
 */
import { roundClock, type ReplayRound } from './replay-viewer'

export interface ReplayPinLine {
  from: [number, number]
  to: [number, number]
  arrow: boolean
}

export interface ReplayPin {
  id: number
  round: number
  t: number
  x: number | null
  y: number | null
  lines: ReplayPinLine[]
  body: string
}

/** Most lines on one pin (API: CoachingReviewAnnotation::MAX_DRAWING_LINES). */
export const MAX_PIN_LINES = 8
/** A pin is drawn on the map from 2 s before its moment to 6 s after. */
export const PIN_SHOW_BEFORE_MS = 2000
export const PIN_SHOW_AFTER_MS = 6000

const unit = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1 ? n : null
}

function parseLine(raw: unknown): ReplayPinLine | null {
  const l = raw as { from?: unknown[]; to?: unknown[]; arrow?: unknown } | null
  if (!l || !Array.isArray(l.from) || !Array.isArray(l.to)) return null
  const [a, b, c, d] = [unit(l.from[0]), unit(l.from[1]), unit(l.to[0]), unit(l.to[1])]
  if (a == null || b == null || c == null || d == null) return null
  return { from: [a, b], to: [c, d], arrow: l.arrow !== false }
}

/** Review notes → replay pins (notes without a replay moment are skipped), in match order. */
export function replayPinsFrom(notes: readonly unknown[] | null | undefined): ReplayPin[] {
  const out: ReplayPin[] = []
  for (const raw of notes ?? []) {
    const n = raw as {
      id?: unknown
      round_number?: unknown
      replay_t_ms?: unknown
      map_x?: unknown
      map_y?: unknown
      drawing?: unknown
      body?: unknown
    } | null
    if (!n || typeof n.id !== 'number') continue
    const t = Number(n.replay_t_ms)
    const round = Number(n.round_number)
    if (
      n.replay_t_ms == null ||
      !Number.isFinite(t) ||
      t < 0 ||
      !Number.isInteger(round) ||
      round < 1
    )
      continue
    const x = unit(n.map_x)
    const y = unit(n.map_y)
    const lines = Array.isArray(n.drawing)
      ? n.drawing
          .map(parseLine)
          .filter((l): l is ReplayPinLine => l != null)
          .slice(0, MAX_PIN_LINES)
      : []
    out.push({
      id: n.id,
      round,
      t,
      x: x != null && y != null ? x : null,
      y: x != null && y != null ? y : null,
      lines,
      body: typeof n.body === 'string' ? n.body : '',
    })
  }
  return out.sort((a, b) => a.round - b.round || a.t - b.t || a.id - b.id)
}

/** Pins to draw at replay time t of this round. */
export function pinsAt(pins: readonly ReplayPin[], round: number | null, t: number): ReplayPin[] {
  if (round == null) return []
  return pins.filter(
    p => p.round === round && t >= p.t - PIN_SHOW_BEFORE_MS && t <= p.t + PIN_SHOW_AFTER_MS
  )
}

/** "R7 · 1:23": round and the in-game round clock at that moment (same as the viewer's clock). */
export function pinLabel(
  pin: { round: number; t: number },
  round: ReplayRound | null | undefined
): string {
  if (!round) return `R${pin.round}`
  const c = roundClock(round, pin.t)
  return `R${pin.round} · ${c.text}${c.spike && !c.defused ? ' spike' : ''}`
}

const PIN = '#ffd23f'

/** Draw pins (point + lines) on the viewer canvas of size S. `active` gets a ring. */
export function drawPins(
  ctx: CanvasRenderingContext2D,
  S: number,
  pins: readonly Pick<ReplayPin, 'id' | 'x' | 'y' | 'lines'>[],
  active: number | null = null
): void {
  ctx.save()
  for (const p of pins) {
    for (const l of p.lines) {
      const [ax, ay] = [l.from[0] * S, l.from[1] * S]
      const [bx, by] = [l.to[0] * S, l.to[1] * S]
      ctx.strokeStyle = PIN
      ctx.fillStyle = PIN
      ctx.lineWidth = 4
      ctx.lineCap = 'round'
      ctx.beginPath()
      ctx.moveTo(ax, ay)
      ctx.lineTo(bx, by)
      ctx.stroke()
      if (l.arrow) {
        const a = Math.atan2(by - ay, bx - ax)
        ctx.beginPath()
        ctx.moveTo(bx, by)
        ctx.lineTo(bx - 16 * Math.cos(a - 0.45), by - 16 * Math.sin(a - 0.45))
        ctx.lineTo(bx - 16 * Math.cos(a + 0.45), by - 16 * Math.sin(a + 0.45))
        ctx.closePath()
        ctx.fill()
      }
    }
    if (p.x != null && p.y != null) {
      const [x, y] = [p.x * S, p.y * S]
      if (p.id === active) {
        ctx.beginPath()
        ctx.arc(x, y, 22, 0, Math.PI * 2)
        ctx.lineWidth = 3
        ctx.strokeStyle = PIN
        ctx.stroke()
      }
      // Map-pin shape: a dot with a dark outline so it reads on any part of the map.
      ctx.beginPath()
      ctx.arc(x, y, 10, 0, Math.PI * 2)
      ctx.fillStyle = PIN
      ctx.fill()
      ctx.lineWidth = 3
      ctx.strokeStyle = '#14141a'
      ctx.stroke()
    }
  }
  ctx.restore()
}
