<script setup lang="ts">
import { uiV3 } from '../../lib/ui-v3'
import { computed } from 'vue'
import { CLIP_LENGTH_CHOICES, replayBufferMemoryMb } from '../../lib/clip-length'
import { useRouter } from 'vue-router'
import { useSettings } from '../../composables/useSettings'
import SettingsDeadlockDiagnostics from './SettingsDeadlockDiagnostics.vue'
import SettingsRow from './SettingsRow.vue'
import SettingsSection from './SettingsSection.vue'
import SettingsStatusStrip from './SettingsStatusStrip.vue'
import SettingsToggle from './SettingsToggle.vue'
import ValorantReplaySyncStatus from './ValorantReplaySyncStatus.vue'
import type { StatusItem } from './SettingsStatusStrip.vue'
import SettingsFreeUpSpace from './SettingsFreeUpSpace.vue'
import { diskFreeDetail, localBudgetStatus, localStorageLine, obsVersionLabel, shortcutKeyParts, untrackedCountdownLine } from '../v3/settings/settings-display'

const router = useRouter()

const {
  GAME_MODES,
  activeRecordedModes,
  browseCs2DemoDir,
  changeSavePath,
  cs2Detecting,
  debouncedSave,
  detectCs2DemoDir,
  diskSpaceCritical,
  diskSpaceLow,
  formatBytes,
  freeDiskLabel,
  storageBytes,
  hasProAccess,
  highlightSection,
  obsStatus,
  openCs2Analyze,
  openRecordingsFolder,
  purgeCloudBackedLocals,
  purgeUntrackedRecordings,
  setRecordingPreset,
  setCreatorQuality,
  setRecordingLight,
  openUpgrade,
  settings,
  storageBreakdown,
  storageBusy,
  storageEstimateLabel,
  storageMessage,
  storageMessageError,
  storageSoftLimitBytes,
  storageSoftLimitLabel,
  storageSummary,
  storageUploadProgress,
  storageUsagePercent,
  toggleClipCapture,
  toggleClipWatermark,
  toggleFullMatchRecording,
  setClipLength,
  toggleClipsInOtherModes,
  toggleLiveAutoClips,
  toggleMode,
  uploadPendingToCloud,
  cs2SteamNameField,
  hotkeys,
  isMac,
  recordingAutomationToggles,
  toggleKey,
} = useSettings()

const AUDIO_HINT = "UpForge records whatever audio your OBS captures. By default that is game sound and your microphone, so voice chat can be in the recording. To change it, mute or remove sources in OBS → Settings → Audio."
const GAME_SOUND_ONLY_HINT = "On = recordings and clips keep the game's sound only, without your mic or Discord. VALORANT's in-game voice chat is part of the game sound, so teammates there can still be heard. Needs OBS 28 or newer on Windows. Applies from your next match."

function toggleGameSoundOnly(): void {
  settings.gameSoundOnly = settings.gameSoundOnly !== true
  debouncedSave()
}

/** The clip hotkey as this OS names it (Ctrl on Windows, ⌘ on Mac), from the saved binding. */
const clipHotkeyLabel = computed(() => shortcutKeyParts(hotkeys['save-clip'] || 'F9', isMac.value).join(' '))

const modeHint = computed(() => {
  if (settings.primaryGame === 'lol') {
    return "Only selected modes are recorded. Summoner's Rift covers ranked, normals and Swiftplay."
  }
  if (settings.primaryGame === 'deadlock') {
    return 'Every Deadlock match is recorded. The queue (Ranked, Standard, Street Brawl…) is read after the match, and only Ranked counts toward Progress. Uncheck to skip all auto-recording.'
  }
  return 'Only selected modes are recorded. If none are selected, nothing is recorded.'
})

const LIGHT_RECORDING_HINT = 'Records at 720p and 30 fps. Use it if your games stutter while recording. Clips are softer.'

const clipLengthChoices = CLIP_LENGTH_CHOICES
/** Memory note for the chosen length at the current preset's bitrate. */
const clipLengthHint = computed(() => {
  const mb = replayBufferMemoryMb(settings.obsReplayBufferSeconds, settings.recordingBitrate ?? 12)
  return `The clip hotkey (${clipHotkeyLabel.value}) and live clips save the last ${settings.obsReplayBufferSeconds} s. Longer clips use more memory while you play (about ${mb} MB) and more disk per clip.`
})

const clipCaptureOptions = [
  { key: 'singleKills', label: 'Single kills', hint: 'Routine 1-kill highlights from each round' },
  { key: 'multiKills', label: 'Multi-kills (3K / 4K)', hint: 'Triple and quadra kill rounds' },
  { key: 'aces', label: 'Aces (5K)', hint: 'Full-team wipe rounds' },
  { key: 'clutches', label: 'Clutches', hint: '1vX rounds you won' },
  { key: 'deaths', label: 'Your deaths', hint: 'Up to 4 per match, opening deaths first — see what went wrong (Valorant)' },
  { key: 'objectives', label: 'Objectives', hint: 'Up to 4 per match: Baron, Dragon, Herald and towers (League)' },
] as const

const clipWatermarkHint = computed(() => hasProAccess.value
  ? 'Adds a small UpForge logo to your highlight clips. Death clips stay clean.'
  : 'Free clips always show a small UpForge logo. Pro can turn it off.')

const budget = computed(() => localBudgetStatus(storageBytes.value, storageSoftLimitBytes, formatBytes))

const statusItems = computed<StatusItem[]>(() => {
  const items: StatusItem[] = []
  const applied = obsStatus.value?.lastApplied
  const canvasDetail = applied?.outputWidth && applied.outputHeight
    ? `${applied.outputWidth}×${applied.outputHeight} · ${applied.fps} fps`
    : null
  items.push({
    id: 'obs',
    label: 'OBS',
    detail: obsStatus.value?.connected
      ? (canvasDetail
        ? `Connected · ${canvasDetail}`
        : `Connected${obsVersionLabel(obsStatus.value) ? ` · ${obsVersionLabel(obsStatus.value)}` : ''}`)
      : 'Not connected',
    tone: obsStatus.value?.connected
      ? (applied && !applied.ok ? 'warn' : 'ok')
      : 'warn',
  })
  items.push({
    id: 'disk',
    label: 'Disk',
    detail: diskFreeDetail(freeDiskLabel.value, diskSpaceLow.value, diskSpaceCritical.value),
    tone: diskSpaceCritical.value ? 'bad' : diskSpaceLow.value ? 'warn' : 'ok',
  })
  items.push({
    id: 'budget',
    label: 'Budget',
    detail: budget.value.detail,
    tone: budget.value.tone,
  })
  return items
})
</script>

<template>
  <div v-if="uiV3" class="uf-set-pane">
    <SettingsStatusStrip :items="statusItems" />
    <div class="uf-set-actions"><button type="button" class="uf-link" @click="router.push({ path: '/settings', query: { tab: 'advanced', section: 'obs' } })">OBS &amp; capture setup →</button></div>

    <SettingsSection id="capture" title="Capture" hint="What gets recorded, and at what quality" :highlight-id="highlightSection">
      <div class="uf-field">
        <span class="uf-t3">Record game modes</span>
        <div class="uf-choices is-grid">
          <button
            v-for="mode in GAME_MODES"
            :key="mode.value"
            type="button"
            class="uf-choice"
            :aria-pressed="activeRecordedModes.includes(mode.value)"
            @click="toggleMode(mode.value)"
          >
            <span class="uf-choice-box"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 13l4 4L19 7" /></svg></span>
            <span class="uf-choice-text"><span class="uf-t3">{{ mode.label }}</span><span v-if="mode.hint" class="uf-t4">{{ mode.hint }}</span></span>
          </button>
        </div>
        <p class="uf-t4">{{ modeHint }}</p>
      </div>

      <div v-if="settings.primaryGame === 'cs2'" class="uf-inset">
        <div class="uf-set-row-text">
          <p class="uf-t3">CS2 demo recording</p>
          <p class="uf-t4">CS2 does not save your match demo by itself. Download it in CS2 (Watch → Your Matches) and attach it to the match. Highlight clips (3K/ace/clutch) are then cut from your VOD using the demo.</p>
        </div>
        <label class="uf-field"><span class="uf-t4">Steam / in-game name (for clip matching)</span>
          <input v-model="cs2SteamNameField" type="text" placeholder="Auto-detect from Steam" class="uf-input" @change="debouncedSave()">
          <span class="uf-t4">Only needed if clips miss your kills — must match your CS2 name.</span>
        </label>
        <div class="uf-field">
          <span class="uf-t4">Demo folder</span>
          <p class="uf-mono">{{ settings.cs2DemoDir || 'Auto-detect via Steam' }}</p>
          <div class="uf-set-actions">
            <button type="button" class="uf-btn-secondary uf-set-btn" :disabled="cs2Detecting" @click="detectCs2DemoDir">{{ cs2Detecting ? 'Detecting…' : 'Detect folder' }}</button>
            <button type="button" class="uf-btn-secondary uf-set-btn" @click="browseCs2DemoDir">Browse…</button>
            <button type="button" class="uf-link" @click="openCs2Analyze">Open web uploader →</button>
          </div>
        </div>
      </div>
      <div v-else-if="settings.primaryGame === 'deadlock'" class="uf-inset">
        <div class="uf-set-row-text">
          <p class="uf-t3">Deadlock recording</p>
          <p class="uf-t4">UpForge watches Steam&apos;s local cache for match data and downloads replays from Valve when available. Use borderless windowed mode for OBS capture.</p>
        </div>
        <SettingsDeadlockDiagnostics />
      </div>

      <div class="uf-field">
        <div class="uf-set-row-text"><span class="uf-t3">Recording format</span><span class="uf-t4">Applied to OBS when a match starts. OBS records at high quality, so file size changes with what is on screen. Never above your screen size.</span></div>
        <div class="uf-choices" role="radiogroup" aria-label="Recording format">
          <button type="button" role="radio" class="uf-choice" :aria-checked="settings.recordingPreset === 'coaching'" @click="setRecordingPreset('coaching')">
            <span class="uf-choice-text"><span class="uf-t3">Coaching · {{ settings.recordingLight ? '720p' : '1080p' }} · 30 fps</span><span class="uf-t4">{{ settings.recordingLight ? 'Lighter recording for slower PCs. About 45 MB a minute.' : 'Sharp clips and full AI analysis. About 90 MB a minute.' }}</span></span>
          </button>
          <button type="button" role="radio" class="uf-choice" :aria-checked="settings.recordingPreset === 'creator'" :aria-disabled="!hasProAccess" @click="setRecordingPreset('creator')">
            <span class="uf-choice-text">
              <span class="uf-t3">Creator · {{ settings.recordingPreset === 'creator' && settings.recordingQuality === '720p' ? '720p · 30 fps' : '1080p · 60 fps' }}</span>
              <span class="uf-t4">{{ hasProAccess ? 'Higher quality local VODs. Resolution syncs to OBS.' : 'Pro feature. Higher quality for streaming and content creation.' }}</span>
            </span>
            <span v-if="!hasProAccess" class="uf-choice-tag">Pro</span>
          </button>
        </div>
        <p v-if="!hasProAccess" class="uf-t4">Creator recording (1080p · 60 fps) is on Pro. <button type="button" class="uf-link" @click="openUpgrade">See plans</button></p>
        <div v-if="hasProAccess && settings.recordingPreset === 'creator'" class="uf-seg" role="group" aria-label="Creator quality">
          <button type="button" :aria-pressed="settings.recordingQuality === '720p'" @click="setCreatorQuality('720p')">720p · 30 fps · about 45 MB a minute</button>
          <button type="button" :aria-pressed="settings.recordingQuality !== '720p'" @click="setCreatorQuality('1080p')">1080p · 60 fps · about 135 MB a minute</button>
        </div>
        <p v-if="settings.recordingPreset === 'creator'" class="uf-t4">Coaching uploads are compressed automatically. Your local file stays at full quality.</p>
      </div>
      <SettingsRow v-if="settings.recordingPreset === 'coaching'" label="Lighter recording (720p)" :hint="LIGHT_RECORDING_HINT">
        <SettingsToggle label="Lighter recording (720p)" :on="settings.recordingLight === true" @click="setRecordingLight(!settings.recordingLight)" />
      </SettingsRow>
      <SettingsRow label="Audio" :hint="AUDIO_HINT" />
      <SettingsRow label="Game sound only (beta)" :hint="GAME_SOUND_ONLY_HINT">
        <SettingsToggle label="Game sound only (beta)" :on="settings.gameSoundOnly === true" @click="toggleGameSoundOnly()" />
      </SettingsRow>
      <SettingsRow label="Record full match VODs" hint="Off = replay-buffer kill clips only. No AI match coaching without a VOD.">
        <SettingsToggle label="Record full match VODs" :on="settings.fullMatchRecording !== false" @click="toggleFullMatchRecording()" />
      </SettingsRow>
      <div class="uf-field">
        <div class="uf-set-row-text"><span class="uf-t3">Clip length</span><span class="uf-t4">{{ clipLengthHint }}</span></div>
        <div class="uf-seg" role="group" aria-label="Clip length">
          <button v-for="len in clipLengthChoices" :key="len" type="button" :aria-pressed="settings.obsReplayBufferSeconds === len" @click="setClipLength(len)">Last {{ len }} s</button>
        </div>
      </div>
      <SettingsRow label="Clips in other modes" hint="Off by default. Modes you don't record (like Deathmatch or Wingman) still keep clips: no full video, just the clip hotkey and live clips.">
        <SettingsToggle label="Clips in other modes" :on="settings.clipsInOtherModes === true" @click="toggleClipsInOtherModes()" />
      </SettingsRow>
      <SettingsRow label="Save live clips automatically" hint="Off by default. When you record clips only (no full match), UpForge also saves a clip after your CS2 kills and at the end of each VALORANT round. Off = only the clip hotkey saves.">
        <SettingsToggle label="Save live clips automatically" :on="settings.liveAutoClips === true" @click="toggleLiveAutoClips()" />
      </SettingsRow>
      <SettingsRow label="Use VALORANT match replays" hint="After a match, UpForge downloads the match replay from Riot (like the in-game Replay button) and uploads it so coaching can see every player's movement and utility. Competitive and Premier.">
        <template #below><ValorantReplaySyncStatus :enabled="settings.valorantReplayUpload !== false" /></template>
        <SettingsToggle label="Use VALORANT match replays" :on="settings.valorantReplayUpload !== false" @click="settings.valorantReplayUpload = settings.valorantReplayUpload === false; debouncedSave()" />
      </SettingsRow>
      <SettingsRow v-if="settings.valorantReplayUpload !== false" label="Also sync Unrated and Swiftplay replays" hint="Off by default. These count toward your monthly replay limit.">
        <SettingsToggle label="Also sync Unrated and Swiftplay replays" :on="settings.valorantReplayOtherModes === true" @click="settings.valorantReplayOtherModes = settings.valorantReplayOtherModes !== true; debouncedSave()" />
      </SettingsRow>
    </SettingsSection>

    <SettingsSection id="storage" title="Storage &amp; clips" hint="Where recordings live, how much space they use, and what gets cleaned up" :highlight-id="highlightSection">
      <div class="uf-field">
        <span class="uf-t3">Save location</span>
        <span class="uf-link-inline">
          <input :value="settings.effectiveSavePath ?? settings.savePath" readonly aria-label="Save location" class="uf-input">
          <button type="button" class="uf-btn-secondary uf-set-btn" @click="changeSavePath">Change</button>
        </span>
        <p v-if="settings.recordingPathWarning" role="alert" class="uf-note is-warn">Your previous save location was inside the app installation folder. New recordings use the safe location shown above. Existing files have not been moved.</p>
        <span class="uf-t4">Keep recordings outside the UpForge installation folder to protect them during app updates. UpForge creates a recordings folder for each profile. Existing recordings stay in their current location.</span>
      </div>

      <div class="uf-field">
        <div class="uf-usage-head">
          <span class="uf-t3">Storage on this PC</span>
          <span class="uf-set-actions">
            <button type="button" class="uf-link" @click="openRecordingsFolder">Open folder →</button>
            <button type="button" class="uf-link" @click="router.push('/cloud-storage')">Cloud storage →</button>
          </span>
        </div>
        <p class="uf-t3 uf-num" :class="diskSpaceCritical ? 'uf-tone-bad' : diskSpaceLow ? 'uf-tone-warn' : ''">{{ localStorageLine(storageBytes, freeDiskLabel, formatBytes) }}</p>
        <div class="uf-meter" :class="diskSpaceCritical ? 'is-bad' : diskSpaceLow || budget.tone === 'warn' ? 'is-warn' : ''"><span class="uf-fill" :style="{ width: storageUsagePercent + '%' }" /></div>
        <div class="uf-usage-head"><span class="uf-t4">Local budget</span><span class="uf-t4 uf-num" :class="budget.over ? 'uf-tone-warn' : ''">{{ budget.over ? `Over budget · ${storageSoftLimitLabel}` : storageSoftLimitLabel }}</span></div>
        <div v-if="budget.over" class="uf-note is-warn" role="status">
          <p style="margin: 0">Recordings on this PC are {{ budget.overBy }} over the {{ formatBytes(storageSoftLimitBytes) }} budget. Recording keeps going: the budget is a guide, and nothing is deleted just for going over it.</p>
          <p style="margin: 0.25rem 0 0">To free space, save pending recordings to the cloud and then remove their local copies, remove untracked files, or turn on the auto-delete rules below. Those rules keep favourite clips, and the kill-clip rule removes routine 1K clips only.</p>
        </div>
        <p v-if="storageEstimateLabel" class="uf-t4">{{ storageEstimateLabel }}</p>
        <p v-if="diskSpaceLow" class="uf-note is-warn">Low disk space can cut recordings short. Upload pending VODs to the cloud, then remove local copies you no longer need.</p>
        <p class="uf-t4">Only files on this PC count here. Recordings saved to the cloud are in Matches and Cloud storage, separate from this. After confirming a cloud upload, you can remove its local copy and keep reviewing from the cloud.</p>
        <div v-if="storageBreakdown.pendingCount > 0 || storageBreakdown.cloudBackedCount > 0 || storageBreakdown.orphanCount > 0" class="uf-set-actions">
          <button v-if="storageBreakdown.pendingCount > 0" type="button" class="uf-btn-secondary uf-set-btn" :disabled="storageBusy" @click="uploadPendingToCloud">
            <template v-if="storageUploadProgress?.paused">Cloud backup paused — resumes after your match</template>
            <template v-else-if="storageUploadProgress">Uploading {{ storageUploadProgress.current }}/{{ storageUploadProgress.total }}…</template>
            <template v-else>Save {{ storageBreakdown.pendingCount }} pending to cloud ({{ formatBytes(storageBreakdown.pendingBytes) }})</template>
          </button>
          <button v-if="storageBreakdown.cloudBackedCount > 0" type="button" class="uf-btn-secondary uf-set-btn" :disabled="storageBusy" @click="purgeCloudBackedLocals">
            Remove {{ storageBreakdown.cloudBackedCount }} cloud-backed local file{{ storageBreakdown.cloudBackedCount === 1 ? '' : 's' }} ({{ formatBytes(storageBreakdown.cloudBackedBytes) }})
          </button>
          <button v-if="storageBreakdown.orphanCount > 0" type="button" class="uf-btn-secondary uf-set-btn" :disabled="storageBusy" @click="purgeUntrackedRecordings">
            Remove {{ storageBreakdown.orphanCount }} untracked file{{ storageBreakdown.orphanCount === 1 ? '' : 's' }} ({{ formatBytes(storageBreakdown.orphanBytes) }})
          </button>
        </div>
        <p v-if="storageBreakdown.orphanScheduledCount > 0 && storageBreakdown.orphanDeleteAt" class="uf-note is-warn">{{ untrackedCountdownLine(storageBreakdown, formatBytes) }}</p>
        <p v-if="storageBreakdown.legacyDuplicateBytes > 0" class="uf-t4">Legacy duplicate recordings ({{ formatBytes(storageBreakdown.legacyDuplicateBytes) }}) are removed automatically on launch.</p>
        <p v-if="storageMessage" class="uf-note" :class="storageMessageError ? 'is-bad' : 'is-ok'">{{ storageMessage }}</p>
      </div>

      <div class="uf-field">
        <div class="uf-set-row-text"><span class="uf-t3">Highlight clips to capture</span><span class="uf-t4">Choose which moments UpForge auto-saves after each match. Manual hotkey clips ({{ clipHotkeyLabel }}) are always saved.</span></div>
        <p v-if="settings.primaryGame === 'deadlock'" class="uf-t4" style="margin: 0">Deadlock doesn't share kills while you play, so it gets no automatic kill clips yet. Use the hotkey to save a moment.</p>
        <div class="uf-set-sec-body is-rows uf-rows-top">
          <SettingsRow v-for="opt in clipCaptureOptions" :key="opt.key" :label="opt.label" :hint="opt.hint">
            <SettingsToggle :label="opt.label" :on="!!settings.clipCapture?.[opt.key]" @click.stop="toggleClipCapture(opt.key)" />
          </SettingsRow>
        </div>
      </div>

      <SettingsRow label="Show UpForge logo on clips" :hint="clipWatermarkHint">
        <SettingsToggle label="Show UpForge logo on clips" :on="!hasProAccess || settings.showClipWatermark !== false" :disabled="!hasProAccess" @click="toggleClipWatermark" />
      </SettingsRow>

      <SettingsRow v-for="toggle in recordingAutomationToggles" :key="toggle.key" :label="toggle.label" :hint="toggle.hint">
        <SettingsToggle :label="toggle.label" :on="!!settings[toggle.key]" @click="toggleKey(toggle.key)" />
      </SettingsRow>
      <SettingsRow label="Auto-delete local clips" hint="Local-only clips older than this are deleted on startup. Favourites are kept.">
        <select v-model.number="settings.clipRetentionDays" aria-label="Auto-delete local clips" class="uf-select is-inline" @change="debouncedSave"><option :value="0">Never (keep all clips)</option><option :value="7">After 7 days</option><option :value="14">After 14 days</option><option :value="30">After 30 days</option><option :value="60">After 60 days</option></select>
      </SettingsRow>
      <SettingsRow label="Auto-delete routine kill clips" hint="Removes old 1K kill clips only. Clutches, aces, multikills, bookmarks and favourites are kept.">
        <select v-model.number="settings.clipKillRetentionDays" aria-label="Auto-delete routine kill clips" class="uf-select is-inline" @change="debouncedSave"><option :value="0">Never</option><option :value="7">After 7 days</option><option :value="14">After 14 days</option><option :value="30">After 30 days</option></select>
      </SettingsRow>
      <SettingsRow label="Recordings folder limit" hint="When match recordings pass this size, the oldest analysed matches already in the cloud are cleared from this PC. Recordings only on this PC are never cleared — you get a notice instead.">
        <select v-model.number="settings.recordingStorageCapGb" aria-label="Recordings folder limit" class="uf-select is-inline" @change="debouncedSave"><option :value="10">10 GB</option><option :value="20">20 GB</option><option :value="40">40 GB</option><option :value="80">80 GB</option><option :value="120">120 GB</option><option :value="200">200 GB</option></select>
      </SettingsRow>
      <SettingsRow label="Auto-delete local match recordings" hint="Deletes pending local VODs and untracked files in your save folder on startup. Cloud-backed recordings are not affected.">
        <select v-model.number="settings.recordingRetentionDays" aria-label="Auto-delete local match recordings" class="uf-select is-inline" @change="debouncedSave"><option :value="0">Never (keep until uploaded or removed manually)</option><option :value="7">After 7 days (local-only, not on cloud)</option><option :value="14">After 14 days</option><option :value="30">After 30 days</option><option :value="60">After 60 days</option></select>
      </SettingsRow>
    </SettingsSection>

    <SettingsFreeUpSpace :highlight-id="highlightSection" :format-bytes="formatBytes" />
  </div>
  <div v-else class="space-y-4">
    <SettingsStatusStrip :items="statusItems" />

    <div class="-mt-1">
      <button
        type="button"
        class="text-xs font-medium text-gray-400 underline-offset-2 hover:text-gray-200 hover:underline"
        @click="router.push({ path: '/settings', query: { tab: 'advanced', section: 'obs' } })"
      >
        OBS &amp; capture setup
      </button>
    </div>

    <SettingsSection
      id="capture"
      title="Capture"
      hint="Recording mode, quality, and format"
      :highlight-id="highlightSection"
    >
      <div>
        <label class="mb-2 block text-xs font-medium text-gray-400">Record game modes</label>
        <div class="grid grid-cols-2 gap-2">
          <button
            v-for="mode in GAME_MODES"
            :key="mode.value"
            type="button"
            class="rounded-xl border px-3 py-2 text-left transition-all"
            :class="activeRecordedModes.includes(mode.value)
              ? 'border-red-500/25 bg-red-500/10 text-gray-100'
              : 'border-white/[0.10] bg-white/[0.02] text-gray-500 hover:border-white/[0.12] hover:text-gray-300'"
            @click="toggleMode(mode.value)"
          >
            <div class="flex items-center gap-2">
              <div class="flex h-4 w-4 items-center justify-center rounded border" :class="activeRecordedModes.includes(mode.value) ? 'border-red-500 bg-red-500 text-white' : 'border-white/[0.18] bg-transparent text-transparent'">
                <svg class="h-2.5 w-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" stroke-width="3" d="M5 13l4 4L19 7" />
                </svg>
              </div>
              <div class="min-w-0">
                <p class="truncate text-xs font-semibold">{{ mode.label }}</p>
                <p v-if="mode.hint" class="mt-0.5 text-[12px] text-gray-600">{{ mode.hint }}</p>
              </div>
            </div>
          </button>
        </div>
        <p class="mt-2 text-xs text-gray-600">{{ modeHint }}</p>
      </div>

      <div v-if="settings.primaryGame === 'cs2'" class="rounded-2xl border border-orange-500/20 bg-orange-500/[0.05] p-4 space-y-3">
        <div>
          <p class="text-sm font-semibold text-white">CS2 demo recording</p>
          <p class="mt-1 text-xs text-gray-500 leading-relaxed">CS2 does not save your match demo by itself. Download it in CS2 (Watch → Your Matches) and attach it to the match. Highlight clips (3K/ace/clutch) are then cut from your VOD using the demo.</p>
        </div>
        <div>
          <label class="mb-1 block text-xs text-gray-400">Steam / in-game name (for clip matching)</label>
          <input
            v-model="cs2SteamNameField"
            type="text"
            placeholder="Auto-detect from Steam"
            class="w-full rounded-xl border border-white/[0.10] bg-black/30 px-3 py-2 text-xs text-gray-200 placeholder:text-gray-600 focus:border-orange-500/40 focus:outline-none"
            @change="debouncedSave()"
          />
          <p class="mt-1 text-[12px] text-gray-600">Only needed if clips miss your kills — must match your CS2 name.</p>
        </div>
        <div>
          <label class="mb-1 block text-xs text-gray-400">Demo folder</label>
          <p class="text-[12px] font-mono text-gray-500 truncate mb-2">{{ settings.cs2DemoDir || 'Auto-detect via Steam' }}</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" class="rounded-xl border border-white/[0.10] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-300 hover:text-white transition-colors" :disabled="cs2Detecting" @click="detectCs2DemoDir">
              {{ cs2Detecting ? 'Detecting…' : 'Detect folder' }}
            </button>
            <button type="button" class="rounded-xl border border-white/[0.10] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-gray-300 hover:text-white transition-colors" @click="browseCs2DemoDir">Browse…</button>
            <button type="button" class="rounded-xl border border-orange-500/20 bg-orange-500/10 px-3 py-1.5 text-xs font-medium text-orange-300 hover:bg-orange-500/20 transition-colors" @click="openCs2Analyze">Open web uploader</button>
          </div>
        </div>
      </div>

      <div v-else-if="settings.primaryGame === 'deadlock'" class="rounded-2xl border border-teal-500/20 bg-teal-500/[0.05] p-4 space-y-3">
        <div>
          <p class="text-sm font-semibold text-white">Deadlock recording</p>
          <p class="mt-1 text-xs text-gray-500 leading-relaxed">
            UpForge watches Steam&apos;s local cache for match data and downloads replays from Valve when available. Use borderless windowed mode for OBS capture.
          </p>
        </div>
        <SettingsDeadlockDiagnostics />
      </div>

      <div class="space-y-3 border-t border-white/[0.06] pt-4">
        <div>
          <p class="text-sm font-semibold text-white">Recording format</p>
          <p class="mt-1 text-xs text-gray-500">Applied to OBS when a match starts. OBS records at high quality, so file size changes with what is on screen. Never above your screen size.</p>
        </div>
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button
            type="button"
            class="rounded-lg border px-3 py-3 text-left transition-colors"
            :class="settings.recordingPreset === 'coaching'
              ? 'border-white/[0.20] bg-white/[0.06]'
              : 'border-white/[0.08] bg-transparent hover:border-white/[0.12]'"
            @click="setRecordingPreset('coaching')"
          >
            <p class="text-xs font-semibold text-gray-100">Coaching</p>
            <p class="mt-1 text-[12px] font-medium text-gray-300">{{ settings.recordingLight ? '720p' : '1080p' }} · 30 fps</p>
            <p class="mt-1.5 text-[12px] text-gray-600">{{ settings.recordingLight ? 'Lighter recording for slower PCs. About 45 MB a minute.' : 'Sharp clips and full AI analysis. About 90 MB a minute.' }}</p>
          </button>
          <button
            type="button"
            class="rounded-lg border px-3 py-3 text-left transition-colors"
            :class="settings.recordingPreset === 'creator'
              ? 'border-white/[0.20] bg-white/[0.06]'
              : 'border-white/[0.08] bg-transparent hover:border-white/[0.12]'"
            @click="setRecordingPreset('creator')"
          >
            <div class="flex items-center gap-2">
              <p class="text-xs font-semibold text-gray-100">Creator</p>
              <span v-if="!hasProAccess" class="text-[12px] font-semibold uppercase tracking-wide text-gray-500">Pro</span>
            </div>
            <p class="mt-1 text-[12px] font-medium text-gray-300">
              {{ settings.recordingPreset === 'creator' && settings.recordingQuality === '720p'
                ? '720p · 30 fps'
                : '1080p · 60 fps' }}
            </p>
            <p class="mt-1.5 text-[12px] text-gray-600">
              <template v-if="hasProAccess">Higher quality local VODs. Resolution syncs to OBS.</template>
              <template v-else>Pro feature. Higher quality for streaming and content creation.</template>
            </p>
          </button>
        </div>
        <p v-if="!hasProAccess" class="text-[12px] text-gray-500">
          Creator recording (1080p · 60 fps) is on Pro.
          <button type="button" class="underline hover:text-gray-300" @click="openUpgrade">See plans</button>
        </p>
        <div
          v-if="hasProAccess && settings.recordingPreset === 'creator'"
          class="grid grid-cols-2 gap-2"
        >
          <button
            type="button"
            class="rounded-lg border px-3 py-2 text-left transition-colors"
            :class="settings.recordingQuality === '720p'
              ? 'border-white/[0.20] bg-white/[0.06]'
              : 'border-white/[0.08] bg-transparent hover:border-white/[0.12]'"
            @click="setCreatorQuality('720p')"
          >
            <p class="text-xs font-semibold text-gray-100">720p</p>
            <p class="mt-0.5 text-[12px] text-gray-500">30 fps · about 45 MB a minute</p>
          </button>
          <button
            type="button"
            class="rounded-lg border px-3 py-2 text-left transition-colors"
            :class="settings.recordingQuality !== '720p'
              ? 'border-white/[0.20] bg-white/[0.06]'
              : 'border-white/[0.08] bg-transparent hover:border-white/[0.12]'"
            @click="setCreatorQuality('1080p')"
          >
            <p class="text-xs font-semibold text-gray-100">1080p</p>
            <p class="mt-0.5 text-[12px] text-gray-500">60 fps · about 135 MB a minute</p>
          </button>
        </div>
        <p v-if="settings.recordingPreset === 'creator'" class="text-[12px] text-gray-600">
          Coaching uploads are compressed automatically. Your local file stays at full quality.
        </p>
        <SettingsRow v-if="settings.recordingPreset === 'coaching'" label="Lighter recording (720p)" :hint="LIGHT_RECORDING_HINT">
          <SettingsToggle label="Lighter recording (720p)" :on="settings.recordingLight === true" @click="setRecordingLight(!settings.recordingLight)" />
        </SettingsRow>
        <SettingsRow label="Audio" :hint="AUDIO_HINT" />
        <SettingsRow label="Game sound only (beta)" :hint="GAME_SOUND_ONLY_HINT">
          <SettingsToggle label="Game sound only (beta)" :on="settings.gameSoundOnly === true" @click="toggleGameSoundOnly()" />
        </SettingsRow>
        <SettingsRow
          label="Record full match VODs"
          hint="Off = replay-buffer kill clips only. No AI match coaching without a VOD."
        >
          <SettingsToggle label="Record full match VODs" :on="settings.fullMatchRecording !== false" @click="toggleFullMatchRecording()" />
        </SettingsRow>
        <div>
          <p class="text-xs font-semibold text-gray-100">Clip length</p>
          <p class="mt-0.5 text-[12px] text-gray-500">{{ clipLengthHint }}</p>
          <div class="mt-2 flex gap-2" role="group" aria-label="Clip length">
            <button
              v-for="len in clipLengthChoices"
              :key="len"
              type="button"
              class="rounded-xl border px-3 py-2 text-xs"
              :class="settings.obsReplayBufferSeconds === len ? 'border-white/30 text-white' : 'border-white/[0.08] text-gray-400'"
              :aria-pressed="settings.obsReplayBufferSeconds === len"
              @click="setClipLength(len)"
            >Last {{ len }} s</button>
          </div>
        </div>
        <SettingsRow label="Clips in other modes" hint="Off by default. Modes you don't record (like Deathmatch or Wingman) still keep clips: no full video, just the clip hotkey and live clips.">
          <SettingsToggle label="Clips in other modes" :on="settings.clipsInOtherModes === true" @click="toggleClipsInOtherModes()" />
        </SettingsRow>
        <SettingsRow label="Save live clips automatically" hint="Off by default. When you record clips only (no full match), UpForge also saves a clip after your CS2 kills and at the end of each VALORANT round. Off = only the clip hotkey saves.">
          <SettingsToggle label="Save live clips automatically" :on="settings.liveAutoClips === true" @click="toggleLiveAutoClips()" />
        </SettingsRow>
      </div>
    </SettingsSection>

    <SettingsSection
      id="storage"
      title="Storage &amp; clips"
      hint="Save location, disk usage, highlights, and cleanup"
      :highlight-id="highlightSection"
    >
      <div>
        <label class="mb-1 block text-xs text-gray-400">Save location</label>
        <div class="flex gap-2">
          <input :value="settings.effectiveSavePath ?? settings.savePath" readonly class="min-w-0 flex-1 truncate rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-gray-400" />
          <button type="button" class="rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-300 transition-colors hover:border-white/[0.14] hover:text-white" @click="changeSavePath">Change</button>
        </div>
        <p v-if="settings.recordingPathWarning" role="alert" class="mt-2 text-xs text-amber-300">
          Your previous save location was inside the app installation folder. New recordings use the safe location shown above. Existing files have not been moved.
        </p>
        <p class="mt-1 text-xs text-gray-500">Keep recordings outside the UpForge installation folder to protect them during app updates.</p>
        <p class="mt-1 text-xs text-gray-500">Choose a storage folder; UpForge creates a recordings folder for each profile. Existing recordings stay in their current location.</p>
      </div>

      <div
        class="space-y-3 rounded-lg border p-3"
        :class="diskSpaceCritical
          ? 'border-red-500/25 bg-red-500/[0.04]'
          : diskSpaceLow
            ? 'border-orange-500/20 bg-orange-500/[0.04]'
            : 'border-white/[0.08] bg-transparent'"
      >
        <div class="flex items-center justify-between gap-3">
          <div>
            <p class="text-xs font-medium text-gray-300">Storage usage</p>
            <p class="mt-1 text-xs" :class="diskSpaceCritical ? 'text-red-300/90' : diskSpaceLow ? 'text-orange-300/90' : 'text-gray-500'">{{ storageSummary }}</p>
            <p v-if="storageEstimateLabel" class="mt-1 text-[12px] text-gray-600">{{ storageEstimateLabel }}</p>
          </div>
          <button type="button" class="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs font-medium text-gray-300 transition-colors hover:border-white/[0.14] hover:text-white" @click="openRecordingsFolder">Open folder</button>
        </div>
        <p v-if="diskSpaceLow" class="text-[12px] leading-relaxed text-orange-300/80">
          Low disk space can cut recordings short. Upload pending VODs to the cloud, then remove local copies you no longer need.
        </p>
        <div class="h-1.5 overflow-hidden rounded-full bg-white/[0.06]">
          <div
            class="h-full rounded-full transition-all"
            :style="{ width: storageUsagePercent + '%', backgroundColor: 'var(--game-accent, #ef4444)' }"
          />
        </div>
        <div class="mt-2 flex items-center justify-between text-[12px] text-gray-500">
          <span>Local budget</span>
          <span>{{ storageSoftLimitLabel }}</span>
        </div>
        <p class="mt-3 text-[12px] leading-relaxed text-gray-600">
          This is storage on your device, separate from your cloud allowance.
          After confirming a cloud upload, you can remove its local copy and keep reviewing from the cloud.
        </p>
        <div v-if="storageBreakdown.pendingCount > 0 || storageBreakdown.cloudBackedCount > 0 || storageBreakdown.orphanCount > 0 || storageBreakdown.legacyDuplicateBytes > 0" class="mt-3 space-y-2">
          <button
            v-if="storageBreakdown.pendingCount > 0"
            type="button"
            class="w-full rounded-xl border border-blue-500/25 bg-blue-500/10 px-3 py-2 text-xs font-medium text-blue-300 transition-colors hover:bg-blue-500/15 disabled:opacity-50"
            :disabled="storageBusy"
            @click="uploadPendingToCloud"
          >
            <span v-if="storageUploadProgress?.paused">Cloud backup paused — resumes after your match</span>
            <span v-else-if="storageUploadProgress">Uploading {{ storageUploadProgress.current }}/{{ storageUploadProgress.total }}…</span>
            <span v-else>Save {{ storageBreakdown.pendingCount }} pending to cloud ({{ formatBytes(storageBreakdown.pendingBytes) }})</span>
          </button>
          <button
            v-if="storageBreakdown.cloudBackedCount > 0"
            type="button"
            class="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs font-medium text-gray-300 transition-colors hover:border-white/[0.14] hover:text-white disabled:opacity-50"
            :disabled="storageBusy"
            @click="purgeCloudBackedLocals"
          >
            Remove {{ storageBreakdown.cloudBackedCount }} cloud-backed local file{{ storageBreakdown.cloudBackedCount === 1 ? '' : 's' }} ({{ formatBytes(storageBreakdown.cloudBackedBytes) }})
          </button>
          <button
            v-if="storageBreakdown.orphanCount > 0"
            type="button"
            class="w-full rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/15 disabled:opacity-50"
            :disabled="storageBusy"
            @click="purgeUntrackedRecordings"
          >
            Remove {{ storageBreakdown.orphanCount }} untracked file{{ storageBreakdown.orphanCount === 1 ? '' : 's' }} ({{ formatBytes(storageBreakdown.orphanBytes) }})
          </button>
        </div>
        <p v-if="storageBreakdown.legacyDuplicateBytes > 0" class="mt-2 text-[12px] text-gray-500">
          Legacy duplicate recordings ({{ formatBytes(storageBreakdown.legacyDuplicateBytes) }}) are removed automatically on launch.
        </p>
        <p v-if="storageMessage" class="mt-2 text-[12px]" :class="storageMessageError ? 'text-red-400' : 'text-green-400'">{{ storageMessage }}</p>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-400">Highlight clips to capture</label>
        <p class="mb-2 text-[12px] text-gray-600">Choose which moments UpForge auto-saves after each match. Manual hotkey clips ({{ clipHotkeyLabel }}) are always saved.</p>
        <div class="space-y-1.5">
          <button
            v-for="opt in clipCaptureOptions"
            :key="opt.key"
            type="button"
            class="flex w-full items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-left transition-colors hover:border-white/[0.16]"
            @click="toggleClipCapture(opt.key)"
          >
            <span class="min-w-0">
              <span class="block text-xs font-medium text-gray-200">{{ opt.label }}</span>
              <span class="block text-[12px] text-gray-600">{{ opt.hint }}</span>
            </span>
            <SettingsToggle :label="opt.label" :on="!!settings.clipCapture?.[opt.key]" @click.stop="toggleClipCapture(opt.key)" />
          </button>
        </div>
      </div>

      <SettingsRow label="Show UpForge logo on clips" :hint="clipWatermarkHint">
        <SettingsToggle label="Show UpForge logo on clips" :on="!hasProAccess || settings.showClipWatermark !== false" :disabled="!hasProAccess" @click="toggleClipWatermark" />
      </SettingsRow>

      <div>
        <label class="mb-1 block text-xs text-gray-400">Auto-delete local clips</label>
        <select v-model.number="settings.clipRetentionDays" class="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-red-500/30 focus:outline-none" @change="debouncedSave">
          <option :value="0">Never (keep all clips)</option>
          <option :value="7">After 7 days</option>
          <option :value="14">After 14 days</option>
          <option :value="30">After 30 days</option>
          <option :value="60">After 60 days</option>
        </select>
        <p class="mt-1 text-xs text-gray-600">Local-only clips older than this are deleted on startup. Favourites are kept.</p>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-400">Auto-delete routine kill clips</label>
        <select v-model.number="settings.clipKillRetentionDays" class="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-red-500/30 focus:outline-none" @change="debouncedSave">
          <option :value="0">Never</option>
          <option :value="7">After 7 days</option>
          <option :value="14">After 14 days</option>
          <option :value="30">After 30 days</option>
        </select>
        <p class="mt-1 text-xs text-gray-600">Removes old 1K kill clips only. Clutches, aces, multikills, bookmarks and favourites are kept.</p>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-400">Recordings folder limit</label>
        <select v-model.number="settings.recordingStorageCapGb" class="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-red-500/30 focus:outline-none" @change="debouncedSave">
          <option :value="10">10 GB</option><option :value="20">20 GB</option><option :value="40">40 GB</option><option :value="80">80 GB</option><option :value="120">120 GB</option><option :value="200">200 GB</option>
        </select>
        <p class="mt-1 text-xs text-gray-600">When match recordings pass this size, the oldest analysed matches already in the cloud are cleared from this PC. Recordings only on this PC are never cleared — you get a notice instead.</p>
      </div>

      <div>
        <label class="mb-1 block text-xs text-gray-400">Auto-delete local match recordings</label>
        <select v-model.number="settings.recordingRetentionDays" class="w-full rounded-xl border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-xs text-white focus:border-red-500/30 focus:outline-none" @change="debouncedSave">
          <option :value="0">Never (keep until uploaded or removed manually)</option>
          <option :value="7">After 7 days (local-only, not on cloud)</option>
          <option :value="14">After 14 days</option>
          <option :value="30">After 30 days</option>
          <option :value="60">After 60 days</option>
        </select>
        <p class="mt-1 text-xs text-gray-600">Deletes pending local VODs and untracked files in your save folder on startup. Cloud-backed recordings are not affected.</p>
      </div>
    </SettingsSection>
  </div>
</template>
