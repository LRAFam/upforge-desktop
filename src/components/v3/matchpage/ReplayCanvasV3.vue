<script setup lang="ts">
/**
 * One instant of a match's 2D replay on the minimap: players and where they look, abilities, the spike and
 * coach pins. The parent owns the clock; this only draws. Used by the match page and "Watch this moment".
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { getMapMinimap } from '../../../lib/valorant'
import {
  ABILITY_ICON, AGENT_ICON, SPIKE_ICON, deathMarks, deathTime, markNear, playerAt, roundWindow, spikeAt, toUv, utilityAt, utilityVisible, yawToUv,
  type CompactReplay, type ReplayKill, type ReplayRound,
} from '../../../lib/replay-viewer'
import { drawPins, pinsAt, type ReplayPin } from '../../../lib/replay-pins'

const props = withDefaults(defineProps<{
  replay: CompactReplay
  round: ReplayRound
  /** Replay ms. */
  t: number
  me: string
  map?: string | null
  pins?: ReplayPin[]
  /** The pin the player opened: outlined, and kept on the map while paused. */
  activePin?: number | null
  playing?: boolean
  /** The crosses can be clicked to watch that kill (`kill` event). */
  clickable?: boolean
}>(), { map: null, pins: () => [], activePin: null, playing: false, clickable: false })
const emit = defineEmits<{ kill: [kill: ReplayKill] }>()

/** The cross under the pointer, if any. */
function killUnder(e: MouseEvent): ReplayKill | null {
  const box = canvas.value?.getBoundingClientRect()
  if (!props.clickable || !box?.width) return null
  const marks = deathMarks(props.replay, props.round, props.t)
  return markNear(marks, (e.clientX - box.left) / box.width, (e.clientY - box.top) / box.height)?.kill ?? null
}
const overKill = ref(false)
function onMove(e: MouseEvent) { overKill.value = killUnder(e) != null }
function onClick(e: MouseEvent) {
  const kill = killUnder(e)
  if (kill) emit('kill', kill)
}

const canvas = ref<HTMLCanvasElement | null>(null)
const colour = (team: string | null) => (team === (props.replay.players.find((p) => p.puuid === props.me)?.team ?? 'Red') ? '#4fd1c5' : '#ff5a5f')
const agentOf = (name: string) => props.replay.players.find((p) => p.agent === name)

const images = new Map<string, HTMLImageElement>()
function img(url: string): HTMLImageElement | null {
  let im = images.get(url)
  if (!im) {
    im = new Image()
    im.crossOrigin = 'anonymous'
    im.src = url
    im.onload = () => draw()
    images.set(url, im)
  }
  return im.complete && im.naturalWidth ? im : null
}
const tinted = new Map<string, HTMLCanvasElement>()
function tintedIcon(url: string, colourHex: string, size: number): HTMLCanvasElement | null {
  const key = `${url}|${colourHex}|${size}`
  const hit = tinted.get(key)
  if (hit) return hit
  const im = img(url)
  if (!im) return null
  const c = document.createElement('canvas')
  c.width = c.height = size
  const x = c.getContext('2d')!
  x.drawImage(im, 0, 0, size, size)
  x.globalCompositeOperation = 'source-in'
  x.fillStyle = colourHex
  x.fillRect(0, 0, size, size)
  tinted.set(key, c)
  return c
}

function draw() {
  const cv = canvas.value
  const { replay: c, round: r, t: now, me } = props
  if (!cv) return
  const ctx = cv.getContext('2d')
  if (!ctx) return
  const S = cv.width
  const P = (x: number, y: number) => { const p = toUv(c, x, y); return [p.u * S, p.v * S] as const }
  const cmPx = Math.abs(c.minimap.xMultiplier) * S
  ctx.clearRect(0, 0, S, S)
  ctx.fillStyle = '#0e0e12'
  ctx.fillRect(0, 0, S, S)
  const map = img(getMapMinimap(props.map ?? c.map))
  if (map) { ctx.globalAlpha = 0.6; ctx.drawImage(map, 0, 0, S, S); ctx.globalAlpha = 1 }

  const live = c.utility.filter((u) => utilityVisible(u, now) && u.t0 >= roundWindow(r).from - 3000)
  for (const u of live) {
    const at = utilityAt(u, now)
    if (!at) continue
    const [x, y] = P(at.x, at.y)
    const col = colour(agentOf(u.agent)?.team ?? null)
    if (u.kind === 'smoke') {
      const rr = 410 * cmPx
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(205,205,215,0.55)'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke()
    } else if (u.kind === 'slow') {
      const rr = 450 * cmPx
      ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2)
      ctx.fillStyle = 'rgba(90,220,255,0.18)'; ctx.fill()
    } else if (u.kind === 'wall') {
      ctx.fillStyle = col; ctx.fillRect(x - 3, y - 3, 6, 6)
    }
  }
  for (const u of live) {
    if (u.kind === 'wall' || u.kind === 'slow' || !u.slot) continue
    const at = utilityAt(u, now)
    const owner = agentOf(u.agent)
    if (!at || !owner?.agent_id) continue
    const [x, y] = P(at.x, at.y)
    const col = colour(owner.team)
    if (u.track?.length) {
      ctx.beginPath()
      u.track.filter((p) => p[0] <= now && p[0] > now - 1500).forEach((p, i) => { const [a, b] = P(p[1], p[2]); if (i) ctx.lineTo(a, b); else ctx.moveTo(a, b) })
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke()
    }
    ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2); ctx.fillStyle = 'rgba(20,20,26,0.9)'; ctx.fill()
    const ic = tintedIcon(ABILITY_ICON(owner.agent_id, u.slot), col, 18)
    if (ic) ctx.drawImage(ic, x - 9, y - 9)
  }

  const spike = spikeAt(c, r, now)
  for (const p of c.players) {
    const died = deathTime(c, p.puuid, r)
    const dead = died != null && now >= died
    const s = playerAt(c, p.puuid, dead ? (died as number) : now)
    if (!s) continue
    const [x, y] = P(s.x, s.y)
    const col = colour(p.team)
    if (dead) {
      ctx.strokeStyle = '#e64545'; ctx.lineWidth = 3
      ctx.beginPath(); ctx.moveTo(x - 7, y - 7); ctx.lineTo(x + 7, y + 7); ctx.moveTo(x + 7, y - 7); ctx.lineTo(x - 7, y + 7); ctx.stroke()
      continue
    }
    const d = yawToUv(c, s.yaw)
    ctx.beginPath()
    ctx.moveTo(x + d.du * 30, y + d.dv * 30)
    ctx.lineTo(x + d.du * 16 - d.dv * 7, y + d.dv * 16 + d.du * 7)
    ctx.lineTo(x + d.du * 16 + d.dv * 7, y + d.dv * 16 - d.du * 7)
    ctx.closePath(); ctx.fillStyle = col; ctx.fill()
    const fx = c.effects.find((e) => e.target === p.puuid && e.t0 <= now && e.t1 >= now)
    if (fx) {
      ctx.beginPath(); ctx.arc(x, y, 22, 0, Math.PI * 2); ctx.lineWidth = 4; ctx.strokeStyle = '#f5f5f5'; ctx.stroke()
      ctx.fillStyle = '#f5f5f5'; ctx.font = '600 11px system-ui'; ctx.textAlign = 'center'; ctx.fillText(fx.label.toUpperCase(), x, y + 34)
    }
    ctx.beginPath(); ctx.arc(x, y, 17, 0, Math.PI * 2)
    ctx.fillStyle = p.puuid === me ? '#ffd23f' : col; ctx.fill()
    const portrait = p.agent_id ? img(AGENT_ICON(p.agent_id)) : null
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, 14, 0, Math.PI * 2); ctx.clip()
    ctx.fillStyle = '#19191e'; ctx.fillRect(x - 14, y - 14, 28, 28)
    if (portrait) ctx.drawImage(portrait, x - 14, y - 14, 28, 28)
    ctx.restore()
    if (p.puuid === me) { ctx.fillStyle = '#ffd23f'; ctx.font = '700 11px system-ui'; ctx.textAlign = 'center'; ctx.fillText('YOU', x, y - 22) }
    if (spike?.state === 'carried' && spike.carrier === p.puuid) {
      const ic = tintedIcon(SPIKE_ICON, '#ff5a5f', 14)
      ctx.beginPath(); ctx.arc(x + 15, y + 13, 9, 0, Math.PI * 2); ctx.fillStyle = '#14141a'; ctx.fill()
      if (ic) ctx.drawImage(ic, x + 8, y + 6)
    }
  }
  if (spike && spike.state !== 'carried') {
    const [x, y] = P(spike.x, spike.y)
    const col = spike.state === 'defused' ? '#999999' : '#ff5a5f'
    if (spike.state === 'planted' && Math.floor(now / 500) % 2 === 0) {
      ctx.beginPath(); ctx.arc(x, y, 26, 0, Math.PI * 2); ctx.lineWidth = 3; ctx.strokeStyle = col; ctx.stroke()
    }
    ctx.beginPath(); ctx.arc(x, y, 15, 0, Math.PI * 2); ctx.fillStyle = '#14141a'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = col; ctx.stroke()
    const ic = tintedIcon(SPIKE_ICON, col, 22)
    if (ic) ctx.drawImage(ic, x - 11, y - 11)
  }
  const shown = pinsAt(props.pins, r.n, now)
  const open = props.activePin != null && !props.playing ? props.pins.find((p) => p.id === props.activePin && p.round === r.n) : null
  if (open && !shown.includes(open)) shown.push(open)
  drawPins(ctx, S, shown, props.activePin)
}

let raf = 0
function tick() { draw(); raf = requestAnimationFrame(tick) }
onMounted(() => { raf = requestAnimationFrame(tick) })
onBeforeUnmount(() => cancelAnimationFrame(raf))
</script>

<template>
  <canvas ref="canvas" width="640" height="640" class="rc3" :class="{ 'is-kill': overKill }" role="img" :aria-label="`Map at this moment of round ${round.n}`" @mousemove="onMove" @mouseleave="overKill = false" @click="onClick" />
</template>

<style scoped>
.rc3 { display: block; width: 100%; aspect-ratio: 1; border-radius: 6px; background: #0e0e12; }
.rc3.is-kill { cursor: pointer; }
</style>
