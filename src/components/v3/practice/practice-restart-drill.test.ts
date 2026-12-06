import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// A drill the player switched away from must be restartable from UpForge, not only stopped:
// every other launch button is disabled while a drill runs.
const hub = readFileSync(new URL('../../../views/TrainingHubView.vue', import.meta.url), 'utf8')

describe('Practice: a running drill can be restarted from UpForge', () => {
  it('the in-progress strip offers Restart (outside a guided session) next to Stop', () => {
    const strip = hub.slice(hub.indexOf('<div v-if="drillRunning && activeDrill" class="uf-insession'), hub.indexOf('<div v-if="trainerRefreshNotice"'))
    expect(strip).toContain('Click the trainer to continue')
    expect(strip).toMatch(/v-if="!structuredSessionActive"[^>]*@click="restartDrill">Restart</)
    expect(strip).toContain('@click="stopDrill">Stop<')
  })

  it('Restart relaunches the same drill without re-choosing a saved task', () => {
    const fn = hub.slice(hub.indexOf('async function restartDrill'), hub.indexOf('async function stopDrill'))
    expect(fn).toContain('drillRunning.value = false')
    expect(fn).toContain('launchDrill(drill, { restart: true })')
    expect(hub).toContain('if (!opts.guidedStep && !opts.restart && drill.user_drill_id &&')
  })
})
