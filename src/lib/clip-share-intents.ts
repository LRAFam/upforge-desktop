/**
 * Share intents for a clip link. X and Reddit open a prefilled post in the browser;
 * the link is always an UpForge share page (checked again in the main process).
 */
export type ClipShareTarget = 'x' | 'reddit'

export const CLIP_SHARE_TARGETS: ReadonlyArray<{ target: ClipShareTarget; label: string }> = [
  { target: 'x', label: 'Post on X' },
  { target: 'reddit', label: 'Post on Reddit' },
]

/** Only https links on upforge.gg can be shared through an intent. */
export function isUpforgeShareLink(url: string): boolean {
  try {
    const u = new URL(url)
    const host = u.hostname.toLowerCase()
    return u.protocol === 'https:' && (host === 'upforge.gg' || host === 'www.upforge.gg')
      && u.username === '' && u.password === ''
  } catch {
    return false
  }
}

/** Post text, e.g. "My clutch on Ascent". Plain and short so it fits any post. */
export function clipShareText(clip: { title?: string | null; trigger?: string | null; map?: string | null }): string {
  const title = clip.title?.trim()
  if (title) return title.slice(0, 100)
  const moment = clip.trigger === 'clutch' ? 'clutch'
    : clip.trigger === 'ace' ? 'ace'
      : clip.trigger === 'multikill' ? 'multi-kill'
        : 'play'
  return clip.map ? `My ${moment} on ${clip.map}` : `My ${moment}`
}

/** Intent URL for the target, or null when the link is not an UpForge share link. */
export function clipShareIntentUrl(target: ClipShareTarget, link: string, text: string): string | null {
  if (!isUpforgeShareLink(link)) return null
  const t = text.slice(0, 200)
  if (target === 'x') {
    return `https://twitter.com/intent/tweet?url=${encodeURIComponent(link)}&text=${encodeURIComponent(t)}`
  }
  return `https://www.reddit.com/submit?url=${encodeURIComponent(link)}&title=${encodeURIComponent(t)}`
}

const GAME_TAGS: Record<string, string> = { valorant: '#valorant', cs2: '#cs2', deadlock: '#deadlock', lol: '#leagueoflegends' }

/** Caption to paste with a vertical upload (TikTok has no share link intent). */
export function clipVerticalCaption(
  clip: { title?: string | null; trigger?: string | null; map?: string | null; game?: string | null },
  shareLink?: string | null,
): string {
  const tags = [GAME_TAGS[clip.game ?? 'valorant'] ?? '#valorant', '#upforge'].join(' ')
  const link = shareLink && isUpforgeShareLink(shareLink) ? `\n${shareLink}` : ''
  return `${clipShareText(clip)} ${tags}${link}`
}
