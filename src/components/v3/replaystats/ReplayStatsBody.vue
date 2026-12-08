<script setup lang="ts">
/**
 * Shooting, movement and utility, the part under the header: the coach lines, per-weapon first bullet
 * (stopped vs moving) and hit rate by bullet, movement near enemies, and what each ability did.
 * `compact` is the match page block (one match): lines, movement and first bullet only.
 * Each section hides when its data is null or too thin.
 */
import { computed } from 'vue'
import { EMPTY_LINE, isEmpty, movementView, sampleLine, unusedLine, utilityRows, weaponRows, type ReplayStats } from './replay-stats'

const props = withDefaults(defineProps<{ stats: ReplayStats | null; compact?: boolean }>(), { compact: false })

const empty = computed(() => isEmpty(props.stats))
const s = computed(() => props.stats as ReplayStats)
const movement = computed(() => (empty.value ? null : movementView(s.value.movement, s.value.lines)))
const weapons = computed(() => (empty.value ? [] : weaponRows(s.value.weapons, props.compact ? 2 : 6)))
const utility = computed(() => (empty.value || props.compact ? [] : utilityRows(s.value.utility)))
const unused = computed(() => (empty.value ? null : unusedLine(s.value.unused_ability_deaths)))
const lines = computed(() => (empty.value ? [] : s.value.lines))
</script>

<template>
  <p v-if="empty" class="uf-t2 rsb-empty" data-testid="replay-stats-empty">{{ EMPTY_LINE }}</p>
  <div v-else class="rsb" :class="{ 'is-compact': compact }" data-testid="replay-stats-loaded">
    <div v-if="lines.length || !compact" class="rsb-lead">
      <p v-for="(l, i) in lines" :key="l" class="rsb-line" :class="i === 0 && !compact ? 'uf-t1' : 'uf-t3'">{{ l }}</p>
      <span v-if="!compact" class="uf-t4 rsb-faint">{{ sampleLine(s) }} with a replay</span>
    </div>

    <div class="rsb-grid">
      <section v-if="weapons.length" class="rsb-col" aria-label="Shooting">
        <span class="uf-label">Shooting</span>
        <span class="uf-t4 rsb-faint">First bullet of each fight: how often it hit when you had stopped moving, and when you were still moving.</span>
        <div v-for="w in weapons" :key="w.weapon" class="rsb-weapon" data-testid="replay-stats-weapon">
          <div class="rsb-row-head">
            <span class="uf-t3">{{ w.weapon }}</span>
            <span class="uf-t4 rsb-faint uf-num">{{ w.shots }}<template v-for="f in w.facts" :key="f"> · {{ f }}</template></span>
          </div>
          <div class="rsb-bars" :class="{ 'has-spray': !compact && w.spray.length }">
            <div v-if="w.firstShot.length" class="rsb-barset" :aria-label="`${w.weapon} first bullet`">
              <span class="uf-t4 rsb-faint">First bullet hits</span>
              <div v-for="b in w.firstShot" :key="b.key" class="rsb-bar">
                <span class="uf-t4">{{ b.label }}</span>
                <span class="rsb-track"><i :class="`is-${b.key}`" :style="{ width: `${b.pct}%` }" /></span>
                <b class="uf-t4 uf-num">{{ b.pct }}%</b>
              </div>
            </div>
            <div v-if="!compact && w.spray.length" class="rsb-barset" :aria-label="`${w.weapon} hits by bullet`">
              <span class="uf-t4 rsb-faint">Hits by bullet in a spray</span>
              <div v-for="b in w.spray" :key="b.key" class="rsb-bar">
                <span class="uf-t4">{{ b.label }}</span>
                <span class="rsb-track"><i class="is-spray" :style="{ width: `${b.pct}%` }" /></span>
                <b class="uf-t4 uf-num">{{ b.pct }}%</b>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div class="rsb-col">
        <section v-if="movement" class="rsb-sec" aria-label="Movement">
          <span class="uf-label">Movement</span>
          <p v-if="movement.ran" class="uf-t3 rsb-line">{{ movement.ran }}</p>
          <p v-if="movement.still" class="uf-t3 rsb-line">{{ movement.still }}</p>
          <span v-if="!compact" class="uf-t4 rsb-faint">Running makes footsteps enemies can hear. Stopping before you shoot makes the first bullet land.</span>
        </section>

        <section v-if="utility.length || (unused && !compact)" class="rsb-sec" aria-label="Utility">
          <span class="uf-label">Utility</span>
          <div v-for="u in utility" :key="u.key" class="rsb-ability" data-testid="replay-stats-ability">
            <div class="rsb-row-head">
              <span class="uf-t3"><b v-if="u.button" class="rsb-key uf-num">{{ u.button }}</b> {{ u.name }}</span>
              <span class="uf-t4 uf-num rsb-faint">{{ u.casts }}</span>
            </div>
            <span v-if="u.touchedPct != null" class="rsb-track is-thin"><i class="is-still" :style="{ width: `${u.touchedPct}%` }" /></span>
            <span v-if="u.facts.length" class="uf-t4">{{ u.facts.join(' · ') }}</span>
          </div>
          <p v-if="unused" class="uf-t3 rsb-line">{{ unused }}</p>
        </section>
        <p v-else-if="unused" class="uf-t3 rsb-line">{{ unused }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.rsb { display: flex; flex-direction: column; gap: 22px; }
.rsb-empty { margin: 0; max-width: 640px; }
.rsb-lead { display: flex; flex-direction: column; gap: 6px; max-width: 820px; }
.rsb-line { margin: 0; }
.rsb-faint { color: var(--uf-muted); }
.rsb-grid { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(260px, 1fr); gap: 40px; align-items: start; }
.rsb.is-compact .rsb-grid { grid-template-columns: minmax(0, 1fr) minmax(220px, 1fr); gap: 28px; }
.rsb-col { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
.rsb-sec { display: flex; flex-direction: column; gap: 8px; padding: 16px 0; border-top: 1px solid var(--uf-line); }
.rsb-col > .rsb-sec:first-child { border-top: 0; padding-top: 0; }
.rsb-weapon { display: flex; flex-direction: column; gap: 10px; padding: 14px 0; border-top: 1px solid var(--uf-line); }
.rsb-row-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.rsb-bars { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
.rsb-bars.has-spray { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.rsb-barset { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.rsb-bar { display: grid; grid-template-columns: 64px minmax(0, 1fr) 40px; align-items: center; gap: 10px; }
.rsb-bar > b { color: var(--uf-bone); font-weight: 600; text-align: right; }
.rsb-track { display: block; height: 6px; background: var(--uf-line); position: relative; }
.rsb-track.is-thin { height: 4px; }
.rsb-track > i { position: absolute; inset: 0 auto 0 0; display: block; }
.rsb-track .is-still { background: var(--uf-bone); }
.rsb-track .is-moving { background: var(--uf-loss); }
.rsb-track .is-spray { background: var(--uf-muted); }
.rsb-ability { display: flex; flex-direction: column; gap: 6px; padding: 8px 0; border-top: 1px solid var(--uf-line); }
.rsb-key { display: inline-block; min-width: 1.4em; color: var(--uf-muted); font-weight: 600; }
@media (max-width: 900px) { .rsb-grid, .rsb.is-compact .rsb-grid, .rsb-bars.has-spray { grid-template-columns: 1fr; } }
</style>
