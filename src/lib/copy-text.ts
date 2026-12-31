/**
 * Copy text from the renderer. navigator.clipboard throws "Document is not focused" when the
 * window lost focus while we waited (an upload, a share call), so fall back to the main
 * process clipboard. Never throws: returns whether the text was copied.
 */
export async function copyText(
  text: string,
  deps: {
    browser?: { writeText(text: string): Promise<void> } | undefined
    desktop?: ((text: string) => Promise<boolean>) | undefined
  } = {
    browser: typeof navigator !== 'undefined' ? navigator.clipboard : undefined,
    desktop: typeof window !== 'undefined' ? window.api?.window?.copyText : undefined,
  },
): Promise<boolean> {
  if (!text) return false
  try {
    if (deps.browser) {
      await deps.browser.writeText(text)
      return true
    }
  } catch { /* fall through to the main process */ }
  try {
    return deps.desktop ? await deps.desktop(text) : false
  } catch {
    return false
  }
}
