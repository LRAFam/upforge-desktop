/**
 * One definition per count the app shows in more than one place, with the words that name it.
 * Screens that show the same number must read it through here so they can't drift apart:
 * - games checked: matches whose stats the coach checked (synced match history, no video needed);
 * - AI-analysed: matches with a full UpForge AI analysis;
 * - recordings waiting: recordings that need the player to do something now, for one game;
 * - stored on this PC: every UpForge file on this PC (match videos + clips), as Settings shows it.
 */
import type { PendingRecording } from '../env.d.ts'
import { recordingNeedsUserAction } from './recording-library'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** "14 games checked" */
export function gamesCheckedLabel(n: number): string {
  return `${plural(n, 'game')} checked`
}

/** "3 AI-analysed" (short, after another count) or "3 AI-analysed matches" (on its own). */
export function aiAnalysedLabel(n: number, standalone = false): string {
  return standalone ? `${plural(n, 'AI-analysed match', 'AI-analysed matches')}` : `${n} AI-analysed`
}

/** Recordings that need the player now, for the game in view ('all' = every game). Home and Matches → Action required. */
export function recordingsWaiting<T extends Pick<PendingRecording, 'game'>>(recs: readonly T[], game: string, needsAction: (r: T) => boolean = r => recordingNeedsUserAction(r as unknown as PendingRecording)): T[] {
  return recs.filter(r => (game === 'all' || r.game === game) && needsAction(r))
}

/** Bytes UpForge stores on this PC (videos + clips): the number Settings and Matches both show. */
export function localStorageBytes(usage: { bytes?: number | null } | null | undefined): number {
  return typeof usage?.bytes === 'number' && usage.bytes > 0 ? usage.bytes : 0
}
