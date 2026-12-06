<script setup lang="ts">
/**
 * In-app Help: how UpForge works (record → match report → analyse → practise) with a link into the
 * app for each step, then the help pages that live on the web, each marked as opening in the browser.
 */
import { useRouter } from 'vue-router'
import { HELP_LINKS, HELP_STEPS } from '../../components/v3/help/help-content'
import { openHelp } from '../../lib/help-links'
import { notesBetween, openWhatsNew } from '../../lib/whats-new'

const router = useRouter()
function go(to: string): void { router.push(to).catch(() => {}) }
/** Recent release notes up to this build, newest first (the same panel shown after an update). */
const recentNotes = notesBetween(null, __APP_VERSION__)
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

    <section v-if="recentNotes.length" class="help3-new" aria-label="What's new">
      <button type="button" class="uf-link" @click="openWhatsNew(recentNotes)">What's new in {{ recentNotes[0].version }} →</button>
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
.help3-new { max-width: 720px; }
.help3-web { display: flex; flex-direction: column; gap: 10px; max-width: 720px; }
.help3-web p { margin: 0; }
.help3-links { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; }
.help3-links li { display: flex; gap: 14px; align-items: baseline; padding: 8px 0; border-top: 1px solid var(--uf-line); }
</style>
