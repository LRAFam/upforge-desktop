/**
 * Accessibility guard (UX1124-38): no text below 12px in the renderer.
 * Catches Tailwind arbitrary sizes (text-[10px]), CSS font-size (px and rem) and the font: shorthand.
 * SVG font-size attributes are viewBox units that scale with the chart, so they are not checked here.
 * Use 12px or larger; the type roles in v3.css (.uf-t4 13px, .uf-label 12px) are the default.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
const SRC = join(ROOT, 'src')

/**
 * Files that may still use small text, with the reason. Keep this list short.
 * - OverlayView: the in-game overlay is a fixed 320×280 window drawn over the game; it needs its own layout pass.
 * - DevView / components/dev: developer-only tools, not shipped to players' screens.
 */
const ALLOWED = [
  /^src\/views\/OverlayView\.vue$/,
  /^src\/views\/DevView\.vue$/,
  /^src\/components\/dev\//,
]

/**
 * Lines that may use small sizes: CSS for SVG <text> drawn in viewBox units. The map SVG scales to its
 * box, so 5.2 user units render far larger than 5.2 screen pixels.
 */
const ALLOWED_SNIPPETS = ['.mm3-callout {', '.rrm-callout {']

const SMALL_PX = '(?:[0-9]|1[01])(?:\\.\\d+)?px'
const PATTERNS: Array<[string, RegExp]> = [
  ['Tailwind text-[Npx]', new RegExp(`text-\\[${SMALL_PX}\\]`, 'g')],
  ['font-size px', new RegExp(`font-size:\\s*${SMALL_PX}`, 'g')],
  // 12px = 0.75rem; anything under 0.75rem / 0.75em is smaller
  ['font-size rem/em', /font-size:\s*0?\.(?:[0-6]\d*|7(?:[0-4]\d*)?)r?em\b/g],
  ['font shorthand px', new RegExp(`font:[^;}]*?\\s${SMALL_PX}(?=[\\s/])`, 'g')],
]

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) files(p, out)
    else if (/\.(vue|css|ts)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(p)
  }
  return out
}

function offenders(): string[] {
  const found: string[] = []
  for (const file of files(SRC)) {
    const rel = relative(ROOT, file).split('\\').join('/')
    if (ALLOWED.some(r => r.test(rel))) continue
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((line, i) => {
      if (ALLOWED_SNIPPETS.some(snippet => line.includes(snippet))) return
      for (const [label, re] of PATTERNS) {
        re.lastIndex = 0
        const m = re.exec(line)
        if (m) found.push(`${rel}:${i + 1} ${label}: ${m[0]}`)
      }
    })
  }
  return found
}

describe('minimum text size', () => {
  it('no renderer text is smaller than 12px', () => {
    expect(offenders()).toEqual([])
  })

  it('the patterns catch the small sizes they are meant to', () => {
    const samples = ['text-[10px]', 'text-[11.5px]', 'font-size: 9px', 'font-size:11px', 'font-size: 0.6875rem', 'font-size: 0.7rem', 'font: 600 10px/1 var(--uf-body)']
    for (const s of samples) expect(PATTERNS.some(([, re]) => { re.lastIndex = 0; return re.test(s) }), s).toBe(true)
    const fine = ['text-[12px]', 'text-[13px]', 'font-size: 12px', 'font-size: 0.75rem', 'font: 600 12px/1 x', 'font: 800 136px/0.82 x']
    for (const s of fine) expect(PATTERNS.some(([, re]) => { re.lastIndex = 0; return re.test(s) }), s).toBe(false)
  })

  it('every allow-listed path still exists', () => {
    const all = files(SRC).map(f => relative(ROOT, f).split('\\').join('/'))
    for (const r of ALLOWED) expect(all.some(f => r.test(f)), String(r)).toBe(true)
  })
})
