<script setup lang="ts">
/**
 * "This match": the recording, clips, replay, report and coach review of one match, with one click to each.
 * `compact` (match page) is a single line of links above the video; the report shows one row per piece.
 * Reads what the app already has; a piece it can't read is left out.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { ClipRecord, ExpiredClip, PendingRecording } from '../../../env.d.ts'
import { clipMomentLabel } from '../../../lib/clip-priority'
import { openAnalysisVodReview } from '../../../lib/open-vod-review'
import { singleFlight } from '../../../lib/single-flight'
import {
  demoRead, matchClips, matchClipsRoute, matchRecording, matchReportLink, recordingLine, watchRoute,
} from '../../../lib/this-match'
import { sendStateFor } from '../roster-flow/roster-flow'
import { useStudentHub } from '../roster-flow/useStudentHub'

const MAX_CLIP_LINKS = 6

const props = defineProps<{ game: string; matchId?: string | null; recordingId?: string | null; compact?: boolean }>()
const router = useRouter()
const { hub, refresh } = useStudentHub()

const rows = ref<PendingRecording[]>([])
const allClips = ref<ClipRecord[]>([])
const expiredClips = ref<ExpiredClip[]>([])
const loaded = ref(false)
async function load(): Promise<void> {
  const [r, c, e] = await Promise.all([
    window.api?.recordings?.listAll?.().catch(() => null),
    window.api?.clips?.get?.({ allGames: true }).catch(() => null),
    props.compact ? null : window.api?.clips?.getExpired?.().catch(() => null),
  ])
  if (r) rows.value = r
  if (c) allClips.value = c
  if (e) expiredClips.value = e
  loaded.value = true
}

const match = computed(() => ({ game: props.game, matchId: props.matchId, recordingId: props.recordingId }))
const recording = computed(() => matchRecording(rows.value, match.value))
const clips = computed(() => matchClips(allClips.value, match.value, recording.value))
const removedClips = computed(() => matchClips(expiredClips.value, match.value, recording.value).length)
const report = computed(() => matchReportLink(match.value, recording.value))
const watchTo = computed(() => watchRoute(recording.value))
const clipsTo = computed(() => matchClipsRoute(match.value, recording.value))
const clipsLabel = computed(() => `${clips.value.length} ${clips.value.length === 1 ? 'clip' : 'clips'}`)

/** Valorant replays live on the server; asked for once, on the report only (the match page shows the replay itself). */
const hasServerReplay = ref(false)
watch([() => props.matchId, () => props.game], async ([id, game]) => {
  hasServerReplay.value = false
  if (props.compact || game !== 'valorant' || !id) return
  const res = await window.api?.valorantReplay?.get?.(id).catch(() => null)
  if (id === props.matchId) hasServerReplay.value = res?.ok === true
}, { immediate: true })
const replayLine = computed(() => {
  if (demoRead(recording.value)) return props.game === 'cs2' ? 'Demo read' : 'Replay read'
  return hasServerReplay.value ? '2D replay ready' : null
})

const coach = computed(() => {
  const s = sendStateFor(hub.value, recording.value?.analysisId)
  if (s.kind !== 'already') return null
  const ready = s.status === 'completed'
  return { ready, line: ready ? `${s.coachName} left notes` : `Sent to ${s.coachName}` }
})
function openNotes(): void {
  const id = recording.value?.analysisId
  if (id != null) void openAnalysisVodReview(router, id, { coachNotes: true, source: 'match_report' }).catch(() => false)
}
function go(to: Parameters<typeof router.push>[0]): void { router.push(to).catch(() => {}) }

const stops: Array<() => void> = []
onMounted(() => {
  void load()
  if (!props.compact) void refresh()
  const reload = singleFlight(load)
  for (const channel of ['recordings:updated', 'clips:new']) {
    const off = window.api?.on?.(channel, () => { void reload() })
    if (typeof off === 'function') stops.push(off)
  }
})
onBeforeUnmount(() => stops.forEach(stop => stop()))
</script>

<template>
  <nav v-if="compact && loaded && (report || clips.length)" class="tm3-line" aria-label="This match">
    <span class="uf-label">This match</span>
    <button v-if="report" type="button" class="uf-link" @click="go(report)">Stats report</button>
    <button v-if="clips.length" type="button" class="uf-link" @click="go(clipsTo)">{{ clipsLabel }}</button>
  </nav>
  <section v-else-if="!compact && loaded" class="tm3" aria-label="This match">
    <span class="uf-label">This match</span>
    <dl>
      <div class="tm3-row">
        <dt class="uf-t4">Recording</dt>
        <dd class="uf-t3">{{ recordingLine(recording) }}</dd>
        <button v-if="watchTo" type="button" class="uf-link" @click="go(watchTo)">Watch →</button>
      </div>
      <div v-if="clips.length || removedClips" class="tm3-row">
        <dt class="uf-t4">Clips</dt>
        <dd class="tm3-clips">
          <button v-for="clip in clips.slice(0, MAX_CLIP_LINKS)" :key="clip.id" type="button" class="uf-link" :aria-label="`Play ${clip.title || clipMomentLabel(clip)}`"
            @click="go({ path: '/clips', query: { ...clipsTo.query, clip: clip.id } })">{{ clip.title || clipMomentLabel(clip) }}</button>
          <span v-if="removedClips" class="uf-t4">{{ removedClips }} older {{ removedClips === 1 ? 'clip' : 'clips' }} no longer on this PC</span>
        </dd>
        <button v-if="clips.length" type="button" class="uf-link" @click="go(clipsTo)">See {{ clipsLabel }} →</button>
      </div>
      <div v-if="replayLine" class="tm3-row">
        <dt class="uf-t4">Replay</dt>
        <dd class="uf-t3">{{ replayLine }}</dd>
        <button v-if="watchTo" type="button" class="uf-link" @click="go(watchTo)">Open on the match page →</button>
      </div>
      <div v-if="coach" class="tm3-row">
        <dt class="uf-t4">Coach review</dt>
        <dd class="uf-t3">{{ coach.line }}</dd>
        <button v-if="coach.ready" type="button" class="uf-link" @click="openNotes">Open notes →</button>
      </div>
    </dl>
  </section>
</template>

<style scoped>
.tm3-line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 20px; padding: 8px 40px; border-bottom: 1px solid var(--uf-line); }
.tm3 { max-width: 760px; }
.tm3 dl { margin: 12px 0 0; }
.tm3-row { display: grid; grid-template-columns: 110px minmax(0, 1fr) auto; gap: 16px; align-items: baseline; padding: 10px 0; border-top: 1px solid var(--uf-line); }
.tm3-row dd { margin: 0; }
.tm3-row > .uf-link { white-space: nowrap; }
.tm3-clips { display: flex; flex-wrap: wrap; gap: 6px 18px; }
</style>
