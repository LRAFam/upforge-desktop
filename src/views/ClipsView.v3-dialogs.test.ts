import { readFileSync } from 'node:fs'
import { compileScript, parse } from '@vue/compiler-sfc'
import { describe, expect, it } from 'vitest'

// No clips exist on the test machine, so the v3 clip dialogs are checked at the template level:
// the SFC must compile, and each dialog must be a UfDialog bound to the same state as the old modal.
const source = readFileSync(new URL('./ClipsView.vue', import.meta.url), 'utf8')
const { descriptor, errors } = parse(source)
const template = descriptor.template?.content ?? ''
const dialogs = [...template.matchAll(/<UfDialog\b([^>]*)>/g)].map(m => m[1])

describe('ClipsView v3 dialogs', () => {
  it('compiles', () => {
    expect(errors).toEqual([])
    expect(() => compileScript(descriptor, { id: 'clips-view', inlineTemplate: true })).not.toThrow()
  })

  it('uses UfDialog for the player, analysis confirm, trim and upgrade modals', () => {
    const opens = dialogs.map(a => a.match(/:open="([^"]+)"/)?.[1])
    expect(opens).toEqual(expect.arrayContaining(['!!playingClip', '!!pendingClipAnalysis', 'trimModal.show', 'upgradeModal.show']))
    expect(dialogs.length).toBeGreaterThanOrEqual(4)
    for (const attrs of dialogs) expect(attrs).toMatch(/@close="/)
  })

  it('keeps the old modals for the old design', () => {
    expect(template).toMatch(/v-if="uiV3"/)
    expect(template).toContain('Teleport')
  })
})

describe('ClipsView one-click share', () => {
  const actions = template.slice(template.indexOf('<template v-if="playingClip" #actions>'))

  it('shows Share before upload: Share uploads when needed, then copies the link', () => {
    expect(actions).toMatch(/<UfButton\s+v-if="!cloudOnly"\s+icon="share"[\s\S]*?@click="shareClipNow\(playingClip\)"/)
    expect(source).toMatch(/if \(clip\.uploadStatus !== 'uploaded' && !\(await uploadClip\(clip\)\)\) return/)
  })

  it('offers copy link, X, Reddit, save file and drag out', () => {
    for (const hook of ['clip-copy-link', 'clip-save-file', 'clip-drag-out']) expect(template).toContain(`data-test="${hook}"`)
    expect(template).toContain('v-for="t in CLIP_SHARE_TARGETS"')
  })

  it('opens (and optionally shares) the clip named by the match-end toast', () => {
    expect(source).toContain("route.query.clip")
    expect(source).toMatch(/if \(share\) await shareClipNow\(clip\)/)
  })

  it('labels one best play per match', () => {
    expect(template).toContain('data-test="clip-best-play"')
    expect(source).toContain('bestPlayIds(matchGroups.value.map(g => g.clips))')
  })
})
