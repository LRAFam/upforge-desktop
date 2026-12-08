/**
 * Made-up replay stats bodies in the exact GET /api/valorant/insights/replay-stats shape.
 * Invented numbers, no real player or match.
 */
export const REPLAY_STATS_BODY = {
  sample: { matches: 6, rounds: 140 },
  lines: [
    "Your first bullet hits 41% when you're still, 12% when moving.",
    '4 of the 11 times you ran close to an enemy, you died within 5 seconds (36%, against 20% when you walked or stood still).',
    'Your Flashpoint touched an enemy in 6 of 14 casts.',
  ],
  movement: { ran_near_enemy: 11, died_within_5s: 4, first_shot_still_pct: 58, fights: 60 },
  weapons: [
    {
      weapon: 'Vandal', shots: 412, first_shot_still_hit_pct: 41, first_shot_moving_hit_pct: 12,
      hit_pct_by_bullet: { '1': 33, '2-3': 25, '4-8': 14, '9+': 6 }, headshot_pct: 22, shots_per_kill: 9.1,
    },
    {
      weapon: 'Sheriff', shots: 46, first_shot_still_hit_pct: 38, first_shot_moving_hit_pct: null,
      hit_pct_by_bullet: { '1': 35, '2-3': 21, '4-8': null, '9+': null }, headshot_pct: 30, shots_per_kill: 4.6,
    },
    {
      weapon: 'Spectre', shots: 120, first_shot_still_hit_pct: 36, first_shot_moving_hit_pct: 24,
      hit_pct_by_bullet: { '1': 30, '2-3': 27, '4-8': 19, '9+': 11 }, headshot_pct: 14, shots_per_kill: 11.4,
    },
  ],
  utility: [
    { slot: 'Ability1', name: 'Flashpoint', casts: 14, touched_enemy: 6, led_to_kill: 3 },
    { slot: 'Grenade', name: 'Blaze', casts: 9, touched_enemy: 2, led_to_kill: 1 },
    { slot: 'Ability2', name: 'Curveball', casts: 11, touched_enemy: null, led_to_kill: 2 },
    { slot: 'Ultimate', name: 'Run It Back', casts: 2, touched_enemy: 0, led_to_kill: 0 },
  ],
  unused_ability_deaths: 5,
}

/** One match, some sections too thin (null). */
export const MATCH_REPLAY_STATS_BODY = {
  sample: { matches: 1, rounds: 23 },
  lines: ["Your first bullet hits 44% when you're still, 9% when moving."],
  movement: { ran_near_enemy: 3, died_within_5s: 2, first_shot_still_pct: 61, fights: 13 },
  weapons: [
    {
      weapon: 'Vandal', shots: 88, first_shot_still_hit_pct: 44, first_shot_moving_hit_pct: 9,
      hit_pct_by_bullet: { '1': 36, '2-3': 22, '4-8': 12, '9+': null }, headshot_pct: 25, shots_per_kill: 8.0,
    },
  ],
  utility: null,
  unused_ability_deaths: null,
}

/** Nothing parsed yet. */
export const EMPTY_REPLAY_STATS_BODY = {
  sample: { matches: 0, rounds: 0 },
  lines: [],
  movement: null,
  weapons: [],
  utility: null,
  unused_ability_deaths: null,
}
