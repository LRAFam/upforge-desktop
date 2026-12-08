/**
 * Made-up "Your map" body in the exact /api/valorant/insights/map shape.
 * Fake match ids, no real player. Positions are Ascent callouts from valorant-api, as 0..1 minimap coords.
 */
export const ASCENT_INSIGHTS_BODY = {
  map: {
    uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', name: 'Ascent',
    minimap_url: 'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/displayicon.png',
    x_multiplier: 0.00007, y_multiplier: -0.00007, x_scalar: 0.813895, y_scalar: 0.573242,
  },
  sample: { matches: 9, rounds: 201, kills: 140, deaths: 132, replay_matches: 6 },
  headline: 'On Ascent defence you die at B Main 9 times and kill there twice.',
  zones: [
    { callout: 'B Main', super_region: 'B', x: 0.405, y: 0.712, kills: 2, deaths: 9, verdict: 'stop' },
    { callout: 'Market', super_region: 'Mid', x: 0.298, y: 0.497, kills: 11, deaths: 3, verdict: 'keep' },
    { callout: 'A Tree', super_region: 'A', x: 0.398, y: 0.295, kills: 6, deaths: 7, verdict: 'neutral' },
    { callout: 'Catwalk', super_region: 'Mid', x: 0.525, y: 0.411, kills: 1, deaths: 6, verdict: 'stop' },
    { callout: 'A Rafters', super_region: 'A', x: 0.239, y: 0.144, kills: 8, deaths: 2, verdict: 'keep' },
    { callout: 'Boat House', super_region: 'B', x: 0.27, y: 0.887, kills: 1, deaths: 1, verdict: 'few' },
  ],
  points: [
    { kind: 'death', x: 0.40, y: 0.70, enemy_x: 0.48, enemy_y: 0.69, from: 'side', look_off_deg: 112, round: 7, match_id: 'fixture-match-1', weapon: 'Vandal', enemy_agent: 'Sova', duel_id: 101, source: 'replay' },
    { kind: 'death', x: 0.41, y: 0.72, enemy_x: 0.40, enemy_y: 0.64, from: 'front', look_off_deg: 18, round: 3, match_id: 'fixture-match-1', weapon: 'Phantom', enemy_agent: 'Jett', duel_id: 102, source: 'api' },
    { kind: 'death', x: 0.39, y: 0.73, enemy_x: 0.33, enemy_y: 0.80, from: 'behind', look_off_deg: 164, round: 15, match_id: 'fixture-match-2', weapon: 'Spectre', enemy_agent: 'Raze' },
    { kind: 'death', x: 0.42, y: 0.70, enemy_x: 0.52, enemy_y: 0.70, from: 'side', look_off_deg: 88, round: 19, match_id: 'fixture-match-3', weapon: 'Vandal', enemy_agent: 'Omen' },
    { kind: 'death', x: 0.52, y: 0.42, enemy_x: 0.60, enemy_y: 0.38, from: 'front', look_off_deg: 31, round: 4, match_id: 'fixture-match-2', weapon: 'Operator', enemy_agent: 'Chamber' },
    { kind: 'death', x: 0.53, y: 0.40, enemy_x: 0.46, enemy_y: 0.34, from: 'behind', look_off_deg: 141, round: 11, match_id: 'fixture-match-3', weapon: 'Vandal', enemy_agent: 'Reyna' },
    { kind: 'death', x: 0.39, y: 0.30, enemy_x: 0.44, enemy_y: 0.22, from: 'front', look_off_deg: 12, round: 8, match_id: 'fixture-match-4', weapon: 'Phantom', enemy_agent: 'Killjoy' },
    { kind: 'death', x: 0.30, y: 0.49, enemy_x: 0.37, enemy_y: 0.48, from: 'side', look_off_deg: 76, round: 21, match_id: 'fixture-match-4', weapon: 'Sheriff', enemy_agent: 'Sage' },
    { kind: 'kill', x: 0.29, y: 0.50, enemy_x: 0.38, enemy_y: 0.49, from: null, look_off_deg: null, round: 2, match_id: 'fixture-match-1', weapon: 'Vandal', enemy_agent: 'Skye' },
    { kind: 'kill', x: 0.30, y: 0.48, enemy_x: 0.39, enemy_y: 0.47, from: null, look_off_deg: null, round: 5, match_id: 'fixture-match-2', weapon: 'Vandal', enemy_agent: 'Jett' },
    { kind: 'kill', x: 0.24, y: 0.15, enemy_x: 0.34, enemy_y: 0.17, from: null, look_off_deg: null, round: 9, match_id: 'fixture-match-3', weapon: 'Phantom', enemy_agent: 'Fade' },
    { kind: 'kill', x: 0.25, y: 0.14, enemy_x: 0.33, enemy_y: 0.14, from: null, look_off_deg: null, round: 13, match_id: 'fixture-match-4', weapon: 'Vandal', enemy_agent: 'Breach' },
    { kind: 'kill', x: 0.40, y: 0.29, enemy_x: 0.48, enemy_y: 0.21, from: null, look_off_deg: null, round: 17, match_id: 'fixture-match-1', weapon: 'Guardian', enemy_agent: 'Neon' },
    { kind: 'kill', x: 0.41, y: 0.71, enemy_x: 0.50, enemy_y: 0.68, from: null, look_off_deg: null, round: 22, match_id: 'fixture-match-2', weapon: 'Vandal', enemy_agent: 'Sova' },
  ],
  looking: { deaths_with_facing: 12, front: 5, side: 4, behind: 3, line: '7 of your 12 deaths came from your side or behind.' },
  angles: [
    { held_from: 'Market', watching: 'B Main', fights: 9, won: 7, verdict: 'keep', off_angle: false },
    { held_from: 'A Rafters', watching: 'A Main', fights: 6, won: 5, verdict: 'keep', off_angle: true },
    { held_from: 'B Site', watching: 'B Main', fights: 8, won: 2, verdict: 'stop', off_angle: false },
    { held_from: 'Catwalk', watching: 'Mid Top', fights: 5, won: 1, verdict: 'stop', off_angle: false },
    { held_from: 'A Tree', watching: 'A Main', fights: 7, won: 4, verdict: 'neutral', off_angle: false },
    { held_from: 'Boat House', watching: 'B Lobby', fights: 2, won: 1, verdict: 'few', off_angle: false },
  ],
}

export const EMPTY_INSIGHTS_BODY = {
  map: { ...ASCENT_INSIGHTS_BODY.map },
  sample: { matches: 0, rounds: 0, kills: 0, deaths: 0, replay_matches: 0 },
  headline: null, zones: [], points: [], looking: null, angles: [],
}

export const MAPS_PLAYED_BODY = {
  maps: [
    { uuid: '2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba', name: 'Bind', matches: 4 },
    { uuid: '7eaecc1b-4337-bbf6-6ab9-04b8f06b3319', name: 'Ascent', matches: 9 },
    { uuid: '2fb9a4fd-47b8-4e7d-a969-74b4046ebd53', name: 'Breeze', matches: 2 },
  ],
}
