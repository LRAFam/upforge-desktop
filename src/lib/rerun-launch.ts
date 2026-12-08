/**
 * "Rerun this death (10 tries)": fetch the rerun spec of one of your own replay deaths, turn it into the trainer's
 * angle pack (src/lib/rerun-pack.ts) and launch the `rerun_this_death` drill through the shared launcher, so the
 * result comes back on the usual drill-result path (results screen, upload queue) like any other drill.
 */
import { launchTrainer } from './trainer-launch'
import { rerunPackFromSpec } from './rerun-pack'
import { RERUN_SCENARIO_KEY } from './trainer-scenarios'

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
