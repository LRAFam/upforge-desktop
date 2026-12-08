<script setup lang="ts">
/**
 * Practice · Playlists: trainer drills queued to play in one go. Shows the playlists a coach sent
 * (play, or "Not now"), the player's own (play, copy the share code, edit, delete), a code box to
 * find someone else's, and a small builder. Playing hands the drills to TrainingHubView's guided
 * session (one trainer run after another). Loads its own data through window.api.playlists.
 */
import { computed, onMounted, ref } from 'vue'
import UfButton from '../UfButton.vue'
import { drillFrame, frameLayout } from './drill-frames'
import {
  formatShareCode,
  normaliseShareCode,
  PLAYLIST_DURATIONS,
  playlistDraftError,
  playlistDrillNames,
  playlistScenarioOptions,
  playlistSummary,
  toPlaylistsReply,
  toSharedPlaylist,
  type AssignedPlaylist,
  type DrillPlaylist,
  type PlaylistItem,
  type PlaylistsReply,
  type SharedPlaylist,
} from '../../../lib/drill-playlists'
import type { TrainerDifficulty, TrainerScenarioKey } from '../../../lib/trainer-scenarios'

export interface PlayPlaylist {
  title: string
  items: PlaylistItem[]
  /** Set for a coach-sent playlist: marked done when the last drill finishes. */
  assignmentId?: number
}

const props = defineProps<{ game: string; busy: boolean }>()
const emit = defineEmits<{ play: [playlist: PlayPlaylist] }>()

const api = window.api?.playlists
const loading = ref(true)
const failed = ref(false)
const data = ref<PlaylistsReply | null>(null)
const notice = ref<string | null>(null)

async function load() {
  if (!api) { loading.value = false; return }
  loading.value = true
  failed.value = false
  try {
    const raw = await api.list()
    failed.value = raw == null
    data.value = raw == null ? null : toPlaylistsReply(raw)
  } catch {
    failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(load)

const forGame = <T extends { game: string }>(rows: T[] | undefined) => (rows ?? []).filter(r => r.game === props.game)
const assigned = computed(() => forGame(data.value?.assigned))
const mine = computed(() => forGame(data.value?.playlists))
const maxItems = computed(() => data.value?.maxItems ?? 8)
const atPlaylistCap = computed(() => (data.value?.playlists.length ?? 0) >= (data.value?.maxPlaylists ?? 20))

function thumb(scenario: string | undefined) {
  const frame = drillFrame(scenario)
  if (!frame) return null
  const l = frameLayout(frame.target, { width: 112, height: 63 }, { x: 0.5, y: 0.5 }, 1.7)
  return { url: frame.url, style: { width: `${l.width}%`, left: `${l.left}%`, top: `${l.top}%` } }
}

function playAssigned(p: AssignedPlaylist) {
  emit('play', { title: p.title, items: p.items, assignmentId: p.id })
}

async function skipAssigned(p: AssignedPlaylist) {
  const res = await api?.finishAssigned(p.id, 'skip')
  if (res?.ok) {
    if (data.value) data.value = { ...data.value, assigned: data.value.assigned.filter(a => a.id !== p.id) }
  } else notice.value = res?.error ?? 'Couldn’t update that playlist.'
}

const copied = ref<number | null>(null)
async function copyCode(p: DrillPlaylist) {
  try {
    await navigator.clipboard.writeText(formatShareCode(p.share_code))
    copied.value = p.id
    setTimeout(() => { if (copied.value === p.id) copied.value = null }, 2000)
  } catch {
    notice.value = `Your code is ${formatShareCode(p.share_code)}.`
  }
}

async function remove(p: DrillPlaylist) {
  const res = await api?.remove(p.id)
  if (res?.ok) await load()
  else notice.value = res?.error ?? 'Couldn’t delete the playlist.'
}

// ── Find by code ────────────────────────────────────────────────────────────
const codeInput = ref('')
const finding = ref(false)
const found = ref<SharedPlaylist | null>(null)
const codeError = ref<string | null>(null)

async function findCode() {
  codeError.value = null
  found.value = null
  const code = normaliseShareCode(codeInput.value)
  if (!code) { codeError.value = 'A code is 8 letters and numbers, like ABCD-2345.'; return }
  finding.value = true
  try {
    const res = await api?.lookup(code)
    if (!res) codeError.value = 'Playlists need the latest UpForge.'
    else if (!res.ok) codeError.value = res.error
    else {
      found.value = toSharedPlaylist(res.playlist)
      if (!found.value) codeError.value = 'That playlist has no drills this version of UpForge can play.'
    }
  } finally {
    finding.value = false
  }
}

async function saveFound() {
  if (!found.value) return
  const res = await api?.save({ game: found.value.game, title: found.value.title, items: found.value.items })
  if (res?.ok) { found.value = null; codeInput.value = ''; await load() }
  else codeError.value = res?.error ?? 'Couldn’t save the playlist.'
}

// ── Builder ─────────────────────────────────────────────────────────────────
const editing = ref<{ id?: number; title: string; items: PlaylistItem[] } | null>(null)
const options = computed(() => playlistScenarioOptions(props.game))
const addKey = ref<string>('')
const saving = ref(false)
const draftError = ref<string | null>(null)
const DIFFICULTIES: TrainerDifficulty[] = ['easy', 'medium', 'hard', 'pro']

function startNew() {
  editing.value = { title: '', items: [] }
  addKey.value = options.value[0]?.key ?? ''
  draftError.value = null
}
function startEdit(p: DrillPlaylist) {
  editing.value = { id: p.id, title: p.title, items: p.items.map(i => ({ ...i })) }
  addKey.value = options.value[0]?.key ?? ''
  draftError.value = null
}
function addDrill() {
  if (!editing.value || !addKey.value || editing.value.items.length >= maxItems.value) return
  editing.value.items.push({ trainer_scenario: addKey.value as TrainerScenarioKey, trainer_difficulty: 'medium', trainer_duration_seconds: 60 })
}
function move(i: number, by: -1 | 1) {
  const items = editing.value?.items
  if (!items || i + by < 0 || i + by >= items.length) return
  ;[items[i], items[i + by]] = [items[i + by], items[i]]
}
function label(key: string) {
  return options.value.find(o => o.key === key)?.label ?? playlistDrillNames([{ trainer_scenario: key as TrainerScenarioKey }])
}
async function saveDraft() {
  const e = editing.value
  if (!e) return
  draftError.value = playlistDraftError(e.title, e.items, maxItems.value)
  if (draftError.value) return
  saving.value = true
  try {
    const res = await api?.save({ ...(e.id ? { id: e.id } : {}), game: props.game, title: e.title.trim(), items: e.items })
    if (res?.ok) { editing.value = null; await load() }
    else draftError.value = res?.error ?? 'Couldn’t save the playlist.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section v-if="api" class="uf-pl uf-rise uf-d2s" aria-labelledby="uf-pl-head">
    <div class="uf-section-head">
      <span id="uf-pl-head" class="uf-label">Playlists</span>
      <UfButton v-if="!editing && !atPlaylistCap" variant="link" @click="startNew">New playlist</UfButton>
    </div>
    <p v-if="notice" class="uf-t4 uf-pl-note" role="status">{{ notice }}</p>
    <p v-if="loading && !data" class="uf-t4" aria-busy="true">Loading playlists…</p>
    <p v-else-if="failed" class="uf-t4">Couldn’t load your playlists. <button type="button" class="uf-link" @click="load">Try again</button></p>

    <ul v-if="assigned.length || mine.length" class="uf-rows">
      <li v-for="p in assigned" :key="`a${p.id}`" class="uf-mrow">
        <div class="uf-mrow-main">
          <span class="uf-thumb" aria-hidden="true"><img v-if="thumb(p.items[0]?.trainer_scenario)" :src="thumb(p.items[0]?.trainer_scenario)!.url" alt="" :style="thumb(p.items[0]?.trainer_scenario)!.style"></span>
          <div class="uf-mrow-what">
            <span class="uf-t3">{{ p.title }}</span>
            <span class="uf-t4">From {{ p.coachName ?? 'your coach' }} · {{ playlistSummary(p.items) }} · {{ playlistDrillNames(p.items) }}</span>
            <span v-if="p.note" class="uf-t4" style="color: var(--uf-bone)">{{ p.note }}</span>
          </div>
          <UfButton variant="link" icon="play" :disabled="busy" @click="playAssigned(p)">Play all</UfButton>
          <button type="button" class="uf-link" :aria-label="`Not now: ${p.title}`" @click="skipAssigned(p)">Not now</button>
        </div>
      </li>
      <li v-for="p in mine" :key="`m${p.id}`" class="uf-mrow">
        <div class="uf-mrow-main">
          <span class="uf-thumb" aria-hidden="true"><img v-if="thumb(p.items[0]?.trainer_scenario)" :src="thumb(p.items[0]?.trainer_scenario)!.url" alt="" :style="thumb(p.items[0]?.trainer_scenario)!.style"></span>
          <div class="uf-mrow-what">
            <span class="uf-t3">{{ p.title }}</span>
            <span class="uf-t4">{{ playlistSummary(p.items) }} · {{ playlistDrillNames(p.items) }}</span>
            <span class="uf-t4">Code <span class="uf-pl-code">{{ formatShareCode(p.share_code) }}</span></span>
          </div>
          <UfButton variant="link" icon="play" :disabled="busy" @click="emit('play', { title: p.title, items: p.items })">Play all</UfButton>
          <button type="button" class="uf-link" @click="copyCode(p)">{{ copied === p.id ? 'Copied' : 'Copy code' }}</button>
          <button type="button" class="uf-link" @click="startEdit(p)">Edit</button>
          <button type="button" class="uf-link" :aria-label="`Delete ${p.title}`" @click="remove(p)">Delete</button>
        </div>
      </li>
    </ul>
    <p v-else-if="!loading && !failed && !editing" class="uf-t4">Queue a few drills and play them in one go before you queue. Share the code with a friend or your team.</p>

    <!-- Builder -->
    <div v-if="editing" class="uf-pl-edit">
      <label class="uf-pl-field">
        <span class="uf-t4">Name</span>
        <input v-model="editing.title" class="uf-input" maxlength="60" placeholder="Before ranked">
      </label>
      <ol class="uf-pl-items" aria-label="Drills in this playlist">
        <li v-for="(item, i) in editing.items" :key="i" class="uf-pl-item">
          <span class="uf-t4 uf-pl-n">{{ i + 1 }}</span>
          <span class="uf-t3 uf-pl-name">{{ label(item.trainer_scenario) }}</span>
          <select v-model="item.trainer_difficulty" class="uf-select is-inline" :aria-label="`Difficulty for drill ${i + 1}`">
            <option v-for="d in DIFFICULTIES" :key="d" :value="d">{{ d.charAt(0).toUpperCase() + d.slice(1) }}</option>
          </select>
          <select v-model.number="item.trainer_duration_seconds" class="uf-select is-inline" :aria-label="`Length of drill ${i + 1}`">
            <option v-for="s in PLAYLIST_DURATIONS" :key="s" :value="s">{{ s }} s</option>
          </select>
          <button type="button" class="uf-link" :disabled="i === 0" :aria-label="`Move drill ${i + 1} up`" @click="move(i, -1)">Up</button>
          <button type="button" class="uf-link" :aria-label="`Remove drill ${i + 1}`" @click="editing.items.splice(i, 1)">Remove</button>
        </li>
      </ol>
      <div v-if="editing.items.length < maxItems" class="uf-pl-add">
        <select v-model="addKey" class="uf-select is-inline" aria-label="Drill to add">
          <option v-for="o in options" :key="o.key" :value="o.key">{{ o.label }}</option>
        </select>
        <UfButton variant="secondary" @click="addDrill">Add drill</UfButton>
        <span class="uf-t4">{{ editing.items.length }} of {{ maxItems }}<template v-if="editing.items.length"> · {{ playlistSummary(editing.items) }}</template></span>
      </div>
      <p v-if="draftError" class="uf-t4 uf-pl-err" role="alert">{{ draftError }}</p>
      <div class="uf-pl-actions">
        <UfButton variant="primary" :disabled="saving" @click="saveDraft">{{ editing.id ? 'Save changes' : 'Save playlist' }}</UfButton>
        <UfButton variant="link" @click="editing = null">Cancel</UfButton>
      </div>
    </div>

    <!-- Find a shared playlist -->
    <form v-if="!editing" class="uf-pl-find" @submit.prevent="findCode">
      <label class="uf-t4" for="uf-pl-code">Got a code?</label>
      <input id="uf-pl-code" v-model="codeInput" class="uf-input is-mono uf-pl-codein" maxlength="12" placeholder="ABCD-2345" autocomplete="off" spellcheck="false">
      <UfButton variant="secondary" :disabled="finding || !codeInput.trim()" @click="findCode">Find</UfButton>
    </form>
    <p v-if="codeError" class="uf-t4 uf-pl-err" role="alert">{{ codeError }}</p>
    <ul v-if="found" class="uf-rows" aria-label="Playlist found">
      <li class="uf-mrow">
        <div class="uf-mrow-main">
          <span class="uf-thumb" aria-hidden="true"><img v-if="thumb(found.items[0]?.trainer_scenario)" :src="thumb(found.items[0]?.trainer_scenario)!.url" alt="" :style="thumb(found.items[0]?.trainer_scenario)!.style"></span>
          <div class="uf-mrow-what">
            <span class="uf-t3">{{ found.title }}</span>
            <span class="uf-t4">{{ playlistSummary(found.items) }} · {{ playlistDrillNames(found.items) }}</span>
          </div>
          <UfButton variant="link" icon="play" :disabled="busy" @click="emit('play', { title: found.title, items: found.items })">Play all</UfButton>
          <button v-if="!atPlaylistCap" type="button" class="uf-link" @click="saveFound">Save to my playlists</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* Same row look as Practice's other lists (PracticeV3's styles are scoped, so they are repeated here). */
.uf-section-head { display: flex; align-items: baseline; justify-content: space-between; gap: 12px 24px; flex-wrap: wrap; margin-bottom: 10px; }
.uf-rows { list-style: none; margin: 0; padding: 0; border-bottom: 1px solid var(--uf-line); }
.uf-mrow { padding: 13px 0; border-top: 1px solid var(--uf-line); }
.uf-mrow-main { display: flex; align-items: center; gap: 20px; }
.uf-mrow-what { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.uf-thumb { position: relative; flex: none; width: 112px; height: 63px; overflow: hidden; background: var(--uf-raised); }
.uf-thumb img { position: absolute; max-width: none; height: auto; }
.uf-pl-note { margin: 0 0 8px; }
.uf-pl-code { font-family: ui-monospace, Menlo, monospace; color: var(--uf-bone); letter-spacing: 0.06em; }
.uf-pl-edit { display: flex; flex-direction: column; gap: 12px; padding: 14px 0; border-bottom: 1px solid var(--uf-line); }
.uf-pl-field { display: flex; flex-direction: column; gap: 6px; max-width: 360px; }
.uf-pl-items { list-style: none; margin: 0; padding: 0; border-top: 1px solid var(--uf-line); }
.uf-pl-item { display: flex; align-items: center; gap: 14px; padding: 8px 0; border-bottom: 1px solid var(--uf-line); }
.uf-pl-n { width: 18px; text-align: right; }
.uf-pl-name { flex: 1; min-width: 0; }
.uf-pl-add { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
.uf-pl-actions { display: flex; align-items: center; gap: 18px; }
.uf-pl-err { margin: 6px 0 0; color: var(--uf-loss); }
.uf-pl-find { display: flex; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
.uf-pl-codein { width: 140px; text-transform: uppercase; }
</style>
