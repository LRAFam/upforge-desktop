<script setup lang="ts">
/**
 * Students · one student: send them one of your warm-up playlists (built on Practice · Playlists),
 * with an optional note, and see what they did with the ones you sent (waiting, played, skipped).
 * Shows nothing on an app or API without playlists.
 */
import { computed, onMounted, ref } from 'vue'
import UfButton from '../UfButton.vue'
import { sentPlaylistStatus, toCoachPlaylistPanel, type CoachPlaylistPanel } from '../../../lib/drill-playlists'
import { rosterFormatDate } from '../../../lib/roster-match-display'

const props = defineProps<{ studentId: number }>()

const coach = window.api?.coach
const available = !!coach?.getStudentTraining && !!coach?.assignPlaylist
const panel = ref<CoachPlaylistPanel | null>(null)
const pick = ref<number | null>(null)
const note = ref('')
const sending = ref(false)
const message = ref<{ text: string; error: boolean } | null>(null)

async function load() {
  if (!available) return
  const raw = await coach!.getStudentTraining!(props.studentId).catch(() => null)
  panel.value = raw ? toCoachPlaylistPanel(raw) : null
  if (panel.value && !panel.value.options.some(o => o.id === pick.value)) pick.value = panel.value.options[0]?.id ?? null
}
onMounted(load)

const waiting = computed(() => panel.value?.sent.filter(s => s.status === 'active').length ?? 0)

async function send() {
  if (!pick.value || sending.value) return
  sending.value = true
  message.value = null
  try {
    const res = await coach!.assignPlaylist!({ studentId: props.studentId, playlistId: pick.value, note: note.value.trim() || null })
    if (res.ok) {
      note.value = ''
      message.value = { text: 'Sent. It shows on their Practice tab.', error: false }
      await load()
    } else message.value = { text: res.error, error: true }
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div v-if="available && panel" class="uf-sp">
    <span class="uf-label">Warm-up playlists</span>
    <template v-if="panel.options.length">
      <div class="uf-sp-row">
        <select v-model.number="pick" class="uf-select is-inline" aria-label="Playlist to send">
          <option v-for="o in panel.options" :key="o.id" :value="o.id">{{ o.title }} · {{ o.itemCount }} {{ o.itemCount === 1 ? 'drill' : 'drills' }}</option>
        </select>
        <input v-model="note" class="uf-input uf-sp-note" maxlength="500" placeholder="Note (optional): play this before ranked" aria-label="Note for the student">
        <UfButton variant="secondary" :disabled="sending || !pick" @click="send">Send playlist</UfButton>
      </div>
    </template>
    <p v-else class="uf-t4">Build a playlist on Practice first, then send it here.</p>
    <p v-if="message" class="uf-t4" :style="message.error ? 'color: var(--uf-loss)' : undefined" role="status">{{ message.text }}</p>
    <ul v-if="panel.sent.length" class="uf-sp-sent" :aria-label="`Playlists sent, ${waiting} waiting`">
      <li v-for="s in panel.sent" :key="s.id" class="uf-t4">
        <span class="uf-t3">{{ s.title }}</span> · {{ sentPlaylistStatus(s.status) }}<template v-if="s.assignedAt"> · sent {{ rosterFormatDate(s.assignedAt) }}</template>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.uf-sp { display: flex; flex-direction: column; gap: 8px; padding-top: 6px; }
.uf-sp p { margin: 0; }
.uf-sp-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.uf-sp-note { flex: 1; min-width: 220px; }
.uf-sp-sent { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
</style>
