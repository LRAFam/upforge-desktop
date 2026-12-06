/**
 * Which board Leaderboards opens on: the drill, difficulty and length of the player's newest run,
 * so it shows the board they rank on (Practice shows "#3" for that drill) instead of a drill they
 * never played. Falls back to Flick · medium · 60 s.
 */
import { TRAINER_BOARD_DIFFICULTIES, TRAINER_BOARD_DURATIONS } from '../../lib/manual-trainer-options'

export interface LeaderboardStart { scenario: string; difficulty: string; duration_seconds: number }

export const DEFAULT_LEADERBOARD_START: LeaderboardStart = { scenario: 'flick', difficulty: 'medium', duration_seconds: 60 }

export function leaderboardStart(
  sessions: ReadonlyArray<{ scenario: string; duration_seconds: number; completed_at: string; metadata?: Record<string, unknown> }> | null | undefined,
  allowedScenarios: readonly string[],
): LeaderboardStart {
  const newest = [...(sessions ?? [])]
    .filter(s => allowedScenarios.includes(s.scenario))
    .sort((a, b) => Date.parse(b.completed_at) - Date.parse(a.completed_at))[0]
  if (!newest) return DEFAULT_LEADERBOARD_START
  const diff = String(newest.metadata?.difficulty ?? '')
  return {
    scenario: newest.scenario,
    difficulty: (TRAINER_BOARD_DIFFICULTIES as readonly string[]).includes(diff) ? diff : DEFAULT_LEADERBOARD_START.difficulty,
    duration_seconds: (TRAINER_BOARD_DURATIONS as readonly number[]).includes(newest.duration_seconds) ? newest.duration_seconds : DEFAULT_LEADERBOARD_START.duration_seconds,
  }
}
