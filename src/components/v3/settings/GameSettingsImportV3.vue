<script setup lang="ts">
/**
 * Settings › Trainer › "Import from your game": find the player's own Valorant / CS2 / Deadlock settings files on
 * this PC (read-only, nothing uploaded), show what was found, and save it for the trainer only after they press
 * "Use these". Below it, a converter for a game the trainer cannot read ("CS2 at 1.2 with 800 DPI").
 * The crosshair-code paste field stays in the crosshair editor as the fallback.
 */
import { computed, ref } from 'vue'
import { useSettings } from '../../../composables/useSettings'
import type { FoundGameSettings } from '../../../lib/game-settings-import'
import { TRAINER_GAMES, TRAINER_GAME_LABELS, isTrainerGame, type TrainerGame } from '../../../lib/trainer-games'
import { cmPer360, convertSensitivity } from '../../../lib/sens-converter'
import { trainerSensitivityInRange } from '../../../lib/trainer-mouse-limits'
import CrosshairPreview from '../practice/CrosshairPreview.vue'

const props = defineProps<{
  /** Off Windows the games never ran, so there is nothing to find (the button explains instead). */
  canScan: boolean
  /** Harness / screenshot only: show these instead of scanning. */
  preset?: FoundGameSettings[]
}>()

const { settings, debouncedSave, selectTrainerGame } = useSettings()

type ScanState = 'idle' | 'scanning' | 'done' | 'error'
const scanState = ref<ScanState>(props.preset ? 'done' : 'idle')
const found = ref<FoundGameSettings[]>(props.preset ?? [])
const applied = ref<string | null>(null)

async function scan(): Promise<void> {
  scanState.value = 'scanning'
  applied.value = null
  try {
    found.value = await window.api.settings.scanGameImports()
    scanState.value = 'done'
  } catch {
    found.value = []
    scanState.value = 'error'
  }
}

function savedLabel(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : `saved ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
}

function canUse(f: FoundGameSettings): boolean {
  return f.sensitivity !== null || f.crosshair !== null
}

/** Save what was found: the trainer moves to that game's scale with that sensitivity (and Valorant's scoped / crosshair). */
async function use(f: FoundGameSettings): Promise<void> {
  if (!isTrainerGame(f.game)) return
  await selectTrainerGame(f.game)
  if (f.sensitivity !== null) settings.trainerMouse.sensitivity = trainerSensitivityInRange(f.sensitivity)
  if (f.scopedMultiplier !== null) settings.trainerMouse.scopedMultiplier = f.scopedMultiplier
  if (f.crosshair) settings.crosshairSettings = { ...f.crosshair }
  debouncedSave()
  applied.value = f.game
}

// ── Converter ────────────────────────────────────────────────────────────────
const fromGame = ref<TrainerGame>('cs2')
const fromSens = ref<number | null>(null)
const fromDpi = ref<number | null>(settings.trainerMouse.dpi || 800)
const trainerGame = computed(() => settings.trainerMouse.game as TrainerGame)
const converted = computed(() => {
  if (!fromSens.value || !fromDpi.value || !settings.trainerMouse.dpi) return null
  return convertSensitivity(fromSens.value, fromGame.value, fromDpi.value, trainerGame.value, settings.trainerMouse.dpi)
})
const convertedCm = computed(() => (fromSens.value && fromDpi.value ? cmPer360(fromSens.value, fromGame.value, fromDpi.value) : null))
const convertedApplied = ref(false)
function useConverted(): void {
  if (converted.value === null) return
  settings.trainerMouse.sensitivity = trainerSensitivityInRange(converted.value)
  debouncedSave()
  convertedApplied.value = true
}
</script>

<template>
  <div class="uf-gsi">
    <div class="uf-field">
      <div class="uf-set-row">
        <div class="uf-set-row-text">
          <span class="uf-t3">Import from your game</span>
          <span class="uf-t4">Reads the settings files Valorant, CS2 and Deadlock keep on this PC. Nothing is uploaded, and nothing changes until you press Use these.</span>
        </div>
        <button type="button" class="uf-btn-secondary uf-set-btn" :disabled="!canScan || scanState === 'scanning'" @click="scan">
          {{ scanState === 'scanning' ? 'Looking…' : scanState === 'done' ? 'Look again' : 'Find my settings' }}
        </button>
      </div>
      <p v-if="!canScan" class="uf-t4">Import works on Windows, where the games are installed. Type your sensitivity and paste your crosshair code below.</p>
      <p v-else-if="scanState === 'error'" class="uf-note is-bad" role="alert">Could not read the settings folders. Type your sensitivity and paste your crosshair code below.</p>
      <p v-else-if="scanState === 'done' && found.length === 0" class="uf-t4">No settings files found. Play a match once with the game, close it, then look again. Or type your sensitivity and paste your crosshair code below.</p>
    </div>

    <div v-for="f in found" :key="f.game" class="uf-gsi-game">
      <div class="uf-gsi-head">
        <span class="uf-t3">{{ TRAINER_GAME_LABELS[f.game] }}</span>
        <span class="uf-t4">{{ savedLabel(f.savedAt) }}<template v-if="f.accounts > 1"> · newest of {{ f.accounts }} accounts</template></span>
      </div>
      <div class="uf-gsi-body">
        <dl class="uf-gsi-facts">
          <div><dt class="uf-t4">Sensitivity</dt><dd class="uf-num">{{ f.sensitivity ?? '—' }}</dd></div>
          <div v-if="f.scopedMultiplier !== null"><dt class="uf-t4">Scoped multiplier</dt><dd class="uf-num">{{ f.scopedMultiplier }}</dd></div>
          <div v-if="f.crosshair"><dt class="uf-t4">Crosshair</dt><dd>{{ f.crosshairName ?? 'In use' }}</dd></div>
        </dl>
        <div v-if="f.crosshair" class="uf-gsi-xh"><CrosshairPreview :settings="f.crosshair" :scale="2" :size="72" /></div>
      </div>
      <p v-for="note in f.notes" :key="note" class="uf-t4">{{ note }}</p>
      <div class="uf-set-row">
        <span v-if="applied === f.game" class="uf-t4" role="status">Saved. Your next drill uses these.</span>
        <span v-else class="uf-t4">The trainer switches to {{ TRAINER_GAME_LABELS[f.game] }}'s scale.</span>
        <button type="button" class="uf-btn-secondary uf-set-btn" :disabled="!canUse(f)" @click="use(f)">Use these</button>
      </div>
    </div>

    <div class="uf-field">
      <span class="uf-t3">Convert from another game</span>
      <div class="uf-gsi-convert">
        <label class="uf-t4">I play
          <select v-model="fromGame" class="uf-select is-inline" aria-label="Game you play" @change="convertedApplied = false">
            <option v-for="g in TRAINER_GAMES" :key="g" :value="g">{{ TRAINER_GAME_LABELS[g] }}</option>
          </select>
        </label>
        <label class="uf-t4">at
          <input v-model.number="fromSens" type="number" min="0.001" step="0.01" placeholder="1.2" class="uf-input is-mono" style="width: 90px" aria-label="Sensitivity in that game" @input="convertedApplied = false">
        </label>
        <label class="uf-t4">with
          <input v-model.number="fromDpi" type="number" min="100" step="100" class="uf-input is-mono" style="width: 90px" aria-label="Mouse DPI in that game" @input="convertedApplied = false"> DPI
        </label>
      </div>
      <div v-if="converted !== null" class="uf-set-row">
        <span class="uf-t4">= <span class="uf-num uf-t3">{{ converted }}</span> in {{ TRAINER_GAME_LABELS[trainerGame] }} numbers at your {{ settings.trainerMouse.dpi }} DPI<template v-if="convertedCm !== null"> · {{ convertedCm }} cm per 360°</template></span>
        <span v-if="convertedApplied" class="uf-t4" role="status">Saved.</span>
        <button v-else type="button" class="uf-btn-secondary uf-set-btn" @click="useConverted">Use {{ converted }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.uf-gsi { display: flex; flex-direction: column; gap: 14px; }
.uf-gsi-game { display: flex; flex-direction: column; gap: 6px; padding-top: 12px; border-top: 1px solid rgba(255, 255, 255, 0.08); }
.uf-gsi-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.uf-gsi-body { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.uf-gsi-facts { display: flex; gap: 24px; margin: 0; }
.uf-gsi-facts dd { margin: 2px 0 0; }
.uf-gsi-xh { flex: none; }
.uf-gsi-convert { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.uf-gsi-convert label { display: inline-flex; align-items: center; gap: 6px; }
</style>
