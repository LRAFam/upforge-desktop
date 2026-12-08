<script setup lang="ts">
/**
 * "What's new" takeover for a highlight release (first launch after the update, or replayed from Help).
 * Intro (hero art + version) → one screen per highlight (media left, copy right, action routes into the
 * app) → "Also in X" (hairline rows). Story-style segments on top: the current one fills over ~7 s and
 * then moves on; hovering the copy or keyboard focus on a control pauses it. Skip always visible,
 * Esc closes, ←/→ step. Reduced motion: no pan/zoom, no auto-advance, no autoplaying video.
 * Sits under the 44px title bar so window controls and dragging still work.
 *
 * "Your patch" releases (a highlight declares `personal`): no intro; each highlight leads with the player's
 * own number, one sentence, one muted line, one red action that closes the takeover onto the exact row
 * (whats-new-landing.ts), and the real proof on the right. No data → muted fact + faded sample, labelled.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { formatNoteDate, isPersonalRelease, personalScreen, whatsNewMediaUrl, type PersonalScreen, type Takeover } from '../../../lib/whats-new'
import { landingRoute, setLanding } from '../../../lib/whats-new-landing'
import { useWhatsNewPersonal } from '../../../composables/useWhatsNewPersonal'

const props = defineProps<{ takeover: Takeover }>()
const emit = defineEmits<{ close: [] }>()
const router = useRouter()

/** How long one screen stays before moving on (seconds). Matches the segment fill animation. */
const STEP_SECONDS = 7
const reducedMotion = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const release = computed(() => props.takeover.release)
const highlights = computed(() => release.value.highlights)
const alsoRows = computed(() => [...release.value.also, ...props.takeover.extra])
/** "Your patch": no intro, and the Also screen only for other skipped versions (this one's fixes sit in the footer). */
const personal = isPersonalRelease(props.takeover.release)
const hasIntro = !personal
const hasAlso = computed(() => !personal || props.takeover.extra.length > 0)
const total = computed(() => highlights.value.length + (hasIntro ? 1 : 0) + (hasAlso.value ? 1 : 0))
const step = ref(0)
const isIntro = computed(() => hasIntro && step.value === 0)
const isAlso = computed(() => hasAlso.value && step.value === total.value - 1)
const feature = computed(() => (!isIntro.value && !isAlso.value ? highlights.value[step.value - (hasIntro ? 1 : 0)] ?? null : null))
const isLastFeature = computed(() => !hasAlso.value && step.value === total.value - 1)

const you = useWhatsNewPersonal(personal)
/** A "your patch" screen has a number, a list and an action to read: it stays a little longer. */
const stepSeconds = personal ? 10 : STEP_SECONDS
/** The personal screen for the current highlight; null for a plain highlight (old layout). */
const screen = computed<PersonalScreen | null>(() => {
  const p = feature.value?.personal
  if (!p) return null
  return personalScreen(p, you.settled.value ? you.inputs.value : null, you.mapLabel)
})
/** Still loading the player's numbers (at most PERSONAL_WAIT_MS): the number slot waits instead of flashing the fallback. */
const loadingYou = computed(() => !!feature.value?.personal && !you.settled.value)
const youIndex = computed(() => step.value - (hasIntro ? 1 : 0) + 1)
/** This release's own fixes, in one footer line on the last "your patch" screen. */
const alsoLine = computed(() => release.value.also.map(a => a.text).join(' '))
const clipVideo = computed(() => (reducedMotion ? undefined : whatsNewMediaUrl(feature.value?.media.video)))
const heroUrl = computed(() => whatsNewMediaUrl(release.value.hero))
const featureImage = computed(() => whatsNewMediaUrl(feature.value?.media.image))
const featureVideo = computed(() => (reducedMotion ? undefined : whatsNewMediaUrl(feature.value?.media.video)))
const introMeta = computed(() => {
  const n = highlights.value.length
  return `${n} highlight${n === 1 ? '' : 's'} · about ${Math.ceil((total.value * STEP_SECONDS) / 10) * 10} seconds`
})

const hovering = ref(false)
const focusing = ref(false)
const paused = computed(() => hovering.value || focusing.value)

function go(i: number): void { step.value = Math.max(0, Math.min(total.value - 1, i)) }
function next(): void { go(step.value + 1) }
function back(): void { go(step.value - 1) }
function close(): void { emit('close') }
function act(route: string): void {
  router.push(route).catch(() => {})
  close()
}
/** The red action on a "your patch" screen: close onto the exact thing. */
function land(sc: PersonalScreen): void {
  setLanding(sc.land)
  router.push(landingRoute(sc.land)).catch(() => {})
  close()
}
/** The current segment finished filling: move on (never past the last screen, never closes by itself). */
function onFillEnd(): void { if (!isAlso.value && !isLastFeature.value) next() }

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() }
  else if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); next() }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); back() }
}
function onFocusIn(e: FocusEvent): void {
  const t = e.target as HTMLElement | null
  focusing.value = !!t && t !== root.value && t.matches(':focus-visible')
}
function onFocusOut(): void { focusing.value = false }

const root = ref<HTMLElement | null>(null)
let restoreFocus: HTMLElement | null = null
onMounted(async () => {
  restoreFocus = document.activeElement as HTMLElement | null
  window.addEventListener('keydown', onKey, true)
  await nextTick()
  root.value?.focus()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, true)
  restoreFocus?.focus?.()
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      class="ui-v3 wn"
      :class="{ 'wn-still': reducedMotion }"
      role="dialog"
      aria-modal="true"
      :aria-label="`What's new in ${release.version}`"
      tabindex="-1"
      @focusin="onFocusIn"
      @focusout="onFocusOut"
    >
      <div class="wn-segs">
        <button
          v-for="i in total"
          :key="i"
          type="button"
          class="wn-seg"
          :aria-label="`Go to part ${i} of ${total}`"
          :aria-current="i - 1 === step ? 'step' : undefined"
          @click="go(i - 1)"
        >
          <span class="wn-seg-track">
            <span v-if="i - 1 < step" class="wn-seg-done" />
            <span
              v-else-if="i - 1 === step"
              :key="`fill-${step}`"
              class="wn-seg-fill"
              :style="{ animationDuration: `${stepSeconds}s`, animationPlayState: paused ? 'paused' : 'running' }"
              @animationend="onFillEnd"
            />
          </span>
        </button>
      </div>
      <button type="button" class="wn-ghost wn-skip" @click="close">Skip</button>

      <!-- Intro -->
      <div v-if="isIntro" class="wn-screen">
        <img v-if="heroUrl" class="wn-hero wn-art" :src="heroUrl" alt="">
        <div class="wn-hero-scrim" />
        <div class="wn-hero-line" />
        <div class="wn-intro" @mouseenter="hovering = true" @mouseleave="hovering = false">
          <p class="wn-meta wn-in">Patch highlights · {{ formatNoteDate(release.date, true) }}</p>
          <h1 class="wn-version wn-in wn-in2">{{ release.version }}</h1>
          <p class="wn-headline wn-in wn-in3">{{ release.headline }}</p>
          <div class="wn-row wn-in wn-in3">
            <button type="button" class="wn-btn wn-btn-lg" @click="next"><span>See what's new</span></button>
            <span class="uf-t4">{{ introMeta }}</span>
          </div>
        </div>
      </div>

      <!-- One highlight, "your patch": the player's number, one sentence, one action, the proof -->
      <div v-else-if="feature && feature.personal" :key="`p-${step}`" class="wn-screen wn-you">
        <p class="wn-you-top uf-t4">What's new in {{ release.version }} · your patch</p>
        <div class="wn-you-grid">
          <div class="wn-you-say" :aria-busy="loadingYou" @mouseenter="hovering = true" @mouseleave="hovering = false">
            <p class="wn-you-label wn-in">{{ youIndex }} of {{ highlights.length }} · {{ feature.label }}</p>
            <template v-if="screen && !loadingYou">
              <p class="wn-you-num wn-in wn-in2" :class="{ 'is-muted': !screen.own }">{{ screen.number }}<span v-if="screen.of" class="wn-you-of"> {{ screen.of }}</span></p>
              <p class="wn-you-t1 wn-in wn-in2">{{ screen.sentence }}</p>
              <p class="wn-you-t2 wn-in wn-in3">{{ screen.muted }}</p>
              <div class="wn-row wn-in wn-in3">
                <button type="button" class="wn-btn" @click="land(screen)"><span>{{ screen.action }}</span></button>
                <button type="button" class="wn-ghost" @click="isLastFeature ? close() : next()">{{ isLastFeature ? 'Done' : 'Next' }}</button>
              </div>
            </template>
            <template v-else>
              <p class="wn-you-num is-muted wn-you-wait" aria-hidden="true">&nbsp;</p>
              <p class="wn-you-t2">Checking your matches…</p>
            </template>
          </div>

          <div v-if="screen && !loadingYou" class="wn-you-proof wn-pan">
            <div :class="{ 'wn-sample': screen.sample }" :aria-hidden="screen.sample ? 'true' : undefined">
              <!-- Rounds list (the real FocusMomentsList rows, read-only) -->
              <template v-if="screen.proof.kind === 'rounds'">
                <div class="wn-p-head"><span class="uf-t3">{{ screen.proof.heading }}</span><span v-if="screen.proof.more" class="uf-t4">+ {{ screen.proof.more }} more</span></div>
                <div v-for="(g, gi) in screen.proof.groups" :key="gi">
                  <p class="uf-t4 wn-p-match">{{ g.line }}</p>
                  <ul class="wn-p-rows">
                    <li v-for="(r, ri) in g.rows" :key="ri" class="wn-p-row" :class="{ 'is-first': gi === 0 && ri === 0 }">
                      <span class="uf-t3">{{ r.label }}</span>
                      <span class="wn-p-acts uf-t4"><span v-for="a in r.acts" :key="a">{{ a }}</span></span>
                    </li>
                  </ul>
                </div>
              </template>

              <!-- Clutch strip + unlock meter -->
              <template v-else-if="screen.proof.kind === 'clutch'">
                <p class="wn-you-label">Last {{ screen.proof.strip.length }} ranked · oldest to newest</p>
                <div class="wn-strip" :style="{ gridTemplateColumns: `repeat(${Math.max(screen.proof.strip.length, 1)}, minmax(0, 1fr))` }">
                  <div v-for="m in screen.proof.strip" :key="m.key" class="wn-strip-cell">
                    <span class="uf-t4 wn-strip-map">{{ m.map || '·' }}</span>
                    <span class="wn-dots" :aria-label="`${m.won} won, ${m.lost} lost`"><i v-for="k in m.won" :key="`w${k}`" class="wn-dot is-won" /><i v-for="k in m.lost" :key="`l${k}`" class="wn-dot is-lost" /></span>
                  </div>
                </div>
                <p class="uf-t4 wn-legend"><span><i class="wn-dot is-won" /> won</span><span><i class="wn-dot is-lost" /> lost</span></p>
                <div class="wn-meter" role="img" :aria-label="`${screen.proof.have} of ${screen.proof.need} clutches`">
                  <i v-for="k in screen.proof.need" :key="k" :class="{ 'is-on': k <= screen.proof.have }" />
                </div>
                <p class="uf-t4">{{ screen.proof.have >= screen.proof.need ? `${screen.proof.need} of ${screen.proof.need}: unlocked` : `${screen.proof.have} of ${screen.proof.need} clutches to unlock` }}</p>
                <ul v-if="screen.proof.rows.length" class="wn-p-rows wn-p-clutch">
                  <li v-for="(r, ri) in screen.proof.rows" :key="ri" class="wn-p-row">
                    <span class="uf-t3">{{ r.label }}</span><span class="uf-t4">{{ r.line }}</span>
                  </li>
                </ul>
              </template>

              <!-- The drill, a real trainer capture -->
              <figure v-else class="wn-clip">
                <video v-if="clipVideo" :src="clipVideo" :poster="featureImage" muted loop autoplay playsinline aria-label="Stay Tradable in the trainer" />
                <img v-else-if="featureImage" :src="featureImage" alt="Stay Tradable in the trainer">
                <figcaption class="uf-t4">Real trainer capture</figcaption>
              </figure>
            </div>
            <p v-if="screen.sample" class="uf-t4 wn-sample-cap">Example · sample player</p>
          </div>
        </div>
        <div class="wn-you-foot">
          <span class="uf-t4">{{ isLastFeature && alsoLine ? `Also fixed: ${alsoLine}` : (screen?.note ?? '') }}</span>
          <span class="uf-t4">Esc to close</span>
        </div>
      </div>

      <!-- One highlight -->
      <div v-else-if="feature" :key="`f-${step}`" class="wn-screen wn-feature">
        <div class="wn-media">
          <video
            v-if="featureVideo"
            class="wn-media-el"
            :src="featureVideo"
            :poster="featureImage"
            muted
            loop
            autoplay
            playsinline
            :aria-label="feature.title"
            :style="{ objectPosition: feature.media.position }"
          />
          <img v-else-if="featureImage" class="wn-media-el wn-shot wn-pan" :src="featureImage" :alt="feature.title" :style="{ objectPosition: feature.media.position }">
          <div class="wn-media-fade" />
          <div class="wn-media-top" />
          <div class="wn-media-line" />
          <p v-if="featureVideo" class="wn-media-cap">
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12"><path d="M2 1l9 5-9 5z" fill="currentColor" /></svg>
            Looping clip from the app
          </p>
        </div>
        <div class="wn-copy" @mouseenter="hovering = true" @mouseleave="hovering = false">
          <p class="wn-label wn-in">{{ feature.label }}</p>
          <h2 class="wn-title wn-in wn-in2">{{ feature.title }}</h2>
          <p class="wn-line wn-in wn-in3">{{ feature.line }}</p>
          <div class="wn-row wn-in wn-in3">
            <button type="button" class="wn-btn" @click="act(feature.action.route)"><span>{{ feature.action.label }}</span></button>
            <button type="button" class="wn-ghost" @click="next">Next</button>
          </div>
        </div>
      </div>

      <!-- Also in X -->
      <div v-else class="wn-screen wn-also">
        <div class="wn-also-head" @mouseenter="hovering = true" @mouseleave="hovering = false">
          <p class="wn-meta wn-in">Also in {{ release.version }}</p>
          <h2 class="wn-title wn-in wn-in2">{{ release.alsoTitle || 'And a few fixes' }}</h2>
          <button type="button" class="wn-btn wn-btn-lg wn-in wn-in3" @click="close"><span>Back to UpForge</span></button>
        </div>
        <ul class="wn-also-list wn-in wn-in2" @mouseenter="hovering = true" @mouseleave="hovering = false">
          <li v-for="(x, i) in alsoRows" :key="i">
            <span class="wn-also-area">{{ x.area }}</span>
            <span class="wn-also-text">{{ x.text }}</span>
          </li>
        </ul>
      </div>

      <button v-if="step > 0 && !personal" type="button" class="wn-ghost wn-back" aria-label="Previous" @click="back">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 6l-6 6 6 6" /></svg>
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.wn { position: fixed; left: 0; right: 0; top: 44px; bottom: 0; z-index: 1000; overflow: hidden; outline: none;
  background: var(--uf-chrome) !important; color: var(--uf-bone); font-family: var(--uf-body); }
.wn-screen { position: absolute; inset: 0; }

/* Segments + Skip + Back */
.wn-segs { position: absolute; left: 48px; right: 48px; top: 20px; z-index: 5; display: flex; gap: 6px; }
.wn-seg { flex: 1; height: 16px; padding: 6px 0; background: transparent; border: 0; cursor: pointer; }
.wn-seg-track { display: block; position: relative; height: 3px; overflow: hidden; background: rgba(236, 232, 225, 0.22); }
.wn-seg-done { position: absolute; inset: 0; background: var(--uf-bone); }
.wn-seg-fill { position: absolute; left: 0; top: 0; bottom: 0; width: 100%; background: var(--uf-red);
  transform-origin: left; animation-name: wn-fill; animation-timing-function: linear; animation-fill-mode: both; }
.wn-ghost { height: 44px; padding: 0 20px; background: rgba(11, 14, 18, 0.5); border: 1px solid #3a424e; color: var(--uf-muted);
  font: 500 15px/1 var(--uf-body); cursor: pointer; }
.wn-ghost:hover { color: var(--uf-bone); border-color: var(--uf-muted); }
.wn-skip { position: absolute; right: 48px; top: 48px; z-index: 5; font-size: 14px; }
.wn-back { position: absolute; left: 48px; bottom: 40px; z-index: 5; width: 44px; padding: 0; display: flex; align-items: center; justify-content: center; }

/* Buttons: red skewed, dark label (AA) */
.wn-btn { height: 48px; padding: 0 26px; border: 0; cursor: pointer; background: var(--uf-red); color: var(--uf-chrome); transform: skewX(-8deg); }
.wn-btn > span { display: inline-block; transform: skewX(8deg); font: 800 20px/1 var(--uf-display); letter-spacing: 0.04em; text-transform: uppercase; }
.wn-btn:hover { background: #ff5f6c; }
.wn-btn-lg { height: 52px; padding: 0 34px; }
.wn-btn-lg > span { font-size: 22px; }
.wn-row { display: flex; gap: 16px; align-items: center; margin-top: 12px; }

/* Intro */
/* App screenshots: always shown whole and at most at their own size (contain, no zoom), never cropped or blown up. */
.wn-hero { position: absolute; top: 72px; right: 0; bottom: 24px; width: 64%; height: calc(100% - 96px); object-fit: contain; object-position: right center; }
.wn-hero-scrim { position: absolute; inset: 0; background: linear-gradient(90deg, var(--uf-chrome) 0%, rgba(11, 14, 18, 0.92) 34%, rgba(11, 14, 18, 0.2) 70%, rgba(11, 14, 18, 0) 100%); }
.wn-hero-line { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: var(--uf-red); }
.wn-intro { position: absolute; left: clamp(48px, 7.5vw, 96px); top: 50%; transform: translateY(-50%); width: min(560px, calc(100% - 96px)); display: flex; flex-direction: column; gap: 20px; }
.wn-meta { margin: 0; font: 600 12px/1.2 var(--uf-body); letter-spacing: 0.12em; text-transform: uppercase; color: var(--uf-muted); }
.wn-version { margin: 0; font: 800 136px/0.85 var(--uf-display); font-variant-numeric: tabular-nums; }
.wn-headline { margin: 0; font: 600 28px/1.3 var(--uf-body); }

/* Highlight */
.wn-feature { display: flex; }
.wn-media { position: relative; width: 61%; height: 100%; overflow: hidden; background: var(--uf-bg); flex: none; }
.wn-media-el { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 40%; }
.wn-shot { inset: 96px 96px 96px 32px; width: calc(100% - 128px); height: calc(100% - 192px); object-fit: contain; object-position: center !important; }
.wn-media-fade { position: absolute; top: 0; right: 0; bottom: 0; width: 220px; background: linear-gradient(90deg, rgba(11, 14, 18, 0), var(--uf-chrome)); }
.wn-media-top { position: absolute; left: 0; right: 0; top: 0; height: 140px; background: linear-gradient(180deg, var(--uf-chrome), rgba(11, 14, 18, 0)); }
.wn-media-line { position: absolute; left: 0; top: 0; bottom: 0; width: 2px; background: var(--uf-red); }
.wn-media-cap { position: absolute; left: 112px; bottom: 40px; height: 44px; box-sizing: border-box; margin: 0; display: flex; align-items: center; gap: 10px; padding: 8px 12px;
  font-size: 13px; color: var(--uf-bone); background: rgba(11, 14, 18, 0.7); }
.wn-media-cap svg { color: var(--uf-red); }
.wn-copy { flex: 1; min-width: 0; padding: 0 72px 0 24px; display: flex; flex-direction: column; justify-content: center; gap: 22px; }
.wn-label { margin: 0; font: 600 12px/1.2 var(--uf-body); letter-spacing: 0.12em; text-transform: uppercase; color: var(--uf-red); }
.wn-title { margin: 0; font: 800 64px/0.95 var(--uf-display); text-transform: uppercase; }
.wn-line { margin: 0; font: 400 18px/1.5 var(--uf-body); color: var(--uf-muted); }

/* Your patch: number + sentence + action left, the real proof right, hairlines only */
.wn-you { display: flex; flex-direction: column; padding: 0 clamp(48px, 5vw, 96px); }
.wn-you-top { position: absolute; left: 48px; top: 54px; margin: 0; }
.wn-you-grid { flex: 1; min-height: 0; width: 100%; max-width: 1560px; margin: 0 auto; padding: 104px 0 72px; box-sizing: border-box;
  display: grid; grid-template-columns: minmax(0, 440px) minmax(0, 1fr); gap: clamp(48px, 5vw, 96px); align-items: center; }
.wn-you-say { display: flex; flex-direction: column; align-items: flex-start; }
.wn-you-label { margin: 0; font: 600 12px/1.2 var(--uf-body); letter-spacing: 0.12em; text-transform: uppercase; color: var(--uf-muted); }
.wn-you-num { margin: 22px 0 18px; font: 800 136px/0.82 var(--uf-display); letter-spacing: 0.005em; font-variant-numeric: tabular-nums; color: var(--uf-bone); }
.wn-you-num.is-muted { color: var(--uf-muted); }
.wn-you-of { font: 800 36px/1 var(--uf-display); color: var(--uf-faint); }
.wn-you-wait { width: 120px; }
.wn-you-t1 { margin: 0; font: 600 28px/1.22 var(--uf-body); letter-spacing: -0.015em; color: var(--uf-bone); }
.wn-you-t2 { margin: 16px 0 0; font: 400 16px/1.55 var(--uf-body); color: var(--uf-muted); }
.wn-you-say .wn-row { margin-top: 34px; }
.wn-you-proof { min-width: 0; max-width: 960px; }
.wn-you-foot { position: absolute; left: 48px; right: 48px; bottom: 28px; padding-top: 14px; border-top: 1px solid var(--uf-line); display: flex; justify-content: space-between; gap: 24px; }
.wn-sample { opacity: 0.45; }
.wn-sample-cap { margin: 14px 0 0; }
.wn-p-head { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding-bottom: 12px; border-bottom: 1px solid var(--uf-line); }
.wn-p-match { margin: 14px 0 4px; }
.wn-p-rows { list-style: none; margin: 0; padding: 0; }
.wn-p-row { position: relative; display: flex; justify-content: space-between; align-items: baseline; gap: 6px 20px; padding: 10px 0; border-top: 1px solid var(--uf-line); }
.wn-p-row .uf-t3 { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wn-p-row.is-first::before { content: ''; position: absolute; left: -14px; top: 8px; bottom: 8px; width: 3px; background: var(--uf-red); }
.wn-p-acts { display: flex; gap: 16px; flex: none; color: var(--uf-muted); }
.wn-p-clutch { margin-top: 22px; }
.wn-strip { display: grid; margin-top: 12px; border-top: 1px solid var(--uf-line); border-bottom: 1px solid var(--uf-line); }
.wn-strip-cell { height: 92px; padding: 10px 8px; box-sizing: border-box; border-left: 1px solid var(--uf-line); display: flex; flex-direction: column; justify-content: space-between; min-width: 0; }
.wn-strip-cell:first-child { border-left: 0; }
.wn-strip-map { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wn-dots { display: flex; flex-wrap: wrap; gap: 4px; }
.wn-dot { display: inline-block; width: 10px; height: 10px; vertical-align: -1px; }
.wn-dot.is-won { background: var(--uf-win); }
.wn-dot.is-lost { background: var(--uf-loss, #e8505b); }
.wn-legend { display: flex; gap: 22px; margin: 12px 0 30px; }
.wn-meter { display: flex; gap: 6px; margin-bottom: 8px; }
.wn-meter i { width: 96px; height: 10px; box-sizing: border-box; border: 1px solid rgba(236, 232, 225, 0.3); }
.wn-meter i.is-on { background: var(--uf-bone); border-color: var(--uf-bone); }
.wn-clip { position: relative; margin: 0; }
.wn-clip video, .wn-clip img { display: block; width: 100%; height: auto; max-height: calc(100vh - 300px); object-fit: contain; background: var(--uf-bg); }
.wn-clip figcaption { position: absolute; left: 14px; bottom: 12px; padding: 3px 8px; color: var(--uf-bone); background: rgba(11, 14, 18, 0.72); }

/* Also */
.wn-also { padding: 130px clamp(48px, 7.5vw, 96px) 0; display: flex; gap: clamp(48px, 7.5vw, 96px); }
.wn-also-head { width: 420px; flex: none; display: flex; flex-direction: column; gap: 20px; align-items: flex-start; }
.wn-also-head .wn-btn { margin-top: 16px; }
.wn-also-list { flex: 1; min-width: 0; margin: 0; padding: 0; list-style: none; border-top: 1px solid #262d38; align-self: flex-start; }
.wn-also-list li { display: flex; gap: 20px; padding: 18px 0; border-bottom: 1px solid #262d38; }
.wn-also-area { width: 110px; flex: none; padding-top: 2px; font-size: 13px; color: var(--uf-faint); }
.wn-also-text { flex: 1; font: 600 15px/1.45 var(--uf-body); }

/* Motion */
@keyframes wn-fill { from { transform: scaleX(0); } to { transform: scaleX(1); } }
@keyframes wn-in { from { opacity: 0; transform: translateY(18px); } to { opacity: 1; transform: none; } }
@keyframes wn-art { from { opacity: 0; transform: translateX(16px); } to { opacity: 1; transform: none; } }
@keyframes wn-pan { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
.wn-in { animation: wn-in 0.6s cubic-bezier(0.2, 0.7, 0.2, 1) both; }
.wn-in2 { animation-delay: 0.15s; }
.wn-in3 { animation-delay: 0.3s; }
.wn-art { animation: wn-art 0.8s ease-out both; }
.wn-pan { animation: wn-pan 0.7s ease-out both; }
/* Reduced motion: nothing moves, the current segment shows full and never advances on its own. */
.wn-still .wn-in, .wn-still .wn-art, .wn-still .wn-pan { animation: none; }
.wn-still .wn-seg-fill { animation: none; transform: none; }
@media (prefers-reduced-motion: reduce) {
  .wn-in, .wn-art, .wn-pan { animation: none; }
  .wn-seg-fill { animation: none; transform: none; }
}

/* Small windows */
@media (max-width: 1100px) {
  .wn-version { font-size: 104px; }
  .wn-you-grid { grid-template-columns: minmax(0, 380px) minmax(0, 1fr); }
  .wn-title { font-size: 48px; }
  .wn-also-head { width: 320px; }
}
</style>
