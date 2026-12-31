<script setup lang="ts">
/**
 * "Watch this moment": one moment of a match in a pop-out. Plays the recording or clip on this PC, then the
 * cloud copy; the 2D replay is one tab away, and is what opens when there is no footage or when the
 * video's time is only a guess.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { MomentFootage, MomentReplay } from '../../../../electron/main/match-moment'
import { roundClock, roundWindow, type CompactReplay } from '../../../lib/replay-viewer'
import { reviewVideoUrl } from '../../../lib/review-media'
import { NOTHING_TO_WATCH, REPLAY_FIRST_LINE, findFootage, footageLine, momentRequest, replayFirst, type WatchMoment } from '../../../lib/watch-moment'
import UfDialog from '../UfDialog.vue'
import UfTabs from '../UfTabs.vue'
import ReplayCanvasV3 from './ReplayCanvasV3.vue'

const props = defineProps<{
  moment: WatchMoment | null
  /** Already found (a clip's full recording): plays this and looks for nothing else. */
  found?: MomentFootage | null
}>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()

const footage = ref<MomentFootage[]>([])
const compact = ref<CompactReplay | null>(null)
const spot = ref<MomentReplay | null>(null)
const picked = ref<'video' | 'replay' | null>(null)
const searching = ref(false)
/** The replay's own clock. */
const t = ref(0)
const playing = ref(false)
const REPLAY_LEAD_IN_MS = 4_000

let seq = 0
watch(() => props.moment, async (moment) => {
  const mine = ++seq
  footage.value = []
  compact.value = null
  spot.value = null
  picked.value = null
  playing.value = false
  searching.value = !!moment
  if (!moment) return
  const replay = findReplay(moment, mine)
  const found = props.found ? [props.found] : await findFootage(moment)
  if (mine !== seq) return
  // Video with a proven time never waits for the replay download; a guessed one gives way to the replay.
  if (!found.length || (!props.found && replayFirst(found[0]))) await replay
  if (mine !== seq) return
  footage.value = found
  searching.value = false
}, { immediate: true })

async function findReplay(moment: WatchMoment, mine: number): Promise<void> {
  const at = await window.api?.moments?.replay(momentRequest(moment)).catch(() => null) ?? null
  if (!at || mine !== seq) return
  const res = await window.api.valorantReplay.get(moment.matchId).catch(() => null)
  if (mine !== seq || !res?.ok) return
  t.value = Math.max(0, at.tMs - REPLAY_LEAD_IN_MS)
  spot.value = at
  compact.value = res.compact
}

const video = computed(() => footage.value[0] ?? null)
/** The video's time is a guess, so the replay opens first. Not when the player asked for this video. */
const replayTakesOver = computed(() => !props.found && replayFirst(video.value ?? undefined))
const round = computed(() => compact.value?.rounds.find(r => r.n === spot.value?.round) ?? null)
const view = computed(() => {
  if (!video.value || !round.value) return video.value ? 'video' : round.value && !searching.value ? 'replay' : null
  return picked.value ?? (replayTakesOver.value ? 'replay' : 'video')
})
const tabs = computed(() => (video.value && round.value ? [{ key: 'video', label: 'Video' }, { key: 'replay', label: '2D replay' }] : []))

const videoEl = ref<HTMLVideoElement | null>(null)
function seekVideo(): void {
  if (videoEl.value && video.value) videoEl.value.currentTime = video.value.startMs / 1000
}
/** A file that will not play: try the next copy, then the replay. */
function videoFailed(): void { footage.value = footage.value.slice(1) }

const range = computed(() => (round.value ? roundWindow(round.value) : { from: 0, to: 1 }))
const clock = computed(() => (round.value ? roundClock(round.value, t.value).text : ''))
let raf = 0
let last = 0
function tick(ts: number): void {
  if (!playing.value) return
  if (last) t.value = Math.min(range.value.to, t.value + ts - last)
  last = ts
  if (t.value >= range.value.to) playing.value = false
  else raf = window.requestAnimationFrame(tick)
}
watch(playing, (on) => {
  window.cancelAnimationFrame(raf)
  last = 0
  if (on) raf = window.requestAnimationFrame(tick)
})
watch(view, (now) => { playing.value = now === 'replay' })
function scrub(e: Event): void {
  playing.value = false
  t.value = Number((e.target as HTMLInputElement).value)
}
onBeforeUnmount(() => { seq += 1; window.cancelAnimationFrame(raf) })

const fullMatch = computed(() => (view.value === 'video' && video.value?.recordingId ? video.value : null))
function openFullMatch(): void {
  const f = fullMatch.value
  if (!f?.recordingId) return
  emit('close')
  router.push({ path: '/vod-review', query: { id: f.recordingId, seekMs: String(f.startMs) } }).catch(() => {})
}
</script>

<template>
  <UfDialog :open="!!moment" :title="moment?.title" :width="view === 'replay' ? 640 : 900" @close="emit('close')">
    <UfTabs v-if="tabs.length" :items="tabs" :model-value="view ?? 'video'" size="filter" label="How to watch" @update:model-value="picked = $event === 'replay' ? 'replay' : 'video'" />
    <template v-if="view === 'video' && video">
      <video ref="videoEl" :key="video.src" :src="reviewVideoUrl(video.src)" class="mp3-video" controls autoplay @loadedmetadata="seekVideo" @error="videoFailed" />
      <p class="uf-t4 mp3-line">{{ footageLine(video) }}</p>
    </template>
    <template v-else-if="view === 'replay' && compact && round">
      <ReplayCanvasV3 :replay="compact" :round="round" :t="t" :me="spot?.me ?? ''" :map="compact.map" />
      <div class="mp3-controls">
        <button type="button" class="uf-btn-secondary" @click="playing = !playing">{{ playing ? 'Pause' : 'Play' }}</button>
        <input type="range" class="uf-range mp3-scrub" :min="range.from" :max="range.to" :value="t" aria-label="Round time" @input="scrub">
        <span class="uf-t4 uf-num">{{ clock }}</span>
      </div>
      <p v-if="replayTakesOver" class="uf-t4 mp3-line">{{ REPLAY_FIRST_LINE }}</p>
    </template>
    <p v-else class="uf-t3 mp3-line" role="status">{{ searching ? 'Finding this moment…' : NOTHING_TO_WATCH }}</p>
    <template v-if="fullMatch" #actions>
      <button type="button" class="uf-btn-secondary" @click="openFullMatch">Open the full match</button>
    </template>
  </UfDialog>
</template>

<style scoped>
.mp3-video { display: block; width: 100%; max-height: 62vh; background: #000; }
.mp3-line { margin: 0; }
.mp3-controls { display: flex; align-items: center; gap: 12px; }
.mp3-scrub { flex: 1; }
</style>
