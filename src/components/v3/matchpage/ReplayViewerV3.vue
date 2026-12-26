<script setup lang="ts">
/**
 * 2D round viewer from the match replay: every player's position, where they look, abilities in flight and on
 * the map, flashes and reveals, the spike. Follows the recording by default (lined up through shared kills),
 * or plays a round on its own. Renders nothing when the match has no parsed replay.
 * A kill in the feed or its cross on the map opens "Watch this moment".
 * Coach pins (a sent roster review's notes on replay moments) are listed under it: click = jump to that moment.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useVodReview } from '../../../composables/useVodReview'
import MomentPlayerV3 from './MomentPlayerV3.vue'
import ReplayCanvasV3 from './ReplayCanvasV3.vue'
import {
  recordingToReplayOffset, roundAt, roundClock, roundWindow, type CompactReplay, type ReplayKill, type ReplayRound,
} from '../../../lib/replay-viewer'
import { WATCH_LABEL, replayKillMoment, type WatchMoment } from '../../../lib/watch-moment'
import { rawKeptLine } from '../../../lib/replay-sync-status'
import { pinLabel, replayPinsFrom, type ReplayPin } from '../../../lib/replay-pins'

const { timeline, activeRoundNumber, currentTime, coachReview, videoEl } = useVodReview()
// Coach notes pinned to replay moments; the API only returns notes of a sent review.
const pins = computed(() => replayPinsFrom(coachReview.value?.annotations))
const activePin = ref<number | null>(null)
const replay = ref<CompactReplay | null>(null)
const status = ref<string>('none')
const keptLine = ref<string | null>(null)
const follow = ref(true)
const playing = ref(false)
const speed = ref(1)
const ownT = ref(0)
const pickedRound = ref<number | null>(null)

const md = computed(() => (timeline.value ?? null) as unknown as {
  game?: string; matchId?: string | null; puuid?: string; map?: string | null
  killEvents?: { killerPuuid?: string; victimPuuid?: string; videoOffsetMs?: number | null }[]
} | null)
const me = computed(() => md.value?.puuid ?? '')
const offset = computed(() => (replay.value ? recordingToReplayOffset(md.value?.killEvents ?? [], replay.value) : null))
const canFollow = computed(() => offset.value != null)

async function load() {
  replay.value = null
  status.value = 'none'
  keptLine.value = null
  const id = md.value?.game === 'valorant' ? md.value?.matchId : null
  if (!id || !window.api?.valorantReplay) return
  const res = await window.api.valorantReplay.get(id).catch(() => null)
  if (!res || id !== md.value?.matchId) return
  status.value = res.status
  keptLine.value = rawKeptLine(res.rawKeptUntil)
  if (res.ok) replay.value = res.compact
}
watch(() => md.value?.matchId, load, { immediate: true })

const t = computed(() => (follow.value && canFollow.value ? currentTime.value * 1000 + (offset.value as number) : ownT.value))
// Replay rounds are 1-based (n = 1 is round 1); activeRoundNumber is 0-based.
const shownRound = computed(() => (activeRoundNumber.value == null ? null : activeRoundNumber.value + 1))
const round = computed<ReplayRound | null>(() => {
  const c = replay.value
  if (!c) return null
  if (follow.value && canFollow.value) return roundAt(c, t.value) ?? c.rounds.find((r) => r.n === shownRound.value) ?? null
  return c.rounds.find((r) => r.n === (pickedRound.value ?? shownRound.value ?? 1)) ?? c.rounds[0] ?? null
})
const window_ = computed(() => (round.value ? roundWindow(round.value) : { from: 0, to: 1 }))
const clock = computed(() => (round.value ? roundClock(round.value, t.value) : null))
const myTeam = computed(() => replay.value?.players.find((p) => p.puuid === me.value)?.team ?? 'Red')
const isAlly = (team: string | null) => team === myTeam.value
const ALLY = '#4fd1c5'
const ENEMY = '#ff5a5f'
const colour = (team: string | null) => (isAlly(team) ? ALLY : ENEMY)
const agentOf = (name: string) => replay.value?.players.find((p) => p.agent === name)

function pickRound(n: number) {
  follow.value = false
  pickedRound.value = n
  const r = replay.value?.rounds.find((x) => x.n === n)
  if (r) ownT.value = roundWindow(r).from
}
/** Open a pinned moment: stop following the video, show that round paused at the pin. */
function jumpTo(pin: ReplayPin) {
  follow.value = false
  playing.value = false
  pickedRound.value = pin.round
  ownT.value = pin.t
  activePin.value = pin.id
}
const labelFor = (p: ReplayPin) => pinLabel(p, replay.value?.rounds.find((r) => r.n === p.round))
/** The kill whose footage is open in the pop-out. */
const watching = ref<WatchMoment | null>(null)
function watchKill(kill: ReplayKill) {
  const moment = replay.value && round.value ? replayKillMoment(md.value?.matchId ?? replay.value.match_id, replay.value, round.value, kill, me.value) : null
  if (!moment) return
  // One thing plays at a time.
  playing.value = false
  videoEl.value?.pause()
  watching.value = moment
}
function togglePlay() {
  if (follow.value) { follow.value = false; ownT.value = t.value; pickedRound.value = round.value?.n ?? null }
  playing.value = !playing.value
}
function scrub(e: Event) {
  follow.value = false
  pickedRound.value = round.value?.n ?? null
  ownT.value = Number((e.target as HTMLInputElement).value)
}

// What happened recently, newest last.
const feed = computed(() => {
  const c = replay.value
  const r = round.value
  if (!c || !r) return []
  const now = t.value
  const go = r.buy_end_ms ?? r.start_ms ?? 0
  const when = (ms: number) => { const s = Math.max(0, Math.floor((ms - go) / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` }
  const name = (p: string | null) => (p === me.value ? 'You' : c.players.find((x) => x.puuid === p)?.agent ?? 'World')
  const team = (p: string | null) => c.players.find((x) => x.puuid === p)?.team ?? null
  const items: { t: number; text: string; colour: string; kill?: ReplayKill }[] = []
  for (const k of c.kills) if (k.t >= window_.value.from && k.t <= now) {
    items.push({ t: k.t, kill: k, colour: colour(team(k.killer)), text: `${when(k.t)}  ${name(k.killer)} killed ${name(k.victim)}${k.weapon ? ` · ${k.weapon}` : ''}${k.headshot ? ' · headshot' : ''}` })
  }
  const seen = new Map<string, number>()
  for (const u of c.utility) if (u.t0 >= window_.value.from && u.t0 <= now && u.ability && u.kind !== 'wall') {
    const key = `${u.agent}|${u.ability}`
    if ((seen.get(key) ?? -1e9) > u.t0 - 1500) continue
    seen.set(key, u.t0)
    const owner = agentOf(u.agent)
    items.push({ t: u.t0, colour: colour(owner?.team ?? null), text: `${when(u.t0)}  ${owner?.puuid === me.value ? 'You' : u.agent} · ${u.ability}` })
  }
  for (const e of c.effects) if (e.t0 >= window_.value.from && e.t0 <= now) {
    items.push({ t: e.t0, colour: '#f5f5f5', text: `${when(e.t0)}  ${name(e.target)} ${e.label}${e.source_agent ? ` by ${e.source_agent}${e.ability ? `'s ${e.ability}` : ''}` : ''}` })
  }
  if (r.plant_ms != null && r.plant_ms <= now) items.push({ t: r.plant_ms, colour: '#ffd23f', text: `${when(r.plant_ms)}  Spike planted` })
  if (r.defuse_ms != null && r.defuse_ms <= now) items.push({ t: r.defuse_ms, colour: '#ffd23f', text: `${when(r.defuse_ms)}  Spike defused` })
  return items.sort((a, b) => a.t - b.t).filter((i) => now - i.t < 10_000).slice(-7)
})

let raf = 0
let last = 0
function tick(ts: number) {
  if (playing.value && !follow.value && round.value) {
    const dt = last ? ts - last : 0
    ownT.value = Math.min(window_.value.to, ownT.value + dt * speed.value)
    if (ownT.value >= window_.value.to) playing.value = false
  }
  last = ts
  raf = window.requestAnimationFrame(tick)
}
onMounted(() => { raf = window.requestAnimationFrame(tick) })
onBeforeUnmount(() => window.cancelAnimationFrame(raf))
watch(replay, () => { if (replay.value && !canFollow.value) follow.value = false })
</script>

<template>
  <section v-if="replay" class="rv3" aria-label="2D replay of the round">
    <div class="rv3-head">
      <span class="uf-t3">2D replay · round {{ round?.n ?? '–' }}</span>
      <span v-if="clock" class="uf-t3 uf-num" :class="{ 'rv3-spike': clock.spike }">{{ clock.text }}{{ clock.defused ? ' · defused' : clock.spike ? ' · spike' : '' }}</span>
    </div>
    <div class="rv3-body">
      <ReplayCanvasV3 v-if="round" :replay="replay" :round="round" :t="t" :me="me" :map="md?.map" :pins="pins" :active-pin="activePin" :playing="playing" :clickable="round.start_ms != null" @kill="watchKill" />
      <ol class="rv3-feed">
        <li v-for="(i, k) in feed" :key="k" class="uf-t4" :style="{ color: i.colour }">
          <button v-if="i.kill && round?.start_ms != null" type="button" class="rv3-kill" :title="WATCH_LABEL" @click="watchKill(i.kill)">{{ i.text }}</button>
          <template v-else>{{ i.text }}</template>
        </li>
        <li v-if="!feed.length" class="uf-t4 rv3-muted">Kills, abilities and flashes show here as they happen.</li>
      </ol>
    </div>
    <div class="rv3-controls">
      <button type="button" class="uf-btn-secondary" @click="togglePlay">{{ playing ? 'Pause' : 'Play' }}</button>
      <select v-model.number="speed" class="uf-select is-inline" aria-label="Speed"><option :value="1">1×</option><option :value="2">2×</option><option :value="4">4×</option></select>
      <input type="range" class="uf-range rv3-scrub" :min="window_.from" :max="window_.to" :value="t" aria-label="Round time" @input="scrub">
      <select :value="round?.n" class="uf-select is-inline" aria-label="Round" @change="pickRound(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="r in replay.rounds" :key="r.n" :value="r.n">Round {{ r.n }}</option>
      </select>
      <label v-if="canFollow" class="uf-checkrow"><input v-model="follow" type="checkbox" class="uf-check"><span class="uf-t4">Follow video</span></label>
    </div>
    <p v-if="keptLine" class="uf-t4 rv3-muted" data-testid="replay-raw-kept">{{ keptLine }}</p>
    <div v-if="pins.length" class="rv3-pins" data-testid="replay-coach-pins">
      <span class="uf-label">Coach notes on the map · {{ pins.length }}</span>
      <ol class="rv3-pin-list">
        <li v-for="p in pins" :key="p.id">
          <button type="button" class="rv3-pin" :class="{ 'is-active': activePin === p.id }" :aria-label="`Show ${labelFor(p)} on the map`" @click="jumpTo(p)">
            <span class="uf-t4 uf-num rv3-pin-at">{{ labelFor(p) }}</span>
            <span class="uf-t3 rv3-pin-body">{{ p.body }}</span>
          </button>
        </li>
      </ol>
    </div>
    <MomentPlayerV3 :moment="watching" @close="watching = null" />
  </section>
  <p v-else-if="status === 'uploaded'" class="uf-t4 rv3-muted">The 2D replay of this match is being prepared.<template v-if="keptLine"> {{ keptLine }}</template></p>
</template>

<style scoped>
.rv3 { display: flex; flex-direction: column; gap: 10px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.rv3-head { display: flex; justify-content: space-between; align-items: baseline; }
.rv3-spike { color: #ffd23f; }
.rv3-body { display: grid; grid-template-columns: minmax(0, 560px) minmax(0, 1fr); gap: 16px; align-items: start; }
.rv3-feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.rv3-kill { padding: 0; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; text-decoration: underline; text-decoration-color: transparent; text-underline-offset: 3px; }
.rv3-kill:hover, .rv3-kill:focus-visible { text-decoration-color: currentColor; }
.rv3-controls { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
.rv3-scrub { flex: 1 1 200px; }
.rv3-muted { color: var(--uf-muted); }
.rv3-pins { display: flex; flex-direction: column; gap: 6px; padding-top: 10px; border-top: 1px solid var(--uf-line); }
.rv3-pin-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
.rv3-pin { display: flex; gap: 12px; align-items: baseline; width: 100%; text-align: left; background: none; border: 0; padding: 8px 10px; border-radius: 4px; color: inherit; cursor: pointer; }
.rv3-pin:hover, .rv3-pin.is-active { background: var(--uf-raised); }
.rv3-pin-at { color: #ffd23f; white-space: nowrap; }
.rv3-pin-body { color: var(--uf-bone); overflow-wrap: anywhere; }
@media (max-width: 900px) { .rv3-body { grid-template-columns: 1fr; } }
</style>
