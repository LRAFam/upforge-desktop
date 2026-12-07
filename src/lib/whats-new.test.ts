import { existsSync, readFileSync, statSync } from 'node:fs'
import vm from 'node:vm'
import { compileScript, parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import * as vue from 'vue'
import { describe, expect, it } from 'vitest'
import { renderToString } from 'vue/server-renderer'
import pkg from '../../package.json'
import releaseNotes from '../../release-notes.json'
import * as whatsNew from './whats-new'
import {
  RELEASE_NOTES, WHATS_NEW_SEEN_KEY, closeWhatsNew, compareVersions, notesBetween, openWhatsNew,
  readWhatsNewSeen, whatsNewMediaUrl, whatsNewOnLaunch, whatsNewPanel,
  type HighlightRelease, type MinorRelease, type ReleaseNote,
} from './whats-new'

const minor = (version: string): MinorRelease => ({ version, date: '2026-01-01', kind: 'minor', summary: `Fixes in ${version}.` })
const big = (version: string): HighlightRelease => ({
  version, date: '2026-01-01', kind: 'highlight', headline: `Big ${version}.`, hero: `${version}/hero.webp`,
  highlights: [{ label: 'Progress', title: 'A thing', line: 'It does this.', media: { image: `${version}/a.webp` }, action: { label: 'Open Progress', route: '/stats' } }],
  also: [{ area: 'Matches', text: 'Smaller fix.' }],
})
const all: ReleaseNote[] = [minor('3.5.1'), big('3.5.0'), minor('3.4.49'), big('3.4.48'), minor('3.4.47')]

const MEDIA_DIR = new URL('../assets/whats-new/', import.meta.url)
const IMAGE_MAX = 400 * 1024
const VIDEO_MAX = 4 * 1024 * 1024
const entries = releaseNotes as ReleaseNote[]

/** Every player-facing string in an entry. */
function texts(e: ReleaseNote): string[] {
  if (e.kind === 'minor') return [e.summary]
  return [e.headline, e.alsoTitle ?? '', ...e.highlights.flatMap(h => [h.label, h.title, h.line, h.action.label]), ...e.also.flatMap(a => [a.area, a.text])]
}
function mediaPaths(e: ReleaseNote): string[] {
  if (e.kind === 'minor') return []
  return [e.hero, ...e.highlights.flatMap(h => [h.media.image, h.media.video ?? '']).filter(Boolean)]
}

describe('release-notes.json (release gate)', () => {
  it('has an entry for the package.json version — add one to release-notes.json before bumping', () => {
    const entry = RELEASE_NOTES.find(e => e.version === pkg.version)
    expect(entry, `release-notes.json has no entry for ${pkg.version}`).toBeTruthy()
  })

  it('the released version (and anything older) uses no TODO-capture placeholder media — capture real screenshots first', () => {
    for (const e of entries.filter(x => compareVersions(x.version, pkg.version) <= 0)) {
      for (const p of mediaPaths(e)) expect(p, `${e.version} still uses ${p}`).not.toMatch(/TODO-capture/i)
    }
  })

  it('every entry has a unique version, a date and a known kind', () => {
    const seen = new Set<string>()
    for (const e of entries) {
      expect(e.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(seen.has(e.version), `duplicate ${e.version}`).toBe(false)
      seen.add(e.version)
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(['highlight', 'minor']).toContain(e.kind)
    }
  })

  it('minor: one short summary line', () => {
    for (const e of entries.filter((x): x is MinorRelease => x.kind === 'minor')) {
      expect(e.summary.trim().length).toBeGreaterThan(0)
      expect(e.summary.length).toBeLessThanOrEqual(140)
    }
  })

  it('highlight: headline, hero, 1–4 highlights each with media and an in-app action, short also list', () => {
    const routes = readFileSync(new URL('../main.ts', import.meta.url), 'utf8')
    for (const e of entries.filter((x): x is HighlightRelease => x.kind === 'highlight')) {
      expect(e.headline.trim().length).toBeGreaterThan(0)
      expect(e.headline.length).toBeLessThanOrEqual(90)
      expect(e.hero, `${e.version} needs a hero image`).toBeTruthy()
      expect(e.highlights.length).toBeGreaterThanOrEqual(1)
      expect(e.highlights.length).toBeLessThanOrEqual(4)
      for (const h of e.highlights) {
        for (const k of ['label', 'title', 'line'] as const) expect(h[k].trim().length, `${e.version} ${k}`).toBeGreaterThan(0)
        expect(h.title.length).toBeLessThanOrEqual(48)
        expect(h.line.length).toBeLessThanOrEqual(160)
        expect(h.media?.image, `${e.version} "${h.title}" needs an image`).toBeTruthy()
        if (h.media.position) expect(h.media.position).toMatch(/^\d{1,3}% \d{1,3}%$/)
        expect(h.action.label.trim().length).toBeGreaterThan(0)
        expect(routes, `${h.action.route} is not an app route`).toContain(`path: '${h.action.route}'`)
      }
      expect(Array.isArray(e.also)).toBe(true)
      expect(e.also.length).toBeLessThanOrEqual(8)
      for (const a of e.also) expect(a.area.length && a.text.length).toBeTruthy()
    }
  })

  it('media files exist under src/assets/whats-new/<version>/ and stay small (images ≤ 400 KB, video ≤ 4 MB)', () => {
    for (const e of entries) {
      for (const p of mediaPaths(e)) {
        expect(p.startsWith(`${e.version}/`), `${p} must live in ${e.version}/`).toBe(true)
        const file = new URL(p, MEDIA_DIR)
        expect(existsSync(file), `missing ${p}`).toBe(true)
        const size = statSync(file).size
        if (/\.(webp|jpe?g)$/i.test(p)) expect(size, `${p} is over 400 KB`).toBeLessThanOrEqual(IMAGE_MAX)
        else if (/\.(webm|mp4)$/i.test(p)) expect(size, `${p} is over 4 MB`).toBeLessThanOrEqual(VIDEO_MAX)
        else throw new Error(`${p}: use webp/jpg images or webm/mp4 video`)
      }
    }
  })

  it('text is player-facing and safe for a public repo: no links, handles, ticket ids or PR numbers', () => {
    for (const e of entries) {
      for (const n of texts(e)) {
        expect(n, n).not.toMatch(/https?:\/\/|www\.|@\w|#\d|\b[A-Z]{2,}\d{3,}\b|trello/i)
      }
    }
  })
})

describe('compareVersions / notesBetween', () => {
  it('compares numerically and lists a range newest first', () => {
    expect(compareVersions('3.4.10', '3.4.9')).toBeGreaterThan(0)
    expect(compareVersions('3.4.47', '3.4.47')).toBe(0)
    expect(notesBetween('3.4.47', '3.5.0', all).map(e => e.version)).toEqual(['3.5.0', '3.4.49', '3.4.48'])
    expect(notesBetween(null, '3.4.48', all).map(e => e.version)).toEqual(['3.4.48', '3.4.47'])
  })
})

describe('whatsNewOnLaunch', () => {
  it('fresh install: nothing, marked seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.48', onboarded: false, all })).toEqual({ takeover: null, markSeenNow: true })
  })

  it('same version, or a downgrade: nothing', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.4.48', current: '3.4.48', onboarded: true, all })).toEqual({ takeover: null, markSeenNow: false })
    expect(whatsNewOnLaunch({ lastSeen: '3.5.0', current: '3.4.48', onboarded: true, all }).takeover).toBeNull()
  })

  it('a highlight update: its takeover, stored as seen only when it closes', () => {
    const d = whatsNewOnLaunch({ lastSeen: '3.4.47', current: '3.4.48', onboarded: true, all })
    expect(d.takeover?.release.version).toBe('3.4.48')
    expect(d.takeover?.extra).toEqual([])
    expect(d.markSeenNow).toBe(false)
  })

  it('a minor update: no popup (Help only), marked seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.4.48', current: '3.4.49', onboarded: true, all })).toEqual({ takeover: null, markSeenNow: true })
  })

  it('skipped versions: newest highlight takeover, every other version one line in its Also list', () => {
    const d = whatsNewOnLaunch({ lastSeen: '3.4.47', current: '3.5.1', onboarded: true, all })
    expect(d.takeover?.release.version).toBe('3.5.0')
    expect(d.takeover?.extra).toEqual([
      { area: '3.5.1', text: 'Fixes in 3.5.1.' },
      { area: '3.4.49', text: 'Fixes in 3.4.49.' },
      { area: '3.4.48', text: 'Big 3.4.48.' },
    ])
  })

  it('updated from a build before this existed: this version only', () => {
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.48', onboarded: true, all }).takeover?.release.version).toBe('3.4.48')
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.49', onboarded: true, all }).takeover).toBeNull()
  })
})

describe('takeover state', () => {
  it('closing stores the version as seen; a replay from Help stores nothing', () => {
    const store = new Map<string, string>()
    ;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
    try {
      openWhatsNew({ release: big('3.4.48'), extra: [] }, '3.4.48')
      expect(whatsNewPanel.open).toBe(true)
      closeWhatsNew()
      expect(whatsNewPanel.open).toBe(false)
      expect(store.get(WHATS_NEW_SEEN_KEY)).toBe('3.4.48')
      expect(readWhatsNewSeen()).toBe('3.4.48')
      store.clear()
      openWhatsNew({ release: big('3.4.48'), extra: [] })
      closeWhatsNew()
      expect(store.size).toBe(0)
    } finally {
      delete (globalThis as any).localStorage
    }
  })

  it('bundled media resolve to URLs', () => {
    const hero = entries.find((e): e is HighlightRelease => e.kind === 'highlight')?.hero
    if (hero) expect(whatsNewMediaUrl(hero)).toBeTruthy()
    expect(whatsNewMediaUrl('0.0.0/missing.webp')).toBeUndefined()
  })

  it('App renders the takeover and Help lists every version with Open for highlights', () => {
    const app = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
    expect(app).toContain('<WhatsNewTakeoverV3')
    expect(app).toContain('whatsNewOnLaunch(')
    const help = readFileSync(new URL('../views/v3/HelpV3.vue', import.meta.url), 'utf8')
    expect(help).toContain('notesBetween(null, __APP_VERSION__)')
    expect(help).toContain('@click="replay(r)"')
  })
})

// Compile the SFC by hand, as the other component tests in this repo do (no Vite Vue plugin in vitest).
function loadTakeover(push: (to: string) => Promise<void>) {
  const { descriptor } = parse(readFileSync(new URL('../components/v3/shell/WhatsNewTakeoverV3.vue', import.meta.url), 'utf8'))
  const script = compileScript(descriptor, { id: 'wn-test', inlineTemplate: true })
  const code = ts.transpileModule(script.content, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports: any = {}
  const modules: Record<string, unknown> = { vue, 'vue-router': { useRouter: () => ({ push }) }, '../../../lib/whats-new': whatsNew }
  vm.runInNewContext(code, { exports, window: undefined, document: undefined, require: (id: string) => {
    if (id in modules) return modules[id]
    throw new Error(`Unexpected import: ${id}`)
  } })
  return exports.default
}

describe('WhatsNewTakeoverV3', () => {
  it('opens on the intro: version, headline, story segments, Skip and the red action', async () => {
    const Takeover = loadTakeover(async () => {})
    const release = big('3.4.48')
    const ctx: any = {}
    await renderToString(vue.createSSRApp({ render: () => vue.h(Takeover, { takeover: { release, extra: [] } }) }), ctx)
    const html = String(ctx.teleports?.body ?? '')
    expect(html).toContain('role="dialog"')
    expect(html).toContain('What&#39;s new in 3.4.48')
    expect(html).toContain('>3.4.48</h1>')
    expect(html).toContain('Big 3.4.48.')
    expect(html.match(/class="wn-seg"/g)).toHaveLength(3) // intro + 1 highlight + also
    expect(html).toContain('>Skip<')
    expect(html).toContain('See what&#39;s new')
  })
})
