import { describe, expect, it } from 'vitest'
import { activeGameFocus, applyGameNotes, CS2_ROUND_DATA_MAX_BYTES, cs2NotesFacts, cs2ReportView, deadlockReportView, lolReportView, ordinal, withFocusStep } from './match-report-games'
import type { FocusItem } from './focuses'

describe('lolReportView', () => {
  const res = {
    match_id: 'EUW1_1',
    account: { is_main: true },
    facts: {
      champion: 'Ahri', role: 'MIDDLE', won: true, duration_sec: 1864, team_kills: 16, enemy_kills: 5,
      kda: { kills: 6, deaths: 3, assists: 2 }, cs: 160, cs_per_min: 5.3, vision_score: 20, damage_share: 0.245,
      challenges: { kill_participation: 0.5, control_wards: 0, solo_kills: 2 },
      lane: { opponent_champion: 'Zed', at: { '10': { cs: 70, opponent_cs: 78 }, '15': { cs: 110, opponent_cs: 118, gold_diff: -600 } } },
      early_deaths: 3,
    },
    focus: { label: 'Deaths per game', progress: { status: 'active' } },
    focus_check: { hit: true },
  }

  it('leads with the biggest measured swing, in whole numbers', () => {
    const v = lolReportView(res)
    expect(v.game).toBe('lol')
    expect(v.result).toBe('win')
    expect(v.score).toBe('16–5')
    expect(v.metaLine).toBe('Ahri · Mid · 31:04')
    expect(v.headline).toBe('You were 600 gold behind Zed at 15:00.')
    expect(v.headlineLabel).toBe('The key number')
    expect(v.facts.find(r => r.label === 'CS at 10:00')?.value).toBe('70 vs Zed 78')
    expect(v.facts.find(r => r.label === 'Share of team damage')?.value).toBe('25%')
    expect(v.positive).toBe('You won 2 solo kills.')
    expect(v.focusCheck).toEqual({ label: 'Deaths per game', hit: true })
  })

  it('turns this match\'s own numbers into at most 3 next steps', () => {
    const steps = lolReportView(res).nextSteps.map(s => s.text)
    expect(steps).toEqual([
      'Aim for 2 or fewer deaths before 14:00 next game (this game: 3).',
      'You were 8 CS behind Zed at 10:00. Next game, put the first 10 minutes into last-hitting.',
      'You placed no control wards. Buy one on your next back.',
    ])
    for (const s of steps) expect(s).not.toMatch(/\d+\.\d/)
  })

  it('marks alt-account matches and never invents missing values', () => {
    const v = lolReportView({ match_id: 'EUW1_2', account: { is_main: false }, facts: { won: false, kda: { kills: 1, deaths: 2, assists: 3 } } })
    expect(v.isAlt).toBe(true)
    expect(v.score).toBeNull()
    expect(v.facts.map(r => r.label)).toEqual(['K / D / A'])
    expect(v.headline).toBe('You finished 1 / 2 / 3.')
    expect(v.nextSteps).toEqual([])
  })
})

describe('deadlockReportView', () => {
  const res = {
    match_id: '55',
    facts: {
      hero: 'Haze', won: true, duration_sec: 1500, kda: { kills: 4, deaths: 3, assists: 6 },
      souls: 30000, souls_rank: 3, lobby_size: 12,
      souls_at: { '10': { souls: 9000, lobby_avg: 10000, lane_opponents_avg: 12000 }, '20': { souls: 21000, lobby_avg: 20500 } },
      orbs_secured: 120, orbs_denied: 9, player_damage: 60000, damage_rank: 1, early_deaths: 2, time_dead_sec: 182,
    },
  }

  it('compares only with the same lobby and uses soul-orb wording', () => {
    const v = deadlockReportView(res)
    expect(v.headline).toBe("At 10:00 you had 3,000 fewer souls than your lane opponents' average.")
    expect(v.facts.find(r => r.label === 'Souls')?.value).toBe('30,000 (3rd of 12)')
    expect(v.facts.find(r => r.label === 'Soul orbs secured')?.value).toBe('120 · 9 denied')
    expect(v.facts.find(r => r.label === 'Time spent dead')?.value).toBe('3m 02s')
    expect(v.positive).toBe('Most hero damage in the lobby (1st of 12).')
    expect(v.nextSteps.map(s => s.text)).toEqual([
      'Aim for 1 or fewer deaths before 10:00 next game (this game: 2).',
      'Stay near your lane’s troopers and secure their soul orbs before trading.',
      'You spent 3m 02s dead. Pick fights you can leave before committing.',
    ])
    expect(JSON.stringify(v)).not.toMatch(/last.?hit/i)
  })

  it('carries the stats-based UpForge score and its breakdown (with the data credit)', () => {
    const v = deadlockReportView({
      ...res,
      upforge_score: 612,
      upforge_score_breakdown: {
        version: 1, score: 612, game: 'deadlock', tier: 'emissary', credit: 'Data from deadlock-api.com',
        baseline: { source: 'tier', tier: 'emissary', samples: 1706, group: 'emissary:13' },
        inputs: [{ key: 'souls_per_min', label: 'Souls / min', value: 1240, percentile: 50, weight: 0.3 }],
      },
    })
    expect(v.upforgeScore).toBe(612)
    expect(v.upforgeScoreBreakdown?.credit).toBe('Data from deadlock-api.com')
    expect(v.upforgeScoreBreakdown?.baseline.samples).toBe(1706)
  })

  it('has no score when the API sends none (never a guess)', () => {
    const v = deadlockReportView({ ...res, upforge_score: null, upforge_score_breakdown: { baseline: {}, inputs: [] } })
    expect(v.upforgeScore).toBeNull()
    expect(v.upforgeScoreBreakdown).toBeNull()
    expect(deadlockReportView(res).upforgeScore).toBeNull()
  })
})

describe('cs2ReportView', () => {
  it('needs a parsed demo', () => {
    expect(cs2ReportView({ id: 'rec_1', map: 'de_mirage', match_stats: null })).toBeNull()
  })

  it('shows only measured stats and opening-duel steps', () => {
    const v = cs2ReportView({
      id: 'rec_1', map: 'de_mirage', finalStats: { won: false },
      match_stats: {
        schema_version: 1, rounds: 22, score: '9-13',
        player_stats: { kills: 14, deaths: 17, assists: 3, adr: 71.4, kast_pct: 64, headshot_pct: null, opening_kills: 2, opening_deaths: 6, clutches_won: 1, clutches_attempted: 3 },
        round_stats: { zero_impact_rounds: 2 }, utility_stats: { teammates_flashed: 4 }, economy_stats: {},
      },
    })!
    expect(v.game).toBe('cs2')
    expect(v.result).toBe('loss')
    expect(v.score).toBe('9-13')
    expect(v.headline).toBe('You lost 6 of 8 opening duels.')
    expect(v.facts.some(r => r.label === 'Headshot kills')).toBe(false)
    expect(v.nextSteps.map(s => s.text)).toEqual([
      'You lost 6 of 8 opening duels. Next game, take the first fight with a teammate ready to trade.',
      'You flashed teammates 4 times. Call your flashes before you throw them.',
    ])
    expect(v.positive).toBe('You won 1 clutch.')
  })
})

describe('ordinal', () => {
  it('handles teens', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd'])
  })
})

describe('applyGameNotes', () => {
  const base = {
    matchId: 'EUW1_1', game: 'lol' as const, headlineLabel: 'The key number', result: 'loss' as const, score: '18–27',
    map: null, agent: null, headline: 'You were 19 CS behind at 10:00.', subline: null, positive: null,
    notesCapped: false, facts: [], focusCheck: null, nextSteps: [{ text: 'Rule step', drillMetric: null }], isAlt: false,
  }

  it('puts checked AI notes first and keeps the rule-based steps after the coach action', () => {
    const v = applyGameNotes(base, {
      notes_source: 'ai',
      notes: {
        headline: { finding_id: 'lane', text: 'Syndra was 19 CS ahead at 10:00.' },
        subline: { finding_id: 'early_deaths', text: 'You died 3 times before 14:00.' },
        evidence: [{ finding_id: 'teamplay', text: 'Kill participation 56%.' }],
        next_action: { finding_id: 'lane', text: 'Next 3 games: last-hit under tower.' },
        positive: { finding_id: 'teamplay', text: '21 vision score.' },
      },
    })
    expect(v.headlineLabel).toBe('What decided it')
    expect(v.headline).toBe('Syndra was 19 CS ahead at 10:00.')
    expect(v.evidence).toEqual(['Kill participation 56%.'])
    expect(v.nextSteps.map(s => s.text)).toEqual(['Next 3 games: last-hit under tower.', 'Rule step'])
    expect(v.notesCapped).toBe(false)
  })

  it('keeps the facts-only view when today’s notes are used up, and says so', () => {
    const v = applyGameNotes(base, { notes_source: 'fallback', capped: true, notes: { headline: { text: 'Fallback' } } })
    expect(v.headline).toBe(base.headline)
    expect(v.notesCapped).toBe(true)
  })

  it('ignores a missing result', () => {
    expect(applyGameNotes(base, null)).toBe(base)
  })

  // CS2: the notes call is where the match counts for the focus, so its answer carries this match's focus number.
  const cs2Checks = [
    { focus_id: 1, metric: 'adr', label: 'ADR', better: 'higher', unit: 'count', target: 77, value: 80.4, hit: true, status: 'active' },
    { focus_id: 2, metric: 'opening_win_rate', label: 'Opening duels won', better: 'higher', unit: 'share', target: 0.55, value: 0.4, hit: false, status: 'active' },
  ]
  it('shows this match’s focus numbers from the notes answer, with or without AI notes', () => {
    const withNotes = applyGameNotes(base, { notes_source: 'ai', notes: { headline: { text: 'x' } }, focus_checks: cs2Checks })
    expect(withNotes.focusChecks?.map(c => [c.metric, c.value, c.target, c.hit])).toEqual([['adr', 80.4, 77, true], ['opening_win_rate', 0.4, 0.55, false]])
    const capped = applyGameNotes(base, { notes_source: 'fallback', capped: true, notes: null, focus_checks: cs2Checks })
    expect(capped.focusChecks).toHaveLength(2)
    expect(capped.notesCapped).toBe(true)
  })
  it('keeps the focus rows already on the report when the notes answer has none (older API)', () => {
    const shown = { ...base, focusChecks: applyGameNotes(base, { notes: null, focus_checks: cs2Checks }).focusChecks }
    expect(applyGameNotes(shown, { notes_source: 'ai', notes: { headline: { text: 'x' } } }).focusChecks).toHaveLength(2)
    expect(applyGameNotes(shown, { notes: null, focus_checks: [{ label: 'bad' }] }).focusChecks).toEqual([])
  })
})

describe('cs2NotesFacts', () => {
  it('sends only parsed demo stats, and nothing without them', () => {
    expect(cs2NotesFacts({ id: 'r', map: 'de_mirage', match_stats: null })).toBeNull()
    const f = cs2NotesFacts({ id: 'r', map: 'de_mirage', finalStats: { won: false }, match_stats: { player_stats: { kills: 14 } } as never })
    expect(f).toEqual({ map: 'de_mirage', won: false, match_stats: { player_stats: { kills: 14 } } })
  })
})

describe('cs2NotesFacts round_data', () => {
  const t = {
    id: 'r', map: 'de_dust2', gameMode: 'PREMIER', finalStats: { won: true },
    match_stats: { player_stats: { kills: 3 } } as never,
    roundSummaries: [{
      roundNumber: 0, winningTeam: 'ALLY', ceremony: 'elimination', endTime: 99, playerStats: null, side: 'CT', pistolRound: true,
      spikePlanted: false, spikeSite: null, spikeDefused: false, equipment: { you: 900, team: 4600, enemy: 3650 },
      money: { you: 100, team: 700, enemy: 950 }, playerGold: null,
    }],
    playerKills: [{ round: 0, alive: '5v5', roundTime: 12.3, distance: 8.1, weapon: 'usp_silencer', killerName: 'You', victimName: 'Bob', videoOffsetMs: 5, spatial: { callout: 'A site', norm: { x: 1, y: 1 } } }],
    playerDeaths: [{ round: 0, alive: '3v5', afterPlant: true, blind: { seconds: 0 }, traded: false, weapon: 'glock', killerName: 'Bob', spatial: { callout: 'Unknown' } }],
    firstBloods: [{ round: 0, killerName: 'Bob', victimName: 'Ann' }, { round: 1, killerName: 'You', victimName: 'Bob' }],
    playerFlashes: { thrown: 4, enemies: 2, teammates: 0, min_seconds: 1 },
  }

  it('sends game_mode and the round facts, slimmed to the contract keys', () => {
    expect(cs2NotesFacts(t)).toEqual({
      map: 'de_dust2', won: true, match_stats: { player_stats: { kills: 3 } }, game_mode: 'premier',
      round_data: {
        roundSummaries: [{
          roundNumber: 0, winningTeam: 'ALLY', side: 'CT', pistolRound: true,
          equipment: { you: 900, team: 4600, enemy: 3650 }, money: { you: 100, team: 700, enemy: 950 },
        }],
        playerKills: [{ round: 0, alive: '5v5', roundTime: 12.3, distance: 8.1, weapon: 'usp_silencer', callout: 'A site' }],
        playerDeaths: [{ round: 0, alive: '3v5', afterPlant: true, blind: { seconds: 0 }, traded: false, weapon: 'glock' }],
        firstBloods: [{ round: 1, killerName: 'You' }],
        playerFlashes: { thrown: 4, enemies: 2, teammates: 0, min_seconds: 1 },
      },
    })
  })

  it('drops round_data that would be too big rather than truncating it', () => {
    const big = { ...t, playerDeaths: Array.from({ length: 400 }, (_, i) => ({ round: i, alive: '5v5', weapon: 'ak47', roundTime: 10.5, distance: 12.3 })) }
    expect(JSON.stringify(big.playerDeaths).length).toBeGreaterThan(CS2_ROUND_DATA_MAX_BYTES)
    expect(cs2NotesFacts(big)).not.toHaveProperty('round_data')
  })
})

describe('next-game focus step (League, CS2, Deadlock)', () => {
  const focus = (over: Partial<FocusItem> = {}): FocusItem => ({
    id: 1, metric: 'adr', label: 'ADR', better: 'higher', baseline: 70, target: 77, checks: [], unit: 'count', status: 'active',
    progress: { games_played: 0, hits: 0, games_required: 10, hits_required: 3, status: 'active' },
    started_at: null, completed_at: null, ...over,
  })

  it('picks the active focus from a focuses answer', () => {
    expect(activeGameFocus({ ok: true, focuses: [focus({ id: 2, status: 'replaced' }), focus({ id: 3 })] })?.id).toBe(3)
    expect(activeGameFocus({ ok: true, focuses: [] })).toBeNull()
    expect(activeGameFocus({ ok: false })).toBeNull()
    expect(activeGameFocus({ success: true, focuses: [focus({ id: 4 })] })?.id).toBe(4)
    expect(activeGameFocus({ success: false })).toBeNull()
    expect(activeGameFocus(null)).toBeNull()
  })

  it('ends the list with the focus and its number, as the first report after the first ranked match', () => {
    const steps = withFocusStep([], focus())
    expect(steps).toEqual([{ text: 'Your focus: ADR. At least 77 next game.', drillMetric: null, fromFocus: true }])
    const share = withFocusStep([], focus({ label: 'Opening deaths', better: 'lower', target: 0.2, unit: 'share_of_rounds' }))
    expect(share[0].text).toBe('Your focus: Opening deaths. At most 20% of rounds next game.')
  })

  it('keeps two other steps, replaces an older focus line, and leaves the list alone without a focus', () => {
    const others = [{ text: 'a', drillMetric: null }, { text: 'b', drillMetric: null }, { text: 'c', drillMetric: null }]
    expect(withFocusStep(others, focus()).map(s => s.text)).toEqual(['a', 'b', 'Your focus: ADR. At least 77 next game.'])
    const lol = lolReportView({ match_id: 'L1', facts: {}, focus: { label: 'Deaths', progress: { status: 'active' } } })
    expect(withFocusStep(lol.nextSteps, focus({ label: 'Deaths', better: 'lower', target: 6 })).map(s => s.text))
      .toEqual(['Your focus: Deaths. At most 6 next game.'])
    expect(withFocusStep(others, null)).toBe(others)
  })

  it('says a first target came from 1 match until the player has 3 matches', () => {
    const first = withFocusStep([], focus({ baseline_matches: 1 }))
    expect(first[0].text).toBe('Your focus: ADR. At least 77 next game. Target from 1 match: your next games show your real level.')
    const one = { match_id: 'm2', value: 80, hit: true, played_at: null }
    const second = focus({ baseline_matches: 1, checks: [one], progress: { games_played: 1, hits: 1, games_required: 10, hits_required: 3, status: 'active' } })
    expect(withFocusStep([], second)[0].text).toContain('Target from 1 match')
    const third = focus({ baseline_matches: 1, progress: { games_played: 2, hits: 1, games_required: 10, hits_required: 3, status: 'active' } })
    expect(withFocusStep([], third)[0].text).toBe('Your focus: ADR. At least 77 next game.')
    // before/after API: its counted matches win
    const ba = focus({ baseline_matches: 2, progress: { games_played: 0, hits: 0, games_required: 10, hits_required: 3, status: 'active', rule: 'before_after' },
      before_after: { before: 70, before_matches: 2, before_source: 'starting_value', now: 80, now_low: 80, now_high: 80, now_matches: 1, per: 'per_match',
        min_matches: 8, max_matches: 15, matches_until_verdict: 7, clears_before: false, judged_by: 'before_after', recheck: null } })
    expect(withFocusStep([], ba)[0].text).toBe('Your focus: ADR. At least 77 next game.')
    // from a starting report (many matches), an older API, or a coach's pick: no note
    expect(withFocusStep([], focus({ baseline_matches: 12 }))[0].text).toBe('Your focus: ADR. At least 77 next game.')
    expect(withFocusStep([], focus({ baseline_matches: null }))[0].text).toBe('Your focus: ADR. At least 77 next game.')
  })
})
