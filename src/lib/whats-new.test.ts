import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import pkg from '../../package.json'
import releaseNotes from '../../release-notes.json'
import {
  RELEASE_NOTES, WHATS_NEW_SEEN_KEY, closeWhatsNew, compareVersions, notesBetween, openWhatsNew,
  readWhatsNewSeen, whatsNewOnLaunch, whatsNewPanel, type ReleaseNote,
} from './whats-new'

const note = (version: string): ReleaseNote => ({ version, date: '2026-01-01', notes: [`Change in ${version}.`] })
const all = [note('3.5.0'), note('3.4.49'), note('3.4.48'), note('3.4.47'), note('3.4.40')]

describe('release-notes.json (release gate)', () => {
  it('has an entry for the package.json version — add one to release-notes.json before bumping', () => {
    const entry = RELEASE_NOTES.find(e => e.version === pkg.version)
    expect(entry, `release-notes.json has no entry for ${pkg.version}`).toBeTruthy()
  })

  it('every entry is a valid, unique version with a date and 1–6 short, player-facing bullets', () => {
    const seen = new Set<string>()
    for (const e of releaseNotes as ReleaseNote[]) {
      expect(e.version).toMatch(/^\d+\.\d+\.\d+$/)
      expect(seen.has(e.version), `duplicate ${e.version}`).toBe(false)
      seen.add(e.version)
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(e.notes.length).toBeGreaterThanOrEqual(1)
      expect(e.notes.length).toBeLessThanOrEqual(6)
      for (const n of e.notes) {
        expect(n.trim().length).toBeGreaterThan(0)
        expect(n.length, n).toBeLessThanOrEqual(200)
        // Public repo + player-facing: no links, handles, ticket ids or PR numbers.
        expect(n, n).not.toMatch(/https?:\/\/|www\.|@\w|#\d|\b[A-Z]{2,}\d{3,}\b|trello/i)
      }
    }
  })
})

describe('compareVersions', () => {
  it('compares numerically', () => {
    expect(compareVersions('3.4.10', '3.4.9')).toBeGreaterThan(0)
    expect(compareVersions('3.4.9', '3.5.0')).toBeLessThan(0)
    expect(compareVersions('3.4.47', '3.4.47')).toBe(0)
  })
})

describe('notesBetween', () => {
  it('lists versions after the last seen up to the current one, newest first, capped at 3', () => {
    expect(notesBetween('3.4.40', '3.4.49', all).map(e => e.version)).toEqual(['3.4.49', '3.4.48', '3.4.47'])
    expect(notesBetween('3.4.47', '3.4.49', all).map(e => e.version)).toEqual(['3.4.49', '3.4.48'])
    expect(notesBetween(null, '3.4.48', all, 2).map(e => e.version)).toEqual(['3.4.48', '3.4.47'])
  })
})

describe('whatsNewOnLaunch', () => {
  it('fresh install: shows nothing and marks this version seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: null, current: '3.4.49', onboarded: false, all })).toEqual({ entries: [], markSeenNow: true })
  })

  it('same version as last launch: nothing to do', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.4.49', current: '3.4.49', onboarded: true, all })).toEqual({ entries: [], markSeenNow: false })
  })

  it('after an update: every version since the last seen, newest first; stored only on dismiss', () => {
    const d = whatsNewOnLaunch({ lastSeen: '3.4.47', current: '3.4.49', onboarded: true, all })
    expect(d.entries.map(e => e.version)).toEqual(['3.4.49', '3.4.48'])
    expect(d.markSeenNow).toBe(false)
  })

  it('updated from a build before this panel existed: this version only', () => {
    const d = whatsNewOnLaunch({ lastSeen: null, current: '3.4.48', onboarded: true, all })
    expect(d.entries.map(e => e.version)).toEqual(['3.4.48'])
  })

  it('no notes for the new version(s): nothing shown, marked seen', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.5.0', current: '3.5.1', onboarded: true, all })).toEqual({ entries: [], markSeenNow: true })
  })

  it('downgrade: nothing shown', () => {
    expect(whatsNewOnLaunch({ lastSeen: '3.5.0', current: '3.4.49', onboarded: true, all }).entries).toEqual([])
  })
})

describe('panel state', () => {
  it('dismiss stores the version as seen; reopening from Help stores nothing', () => {
    const store = new Map<string, string>()
    ;(globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }
    try {
      openWhatsNew([note('3.4.48')], '3.4.48')
      expect(whatsNewPanel.open).toBe(true)
      closeWhatsNew()
      expect(whatsNewPanel.open).toBe(false)
      expect(store.get(WHATS_NEW_SEEN_KEY)).toBe('3.4.48')
      expect(readWhatsNewSeen()).toBe('3.4.48')

      store.clear()
      openWhatsNew([note('3.4.48')])
      closeWhatsNew()
      expect(store.size).toBe(0)

      openWhatsNew([])
      expect(whatsNewPanel.open).toBe(false)
    } finally {
      delete (globalThis as any).localStorage
    }
  })

  it('App renders the panel and Help reopens it', () => {
    const app = readFileSync(new URL('../App.vue', import.meta.url), 'utf8')
    expect(app).toContain('<WhatsNewDialogV3')
    expect(app).toContain('whatsNewOnLaunch(')
    const help = readFileSync(new URL('../views/v3/HelpV3.vue', import.meta.url), 'utf8')
    expect(help).toContain('openWhatsNew(recentNotes)')
  })
})
