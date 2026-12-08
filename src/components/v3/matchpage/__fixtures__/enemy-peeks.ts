/**
 * /api/valorant/insights/enemy-habits bodies in the exact contract shape. Sentences and counts follow the
 * real rule (>= 4 rounds and >= 33 % of that side, max 3 lines); match ids are made up, no player data.
 */
export const ONE_LINE_PEEKS_BODY = {
  match_id: '00000000-0000-4000-8000-000000000001',
  map_url: '/Game/Maps/Plummet/Plummet',
  lines: ['Their Cypher peeked B Gym first in 5 of 13 defence rounds. You held it in 2 rounds.'],
  habits: [{ enemy_agent: 'Cypher', side: 'defense', callout: 'B Gym', rounds: 5, of: 13, you_held: 2 }],
}

export const TWO_LINE_PEEKS_BODY = {
  match_id: '00000000-0000-4000-8000-000000000002',
  map_url: '/Game/Maps/Plummet/Plummet',
  lines: [
    'Their Waylay peeked B Main first in 5 of 14 defence rounds. You never held it.',
    'Their Chamber peeked A Garden first in 5 of 14 defence rounds. You held it once.',
  ],
  habits: [
    { enemy_agent: 'Waylay', side: 'defense', callout: 'B Main', rounds: 5, of: 14, you_held: 0 },
    { enemy_agent: 'Chamber', side: 'defense', callout: 'A Garden', rounds: 5, of: 14, you_held: 1 },
  ],
}

export const EMPTY_PEEKS_BODY = { match_id: '00000000-0000-4000-8000-000000000003', map_url: null, lines: [], habits: [] }
