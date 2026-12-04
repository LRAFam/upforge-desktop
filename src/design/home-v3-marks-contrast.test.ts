/**
 * Home's win/loss marks are non-text graphics: each needs 3:1 against the page (WCAG 1.4.11).
 * Reads the colours straight out of HomeV3.vue and blends any alpha over --uf-bg before measuring.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const css = readFileSync(join(__dirname, 'v3.css'), 'utf8')
const home = readFileSync(join(__dirname, '../views/v3/HomeV3.vue'), 'utf8')

type Rgb = [number, number, number]
function hex(h: string): Rgb {
  return [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)) as Rgb
}
function token(name: string): Rgb {
  const m = css.match(new RegExp(`--uf-${name}:\\s*(#[0-9a-fA-F]{6})`))
  if (!m) throw new Error(`token --uf-${name} not found`)
  return hex(m[1])
}
function background(selector: string): Rgb {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = home.match(new RegExp(`${esc} \\{ background: ([^;]+);`))
  if (!m) throw new Error(`${selector} background not found`)
  const value = m[1].trim()
  if (value.startsWith('#')) return hex(value)
  const rgba = value.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/)
  if (!rgba) throw new Error(`${selector}: unsupported colour ${value}`)
  const a = Number(rgba[4])
  const bg = token('bg')
  return [1, 2, 3].map((i, k) => Number(rgba[i]) * a + bg[k] * (1 - a)) as Rgb
}
function luminance([r, g, b]: Rgb): number {
  const [lr, lg, lb] = [r, g, b].map(v => v / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}
function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

describe('Home v3 win/loss marks contrast', () => {
  for (const selector of ['.home3-wl li.is-l', '.home3-legend i.is-l']) {
    it(`${selector} is at least 3:1 on --uf-bg`, () => {
      expect(contrast(background(selector), token('bg'))).toBeGreaterThanOrEqual(3)
    })
  }
})
