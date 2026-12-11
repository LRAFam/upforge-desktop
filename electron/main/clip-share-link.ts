/**
 * Clip share links. A link someone already posted must keep working, so Share reuses the
 * saved token instead of asking the API for a new one (the API used to replace the token).
 * The URL is the API's `share_url`, passed through unchanged (it may carry referral params).
 */
export const LEGACY_SHARE_BASE = 'https://upforge.gg/match/'

export interface SavedShareLink {
  apiClipId: number | null
  shareToken: string | null
  shareUrl?: string | null
  /** Cloud clip the saved token belongs to; a re-upload makes a new cloud clip. */
  shareApiClipId?: number | null
}

/** The saved link when it still belongs to this upload, else null (ask the API). */
export function reusableShareLink(clip: SavedShareLink): { shareToken: string; shareUrl: string } | null {
  if (!clip.apiClipId || !clip.shareToken) return null
  // Records saved before shareApiClipId existed: the token can only be for the current upload
  // unless the clip was re-uploaded, which this cannot tell — reuse it so old links stay alive.
  if (clip.shareApiClipId != null && clip.shareApiClipId !== clip.apiClipId) return null
  return { shareToken: clip.shareToken, shareUrl: clip.shareUrl || `${LEGACY_SHARE_BASE}${clip.shareToken}` }
}

/** Normalise the API reply. The API's share_url wins; the token-only fallback matches old builds. */
export function shareLinkFromApi(res: Record<string, unknown>): { shareToken: string; shareUrl: string } | null {
  const shareToken = typeof res.share_token === 'string' && res.share_token ? res.share_token : null
  if (!shareToken) return null
  const apiUrl = typeof res.share_url === 'string' && res.share_url ? res.share_url : null
  return { shareToken, shareUrl: apiUrl ?? `${LEGACY_SHARE_BASE}${shareToken}` }
}
