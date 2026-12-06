<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AUTO_SAVE_LABEL, createAutoSaver, plainCopy, type AutoSaveState } from '../../lib/auto-save'
import type { CoachingPreferences } from '../../lib/coaching-preferences'
import { coachingSkipMessage, coachingSkipNeedsDiscord } from '../../lib/coaching-preferences'
import { useRouter } from 'vue-router'
import { DISCORD_LINK_ROUTE } from './discord-link'
import SettingsSection from './SettingsSection.vue'
import { uiV3 } from '../../lib/ui-v3'
import { readCache, writeCache } from '../../lib/stale-cache'
import SettingsRow from './SettingsRow.vue'
import SettingsToggle from './SettingsToggle.vue'

/** Last loaded preferences: drawn at once on the next visit, then refreshed (was "Loading…" for seconds). */
const CACHE_KEY = 'settings:coaching-preferences'
function cachedPreferences(): CoachingPreferences | null {
  const v = readCache<CoachingPreferences>(CACHE_KEY)?.value as Partial<CoachingPreferences> | undefined
  return v && typeof v.mode === 'string' && typeof v.daily_limit === 'number'
    && typeof v.pregame_enabled === 'boolean' && typeof v.postgame_enabled === 'boolean' ? v as CoachingPreferences : null
}

const preferences = ref<CoachingPreferences | null>(null)
const busy = ref(false)
const message = ref('')
// Pre-game skip because Discord isn't linked: offer a straight link to the Discord row.
const needsDiscord = ref(false)
const router = useRouter()
function openDiscordRow() { router.push(DISCORD_LINK_ROUTE).catch(() => {}) }
// Saves on change like every other switch in Settings, with the state shown beside the controls.
const saveState = ref<AutoSaveState>('idle')
const validLimit = (p: CoachingPreferences) => Number.isInteger(p.daily_limit) && p.daily_limit >= 1 && p.daily_limit <= 5
const saver = createAutoSaver<CoachingPreferences>({
  save: value => window.api.coaching.savePreferences(plainCopy(value)),
  onState: state => { saveState.value = state },
  delayMs: 600,
  valid: validLimit,
})
watch(preferences, value => { if (value) saver.schedule(value) }, { deep: true })
watch(saveState, (state) => { if (state === 'saved' && preferences.value) writeCache(CACHE_KEY, plainCopy(preferences.value)) })
onMounted(async () => {
  const cached = cachedPreferences()
  if (cached) { saver.markSaved(cached); preferences.value = plainCopy(cached) }
  try {
    const loaded = await window.api.coaching.preferences()
    writeCache(CACHE_KEY, plainCopy(loaded))
    // Keep anything changed while the fresh copy loaded (it is saving); otherwise show the fresh copy.
    if (!cached || !preferences.value || JSON.stringify(plainCopy(preferences.value)) === JSON.stringify(cached)) {
      saver.markSaved(loaded)
      preferences.value = loaded
    }
  } catch { if (!cached) message.value = 'Could not load coaching preferences. Reopen Settings to try again.' }
})
onBeforeUnmount(() => { void saver.flush(); saver.dispose() })
async function save() {
  if (!preferences.value) return
  busy.value = true
  needsDiscord.value = false
  try {
    preferences.value = await window.api.coaching.savePreferences(plainCopy(preferences.value))
    message.value = 'Coaching preferences saved.'
  } catch { message.value = 'Could not save preferences. Your previous settings still apply.' }
  finally { busy.value = false }
}
async function pregame() {
  busy.value = true
  try {
    const result = await window.api.coaching.pregame()
    message.value = result.discord_sent ? 'Brief sent to Discord.' : coachingSkipMessage(result.reason)
    needsDiscord.value = !result.discord_sent && coachingSkipNeedsDiscord(result.reason)
  } catch { message.value = 'Could not request the brief. Try again later.'; needsDiscord.value = false }
  finally { busy.value = false }
}
</script>

<template>
  <SettingsSection title="Coaching briefs" hint="Control Valorant pre-game DMs and post-game AI debriefs across your account.">
    <fieldset v-if="preferences && uiV3" :disabled="busy" class="uf-set-fieldset">
      <div class="uf-set-row">
        <div class="uf-set-row-text">
          <p class="uf-t3">Delivery</p>
          <p class="uf-t4">Smart skips repeated advice and waits 90 minutes between briefs of each type. Automatic post-game coaching needs at least six captured rounds and three first kills or first deaths. Manual requests still use your plan allowance.</p>
        </div>
        <div class="uf-set-ctl">
          <select v-model="preferences.mode" class="uf-select is-inline" aria-label="Delivery">
            <option value="smart">Smart</option>
            <option value="manual">Manual only</option>
            <option value="off">Off</option>
          </select>
        </div>
      </div>
      <!-- Same switch as every other on/off setting (no checkboxes mixed in). -->
      <SettingsRow label="Pre-game briefs in Discord">
        <SettingsToggle label="Pre-game briefs in Discord" :on="preferences.pregame_enabled" @click="preferences.pregame_enabled = !preferences.pregame_enabled" />
      </SettingsRow>
      <SettingsRow label="Post-game AI debriefs in the app and Discord">
        <SettingsToggle label="Post-game AI debriefs in the app and Discord" :on="preferences.postgame_enabled" @click="preferences.postgame_enabled = !preferences.postgame_enabled" />
      </SettingsRow>
      <div class="uf-set-row">
        <div class="uf-set-row-text"><p class="uf-t3">Automatic briefs per day, per type (UTC)</p></div>
        <div class="uf-set-ctl"><input v-model.number="preferences.daily_limit" type="number" min="1" max="5" class="uf-input" style="width: 72px" aria-label="Automatic briefs per day"></div>
      </div>
      <p v-if="saveState !== 'idle'" class="uf-t4" :class="saveState === 'failed' || saveState === 'invalid' ? 'uf-tone-warn' : ''" role="status" aria-live="polite">
        {{ saveState === 'invalid' ? 'Not saved yet: automatic briefs per day must be 1 to 5.' : AUTO_SAVE_LABEL[saveState] }}
        <button v-if="saveState === 'failed'" type="button" class="uf-link" @click="saver.flush()">Retry</button>
      </p>
      <div class="uf-set-actions">
        <button type="button" class="uf-btn-secondary uf-set-btn" @click="pregame">Request current pre-game brief</button>
      </div>
      <p class="uf-t4">Request a post-game debrief from the match screen. Pre-game briefs use saved advice and do not spend AI credits.</p>
    </fieldset>
    <fieldset v-else-if="preferences" :disabled="busy" class="space-y-3 text-xs text-gray-300 disabled:opacity-60">
      <label class="flex items-center justify-between gap-4">
        Delivery
        <select v-model="preferences.mode" class="rounded border border-white/15 bg-[#181818] p-2">
          <option value="smart">Smart</option>
          <option value="manual">Manual only</option>
          <option value="off">Off</option>
        </select>
      </label>
      <p class="text-gray-500">Smart skips repeated advice and waits 90 minutes between briefs of each type. Automatic post-game coaching needs at least six captured rounds and three first kills or first deaths. Manual requests still use your plan allowance.</p>
      <label class="flex items-center gap-2"><input v-model="preferences.pregame_enabled" type="checkbox"> Pre-game briefs in Discord</label>
      <label class="flex items-center gap-2"><input v-model="preferences.postgame_enabled" type="checkbox"> Post-game AI debriefs in the app and Discord</label>
      <label class="flex items-center justify-between gap-4">
        Automatic briefs per day, per type (UTC)
        <input v-model.number="preferences.daily_limit" type="number" min="1" max="5" class="w-16 rounded border border-white/15 bg-[#181818] p-2">
      </label>
      <div class="flex flex-wrap gap-2">
        <button type="button" class="rounded bg-white/10 px-3 py-2 hover:bg-white/15" @click="save">Save preferences</button>
        <button type="button" class="rounded border border-white/15 px-3 py-2" @click="pregame">Request current pre-game brief</button>
      </div>
      <p class="text-gray-500">Request a post-game debrief from the match screen. Pre-game briefs use saved advice and do not spend AI credits.</p>
    </fieldset>
    <p v-else-if="!message" :class="uiV3 ? 'uf-t4' : 'text-xs text-gray-500'" aria-busy="true">Loading preferences…</p>
    <p v-if="message && uiV3" role="status" class="uf-note">{{ message }}<template v-if="needsDiscord"> <button type="button" class="uf-link" @click="openDiscordRow">Link Discord →</button></template></p>
    <p v-else-if="message" role="status" class="mt-2 text-xs text-gray-300">{{ message }}</p>
  </SettingsSection>
</template>
