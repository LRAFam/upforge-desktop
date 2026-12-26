<script setup lang="ts">
/**
 * Match page: "Send this match to a coach" (paid review). A coach can only watch what is in the cloud, so the
 * dialog says what will be uploaded, starts on a deliberate tap, and then hands over to upforge.gg to pick a
 * coach and pay. The copy on this PC always stays. Renders nothing while sending is off.
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { ClipRecord, PendingRecording } from '../../../env.d.ts'
import UfButton from '../UfButton.vue'
import UfDialog from '../UfDialog.vue'
import { cloudSaveConfirmText, cloudSavingText } from '../matches/match-row'
import { useArchiveProgress } from '../../../composables/useArchiveProgress'
import { useCloudRetention } from '../../../composables/useCloudRetention'
import { clipMomentLabel } from '../../../lib/clip-priority'
import { postGameCloudLine } from '../../../lib/cloud-retention'
import { formatRecordingBytes } from '../../../lib/recording-library'
import { sendMatchState } from '../../../lib/send-match-to-coach'
import { matchClips, matchRecording } from '../../../lib/this-match'
import { openWebFeature } from '../../../lib/web-explore-links'

const props = defineProps<{ game: string; matchId: string; recordingId?: string | null }>()
const router = useRouter()

const reply = ref<unknown>(null)
const recording = ref<PendingRecording | null>(null)
/** This match's clips that are only on this PC. */
const localClips = ref<ClipRecord[]>([])
const chosen = ref<string[]>([])
const match = computed(() => ({ game: props.game, matchId: props.matchId, recordingId: props.recordingId }))
const state = computed(() => sendMatchState(reply.value, {
  game: props.game, matchId: props.matchId, hasLocalVideo: !!recording.value?.hasLocalFile && !recording.value.clipsOnly,
}))

async function loadOptions() {
  reply.value = await window.api.coach.matchSendOptions?.(props.game, props.matchId).catch(() => null) ?? null
}
async function loadLocal() {
  const [rows, clips] = await Promise.all([
    window.api.recordings.listAll().catch(() => []),
    window.api.clips.get({ allGames: true }).catch(() => []),
  ])
  recording.value = matchRecording(rows, match.value)
  localClips.value = matchClips(clips, match.value, recording.value).filter(c => !c.apiClipId)
  chosen.value = localClips.value.map(c => c.id)
}
onMounted(() => { void loadLocal(); void loadOptions() })

const { summary, savesPausedMessage, refresh: refreshRetention } = useCloudRetention()
const keepLine = computed(() => postGameCloudLine(summary.value))
const progress = useArchiveProgress()

const open = ref(false)
const step = ref<'ask' | 'saving' | 'ready'>('ask')
const planText = ref('')
const savingText = ref('')
const error = ref<string | null>(null)
const skippedClips = ref(0)
const needsUpload = computed(() => state.value.kind === 'offer' && state.value.needsUpload)
const blocked = computed(() => (needsUpload.value ? savesPausedMessage.value : null))
const liveText = computed(() => {
  const p = recording.value ? progress[recording.value.id] : null
  return savingText.value || cloudSavingText(p)
})
const coaches = computed(() => (state.value.kind === 'offer' ? state.value.coaches : []))
const unseen = computed(() => state.value.kind === 'offer' && state.value.unseen)
const label = computed(() => (state.value.kind === 'offer' && state.value.price
  ? `Send this match to a coach · from ${state.value.price}` : 'Send this match to a coach'))

async function start() {
  open.value = true
  // Reopened while the upload runs: show it, never start a second one.
  if (step.value === 'saving') return
  step.value = 'ask'
  error.value = null
  skippedClips.value = 0
  planText.value = ''
  if (!needsUpload.value || !recording.value) return
  const plan = await window.api.recordings.saveToCloudPlan(recording.value.id).catch(() => null)
  planText.value = plan ? cloudSaveConfirmText(plan, formatRecordingBytes) : 'UpForge uploads this recording to your cloud storage.'
}

async function prepare() {
  if (step.value === 'saving') return
  error.value = null
  skippedClips.value = 0
  const uploadVideo = needsUpload.value
  step.value = 'saving'
  try {
    if (uploadVideo && recording.value) {
      savingText.value = ''
      const saved = await window.api.recordings.saveToCloud(recording.value.id, { keepLocal: true })
      if (!saved.ok) { error.value = saved.error; step.value = 'ask'; return }
      void refreshRetention(true)
    }
    const wanted = localClips.value.filter(c => chosen.value.includes(c.id))
    for (const [i, clip] of wanted.entries()) {
      savingText.value = `Uploading clip ${i + 1} of ${wanted.length}`
      const sent = await window.api.clips.upload(clip.id).catch(() => null)
      if (!sent?.ok) skippedClips.value++
    }
    await Promise.all([loadLocal(), loadOptions()])
    if (state.value.kind !== 'offer' || state.value.needsUpload) {
      error.value = 'Your recording is saved in the cloud, but this match can’t be sent to a coach right now. Try again later.'
      step.value = 'ask'
      return
    }
    step.value = 'ready'
  } catch {
    error.value = 'Could not get this match ready. Check your connection and try again.'
    step.value = 'ask'
  } finally {
    savingText.value = ''
  }
}

const uploads = computed(() => needsUpload.value || chosen.value.length > 0)
function chooseCoach() {
  if (state.value.kind !== 'offer') return
  void openWebFeature(state.value.webPath, true)
  open.value = false
}
function toggle(id: string) {
  chosen.value = chosen.value.includes(id) ? chosen.value.filter(c => c !== id) : [...chosen.value, id]
}
function addSpace() { open.value = false; router.push({ path: '/cloud-storage', query: { keep: '1' } }).catch(() => {}) }
</script>

<template>
  <div v-if="state.kind !== 'hidden' || step === 'saving' || open" class="smc3">
    <span v-if="state.kind === 'sent'" class="uf-t4">
      Sent to {{ state.coachName }} · {{ state.line }}
      <UfButton v-if="state.readPath" variant="link" @click="openWebFeature(state.readPath, true)">Read your review</UfButton>
    </span>
    <UfButton v-else variant="secondary" icon="team" @click="start">{{ step === 'saving' ? liveText : label }}</UfButton>

    <UfDialog :open="open" title="Send this match to a coach" :width="480" @close="open = false">
      <template v-if="step === 'ready'">
        <p class="uf-t2 smc3-p">This match is ready. Pick your coach and pay on upforge.gg.</p>
        <ul v-if="coaches.length" class="smc3-coaches" aria-label="Coaches">
          <li v-for="c in coaches" :key="c.id" class="uf-t3"><span>{{ c.name }}</span><span class="uf-t4">{{ c.turnaround }}</span><span class="uf-num">{{ c.price }}</span></li>
        </ul>
        <p v-if="skippedClips" class="uf-t4 smc3-p">{{ skippedClips === 1 ? '1 clip' : `${skippedClips} clips` }} could not be uploaded, so the coach won’t see {{ skippedClips === 1 ? 'it' : 'them' }}.</p>
      </template>
      <template v-else-if="step === 'saving'">
        <p class="uf-t2 smc3-p" role="status">{{ liveText }}</p>
        <p class="uf-t4 smc3-p">You can close this and keep using the app. Come back to this match to pick your coach.</p>
      </template>
      <template v-else>
        <p class="uf-t2 smc3-p">A coach watches this match and writes you a review. They see its report, 2D replay, recording and clips.</p>
        <ul v-if="coaches.length" class="smc3-coaches" aria-label="Coaches">
          <li v-for="c in coaches" :key="c.id" class="uf-t3"><span>{{ c.name }}</span><span class="uf-t4">{{ c.turnaround }}</span><span class="uf-num">{{ c.price }}</span></li>
        </ul>
        <p v-if="unseen" class="uf-t2 smc3-p">Coaches and prices appear once your footage is uploaded.</p>
        <template v-if="needsUpload">
          <p class="uf-t2 smc3-p">Your recording is only on this PC, so it has to be uploaded first.</p>
          <p v-if="blocked" class="uf-t2 smc3-p">{{ blocked }}</p>
          <template v-else>
            <p v-if="planText" class="uf-t4 smc3-p">{{ planText }}</p>
            <p class="uf-t4 smc3-p">The copy on this PC stays. {{ keepLine }}</p>
            <p class="uf-t4 smc3-p">Uploading doesn’t charge you. You pay only after you pick a coach on upforge.gg.</p>
          </template>
        </template>
        <fieldset v-if="localClips.length && !blocked" class="smc3-clips">
          <legend class="uf-t4">Clips to upload with it</legend>
          <label v-for="c in localClips" :key="c.id" class="uf-t3">
            <input type="checkbox" :checked="chosen.includes(c.id)" @change="toggle(c.id)">
            {{ c.title || clipMomentLabel(c) }}
          </label>
        </fieldset>
        <p v-if="error" class="uf-t4 smc3-p smc3-err" role="alert">{{ error }}</p>
      </template>
      <template #actions>
        <UfButton variant="secondary" @click="open = false">{{ step === 'saving' ? 'Close' : 'Cancel' }}</UfButton>
        <UfButton v-if="step === 'ready' || (step === 'ask' && !uploads)" variant="primary" @click="chooseCoach">Pick a coach on upforge.gg</UfButton>
        <UfButton v-else-if="step === 'ask' && blocked" variant="primary" @click="addSpace">Add space</UfButton>
        <UfButton v-else-if="step === 'ask'" variant="primary" @click="prepare">Upload and continue</UfButton>
      </template>
    </UfDialog>
  </div>
</template>

<style scoped>
.smc3 { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.smc3-p { margin: 0; }
.smc3-coaches { margin: 0; padding: 0; list-style: none; max-height: 200px; overflow-y: auto; }
.smc3-coaches li { display: grid; grid-template-columns: minmax(0, 1fr) auto 64px; gap: 16px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--uf-line); }
.smc3-coaches li > :last-child { text-align: right; }
.smc3-err { color: var(--uf-loss); }
.smc3-clips { margin: 0; padding: 0; border: 0; display: grid; gap: 8px; max-height: 180px; overflow-y: auto; }
.smc3-clips legend { padding: 0 0 8px; }
.smc3-clips label { display: flex; align-items: center; gap: 10px; cursor: pointer; }
</style>
