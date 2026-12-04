/**
 * Shapes a finished Deadlock replay review (GET /api/deadlock/demo/{jobId}) for the v3 desktop view:
 * souls curve, lobby comparison, item and ability timelines, Mid Boss and the coach's notes.
 * Real data only — every section returns empty when the analysis didn't include it.
 */

export interface LobbyRow {
  minute?: number; player?: number | null; team_avg?: number | null; enemy_avg?: number | null
  lobby_avg?: number | null; lane_opponents_avg?: number | null; player_rank_in_lobby?: number | null; lobby_size?: number | null
}
/** Measured from the replay positions (AI `_fight_context`). */
export interface DeadlockFight {
  nearby_units?: number
  deaths_total?: number; deaths_measured?: number; deaths_alone?: number; deaths_outnumbered?: number; deaths_enemy_side?: number; deaths_traded?: number
  team_kills?: number; kills_and_assists?: number; kill_participation_pct?: number | null
  /** Abilities cast in the window before each death (boon `abilities`); absent on older reviews. */
  abilities_measured?: boolean; ability_window_seconds?: number; deaths_no_ability?: number | null
  deaths?: Array<{ time_seconds: number; killer?: string; allies_nearby?: number | null; enemies_nearby?: number | null; alone?: boolean; outnumbered?: boolean; side?: 'own' | 'middle' | 'enemy'; traded?: boolean; abilities_used?: string[] | null }>
}

/** One coached death from the replay positions (AI `death_moments`, at most 6); absent on older reviews. */
export interface DeadlockDeathMoment {
  death: number; clock?: string | null; time_seconds?: number | null; killer?: string | null; time_to_kill_s?: number | null
  allies_nearby?: number | null; enemies_nearby?: number | null; health_before_5s?: number | null; killer_health?: number | null
  objectives_lost?: string[]; what_the_data_shows: string; coaching?: string; next_time?: string
}

export interface DeadlockReviewDetail {
  hero?: string | null
  match_result?: string | null
  duration_minutes?: number | null
  coaching?: {
    overall_summary?: string; priority_focus?: string; economy_notes?: string
    key_issues?: Array<{ category?: string; issue?: string; evidence?: string; fix?: string }>
    strengths?: string[]
  } | null
  match_stats?: {
    player_stats?: { kills?: number; deaths?: number; assists?: number; damage_dealt?: number } | null
    economy?: {
      souls_timeline?: Array<{ minute: number; souls: number }>
      items_bought?: Array<{ name: string; cost?: number | null; time_seconds: number; change?: string }>
    } | null
    abilities?: Array<{ ability: string; level: number; time_seconds: number }> | null
    mid_boss?: Array<{ time_seconds: number; team?: number | null }> | null
    lobby?: { checkpoints?: LobbyRow[]; final?: LobbyRow | null; damage?: LobbyRow | null } | null
    kill_events?: Array<{ type: 'kill' | 'death' | 'assist'; time_seconds: number; attacker_hero?: string; victim_hero?: string }> | null
    player_team?: number | null
    claims_removed?: number
    fight?: DeadlockFight | null
    death_moments?: DeadlockDeathMoment[] | null
  } | null
}

export function clock(seconds: number | null | undefined): string {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '--:--'
  const s = Math.floor(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

// Round half up so 10,350 reads 10.4k (toFixed alone gives 10.3k from float error).
const k = (n: number) => `${(Math.round(n / 100) / 10).toFixed(1)}k`

export interface LobbyLine { label: string; you: string; versus: Array<{ label: string; value: string; diff: string; tone: 'win' | 'loss' | 'none' }>; rank: string }

/** "At 10 min: you 9.8k · lane opponents 11.2k (−1.4k) · lobby 10.4k (−0.6k) · 9th of 12". */
export function lobbyLines(detail: DeadlockReviewDetail | null): LobbyLine[] {
  const lobby = detail?.match_stats?.lobby
  if (!lobby) return []
  const rows: Array<[string, LobbyRow | null | undefined]> = [
    ...(lobby.checkpoints ?? []).map(c => [`At ${c.minute} min`, c] as [string, LobbyRow]),
    ['End of match', lobby.final],
  ]
  return rows.filter(([, r]) => r && typeof r.player === 'number').map(([label, r]) => {
    const you = r!.player as number
    const versus = ([['Lane opponents', r!.lane_opponents_avg], ['Enemy team', r!.enemy_avg], ['Lobby', r!.lobby_avg]] as const)
      .filter(([, v]) => typeof v === 'number')
      .map(([name, v]) => {
        const diff = you - (v as number)
        return {
          label: name, value: k(v as number),
          diff: diff === 0 ? 'even' : `${diff > 0 ? '+' : '−'}${k(Math.abs(diff))}`,
          tone: (diff > 0 ? 'win' : diff < 0 ? 'loss' : 'none') as 'win' | 'loss' | 'none',
        }
      })
    const rank = r!.player_rank_in_lobby && r!.lobby_size ? `${ordinal(r!.player_rank_in_lobby)} of ${r!.lobby_size}` : ''
    return { label, you: k(you), versus, rank }
  })
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`
}

/** Souls curve as SVG points, with the lobby-average checkpoints on the same scale. */
export function soulsCurve(detail: DeadlockReviewDetail | null, width: number, height: number, pad = 8) {
  const timeline = detail?.match_stats?.economy?.souls_timeline ?? []
  if (timeline.length < 2) return null
  const lobby = detail?.match_stats?.lobby
  const marks = (lobby?.checkpoints ?? [])
    .filter(c => typeof c.minute === 'number' && typeof c.lobby_avg === 'number')
    .map(c => ({ minute: c.minute as number, souls: c.lobby_avg as number }))
  const maxMin = Math.max(...timeline.map(p => p.minute), 1)
  const maxSouls = Math.max(...timeline.map(p => p.souls), ...marks.map(m => m.souls), 1)
  const x = (m: number) => Math.round((pad + (m / maxMin) * (width - pad * 2)) * 10) / 10
  const y = (s: number) => Math.round((height - pad - (s / maxSouls) * (height - pad * 2)) * 10) / 10
  return {
    points: timeline.map(p => ({ x: x(p.minute), y: y(p.souls) })),
    lobby: marks.map(m => ({ x: x(m.minute), y: y(m.souls), label: `Lobby avg ${k(m.souls)} at ${m.minute} min` })),
    end: k(timeline[timeline.length - 1].souls),
    minutes: maxMin,
  }
}

export function itemRows(detail: DeadlockReviewDetail | null) {
  return (detail?.match_stats?.economy?.items_bought ?? []).map(i => ({
    at: clock(i.time_seconds), name: i.name, cost: typeof i.cost === 'number' && i.cost > 0 ? `${i.cost.toLocaleString('en-GB')} souls` : '',
    upgrade: i.change === 'upgraded',
  }))
}

export function abilityRows(detail: DeadlockReviewDetail | null) {
  return (detail?.match_stats?.abilities ?? []).map(a => ({ at: clock(a.time_seconds), name: a.ability, level: a.level }))
}

/** Replay team numbers for the two player teams; Mid Boss events can carry other values (e.g. 4). */
const PLAYER_TEAMS = new Set([2, 3])

export function midBossRows(detail: DeadlockReviewDetail | null) {
  const team = detail?.match_stats?.player_team
  return (detail?.match_stats?.mid_boss ?? []).map(m => {
    // Only say whose it was when both teams are real player teams; anything else is just "Taken".
    const known = typeof team === 'number' && PLAYER_TEAMS.has(team) && typeof m.team === 'number' && PLAYER_TEAMS.has(m.team)
    return {
      at: clock(m.time_seconds),
      who: known ? (m.team === team ? 'Your team' : 'Enemy team') : 'Taken',
      ours: known && m.team === team,
    }
  })
}

/** "1 teammate · 2 enemies nearby", or "positions not measured" when the replay had no fresh positions. */
function nearbyText(allies: number | null | undefined, enemies: number | null | undefined): string {
  if (typeof allies !== 'number' || typeof enemies !== 'number') return 'positions not measured'
  return `${allies} ${allies === 1 ? 'teammate' : 'teammates'} · ${enemies} ${enemies === 1 ? 'enemy' : 'enemies'} nearby`
}

const SIDE: Record<string, string> = { own: 'your side', middle: 'middle of the map', enemy: 'enemy side' }

/** Deaths with fight context when the replay had positions; otherwise just time and killer. */
export function deathRows(detail: DeadlockReviewDetail | null) {
  const fight = detail?.match_stats?.fight?.deaths
  const window = detail?.match_stats?.fight?.ability_window_seconds ?? 8
  if (fight?.length) {
    return fight.map(d => ({
      at: clock(d.time_seconds),
      by: d.killer && d.killer !== 'non-hero' ? d.killer : '',
      context: [
        nearbyText(d.allies_nearby, d.enemies_nearby),
        d.side ? SIDE[d.side] : '',
        d.traded ? 'traded' : '',
        // Only when measured: null/absent means the replay didn't say.
        Array.isArray(d.abilities_used)
          ? (d.abilities_used.length ? `used ${d.abilities_used.join(', ')}` : `no ability in the ${window} s before`)
          : '',
      ].filter(Boolean).join(' · '),
      alone: !!d.alone,
    }))
  }
  return (detail?.match_stats?.kill_events ?? []).filter(e => e.type === 'death')
    .map(e => ({ at: clock(e.time_seconds), by: e.attacker_hero ?? '', context: '', alone: false }))
}

/** "In 48% of your team's kills (12 of 25)" and "Alone in 2 of 7 deaths"-style facts, only when measured. */
export function fightFacts(detail: DeadlockReviewDetail | null): Array<{ label: string; value: string }> {
  const f = detail?.match_stats?.fight
  if (!f) return []
  const out: Array<{ label: string; value: string }> = []
  if (typeof f.kill_participation_pct === 'number' && f.team_kills) {
    out.push({ label: 'Kill participation', value: `${f.kill_participation_pct}% (${f.kills_and_assists ?? 0} of ${f.team_kills})` })
  }
  // The counts cover only deaths whose positions were measured; divide by that, and say so when it is fewer.
  const total = f.deaths_total ?? 0
  const measured = typeof f.deaths_measured === 'number' ? f.deaths_measured : total
  if (measured > 0) {
    const of = (n: number | undefined) => `${n ?? 0} of ${measured} ${measured < total ? 'measured ' : ''}deaths`
    out.push({ label: 'No teammate nearby', value: of(f.deaths_alone) })
    out.push({ label: 'Outnumbered', value: of(f.deaths_outnumbered) })
    out.push({ label: 'On the enemy side', value: of(f.deaths_enemy_side) })
    out.push({ label: 'Traded within 10 s', value: of(f.deaths_traded) })
    if (f.abilities_measured && typeof f.deaths_no_ability === 'number') {
      out.push({ label: `No ability in the ${f.ability_window_seconds ?? 8} s before`, value: of(f.deaths_no_ability) })
    }
    if (measured < total) out.push({ label: 'Positions measured', value: `${measured} of ${total} deaths` })
  }
  return out
}

export const MAX_DEATH_MOMENTS = 6

/** Coached deaths, in match order: "4:39 · Killed by Viscous", the measured line, the coaching and one action. */
export function deathMoments(detail: DeadlockReviewDetail | null) {
  const rows = detail?.match_stats?.death_moments
  if (!Array.isArray(rows)) return []
  return rows
    .filter(m => m && typeof m.what_the_data_shows === 'string' && m.what_the_data_shows.trim())
    .slice(0, MAX_DEATH_MOMENTS)
    .map(m => ({
      key: m.death,
      at: m.clock || clock(m.time_seconds),
      title: m.killer ? `Killed by ${m.killer}` : 'Died',
      size: typeof m.allies_nearby === 'number' && typeof m.enemies_nearby === 'number' ? `${m.allies_nearby + 1}v${m.enemies_nearby} nearby` : '',
      lost: (m.objectives_lost ?? []).length ? `Then lost ${(m.objectives_lost ?? []).join(', ')}` : '',
      facts: m.what_the_data_shows.trim(),
      coaching: (m.coaching ?? '').trim(),
      next: (m.next_time ?? '').trim(),
    }))
}
