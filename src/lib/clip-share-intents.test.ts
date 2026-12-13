import { describe, expect, it } from 'vitest'
import { clipShareIntentUrl, clipShareText, isUpforgeShareLink } from './clip-share-intents'

const link = 'https://upforge.gg/match/abc123?ref=CODE'

describe('clip share intents', () => {
  it('builds an X post with the link and text', () => {
    const url = new URL(clipShareIntentUrl('x', link, 'My clutch on Ascent')!)
    expect(url.origin + url.pathname).toBe('https://twitter.com/intent/tweet')
    expect(url.searchParams.get('url')).toBe(link)
    expect(url.searchParams.get('text')).toBe('My clutch on Ascent')
  })

  it('builds a Reddit submit with the link and title', () => {
    const url = new URL(clipShareIntentUrl('reddit', link, 'My ace')!)
    expect(url.origin + url.pathname).toBe('https://www.reddit.com/submit')
    expect(url.searchParams.get('url')).toBe(link)
    expect(url.searchParams.get('title')).toBe('My ace')
  })

  it('refuses links that are not UpForge https share links', () => {
    for (const bad of ['http://upforge.gg/match/a', 'https://evil.example/match/a', 'https://upforge.gg.evil.example/a', 'https://user:pw@upforge.gg/a', 'not a url']) {
      expect(isUpforgeShareLink(bad)).toBe(false)
      expect(clipShareIntentUrl('x', bad, 'x')).toBeNull()
    }
    expect(isUpforgeShareLink('https://www.upforge.gg/match/a')).toBe(true)
  })

  it('uses the clip name, else a plain description of the moment', () => {
    expect(clipShareText({ title: '  Insane flick ' })).toBe('Insane flick')
    expect(clipShareText({ trigger: 'clutch', map: 'Ascent' })).toBe('My clutch on Ascent')
    expect(clipShareText({ trigger: 'multikill', map: null })).toBe('My multi-kill')
    expect(clipShareText({ trigger: 'kill' })).toBe('My play')
  })
})
