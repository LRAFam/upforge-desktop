<script setup lang="ts">
/**
 * "Your plan": the active 10-week roadmap's current week (GET /api/goals/current, read-only).
 * No roadmap → one quiet line, never an upsell. Goals are ticked on upforge.gg.
 * UXQ1225-D03: when the player's plan already includes a roadmap (Pro quarterly, Plus yearly, or a bought
 * one not built yet), offer to build it here in one tap from their matches. Nobody else sees the offer.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { accountLinkSettingsPath } from '../../../lib/account-link-navigation'
import { useStaleLoad } from '../../../lib/stale-cache'
import { openWebFeature } from '../../../lib/web-explore-links'
import UfSkeleton from '../UfSkeleton.vue'
import UfIcon from '../UfIcon.vue'
import type { RoadmapOffer, WeeklyPlan } from '../../../../electron/main/ipc/progress-plan-ipc'
import { roadmapOfferLine, roadmapConfirmLine } from './roadmap-offer'
import { useActiveFocus } from '../../../composables/useActiveFocus'
import { planFocusLine } from '../home/focus-loop'

/** Older preloads lack the channel: treat that as "no data", not an error. */
const { data, loading, refreshing, error, reload } = useStaleLoad<{ plan: WeeklyPlan | null } | null>('progress:weekly-plan', async () => {
  const fn = window.api?.progress?.weeklyPlan
  if (!fn) return null
  const res = await fn()
  if (!res.ok) throw new Error(res.error)
  return { plan: res.plan }
})
const plan = computed(() => data.value?.plan ?? null)
const done = computed(() => plan.value?.goals.filter(g => g.done).length ?? 0)
const weeks = computed(() => {
  const p = plan.value
  if (!p) return []
  return Array.from({ length: p.totalWeeks }, (_, i) => (i + 1 < p.week ? 'done' : i + 1 === p.week ? 'now' : 'next'))
})
const openRoadmap = () => void openWebFeature('/improvement-roadmap')
// The one active focus (UXR1206-D1) leads the plan; the roadmap's own weekly topic follows it.
const activeFocus = useActiveFocus()
onMounted(() => activeFocus.start())
onBeforeUnmount(() => activeFocus.release())
const focusLine = computed(() => planFocusLine(activeFocus.result.value.focus))

// --- Included plan: offer + one-tap build (UXQ1225-D03) ---
const router = useRouter()
const offer = ref<RoadmapOffer | null>(null)
/** idle → confirm (says what it uses) → building (job queued on the API) → failed / needs answers. */
const step = ref<'idle' | 'confirm' | 'building' | 'failed' | 'answers'>('idle')
const buildError = ref('')
let pollTimer: ReturnType<typeof setTimeout> | null = null
let pollStarted = 0
const POLL_MS = 4000
const POLL_MAX_MS = 10 * 60 * 1000

async function loadOffer() {
  const fn = window.api?.progress?.roadmapOffer
  if (!fn) return
  const res = await fn().catch(() => null)
  offer.value = res?.ok ? res.offer : null
}
// Only asked when no roadmap is running.
watch(() => [loading.value, plan.value] as const, ([l, p]) => {
  if (!l && !p && data.value) void loadOffer()
  if (p) offer.value = null
}, { immediate: true })

const offerLine = computed(() => (offer.value ? roadmapOfferLine(offer.value) : ''))
const confirmLine = computed(() => (offer.value ? roadmapConfirmLine(offer.value.source) : ''))

function stopPolling() {
  if (pollTimer) clearTimeout(pollTimer)
  pollTimer = null
}
function poll(jobId: string) {
  stopPolling()
  pollTimer = setTimeout(async () => {
    const res = await window.api?.progress?.roadmapBuildStatus?.(jobId).catch(() => null)
    if (res?.ok && res.status === 'completed') {
      step.value = 'idle'
      offer.value = null
      await reload()
      return
    }
    if ((res?.ok && res.status === 'failed') || Date.now() - pollStarted > POLL_MAX_MS) {
      step.value = 'failed'
      buildError.value = "Couldn't build your plan. Try again."
      return
    }
    poll(jobId)
  }, POLL_MS)
}
async function build() {
  const fn = window.api?.progress?.roadmapBuild
  if (!fn) return
  step.value = 'building'
  const res = await fn().catch(() => null)
  if (res?.ok) {
    pollStarted = Date.now()
    poll(res.jobId)
    return
  }
  if (res && !res.ok && res.needsAnswers) {
    step.value = 'answers'
    return
  }
  step.value = 'failed'
  buildError.value = (res && !res.ok && res.error) || "Couldn't start your plan. Try again."
}
const linkRiot = () => void router.push(accountLinkSettingsPath('valorant')).catch(() => {})
onBeforeUnmount(stopPolling)
</script>

<template>
  <div v-if="loading || data || error" class="uf-hair" />
  <section v-if="loading || data || error" class="yp3" :class="{ 'uf-refreshing': refreshing }" aria-labelledby="yp3-h">
    <div class="yp3-head">
      <span id="yp3-h" class="uf-label">Your plan<template v-if="plan"> · week {{ plan.week }} of {{ plan.totalWeeks }}</template></span>
      <button v-if="plan" type="button" class="uf-link uf-t4" @click="openRoadmap">Full roadmap on upforge.gg →</button>
    </div>

    <div v-if="loading" aria-hidden="true" class="yp3-body">
      <UfSkeleton :w="260" :h="18" /><UfSkeleton :h="4" /><UfSkeleton :lines="2" />
    </div>

    <div v-else-if="plan" class="yp3-body uf-reveal">
      <div class="yp3-weeks" :aria-label="`Week ${plan.week} of ${plan.totalWeeks}`" role="img">
        <span v-for="(w, i) in weeks" :key="i" class="yp3-week" :class="`is-${w}`" />
      </div>
      <span v-if="focusLine" class="uf-t3">{{ focusLine }}</span>
      <span v-if="plan.focusTopic" :class="focusLine ? 'uf-t4' : 'uf-t3'">{{ focusLine ? 'Roadmap topic' : 'This week' }}: {{ plan.focusTopic }}</span>
      <span v-if="plan.whyItMatters" class="uf-t4 yp3-why">{{ plan.whyItMatters }}</span>
      <template v-if="plan.goals.length">
        <span class="uf-t4">{{ done }} of {{ plan.goals.length }} goals done this week · numbers in a goal are from when your plan was made</span>
        <ul class="yp3-goals">
          <li v-for="(g, i) in plan.goals" :key="i" class="yp3-goal" :class="{ 'is-done': g.done }">
            <span class="yp3-mark" aria-hidden="true"><UfIcon v-if="g.done" name="check" :size="12" /></span>
            <span class="uf-t3">{{ g.text }}</span>
            <span class="sr-only">{{ g.done ? 'done' : 'not done' }}</span>
          </li>
        </ul>
      </template>
      <span v-else class="uf-t4">No goals set for this week yet.</span>
    </div>

    <p v-else-if="error && !data" class="uf-t4 yp3-quiet">
      Couldn't load your roadmap. <button type="button" class="uf-link" @click="reload">Retry</button>
    </p>
    <div v-else-if="offer" class="yp3-body yp3-offer">
      <span class="uf-t3">{{ offerLine }}</span>
      <template v-if="offer.canGenerate">
        <p v-if="step === 'building'" class="uf-t4 yp3-quiet" role="status">Building your plan. This takes about a minute; you can leave this screen.</p>
        <p v-else-if="step === 'answers'" class="uf-t4 yp3-quiet">
          We need a few answers first. <button type="button" class="uf-link" @click="openRoadmap">Answer on upforge.gg →</button>
        </p>
        <template v-else-if="step === 'confirm'">
          <span class="uf-t4">{{ confirmLine }}</span>
          <div class="yp3-actions">
            <button type="button" class="uf-btn uf-btn-primary" @click="build">Build it</button>
            <button type="button" class="uf-link uf-t4" @click="step = 'idle'">Not now</button>
          </div>
        </template>
        <template v-else>
          <span v-if="step === 'failed'" class="uf-t4 yp3-err" role="alert">{{ buildError }}</span>
          <div class="yp3-actions">
            <button v-if="offer.quickReady" type="button" class="uf-btn uf-btn-primary" @click="step = 'confirm'">Build my plan</button>
            <button type="button" class="uf-link uf-t4" @click="openRoadmap">{{ offer.quickReady ? 'Change answers on upforge.gg →' : 'Build it on upforge.gg →' }}</button>
          </div>
        </template>
      </template>
      <div v-else-if="offer.missing === 'riot'" class="yp3-actions">
        <button type="button" class="uf-btn uf-btn-primary" @click="linkRiot">Link Riot ID</button>
      </div>
    </div>
    <p v-else class="uf-t4 yp3-quiet">
      No 10-week roadmap running. <button type="button" class="uf-link" @click="openRoadmap">Roadmap on upforge.gg →</button>
    </p>
  </section>
</template>

<style scoped>
.yp3 { display: flex; flex-direction: column; gap: 10px; }
.yp3-head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; }
.yp3-body { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }
.yp3-weeks { display: flex; gap: 4px; }
.yp3-week { flex: 1; height: 4px; background: rgba(236, 232, 225, 0.12); }
.yp3-week.is-done { background: var(--uf-bone); opacity: 0.55; }
.yp3-week.is-now { background: var(--uf-red); }
.yp3-why { color: var(--uf-muted); }
.yp3-goals { list-style: none; margin: 0; padding: 0; }
.yp3-goal { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 12px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--uf-line); }
.yp3-goal.is-done .uf-t3 { color: var(--uf-muted); }
.yp3-mark { width: 14px; height: 14px; border: 1px solid var(--uf-line); display: inline-flex; align-items: center; justify-content: center; color: var(--uf-win); }
.yp3-quiet { margin: 0; display: flex; gap: 10px; align-items: baseline; }
.yp3-actions { display: flex; gap: 16px; align-items: baseline; flex-wrap: wrap; }
.yp3-err { color: var(--uf-red); }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
</style>
