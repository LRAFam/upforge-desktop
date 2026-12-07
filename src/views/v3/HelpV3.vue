<script setup lang="ts">
/**
 * In-app Help: how UpForge works (record → match report → analyse → practise) with a link into the
 * app for each step, then the help pages that live on the web, each marked as opening in the browser.
 */
import { useRouter } from 'vue-router'
import { HELP_LINKS, HELP_STEPS } from '../../components/v3/help/help-content'
import { openHelp } from '../../lib/help-links'
import { formatNoteDate, notesBetween, openWhatsNew, whatsNewMediaUrl, type HighlightRelease } from '../../lib/whats-new'

const router = useRouter()
function go(to: string): void { router.push(to).catch(() => {}) }
/** Every release up to this build, newest first. Minor ones only ever show here; "Open" replays a highlight. */
const releases = notesBetween(null, __APP_VERSION__)
function areas(r: HighlightRelease): string {
  return [...r.highlights.map(h => h.label), ...r.also.map(a => a.area)].join(', ')
}
function replay(r: HighlightRelease): void { openWhatsNew({ release: r, extra: [] }) }
</script>

<template>
  <div class="help3">
    <header class="help3-head">
      <h1 class="uf-d2" style="margin: 0">How UpForge works</h1>
      <p class="uf-t2" style="margin: 0">Four steps, after every session.</p>
    </header>

    <ol class="help3-steps" aria-label="How UpForge works">
      <li v-for="(s, i) in HELP_STEPS" :key="s.title" class="help3-step">
        <span class="uf-d3 help3-n" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</span>
        <span class="help3-text">
          <span class="uf-t3">{{ s.title }}</span>
          <span class="uf-t4">{{ s.text }}</span>
          <button type="button" class="uf-link help3-go" @click="go(s.action.to)">{{ s.action.label }} →</button>
        </span>
      </li>
    </ol>

    <section v-if="releases.length" class="help3-new" aria-labelledby="help3-new-h">
      <h2 id="help3-new-h" class="uf-d2" style="margin: 0">What's new</h2>
      <ul class="help3-rel">
        <li v-for="r in releases" :key="r.version" :class="{ 'is-big': r.kind === 'highlight' }">
          <span class="uf-t4 help3-rel-v"><span class="uf-num">{{ r.version }}</span> · {{ formatNoteDate(r.date) }}</span>
          <template v-if="r.kind === 'highlight'">
            <img v-if="whatsNewMediaUrl(r.hero)" class="help3-rel-thumb" :src="whatsNewMediaUrl(r.hero)" alt="">
            <span class="help3-rel-text">
              <span class="uf-t3">{{ r.headline }}</span>
              <span class="uf-t4">{{ areas(r) }}</span>
            </span>
            <button type="button" class="uf-link help3-rel-open" :aria-label="`Open what's new in ${r.version}`" @click="replay(r)">Open</button>
          </template>
          <span v-else class="help3-rel-sum">{{ r.summary }}</span>
        </li>
      </ul>
      <p class="uf-t4" style="margin: 0">Small updates don't pop up. They only appear here.</p>
    </section>

    <section class="help3-web" aria-labelledby="help3-web-h">
      <p id="help3-web-h" class="uf-label">More help · opens in your browser</p>
      <ul class="help3-links">
        <li v-for="l in HELP_LINKS" :key="l.url">
          <button type="button" class="uf-link" :aria-label="`${l.label} (opens in your browser)`" @click="openHelp(l.url)">{{ l.label }} ↗</button>
          <span class="uf-t4">{{ l.note }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.help3 { height: 100%; overflow-y: auto; padding: 26px 40px 32px; display: flex; flex-direction: column; gap: 28px; background: var(--uf-bg); }
.help3-head { display: flex; flex-direction: column; gap: 8px; }
.help3-steps { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; max-width: 720px; }
.help3-step { display: flex; gap: 20px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.help3-n { color: var(--uf-faint); flex: none; width: 36px; }
.help3-text { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.help3-go { margin-top: 4px; }
.help3-new { max-width: 880px; display: flex; flex-direction: column; gap: 14px; }
.help3-rel { margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--uf-line); }
.help3-rel li { display: flex; gap: 24px; align-items: baseline; padding: 16px 0; border-bottom: 1px solid var(--uf-line); }
.help3-rel li.is-big { align-items: center; }
.help3-rel-v { width: 130px; flex: none; }
.help3-rel-thumb { width: 120px; height: 68px; object-fit: cover; flex: none; border: 1px solid var(--uf-line); }
.help3-rel-text { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.help3-rel-open { margin-left: auto; font-size: 14px; color: var(--uf-bone); }
.help3-rel-sum { font: 400 15px/1.45 var(--uf-body); color: var(--uf-bone); }
.help3-web { display: flex; flex-direction: column; gap: 10px; max-width: 720px; }
.help3-web p { margin: 0; }
.help3-links { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
.help3-links li { display: flex; gap: 14px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--uf-line); }
</style>
