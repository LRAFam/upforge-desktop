<script setup lang="ts">
/**
 * UI v3 sidebar (board A · Feature map):
 * Coach · Matches (footage, clips, reviews) · Practice · Progress, then Coaches · Students · Squad
 * only when relevant (see sidebar-nav.ts); the rest sits in a collapsible "More" group at the bottom.
 * Coaches = getting coached by a person (/rosters). Students = coaching others (/students,
 * approved coaches only). Squad = the paid team plan (/squad). They are different features; never
 * merge them. The nav doesn't change with the game: Practice, Progress and Squad stay for every
 * game (see v3AllowedRoutes).
 */
import { endingPlanName, planEnding, refreshPlanEnding } from '../../lib/plan-ending'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { usePrimaryGame } from '../../composables/usePrimaryGame'
import { gameNavRoutes } from '../../lib/game-modules'
import { v3AllowedRoutes } from '../../lib/shell-v3'
import { analysesLeftSidebarLabel } from '../../lib/quota-display'
import { canUseOneFromPlan, useOneTarget } from '../../lib/plan-use-one'
import { readCache, writeCache } from '../../lib/stale-cache'
import type { ProfileData } from '../../env.d.ts'
import UfIcon from './UfIcon.vue'
import WebLinksMenuV3 from './shell/WebLinksMenuV3.vue'
// Human coaching: one badge per job (Coaches = notes ready for you, Students = matches waiting for your notes).
import { useCoachBadges } from './roster-flow/useCoachBadges'
import { useCoachReplyWatch } from './roster-flow/useCoachReplyWatch'
import { showStudentsNav } from './roster-flow/roster-flow'
import { useStudentHub } from './roster-flow/useStudentHub'
import { hasCoachHistory, moreOpenFor, sidebarNav } from './sidebar-nav'
import { useReadyAnalyses } from '../../composables/useReadyAnalyses'

const route = useRoute()
const router = useRouter()
const { primaryGame } = usePrimaryGame()
// One cached source for the plan line, so it doesn't flicker or differ between screens.
const profileUser = ref<ProfileData['user'] | null>(readCache<ProfileData['user']>('sidebar:user')?.value ?? null)
const devMode = ref(false)
const { notesReady, needsNotes, coachProfile } = useCoachBadges()
useCoachReplyWatch()
const { count: readyAnalyses } = useReadyAnalyses()
const { hub } = useStudentHub()

// Squad is a paid team plan: members get it in the main list, everyone else under More.
const squadMember = ref<boolean>(readCache<boolean>('sidebar:squad-member')?.value ?? false)
const nav = computed(() => sidebarNav({
  allowed: new Set(v3AllowedRoutes(gameNavRoutes(primaryGame.value))),
  // A coach reply waiting also counts, so the badge is never tucked away.
  hasCoachHistory: hasCoachHistory(hub.value) || notesReady.value > 0,
  isCoach: showStudentsNav(coachProfile.value),
  squadMember: squadMember.value,
  devMode: devMode.value,
}))
const MORE_KEY = 'uf:sidebar-more-open'
const moreOpen = ref(readMoreOpen())
function readMoreOpen(): boolean { try { return localStorage.getItem(MORE_KEY) === '1' } catch { return false } }
// Opening a page that lives in More (deep link, notification) unfolds it so the highlight shows.
watch([() => route.path, () => nav.value.more], ([path, more]) => {
  if (moreOpenFor(path, more, moreOpen.value)) moreOpen.value = true
}, { immediate: true })
function toggleMore() {
  moreOpen.value = !moreOpen.value
  try { localStorage.setItem(MORE_KEY, moreOpen.value ? '1' : '0') } catch { /* private mode */ }
}
function badge(to: string): number {
  if (to === '/rosters') return notesReady.value
  if (to === '/students') return needsNotes.value
  // Finished coaching the player hasn't opened yet.
  if (to === '/recordings') return readyAnalyses.value
  return 0
}
// Performance (PC booster) is a settings-like tool, so it lights up Settings. Cloud storage holds
// your match videos, so it lights up Matches.
const settingsOn = computed(() => ['/settings', '/performance'].includes(route.path))
const planLine = computed(() => {
  const u = profileUser.value
  if (!u) return ''
  const tier = (u?.tier ?? 'free').toString()
  const name = tier === 'premium' ? 'Plus' : tier.charAt(0).toUpperCase() + tier.slice(1)
  // Set to end (scheduled cancel): "Plus until 3 Jan · 4 analyses left" (UXQ1225-D08).
  const shown = endingPlanName(tier, planEnding.ending) ?? name
  return `${shown} · ${analysesLeftSidebarLabel(u?.analysis_stats?.total, u?.analysis_stats?.limit)}`
})

// Paid with AI reports left: the plan line is a button to the hardest recent match (UXQ1225-D04).
// The report page shows "Uses 1" on Get AI coaching; nothing starts until the player presses it.
const canUseOne = computed(() => canUseOneFromPlan(profileUser.value))
const useOneBusy = ref(false)
async function useOneNow(): Promise<void> {
  if (useOneBusy.value) return
  useOneBusy.value = true
  try {
    const res = await window.api?.app?.listMatchReports?.(20).catch(() => null)
    await router.push(useOneTarget(res?.ok ? res.reports : null)).catch(() => {})
  } finally {
    useOneBusy.value = false
  }
}

function go(to: string, ev?: MouseEvent) {
  // Drop mouse focus so the clicked item doesn't keep a second "selected" ring after navigating.
  if (ev?.detail) (ev.currentTarget as HTMLElement | null)?.blur()
  router.push(to).catch(() => {})
}

/** Plan changed (checkout paid, Plus → Pro, billing refresh): read the profile again, no restart. */
async function refreshPlan(): Promise<void> {
  const p = await window.api?.profile?.get().catch(() => null)
  if (p?.user) { profileUser.value = p.user; writeCache('sidebar:user', p.user) }
}

onMounted(async () => {
  const [p, s, squad] = await Promise.all([
    window.api?.profile?.get().catch(() => null),
    window.api?.settings?.get().catch(() => null),
    window.api?.squad?.getTeam().catch(() => undefined),
  ])
  // Only a definite answer changes membership; a failed call keeps the cached value.
  if (squad !== undefined) { squadMember.value = !!squad?.team; writeCache('sidebar:squad-member', squadMember.value) }
  // A failed refresh keeps the last known plan instead of falling back to "Free · Usage unavailable".
  if (p?.user) { profileUser.value = p.user; writeCache('sidebar:user', p.user) }
  void refreshPlanEnding(profileUser.value?.tier)
  devMode.value = !!(s as { devModeEnabled?: boolean } | null)?.devModeEnabled
})

// Show or hide Developer as soon as dev mode is toggled in Settings, without a restart.
const stopSettingsWatch = window.api?.on?.('settings:changed', (...args: unknown[]) => {
  const s = args[0] as { devModeEnabled?: boolean } | undefined
  if (typeof s?.devModeEnabled === 'boolean') devMode.value = s.devModeEnabled
})
const stopPlanWatch = ['account:billing-refreshed', 'checkout:completed'].map(event => window.api?.on?.(event, () => { void refreshPlan() }))
// Billing changed (kept, cancelled in the portal, new plan): check the end date again.
const stopEndingWatch = window.api?.on?.('account:billing-refreshed', (...args: unknown[]) => {
  const u = args[0] as { tier?: string } | null | undefined
  void refreshPlanEnding(u?.tier ?? profileUser.value?.tier, { force: true })
})
onUnmounted(() => {
  if (typeof stopSettingsWatch === 'function') stopSettingsWatch()
  stopPlanWatch.forEach(stop => { if (typeof stop === 'function') stop() })
  if (typeof stopEndingWatch === 'function') stopEndingWatch()
})
</script>

<template>
  <nav class="uf-side" aria-label="Main">
    <button v-for="i in nav.main" :key="i.to" type="button" class="uf-side-item" :class="{ 'is-on': i.match(route.path) }"
      :aria-current="i.match(route.path) ? 'page' : undefined" @click="go(i.to, $event)">
      <UfIcon :name="i.icon" :size="17" />{{ i.label }}
      <span v-if="badge(i.to) > 0" class="uf-side-badge" :aria-label="i.to === '/students' ? `${badge(i.to)} need your notes` : `${badge(i.to)} with new notes`">{{ badge(i.to) }}</span>
    </button>
    <div style="margin-top: auto" />
    <!-- Everything not relevant to this account right now: still one click away, never removed. -->
    <div v-if="nav.more.length" class="uf-side-more">
      <button type="button" class="uf-side-item uf-side-more-btn" :aria-expanded="moreOpen" aria-controls="uf-side-more-list" @click="toggleMore">
        <UfIcon name="more" :size="17" />More
        <span class="uf-side-more-sign" aria-hidden="true">{{ moreOpen ? '−' : '+' }}</span>
      </button>
      <div v-show="moreOpen" id="uf-side-more-list">
        <button v-for="i in nav.more" :key="i.label" type="button" class="uf-side-item uf-side-sub" :class="{ 'is-on': i.match(route.path) }"
          :aria-current="i.match(route.path) ? 'page' : undefined" @click="go(i.to, $event)">
          <UfIcon :name="i.icon" :size="17" />{{ i.label }}
        </button>
      </div>
    </div>
    <!-- Web-only features for the current game (roadmap, lineups, guides…): one quiet menu. -->
    <WebLinksMenuV3 />
    <!-- In-app Help (how UpForge works); it links to the web help pages, marked as opening in the browser. -->
    <button type="button" class="uf-side-item" :class="{ 'is-on': route.path === '/help' }" :aria-current="route.path === '/help' ? 'page' : undefined" @click="go('/help', $event)">
      <UfIcon name="help" :size="17" />Help
    </button>
    <button type="button" class="uf-side-item" :class="{ 'is-on': settingsOn }" @click="go('/settings', $event)">
      <UfIcon name="settings" :size="17" />Settings
    </button>
    <button v-if="planLine && canUseOne" type="button" class="uf-side-plan uf-side-plan-btn" :disabled="useOneBusy" @click="useOneNow">
      {{ planLine }}<span class="uf-side-plan-use">{{ useOneBusy ? 'Opening…' : 'Use one now' }}</span>
    </button>
    <p v-else-if="planLine" class="uf-side-plan">{{ planLine }}</p>
  </nav>
</template>

<style scoped>
.uf-side { width: 188px; flex: none; display: flex; flex-direction: column; gap: 2px; padding: 14px 0; background: var(--uf-chrome); border-right: 1px solid var(--uf-line); }
.uf-side-item { display: flex; align-items: center; gap: 12px; height: 38px; padding: 0 16px; background: none; border: 0; color: var(--uf-muted); font: 500 15px/1 var(--uf-body); cursor: pointer; text-align: left; }
.uf-side-item:hover { color: var(--uf-bone); background: var(--uf-hover); }
.uf-side-item.is-on { color: var(--uf-bone); font-weight: 600; box-shadow: inset 2px 0 0 var(--uf-red); }
.uf-side-more { border-top: 1px solid var(--uf-line); padding-top: 4px; margin-top: 4px; }
.uf-side-more-sign { margin-left: auto; color: var(--uf-faint); font-size: 15px; }
.uf-side-sub { font-size: 14px; height: 34px; }
.uf-side-plan { margin: 0; padding: 10px 16px 4px; font-size: 12px; line-height: 1.5; color: var(--uf-faint); }
.uf-side-plan-btn { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; background: none; border: 0; text-align: left; cursor: pointer; font-family: var(--uf-body); }
.uf-side-plan-btn:hover, .uf-side-plan-btn:focus-visible { color: var(--uf-muted); }
.uf-side-plan-btn:hover .uf-side-plan-use { color: var(--uf-bone); }
.uf-side-plan-use { color: var(--uf-muted); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.uf-side-badge { margin-left: auto; min-width: 18px; padding: 2px 5px; background: var(--uf-bone); color: var(--uf-bg); font: 600 12px/1 var(--uf-body); text-align: center; border-radius: 1px; }
</style>
