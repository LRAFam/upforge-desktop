<script setup lang="ts">
/**
 * "One match to review": after a session, the match that says most about the player's focus. One suggestion
 * per session; "Not now" puts it away. Nothing starts by itself.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { PendingRecording } from '../../../env.d.ts'
import type { FocusSample, HabitDef } from '../../../lib/active-focus'
import { GET_AI_COACHING } from '../../../lib/analyse-labels'
import { pickSessionReview } from '../../../lib/session-pick'
import { readCache, writeCache } from '../../../lib/stale-cache'
import { formatMapLabel } from '../../../lib/valorant'
import UfButton from '../UfButton.vue'

const props = defineProps<{
  recordings: readonly PendingRecording[]
  samples: readonly FocusSample[]
  habit: HabitDef | null
  reviewed: readonly (string | null | undefined)[]
  /** A match is being recorded or about to be: the session is not over. */
  playing: boolean
  /** Recordings whose review the player started: that was this session's one. */
  analysing: ReadonlySet<string>
}>()
const emit = defineEmits<{ analyse: [recordingId: string] }>()
const router = useRouter()

const ANSWERED_KEY = 'home:session-pick-answered'
const answeredAt = ref(readCache<number>(ANSWERED_KEY)?.value ?? null)
const now = ref(Date.now())
let timer = 0
onMounted(() => { timer = window.setInterval(() => { now.value = Date.now() }, 60_000) })
onBeforeUnmount(() => window.clearInterval(timer))

const pick = computed(() => (props.playing ? null : pickSessionReview({
  recordings: props.recordings, samples: props.samples, habit: props.habit, reviewed: props.reviewed, answeredAt: answeredAt.value, now: now.value,
})))
const match = computed(() => [pick.value?.map ? formatMapLabel(pick.value.map) : null, pick.value?.agent].filter(Boolean).join(' · ') || 'This match')

function answered() {
  answeredAt.value = Date.now()
  writeCache(ANSWERED_KEY, answeredAt.value)
}
watch(() => props.analysing, (ids) => { if (props.recordings.some(r => ids.has(r.id))) answered() })
function openReport() { if (pick.value) router.push(`/report/${pick.value.matchId}`).catch(() => {}) }
</script>

<template>
  <section v-if="pick" class="sp3" aria-label="One match to review">
    <p class="uf-label sp3-p">One match to review from your last session</p>
    <p class="uf-t2 sp3-p">{{ match }}</p>
    <p class="uf-t3 sp3-p">{{ pick.reason }}</p>
    <p class="uf-t4 sp3-p sp3-muted">Picked for your focus. A review uploads the recording and uses 1 analysis from your plan. Your other matches keep their free stats report.</p>
    <div class="sp3-acts">
      <UfButton variant="secondary" icon="analyse" @click="emit('analyse', pick.recordingId)">{{ GET_AI_COACHING }}</UfButton>
      <button type="button" class="uf-link" @click="openReport">Stats report</button>
      <button type="button" class="uf-link" @click="answered">Not now</button>
    </div>
  </section>
</template>

<style scoped>
.sp3 { display: flex; flex-direction: column; gap: 6px; padding: 14px 0; border-top: 1px solid var(--uf-line); border-bottom: 1px solid var(--uf-line); }
.sp3-p { margin: 0; max-width: 68ch; }
.sp3-muted { color: var(--uf-muted); }
.sp3-acts { display: flex; flex-wrap: wrap; align-items: center; gap: 18px; padding-top: 6px; }
</style>
