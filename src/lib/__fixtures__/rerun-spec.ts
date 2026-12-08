/**
 * A real GET /api/valorant/insights/rerun 200 body (Dec 2026 contract), with its match id and duel id replaced.
 */
export const RERUN_SPEC_BODY = {
  "schema": 1,
  "duel_id": 123,
  "match_id": "fixture-match-rerun",
  "round": 10,
  "map": "Summit",
  "callout": "B Tower",
  "weapon": {
    "player": "Vandal",
    "enemy": "Phantom"
  },
  "enemy_agent": "Cypher",
  "distance_m": 46.1,
  "angle_off_deg": -42,
  "enemy_height_m": -2.5,
  "peek": {
    "style": "swing",
    "visible_ms_before_kill": 351,
    "enemy_speed": 0
  },
  "player": {
    "speed": 425,
    "was_moving": true
  },
  "summary": "Your Round 10 death on Summit: Cypher at 46 m, 42° to your left, swung out at you. You were moving when the fight started."
} as const
