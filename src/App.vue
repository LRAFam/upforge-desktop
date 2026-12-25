<template>
  <div
    class="product-shell relative h-screen bg-[#111111] text-white flex flex-col overflow-hidden select-none"
    :class="{ 'login-shell': route.path === '/login', 'ui-v3 uf-grain': uiV3, 'uf-still': !windowAttention }"
    :style="cssVars"
  >
    <!-- Subtle branded background texture -->
    <img v-if="!uiV3 && !isPostGameRoute && route.path !== '/login'" src="./assets/upforge-bg.webp" alt="" class="pointer-events-none absolute inset-0 z-0 h-full w-full object-cover opacity-[0.045] select-none" />
    <Transition name="busy-bar">
      <div v-if="busyActive && route.path !== '/splash'" class="pointer-events-none absolute inset-x-0 top-0 z-50 h-[2px] bg-white/[0.04]">
        <div
          class="h-full rounded-full bg-[length:200%_100%] animate-[busy-shimmer_1.2s_linear_infinite] transition-all duration-300"
          :class="`shadow-[0_0_14px_rgba(${theme.rgb},0.45)]`"
          :style="{ width: `${busyBarWidth}%`, backgroundImage: `linear-gradient(90deg, ${theme.hexColor}, ${secondaryAccent}, ${theme.hexColor})` }"
        />
      </div>
    </Transition>

    <!-- Title bar (UI v3) -->
    <TitleBarV3
      v-if="uiV3 && showTitleBar && !isPostGameRoute"
      :is-mac="isMac"
      :show-window-controls="desktopApiAvailable"
      :recording="status.recording"
      :obs-connected="v3TitleBarObs"
      :obs-title="obsStatusChipTitle"
      :identity="v3AccountLabel"
      :avatar="v3AccountIdentity"
      @minimize="minimizeWindow()"
      @close="closeWindow()"
      @account="router.push({ path: '/settings', query: { tab: 'account' } })"
    />
    <!-- Post-game window strip (UI v3): drag area + close, nothing else -->
    <div v-else-if="uiV3 && showTitleBar && isPostGameRoute" class="drag-region uf-pg-strip" :style="isMac ? 'padding-left: 80px' : undefined">
      <img src="./assets/upforge-icon.webp" alt="UpForge" class="uf-pg-mark">
      <span class="uf-label">Post-game</span>
      <div style="flex: 1" />
      <button v-if="!isMac && desktopApiAvailable" type="button" class="uf-pg-close -webkit-no-drag" aria-label="Close" @click="closeWindow()">
        <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
      </button>
    </div>
    <!-- Title bar -->
    <div
      v-else-if="showTitleBar"
      class="drag-region relative flex items-center justify-between flex-shrink-0 px-3 border-b border-white/[0.09] bg-[#161616]/95 backdrop-blur-xl"
      :style="isMac ? 'height:44px; padding-left:80px' : 'height:44px'"
    >
      <div class="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r" :class="theme.chromeGradient" />
      <div class="flex items-center gap-2.5">
        <!-- Logo with red glow halo -->
        <div class="relative flex-shrink-0">
          <div class="absolute inset-0 rounded-full blur-md scale-150 pointer-events-none" :style="{ backgroundColor: `rgba(${theme.rgb}, 0.25)` }" />
          <img src="./assets/upforge-logo.webp" alt="UpForge" class="relative h-5 w-auto object-contain" />
        </div>
        <div class="flex items-center gap-2 -webkit-no-drag">
          <button
            type="button"
            class="flex flex-col leading-none rounded-md px-1.5 py-0.5 -mx-1.5 text-left hover:bg-white/[0.05] transition-colors"
            :title="versionCopied ? 'Copied' : 'Click to copy version'"
            @click="copyAppVersion"
          >
            <span class="text-[12px] font-semibold tracking-wide text-gray-200 tabular-nums">
              {{ versionCopied ? 'Copied' : `v${appVersion}` }}
            </span>
            <span v-if="isPostGameRoute" class="text-[12px] text-gray-500 font-medium">Post-game</span>
          </button>
          <span
            v-if="showObsStatusChip"
            class="inline-flex items-center gap-1.5 rounded-full border px-2 py-1"
            :class="obsStatusChipClass"
            :title="obsStatusChipTitle"
          >
            <span class="h-1.5 w-1.5 rounded-full" :class="obsStatusDotClass" />
            <span class="text-[12px] font-semibold tracking-wide">{{ obsStatusChipLabel }}</span>
          </span>
          <span v-if="status.recording" class="inline-flex items-center gap-1.5 rounded-full border border-red-500/25 bg-red-500/10 px-2 py-1 shadow-[0_0_16px_rgba(239,68,68,0.12)]">
            <span class="relative flex h-2.5 w-2.5 items-center justify-center">
              <span class="absolute inline-flex h-2.5 w-2.5 rounded-full bg-red-500/30 animate-ping" />
              <span class="relative h-1.5 w-1.5 rounded-full bg-red-400" />
            </span>
            <span class="text-[12px] font-semibold tracking-[0.14em] text-red-300 uppercase">Recording</span>
          </span>
        </div>
      </div>

      <!-- User identity (center when not recording) — hidden on compact post-game window -->
      <div v-if="titleBarIdentity && !isPostGameRoute" class="absolute left-1/2 -translate-x-1/2 flex items-center gap-1 pointer-events-none">
        <span class="text-[12px] text-gray-500 font-medium">{{ titleBarIdentity }}</span>
      </div>

      <!-- Windows-only window controls (Electron preload required) -->
      <div v-if="!isMac && desktopApiAvailable" class="flex items-center -webkit-no-drag">
        <button
          class="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-white hover:bg-white/[0.06] transition-colors"
          @click="minimizeWindow()"
        >
          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-width="2.5" d="M5 12h14"/>
          </svg>
        </button>
        <button
          class="w-10 h-10 flex items-center justify-center text-gray-500 hover:text-white hover:bg-red-500/80 transition-colors"
          @click="closeWindow()"
        >
          <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-width="2.5" d="M6 18L18 6M6 6l12 12"/>
          </svg>
        </button>
      </div>
    </div>

    <!-- Update banner (download progress + ready to install) -->
    <!-- v3: one hairline row, status dot, link action (agent-shell) -->
    <div v-if="checkoutResume.notice && route.path !== '/splash'" class="uf-banner" role="status">
      <span class="uf-banner-dot" aria-hidden="true" />
      <p class="uf-banner-text" style="margin: 0">
        <span class="uf-banner-main">{{ checkoutResume.notice }}</span>
        <template v-if="checkoutResume.firstUse?.match"> Start with your hardest recent match<span v-if="checkoutResume.firstUse.match.line">: {{ checkoutResume.firstUse.match.line }}</span>.</template>
        <template v-else-if="checkoutResume.firstUse"> {{ NO_MATCH_YET }}</template>
      </p>
      <div class="uf-banner-actions">
        <button v-if="checkoutResume.firstUse?.match" type="button" class="uf-banner-link" @click="openFirstUseMatch">Review it</button>
        <button type="button" class="uf-banner-link" @click="dismissCheckoutNotice">Got it</button>
      </div>
    </div>
    <div v-if="uiV3 && route.path !== '/splash' && updateLine" class="uf-banner" role="status">
      <span class="uf-banner-dot" :class="{ 'is-red': updateLine.tone === 'red', 'uf-live': updateLine.live }" aria-hidden="true" />
      <p class="uf-banner-text" style="margin: 0"><span class="uf-banner-main">{{ updateLine.text }}<span v-if="updateLine.percent !== null" class="uf-num"> {{ updateLine.percent }}%</span></span></p>
      <div class="uf-banner-actions">
        <div v-if="appUpdatePhase === 'downloading'" class="uf-banner-bar" aria-hidden="true"><span :style="{ width: `${appUpdatePercent}%` }" /></div>
        <button v-if="updateLine.canInstall" type="button" class="uf-banner-link is-red" @click="installUpdate">Restart now</button>
      </div>
    </div>
<template v-else>
    <Transition name="update-banner">
      <div
        v-if="route.path !== '/splash' && (appUpdatePhase === 'available' || appUpdatePhase === 'downloading' || appUpdatePhase === 'ready')"
        :class="[
          'flex items-center justify-between px-3 py-1.5 flex-shrink-0 text-xs',
          appUpdatePhase === 'ready'
            ? 'bg-gradient-to-r from-red-500/10 to-orange-500/10 border-b border-red-500/20'
            : 'bg-white/[0.02] border-b border-white/[0.07]'
        ]"
      >
        <div class="flex items-center gap-2 min-w-0">
          <div
            v-if="appUpdatePhase === 'downloading'"
            class="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse flex-shrink-0"
          />
          <div
            v-else-if="appUpdatePhase === 'available'"
            class="w-1.5 h-1.5 rounded-full bg-blue-400 animate-pulse flex-shrink-0"
          />
          <svg
            v-else
            class="w-3 h-3 text-red-400 flex-shrink-0"
            fill="none" stroke="currentColor" viewBox="0 0 24 24"
          >
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/>
          </svg>
          <span
            v-if="appUpdatePhase === 'downloading'"
            class="text-gray-400 truncate"
          >Downloading update{{ appUpdateVersion ? ` v${appUpdateVersion}` : '' }}… {{ appUpdatePercent > 0 ? `${Math.round(appUpdatePercent)}%` : '' }}</span>
          <span v-else-if="appUpdatePhase === 'available'" class="text-gray-400 truncate">
            Update{{ appUpdateVersion ? ` v${appUpdateVersion}` : '' }} available. Downloading in background.
          </span>
          <span v-else class="text-gray-300 truncate">
            UpForge{{ appUpdateVersion ? ` v${appUpdateVersion}` : '' }} is ready to install
          </span>
        </div>
        <div class="flex items-center gap-3 flex-shrink-0 ml-3">
          <!-- Download progress bar -->
          <div v-if="appUpdatePhase === 'downloading'" class="w-20 h-1 bg-white/[0.08] rounded-full overflow-hidden">
            <div
              class="h-full bg-amber-400 rounded-full transition-all duration-300"
              :style="{ width: `${appUpdatePercent}%` }"
            />
          </div>
          <!-- Restart button -->
          <button
            v-else
            class="px-2.5 py-1 bg-red-500/20 hover:bg-red-500/30 border border-red-500/30 text-red-400 hover:text-red-300 rounded-lg transition-colors font-medium"
            @click="installUpdate"
          >Restart now</button>
        </div>
      </div>
    </Transition>

</template>

    <!-- Disk filling up: every page, not only Settings (never deletes anything itself) -->
    <DiskSpaceBannerV3 v-if="uiV3 && showNav && !isPostGameRoute && route.path !== '/vod-review'" />
    <!-- Y27 #1548: rank-up review ask (API decides; off until its desktop_ask switch is on) -->
    <ReviewAskBannerV3 v-if="uiV3 && showNav" v-show="!isPostGameRoute && route.path !== '/vod-review'" />
    <!-- In-app upgrade sheet (API decides; off until DESKTOP_UPGRADE_SHEET_ENABLED is on) -->
    <UpgradeSheetV3 v-if="uiV3 && showNav && !isPostGameRoute" />

    <!-- OBS setup banner — shown as soon as we detect OBS is not connected -->
    <div v-if="uiV3 && showObsBanner" class="uf-banner" role="status">
      <span class="uf-banner-dot is-gold" aria-hidden="true" />
      <p class="uf-banner-text" style="margin: 0"><span class="uf-banner-main" :title="obsBannerMessage">{{ obsBannerMessage }}</span></p>
      <div class="uf-banner-actions">
        <button type="button" class="uf-banner-link" :disabled="obsConnecting" @click="launchObsFromBanner">{{ obsConnecting ? 'Starting…' : 'Launch OBS' }}</button>
        <button type="button" class="uf-banner-link" :disabled="obsConnecting" @click="connectObsFromBanner">{{ obsConnecting ? 'Connecting…' : 'Connect' }}</button>
        <button type="button" class="uf-banner-link" @click="openObsSettings">Settings</button>
      </div>
    </div>
<template v-else>
    <Transition name="update-banner">
      <div
        v-if="showObsBanner"
        class="flex items-center justify-between gap-3 px-3 py-2 flex-shrink-0 bg-amber-500/[0.08] border-b border-amber-500/25 text-xs"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="h-2 w-2 rounded-full bg-amber-400 flex-shrink-0 animate-pulse" />
          <span class="text-amber-100/90 truncate" :title="obsBannerMessage">
            {{ obsBannerMessage }}
          </span>
        </div>
        <div class="flex items-center gap-2 flex-shrink-0">
          <button
            :disabled="obsConnecting"
            class="px-2.5 py-1 rounded-lg border border-amber-500/30 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25 transition-colors font-medium disabled:opacity-50"
            @click="launchObsFromBanner"
          >{{ obsConnecting ? 'Starting…' : 'Launch OBS' }}</button>
          <button
            :disabled="obsConnecting"
            class="px-2.5 py-1 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-200 hover:bg-amber-500/15 transition-colors font-medium disabled:opacity-50"
            @click="connectObsFromBanner"
          >{{ obsConnecting ? 'Connecting…' : 'Connect' }}</button>
          <button
            class="px-2.5 py-1 rounded-lg border border-white/[0.10] bg-white/[0.04] text-gray-300 hover:text-white hover:bg-white/[0.08] transition-colors font-medium"
            @click="openObsSettings"
          >Settings</button>
        </div>
      </div>
    </Transition>

</template>

    <!-- App shell: sidebar + content (replaces top nav) -->
    <div class="relative z-10 flex flex-1 min-h-0">
      <SidebarV3 v-if="showNav && uiV3" />
      <AppSidebar v-else-if="showNav" />
      <div class="flex flex-1 min-h-0 flex-col min-w-0">
        <main
          class="main-content flex flex-1 min-h-0 flex-col"
          :class="isFullHeightView ? 'overflow-hidden' : 'overflow-y-auto'"
        >
          <FirstSessionRecovery v-if="showNav && desktopApiAvailable && sessionUserKey !== 'guest'" :key="sessionUserKey" :safe="!status.recording && !status.currentGame" />
          <PracticeAppointment v-if="showNav && desktopApiAvailable && sessionUserKey !== 'guest'" :key="sessionUserKey" :safe="!status.recording && !status.currentGame" />
          <RouterView v-slot="{ Component }" :key="sessionUserKey">
            <component
              :is="Component"
              :class="isFullHeightView ? 'flex flex-1 min-h-0 flex-col' : undefined"
            />
          </RouterView>
        </main>
      </div>
    </div>

    <!-- Achievement toast manager -->
    <AchievementManager v-if="!isPostGameRoute" />

    <!-- What's new after an update (once per version; Help reopens it) -->
    <WhatsNewTakeoverV3
      v-if="uiV3 && !isPostGameRoute && whatsNewPanel.open && whatsNewPanel.takeover"
      :key="whatsNewPanel.takeover.release.version"
      :takeover="whatsNewPanel.takeover"
      @close="closeWhatsNew"
    />

    <RiotLinkPromptModal
      v-if="!isPostGameRoute"
      :show="riotLinkPrompt.show"
      :name="riotLinkPrompt.name"
      :tag="riotLinkPrompt.tag"
      :at-cap="riotLinkPrompt.atCap"
      :linking="riotLinkPrompt.linking"
      :error="riotLinkPrompt.error"
      @close="closeRiotLinkPrompt"
      @confirm="confirmRiotLinkPrompt"
      @open-settings="openRiotLinkSettings"
      @upgrade="openRiotLinkUpgrade"
    />

    <!-- Dev toolbar (dev builds only: isDev = electron-toolkit is.dev, false when packaged) -->
    <div v-if="uiV3 && !isPostGameRoute && isDev && route.path !== '/login'" class="uf-devbar" aria-label="Developer tools">
      <span class="uf-devbar-tag">Dev</span>
      <button type="button" class="uf-link" @click="simulateGame">Simulate Valorant</button>
      <button type="button" class="uf-link" @click="openPostGame">Post-game UI</button>
      <button type="button" class="uf-link" @click="router.push('/dev/coach-flow')">Replay a real match</button>
      <button type="button" class="uf-link" @click="previewOnboarding">Onboarding</button>
      <span v-if="simStatus" class="uf-t4">{{ simStatus }}</span>
    </div>
    <div v-else-if="!isPostGameRoute && isDev && route.path !== '/login'" class="flex items-center gap-2 px-3 py-1.5 border-t border-yellow-500/20 bg-yellow-500/[0.03] flex-shrink-0">
      <span class="text-[12px] text-yellow-500/60 font-mono uppercase tracking-wider">Dev</span>
      <button
        class="px-2 py-0.5 text-[12px] text-yellow-400/80 hover:text-yellow-300 bg-yellow-500/10 hover:bg-yellow-500/20 rounded border border-yellow-500/20 transition-colors"
        @click="simulateGame"
      >Simulate Valorant</button>
      <button
        class="px-2 py-0.5 text-[12px] text-yellow-400/80 hover:text-yellow-300 bg-yellow-500/10 hover:bg-yellow-500/20 rounded border border-yellow-500/20 transition-colors"
        @click="openPostGame"
      >Post-game UI</button>
      <button
        class="px-2 py-0.5 text-[12px] text-yellow-400/80 hover:text-yellow-300 bg-yellow-500/10 hover:bg-yellow-500/20 rounded border border-yellow-500/20 transition-colors"
        @click="router.push('/dev/coach-flow')"
      >Replay a real match</button>
      <button
        class="px-2 py-0.5 text-[12px] text-yellow-400/80 hover:text-yellow-300 bg-yellow-500/10 hover:bg-yellow-500/20 rounded border border-yellow-500/20 transition-colors"
        @click="previewOnboarding"
      >Onboarding</button>
      <span v-if="simStatus" class="text-[12px] text-yellow-500/50 ml-1">{{ simStatus }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import FirstSessionRecovery from './components/dashboard/FirstSessionRecovery.vue'
import PracticeAppointment from './components/dashboard/PracticeAppointment.vue'
import TitleBarV3 from './components/v3/TitleBarV3.vue'
import SidebarV3 from './components/v3/SidebarV3.vue'
import DiskSpaceBannerV3 from './components/v3/shell/DiskSpaceBannerV3.vue'
import ReviewAskBannerV3 from './components/v3/shell/ReviewAskBannerV3.vue'
import UpgradeSheetV3 from './components/v3/shell/UpgradeSheetV3.vue'
import WhatsNewTakeoverV3 from './components/v3/shell/WhatsNewTakeoverV3.vue'
import { closeWhatsNew, openWhatsNew, readWhatsNewSeen, whatsNewOnLaunch, whatsNewPanel, writeWhatsNewSeen, type Takeover } from './lib/whats-new'
import { uiV3 } from './lib/ui-v3'
import { useWindowAttention } from './lib/window-attention'
import { openWebFeature } from './lib/web-explore-links'
import { deepLinkRoute } from './lib/deep-link-route'
import { NO_MATCH_YET, checkoutResume, checkoutReturnPath, dismissCheckoutNotice, finishCheckout, setFirstUse } from './lib/checkout-resume'
import { openAnalysisInApp, openDeepLinkAnalysis } from './lib/open-analysis-in-app'
import { setCacheScope } from './lib/stale-cache'
import { titleBarAccountLabel, titleBarObsConnected, updateBannerLine, v3AllowedRoutes } from './lib/shell-v3'
import { openUpgrade as startUpgrade } from './lib/upgrade'
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AchievementManager from './components/AchievementManager.vue'
import RiotLinkPromptModal from './components/shared/RiotLinkPromptModal.vue'
import AppSidebar from './components/AppSidebar.vue'
import { usePrimaryGame } from './composables/usePrimaryGame'
import { useGameTheme } from './composables/useGameTheme'
import { gameNavRoutes } from './lib/game-modules'
import { accountLinkSettingsPath } from './lib/account-link-navigation'
import { getDesktopApi, hasDesktopApi } from './lib/desktop-api'
import { resolveUnauthenticatedRoute } from './lib/onboarding-gate'
import { isPostGameWindowRoute, shouldInitializeFullAppShell } from './lib/window-work-policy'
import type { ClipRecord, ProfileData, ValorantStats } from './env.d.ts'
import { playerIdentity } from './lib/player-identity'
import { asTrainerResult, launchConfigFromInfo, shellOpensTrainerResult } from './lib/trainer-launch'
import { checkRunAchievements } from './lib/trainer-achievements'
import { setAchievementsAccount, useAchievements } from './composables/useAchievements'
import { useTrainerResultStore } from './stores/trainerResult'
import { usePracticeSessionStore } from './stores/practiceSession'

const route = useRoute()
const router = useRouter()
const trainerResultStore = useTrainerResultStore()
const practiceSession = usePracticeSessionStore()
const runAchievements = useAchievements()
const { primaryGame, isValorant, loadFromSettings, applyFromSettings } = usePrimaryGame()
const { theme, cssVars } = useGameTheme()

/** Secondary accent for busy-bar gradient (orange for Valorant, muted variant for others). */
const secondaryAccent = computed(() => {
  if (primaryGame.value === 'valorant') return '#f97316'
  if (primaryGame.value === 'cs2') return '#fbbf24'
  return '#06b6d4'
})

const isMac = navigator.platform.toUpperCase().includes('MAC')
const desktopApiAvailable = hasDesktopApi()
const status = ref({ recording: false, currentGame: null as string | null })
const isDev = ref(false)
const devModeEnabled = ref(false)
const isAdmin = ref(false)
const appVersion = ref(__APP_VERSION__)
const versionCopied = ref(false)
let versionCopiedTimer: ReturnType<typeof setTimeout> | null = null
const simStatus = ref('')
const riotId = ref<string | null>(null)
const userName = ref<string | null>(null)
// UI v3 title bar: in-game identity for CS2 (Steam name) and League (main Riot ID).
const cs2SteamName = ref<string | null>(null)
const lolRiotId = ref<string | null>(null)
const userAvatarUrl = ref('')
/** Latest Valorant snapshot for the title-bar avatar (player card, rank badge). */
const userValorantStats = ref<ValorantStats | null>(null)
const clipCount = ref(0)
const clipCountAvailable = ref(false)
const hasClipIndicator = ref(false)
const isNavigating = ref(false)
const obsConnected = ref<boolean | null>(null)
const obsConnecting = ref(false)
const obsError = ref<string | null>(null)
const obsProcessRunning = ref<boolean | null>(null)
/** Bumps on login/logout/account switch so route views reload user-scoped data. */
const sessionUserKey = ref('guest')

const riotLinkPrompt = ref({
  show: false,
  name: '',
  tag: '',
  atCap: false,
  linking: false,
  error: null as string | null,
})

function closeRiotLinkPrompt() {
  riotLinkPrompt.value = {
    show: false,
    name: '',
    tag: '',
    atCap: false,
    linking: false,
    error: null,
  }
}

async function confirmRiotLinkPrompt() {
  const prompt = riotLinkPrompt.value
  if (prompt.atCap || !prompt.name || !prompt.tag) return
  riotLinkPrompt.value = { ...prompt, linking: true, error: null }
  try {
    const result = await window.api.auth.linkRiotAccount({
      riot_name: prompt.name,
      riot_tag: prompt.tag,
    })
    if (!result.ok) {
      riotLinkPrompt.value = {
        ...riotLinkPrompt.value,
        linking: false,
        error: result.error || 'Could not link Riot account',
      }
      return
    }
    closeRiotLinkPrompt()
    await window.api.app.refreshDashboard().catch(() => null)
    try {
      const s = await window.api.app.getStatus()
      if (s.user?.riot_name) riotId.value = `${s.user.riot_name}#${s.user.riot_tag}`
    } catch { /* ignore */ }
  } catch {
    riotLinkPrompt.value = {
      ...riotLinkPrompt.value,
      linking: false,
      error: 'Could not link Riot account',
    }
  }
}

function openRiotLinkSettings() {
  closeRiotLinkPrompt()
  router.push(accountLinkSettingsPath('valorant')).catch(() => {})
}

function openRiotLinkUpgrade() {
  closeRiotLinkPrompt()
  startUpgrade('riot_alt_account', { kind: 'plan', tier: 'plus' })
}

const showObsBanner = computed(() =>
  showNav.value &&
  route.path !== '/vod-review' &&
  obsConnected.value === false &&
  !status.value.recording
)

const showObsStatusChip = computed(() =>
  showNav.value &&
  !isPostGameRoute.value &&
  !status.value.recording &&
  obsConnected.value != null
)

const obsStatusChipLabel = computed(() =>
  obsConnected.value ? 'OBS' : 'OBS off'
)

const obsStatusChipTitle = computed(() =>
  obsConnected.value ? 'OBS connected' : obsBannerMessage.value
)

const obsStatusChipClass = computed(() =>
  obsConnected.value
    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
    : 'border-amber-500/25 bg-amber-500/10 text-amber-200'
)

const obsStatusDotClass = computed(() =>
  obsConnected.value ? 'bg-emerald-400' : 'bg-amber-400'
)

const obsBannerMessage = computed(() => {
  if (obsError.value) return obsError.value
  let skippedOnboarding = false
  try {
    skippedOnboarding = localStorage.getItem('upforge_obs_onboarding_skipped') === '1'
  } catch { /* ignore */ }
  if (obsProcessRunning.value === true) {
    return 'OBS is open but not connected. It may have crashed. Click Launch OBS and UpForge will restart it.'
  }
  if (skippedOnboarding) {
    return 'Finish OBS setup to auto-record matches. You skipped this during onboarding.'
  }
  return "OBS not connected. Matches won't record until you set it up."
})

const showTitleBar = computed(() =>
  route.path !== '/overlay' && route.path !== '/splash' && route.path !== '/login'
)

const isPostGameRoute = computed(() => isPostGameWindowRoute(route.path))
const isFullHeightView = computed(() =>
  ['/vod-review', '/dashboard', '/training', '/history', '/clips', '/stats', '/squad', '/performance', '/settings', '/rosters', '/students', '/login', '/dev'].includes(route.path),
)

const showNav = computed(() =>
  !route.path.startsWith('/post-game') &&
  route.path !== '/login' &&
  route.path !== '/welcome' &&
  route.path !== '/onboarding' &&
  route.path !== '/splash' &&
  route.path !== '/overlay'
)

// What's new: decided once at launch, shown once the normal app shell is on screen.
const pendingWhatsNew = ref<Takeover | null>(null)
function decideWhatsNew(onboarded: boolean): void {
  const current = appVersion.value
  const decision = whatsNewOnLaunch({ lastSeen: readWhatsNewSeen(), current, onboarded })
  if (decision.markSeenNow) writeWhatsNewSeen(current)
  pendingWhatsNew.value = decision.takeover
}
watch([pendingWhatsNew, showNav, uiV3], () => {
  if (!pendingWhatsNew.value || !showNav.value || !uiV3.value) return
  openWhatsNew(pendingWhatsNew.value, appVersion.value)
  pendingWhatsNew.value = null
})

const devNavLink = computed(() =>
  (isAdmin.value || devModeEnabled.value) ? { to: '/dev', label: 'Developer' } : null
)

const appUpdatePhase = ref<string>('idle')
const appUpdateVersion = ref<string | undefined>(undefined)
const appUpdatePercent = ref(0)
const updateLine = computed(() => updateBannerLine(appUpdatePhase.value, appUpdateVersion.value, appUpdatePercent.value))
let statusInterval: ReturnType<typeof setInterval> | null = null
// Focused + visible. While false (usually: the game has focus) background ticks skip and the
// v3 shell's infinite animations pause (`uf-still`), so a visible-but-unfocused window draws nothing.
const windowAttention = useWindowAttention()
async function refreshShellStatus(): Promise<void> {
  try {
    const s = await window.api.app.getStatus()
    status.value = s
    if (s.user?.riot_name) riotId.value = `${s.user.riot_name}#${s.user.riot_tag}`
    if (s.user?.name) userName.value = s.user.name
    if (s.user?.is_admin) isAdmin.value = true
  } catch { /* ignore */ }
}
watch(windowAttention, (looking) => {
  if (looking && statusInterval) void refreshShellStatus()
})
let navBusyTimer: ReturnType<typeof setTimeout> | null = null
let lastClipSummaryAt = 0

const userDisplayName = computed(() => userName.value || riotId.value || 'UpForge User')
const userInitial = computed(() => userDisplayName.value.trim().charAt(0).toUpperCase() || 'U')
const titleBarIdentity = computed(() => {
  if (isValorant.value && riotId.value) return riotId.value
  if (!isValorant.value && userName.value) return `${userName.value} · ${primaryGame.value.toUpperCase()}`
  return riotId.value
})

// UI v3: one label format for every game (in-game identity when linked, else the UpForge username).
const v3AccountLabel = computed(() => titleBarAccountLabel(primaryGame.value, {
  riotId: riotId.value, lolRiotId: lolRiotId.value, cs2SteamName: cs2SteamName.value, userName: userName.value,
}))
// Player card + rank badge on Valorant; other games have no stored profile art yet, so the letter.
const v3AccountIdentity = computed(() => {
  const s = primaryGame.value === 'valorant' ? userValorantStats.value : null
  return playerIdentity({
    game: primaryGame.value, name: v3AccountLabel.value || userName.value,
    playerCardId: s?.player_card_id, agent: s?.most_played_agent, rank: s?.current_rank,
  })
})
// UI v3: the OBS banner (with its actions) and the title-bar status never say the same thing twice.
const v3TitleBarObs = computed(() => titleBarObsConnected({
  recording: status.value.recording,
  obsConnected: obsConnected.value,
  showChip: showObsStatusChip.value,
  bannerShown: showObsBanner.value,
}))

/** Read-only: refresh the current game's in-game identity for the v3 title bar. */
async function loadGameIdentity(): Promise<void> {
  if (!uiV3.value) return
  try {
    if (primaryGame.value === 'cs2') {
      const s = await window.api.settings.get() as { cs2SteamName?: string } | null
      cs2SteamName.value = s?.cs2SteamName?.trim() || null
    } else if (primaryGame.value === 'lol') {
      const res = await window.api.lol.listAccounts()
      const main = res?.ok ? (res.accounts.find(a => a.is_main) ?? res.accounts[0]) : null
      lolRiotId.value = main ? `${main.riot_name}#${main.riot_tag}` : null
    }
  } catch { /* keep the last known label */ }
}

const busyActive = computed(() =>
  isNavigating.value || ['checking', 'downloading', 'installing'].includes(appUpdatePhase.value)
)

const busyBarWidth = computed(() => {
  if (appUpdatePhase.value === 'downloading') return Math.max(10, Math.min(100, appUpdatePercent.value || 12))
  if (appUpdatePhase.value === 'installing') return 96
  if (appUpdatePhase.value === 'checking') return 22
  return isNavigating.value ? 64 : 0
})

async function installUpdate() {
  appUpdatePhase.value = 'installing'
  await window.api.updater.install()
}

async function loadClipSummary() {
  try {
    const clips = await window.api.clips.get({ game: primaryGame.value }) as ClipRecord[]
    clipCount.value = clips.length
    clipCountAvailable.value = true
    hasClipIndicator.value = clips.length > 0
  } catch {
    clipCountAvailable.value = false
  }
}

async function loadUserProfile() {
  try {
    const profile = await window.api.profile.get() as ProfileData | null
    userName.value = profile?.user?.name ?? userName.value
    userValorantStats.value = profile?.latest_stats ?? null
    if (profile?.latest_stats?.player_card_id) {
      userAvatarUrl.value = `https://media.valorant-api.com/playercards/${profile.latest_stats.player_card_id}/smallart.png`
      return
    }
  } catch {
    // ignore
  }
  userAvatarUrl.value = ''
}

/** upforge:// links: take the held action (main hands it over only when signed in) and open it. Never joins. */
async function consumeDeepLink(): Promise<void> {
  try {
    const action = await window.api.deepLink?.takePending()
    const target = deepLinkRoute(action, uiV3.value)
    if (!target) return
    if (target.type === 'route') await router.push(target.location).catch(() => {})
    else if (target.type === 'analysis') await openDeepLinkAnalysis(router, target)
    else if (target.type === 'checkout-complete') {
      // Back from the website's checkout page: same screen as before, and check the plan right away.
      await returnToCheckoutSpot()
      void window.api.app.checkoutCheckNow?.().catch(() => {})
    }
    else await openWebFeature(target.path)
  } catch { /* nothing held or IPC unavailable */ }
}

/** Plan checkout: go back to the screen the player paid from (no-op when already there or none). */
async function returnToCheckoutSpot(): Promise<void> {
  const path = checkoutReturnPath(route.fullPath)
  if (path) await router.push(path).catch(() => {})
}
/** Plan landed: back to the screen, the line stays until closed, plus one real match to use it on. */
async function onCheckoutCompleted(plan: unknown): Promise<void> {
  await returnToCheckoutSpot()
  const notice = finishCheckout(plan)
  const res = await window.api?.app?.listMatchReports?.(20).catch(() => null)
  setFirstUse(notice, res?.ok ? res.reports : null)
}
async function openFirstUseMatch(): Promise<void> {
  const to = checkoutResume.firstUse?.match?.to
  dismissCheckoutNotice()
  if (to) await router.push(to).catch(() => {})
}

async function applySessionUser(userId: number | null) {
  practiceSession.setAccount(userId)
  sessionUserKey.value = userId != null ? `user-${userId}` : 'guest'
  setCacheScope(userId)
  setAchievementsAccount(userId)
  if (userId != null) void runAchievements.load()
  if (userId == null) {
    riotId.value = null
    userName.value = null
    cs2SteamName.value = null
    lolRiotId.value = null
    userAvatarUrl.value = ''
    userValorantStats.value = null
    isAdmin.value = false
    clipCount.value = 0
    clipCountAvailable.value = false
    hasClipIndicator.value = false
    return
  }
  void consumeDeepLink()
  try {
    const s = await window.api.app.getStatus()
    status.value = s
    if (s.user?.riot_name) riotId.value = `${s.user.riot_name}#${s.user.riot_tag}`
    else riotId.value = null
    if (s.user?.name) userName.value = s.user.name
    if (s.user?.is_admin) isAdmin.value = true
    else isAdmin.value = false
  } catch {
    // ignore
  }
  await Promise.all([loadClipSummary(), loadUserProfile(), loadGameIdentity()])
}

router.beforeEach((to, from, next) => {
  if (to.fullPath !== from.fullPath) {
    isNavigating.value = true
    if (navBusyTimer) clearTimeout(navBusyTimer)
  }
  next()
})

router.afterEach((to) => {
  if (navBusyTimer) clearTimeout(navBusyTimer)
  navBusyTimer = setTimeout(() => { isNavigating.value = false }, 220)
  // The sidebar clip badge doesn't change between routes — re-listing every clip
  // on each navigation taxed every tab switch. Throttle to once/15s; clip create
  // still refreshes the count via its own listener below.
  if (Date.now() - lastClipSummaryAt > 15_000) {
    lastClipSummaryAt = Date.now()
    loadClipSummary().catch(() => {})
  }
  if (to.path !== '/overlay' && to.path !== '/splash' && window.api?.window?.applyLayout) {
    window.api.window.applyLayout(to.path).catch(() => {})
  }
})

watch(primaryGame, () => {
  void loadGameIdentity()
  if (!showNav.value) return
  // UI v3 keeps the nav stable across games: Progress, Practice and Squad (members) stay for every game; Coaches (/rosters) too.
  const allowed: readonly string[] = uiV3.value ? v3AllowedRoutes(gameNavRoutes(primaryGame.value)) : gameNavRoutes(primaryGame.value)
  if (!allowed.includes(route.path)) {
    router.push('/dashboard').catch(() => {})
  }
})

router.onError(() => {
  if (navBusyTimer) clearTimeout(navBusyTimer)
  isNavigating.value = false
})

onMounted(async () => {
  // The post-game BrowserWindow owns only PostGameView. Starting the full app
  // shell here duplicates OBS/auth/profile/update polling beside onboarding.
  if (!shouldInitializeFullAppShell(route.path)) return

  try {
    const s = await window.api.app.getStatus()
    status.value = s
    isDev.value = (s as Record<string, unknown>).isDev as boolean
    if (s.version) appVersion.value = s.version
    if (s.user?.riot_name) riotId.value = `${s.user.riot_name}#${s.user.riot_tag}`
    if (s.user?.name) userName.value = s.user.name
    if (s.user?.is_admin) isAdmin.value = true
  } catch {
    // IPC failed — appVersion stays as compile-time constant
  }
  try {
    const settings = await window.api.settings.get()
    applyFromSettings(settings)
    devModeEnabled.value = settings.devModeEnabled ?? false
    decideWhatsNew(settings.onboardingComplete === true)
  } catch { /* ignore */ }

  await Promise.all([loadClipSummary(), loadUserProfile(), loadFromSettings()])
  void loadGameIdentity()
  const initialUserId = (status.value as { user?: { id?: number } }).user?.id
  practiceSession.setAccount(initialUserId ?? null)
  sessionUserKey.value = initialUserId != null ? `user-${initialUserId}` : 'guest'
  setCacheScope(initialUserId ?? null)
  setAchievementsAccount(initialUserId ?? null)
  if (initialUserId != null) void runAchievements.load()
  if (initialUserId != null) void consumeDeepLink()

  try {
    const obs = await window.api.obs.getStatus()
    obsConnected.value = obs.connected
    if (!obs.connected && obs.lastError) obsError.value = obs.lastError
    const proc = await window.api.obs.getProcessState()
    obsProcessRunning.value = proc.processRunning
    if (!obs.connected && proc.processRunning && !obs.lastError && !obsError.value) {
      obsError.value = null
    }
  } catch { /* ignore */ }

  const api = getDesktopApi()
  if (!api) return

  const obsCleanup = api.on('obs:connection-changed', (...args: unknown[]) => {
    const data = args[0] as { connected?: boolean; error?: string | null } | undefined
    if (data && typeof data.connected === 'boolean') {
      obsConnected.value = data.connected
      obsConnecting.value = false
      obsError.value = data.connected ? null : (data.error ?? obsError.value)
      void window.api.obs.getProcessState()
        .then((proc) => { obsProcessRunning.value = proc.processRunning })
        .catch(() => {})
    }
  })
  ;(window as Window & { _obsCleanup?: () => void })._obsCleanup = obsCleanup

  // Hydrate update state and listen for live updates
  try {
    const us = await api.updater.getState()
    appUpdatePhase.value = us.phase
    appUpdateVersion.value = us.version
    appUpdatePercent.value = us.percent ?? 0
  } catch { /* ignore */ }
  const updaterCleanups = [
    api.on('updater:checking', () => { appUpdatePhase.value = 'checking' }),
    api.on('updater:available', (...args: unknown[]) => {
      const info = args[0] as { version?: string } | undefined
      appUpdatePhase.value = 'available'
      appUpdateVersion.value = info?.version
    }),
    api.on('updater:progress', (...args: unknown[]) => {
      appUpdatePhase.value = 'downloading'
      appUpdatePercent.value = typeof args[0] === 'number' ? args[0] : 0
    }),
    api.on('updater:downloaded', (...args: unknown[]) => {
      const info = args[0] as { version?: string } | undefined
      appUpdatePhase.value = 'ready'
      appUpdateVersion.value = info?.version
    }),
    api.on('updater:not-available', () => { appUpdatePhase.value = 'idle' }),
    api.on('updater:error', () => { appUpdatePhase.value = 'idle' }),
  ]
  ;(window as Window & { _updaterCleanups?: (() => void)[] })._updaterCleanups = updaterCleanups

  // React to settings changes (e.g. dev mode toggled in Settings)
  const settingsCleanup = api.on('settings:changed', (...args: unknown[]) => {
    const s = args[0] as { devModeEnabled?: boolean; primaryGame?: string; trainerMouse?: { game?: string }; cs2SteamName?: string } | undefined
    if (!s) return
    if (typeof s.devModeEnabled === 'boolean') devModeEnabled.value = s.devModeEnabled
    if (typeof s.cs2SteamName === 'string') cs2SteamName.value = s.cs2SteamName.trim() || null
    applyFromSettings(s)
  })
  ;(window as Window & { _settingsCleanup?: () => void })._settingsCleanup = settingsCleanup
  statusInterval = setInterval(() => {
    // Skip while the player is in the game (window unfocused or hidden, not only fullscreen);
    // the watch on windowAttention below refreshes as soon as they're back.
    if (!windowAttention.value) return
    void refreshShellStatus()
  }, 5000)

  const clipsCleanup = api.on('clips:new', async (...args: unknown[]) => {
    const clipIds = args[0] as string[] | undefined
    hasClipIndicator.value = (clipIds?.length ?? 0) > 0 || hasClipIndicator.value
    await loadClipSummary()
  })
  ;(window as Window & { _clipsCleanup?: () => void })._clipsCleanup = clipsCleanup

  const deepLinkCleanup = api.on('deep-link:available', () => { void consumeDeepLink() })
  ;(window as Window & { _deepLinkCleanup?: () => void })._deepLinkCleanup = deepLinkCleanup

  // Plan checkout paid (main process watch): back to the screen it was bought from, with one short line.
  const checkoutCleanup = api.on('checkout:completed', (...args: unknown[]) => {
    void onCheckoutCompleted((args[0] as { plan?: unknown } | undefined)?.plan)
  })
  ;(window as Window & { _checkoutCleanup?: () => void })._checkoutCleanup = checkoutCleanup

  // "Coaching ready" notification click: open the result in the app from any screen (never the browser).
  const openAnalysisCleanup = api.on('dashboard:open-latest-analysis', (...args: unknown[]) => {
    const id = (args[0] as { analysisId?: unknown } | undefined)?.analysisId
    if (typeof id === 'number') void openAnalysisInApp(router, id, { source: 'desktop_notification' })
  })
  ;(window as Window & { _openAnalysisCleanup?: () => void })._openAnalysisCleanup = openAnalysisCleanup

  const sessionCleanup = api.on('session:user-changed', (...args: unknown[]) => {
    const payload = args[0] as { userId?: number | null } | undefined
    void applySessionUser(payload?.userId ?? null)
  })
  ;(window as Window & { _sessionCleanup?: () => void })._sessionCleanup = sessionCleanup

  const authExpiredCleanup = api.on('auth:session-expired', () => {
    void applySessionUser(null)
    void (async () => {
      try {
        const s = await window.api.settings.get()
        await router.push(resolveUnauthenticatedRoute(s))
      } catch {
        await router.push('/login')
      }
    })()
  })
  ;(window as Window & { _authExpiredCleanup?: () => void })._authExpiredCleanup = authExpiredCleanup

  // Navigate to a tab when the main process requests it (e.g. from post-game "View Clips" button)
  const navCleanup = api.on('app:navigate', (...args: unknown[]) => {
    const payload = args[0]
    if (typeof payload === 'string' && payload) {
      router.push(payload).catch(() => {})
    } else if (payload && typeof payload === 'object' && 'path' in payload) {
      const { path, query } = payload as { path: string; query?: Record<string, string> }
      if (path) router.push({ path, query }).catch(() => {})
    }
  })
  ;(window as Window & { _appNavCleanup?: () => void })._appNavCleanup = navCleanup

  // Every trainer run, wherever it started (Practice, "Play again", Home), is checked for achievements
  // here, once. A drill that ends outside Practice (e.g. started from Home) still opens its result screen.
  const trainerResultCleanup = api.on('trainer:session-result', (...args: unknown[]) => {
    const result = asTrainerResult(args[0])
    if (!result) return
    void checkRunAchievements(result, {
      getHistory: () => api.trainer.getHistory(),
      check: runAchievements.check,
      notify: (ids) => window.__ufAchievementUnlocked?.(ids),
    }).catch(() => { /* achievements are best effort */ })
    if (!shellOpensTrainerResult(route.path)) return
    trainerResultStore.setResult(result, launchConfigFromInfo(args[1]), null)
    router.push('/trainer-results').catch(() => {})
  })
  ;(window as Window & { _trainerResultCleanup?: () => void })._trainerResultCleanup = trainerResultCleanup

  const riotLinkCleanup = api.on('riot:prompt-link', (...args: unknown[]) => {
    const payload = args[0] as { name?: string; tag?: string; atCap?: boolean } | undefined
    if (!payload?.name || !payload?.tag) return
    riotLinkPrompt.value = {
      show: true,
      name: payload.name,
      tag: payload.tag,
      atCap: !!payload.atCap,
      linking: false,
      error: null,
    }
  })
  ;(window as Window & { _riotLinkCleanup?: () => void })._riotLinkCleanup = riotLinkCleanup
})

onUnmounted(() => {
  if (statusInterval) clearInterval(statusInterval)
  if (navBusyTimer) clearTimeout(navBusyTimer)
  if (versionCopiedTimer) clearTimeout(versionCopiedTimer)
  const navCleanup = (window as Window & { _appNavCleanup?: () => void })._appNavCleanup
  navCleanup?.()
  ;(window as Window & { _trainerResultCleanup?: () => void })._trainerResultCleanup?.()
  delete (window as Window & { _trainerResultCleanup?: () => void })._trainerResultCleanup
  delete (window as Window & { _appNavCleanup?: () => void })._appNavCleanup
  const riotLinkCleanup = (window as Window & { _riotLinkCleanup?: () => void })._riotLinkCleanup
  riotLinkCleanup?.()
  delete (window as Window & { _riotLinkCleanup?: () => void })._riotLinkCleanup
  ;(window as Window & { _openAnalysisCleanup?: () => void })._openAnalysisCleanup?.()
  delete (window as Window & { _openAnalysisCleanup?: () => void })._openAnalysisCleanup
  const settingsCleanup = (window as Window & { _settingsCleanup?: () => void })._settingsCleanup
  settingsCleanup?.()
  delete (window as Window & { _settingsCleanup?: () => void })._settingsCleanup
  ;(window as Window & { _checkoutCleanup?: () => void })._checkoutCleanup?.()
  delete (window as Window & { _checkoutCleanup?: () => void })._checkoutCleanup
  const clipsCleanup = (window as Window & { _clipsCleanup?: () => void })._clipsCleanup
  clipsCleanup?.()
  delete (window as Window & { _clipsCleanup?: () => void })._clipsCleanup
  const sessionCleanup = (window as Window & { _sessionCleanup?: () => void })._sessionCleanup
  sessionCleanup?.()
  delete (window as Window & { _sessionCleanup?: () => void })._sessionCleanup
  const authExpiredCleanup = (window as Window & { _authExpiredCleanup?: () => void })._authExpiredCleanup
  authExpiredCleanup?.()
  delete (window as Window & { _authExpiredCleanup?: () => void })._authExpiredCleanup
  const updaterCleanups = (window as Window & { _updaterCleanups?: (() => void)[] })._updaterCleanups
  updaterCleanups?.forEach(fn => fn())
  delete (window as Window & { _updaterCleanups?: (() => void)[] })._updaterCleanups
  const obsCleanup = (window as Window & { _obsCleanup?: () => void })._obsCleanup
  obsCleanup?.()
  delete (window as Window & { _obsCleanup?: () => void })._obsCleanup
})

async function simulateGame() {
  simStatus.value = 'Simulating...'
  await window.api.dev.simulateGame('valorant', 8000)
  simStatus.value = 'Done'
  setTimeout(() => simStatus.value = '', 3000)
}

function openPostGame() {
  getDesktopApi()?.window?.openPostGame?.()
}

function closeWindow() {
  getDesktopApi()?.window?.close()
}

function minimizeWindow() {
  getDesktopApi()?.window?.minimize()
}

async function copyAppVersion() {
  const text = `UpForge Desktop v${appVersion.value}`
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    return
  }
  versionCopied.value = true
  if (versionCopiedTimer) clearTimeout(versionCopiedTimer)
  versionCopiedTimer = setTimeout(() => {
    versionCopied.value = false
    versionCopiedTimer = null
  }, 1200)
}

async function connectObsFromBanner() {
  obsConnecting.value = true
  obsError.value = null
  try {
    const result = await window.api.obs.connect()
    if (result.ok) {
      obsConnected.value = true
      obsError.value = null
      try { localStorage.removeItem('upforge_obs_onboarding_skipped') } catch { /* ignore */ }
    } else {
      obsError.value = result.error ?? 'Could not connect to OBS'
    }
    const proc = await window.api.obs.getProcessState().catch(() => null)
    if (proc) obsProcessRunning.value = proc.processRunning
  } catch (e) {
    obsError.value = e instanceof Error ? e.message : 'Could not connect to OBS'
  } finally {
    obsConnecting.value = false
  }
}

async function launchObsFromBanner() {
  obsConnecting.value = true
  obsError.value = null
  try {
    const result = await window.api.obs.launchAndConnect()
    if (result.ok) {
      obsConnected.value = true
      obsError.value = null
      try { localStorage.removeItem('upforge_obs_onboarding_skipped') } catch { /* ignore */ }
    } else {
      obsError.value = result.error ?? 'Could not launch or connect to OBS'
    }
    const proc = await window.api.obs.getProcessState().catch(() => null)
    if (proc) obsProcessRunning.value = proc.processRunning
  } catch (e) {
    obsError.value = e instanceof Error ? e.message : 'Could not launch OBS'
  } finally {
    obsConnecting.value = false
  }
}

function openObsSettings() {
  router.push({ path: '/settings', query: { tab: 'recording' } }).catch(() => {})
}

function previewOnboarding() {
  void router.push({ path: '/onboarding', query: { preview: '1', from: route.fullPath } })
}
</script>


<style scoped>
.update-banner-enter-active,
.update-banner-leave-active {
  transition: all 0.25s ease;
  overflow: hidden;
}
.update-banner-enter-from,
.update-banner-leave-to {
  max-height: 0;
  opacity: 0;
}
.update-banner-enter-to,
.update-banner-leave-from {
  max-height: 40px;
  opacity: 1;
}

.busy-bar-enter-active,
.busy-bar-leave-active {
  transition: opacity 0.2s ease;
}

.busy-bar-enter-from,
.busy-bar-leave-to {
  opacity: 0;
}

.drag-region {
  -webkit-app-region: drag;
}

.-webkit-no-drag {
  -webkit-app-region: no-drag;
}

@keyframes busy-shimmer {
  0% { background-position: 200% 50%; }
  100% { background-position: 0% 50%; }
}
</style>

<style>
body:has(.login-shell), .product-shell.login-shell { background: transparent; }
</style>
