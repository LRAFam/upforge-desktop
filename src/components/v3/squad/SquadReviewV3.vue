<script setup lang="ts">
/**
 * Squad team review for one Valorant match (replay plan 09): how the team executed, traded and spaced out, from a
 * member's match replay. GET /api/teams/{team}/replay-review via `squad:replay-review`.
 * 202 → "Building the team review…" and poll (capped). 403/404 → renders nothing and emits `none`.
 * Squad (paid team plan) only — not Coaches. Players are named only when the API names them (Squad members).
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { SquadReview } from '../../../../electron/main/ipc/squad-review-ipc'
import UfButton from '../UfButton.vue'
import UfStatRow from '../UfStatRow.vue'
import { getAgentImage } from '../../../lib/valorant'
import { metres, ofLabel, playerLabel, secs, SQUAD_REVIEW_MAX_POLLS, squadReviewStats } from './squad-review-format'

const props = defineProps<{ teamId: number; matchId: string }>()
const emit = defineEmits<{ none: [] }>()

type State = 'loading' | 'pending' | 'slow' | 'ready' | 'none' | 'error'
const state = ref<State>('loading')
const review = ref<SquadReview | null>(null)

let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null
function stop() { if (timer) { clearTimeout(timer); timer = null } }

async function poll(mine: number, attempt: number) {
  const fetcher = window.api?.squad?.replayReview
  if (!fetcher) { state.value = 'none'; emit('none'); return }
  const res = await fetcher({ teamId: props.teamId, matchId: props.matchId }).catch(() => null)
  if (mine !== seq) return
  if (!res || !res.ok) { state.value = 'error'; return }
  if (res.state === 'ready') { review.value = res.review; state.value = 'ready'; return }
  if (res.state === 'none') { state.value = 'none'; emit('none'); return }
  if (attempt + 1 >= SQUAD_REVIEW_MAX_POLLS) { state.value = 'slow'; return }
  state.value = 'pending'
  timer = setTimeout(() => { void poll(mine, attempt + 1) }, res.retryAfterMs)
}

function load() {
  stop()
  review.value = null
  state.value = 'loading'
  void poll(++seq, 0)
}
watch(() => [props.teamId, props.matchId], load, { immediate: true })
onBeforeUnmount(() => { seq++; stop() })

const stats = computed(() => (review.value ? squadReviewStats(review.value) : []))
const icon = (agent: string | null) => getAgentImage(agent) || null
</script>

<template>
  <section v-if="state !== 'none'" class="sr3" aria-label="Team review for this match" :aria-busy="state === 'loading' || state === 'pending'">
    <span class="uf-label">Team review · this match</span>

    <p v-if="state === 'loading' || state === 'pending'" class="uf-t3 sr3-wait" role="status">Building the team review…</p>
    <div v-else-if="state === 'slow'" class="sr3-row-actions">
      <p class="uf-t3">Still building the team review. Check back in a minute.</p>
      <UfButton variant="link" @click="load">Try again</UfButton>
    </div>
    <div v-else-if="state === 'error'" class="sr3-row-actions">
      <p class="uf-t3">Couldn’t load the team review.</p>
      <UfButton variant="link" @click="load">Try again</UfButton>
    </div>

    <template v-else-if="review">
      <ul v-if="review.lines.length" class="sr3-lines">
        <li v-for="l in review.lines" :key="l" class="uf-t3">{{ l }}</li>
      </ul>

      <UfStatRow v-if="stats.length" :items="stats" />

      <div v-if="review.executes.length" class="sr3-block">
        <span class="uf-t4">Executes · first team utility to plant</span>
        <table class="sr3-table">
          <thead><tr><th scope="col">Round</th><th scope="col">Site</th><th scope="col" class="sr3-num">Util → plant</th><th scope="col">Result</th></tr></thead>
          <tbody>
            <tr v-for="e in review.executes" :key="e.round" :class="e.mark ? `is-${e.mark}` : undefined">
              <td>{{ e.round }}</td>
              <td>{{ e.site ?? '—' }}</td>
              <td class="sr3-num">
                <template v-if="e.util_to_plant_s != null">{{ secs(e.util_to_plant_s) }}</template>
                <span v-else class="uf-t4">No util</span>
                <b v-if="e.mark" class="sr3-mark">{{ e.mark === 'fastest' ? 'Fastest' : 'Slowest' }}</b>
              </td>
              <td><span v-if="e.won != null" :style="{ color: e.won ? 'var(--uf-win)' : 'var(--uf-loss)' }">{{ e.won ? 'Won' : 'Lost' }}</span></td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="review.players.length" class="sr3-block">
        <span class="uf-t4">By player</span>
        <table class="sr3-table">
          <thead><tr><th scope="col">Player</th><th scope="col" class="sr3-num">Deaths traded</th><th scope="col" class="sr3-num">First fights alone</th><th scope="col" class="sr3-num">Nearest teammate</th></tr></thead>
          <tbody>
            <tr v-for="(p, i) in review.players" :key="`${p.agent}-${i}`">
              <td class="sr3-who">
                <img v-if="icon(p.agent)" :src="icon(p.agent)!" :alt="p.agent ?? ''" class="sr3-icon" width="24" height="24" loading="lazy">
                <span v-else class="sr3-icon sr3-icon--blank" aria-hidden="true" />
                <span>{{ playerLabel(p) }}<span v-if="p.name && p.agent" class="uf-t4"> · {{ p.agent }}</span></span>
              </td>
              <td class="sr3-num">{{ ofLabel(p.traded, p.deaths) }}</td>
              <td class="sr3-num">{{ ofLabel(p.isolated, p.first_contacts) }}</td>
              <td class="sr3-num">{{ metres(p.median_nearest_teammate_m) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <p class="uf-t4">From a teammate’s match replay. In ranked, about 1 in 10 deaths gets traded, so compare matches rather than chase a number.</p>
    </template>
  </section>
</template>

<style scoped>
.sr3 { display: flex; flex-direction: column; gap: 14px; padding: 14px 0 18px; }
.sr3 p { margin: 0; }
.sr3-wait { color: var(--uf-muted); }
.sr3-row-actions { display: flex; align-items: center; gap: 16px; }
.sr3-lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.sr3-lines li { padding-left: 12px; box-shadow: inset 2px 0 0 var(--uf-line-2); }
.sr3-block { display: flex; flex-direction: column; gap: 6px; }
.sr3-table { width: 100%; max-width: 640px; border-collapse: collapse; font: 400 14px/1.3 var(--uf-body); color: var(--uf-bone); }
.sr3-table th { text-align: left; font: 400 12px/1.2 var(--uf-body); color: var(--uf-faint); padding: 6px 8px 6px 0; border-bottom: 1px solid var(--uf-line); }
.sr3-table td { padding: 7px 8px 7px 0; border-bottom: 1px solid var(--uf-line); }
.sr3-table .sr3-num { text-align: right; font-variant-numeric: tabular-nums; }
.sr3-mark { margin-left: 8px; font: 600 12px/1 var(--uf-body); color: var(--uf-muted); }
.is-fastest .sr3-mark { color: var(--uf-win); }
.is-slowest .sr3-mark { color: var(--uf-loss); }
.sr3-who { display: flex; align-items: center; gap: 10px; }
.sr3-icon { width: 24px; height: 24px; flex: none; object-fit: cover; }
.sr3-icon--blank { background: var(--uf-line); }
</style>
