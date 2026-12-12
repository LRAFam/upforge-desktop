#!/usr/bin/env node
// Re-adds clip MP4s that are on disk but missing from an account's clips.json
// (dropped by the old 200-clip cap), and regenerates their thumbnails.
//
//   node scripts/restore-orphaned-clips.mjs <userDir> [--apply] [--ffmpeg <path>]
//
// Dry run by default. Close UpForge before --apply: the app holds the catalogue
// in memory and overwrites clips.json on its next save.
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { execFileSync, spawnSync } from 'child_process'

const args = process.argv.slice(2)
const userDir = args.find(a => !a.startsWith('--'))
const apply = args.includes('--apply')
const ffmpegIdx = args.indexOf('--ffmpeg')
const ffmpeg = ffmpegIdx >= 0 ? args[ffmpegIdx + 1]
  : path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'UpForge', 'resources', 'ffmpeg', 'ffmpeg.exe')
if (!userDir) { console.error('usage: restore-orphaned-clips.mjs <userDir> [--apply] [--ffmpeg <path>]'); process.exit(1) }

const NEIGHBOUR_MS = 10 * 60_000 // clips from one match are saved in one batch
const MATCH_MAX_MS = 90 * 60_000 // clips are cut within ~90 min of the match ending

const clipsJson = path.join(userDir, 'clips.json')
const clipsDir = path.join(userDir, 'clips')
const catalogue = JSON.parse(fs.readFileSync(clipsJson, 'utf-8'))
const knownFiles = new Set(catalogue.map(c => path.basename(c.path).toLowerCase()))

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf-8')) } catch { return null }
}
const appData = path.dirname(path.dirname(userDir))
const userId = Number(path.basename(userDir))

// Every place the app remembers a finished match: { endMs, map, agent, matchId, game, gameMode }.
const matches = []
for (const name of ['recordings.json', 'recordings.json.bak-pre-split']) {
  const raw = readJson(path.join(userDir, name))
  for (const r of (Array.isArray(raw) ? raw : raw?.recordings ?? [])) {
    if (!r.recordedAt) continue
    matches.push({ endMs: r.recordedAt, map: r.map ?? null, agent: r.agent ?? null, matchId: r.matchId ?? r.timeline?.matchId ?? null, game: r.game ?? null, gameMode: r.gameMode ?? null })
  }
}
for (const j of readJson(path.join(userDir, 'post-match-jobs.json'))?.jobs ?? []) {
  if (j.createdAt) matches.push({ endMs: j.createdAt, map: j.map ?? null, agent: j.agent ?? null, matchId: null, game: j.game ?? null, gameMode: null })
}
for (const s of readJson(path.join(appData, 'recording-sessions.json')) ?? []) {
  if (!s.endedAt || !String(s.outputPath ?? '').includes(`/users/${userId}/`)) continue
  matches.push({ endMs: s.endedAt, map: s.match?.map ?? null, agent: s.match?.agent ?? null, matchId: s.match?.matchId ?? null, game: s.game ?? null, gameMode: s.match?.gameMode ?? null })
}
const ranked = readJson(path.join(appData, 'valorant-ranked-games.json'))
if (ranked?.userId === userId) {
  // Start time only: assume a ~40 min game. Gives the match id, not map/agent.
  for (const g of ranked.games ?? []) matches.push({ endMs: g.startTime + 40 * 60_000, map: null, agent: null, matchId: g.matchId, game: 'valorant', gameMode: 'COMPETITIVE', weak: true })
}

const orphans = fs.readdirSync(clipsDir)
  .filter(f => f.toLowerCase().endsWith('.mp4') && !knownFiles.has(f.toLowerCase()))
  .map(f => {
    const full = path.join(clipsDir, f)
    const st = fs.statSync(full)
    return { file: f, full, mtime: st.mtimeMs, size: st.size }
  })
  .filter(o => o.size > 0)

function durationSeconds(file) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf-8' })
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr ?? '')
  return m ? Math.round((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 10) / 10 : null
}

function context(mtime) {
  let best = null
  for (const c of catalogue) {
    const d = Math.abs(c.savedAt - mtime)
    if (d <= NEIGHBOUR_MS && (!best || d < best.d)) best = { d, src: 'neighbour', c }
  }
  if (best) return { source: 'neighbour', map: best.c.map, agent: best.c.agent, matchId: best.c.matchId, game: best.c.game, gameMode: best.c.gameMode, analysisJobId: best.c.analysisJobId ?? null }
  // Clips are cut after the match ends: take the latest match that ended shortly before.
  let rec = null
  for (const r of matches) {
    const d = mtime - r.endMs
    const max = r.weak ? 60 * 60_000 : MATCH_MAX_MS
    if (d >= -5 * 60_000 && d <= max && (!rec || r.endMs > rec.endMs || (r.endMs === rec.endMs && rec.weak))) rec = r
  }
  if (rec) {
    // Fill gaps (e.g. ranked list has the id, a recording has the map) from matches ending within 5 min.
    for (const r of matches) {
      if (r === rec || Math.abs(r.endMs - rec.endMs) > 5 * 60_000) continue
      rec = { ...rec, map: rec.map ?? r.map, agent: rec.agent ?? r.agent, matchId: rec.matchId ?? r.matchId, game: rec.game ?? r.game, gameMode: rec.gameMode ?? r.gameMode }
    }
    return { source: 'recording', map: rec.map, agent: rec.agent, matchId: rec.matchId, game: rec.game, gameMode: rec.gameMode, analysisJobId: null }
  }
  return { source: 'none', map: null, agent: null, matchId: null, game: null, gameMode: null, analysisJobId: null }
}

const restored = []
const tally = { neighbour: 0, recording: 0, none: 0 }
let bytes = 0
for (const o of orphans) {
  const ctx = context(o.mtime)
  tally[ctx.source]++
  bytes += o.size
  const id = path.basename(o.file, path.extname(o.file))
  restored.push({ o, id, ctx })
}

console.log(`${userDir}`)
console.log(`  catalogue: ${catalogue.length}, orphaned files: ${orphans.length} (${(bytes / 1e9).toFixed(1)} GB)`)
console.log(`  match context from neighbouring clip: ${tally.neighbour}, from recording: ${tally.recording}, unknown: ${tally.none}`)
if (!apply) { console.log('  dry run: nothing written. Re-run with --apply (UpForge closed).'); process.exit(0) }

const backup = `${clipsJson}.bak-pre-restore-${Date.now()}`
fs.copyFileSync(clipsJson, backup)
console.log(`  backup: ${backup}`)

const usedIds = new Set(catalogue.map(c => c.id))
const records = []
let thumbs = 0
restored.forEach(({ o, id, ctx }, i) => {
  const clipId = usedIds.has(id) ? randomUUID() : id
  usedIds.add(clipId)
  const dur = durationSeconds(o.full) ?? 0
  const thumbPath = path.join(clipsDir, `${id}_thumb.jpg`)
  if (!fs.existsSync(thumbPath)) {
    const ss = String(Math.max(0, Math.min(dur / 2, 3)))
    try {
      execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-ss', ss, '-i', o.full, '-map', '0:v:0', '-vframes', '1', '-q:v', '3', thumbPath], { stdio: 'ignore', timeout: 30_000 })
    } catch { /* keep clip without thumbnail */ }
  }
  const hasThumb = fs.existsSync(thumbPath)
  if (hasThumb) thumbs++
  records.push({
    id: clipId, path: o.full, thumbPath: hasThumb ? thumbPath : null,
    trigger: 'kill', map: ctx.map, agent: ctx.agent, durationSeconds: dur,
    round: null, momentOffsetMs: null, clipStartMs: null, clipEvents: null, killCount: null,
    title: null, savedAt: Math.round(o.mtime), analysisJobId: ctx.analysisJobId,
    matchId: ctx.matchId, game: ctx.game, gameMode: ctx.gameMode, weapon: null, abilitySlot: null,
    uploadStatus: 'local', apiClipId: null, shareToken: null, analysisStatus: 'none',
    verdict: null, suggestion: null, coachingTags: [], overallScore: null, published: false, favorited: false,
  })
  if ((i + 1) % 100 === 0) console.log(`  processed ${i + 1}/${restored.length}`)
})

const merged = [...catalogue, ...records].sort((a, b) => b.savedAt - a.savedAt)
fs.writeFileSync(`${clipsJson}.tmp`, JSON.stringify(merged, null, 2))
fs.renameSync(`${clipsJson}.tmp`, clipsJson)
console.log(`  restored ${records.length} clips (${thumbs} thumbnails). Catalogue now ${merged.length}.`)
