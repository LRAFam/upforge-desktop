/**
 * "Rerun this death (10 tries)": fetch the rerun spec of one of your own replay deaths, turn it into the trainer's
 * angle pack (src/lib/rerun-pack.ts) and launch the `rerun_this_death` drill through the shared launcher, so the
 * result comes back on the usual drill-result path (results screen, upload queue) like any other drill.
 */
import { launchTrainer } from './trainer-launch'
import { REMATCH_TRIES, isFocusRerunMetric, rematchPackFromSpecs, rerunPackFromSpec } from './rerun-pack'
import { RERUN_SCENARIO_KEY, isBundledScenario } from './trainer-scenarios'
import { rerunMomentsCapability } from './trainer-capabilities'
import trainerPin from '../../trainer-version.json'

/** The trainer ends the drill after its tries; the clock is only a ceiling it never reaches. */
export const RERUN_DURATION_SECONDS = 300

/** `unavailable`: the API has no rerun for this death (404): the screen hides the action for it. */
export async function rerunDeath(duelId: number): Promise<{ ok: true } | { ok: false; error: string; unavailable?: true }> {
  const fetchSpec = window.api?.insights?.rerun
  if (!fetchSpec) return { ok: false, error: 'Rerun this death needs the latest UpForge.' }
  const res = await fetchSpec(duelId).catch(() => null)
  if (!res) return { ok: false, error: 'Could not load this death. Try again.' }
  if (!res.ok) return { ok: false, error: res.error, ...('unavailable' in res && res.unavailable ? { unavailable: true as const } : {}) }
  const pack = rerunPackFromSpec(res.spec)
  const launched = await launchTrainer({
    scenario: RERUN_SCENARIO_KEY,
    duration_seconds: RERUN_DURATION_SECONDS,
    difficulty: 'medium',
    angle_pack: JSON.parse(JSON.stringify(pack)) as Record<string, unknown>,
  })
  return launched.ok ? { ok: true } : { ok: false, error: launched.error ?? 'The aim trainer did not start. Try again.' }
}

export const REMATCH_LABEL = 'Rematch the peeks that beat you'
export const REMATCH_UPDATE_MESSAGE = 'Rematch needs the latest UpForge. Update UpForge to play it.'

/** Whether this build can play a rematch session: the drill, plus a trainer pin with sessions and real paths. */
export function canRematch(pin: { capabilities?: Record<string, unknown> } = trainerPin): boolean {
  return isBundledScenario(RERUN_SCENARIO_KEY) && rerunMomentsCapability(pin)
}

/**
 * "Rematch: the peeks that beat you": up to 5 recent replay deaths where the enemy peeked you, each replayed with
 * the enemy's real movement, REMATCH_TRIES tries each, in one run of the `rerun_this_death` drill.
 */
export async function rematchPeeks(): Promise<{ ok: true; deaths: number } | { ok: false; error: string }> {
  const fetchRematch = window.api?.insights?.rematch
  if (!fetchRematch) return { ok: false, error: REMATCH_UPDATE_MESSAGE }
  const res = await fetchRematch().catch(() => null)
  if (!res) return { ok: false, error: 'Could not load your deaths. Try again.' }
  if (!res.ok) return { ok: false, error: res.error }
  const pack = rematchPackFromSpecs(res.specs)
  if (!pack) return { ok: false, error: 'No replay deaths to rematch yet.' }
  const launched = await launchTrainer({
    scenario: RERUN_SCENARIO_KEY,
    duration_seconds: RERUN_DURATION_SECONDS + pack.moments.length * REMATCH_TRIES * 10,
    difficulty: 'medium',
    angle_pack: JSON.parse(JSON.stringify(pack)) as Record<string, unknown>,
  })
  return launched.ok ? { ok: true, deaths: pack.moments.length } : { ok: false, error: launched.error ?? 'The aim trainer did not start. Try again.' }
}

/**
 * A focus's practice step: up to 5 of the player's own replay deaths behind that focus (opening deaths, no-damage
 * rounds, untraded deaths), REMATCH_TRIES tries each, in one run of the `rerun_this_death` drill.
 */
export async function rerunFocusDeaths(metric: string): Promise<{ ok: true; deaths: number } | { ok: false; error: string }> {
  if (!isFocusRerunMetric(metric)) return { ok: false, error: 'There is no rerun for this habit.' }
  const fetchRematch = window.api?.insights?.rematch
  if (!fetchRematch || !canRematch()) return { ok: false, error: REMATCH_UPDATE_MESSAGE }
  const res = await fetchRematch(metric).catch(() => null)
  if (!res) return { ok: false, error: 'Could not load your deaths. Try again.' }
  if (!res.ok) return { ok: false, error: res.error }
  const pack = rematchPackFromSpecs(res.specs)
  if (!pack) return { ok: false, error: 'No replay deaths for this habit yet.' }
  const launched = await launchTrainer({
    scenario: RERUN_SCENARIO_KEY,
    duration_seconds: RERUN_DURATION_SECONDS + pack.moments.length * REMATCH_TRIES * 10,
    difficulty: 'medium',
    angle_pack: JSON.parse(JSON.stringify({ ...pack, label: `Your deaths · ${pack.moments.length}` })) as Record<string, unknown>,
  })
  return launched.ok ? { ok: true, deaths: pack.moments.length } : { ok: false, error: launched.error ?? 'The aim trainer did not start. Try again.' }
}
