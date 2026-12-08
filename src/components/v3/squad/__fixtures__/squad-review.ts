/**
 * GET /api/teams/{team}/replay-review bodies in the contract shape. Numbers are from a real ranked replay
 * (about 1 in 10 deaths traded is normal); the match id is made up and there is no player data.
 */
export const SQUAD_REVIEW_BODY = {
  match_id: '00000000-0000-4000-8000-000000000009',
  lines: [
    '12 of 99 deaths were traded within 3 s. The nearest teammate was a median 13 m away when someone died.',
    '17 s from first util to plant on your B executes (median of 5). Your fastest took 5.9 s.',
    '28 of 128 first fights started with no teammate within 25 m.'
  ],
  executes: [
    {
      round: 1,
      site: 'B',
      util_to_plant_s: 17.5,
      won: true
    },
    {
      round: 2,
      site: 'A',
      util_to_plant_s: 22.9,
      won: true
    },
    {
      round: 3,
      site: 'A',
      util_to_plant_s: 20.1,
      won: false
    },
    {
      round: 5,
      site: 'B',
      util_to_plant_s: 5.9,
      won: true
    },
    {
      round: 6,
      site: 'A',
      util_to_plant_s: 33.3,
      won: true
    },
    {
      round: 7,
      site: 'A',
      util_to_plant_s: null,
      won: true
    },
    {
      round: 9,
      site: 'B',
      util_to_plant_s: 17.4,
      won: false
    },
    {
      round: 10,
      site: 'A',
      util_to_plant_s: null,
      won: false
    },
    {
      round: 12,
      site: 'B',
      util_to_plant_s: 34.6,
      won: true
    },
    {
      round: 27,
      site: 'B',
      util_to_plant_s: 15,
      won: true
    }
  ],
  trades: {
    deaths: 99,
    traded: 12,
    median_nearest_teammate_m: 12.6,
    window_s: 3
  },
  spacing: {
    isolated_first_contacts: 28,
    rounds: 28,
    first_contacts: 128,
    rounds_with_isolated: 16,
    median_nearest_teammate_m: 12.9,
    isolated_m: 25
  },
  retakes: [
    {
      round: 13,
      site: 'A',
      plant_to_contact_s: 29,
      won: false
    },
    {
      round: 14,
      site: 'A',
      plant_to_contact_s: 15,
      won: false
    },
    {
      round: 15,
      site: 'B',
      plant_to_contact_s: 3.1,
      won: false
    },
    {
      round: 18,
      site: 'A',
      plant_to_contact_s: 0.3,
      won: true
    },
    {
      round: 19,
      site: 'B',
      plant_to_contact_s: 9,
      won: false
    },
    {
      round: 20,
      site: 'B',
      plant_to_contact_s: 3.8,
      won: true
    },
    {
      round: 22,
      site: 'B',
      plant_to_contact_s: 0.2,
      won: true
    },
    {
      round: 23,
      site: 'A',
      plant_to_contact_s: 7,
      won: false
    },
    {
      round: 24,
      site: 'B',
      plant_to_contact_s: 7.7,
      won: true
    },
    {
      round: 26,
      site: 'A',
      plant_to_contact_s: 5.4,
      won: true
    }
  ],
  players: [
    {
      agent: 'Jett',
      name: null,
      deaths: 23,
      traded: 4,
      isolated: 8,
      first_contacts: 27,
      median_nearest_teammate_m: 13.1
    },
    {
      agent: 'Skye',
      name: null,
      deaths: 22,
      traded: 2,
      isolated: 6,
      first_contacts: 25,
      median_nearest_teammate_m: 12.9
    },
    {
      agent: 'Hush',
      name: null,
      deaths: 20,
      traded: 4,
      isolated: 2,
      first_contacts: 28,
      median_nearest_teammate_m: 11.1
    },
    {
      agent: 'Clove',
      name: null,
      deaths: 19,
      traded: 1,
      isolated: 9,
      first_contacts: 25,
      median_nearest_teammate_m: 21.5
    },
    {
      agent: 'Sage',
      name: null,
      deaths: 15,
      traded: 1,
      isolated: 3,
      first_contacts: 23,
      median_nearest_teammate_m: 10.5
    }
  ]
}

/** Same review with two players named, as the API does for Squad members (names made up). */
export const SQUAD_REVIEW_NAMED_BODY = {
  ...SQUAD_REVIEW_BODY,
  players: SQUAD_REVIEW_BODY.players.map((p, i) => ({ ...p, name: i === 0 ? 'Teammate A' : i === 3 ? 'Teammate B' : null })),
}

export const SQUAD_REVIEW_PENDING_BODY = { status: 'pending', retry_after_ms: 1500 }
