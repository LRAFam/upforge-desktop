import { describe, expect, it } from 'vitest'
import { reusableShareLink, shareLinkFromApi } from './clip-share-link'

describe('reusableShareLink', () => {
  it('reuses the saved link so a posted link keeps working', () => {
    expect(reusableShareLink({ apiClipId: 7, shareToken: 'tok', shareUrl: 'https://upforge.gg/match/tok?ref=abc', shareApiClipId: 7 }))
      .toEqual({ shareToken: 'tok', shareUrl: 'https://upforge.gg/match/tok?ref=abc' })
  })

  it('keeps links from older builds that saved only the token', () => {
    expect(reusableShareLink({ apiClipId: 7, shareToken: 'tok' }))
      .toEqual({ shareToken: 'tok', shareUrl: 'https://upforge.gg/match/tok' })
  })

  it('asks again after a re-upload made a new cloud clip', () => {
    expect(reusableShareLink({ apiClipId: 8, shareToken: 'tok', shareUrl: 'u', shareApiClipId: 7 })).toBeNull()
  })

  it('asks the API when there is no saved token or no upload', () => {
    expect(reusableShareLink({ apiClipId: 7, shareToken: null })).toBeNull()
    expect(reusableShareLink({ apiClipId: null, shareToken: 'tok' })).toBeNull()
  })
})

describe('shareLinkFromApi', () => {
  it('passes the API share_url through unchanged', () => {
    expect(shareLinkFromApi({ share_token: 'tok', share_url: 'https://upforge.gg/match/tok?ref=abc&utm_source=desktop' }))
      .toEqual({ shareToken: 'tok', shareUrl: 'https://upforge.gg/match/tok?ref=abc&utm_source=desktop' })
  })

  it('falls back to the token URL when the API sends no share_url', () => {
    expect(shareLinkFromApi({ share_token: 'tok' })).toEqual({ shareToken: 'tok', shareUrl: 'https://upforge.gg/match/tok' })
  })

  it('returns null without a token', () => {
    expect(shareLinkFromApi({ share_url: 'x' })).toBeNull()
  })
})
