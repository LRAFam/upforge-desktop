/** Count labels shared by the desktop and the web (no app dependencies, so the web can copy it). */
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "14 games checked" */
export function gamesCheckedLabel(n: number): string {
  return `${plural(n, 'game')} checked`
}

/** "3 AI-analysed" (short, after another count) or "3 AI-analysed matches" (on its own). */
export function aiAnalysedLabel(n: number, standalone = false): string {
  return standalone ? `${plural(n, 'AI-analysed match', 'AI-analysed matches')}` : `${n} AI-analysed`
}
