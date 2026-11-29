/**
 * Accessibility guard (UX1124-38): Tailwind gray-500/600/700 text is remapped in main.css to the
 * v3 faint token so it meets WCAG AA (4.5:1) on the app's dark surfaces.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const main = readFileSync(join(__dirname, '..', 'assets', 'main.css'), 'utf8')
const v3 = readFileSync(join(__dirname, 'v3.css'), 'utf8')

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const block = main.match(/@layer utilities \{\s*([^{]*)\{\s*color:\s*(#[0-9a-fA-F]{6});/)

describe('grey text contrast', () => {
  it('remaps gray-500/600/700 text and placeholders inside the utilities layer', () => {
    expect(block).not.toBeNull()
    const selectors = block![1]
    for (const shade of [500, 600, 700]) {
      expect(selectors).toContain(`.text-gray-${shade}`)
      expect(selectors).toContain(`.placeholder\\:text-gray-${shade}::placeholder`)
    }
    // Only text colours: background, border, fill and ring greys are untouched
    expect(selectors).not.toMatch(/\.(bg|border|fill|ring)-gray/)
  })

  it('uses the v3 faint token value', () => {
    const faint = v3.match(/--uf-faint:\s*(#[0-9a-fA-F]{6})/)![1]
    expect(block![2].toLowerCase()).toBe(faint.toLowerCase())
  })

  // v3 chrome, bg, raised and hover, plus the legacy Tailwind gray-900 panels
  for (const surface of ['#0b0e12', '#0e1116', '#151a21', '#1c222b', '#111827']) {
    it(`remapped grey text is at least 4.5:1 on ${surface}`, () => {
      expect(contrast(block![2], surface)).toBeGreaterThanOrEqual(4.5)
    })
  }
})
