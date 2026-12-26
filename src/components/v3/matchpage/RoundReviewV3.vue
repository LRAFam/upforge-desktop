<script setup lang="ts">
/**
 * "AI reviews your round" on the v3 match page (analysed Valorant matches; CS2 matches from the demo).
 * Review the round you're on → confirm (uses 1 round review) → progress → story + fixes with
 * jump-to-time. Hidden unless the desktop flag is on AND the API says the feature is enabled.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useVodReview } from '../../../composables/useVodReview'
import {
  allowanceLine, clockLabel, fixesOnRecording, isDone, jumpSeconds, matchPageQuery, pollRoundReview, reviewSourceLine, roundReviewEnabled,
  roundReviewGame, ROUND_REVIEW_WAIT_LINE, type RoundReview, type RoundReviewAllowance,
} from '../../../lib/round-review'
import UfButton from '../UfButton.vue'
import UfDialog from '../UfDialog.vue'
import RoundReviewVisualV3 from '../coach-flow/RoundReviewVisualV3.vue'

/** autoRound: 1-based round to offer straight away (post-game "Review round N"). */
const props = defineProps<{ autoRound?: number | null }>()
const route = useRoute()
let alive = true
onBeforeUnmount(() => { alive = false })
const { timeline, activeRoundNumber, seekToTime } = useVodReview()
const matchData = computed(() => (timeline.value ?? null) as unknown as Record<string, unknown> | null)
// The review uses on-screen numbering (R1 = round 1); the player's round state is 0-based.
const shownRound = computed(() => (activeRoundNumber.value == null ? null : activeRoundNumber.value + 1))

const game = computed(() => roundReviewGame(timeline.value?.game))
const jobId = computed(() => (game.value ? timeline.value?.jobId ?? null : null))
const flagOn = roundReviewEnabled()
const allowance = ref<RoundReviewAllowance | null>(null)
const reviews = ref<RoundReview[]>([])
const confirmRound = ref<number | null>(null)
const busy = ref(false)
const message = ref('')
// The API says per match whether it can be reviewed (e.g. a CS2 match needs its demo rounds); older APIs omit it.
const matchAvailable = ref(true)
const available = computed(() => flagOn && !!jobId.value && !!allowance.value?.enabled && matchAvailable.value)

const reviewFor = (round: number | null) => reviews.value.find(r => r.round_number === round) ?? null
const current = computed(() => reviewFor(shownRound.value))
const shown = computed(() => [...reviews.value].sort((a, b) => a.round_number - b.round_number))

function upsert(r: RoundReview) {
  reviews.value = [...reviews.value.filter(x => x.round_number !== r.round_number), r]
}

async function load() {
  if (!flagOn || !jobId.value) return
  const res = await window.api?.roundReview?.list(jobId.value)
  if (res?.ok) {
    reviews.value = res.reviews
    allowance.value = res.allowance
    matchAvailable.value = res.available !== false
    for (const r of res.reviews) if (!isDone(r)) { watchFromMain(r.round_number); void follow(r.round_number) }
  }
  if (props.autoRound != null && available.value && !reviewFor(props.autoRound)) confirmRound.value = props.autoRound
}
onMounted(load)
watch(jobId, load)

/** Main follows it too, so a "Round N review ready" toast arrives after this page is closed (UXQ1225-B06). */
function watchFromMain(round: number) {
  const id = jobId.value
  const open = matchPageQuery(route.query)
  if (id && open) void window.api?.roundReview?.watch?.(id, round, open)?.catch(() => {})
}

async function follow(round: number) {
  const id = jobId.value
  if (!id) return
  const done = await pollRoundReview(async () => {
    if (!alive) return null
    const res = await window.api?.roundReview?.get(id, round)
    return res?.ok ? res.review : null
  }, { onUpdate: upsert, shouldStop: () => !alive })
  // Seen here, on screen: no toast needed.
  if (alive && done?.status === 'completed' && document.visibilityState === 'visible' && document.hasFocus()) {
    void window.api?.roundReview?.seen?.(id, round)?.catch(() => {})
  }
  if (!alive) return
  if (done?.status === 'failed') message.value = done.error ?? 'We couldn\'t review this round. Your round review was returned.'
  const a = await window.api?.roundReview?.allowance()
  if (a?.ok) allowance.value = a.allowance
}

async function confirm() {
  const round = confirmRound.value
  if (round == null || !jobId.value || busy.value) return
  busy.value = true
  message.value = ''
  const res = await window.api?.roundReview?.request(jobId.value, round)
  busy.value = false
  confirmRound.value = null
  if (!res?.ok) {
    message.value = res?.error ?? 'Round review is unavailable right now.'
    if (res && 'allowance' in res && res.allowance) allowance.value = res.allowance
    return
  }
  allowance.value = res.allowance
  upsert(res.review)
  if (!isDone(res.review)) { watchFromMain(round); void follow(round) }
}

const canAsk = computed(() => available.value && shownRound.value != null && !current.value && (allowance.value?.remaining ?? 0) > 0)
</script>

<template>
  <section v-if="available" class="rr3" aria-label="AI round review">
    <div class="rr3-head">
      <span class="uf-label">AI round review</span>
      <span class="uf-t4">{{ allowanceLine(allowance) }}</span>
    </div>
    <div class="rr3-ask">
      <p v-if="shownRound == null" class="uf-t4">Pick a round on the strip above to review it.</p>
      <template v-else-if="current">
        <p class="uf-t4">Round {{ shownRound }} has a review below.</p>
      </template>
      <template v-else>
        <UfButton variant="secondary" :disabled="!canAsk" @click="confirmRound = shownRound">Review round {{ shownRound }}</UfButton>
        <p v-if="(allowance?.remaining ?? 0) === 0" class="uf-t4">You've used all your round reviews this month.</p>
      </template>
    </div>
    <p v-if="message" class="uf-t4 rr3-msg">{{ message }}</p>

    <article v-for="r in shown" :key="r.round_number" class="rr3-review uf-reveal">
      <div class="rr3-review-head">
        <span class="uf-t3">Round {{ r.round_number }}</span>
        <span v-if="!isDone(r)" class="rr3-wait">
          <span class="uf-t4 uf-live">Reviewing this round…</span>
          <span class="uf-t4 rr3-msg">{{ ROUND_REVIEW_WAIT_LINE }}</span>
        </span>
        <span v-else-if="r.status === 'failed'" class="uf-t4">Couldn't review · round review returned</span>
        <span v-else-if="r.replay_data" class="uf-t4 rr3-replay" :class="{ 'is-on': r.replay_data === 'on' }" :title="r.replay_note ?? undefined">
          Replay data: {{ r.replay_data }}
        </span>
      </div>
      <!-- Round timeline, positions on the map and numbered fixes; Watch seeks this page's player. -->
      <RoundReviewVisualV3 v-if="r.status === 'completed'" :review="{ round_number: r.round_number, story: r.story, fixes: fixesOnRecording(r, matchData) }"
        :match-data="matchData" @watch="ms => seekToTime(jumpSeconds(ms))" />
    </article>

    <UfDialog :open="confirmRound != null" title="Review this round?" @close="confirmRound = null">
      <p class="uf-t2">{{ reviewSourceLine(game, confirmRound) }}</p>
      <p class="uf-t4">This uses 1 round review. {{ allowanceLine(allowance) }}. If the review fails, you get it back.</p>
      <template #actions>
        <UfButton variant="link" @click="confirmRound = null">Cancel</UfButton>
        <UfButton variant="primary" :disabled="busy" @click="confirm">{{ busy ? 'Starting…' : 'Review round' }}</UfButton>
      </template>
    </UfDialog>
  </section>
</template>

<style scoped>
.rr3 { display: flex; flex-direction: column; gap: 10px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.rr3-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.rr3-ask { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.rr3-msg { color: var(--uf-muted); }
.rr3-wait { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; text-align: right; }
.rr3-review { display: flex; flex-direction: column; gap: 8px; padding-top: 12px; border-top: 1px solid var(--uf-line); }
.rr3-review-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.rr3-story { margin: 0; max-width: 72ch; }
.rr3-replay { white-space: nowrap; }
.rr3-replay.is-on { color: var(--uf-win); }
.rr3-fixes { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.rr3-fix { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px; align-items: start; padding: 10px 0; border-bottom: 1px solid var(--uf-line); }
.rr3-fix p { margin: 0; }
.rr3-jumps { display: flex; gap: 10px; flex-wrap: wrap; justify-content: flex-end; }
</style>
