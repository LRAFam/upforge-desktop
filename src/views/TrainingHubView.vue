<script setup lang="ts">
import { weeklyShareCardData } from '../lib/weekly-share-card'
import { priorTrainingSessions, comparableTrainingRuns, trainingComparisonRequest, resultHitsCell, isTrackingScenario, currentScoringVersion, withCurrentRulesBenchmark, withCurrentRulesBests } from '../lib/training-result-metrics'
import { ref, computed, onMounted, onUnmounted, nextTick, watch } from 'vue'
import { useLifetime } from '../composables/useLifetime'
import { useRouter, useRoute } from 'vue-router'
import type { TrainingHistory, CoachingDrill, TrainingBenchmark, SharedTrainingPlan } from '../env'
import { ACHIEVEMENTS, useAchievements } from '../composables/useAchievements'
import { asLaunchInfo, asNextDrillRequest, asSessionEnded, launchConfigFromInfo, launchTrainer, sessionEndedMessage, trainerLaunchConfig } from '../lib/trainer-launch'
import { asTrainerSyncOutcome, trainerRunSavedLabels, trainerUploadStatusLine, type TrainerSyncOutcome } from '../lib/trainer-sync'
import {
  type TrainerScenarioKey,
  RADAR_SCENARIO_KEYS,
  isBetaScenario,
  isScenarioForGame,
  resolveTrainerScenario,
  resolveTrainerDifficulty,
  resolveTrainerDuration,
} from '../lib/trainer-scenarios'
import {
  buildSessionSummary,
  sessionStepSettings,
  applyProgressionToDrill,
  guidedNextScenario,
  guidedResultStep,
  SESSION_AUTO_ADVANCE_SEC,
  type SessionDrill,
  type SessionStep,
  type SessionSummary,
} from '../lib/structured-session'
import { TRAINER_SCENARIOS } from '../lib/trainer-scenarios'
import { usePrimaryGame } from '../composables/usePrimaryGame'
import { scenarioIconUrl, TRAINING_CATEGORY_ICONS, TRAINING_ARTWORK } from '../lib/training-icons'
import TrainingIcon from '../components/training/TrainingIcon.vue'
import TrainingGuidedSessionHero from '../components/training/TrainingGuidedSessionHero.vue'
import TrainingVodStrip, { type VodDrill } from '../components/training/TrainingVodStrip.vue'
import TrainingScenarioCard from '../components/training/TrainingScenarioCard.vue'
import TrainingManualLaunchDialog from '../components/training/TrainingManualLaunchDialog.vue'
import { useManualTrainerLaunch } from '../composables/useManualTrainerLaunch'
import { useTrainerUploadStatus } from '../composables/useTrainerUploadStatus'
import TrainingLeaderboardsTab from '../components/training/TrainingLeaderboardsTab.vue'
import TrainingLoadoutsTab from '../components/training/TrainingLoadoutsTab.vue'
import PracticeV3 from './v3/PracticeV3.vue'
import type { PlayPlaylist } from '../components/v3/practice/PlaylistsV3.vue'
import { playlistSessionSteps } from '../lib/drill-playlists'
import { bestForSettings, bestGroup } from '../components/v3/practice/best-settings'
import { uiV3 } from '../lib/ui-v3'
import { readCache, writeCache } from '../lib/stale-cache'
import UfButton from '../components/v3/UfButton.vue'
import UfDialog from '../components/v3/UfDialog.vue'
import PracticeAnalyticsV3 from '../components/v3/practice/PracticeAnalyticsV3.vue'
import { deltaTone, pct, signed, toneColor } from '../components/v3/practice/practice-session-v3'
import { coachingDrillExtras, drillsForGame, matchDrillRows, oldScoringBests, oldScoringNote, planForGame, planWithFocusDrill, practiceOwnsTab, routeDrillToStart, type PracticeTab } from '../components/v3/practice/practice-v3'

const ICON_LOCK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>`
const ICON_TROPHY_SM = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M6 9H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h2"/><path d="M18 9h2a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-2"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2z"/></svg>`
import { useTrainerResultStore } from '../stores/trainerResult'
import { scenariosPlayedToday, usePracticeSessionStore } from '../stores/practiceSession'
import { ranTrainerToday, type RankUpNextStep, type RankUpState, type BenchmarkOutcome } from '../lib/rank-up-challenge'
import { expiredDrillRows, isExpiredDrill } from '../lib/expired-drills'
import { cleanDrillTitle } from '../components/v3/practice/practice-v3'
import { openWebFeature } from '../lib/web-explore-links'
import { mergePracticeData, practiceRefreshNotice, shouldCachePracticeData, type PracticeDataReply, type TrainerData } from '../lib/practice-trainer-data'
import { storeToRefs } from 'pinia'
import { useReloadWhenBackOnline } from '../composables/useReloadWhenBackOnline'
import { practiceActivity } from '../lib/trainer-achievements'
import { DAILY_CHALLENGE_SETTINGS, dailyChallengeDone, dailyChallengeFor } from '../lib/daily-challenge'

// ── Types ─────────────────────────────────────────────────────────────────────
interface SessionResult {
  scenario: ScenarioKey
  duration_seconds: number
  score: number
  accuracy_pct: number
  avg_reaction_ms: number
  consistency_score: number
  targets_hit: number
  targets_missed: number
  metadata?: Record<string, unknown>
  heatmap?: Array<{ x: number; y: number; hit: boolean }>
  completed_at: string
}

type ScenarioKey = TrainerScenarioKey
type ScenarioCategory = 'all' | 'aim' | 'reaction' | 'precision' | 'duel'

interface AssignedDrill {
  distances_m?: [number, number]
  scenario: ScenarioKey
  difficulty: 'easy' | 'medium' | 'hard' | 'pro'
  duration_seconds: number
  weakness: string
  weakness_score: number
  reason: string
  user_drill_id?: number
  /** Coaching drill from repeated match-stat problems: label, why line and stat line in the VOD strip. */
  from_matches?: boolean
  why?: string | null
  stat_line?: string | null
  stat_verification?: import('../lib/coaching-drill-stat').CoachingVerification
  beta?: boolean
}

// ── State ─────────────────────────────────────────────────────────────────────
const router = useRouter()
const appointmentRoute = useRoute()
let appointmentViewActive = true
onUnmounted(() => { appointmentViewActive = false })

const trainerResultStore = useTrainerResultStore()
// Guided session + runs seen this app session live in a store: every run opens the result screen,
// which unmounts this view.
const practiceSession = usePracticeSessionStore()
const launching = ref(false)
const drillRunning = ref(false)    // true from launch success → until result received
const showResultModal = ref(false) // completion modal
const isPB = ref(false) // whether last drill result is a personal best
const drillCardExporting = ref(false)
const drillCardDone = ref(false)
const weekCardExporting = ref(false)
const weekCardDone = ref(false)
const lastResult = ref<SessionResult | null>(null)
const lastPlayedDrill = ref<AssignedDrill | null>(null) // preserved after activeDrill cleared
const sessionHistory = ref<SessionResult[]>([])
const activeDrill = ref<AssignedDrill | null>(null)
const apiHistory = ref<TrainingHistory | null>(null)
const sharedTrainingPlan = ref<SharedTrainingPlan | null>(null)
const coachingDrills = ref<CoachingDrill[]>([])
/** Coaching drills that expired (API card #836): listed as "Expired", never active. */
const expiredCoachingDrills = ref<CoachingDrill[]>([])
const expiredDrillList = computed(() => expiredDrillRows(expiredCoachingDrills.value, cleanDrillTitle))
const appointmentTaskId = computed(() => {
  const value = appointmentRoute.query.appointmentDrill
  return typeof value === 'string' && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null
})
const appointmentDrill = computed(() => {
  const row = coachingDrills.value.find(d => d.id === appointmentTaskId.value)
  return primaryGame.value === 'valorant' && row ? drillToAssigned(row) : null
})

const correlationInsights = ref<string[]>([])
const benchmarkData = ref<TrainingBenchmark | null>(null)
const loadingHistory = ref(false)
const heatmapCanvas = ref<HTMLCanvasElement | null>(null)
const activeTab = ref<PracticeTab>('train')
const activeDrillCategory = ref<ScenarioCategory>('all')

// Mouse + crosshair settings are added by the main process from saved settings (source of truth).


// ── Achievements ──────────────────────────────────────────────────────────────
const achievements = useAchievements()
const unlockedCount = computed(() => Object.keys(achievements.unlocked.value).length)
const isUnlocked = (id: string) => !!achievements.unlocked.value[id]
const displayAchievements = computed(() => ACHIEVEMENTS)
function formatAchievementDate(iso: string) {
  if (!iso) return ''
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

declare global {
  interface Window {
    __ufAchievementUnlocked?: (ids: string[]) => void
  }
}

// Assigned drills from the API only. No placeholder drills or reasons when it has none (or is offline).
const assignedDrills = ref<AssignedDrill[]>([])

// ── Scenario metadata ─────────────────────────────────────────────────────────
const SCENARIO_META: Record<string, {
  label: string; description: string; tip: string; category: Exclude<ScenarioCategory, 'all'>; recommended?: boolean
  color: string; bg: string; border: string; band: string; dot: string; ring: string
}> = {
  flick: {
    label: 'Flick',
    description: 'React and snap to stationary targets.',
    tip: 'Keep your arm loose — flicks are shoulder, not wrist.',
    category: 'aim',
    recommended: true,
    color: 'text-red-400',
    bg: 'bg-red-500/[0.08]',
    border: 'border-red-500/20',
    band: 'bg-red-500',
    dot: 'bg-red-400',
    ring: 'ring-red-500/30',
  },
  tracking: {
    label: 'Tracking',
    description: 'Keep crosshair on a moving target.',
    tip: 'Match the target speed — don\'t overshoot then correct.',
    category: 'reaction',
    recommended: true,
    color: 'text-sky-400',
    bg: 'bg-sky-500/[0.08]',
    border: 'border-sky-500/20',
    band: 'bg-sky-500',
    dot: 'bg-sky-400',
    ring: 'ring-sky-500/30',
  },
  microadjust: {
    label: 'Micro-Adjust',
    description: 'Fine corrections from near your cursor.',
    tip: 'Slow your mousepad movement — this is fingertip control.',
    category: 'precision',
    recommended: true,
    color: 'text-amber-400',
    bg: 'bg-amber-500/[0.08]',
    border: 'border-amber-500/20',
    band: 'bg-amber-500',
    dot: 'bg-amber-400',
    ring: 'ring-amber-500/30',
  },
  switching: {
    label: 'Switch',
    description: 'Click highlighted targets across screen.',
    tip: 'Move your eyes before your mouse — predict, don\'t react.',
    category: 'reaction',
    color: 'text-violet-400',
    bg: 'bg-violet-500/[0.08]',
    border: 'border-violet-500/20',
    band: 'bg-violet-500',
    dot: 'bg-violet-400',
    ring: 'ring-violet-500/30',
  },
  duel: {
    label: '3D Duel',
    description: 'FPS arena — peek angles, WASD movement.',
    tip: 'Pre-aim corners before committing — don\'t wide-peek.',
    category: 'duel',
    color: 'text-emerald-400',
    bg: 'bg-emerald-500/[0.08]',
    border: 'border-emerald-500/20',
    band: 'bg-emerald-500',
    dot: 'bg-emerald-400',
    ring: 'ring-emerald-500/30',
  },
  gridshot: {
    label: 'Gridshot',
    description: 'Six targets on screen — pure clicking speed.',
    tip: 'Eyes lead — find the next target before your click lands.',
    category: 'aim',
    color: 'text-orange-400',
    bg: 'bg-orange-500/[0.08]',
    border: 'border-orange-500/20',
    band: 'bg-orange-500',
    dot: 'bg-orange-400',
    ring: 'ring-orange-500/30',
  },
  sixshot: {
    label: 'Sixshot',
    description: 'Clustered burst targets. Speed and rhythm.',
    tip: 'Stay relaxed between bursts — tension kills rhythm.',
    category: 'aim',
    color: 'text-rose-400',
    bg: 'bg-rose-500/[0.08]',
    border: 'border-rose-500/20',
    band: 'bg-rose-500',
    dot: 'bg-rose-400',
    ring: 'ring-rose-500/30',
  },
  microflick: {
    label: 'Micro Flick',
    description: 'Tiny targets, short window. Precision flicks.',
    tip: 'Micro-corrections only — no full arm flicks.',
    category: 'precision',
    color: 'text-lime-400',
    bg: 'bg-lime-500/[0.08]',
    border: 'border-lime-500/20',
    band: 'bg-lime-500',
    dot: 'bg-lime-400',
    ring: 'ring-lime-500/30',
  },
  strafe_track: {
    label: 'Strafe Track',
    description: 'Strafing target — hold and track.',
    tip: 'Mirror their movement with smooth horizontal input.',
    category: 'reaction',
    color: 'text-cyan-400',
    bg: 'bg-cyan-500/[0.08]',
    border: 'border-cyan-500/20',
    band: 'bg-cyan-500',
    dot: 'bg-cyan-400',
    ring: 'ring-cyan-500/30',
  },
  angle_clearing: {
    label: 'Angle Clearing',
    description: 'Clear cover before taking a headshot.',
    tip: 'Move sideways until the head clears cover, then click.',
    category: 'duel',
    color: 'text-teal-400',
    bg: 'bg-teal-500/[0.08]',
    border: 'border-teal-500/20',
    band: 'bg-teal-500',
    dot: 'bg-teal-400',
    ring: 'ring-teal-500/30',
  },
  distance_switching: {
    label: 'Distance Switching',
    description: 'Alternate between close and distant standing targets.',
    tip: 'Keep your crosshair level while switching between near and far heads.',
    category: 'duel',
    color: 'text-teal-400',
    bg: 'bg-teal-500/[0.08]',
    border: 'border-teal-500/20',
    band: 'bg-teal-500',
    dot: 'bg-teal-400',
    ring: 'ring-teal-500/30',
  },
  head_height: {
    label: 'Head Height Corridor',
    description: 'Clear corners at 10m and 20m. Footage-based prototype.',
    tip: 'Use A/D to clear each bay with your crosshair at head height.',
    category: 'duel',
    color: 'text-teal-400',
    bg: 'bg-teal-500/[0.08]',
    border: 'border-teal-500/20',
    band: 'bg-teal-500',
    dot: 'bg-teal-400',
    ring: 'ring-teal-500/30',
  },
  strafe_aim: {
    label: 'Strafe Aim',
    description: 'Counter-strafe before each shot.',
    tip: 'Release A/D before clicking — full stop first.',
    category: 'duel',
    color: 'text-teal-400',
    bg: 'bg-teal-500/[0.08]',
    border: 'border-teal-500/20',
    band: 'bg-teal-500',
    dot: 'bg-teal-400',
    ring: 'ring-teal-500/30',
  },  // Beta drills: text from the registry, duel styling.
  ...Object.fromEntries(TRAINER_SCENARIOS.filter(def => def.beta).map(def => [def.key, {
    label: def.label,
    description: def.description,
    tip: def.tip,
    category: def.uiGroup,
    color: 'text-teal-400',
    bg: 'bg-teal-500/[0.08]',
    border: 'border-teal-500/20',
    band: 'bg-teal-500',
    dot: 'bg-teal-400',
    ring: 'ring-teal-500/30',
  }])),
}

const DIFFICULTY_COLORS: Record<string, string> = {
  easy: 'text-green-400',
  medium: 'text-yellow-400',
  hard: 'text-orange-400',
  pro: 'text-red-400',
}

const DIFFICULTY_BG: Record<string, string> = {
  easy: 'bg-green-500/10 border-green-500/20',
  medium: 'bg-yellow-500/10 border-yellow-500/20',
  hard: 'bg-orange-500/10 border-orange-500/20',
  pro: 'bg-red-500/10 border-red-500/20',
}

const DRILL_CATEGORY_FILTERS: Array<{
  id: ScenarioCategory
  label: string
  iconSrc: string | null
}> = [
  { id: 'all', label: 'All', iconSrc: null },
  { id: 'aim', label: 'Aim', iconSrc: TRAINING_CATEGORY_ICONS.aim },
  { id: 'reaction', label: 'Reaction', iconSrc: TRAINING_CATEGORY_ICONS.reaction },
  { id: 'precision', label: 'Precision', iconSrc: TRAINING_CATEGORY_ICONS.precision },
  { id: 'duel', label: 'Duel', iconSrc: TRAINING_CATEGORY_ICONS.duel },
]

// ── Radar chart constants ─────────────────────────────────────────────────────
const RADAR_SCENARIOS = RADAR_SCENARIO_KEYS
const RADAR_COLORS: Record<string, string> = {
  flick: '#f87171',
  tracking: '#38bdf8',
  microadjust: '#fbbf24',
  switching: '#a78bfa',
  duel: '#34d399',
}
// Map coaching drill → trainable scenario (prefer explicit trainer_scenario from VOD).
// Null for utility / economy / comms drills: those are practised in game, never in the trainer.
function drillToAssigned(drill: CoachingDrill): AssignedDrill | null {
  const scenario = resolveTrainerScenario(drill)
  if (!scenario) return null
  return {
    scenario,
    difficulty: resolveTrainerDifficulty(drill),
    duration_seconds: resolveTrainerDuration(drill),
    weakness: drill.category,
    weakness_score: drill.baseline_score,
    reason: drill.title,
    // Coaching drills from /api/drills are the user's drills: runs count towards them (API metadata.user_drill_id).
    user_drill_id: drill.id,
    ...(drill.godot_config?.distances_m !== undefined ? { distances_m: [...drill.godot_config.distances_m] as [number, number] } : {}),
    ...legacyCoachingExtras(drill, scenario),
  }
}

function legacyCoachingExtras(drill: CoachingDrill, scenario: string) {
  const x = coachingDrillExtras(drill, scenario)
  return { from_matches: x.fromMatches, why: x.why, stat_line: x.stat?.text ?? null, stat_verification: x.stat?.verification, beta: x.beta }
}

// ── Score helpers ─────────────────────────────────────────────────────────────
function scoreColor(score: number): string {
  if (score >= 80) return 'text-green-400'
  if (score >= 55) return 'text-yellow-400'
  return 'text-red-400'
}

function scoreBarColor(score: number): string {
  if (score >= 80) return 'bg-green-500'
  if (score >= 55) return 'bg-yellow-500'
  return 'bg-red-500'
}

function scoreLabel(score: number): string {
  if (score >= 90) return 'Excellent'
  if (score >= 75) return 'Good'
  if (score >= 55) return 'Developing'
  if (score >= 35) return 'Needs Work'
  return 'Critical'
}

function scoreBg(score: number): string {
  if (score >= 80) return 'bg-green-500/[0.06] border-green-500/20'
  if (score >= 55) return 'bg-yellow-500/[0.06] border-yellow-500/20'
  return 'bg-red-500/[0.06] border-red-500/20'
}

function trendIcon(trend: number | null): string {
  if (trend === null) return ''
  if (trend > 2) return '↑'
  if (trend < -2) return '↓'
  return '→'
}

function trendColor(trend: number | null): string {
  if (trend === null) return 'text-gray-600'
  if (trend > 2) return 'text-green-400'
  if (trend < -2) return 'text-red-400'
  return 'text-gray-500'
}

// ── Skill radar chart ─────────────────────────────────────────────────────────
const radarData = computed(() => {
  const cx = 70, cy = 70, r = 52
  const getPoint = (i: number, frac: number) => {
    const angle = -Math.PI / 2 + (i / RADAR_SCENARIOS.length) * Math.PI * 2
    return { x: cx + r * frac * Math.cos(angle), y: cy + r * frac * Math.sin(angle) }
  }
  const scores = RADAR_SCENARIOS.map(s =>
    apiHistory.value?.by_scenario?.[s]?.best_score ?? 0
  )
  const dataVertices = scores.map((s, i) => getPoint(i, s / 100))
  const outerVertices = RADAR_SCENARIOS.map((_, i) => getPoint(i, 1))
  const dataPath = 'M ' + dataVertices.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z'
  const outerPath = 'M ' + outerVertices.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z'
  const gridPaths = [0.25, 0.5, 0.75].map(frac => {
    const pts = RADAR_SCENARIOS.map((_, i) => getPoint(i, frac))
    return 'M ' + pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' L ') + ' Z'
  })
  const axisLines = outerVertices.map(p => ({ x1: cx, y1: cy, x2: p.x, y2: p.y }))
  const labels = RADAR_SCENARIOS.map((s, i) => {
    const pt = getPoint(i, 1.3)
    return { x: pt.x, y: pt.y, text: SCENARIO_META[s]?.label ?? s, color: RADAR_COLORS[s] }
  })
  const hasData = scores.some(s => s > 0)
  return { dataPath, outerPath, gridPaths, axisLines, labels, scores, dataVertices, hasData }
})

// ── Comparison vs last API session ───────────────────────────────────────────
function scoreDelta(result: SessionResult): number | null {
  const previous = priorTrainingSessions(apiHistory.value?.by_scenario?.[result.scenario]?.sessions ?? [], result)[0]
  return previous ? result.score - previous.score : null
}

function scenarioBestScore(scenario: string): number | null {
  return apiHistory.value?.by_scenario?.[scenario]?.best_score ?? null
}

function scenarioProgress(scenario: string): number {
  const bestScore = scenarioBestScore(scenario)
  if (bestScore === null) return 0
  return Math.max(0, Math.min(100, bestScore))
}

function matchesScenarioCategory(scenario: ScenarioKey, category: ScenarioCategory): boolean {
  if (category === 'all') return true
  return SCENARIO_META[scenario].category === category
}

const filteredAssignedDrills = computed(() =>
  assignedDrills.value.filter((drill) => matchesScenarioCategory(drill.scenario, activeDrillCategory.value))
)

const recommendedDrills = computed(() => {
  const picks = assignedDrills.value.filter((drill) => SCENARIO_META[drill.scenario]?.recommended)
  return (picks.length ? picks : assignedDrills.value).slice(0, 3)
})

// The comparison group (difficulty + length) the API's best and rank for this drill come from.
function scenarioBestGroup(scenario: string) {
  return bestGroup(benchmarkData.value?.[scenario]?.comparison) ?? bestGroup(apiHistory.value?.by_scenario?.[scenario]?.comparison)
}

// A drill not in today's plan launches with the settings of the player's best (else Medium · 1 min),
// so the settings a row prints, its best and rank, and what "Play" launches all agree.
function drillForScenario(scenario: ScenarioKey): AssignedDrill {
  const group = scenarioBestGroup(scenario)
  return assignedDrills.value.find(d => d.scenario === scenario) ?? {
    scenario,
    difficulty: group?.difficulty ?? 'medium',
    duration_seconds: group?.duration_seconds ?? 60,
    weakness: '',
    weakness_score: 0,
    reason: '',
  }
}

// UI v3: runs on older scoring than this app's trainer uses for the drill have no personal best
// in the API; show their old best and say why instead of "Not played".
const oldBests = computed(() => oldScoringBests(apiHistory.value?.sessions))
const scoringNote = computed(() => oldScoringNote(apiHistory.value?.sessions, apiHistory.value?.total ?? 0))
// UI v3 "Drills from your matches": the coaching drills themselves, never a stand-in trainer drill.
const matchDrills = computed(() => matchDrillRows(coachingDrills.value, k => SCENARIO_META[k as ScenarioKey]?.label))
function launchMatchDrill(id: number) {
  const d = coachingDrills.value.find(x => x.id === id)
  const assigned = d ? drillToAssigned(d) : null
  if (assigned) void launchDrill(assigned)
}
// "Not now" on a coaching drill: hide it at once, put it back and say so if the API refuses.
async function dismissCoachingDrill(id: number) {
  const prevCoaching = coachingDrills.value
  const prevAssigned = assignedDrills.value
  if (!prevCoaching.some(d => d.id === id)) return
  coachingDrills.value = prevCoaching.filter(d => d.id !== id)
  const remaining = prevAssigned.filter(d => d.user_drill_id !== id)
  if (remaining.length !== prevAssigned.length) assignedDrills.value = remaining
  let result: { ok: boolean; error?: string }
  try {
    result = await window.api.trainer.dismissCoachingDrill(id)
  } catch (err) {
    result = { ok: false, error: (err as Error)?.message }
  }
  if (result.ok) return
  coachingDrills.value = prevCoaching
  assignedDrills.value = prevAssigned
  trainerNotice.value = result.error || 'Couldn’t hide that drill. Try again.'
}
// Valorant calibration is an admin measuring tool: only admins get the link.
const isAdmin = ref(false)
if (uiV3.value) {
  window.api?.app?.getStatus?.().then(s => { isAdmin.value = !!s?.user?.is_admin }).catch(() => { /* link stays hidden */ })
}

// Drill pickers follow the primary game (Valorant-only beta drills are hidden for CS2 / Deadlock);
// results and history still show any drill by key.
const { primaryGame } = usePrimaryGame()
const pickerScenarioMeta = computed(() => Object.entries(SCENARIO_META).filter(([key]) => isScenarioForGame(key, primaryGame.value)))

// "Played today": today's runs from saved history plus runs this app has seen (history can lag a run).
const playedToday = computed(() => scenariosPlayedToday([...(apiHistory.value?.sessions ?? []), ...practiceSession.recentRuns]))

// Every drill the trainer can run for this game. Practice builds its hero ("Do this next", the
// focus session), today's drills and the Drills groups from this whole list, so a category can
// never hide or change the recommended drill. Only the classic library below filters by category.
const availableScenarioCards = computed(() =>
  TRAINER_SCENARIOS
    .filter(def => isScenarioForGame(def.key, primaryGame.value))
    .map(def => {
      const scenario = def.key
      const drill = drillForScenario(scenario)
      const best = bestForSettings(
        scenario, drill, scenarioBestGroup(scenario),
        benchmarkData.value?.[scenario]?.user_best ?? apiHistory.value?.by_scenario[scenario]?.best_score ?? null,
        benchmarkData.value?.[scenario]?.global_rank ?? null,
        apiHistory.value?.sessions,
        // A best at other settings counts only on this app's rules for the drill.
        currentScoringVersion(scenario),
      )
      return {
        scenario,
        drill,
        pb: best.best,
        rank: best.rank,
        progress: scenarioProgress(scenario),
        completed: playedToday.value.has(scenario),
      }
    }),
)

const scenarioCards = computed(() => availableScenarioCards.value
  .filter(card => matchesScenarioCategory(card.scenario, activeDrillCategory.value)))
const practiceDrills = computed(() => availableScenarioCards.value.map(c => ({
  scenario: c.scenario,
  label: SCENARIO_META[c.scenario]?.label ?? c.scenario,
  description: SCENARIO_META[c.scenario]?.description ?? '',
  beta: isBetaScenario(c.scenario),
  difficulty: c.drill.difficulty,
  durationSeconds: c.drill.duration_seconds,
  personalBest: c.pb,
  oldBest: oldBests.value[c.scenario] ?? null,
  globalRank: c.rank,
  completed: c.completed,
})))

function launchScenarioCard(scenario: ScenarioKey) {
  void launchDrill(drillForScenario(scenario))
}

const {
  request: manualLaunchRequest, open: openManualDrill, start: startManualDrill, cancel: cancelManualDrill,
} = useManualTrainerLaunch({
  game: () => primaryGame.value,
  busy: () => launching.value || drillRunning.value || structuredSessionActive.value,
  accountId: async () => {
    const user = await window.api.auth.getUser() as { id?: unknown } | null
    return typeof user?.id === 'number' && Number.isSafeInteger(user.id) && user.id > 0 ? user.id : null
  },
  defaults: scenarioBestGroup,
  launch: async request => {
    await launchDrill({
      ...request, scenario: request.scenario as ScenarioKey,
      weakness: 'free_play', weakness_score: 0, reason: 'Manual practice',
    })
  },
})
watch(primaryGame, cancelManualDrill)
onUnmounted(cancelManualDrill)

function improvementRoom(scenario: ScenarioKey): number {
  return 100 - scenarioProgress(scenario)
}

function categoryFilterClass(category: ScenarioCategory): string {
  if (activeDrillCategory.value === category) {
    return 'border-red-500/40 bg-red-500/10 text-white'
  }
  return 'border-white/[0.10] bg-white/[0.02] text-gray-400 hover:border-white/[0.14] hover:bg-white/[0.05] hover:text-gray-200'
}

// ── Sparkline SVG ─────────────────────────────────────────────────────────────
function buildSparkline(scenario: string): string {
  const sessions = apiHistory.value?.by_scenario?.[scenario]?.sessions ?? []
  const scores = [...sessions].reverse().slice(-8).map(s => s.score)
  if (scores.length < 2) return ''

  const W = 80, H = 28
  const min = Math.max(0, Math.min(...scores) - 5)
  const max = Math.min(100, Math.max(...scores) + 5)
  const range = max - min || 1

  const pts = scores.map((s, i) => {
    const x = (i / (scores.length - 1)) * W
    const y = H - ((s - min) / range) * H
    return `${x.toFixed(1)},${y.toFixed(1)}`
  })
  return `M ${pts.join(' L ')}`
}

// ── Heatmap canvas ─────────────────────────────────────────────────────────────
function drawHeatmap(result: SessionResult) {
  nextTick(() => {
    const canvas = heatmapCanvas.value
    if (!canvas || !result.heatmap?.length) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const W = canvas.width, H = canvas.height
    ctx.clearRect(0, 0, W, H)

    // Background grid
    ctx.fillStyle = '#0b1219'
    ctx.fillRect(0, 0, W, H)
    ctx.strokeStyle = 'rgba(255,255,255,0.04)'
    ctx.lineWidth = 0.5
    for (let x = 0; x <= W; x += W / 6) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke() }
    for (let y = 0; y <= H; y += H / 4) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }

    // Crosshair center marker
    ctx.strokeStyle = 'rgba(255,255,255,0.12)'
    ctx.lineWidth = 0.8
    ctx.beginPath(); ctx.moveTo(W / 2 - 6, H / 2); ctx.lineTo(W / 2 + 6, H / 2); ctx.stroke()
    ctx.beginPath(); ctx.moveTo(W / 2, H / 2 - 4); ctx.lineTo(W / 2, H / 2 + 4); ctx.stroke()

    for (const pt of result.heatmap) {
      const x = Math.round(pt.x * W)
      const y = Math.round(pt.y * H)
      ctx.beginPath()
      ctx.arc(x, y, 2.5, 0, Math.PI * 2)
      ctx.fillStyle = pt.hit ? 'rgba(52,211,153,0.85)' : 'rgba(248,113,113,0.75)'
      ctx.fill()
    }
  })
}

// ── Launch ─────────────────────────────────────────────────────────────────────
/** Short message when a drill ended without a result (or failed to start). Null = nothing to say. */
const trainerNotice = ref<string | null>(null)
/** launchId of the drill this view started, so a stale session-ended from an older launch is ignored. */
let activeLaunchId: number | null = null

function assignedLaunchRequest(drill: AssignedDrill) {
  return {
    scenario: drill.scenario,
    duration_seconds: drill.duration_seconds,
    difficulty: drill.difficulty,
    context: { weakness: drill.weakness, score: drill.weakness_score },
    user_drill_id: drill.user_drill_id,
    ...(drill.distances_m !== undefined ? { distances_m: [...drill.distances_m] as [number, number] } : {}),
  }
}

async function startAppointmentDrill() {
  const drill = appointmentDrill.value
  const id = appointmentTaskId.value
  if (!drill || !id || launching.value || drillRunning.value) return
  const current = await window.api.practiceAppointment.current().catch(() => null)
  if (!appointmentViewActive || id !== appointmentTaskId.value || primaryGame.value !== 'valorant') return
  if (current?.task?.id !== id || !['chosen', 'scheduled'].includes(current.state)) {
    trainerNotice.value = 'This saved task is completed or no longer available.'
    return
  }
  await launchDrill(drill)
}

/** `nextScenario`: the drill the trainer's end card offers next (a guided step that has a next step). */
async function launchDrill(drill: AssignedDrill, opts: { guidedStep?: boolean; nextScenario?: string; restart?: boolean } = {}) {
  if (launching.value || drillRunning.value) return
  // A single drill during a guided session would be counted as the session's step (same drill) or
  // never reach the result screen: finish or cancel the session first.
  if (structuredSessionActive.value && !opts.guidedStep) {
    trainerNotice.value = 'Finish or cancel your guided session first.'
    return
  }
  activeDrill.value = drill
  launching.value = true
  trainerNotice.value = null
  try {
    if (!opts.guidedStep && !opts.restart && drill.user_drill_id && primaryGame.value === 'valorant' && drill.scenario === 'head_height' && window.api?.practiceAppointment) {
      const gameAtChoice = primaryGame.value
      const choice = await window.api.practiceAppointment.choose(drill.user_drill_id).catch(() => ({ ok: false }))
      if (!appointmentViewActive || gameAtChoice !== primaryGame.value || !choice.ok) { activeDrill.value = null; return }
    }
    const result = await launchTrainer({ ...assignedLaunchRequest(drill), ...(opts.nextScenario ? { next_scenario: opts.nextScenario } : {}) })
    if (result.ok) {
      drillRunning.value = true
      activeLaunchId = result.launchId ?? null
    } else {
      console.error('[TrainingHub] Launch failed:', result.error)
      activeDrill.value = null
      trainerNotice.value = result.error ?? null
    }
  } finally {
    launching.value = false
  }
}

function launchVodDrill(drill: VodDrill) {
  const full = assignedDrills.value.find(d => d.scenario === drill.scenario)
  void launchDrill(full ?? {
    scenario: drill.scenario,
    difficulty: drill.difficulty,
    duration_seconds: 60,
    weakness: 'vod',
    weakness_score: drill.weakness_score,
    reason: drill.reason,
  })
}

// ── Trainer data (history, plan, drills, insights, benchmark) ───
// No AI coaching request here: nothing on Practice shows it, so it was a paid call thrown away.
// Plan and drills follow the primary game (`?game=`), so each game keeps its own cache.
const trainerCacheKey = (game: string) => `practice:trainer:${game}`

// Offline / server down: each part that failed keeps its last saved copy (screen and cache), with one
// quiet "couldn't refresh" line, instead of an empty account saved over the remembered one.
const trainerRefreshNotice = ref<string | null>(null)
const ALL_FAILED: PracticeDataReply = { history: { ok: false }, plan: { ok: false }, drills: { ok: false }, insights: { ok: false }, benchmark: { ok: false } }

async function fetchTrainerData(game: string = primaryGame.value) {
  const previous = readCache<TrainerData>(trainerCacheKey(game))?.value ?? null
  const reply = await window.api.trainer.getPracticeData(game).catch(() => ALL_FAILED)
  return { ...mergePracticeData(reply, previous), hadSaved: previous !== null }
}

/** Show the fetched data; cache it unless that would save a failed (empty) part over nothing. */
function applyFetchedTrainerData(fetched: Awaited<ReturnType<typeof fetchTrainerData>>, game: string) {
  applyTrainerData(fetched.data, game)
  trainerRefreshNotice.value = practiceRefreshNotice(fetched.failed, fetched.hadSaved)
  if (uiV3.value && shouldCachePracticeData(fetched.failed, fetched.hadSaved)) writeCache(trainerCacheKey(game), fetched.data)
}

async function retryTrainerRefresh() {
  const game = primaryGame.value
  const fetched = await fetchTrainerData(game)
  if (game === primaryGame.value) applyFetchedTrainerData(fetched, game)
}
// "Couldn't refresh" clears by itself when the connection comes back (UXQ1225-B05).
useReloadWhenBackOnline(() => trainerRefreshNotice.value != null, retryTrainerRefresh)

function applyTrainerData([history, plan, drills, insights, benchmark, expired]: TrainerData, game: string = primaryGame.value) {
  // A drill's best and rank only from runs on this app's trainer rules; an older group's best shows as an old best.
  apiHistory.value = withCurrentRulesBests(history)
  // League has no plan (API: plan null + unsupported_game); an older API's Valorant plan is dropped too.
  sharedTrainingPlan.value = planForGame(plan, game)
  // Older APIs ignore ?game= and omit `game` on rows: those rows are kept (nothing to filter on).
  // An expired row never counts as active, even from an older cache.
  const drillList = drillsForGame(Array.isArray(drills) ? drills : [], game).filter(d => !isExpiredDrill(d))
  coachingDrills.value = drillList
  expiredCoachingDrills.value = drillsForGame(Array.isArray(expired) ? expired : [], game)
  correlationInsights.value = Array.isArray(insights) ? insights : []
  benchmarkData.value = withCurrentRulesBenchmark(benchmark)
  // Today's Drills: only the API's coaching drills that map to a trainer scenario (none → none shown).
  const sessions = history?.sessions ?? []
  assignedDrills.value = drillList
    .map((d: CoachingDrill) => drillToAssigned(d))
    .filter((d): d is AssignedDrill => d !== null)
    .slice(0, 4)
    .map((assigned) => {
      const progressed = applyProgressionToDrill(assignedToSessionDrill(assigned), sessions)
      return { ...assigned, difficulty: progressed.difficulty }
    })
}

// UI v3: draw the last trainer data at once and start the refresh now, not after the awaits in onMounted.
const earlyTrainerGame = primaryGame.value
const cachedTrainer = uiV3.value ? readCache<TrainerData>(trainerCacheKey(earlyTrainerGame)) : null
if (cachedTrainer) applyTrainerData(cachedTrainer.value, earlyTrainerGame)
const earlyTrainerFetch = uiV3.value ? fetchTrainerData(earlyTrainerGame) : null
earlyTrainerFetch?.catch(() => { /* surfaced where it is awaited */ })

// Game switch (or settings loading after this view): show that game's cached data, then refresh.
watch(primaryGame, async (game) => {
  const cached = readCache<TrainerData>(trainerCacheKey(game))
  if (cached) applyTrainerData(cached.value, game)
  else {
    sharedTrainingPlan.value = null
    coachingDrills.value = []
    expiredCoachingDrills.value = []
    assignedDrills.value = []
  }
  const fetched = await fetchTrainerData(game)
  if (game !== primaryGame.value) return
  applyFetchedTrainerData(fetched, game)
})

// ── IPC listener ──────────────────────────────────────────────────────────────
const life = useLifetime() // listeners registered after an await stop with this view

onMounted(async () => {
  life.interval(() => { dailyChallengeNow.value = new Date() }, 60_000)
  life.own(window.api.on('session:user-changed', cancelManualDrill))
  life.own(window.api.on('auth:session-expired', cancelManualDrill))
  life.own(window.api.on('trainer:session-synced', (raw: unknown) => noteRunOutcome(raw)))
  // A saved run can move the Rank Up Challenge week's count.
  life.own(window.api.on('trainer:session-synced', (raw: unknown) => {
    if (rankUpAll.value?.challenge && (raw as { state?: unknown } | null)?.state === 'saved') void loadRankUp()
  }))
  await achievements.load()

  life.own(window.api.on('trainer:session-ended', (raw: unknown) => {
    const ended = asSessionEnded(raw)
    if (!ended || ended.reason === 'completed') return // results are handled below
    if (launching.value) return // the previous trainer being replaced; launch() reports its own failure
    if (activeLaunchId !== null && ended.launchId !== activeLaunchId) return // an older launch
    activeLaunchId = null
    activeDrill.value = null
    drillRunning.value = false
    // A guided session stays on this step (Start now / Cancel); it never advances without a result.
    clearSessionTimer()
    trainerNotice.value = sessionEndedMessage(ended)
  }))

  // The trainer stays open between runs (newer trainers). R on its end card starts the same drill again: a new launch
  // this view did not start, running now.
  life.own(window.api.on('trainer:run-started', (raw: unknown) => {
    const info = asLaunchInfo(raw)
    if (!info) return
    clearSessionTimer()
    activeLaunchId = info.launchId
    drillRunning.value = true
    trainerNotice.value = null
  }))

  // The cold benchmark run was recorded (or refused): say so once, then show the new state.
  life.own(window.api.on('rank-up:benchmark-recorded', (raw: unknown) => {
    const o = raw as BenchmarkOutcome | null
    if (o && typeof o.message === 'string') rankUpNotice.value = o.message
    void loadRankUp()
  }))
  void loadRankUp()

  // N on the trainer's end card during a guided session: open the step that is waiting, in the same window.
  life.own(window.api.on('trainer:next-drill', (raw: unknown) => {
    if (!asNextDrillRequest(raw) || !structuredSessionWaiting.value || launching.value) return
    void launchStructuredStep(structuredSessionStepIndex.value)
  }))

  life.own(window.api.on('trainer:session-result', async (result: unknown, launch?: unknown) => {
    const r = result as SessionResult
    lastResult.value = r
    sessionHistory.value.unshift(r)
    activeLaunchId = null
    trainerNotice.value = null

    // Main sends the launch this result belongs to, so a drill started elsewhere (or before this view
    // mounted) still gets a "Play again" config with its user_drill_id.
    const currentLaunchConfig = launchConfigFromInfo(launch)
      ?? (activeDrill.value ? trainerLaunchConfig(assignedLaunchRequest(activeDrill.value)) : null)

    practiceSession.recordRun(r)
    if (activeDrill.value) lastPlayedDrill.value = activeDrill.value
    activeDrill.value = null
    drillRunning.value = false

    const guided = structuredSession.value?.active ? structuredSession.value : null
    const step = guided
      ? guidedResultStep({
        stepScenario: guided.plan[guided.stepIndex]?.scenario,
        resultScenario: r.scenario,
        launch: asLaunchInfo(launch),
        isLastStep: guided.stepIndex + 1 >= guided.plan.length,
      })
      : null
    if (guided && step === 'other') {
      // Not this guided step's run (another drill, or the trainer's R after the step): keep it in history only.
      console.warn('[TrainingHub] Result for', r.scenario, 'is not guided step', guided.plan[guided.stepIndex]?.scenario)
    } else if (guided) {
      guided.results.push(r)
      const nextStep = guided.stepIndex + 1
      guided.stepIndex = nextStep
      if (step === 'finish') finishStructuredSession()
      // The trainer stayed open and offers the next step on its end card (N); Start now here opens it too.
      else if (step === 'next_countdown') startSessionCountdown(nextStep)
    } else if (showSessionSummary.value && asLaunchInfo(launch)?.repeat_of != null) {
      // R in the trainer after the last step: an extra run, kept in history. The session summary stays open.
    } else {
      trainerResultStore.setResult(r, currentLaunchConfig, null)
      router.push('/trainer-results')
    }
    // Achievements are checked by the app shell for every run (src/App.vue).
    // Offline answers null: keep the history on screen rather than blanking it.
    window.api.trainer.getHistory().then(h => { if (h) apiHistory.value = withCurrentRulesBests(h) })
  }))

  // Fetch training history + coaching drills from API
  // (v3 with cached data refreshes quietly: no "Loading history…" over data already shown)
  loadingHistory.value = !cachedTrainer
  if (cachedTrainer) startPBCarousel()
  try {
    const fetched = await (earlyTrainerFetch ?? fetchTrainerData(earlyTrainerGame))
    // The game changed while this was loading: the watcher above loads the new game's data.
    if (earlyTrainerGame === primaryGame.value) applyFetchedTrainerData(fetched, earlyTrainerGame)
    if (!cachedTrainer) startPBCarousel()
  } finally {
    loadingHistory.value = false
    startDrillFromRoute()
  }
})

// Home "Start drill" (/training?scenario=…&start=1): start that drill once. `start` leaves the URL first,
// so back / refresh never starts it again; the drill stays the hero, and a failed start shows its notice there.
function startDrillFromRoute() {
  const scenario = routeDrillToStart(appointmentRoute.query, k => k in SCENARIO_META)
  if (!scenario || !appointmentViewActive) return
  const query = { ...appointmentRoute.query }
  delete query.start
  void router.replace({ path: appointmentRoute.path, query }).catch(() => {})
  void launchDrill(drillForScenario(scenario as ScenarioKey))
}

onUnmounted(() => {
  clearSessionTimer()
  stopPBCarousel()
})

// ── Free play ──────────────────────────────────────────────────────────────────
const freePlayScenario = ref<ScenarioKey>('flick')

// PB Carousel
const pbCarouselIndex = ref(0)
let pbCarouselTimer: ReturnType<typeof setInterval> | null = null
const pbCarouselScenarios = computed(() =>
  RADAR_SCENARIOS.filter(s => (apiHistory.value?.by_scenario[s]?.best_score ?? null) !== null)
)
const currentPBScenario = computed(() => {
  const scenarios = pbCarouselScenarios.value
  if (!scenarios.length) return null
  return scenarios[pbCarouselIndex.value % scenarios.length]
})
function startPBCarousel() {
  if (pbCarouselTimer) return
  pbCarouselTimer = setInterval(() => {
    if (pbCarouselScenarios.value.length > 1) {
      pbCarouselIndex.value = (pbCarouselIndex.value + 1) % pbCarouselScenarios.value.length
    }
  }, 4000)
}
function stopPBCarousel() {
  if (pbCarouselTimer) { clearInterval(pbCarouselTimer); pbCarouselTimer = null }
}

async function launchFreePlay() {
  await openManualDrill(freePlayScenario.value)
}

/**
 * Start the running drill over from UpForge (the trainer window may be stuck behind or minimised after
 * an alt-tab). The launch replaces the open trainer; its cut-short run sends no result.
 */
async function restartDrill() {
  const drill = activeDrill.value
  if (!drill || launching.value || structuredSessionActive.value) return
  activeLaunchId = null
  drillRunning.value = false
  await launchDrill(drill, { restart: true })
}

async function stopDrill() {
  activeLaunchId = null
  drillRunning.value = false
  activeDrill.value = null
  await window.api.trainer.kill()
}

/**
 * Strip ability-related sentences from drill instructions.
 * Deathmatch doesn't allow abilities, so any instruction referencing
 * key presses for abilities (E, Q, C, X) should be removed.
 */
function sanitizeInstructions(text: string | null): string | null {
  if (!text) return null
  const sentences = text.split(/(?<=[.!?])\s+/)
  const filtered = sentences.filter(s =>
    !/\b(?:press(?:ing)?|use|hit|activate|tap)\s+[ECQX]\b|\b[ECQX]\s*\([^)]+\)/i.test(s)
  )
  return (filtered.length > 0 ? filtered.join(' ') : text).trim()
}

async function launchCoachingDrill(drill: CoachingDrill) {
  const assigned = drillToAssigned(drill)
  if (assigned) await launchDrill(assigned)
}

const averageScore = computed(() => {
  if (!sessionHistory.value.length) return null
  const current = sessionHistory.value[0]
  const matching = sessionHistory.value.filter(s => comparableTrainingRuns(s, current))
  return matching.length ? Math.round(matching.reduce((a, b) => a + b.score, 0) / matching.length) : null
})

const hasAnyPersonalBest = computed(() =>
  RADAR_SCENARIOS.some(s => (apiHistory.value?.by_scenario[s]?.best_score ?? null) !== null)
)

// ── Drill share card export ────────────────────────────────────────────────────
function _roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.lineTo(x + w - r, y)
  ctx.quadraticCurveTo(x + w, y, x + w, y + r)
  ctx.lineTo(x + w, y + h - r)
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h)
  ctx.lineTo(x + r, y + h)
  ctx.quadraticCurveTo(x, y + h, x, y + h - r)
  ctx.lineTo(x, y + r)
  ctx.quadraticCurveTo(x, y, x + r, y)
  ctx.closePath()
}

async function exportDrillCard() {
  if (drillCardExporting.value || !lastResult.value) return
  drillCardExporting.value = true
  try {
    const r = lastResult.value
    const drill = lastPlayedDrill.value

    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 630
    const ctx = canvas.getContext('2d')!

    const score = r.score
    const sColor = score >= 80 ? '#4ade80' : score >= 60 ? '#fbbf24' : '#f87171'

    // Background
    ctx.fillStyle = '#0b1219'
    ctx.fillRect(0, 0, 1200, 630)

    // Subtle grid
    ctx.strokeStyle = 'rgba(255,255,255,0.018)'
    ctx.lineWidth = 1
    for (let x = 0; x <= 1200; x += 40) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 630); ctx.stroke() }
    for (let y = 0; y <= 630; y += 40) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1200, y); ctx.stroke() }

    // Left accent bar (8px brand red)
    ctx.fillStyle = '#ff4655'
    ctx.fillRect(0, 0, 8, 630)

    // Logo wordmark
    ctx.fillStyle = '#ffffff'
    ctx.font = 'bold 48px system-ui, -apple-system, sans-serif'
    ctx.fillText('UPFORGE', 48, 82)
    ctx.fillStyle = '#ff4655'
    ctx.font = '13px system-ui, -apple-system, sans-serif'
    ctx.fillText('AI COACHING', 48, 104)

    // Divider
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(48, 118); ctx.lineTo(460, 118); ctx.stroke()

    // Scenario name
    const scenarioLabel = SCENARIO_META[r.scenario]?.label ?? r.scenario
    ctx.fillStyle = '#e5e7eb'
    ctx.font = 'bold 22px system-ui, -apple-system, sans-serif'
    ctx.fillText(scenarioLabel + ' Drill', 48, 150)

    // Difficulty badge
    if (drill?.difficulty) {
      const diffText = drill.difficulty.toUpperCase()
      ctx.font = 'bold 11px system-ui, -apple-system, sans-serif'
      const diffBadgeW = ctx.measureText(diffText).width + 16
      const diffColors: Record<string, string> = { easy: '#4ade80', medium: '#fbbf24', hard: '#fb923c', pro: '#f87171' }
      const dc = diffColors[drill.difficulty] ?? '#9ca3af'
      ctx.fillStyle = dc + '20'
      _roundRectPath(ctx, 48, 160, diffBadgeW, 20, 4)
      ctx.fill()
      ctx.strokeStyle = dc + '50'
      ctx.lineWidth = 1
      _roundRectPath(ctx, 48, 160, diffBadgeW, 20, 4)
      ctx.stroke()
      ctx.fillStyle = dc
      ctx.fillText(diffText, 56, 174)
    }

    // Big score
    ctx.fillStyle = sColor
    ctx.font = 'bold 120px system-ui, -apple-system, sans-serif'
    ctx.fillText(String(score), 48, 315)

    // Grade label
    ctx.fillStyle = '#6b7280'
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif'
    ctx.fillText(scoreLabel(score).toUpperCase(), 48, 338)

    // Score bar
    ctx.fillStyle = 'rgba(255,255,255,0.07)'
    _roundRectPath(ctx, 48, 354, 420, 9, 4)
    ctx.fill()
    ctx.fillStyle = sColor
    _roundRectPath(ctx, 48, 354, Math.round(420 * score / 100), 9, 4)
    ctx.fill()

    // Delta vs best
    const delta = scoreDelta(r)
    if (delta !== null) {
      const dColor = delta > 0 ? '#4ade80' : delta < 0 ? '#f87171' : '#6b7280'
      const dText = delta > 0 ? `+${delta} vs best` : delta < 0 ? `${delta} vs best` : '= best'
      ctx.fillStyle = dColor
      ctx.font = 'bold 16px system-ui, -apple-system, sans-serif'
      ctx.fillText(dText, 48, 382)
    }

    // Stats row
    const stats = [
      { label: 'ACCURACY', value: r.accuracy_pct.toFixed(1) + '%' },
      { label: 'REACTION', value: isTrackingScenario(r.scenario) ? '—' : Math.round(r.avg_reaction_ms) + 'ms' },
      { label: resultHitsCell(r).label.toUpperCase(), value: resultHitsCell(r).value },
      { label: 'CONSISTENCY', value: r.consistency_score + '%' },
    ]
    const cardW = 190, cardH = 72, cardY = 422, gap = 18
    stats.forEach((stat, i) => {
      const cx = 48 + i * (cardW + gap)
      ctx.fillStyle = 'rgba(255,255,255,0.04)'
      _roundRectPath(ctx, cx, cardY, cardW, cardH, 10)
      ctx.fill()
      ctx.strokeStyle = 'rgba(255,255,255,0.07)'
      ctx.lineWidth = 1
      _roundRectPath(ctx, cx, cardY, cardW, cardH, 10)
      ctx.stroke()
      ctx.fillStyle = '#ffffff'
      ctx.font = 'bold 26px system-ui, -apple-system, sans-serif'
      const vw = ctx.measureText(stat.value).width
      ctx.fillText(stat.value, cx + (cardW - vw) / 2, cardY + 40)
      ctx.fillStyle = '#4b5563'
      ctx.font = '11px system-ui, -apple-system, sans-serif'
      const lw = ctx.measureText(stat.label).width
      ctx.fillText(stat.label, cx + (cardW - lw) / 2, cardY + 58)
    })

    // Bottom separator
    ctx.strokeStyle = 'rgba(255,255,255,0.06)'
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(0, 580); ctx.lineTo(1200, 580); ctx.stroke()

    // Bottom strip
    ctx.fillStyle = '#4b5563'
    ctx.font = '14px system-ui, -apple-system, sans-serif'
    ctx.fillText('upforge.gg', 48, 606)
    ctx.fillStyle = '#374151'
    const tag = `${scenarioLabel.toUpperCase()} · Aim Training`
    const tagW = ctx.measureText(tag).width
    ctx.fillText(tag, 1152 - tagW, 606)

    // Save
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `upforge-drill-${r.scenario}-${score}.png`
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    drillCardDone.value = true
    setTimeout(() => { drillCardDone.value = false }, 2500)
  } catch (e) {
    console.error('[TrainingHub] Drill card export failed:', e)
  } finally {
    drillCardExporting.value = false
  }
}

async function exportWeeklyCard() {
  if (weekCardExporting.value) return
  weekCardExporting.value = true
  try {
    const W = 1200, H = 630
    const canvas = document.createElement('canvas')
    canvas.width = W; canvas.height = H
    const ctx = canvas.getContext('2d')!

    // Background
    ctx.fillStyle = '#0b1219'
    ctx.fillRect(0, 0, W, H)

    // Subtle grid lines
    ctx.strokeStyle = 'rgba(255,255,255,0.03)'
    ctx.lineWidth = 1
    for (let x = 0; x < W; x += 60) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke() }
    for (let y = 0; y < H; y += 60) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke() }

    // Left accent bar
    ctx.fillStyle = '#ff4655'
    ctx.fillRect(0, 0, 8, H)

    // Top glow
    const grd = ctx.createLinearGradient(0, 0, W, 0)
    grd.addColorStop(0, 'rgba(255,70,85,0.12)')
    grd.addColorStop(0.5, 'rgba(255,70,85,0.04)')
    grd.addColorStop(1, 'transparent')
    ctx.fillStyle = grd
    ctx.fillRect(8, 0, W - 8, 3)

    const stats = trainingStats.value
    const now = new Date()
    // One window (last 7 days incl. today) for the dates and every number below.
    const week = weeklyShareCardData(apiHistory.value?.sessions ?? [], now, s => SCENARIO_META[s]?.label ?? s)
    const weekLabel = week.rangeLabel

    // UPFORGE wordmark (top-left)
    ctx.font = 'bold 22px system-ui, sans-serif'
    ctx.fillStyle = '#ffffff'
    ctx.fillText('UP', 40, 54)
    ctx.fillStyle = '#ff4655'
    const upWidth = ctx.measureText('UP').width
    ctx.fillText('FORGE', 40 + upWidth + 2, 54)

    // AI Coaching label
    ctx.font = '500 11px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.35)'
    ctx.fillText('AI COACHING', 40, 74)

    // Week label (top-right)
    ctx.font = '500 14px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.4)'
    ctx.textAlign = 'right'
    ctx.fillText(weekLabel, W - 40, 54)
    ctx.fillText('WEEKLY SUMMARY', W - 40, 74)
    ctx.textAlign = 'left'

    // Divider
    ctx.strokeStyle = 'rgba(255,255,255,0.07)'
    ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(40, 94); ctx.lineTo(W - 40, 94); ctx.stroke()

    // Central stat: drills this week
    const drillsX = 120
    ctx.font = 'bold 96px system-ui, sans-serif'
    ctx.fillStyle = '#ffffff'
    ctx.fillText(String(week.runCount), drillsX, 240)
    ctx.font = 'bold 14px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.4)'
    ctx.fillText('DRILLS · LAST 7 DAYS', drillsX, 268)

    // Stat cards row
    const scoreTint = (n: number | undefined) => n === undefined ? '#6b7280' : n >= 80 ? '#4ade80' : n >= 60 ? '#fbbf24' : '#f87171'
    const vs = week.vsPrevious?.value
    const cards = [
      { label: 'AVG SCORE', covers: week.avg?.covers ?? '', value: week.avg ? String(week.avg.value) : '—', color: scoreTint(week.avg?.value) },
      { label: 'BEST SCORE', covers: week.best?.covers ?? '', value: week.best ? String(week.best.value) : '—', color: scoreTint(week.best?.value) },
      { label: 'DAY STREAK', covers: '', value: stats.streak > 0 ? `${stats.streak}d` : '—', color: stats.streak > 0 ? '#fb923c' : '#6b7280' },
      { label: 'VS PREVIOUS 7 DAYS', covers: week.vsPrevious?.covers ?? '', value: vs !== undefined ? (vs > 0 ? `+${vs}` : String(vs)) : '—', color: vs === undefined ? '#6b7280' : vs > 0 ? '#4ade80' : vs < 0 ? '#f87171' : '#9ca3af' },
    ]
    const cardW = 180, cardH = 110, cardGap = 20
    const totalCardsW = cards.length * cardW + (cards.length - 1) * cardGap
    const cardsStartX = (W - totalCardsW) / 2
    const cardsY = 310

    cards.forEach((card, i) => {
      const cx = cardsStartX + i * (cardW + cardGap)
      // Card bg
      ctx.fillStyle = 'rgba(255,255,255,0.04)'
      ctx.strokeStyle = 'rgba(255,255,255,0.08)'
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.roundRect(cx, cardsY, cardW, cardH, 12)
      ctx.fill(); ctx.stroke()
      // Value
      ctx.font = 'bold 36px system-ui, sans-serif'
      ctx.fillStyle = card.color
      ctx.textAlign = 'center'
      ctx.fillText(card.value, cx + cardW / 2, cardsY + 58)
      // Label
      ctx.font = '600 10px system-ui, sans-serif'
      ctx.fillStyle = 'rgba(255,255,255,0.35)'
      ctx.fillText(card.label, cx + cardW / 2, cardsY + 80)
      // What the number covers (drill + settings), so no number reads as a whole-week figure
      if (card.covers) {
        ctx.font = '500 10px system-ui, sans-serif'
        ctx.fillStyle = 'rgba(255,255,255,0.28)'
        ctx.fillText(card.covers, cx + cardW / 2, cardsY + 96, cardW - 16)
      }
      ctx.textAlign = 'left'
    })

    // Scenario mini pills (bottom section)
    if (week.drills.length) {
      const pillY = 460
      ctx.font = '600 11px system-ui, sans-serif'
      ctx.fillStyle = 'rgba(255,255,255,0.25)'
      ctx.fillText('TRAINED IN THE LAST 7 DAYS:', 40, pillY)

      const SCENARIO_COLORS: Record<string, string> = { flick: '#f87171', tracking: '#38bdf8', microadjust: '#a78bfa', switching: '#fbbf24', duel: '#34d399' }
      let pillX = 40
      week.drills.forEach(({ scenario, label: drillLabel, count }) => {
        const label = `${drillLabel} ×${count}`
        ctx.font = '700 11px system-ui, sans-serif'
        const tw = ctx.measureText(label).width
        const pw = tw + 20, ph = 26
        const py = pillY + 14
        ctx.fillStyle = 'rgba(255,255,255,0.05)'
        ctx.strokeStyle = SCENARIO_COLORS[scenario] ?? '#6b7280'
        ctx.lineWidth = 1
        ctx.beginPath(); ctx.roundRect(pillX, py, pw, ph, 6); ctx.fill(); ctx.stroke()
        ctx.fillStyle = SCENARIO_COLORS[scenario] ?? '#9ca3af'
        ctx.fillText(label, pillX + 10, py + 17)
        pillX += pw + 8
      })
    }

    // Bottom: upforge.gg
    ctx.font = '500 13px system-ui, sans-serif'
    ctx.fillStyle = 'rgba(255,255,255,0.2)'
    ctx.textAlign = 'center'
    ctx.fillText('upforge.gg', W / 2, H - 28)
    ctx.textAlign = 'left'

    // Export
    const dataUrl = canvas.toDataURL('image/png')
    const a = document.createElement('a')
    a.href = dataUrl
    a.download = `upforge-week-${now.toISOString().slice(0, 10)}.png`
    a.click()

    weekCardDone.value = true
    setTimeout(() => { weekCardDone.value = false }, 2500)
  } catch (e) {
    console.error('[TrainingHub] Weekly card export failed:', e)
  } finally {
    weekCardExporting.value = false
  }
}

// ── Training stats (from API history) ─────────────────────────────────────────
const trainingStats = computed(() => {
  const sessions = apiHistory.value?.sessions ?? []
  const now = new Date()
  const msPerDay = 86400000
  const weekAgo = new Date(now.getTime() - 7 * msPerDay)
  const twoWeeksAgo = new Date(now.getTime() - 14 * msPerDay)

  const comparisonRun = sessions.find(s => trainingComparisonRequest(s))
  const comparable = comparisonRun ? sessions.filter(s => comparableTrainingRuns(s, comparisonRun)) : []
  const thisWeek = comparable.filter(s => new Date(s.completed_at) >= weekAgo)
  const prevWeek = comparable.filter(s => {
    const d = new Date(s.completed_at)
    return d >= twoWeeksAgo && d < weekAgo
  })
  const thisWeekAvg = thisWeek.length
    ? Math.round(thisWeek.reduce((a, s) => a + s.score, 0) / thisWeek.length)
    : null
  const prevWeekAvg = prevWeek.length
    ? Math.round(prevWeek.reduce((a, s) => a + s.score, 0) / prevWeek.length)
    : null
  // Match the API's trend minimum: three comparable runs on each side.
  const improvement = thisWeek.length >= 3 && prevWeek.length >= 3 && thisWeekAvg !== null && prevWeekAvg !== null
    ? thisWeekAvg - prevWeekAvg : null

  // Day streak, week count and total from every run (API `activity`), else from this page of runs.
  const activity = practiceActivity(apiHistory.value, now)

  return {
    thisWeekCount: activity.weekCount,
    comparisonLabel: comparisonRun ? `${SCENARIO_META[comparisonRun.scenario as ScenarioKey]?.label ?? comparisonRun.scenario} · ${comparisonRun.metadata?.difficulty} · ${comparisonRun.duration_seconds}s` : 'No matching runs',
    thisWeekBest: thisWeek.length ? Math.max(...thisWeek.map(s => s.score)) : null,
    thisWeekSessions: thisWeek,
    improvement,
    streak: activity.streak,
    totalSessions: activity.total,
    thisWeekAvg,
  }
})

// ── Daily challenge (deterministic from date) ─────────────────────────────────
const dailyChallengeNow = ref(new Date())
const dailyChallenge = computed(() => {
  const challenge = dailyChallengeFor(dailyChallengeNow.value, RADAR_SCENARIOS)
  return {
    ...challenge,
    completed: dailyChallengeDone(challenge, [...(apiHistory.value?.sessions ?? []), ...practiceSession.recentRuns]),
  }
})

// ── Rank Up Challenge v2 (Valorant at launch): the next step, the week's target and the cold benchmark ──
const rankUpAll = ref<RankUpState | null>(null)
const rankUpNotice = ref<string | null>(null)
const rankUp = computed<RankUpState | null>(() => {
  const s = rankUpAll.value
  return s?.challenge && s.challenge.game === primaryGame.value ? s : null
})
// The API counts UTC days; runs from the API history and runs finished on this PC this visit.
const rankUpRanToday = computed(() => ranTrainerToday([
  ...(apiHistory.value?.sessions ?? []).map(r => r.completed_at),
  ...practiceSession.recentRuns.map(r => r.completed_at),
]))
async function loadRankUp() {
  if (!window.api?.rankUp) return
  const s = await window.api.rankUp.state().catch(() => null)
  // Offline keeps what is on screen; null with no challenge clears it.
  if (s) rankUpAll.value = s
}
async function startRankUpStep(step: RankUpNextStep) {
  const d = step.drill
  if (!d || !window.api?.rankUp) return
  const benchmark = step.kind === 'benchmark' ? rankUpAll.value?.schedule?.benchmark_due ?? rankUpAll.value?.challenge?.cold_benchmark.due ?? null : null
  if (benchmark) {
    const armed = await window.api.rankUp.armBenchmark(benchmark.kind, d.scenario).catch(() => false)
    if (!armed) { trainerNotice.value = 'Couldn’t set up the benchmark. Try again.'; return }
  }
  rankUpNotice.value = null
  await launchDrill({
    scenario: d.scenario as ScenarioKey,
    difficulty: (['easy', 'medium', 'hard', 'pro'].includes(d.difficulty) ? d.difficulty : 'medium') as AssignedDrill['difficulty'],
    duration_seconds: d.duration_seconds,
    weakness: benchmark ? 'benchmark' : 'challenge',
    weakness_score: 0,
    reason: benchmark ? 'Rank Up Challenge cold benchmark' : 'Rank Up Challenge session',
    ...(d.user_drill_id != null ? { user_drill_id: d.user_drill_id } : {}),
  })
  // The launch did not start: nothing to record.
  if (benchmark && !drillRunning.value) void window.api.rankUp.disarmBenchmark().catch(() => {})
}
function openRankUpWeb(path: string) { void openWebFeature(path, true) }

function launchDailyChallenge() {
  dailyChallengeNow.value = new Date()
  const challenge = dailyChallenge.value
  launchDrill({ scenario: challenge.scenario as ScenarioKey, ...DAILY_CHALLENGE_SETTINGS, weakness: 'challenge', weakness_score: 0, reason: `Daily challenge: score ${challenge.target}+` })
}

// ── Guided session (warmup → focus → cooldown) ───────────────────────────────
const { guided: structuredSession } = storeToRefs(practiceSession)

const sessionCountdown = ref(0)
const showSessionSummary = ref(false)
const sessionSummary = ref<SessionSummary | null>(null)
let sessionAdvanceTimer: ReturnType<typeof setInterval> | null = null

// Upload state of each run, pushed on trainer:session-synced (again when a waiting run lands later):
// the summary marks each step saved or waiting, and Practice says how many runs wait to upload.
const runOutcomes = ref<Record<string, TrainerSyncOutcome>>({})
/** `ifUnknown`: an outcome asked for never replaces one pushed meanwhile (the push is newer). */
function noteRunOutcome(raw: unknown, ifUnknown = false) {
  const o = asTrainerSyncOutcome(raw)
  if (!o || (ifUnknown && runOutcomes.value[o.key])) return
  runOutcomes.value = { ...runOutcomes.value, [o.key]: o }
}
const sessionStepSaved = computed(() => trainerRunSavedLabels(sessionSummary.value?.results ?? [], runOutcomes.value))
const { status: uploadStatus, unsavedRuns, retrying: retryingUnsaved, retry: retryUnsaved } = useTrainerUploadStatus()
const uploadLine = computed(() => trainerUploadStatusLine(uploadStatus.value))

const structuredSessionActive = computed(() => structuredSession.value?.active === true)
const structuredSessionPlan = computed(() => structuredSession.value?.plan ?? [])
const structuredSessionStepIndex = computed(() => structuredSession.value?.stepIndex ?? 0)
const structuredSessionWaiting = computed(
  () => structuredSessionActive.value && !drillRunning.value && structuredSessionStepIndex.value < structuredSessionPlan.value.length,
)

function clearSessionTimer() {
  if (sessionAdvanceTimer) {
    clearInterval(sessionAdvanceTimer)
    sessionAdvanceTimer = null
  }
  sessionCountdown.value = 0
}

function assignedToSessionDrill(d: AssignedDrill): SessionDrill {
  return {
    scenario: d.scenario,
    difficulty: d.difficulty,
    duration_seconds: d.duration_seconds,
    weakness: d.weakness,
    weakness_score: d.weakness_score,
    reason: d.reason,
    user_drill_id: d.user_drill_id,
    ...(d.distances_m !== undefined ? { distances_m: [...d.distances_m] as [number, number] } : {}),
  }
}

async function launchStructuredStep(stepIndex: number) {
  clearSessionTimer()
  const step = structuredSession.value?.plan[stepIndex]
  if (!step) return
  await launchDrill({
    scenario: step.scenario,
    difficulty: step.difficulty,
    duration_seconds: step.duration_seconds,
    weakness: step.weakness,
    weakness_score: step.weakness_score,
    reason: step.reason,
    user_drill_id: step.user_drill_id,
    ...(step.distances_m !== undefined ? { distances_m: [...step.distances_m] as [number, number] } : {}),
  }, { guidedStep: true, nextScenario: guidedNextScenario(structuredSession.value?.plan, stepIndex) })
}

async function startStructuredSession(focusScenario?: string) {
  const steps = sharedTrainingPlan.value?.steps.map(step => ({
    phase: step.phase,
    phaseLabel: step.phase_label,
    scenario: step.scenario as TrainerScenarioKey,
    difficulty: step.difficulty,
    duration_seconds: step.duration_seconds,
    weakness: step.category,
    weakness_score: 0,
    reason: step.reason,
    user_drill_id: step.user_drill_id ?? undefined,
    ...(step.distances_m !== undefined ? { distances_m: [...step.distances_m] as [number, number] } : {}),
  }))
  if (!steps?.length) return
  // Started from a "Do this next" hero: the focus step is the drill the player was shown.
  const known = typeof focusScenario === 'string' && focusScenario in SCENARIO_META
  const plan = known ? planWithFocusDrill(steps, focusScenario as TrainerScenarioKey) : steps

  structuredSession.value = { active: true, stepIndex: 0, plan, results: [] }
  showSessionSummary.value = false
  sessionSummary.value = null
  await launchStructuredStep(0)
}

/** A warm-up playlist (Practice · Playlists): its drills run one after another as a guided session. */
async function startPlaylist(playlist: PlayPlaylist) {
  if (launching.value || drillRunning.value || structuredSessionActive.value) return
  const plan = playlistSessionSteps(playlist.title, playlist.items)
  if (!plan.length) return
  structuredSession.value = { active: true, stepIndex: 0, plan, results: [], ...(playlist.assignmentId ? { playlistAssignmentId: playlist.assignmentId } : {}) }
  showSessionSummary.value = false
  sessionSummary.value = null
  await launchStructuredStep(0)
}

function startSessionCountdown(nextStep: number) {
  sessionCountdown.value = SESSION_AUTO_ADVANCE_SEC
  sessionAdvanceTimer = setInterval(() => {
    sessionCountdown.value--
    if (sessionCountdown.value <= 0) {
      clearSessionTimer()
      launchStructuredStep(nextStep)
    }
  }, 1000)
}

function finishStructuredSession() {
  if (!structuredSession.value) return
  const { plan, results, playlistAssignmentId } = structuredSession.value
  // A coach-sent playlist played through: the coach sees it as done.
  if (playlistAssignmentId) void window.api.playlists?.finishAssigned(playlistAssignmentId, 'complete').catch(() => {})
  const focus = results[plan.findIndex(s => s.phase === 'focus')]
  sessionSummary.value = buildSessionSummary(plan, results, focus ? scoreDelta(focus) : null)
  structuredSession.value = null
  showSessionSummary.value = true
  clearSessionTimer()
  // A step's push can arrive while Practice is closed (the player left between steps): ask for it.
  for (const r of results) {
    void window.api.trainer.getSyncStatus?.(r.scenario, r.completed_at).then(o => noteRunOutcome(o, true)).catch(() => {})
  }
}

function cancelStructuredSession() {
  clearSessionTimer()
  structuredSession.value = null
  activeLaunchId = null
  drillRunning.value = false
  activeDrill.value = null
  window.api.trainer.kill()
}

function dismissSessionSummary() {
  showSessionSummary.value = false
  sessionSummary.value = null
}

async function startWarmup() {
  await startStructuredSession()
}

function cancelWarmup() {
  cancelStructuredSession()
}

function sessionPhaseBorder(phase: string): string {
  if (phase === 'warmup') return 'border-amber-500/30 bg-amber-500/[0.08] text-amber-300'
  if (phase === 'focus') return 'border-red-500/30 bg-red-500/[0.08] text-red-300'
  return 'border-sky-500/30 bg-sky-500/[0.08] text-sky-300'
}

const guidedSessionPreview = computed(() =>
  sharedTrainingPlan.value?.steps.map(step => ({
    phase: step.phase,
    phaseLabel: step.phase_label,
    scenario: step.scenario as TrainerScenarioKey,
    difficulty: step.difficulty,
    duration_seconds: step.duration_seconds,
    weakness: step.category,
    weakness_score: 0,
    reason: step.reason,
    user_drill_id: step.user_drill_id ?? undefined,
    ...(step.distances_m !== undefined ? { distances_m: [...step.distances_m] as [number, number] } : {}),
  })) ?? [],
)

// SVG icon HTML for coaching drill categories (analytics tab)
const CATEGORY_ICON: Record<string, string> = {
  mechanics: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" class="w-4 h-4"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/></svg>`,
  crosshair_placement: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" class="w-4 h-4"><circle cx="12" cy="12" r="4.5"/><line x1="12" y1="2" x2="12" y2="7.5"/><line x1="12" y1="16.5" x2="12" y2="22"/><line x1="2" y1="12" x2="7.5" y2="12"/><line x1="16.5" y1="12" x2="22" y2="12"/></svg>`,
  game_sense: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`,
  positioning: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7z"/><circle cx="12" cy="9" r="2.5"/></svg>`,
  communication: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
  utility: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3-3a6 6 0 0 1-7.37 7.37l-5.1 5.1a2.12 2.12 0 0 1-3-3l5.1-5.1A6 6 0 0 1 14.7 6.3z"/></svg>`,
  default: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" class="w-4 h-4"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M8 12h.01M16 12h.01M12 10v4"/></svg>`,
}
</script>

<template>
  <div class="h-full text-white flex flex-col overflow-hidden relative" :class="uiV3 ? 'uf-practice-legacy' : 'bg-[#0a0a0a]'">
    <section v-if="appointmentTaskId" class="uf-insession" aria-label="Selected saved task">
      <template v-if="appointmentDrill">
        <span>{{ appointmentDrill.reason || 'Your saved practice task' }}</span>
        <button type="button" :disabled="launching || drillRunning" @click="startAppointmentDrill">Start saved task</button>
      </template>
      <span v-else>This saved task is not available in your current practice list. Refresh your tasks to check its status.</span>
    </section>
    <TrainingManualLaunchDialog :request="manualLaunchRequest" :busy="launching || drillRunning || structuredSessionActive"
      @close="cancelManualDrill" @start="startManualDrill" />

    <!-- ── UI v3: in-session strips + result / session dialogs (legacy markup below, unchanged) ── -->
    <template v-if="uiV3">
      <div v-if="drillRunning && activeDrill" class="uf-insession uf-rise" role="status">
        <span class="uf-insession-dot uf-live" aria-hidden="true" />
        <span class="uf-label" style="color: var(--uf-red)">In progress</span>
        <span class="uf-t3">{{ SCENARIO_META[activeDrill.scenario]?.label ?? activeDrill.scenario }}</span>
        <span class="uf-t4" style="text-transform: capitalize">{{ activeDrill.difficulty }} · {{ activeDrill.duration_seconds }}s</span>
        <!-- Switched away mid-drill: the trainer pauses until clicked; from here the drill can also start over or stop. -->
        <span class="uf-insession-end">
          <span class="uf-t4">Switched away? Click the trainer to continue.</span>
          <UfButton v-if="!structuredSessionActive" variant="link" :disabled="launching" @click="restartDrill">Restart</UfButton>
          <UfButton variant="secondary" icon="close" @click="stopDrill">Stop</UfButton>
        </span>
      </div>

      <div v-if="trainerRefreshNotice" class="uf-insession uf-rise" role="status">
        <span class="uf-t3">{{ trainerRefreshNotice }}</span>
        <UfButton variant="link" class="uf-insession-end" @click="retryTrainerRefresh">Try again</UfButton>
      </div>

      <div v-if="trainerNotice" class="uf-insession uf-rise" role="status">
        <span class="uf-t3">{{ trainerNotice }}</span>
        <UfButton variant="link" class="uf-insession-end" @click="trainerNotice = null">Dismiss</UfButton>
      </div>

      <div v-if="uploadLine" class="uf-insession uf-rise" role="status">
        <span class="uf-t3" :style="uploadLine.tone === 'loss' ? 'color: var(--uf-loss)' : undefined">{{ uploadLine.text }}</span>
        <UfButton v-if="unsavedRuns.length" variant="link" class="uf-insession-end" :disabled="retryingUnsaved" @click="retryUnsaved">{{ retryingUnsaved ? 'Retrying…' : 'Retry' }}</UfButton>
      </div>

      <div v-if="structuredSessionWaiting" class="uf-insession uf-rise" role="status">
        <span class="uf-label">{{ sessionCountdown > 0 ? 'Guided session' : 'Resume session' }} · step {{ structuredSessionStepIndex + 1 }} of {{ structuredSessionPlan.length }}</span>
        <span class="uf-t3">
          Next: {{ SCENARIO_META[structuredSessionPlan[structuredSessionStepIndex]?.scenario ?? 'flick']?.label }}
          <span class="uf-t4">· {{ structuredSessionPlan[structuredSessionStepIndex]?.phaseLabel }}</span>
        </span>
        <ol class="uf-insession-steps" aria-label="Session steps">
          <li
            v-for="(step, si) in structuredSessionPlan" :key="si"
            :class="{ done: si < structuredSessionStepIndex, next: si === structuredSessionStepIndex }"
            :title="step.phaseLabel"
          />
        </ol>
        <span v-if="sessionCountdown > 0" class="uf-t4 uf-num">Starts in {{ sessionCountdown }}s</span>
        <span class="uf-insession-end">
          <UfButton variant="link" @click="cancelStructuredSession">Cancel</UfButton>
          <UfButton variant="secondary" icon="play" @click="clearSessionTimer(); launchStructuredStep(structuredSessionStepIndex)">Start now</UfButton>
        </span>
      </div>

      <UfDialog
        :open="showResultModal && !!lastResult"
        kicker="Run complete"
        :title="lastResult ? (SCENARIO_META[lastResult.scenario]?.label ?? lastResult.scenario) : ''"
        :width="560"
        @close="showResultModal = false"
      >
        <template v-if="lastResult">
          <div class="uf-result-hero">
            <span class="uf-d1">{{ lastResult.score }}</span>
            <div class="uf-result-side">
              <span class="uf-t3">{{ scoreLabel(lastResult.score) }}</span>
              <span v-if="scoreDelta(lastResult) !== null" class="uf-t4 uf-num" :style="{ color: toneColor(deltaTone(scoreDelta(lastResult))) }">
                {{ signed(scoreDelta(lastResult)!) }} vs previous
              </span>
              <span v-if="isPB && lastResult.score > 0" class="uf-t4" style="color: var(--uf-gold)">★ Personal best</span>
            </div>
          </div>
          <div class="uf-result-bar" aria-hidden="true"><span class="uf-fill" :style="{ width: pct(lastResult.score) + '%' }" /></div>
          <dl class="uf-result-stats">
            <div><dt class="uf-t4">Accuracy</dt><dd class="uf-d4">{{ lastResult.accuracy_pct.toFixed(1) }}%</dd></div>
            <div class="uf-hair-v" />
            <div><dt class="uf-t4">Time to hit</dt><dd class="uf-d4">{{ Math.round(lastResult.avg_reaction_ms) }}ms</dd></div>
            <div class="uf-hair-v" />
            <div><dt class="uf-t4">{{ resultHitsCell(lastResult).label }}</dt><dd class="uf-d4">{{ resultHitsCell(lastResult).value }}</dd></div>
          </dl>
        </template>
        <template #actions>
          <UfButton variant="link" @click="showResultModal = false">Done</UfButton>
          <UfButton variant="secondary" :icon="drillCardDone ? 'check' : 'share'" :disabled="drillCardExporting" @click="exportDrillCard">
            {{ drillCardExporting ? 'Saving…' : drillCardDone ? 'Saved' : 'Share' }}
          </UfButton>
          <UfButton
            v-if="lastPlayedDrill"
            variant="primary"
            icon="play"
            @click="() => { const d = lastPlayedDrill!; showResultModal = false; launchDrill(d) }"
          >Play again</UfButton>
        </template>
      </UfDialog>

      <UfDialog
        :open="showSessionSummary && !!sessionSummary"
        kicker="Session complete"
        title="Guided session"
        :width="560"
        @close="dismissSessionSummary"
      >
        <template v-if="sessionSummary">
          <div v-if="sessionSummary.focusScore !== null" class="uf-result-hero">
            <span class="uf-d1">{{ sessionSummary.focusScore }}</span>
            <div class="uf-result-side">
              <span class="uf-t4">Focus drill</span>
              <span class="uf-t3">{{ SCENARIO_META[sessionSummary.focusScenario ?? 'flick']?.label ?? sessionSummary.focusScenario }}</span>
              <span
                v-if="sessionSummary.focusVsLast !== null"
                class="uf-t4 uf-num"
                :style="{ color: toneColor(deltaTone(sessionSummary.focusVsLast)) }"
              >{{ signed(sessionSummary.focusVsLast) }} vs your last run on these settings</span>
            </div>
          </div>
          <ol class="uf-summary-steps">
            <li v-for="(step, i) in sessionSummary.steps" :key="i">
              <span class="uf-t4" style="width: 90px">{{ step.phaseLabel }}</span>
              <span class="uf-t3" style="flex: 1">{{ SCENARIO_META[step.scenario]?.label }} <span class="uf-t4">· {{ sessionStepSettings(step) }}</span></span>
              <span v-if="sessionStepSaved[i]" class="uf-t4" :style="sessionStepSaved[i]?.tone === 'loss' ? 'color: var(--uf-loss)' : undefined">{{ sessionStepSaved[i]?.text }}</span>
              <span class="uf-d4">{{ sessionSummary.results[i]?.score ?? '—' }}</span>
            </li>
          </ol>
          <p v-if="uploadLine" class="uf-t4" role="status" :style="{ margin: 0, color: uploadLine.tone === 'loss' ? 'var(--uf-loss)' : undefined }">{{ uploadLine.text }}</p>
          <p v-if="sessionSummary.aimBias" class="uf-t2" style="margin: 0">{{ sessionSummary.aimBias }}</p>
        </template>
        <template #actions>
          <UfButton variant="secondary" @click="dismissSessionSummary">Done</UfButton>
          <UfButton variant="primary" icon="play" @click="dismissSessionSummary(); startStructuredSession()">Run again</UfButton>
        </template>
      </UfDialog>
    </template>

    <template v-else>
    <!-- ── DRILL RUNNING BANNER ──────────────────────────────────────────── -->
    <Transition name="result-in">
      <div
        v-if="drillRunning && activeDrill"
        class="flex-shrink-0 mx-3 mt-3 rounded-xl border border-red-500/30 bg-red-500/[0.07] overflow-hidden"
      >
        <div class="flex items-center justify-between px-4 py-2.5">
          <div class="flex items-center gap-2.5">
            <div class="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
            <div>
              <span class="text-[12px] font-bold text-red-400 uppercase tracking-wider">
                {{ SCENARIO_META[activeDrill.scenario]?.label ?? activeDrill.scenario }} in progress
              </span>
              <span class="ml-2 text-[12px] text-gray-500 capitalize">{{ activeDrill.difficulty }} · {{ activeDrill.duration_seconds }}s</span>
            </div>
          </div>
          <button
            class="text-[12px] font-bold text-gray-600 hover:text-red-400 border border-white/[0.07] hover:border-red-500/30 rounded-lg px-2.5 py-1 transition-all flex items-center gap-1"
            @click="stopDrill"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="w-3 h-3"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            Stop</button>
        </div>
        <!-- pulse bar -->
        <div class="h-px bg-gradient-to-r from-transparent via-red-500/50 to-transparent animate-pulse" />
      </div>
    </Transition>

    <!-- ── TRAINER ENDED WITHOUT A RESULT ─────────────────────────────────── -->
    <div
      v-if="trainerNotice"
      class="flex-shrink-0 mx-3 mt-3 rounded-xl border border-white/[0.10] bg-white/[0.04] px-4 py-2.5 flex items-center justify-between gap-3"
      role="status"
    >
      <span class="text-[12px] text-gray-300">{{ trainerNotice }}</span>
      <button type="button" class="text-[12px] font-bold text-gray-500 hover:text-gray-300" @click="trainerNotice = null">Dismiss</button>
    </div>

    <!-- ── WARMUP BETWEEN-STEPS BANNER ──────────────────────────────────── -->
    <Transition name="result-in">
      <div
        v-if="structuredSessionWaiting"
        class="flex-shrink-0 mx-3 mt-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.07] overflow-hidden"
      >
        <div class="flex items-center justify-between px-4 py-2.5">
          <div class="flex items-center gap-2.5">
            <div class="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
            <div>
              <span class="text-[12px] font-bold text-amber-300 uppercase tracking-wider">
                {{ sessionCountdown > 0 ? 'Guided Session' : 'Resume Session' }} · Step {{ structuredSessionStepIndex + 1 }}/{{ structuredSessionPlan.length }} ·
                Next: {{ SCENARIO_META[structuredSessionPlan[structuredSessionStepIndex]?.scenario ?? 'flick']?.label }}
                ({{ structuredSessionPlan[structuredSessionStepIndex]?.phaseLabel }})
              </span>
              <span v-if="sessionCountdown > 0" class="ml-2 text-[12px] text-gray-500">Auto-starting in {{ sessionCountdown }}s…</span>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button
              class="text-[12px] font-bold text-amber-400 border border-amber-500/30 hover:bg-amber-500/[0.1] rounded-lg px-2.5 py-1 transition-all"
              @click="clearSessionTimer(); launchStructuredStep(structuredSessionStepIndex)"
            >Start Now</button>
            <button
              class="text-[12px] font-bold text-gray-600 hover:text-red-400 border border-white/[0.07] hover:border-red-500/30 rounded-lg px-2.5 py-1 transition-all"
              @click="cancelStructuredSession"
            >Cancel</button>
          </div>
        </div>
        <div class="h-px bg-gradient-to-r from-transparent via-amber-500/40 to-transparent" />
        <div class="flex items-center justify-center gap-1.5 py-2">
          <div
            v-for="(step, si) in structuredSessionPlan" :key="si"
            :class="['w-1.5 h-1.5 rounded-full transition-all', si < structuredSessionStepIndex ? 'bg-amber-400' : si === structuredSessionStepIndex ? 'bg-amber-400/50 ring-1 ring-amber-400/50' : 'bg-white/10']"
            :title="step.phaseLabel"
          />
        </div>
      </div>
    </Transition>

    <!-- ── COMPLETION MODAL ───────────────────────────────────────────────── -->
    <Transition name="modal-fade">
      <div
        v-if="showResultModal && lastResult"
        class="absolute inset-0 z-50 flex items-center justify-center"
        style="background: rgba(10,10,10,0.88); backdrop-filter: blur(8px)"
        @click.self="showResultModal = false"
      >
        <div
          class="w-[calc(100%-2rem)] max-w-sm rounded-2xl border overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
          :class="scoreBg(lastResult.score)"
        >
          <!-- top accent -->
          <div class="h-px bg-gradient-to-r from-transparent via-current to-transparent opacity-30" />

          <!-- header -->
          <div class="flex items-center justify-between px-5 pt-4 pb-0">
            <div class="flex items-center gap-2">
              <span :class="['text-xs font-bold uppercase tracking-widest', scoreColor(lastResult.score)]">
                {{ SCENARIO_META[lastResult.scenario]?.label ?? lastResult.scenario }} Complete
              </span>
            </div>
            <button class="text-gray-600 hover:text-gray-400 transition-colors leading-none flex items-center justify-center w-6 h-6 rounded-lg hover:bg-white/[0.06]" @click="showResultModal = false">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="w-3.5 h-3.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>

          <!-- score + grade -->
          <div class="flex items-end gap-4 px-5 pt-3 pb-4">
            <div class="flex flex-col">
              <span :class="['text-[64px] font-black leading-none tabular-nums', scoreColor(lastResult.score)]">
                {{ lastResult.score }}
              </span>
              <span class="text-[12px] font-bold text-gray-500 uppercase tracking-widest mt-1">{{ scoreLabel(lastResult.score) }}</span>
              <span
                v-if="scoreDelta(lastResult) !== null"
                :class="['text-xs font-bold mt-1 flex items-center gap-0.5', scoreDelta(lastResult)! > 0 ? 'text-green-400' : scoreDelta(lastResult)! < 0 ? 'text-red-400' : 'text-gray-500']"
              >
                <svg v-if="scoreDelta(lastResult)! > 0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="w-3 h-3"><polyline points="18 15 12 9 6 15"/></svg>
                <svg v-else-if="scoreDelta(lastResult)! < 0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="w-3 h-3"><polyline points="6 9 12 15 18 9"/></svg>
                <span v-else>–</span>
                {{ Math.abs(scoreDelta(lastResult)!) }} vs previous
              </span>
              <span v-if="isPB && lastResult.score > 0" class="text-xs font-bold text-yellow-400 flex items-center gap-1 mt-0.5">
                <span v-html="ICON_TROPHY_SM" /> Personal Best!
              </span>
            </div>

            <!-- score bar -->
            <div class="flex-1 mb-2">
              <div class="h-2 bg-white/[0.07] rounded-full overflow-hidden">
                <div
                  :class="['h-full rounded-full transition-all duration-700', lastResult.score >= 80 ? 'bg-green-500' : lastResult.score >= 60 ? 'bg-yellow-500' : 'bg-red-500']"
                  :style="{ width: lastResult.score + '%' }"
                />
              </div>
              <!-- stats grid -->
              <div class="grid grid-cols-3 gap-2 mt-3">
                <div class="bg-white/[0.05] rounded-xl px-3 py-2 text-center border border-white/[0.07]">
                  <div class="text-sm font-black text-white tabular-nums">{{ lastResult.accuracy_pct.toFixed(1) }}<span class="text-gray-600 text-[12px] font-normal">%</span></div>
                  <div class="text-[12px] text-gray-500 uppercase tracking-wide mt-0.5">Acc</div>
                </div>
                <div class="bg-white/[0.05] rounded-xl px-3 py-2 text-center border border-white/[0.07]">
                  <div class="text-sm font-black text-white tabular-nums">{{ Math.round(lastResult.avg_reaction_ms) }}<span class="text-gray-600 text-[12px] font-normal">ms</span></div>
                  <div class="text-[12px] text-gray-500 uppercase tracking-wide mt-0.5">React</div>
                </div>
                <div class="bg-white/[0.05] rounded-xl px-3 py-2 text-center border border-white/[0.07]">
                  <div class="text-sm font-black text-white tabular-nums">{{ resultHitsCell(lastResult).value }}</div>
                  <div class="text-[12px] text-gray-500 uppercase tracking-wide mt-0.5">{{ resultHitsCell(lastResult).label }}</div>
                </div>
              </div>
            </div>
          </div>

          <!-- action row -->
          <div class="flex gap-2 px-5 pb-4">
            <button
              class="flex-1 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] text-[12px] font-semibold text-gray-400 hover:bg-white/[0.08] transition-all"
              @click="showResultModal = false"
            >View Details</button>
            <button
              :disabled="drillCardExporting"
              class="flex-1 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] text-[12px] font-semibold transition-all flex items-center justify-center gap-1.5 disabled:opacity-50"
              :class="drillCardDone ? 'text-green-400 border-green-500/20' : 'text-gray-400 hover:bg-white/[0.08]'"
              @click="exportDrillCard"
            >
              <svg v-if="drillCardExporting" class="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
              </svg>
              <svg v-else-if="drillCardDone" class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/>
              </svg>
              <svg v-else class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"/>
              </svg>
              {{ drillCardExporting ? 'Saving…' : drillCardDone ? 'Saved!' : 'Share' }}
            </button>
            <button
              v-if="lastPlayedDrill"
              class="flex-1 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-[12px] font-semibold text-red-400 hover:bg-red-500/20 transition-all flex items-center justify-center gap-1.5"
              @click="() => { const d = lastPlayedDrill!; showResultModal = false; launchDrill(d) }"
            >
              <svg viewBox="0 0 24 24" fill="currentColor" class="w-3 h-3"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              Play Again</button>
          </div>
        </div>
      </div>
    </Transition>

    <!-- ── GUIDED SESSION SUMMARY ─────────────────────────────────────────── -->
    <Transition name="modal-fade">
      <div
        v-if="showSessionSummary && sessionSummary"
        class="absolute inset-0 z-50 flex items-center justify-center"
        style="background: rgba(10,10,10,0.88); backdrop-filter: blur(8px)"
        @click.self="dismissSessionSummary"
      >
        <div class="w-[calc(100%-2rem)] max-w-md rounded-2xl border border-white/[0.10] bg-[#141414] overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.9)]">
          <div class="h-px bg-gradient-to-r from-transparent via-red-500/40 to-transparent" />
          <div class="px-5 pt-4 pb-2 flex items-center justify-between">
            <div>
              <p class="text-[12px] font-black uppercase tracking-[0.22em] text-red-400/80">Session Complete</p>
              <h2 class="text-lg font-black text-white">Guided Session Summary</h2>
            </div>
            <button
              class="text-gray-600 hover:text-gray-400 w-6 h-6 flex items-center justify-center rounded-lg hover:bg-white/[0.06]"
              @click="dismissSessionSummary"
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="w-3.5 h-3.5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>

          <div class="px-5 py-3 flex items-end gap-4">
            <div v-if="sessionSummary.focusScore !== null" class="flex-1">
              <p class="text-[12px] text-gray-500 uppercase tracking-wide">Focus drill</p>
              <p class="text-2xl font-black tabular-nums" :class="scoreColor(sessionSummary.focusScore)">
                {{ sessionSummary.focusScore }}
              </p>
              <p class="text-[12px] text-gray-600">
                {{ SCENARIO_META[sessionSummary.focusScenario ?? 'flick']?.label ?? sessionSummary.focusScenario }}
                <span v-if="sessionSummary.focusVsLast !== null" :class="sessionSummary.focusVsLast >= 0 ? 'text-green-400' : 'text-red-400'">
                  · {{ sessionSummary.focusVsLast >= 0 ? '+' : '' }}{{ sessionSummary.focusVsLast }} vs your last run on these settings
                </span>
              </p>
            </div>
          </div>

          <div class="px-5 pb-2 grid grid-cols-3 gap-2">
            <div
              v-for="(step, i) in sessionSummary.steps"
              :key="i"
              class="rounded-xl border px-2 py-2 text-center"
              :class="sessionPhaseBorder(step.phase)"
            >
              <p class="text-[12px] font-bold uppercase tracking-wide opacity-80">{{ step.phaseLabel }}</p>
              <p class="text-lg font-black tabular-nums">{{ sessionSummary.results[i]?.score ?? '—' }}</p>
              <p class="text-[12px] opacity-70 truncate">{{ SCENARIO_META[step.scenario]?.label }}</p>
              <p class="text-[12px] opacity-60 truncate">{{ sessionStepSettings(step) }}</p>
            </div>
          </div>

          <p v-if="sessionSummary.aimBias" class="mx-5 mb-3 text-[12px] text-amber-200/90 bg-amber-500/[0.08] border border-amber-500/20 rounded-lg px-3 py-2">
            {{ sessionSummary.aimBias }}
          </p>

          <div class="flex gap-2 px-5 pb-5">
            <button
              class="flex-1 py-2.5 rounded-xl border border-white/[0.08] bg-white/[0.04] text-[12px] font-semibold text-gray-400 hover:bg-white/[0.08]"
              @click="dismissSessionSummary"
            >Done</button>
            <button
              class="flex-1 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-[12px] font-semibold text-red-400 hover:bg-red-500/20"
              @click="dismissSessionSummary(); startStructuredSession()"
            >Run Again</button>
          </div>
        </div>
      </div>
    </Transition>

    </template>

    <!-- UI v3: header, tabs and the Train tab (other tab bodies below are shared) -->
    <PracticeV3
      v-if="uiV3"
      v-model:active-tab="activeTab"
      v-model:active-category="activeDrillCategory"
      v-model:free-play-scenario="freePlayScenario"
      :stats="trainingStats"
      :session-steps="guidedSessionPreview"
      :session-focus-reason="sharedTrainingPlan?.focus.reason ?? null"
      :session-disabled="!sharedTrainingPlan || launching || drillRunning || structuredSessionActive"
      :match-drills="matchDrills"
      :scoring-note="scoringNote"
      :show-calibration="isAdmin"
      :categories="DRILL_CATEGORY_FILTERS"
      :drills="practiceDrills"
      :running-scenario="drillRunning ? activeDrill?.scenario ?? null : null"
      :busy="launching || drillRunning || structuredSessionActive"
      :daily="{ scenarioLabel: SCENARIO_META[dailyChallenge.scenario]?.label ?? dailyChallenge.scenario, target: dailyChallenge.target, completed: dailyChallenge.completed }"
      :free-play-options="pickerScenarioMeta.map(([key, meta]) => ({ key, label: meta.label }))"
      :insights="correlationInsights"
      :scenario-label="(k: string) => SCENARIO_META[k]?.label ?? k"
      :rank-up="rankUp"
      :rank-up-ran-today="rankUpRanToday"
      :rank-up-notice="rankUpNotice"
      :expired-drills="expiredDrillList"
      :launching="launching"
      @rank-up-step="startRankUpStep"
      @open-web="openRankUpWeb"
      @start-session="startStructuredSession"
      @play-match-drill="launchMatchDrill"
      @dismiss-match-drill="dismissCoachingDrill"
      @play-drill="(k: string) => launchScenarioCard(k as ScenarioKey)"
      @play-manual-drill="openManualDrill"
      @play-daily="launchDailyChallenge"
      @play-playlist="startPlaylist"
      @launch-free="launchFreePlay"
    />

    <template v-else>
    <!-- Header -->
    <header class="flex-shrink-0 px-6 pt-6 pb-2 flex flex-wrap items-start justify-between gap-4">
      <div>
        <p class="text-xs font-semibold uppercase tracking-[0.16em] text-red-400">Training hub</p>
        <h1 class="mt-1 text-2xl font-bold tracking-tight text-white">{{ activeTab === 'train' ? 'Drills' : activeTab === 'analytics' ? 'Analytics' : activeTab === 'leaderboards' ? 'Leaderboards' : 'Loadouts' }}</h1>
        <p class="mt-1 text-sm text-gray-400">Build a routine. Work on your next improvement.</p>
      </div>
      <div class="flex items-center gap-5 text-sm">
        <div v-if="trainingStats.streak > 0" class="text-right">
          <p class="font-semibold text-white tabular-nums">{{ trainingStats.streak }} days</p>
          <p class="text-xs text-gray-400">Current streak</p>
        </div>
        <div class="text-right">
          <p class="font-semibold text-white tabular-nums">{{ trainingStats.thisWeekCount }} sessions</p>
          <p class="text-xs text-gray-400">This week</p>
        </div>
      </div>
    </header>

    <!-- Tab nav -->
    <div class="flex flex-wrap px-6 pt-3 gap-x-6 gap-y-2 flex-shrink-0 border-b border-white/[0.08]">
      <button
        v-for="tab in (['train', 'analytics', 'leaderboards', 'loadouts'] as const)"
        :key="tab"
        :aria-pressed="activeTab === tab"
        type="button"
        class="relative pb-3 text-sm font-semibold transition-colors flex items-center gap-2"
        :class="activeTab === tab ? 'text-white' : 'text-gray-400 hover:text-white'"
        @click="activeTab = tab"
      >
        <TrainingIcon :name="tab" class="h-5 w-5" />
        {{ tab === 'train' ? 'Train' : tab === 'analytics' ? 'Analytics' : tab === 'leaderboards' ? 'Leaderboards' : 'Loadouts' }}
        <span
          v-if="activeTab === tab"
          class="absolute inset-x-0 -bottom-px h-[2px] rounded-full bg-red-500"
        />
      </button>
    </div>

    <!-- Stats strip -->
    <div v-if="activeTab !== 'train'" class="dash-panel flex mx-5 mt-3 overflow-hidden flex-shrink-0">
      <div class="flex-1 flex flex-col items-center py-2.5 gap-0.5">
        <span class="text-sm font-black tabular-nums" :class="trainingStats.streak > 0 ? 'text-orange-400' : 'text-gray-700'">
          {{ trainingStats.streak > 0 ? trainingStats.streak : '—' }}
        </span>
        <span class="text-[12px] text-gray-600 uppercase tracking-wide">Streak</span>
      </div>
      <div class="w-px bg-white/[0.05]" />
      <div class="flex-1 flex flex-col items-center py-2.5 gap-0.5">
        <span class="text-sm font-black tabular-nums text-white">{{ trainingStats.thisWeekCount }}</span>
        <span class="text-[12px] text-gray-600 uppercase tracking-wide">This week</span>
      </div>
      <div class="w-px bg-white/[0.05]" />
      <div class="flex-1 flex flex-col items-center py-2.5 gap-0.5">
        <span
          :class="['text-sm font-black tabular-nums', trainingStats.improvement === null ? 'text-gray-700' : trainingStats.improvement > 0 ? 'text-green-400' : trainingStats.improvement < 0 ? 'text-red-400' : 'text-gray-400']"
        >
          {{ trainingStats.improvement === null ? '—' : (trainingStats.improvement > 0 ? '+' : '') + trainingStats.improvement }}
        </span>
        <span :title="trainingStats.comparisonLabel" class="text-[12px] text-gray-600 uppercase tracking-wide">Matched runs vs last week</span>
      </div>
      <div class="w-px bg-white/[0.05]" />
      <div class="flex-1 flex flex-col items-center py-2.5 gap-0.5">
        <span class="text-sm font-black tabular-nums text-white">{{ trainingStats.totalSessions }}</span>
        <span class="text-[12px] text-gray-600 uppercase tracking-wide">All time</span>
      </div>
    </div>

    </template>

    <!-- Scrollable content (in UI v3 the Today and Drills tabs render inside PracticeV3) -->
    <div v-if="!uiV3 || !practiceOwnsTab(activeTab)" class="flex-1 scroll-col">

      <!-- ── TRAIN TAB ──────────────────────────────────────────────── -->
      <template v-if="activeTab === 'train' && !uiV3">
        <div class="p-4 sm:p-6 space-y-6">
          <TrainingGuidedSessionHero
            :steps="guidedSessionPreview"
            :focus-reason="sharedTrainingPlan?.focus.reason ?? null"
            :disabled="!sharedTrainingPlan || launching || drillRunning || structuredSessionActive"
            :phase-border="sessionPhaseBorder"
            :scenario-label="(k) => SCENARIO_META[k]?.label ?? k"
            @start="startStructuredSession"
          />

          <div class="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_240px] gap-6 items-start">


            <div class="space-y-5 min-w-0">
              <TrainingVodStrip
                :drills="recommendedDrills"
                :label="(k) => SCENARIO_META[k]?.label ?? k"
                :description="(k) => SCENARIO_META[k]?.description ?? ''"
                :improvement-pct="improvementRoom"
                :icon-src="scenarioIconUrl"
                :disabled="launching || drillRunning"
                @play="launchVodDrill"
                @dismiss="(d) => d.user_drill_id && dismissCoachingDrill(d.user_drill_id)"
              />

              <div>
                <div class="flex items-baseline justify-between gap-3 mb-3">
                  <h2 class="text-lg font-semibold text-white">Drill library</h2>
                  <span class="text-xs text-gray-400">{{ scenarioCards.length }} drills</span>
                </div>
                <div class="flex flex-wrap gap-2" aria-label="Drill categories">
                  <button
                    v-for="category in DRILL_CATEGORY_FILTERS"
                    :key="category.id"
                    :aria-pressed="activeDrillCategory === category.id"
                    type="button"
                    class="rounded-lg border px-4 py-2.5 text-sm font-medium transition-colors inline-flex items-center gap-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-400"
                    :class="categoryFilterClass(category.id)"
                    @click="activeDrillCategory = category.id"
                  >
                    <TrainingIcon :name="category.id" class="h-5 w-5" />
                    {{ category.label }}
                  </button>
                </div>
              </div>

              <div class="grid grid-cols-[repeat(auto-fit,minmax(min(100%,260px),1fr))] gap-4">
                <TrainingScenarioCard
                  v-for="card in scenarioCards"
                  :key="card.scenario"
                  :scenario="card.scenario"
                  :label="SCENARIO_META[card.scenario]?.label ?? card.scenario"
                  :description="SCENARIO_META[card.scenario]?.description ?? ''"
                  :beta="isBetaScenario(card.scenario)"
                  :difficulty="card.drill.difficulty"
                  :duration-seconds="card.drill.duration_seconds"
                  :personal-best="card.pb"
                  :global-rank="card.rank"
                  :progress="card.progress"
                  :reason="card.drill.reason || null"
                  :icon-src="scenarioIconUrl(card.scenario)"
                  :accent="{
                    color: SCENARIO_META[card.scenario]?.color ?? 'text-gray-400',
                    bg: SCENARIO_META[card.scenario]?.bg ?? 'bg-white/[0.04]',
                    border: SCENARIO_META[card.scenario]?.border ?? 'border-white/[0.08]',
                    band: SCENARIO_META[card.scenario]?.band ?? 'bg-white/20',
                  }"
                  :completed="card.completed"
                  :running="drillRunning && activeDrill?.scenario === card.scenario"
                  :disabled="launching || drillRunning"
                  @play="openManualDrill(card.scenario)"
                />
              </div>
            </div>
            <aside class="grid grid-cols-1 sm:grid-cols-2 2xl:grid-cols-1 gap-4">
              <button
                type="button"
                class="rounded-xl border border-white/[0.09] bg-white/[0.02] px-3 py-2.5 text-left hover:bg-white/[0.04] transition-colors"
                @click="activeTab = 'loadouts'"
              >
                <p class="text-xs font-black uppercase tracking-[0.16em] text-gray-500">Active loadout</p>
                <p class="text-sm font-bold text-white mt-0.5">Competitive preset</p>
                <p class="text-xs text-gray-400 mt-0.5">Crosshair and sensitivity</p>
              </button>

              <div
                class="rounded-xl border overflow-hidden"
                :class="dailyChallenge.completed ? 'border-green-500/30 bg-green-500/[0.05]' : 'border-red-500/20 bg-red-500/[0.04]'"
              >
                <div class="flex items-center gap-3 px-3 py-2.5">
                  <img
                    v-if="!dailyChallenge.completed"
                    :src="TRAINING_ARTWORK.dailyChallenge"
                    alt=""
                    aria-hidden="true"
                    class="w-7 h-7 rounded-lg flex-shrink-0 object-cover"
                  />
                  <div v-else :class="['w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 bg-green-500/10 text-green-400']">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="w-3.5 h-3.5"><polyline points="20 6 9 17 4 12"/></svg>
                  </div>
                  <div class="flex-1 min-w-0">
                    <span class="text-xs font-black uppercase tracking-[0.16em]" :class="dailyChallenge.completed ? 'text-green-400' : 'text-red-400'">Daily challenge</span>
                    <p class="text-sm font-bold text-white mt-0.5">Score {{ dailyChallenge.target }}+ · {{ SCENARIO_META[dailyChallenge.scenario]?.label }}</p>
                  </div>
                  <button
                    v-if="!dailyChallenge.completed"
                    type="button"
                    :disabled="launching || drillRunning"
                    class="text-xs font-bold text-red-400 border border-red-500/30 rounded-lg px-2.5 py-1 disabled:opacity-40"
                    @click="launchDailyChallenge"
                  >Play</button>
                </div>
              </div>

              <div class="rounded-xl border border-white/10 bg-white/[0.02] p-4 space-y-3">
                <label for="free-play-scenario" class="block text-sm font-semibold text-white">Quick play</label>
                <select id="free-play-scenario" v-model="freePlayScenario" class="w-full rounded-md border border-white/15 bg-[#171719] p-2.5 text-sm text-gray-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-red-400">
                  <option v-for="[key, meta] in pickerScenarioMeta" :key="key" :value="key">{{ meta.label }}</option>
                </select>
                <button type="button" class="w-full rounded-md border border-white/15 px-3 py-2.5 text-sm font-semibold text-white hover:bg-white/[0.06] disabled:opacity-40" :disabled="launching || drillRunning" @click="launchFreePlay">Launch drill</button>
              </div>
              <RouterLink to="/training/calibration" class="text-xs text-gray-400 hover:text-white">Valorant calibration prototype →</RouterLink>
            </aside>
          </div>
        </div>
      </template>

      <!-- UI v3 Analytics (legacy body below, unchanged) -->
      <PracticeAnalyticsV3
        v-if="uiV3 && activeTab === 'analytics'"
        :loading="loadingHistory"
        :history="apiHistory"
        :benchmark="benchmarkData"
        :drills="Object.entries(SCENARIO_META).map(([key, meta]) => ({ key, label: meta.label, description: meta.description }))"
        :radar-keys="RADAR_SCENARIOS"
        :radar="radarData"
        :scoring-note="scoringNote"
        :sparkline="buildSparkline"
        :insights="correlationInsights"
        :achievements="displayAchievements.map(a => ({ ...a, unlocked: isUnlocked(a.id), date: isUnlocked(a.id) ? formatAchievementDate(achievements.unlocked.value[a.id]) : '' }))"
        :week-count="trainingStats.thisWeekCount"
        :week-exporting="weekCardExporting"
        :week-done="weekCardDone"
        @share-week="exportWeeklyCard"
        @run-removed="retryTrainerRefresh"
        @start="(k) => launchDrill(drillForScenario(k as ScenarioKey))"
      />

      <template v-if="!uiV3">
      <!-- ── ANALYTICS TAB ─────────────────────────────────────────────── -->
      <template v-if="activeTab === 'analytics'">
        <div class="grid grid-cols-[340px_1fr] gap-4 p-3 items-start">

          <!-- LEFT column -->
          <div class="flex flex-col gap-3">

            <!-- Share Week button row -->
            <div class="flex items-center justify-between gap-2">
              <span class="text-[12px] font-black uppercase tracking-[0.18em] text-gray-600">This Week</span>
              <button
                :disabled="weekCardExporting || trainingStats.thisWeekCount === 0"
                class="flex items-center gap-1.5 text-[12px] font-bold rounded-lg px-3 py-1.5 border transition-all disabled:opacity-40"
                :class="weekCardDone
                  ? 'text-green-400 border-green-500/20 bg-green-500/[0.05]'
                  : 'text-red-400 border-red-500/25 bg-red-500/[0.04] hover:bg-red-500/[0.10]'"
                @click="exportWeeklyCard"
              >
                <svg v-if="weekCardExporting" class="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/></svg>
                <svg v-else-if="weekCardDone" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" class="w-3 h-3"><polyline points="20 6 9 17 4 12"/></svg>
                <svg v-else viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="w-3 h-3"><path d="M4 12v8a2 2 0 002 2h12a2 2 0 002-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>
                {{ weekCardExporting ? 'Saving…' : weekCardDone ? 'Saved!' : 'Share Week' }}
              </button>
            </div>

            <!-- Personal Records trophy row -->
            <div v-if="hasAnyPersonalBest" class="rounded-xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
              <div class="flex items-center gap-2 px-4 py-2.5 border-b border-white/[0.09]">
                <span class="text-[12px] font-black uppercase tracking-[0.18em] text-gray-500">Personal Records</span>
                <div class="flex-1 h-px bg-white/[0.04]" />
                <span class="text-yellow-500/70 flex items-center" v-html="ICON_TROPHY_SM" />
              </div>
              <div class="flex divide-x divide-white/[0.05]">
                <div
                  v-for="s in RADAR_SCENARIOS"
                  :key="s"
                  class="flex-1 flex flex-col items-center py-3 px-1 gap-1"
                >
                  <div class="w-2 h-2 rounded-full flex-shrink-0" :class="SCENARIO_META[s].dot" />
                  <span class="text-[12px] text-gray-500 font-semibold uppercase tracking-wide text-center leading-tight">{{ SCENARIO_META[s].label }}</span>
                  <span
                    class="text-sm font-black tabular-nums"
                    :class="(apiHistory?.by_scenario[s]?.best_score ?? null) != null ? scoreColor(apiHistory!.by_scenario[s].best_score!) : 'text-gray-700'"
                  >{{ apiHistory?.by_scenario[s]?.best_score ?? '—' }}</span>
                </div>
              </div>
            </div>

            <!-- Skill Radar -->
            <div class="rounded-xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
              <div class="flex items-center gap-2 px-4 py-2.5 border-b border-white/[0.09]">
                <span class="text-[12px] font-black uppercase tracking-[0.18em] text-gray-500">Skill Radar</span>
                <div class="flex-1 h-px bg-white/[0.04]" />
                <span class="text-[12px] text-gray-700">personal bests</span>
              </div>
              <div class="flex items-center justify-center gap-4 py-4 px-4">
                <svg width="140" height="140" viewBox="0 0 140 140" class="flex-shrink-0">
                  <!-- grid rings -->
                  <path v-for="(gp, gi) in radarData.gridPaths" :key="gi" :d="gp" fill="none" stroke="rgba(255,255,255,0.05)" stroke-width="0.75" />
                  <!-- axis lines -->
                  <line v-for="(ax, ai) in radarData.axisLines" :key="ai" :x1="ax.x1" :y1="ax.y1" :x2="ax.x2" :y2="ax.y2" stroke="rgba(255,255,255,0.07)" stroke-width="0.75" />
                  <!-- outer ring -->
                  <path :d="radarData.outerPath" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="1" />
                  <!-- data fill (only when there is data) -->
                  <path v-if="radarData.hasData" :d="radarData.dataPath" fill="rgba(255,70,85,0.10)" stroke="rgba(255,70,85,0.60)" stroke-width="1.5" stroke-linejoin="round" />
                  <!-- vertex dots -->
                  <circle
                    v-for="(s, vi) in RADAR_SCENARIOS" :key="s"
                    :cx="radarData.dataVertices[vi].x"
                    :cy="radarData.dataVertices[vi].y"
                    :r="radarData.scores[vi] > 0 ? 3 : 0"
                    :fill="RADAR_COLORS[s]"
                  />
                  <!-- labels -->
                  <text
                    v-for="(lbl, li) in radarData.labels" :key="li"
                    :x="lbl.x" :y="lbl.y"
                    :fill="lbl.color"
                    font-size="8.5"
                    font-weight="700"
                    text-anchor="middle"
                    dominant-baseline="middle"
                  >{{ lbl.text }}</text>
                </svg>
                <!-- Score pills -->
                <div class="flex flex-col gap-2">
                  <div v-for="(s, ri) in RADAR_SCENARIOS" :key="s" class="flex items-center gap-2">
                    <div class="w-1.5 h-1.5 rounded-full flex-shrink-0" :style="{ backgroundColor: RADAR_COLORS[s] }" />
                    <span class="text-[12px] text-gray-500 w-14">{{ SCENARIO_META[s]?.label }}</span>
                    <span :class="['text-[12px] font-black tabular-nums w-6 text-right', radarData.scores[ri] > 0 ? scoreColor(radarData.scores[ri]) : 'text-gray-700']">
                      {{ radarData.scores[ri] > 0 ? radarData.scores[ri] : '—' }}
                    </span>
                  </div>
                </div>
              </div>
              <div v-if="!radarData.hasData" class="px-4 pb-3 -mt-2 text-center">
                <p class="text-[12px] text-gray-700">Complete training sessions to build your radar.</p>
              </div>
            </div>

          </div><!-- end LEFT column -->

          <!-- RIGHT column -->
          <div class="flex flex-col gap-3">

            <div v-if="loadingHistory" class="flex items-center justify-center py-8 gap-2">
              <svg class="w-4 h-4 animate-spin text-gray-600" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4" />
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
              </svg>
              <span class="text-xs text-gray-600">Loading history…</span>
            </div>

            <div v-else-if="!apiHistory || !apiHistory.total" class="py-8 text-center">
              <p class="text-xs text-gray-600">No training history yet.</p>
              <p class="text-[12px] text-gray-700 mt-1">Complete some drills to see your progress.</p>
            </div>

            <template v-if="apiHistory && apiHistory.total">
              <div class="flex flex-col gap-3">
                <div
                  v-for="(meta, scenario) in SCENARIO_META"
                  :key="scenario"
                  class="rounded-xl border border-white/[0.07] overflow-hidden bg-white/[0.02]"
                >
                  <div class="flex items-center gap-3 px-4 py-3">
                    <!-- Colour dot -->
                    <div :class="['w-2 h-2 rounded-full flex-shrink-0', meta.dot]" />

                    <div class="flex-1 min-w-0">
                      <div class="flex items-center gap-2 mb-0.5">
                        <span class="text-xs font-bold text-white">{{ meta.label }}</span>
                        <!-- Trend badge -->
                        <span
                          v-if="apiHistory.by_scenario[scenario]?.trend !== null"
                          :class="['text-[12px] font-bold', trendColor(apiHistory.by_scenario[scenario]?.trend ?? null)]"
                        >
                          {{ trendIcon(apiHistory.by_scenario[scenario]?.trend ?? null) }}
                          {{
                            Math.abs(apiHistory.by_scenario[scenario]?.trend ?? 0).toFixed(1)
                          }}
                          pts
                        </span>
                      </div>
                      <p class="text-[12px] text-gray-600">{{ meta.description }}</p>
                    </div>

                    <!-- Best score -->
                    <div class="text-right flex-shrink-0">
                      <div
                        v-if="apiHistory.by_scenario[scenario]?.best_score !== null"
                        :class="['text-lg font-black tabular-nums leading-none', scoreColor(apiHistory.by_scenario[scenario]?.best_score ?? 0)]"
                      >
                        {{ apiHistory.by_scenario[scenario]?.best_score }}
                      </div>
                      <div v-else class="text-sm font-black text-gray-700">—</div>
                      <div class="text-[12px] text-gray-600 mt-0.5">best</div>
                    </div>

                    <!-- Sparkline -->
                    <div class="ml-2 flex-shrink-0">
                      <svg width="80" height="28" class="overflow-visible">
                        <path
                          v-if="buildSparkline(scenario)"
                          :d="buildSparkline(scenario)"
                          fill="none"
                          :stroke="meta.dot.replace('bg-', '').includes('red') ? '#f87171' : meta.dot.replace('bg-', '').includes('sky') ? '#38bdf8' : meta.dot.replace('bg-', '').includes('amber') ? '#fbbf24' : '#a78bfa'"
                          stroke-width="1.5"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                        />
                        <text v-if="!buildSparkline(scenario)" x="40" y="16" text-anchor="middle" font-size="9" fill="#374151">No data</text>
                      </svg>
                    </div>
                  </div>

                  <!-- Last 5 mini bars -->
                  <div
                    v-if="apiHistory.by_scenario[scenario]?.sessions?.length"
                    class="flex gap-px px-4 pb-3"
                  >
                    <div
                      v-for="(sess, si) in [...(apiHistory.by_scenario[scenario]?.sessions ?? [])].reverse().slice(-8)"
                      :key="si"
                      class="flex-1 flex flex-col items-center gap-0.5"
                    >
                      <div class="w-full bg-white/[0.05] rounded-sm relative" style="height: 24px">
                        <div
                          :class="['absolute bottom-0 left-0 right-0 rounded-sm transition-all', scoreBarColor(sess.score)]"
                          :style="{ height: (sess.score / 100) * 24 + 'px' }"
                        />
                      </div>
                      <span class="text-[12px] text-gray-700 tabular-nums">{{ sess.score }}</span>
                    </div>
                  </div>

                  <!-- Benchmark row -->
                  <div
                    v-if="(benchmarkData?.[scenario]?.peers ?? 0) >= 5"
                    class="px-4 pb-3 border-t border-white/[0.07] pt-2.5"
                  >
                    <div class="flex items-center justify-between mb-1.5">
                      <span class="text-[12px] font-black uppercase tracking-[0.15em] text-gray-600">vs All Players</span>
                      <span
                        v-if="benchmarkData![scenario].label"
                        class="text-[12px] font-bold px-1.5 py-0.5 rounded-full"
                        :class="{
                          'bg-green-500/10 text-green-400 border border-green-500/30': (benchmarkData![scenario].percentile ?? 0) >= 75,
                          'bg-blue-500/10 text-blue-400 border border-blue-500/30': (benchmarkData![scenario].percentile ?? 0) >= 50 && (benchmarkData![scenario].percentile ?? 0) < 75,
                          'bg-white/5 text-gray-500 border border-white/10': (benchmarkData![scenario].percentile ?? 0) < 50,
                        }"
                      >{{ benchmarkData![scenario].label }}</span>
                    </div>
                    <!-- Dual-bar: user best vs global avg -->
                    <div class="space-y-1">
                      <div class="flex items-center gap-2">
                        <span class="text-[12px] text-gray-600 w-10 text-right shrink-0">You</span>
                        <div class="flex-1 bg-white/[0.05] rounded-full h-1.5 overflow-hidden">
                          <div
                            class="h-full rounded-full bg-red-500/70 transition-all duration-700"
                            :style="{ width: (benchmarkData![scenario].user_best ?? 0) + '%' }"
                          />
                        </div>
                        <span class="text-[12px] tabular-nums font-bold text-red-400 w-7 shrink-0">{{ benchmarkData![scenario].user_best ?? '—' }}</span>
                      </div>
                      <div class="flex items-center gap-2">
                        <span class="text-[12px] text-gray-600 w-10 text-right shrink-0">Avg</span>
                        <div class="flex-1 bg-white/[0.05] rounded-full h-1.5 overflow-hidden">
                          <div
                            class="h-full rounded-full bg-gray-500/50 transition-all duration-700"
                            :style="{ width: (benchmarkData![scenario].global_avg ?? 0) + '%' }"
                          />
                        </div>
                        <span class="text-[12px] tabular-nums text-gray-500 w-7 shrink-0">{{ benchmarkData![scenario].global_avg ?? '—' }}</span>
                      </div>
                    </div>
                    <p class="text-[12px] text-gray-700 mt-1">{{ benchmarkData![scenario].peers }} players · {{ benchmarkData![scenario].comparison?.difficulty }} · {{ benchmarkData![scenario].comparison?.duration_seconds }}s</p>
                  </div>
                </div>
              </div>
            </template>

            <!-- Correlation Insights -->
            <div v-if="correlationInsights.length" class="rounded-xl border border-white/[0.08] overflow-hidden">
              <div class="flex items-center gap-2 px-4 py-2.5 border-b border-white/[0.09]">
                <div class="w-1.5 h-1.5 rounded-full bg-red-500 flex-shrink-0" />
                <span class="text-[12px] font-black uppercase tracking-[0.18em] text-gray-400">Training Insights</span>
              </div>
              <div class="divide-y divide-white/[0.04]">
                <div
                  v-for="(insight, i) in correlationInsights"
                  :key="i"
                  class="flex items-start gap-3 px-4 py-2.5"
                >
                  <div class="w-1.5 h-1.5 rounded-full bg-red-500/50 flex-shrink-0 mt-1.5" />
                  <p class="text-[12px] text-gray-400 leading-relaxed">{{ insight }}</p>
                </div>
              </div>
            </div>

            <!-- Achievements -->
            <div class="rounded-xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
              <div class="flex items-center gap-2 px-4 py-2.5 border-b border-white/[0.09]">
                <span class="text-[12px] font-black uppercase tracking-[0.18em] text-gray-500">Achievements</span>
                <div class="flex-1 h-px bg-white/[0.04]" />
                <span class="text-[12px] text-gray-700">{{ unlockedCount }} / {{ ACHIEVEMENTS.length }}</span>
              </div>
              <div class="grid grid-cols-3 gap-px p-px bg-white/[0.04]">
                <div
                  v-for="ach in displayAchievements"
                  :key="ach.id"
                  class="flex flex-col items-center gap-1 px-2 py-3 text-center"
                  :class="isUnlocked(ach.id) ? 'bg-white/[0.02]' : 'bg-white/[0.01]'"
                  :title="isUnlocked(ach.id) ? ach.description : ach.secret ? '???' : ach.description"
                >
                  <span class="flex items-center justify-center" :class="isUnlocked(ach.id) ? '' : 'grayscale opacity-30'">
                    <span v-if="ach.secret && !isUnlocked(ach.id)" v-html="ICON_LOCK" />
                    <span v-else v-html="ach.icon" />
                  </span>
                  <span class="text-[12px] font-bold leading-tight" :class="isUnlocked(ach.id) ? 'text-white' : 'text-gray-700'">
                    {{ ach.secret && !isUnlocked(ach.id) ? '???' : ach.name }}
                  </span>
                  <span v-if="isUnlocked(ach.id)" class="text-[12px] text-red-400/70 font-medium">
                    {{ formatAchievementDate(achievements.unlocked.value[ach.id]) }}
                  </span>
                </div>
              </div>
            </div>

          </div><!-- end RIGHT column -->
        </div><!-- end grid -->
      </template>

      </template>

      <!-- ── LEADERBOARDS TAB ───────────────────────────────────────── -->
      <template v-if="activeTab === 'leaderboards'">
        <TrainingLeaderboardsTab
          @play="(p) => launchDrill({ scenario: p.scenario, difficulty: p.difficulty as AssignedDrill['difficulty'], duration_seconds: p.duration_seconds, weakness: '', weakness_score: 0, reason: '' })"
          :sessions="apiHistory?.sessions ?? null"
        />
      </template>

      <!-- ── LOADOUTS TAB ────────────────────────────────────────────── -->
      <template v-if="activeTab === 'loadouts'">
        <TrainingLoadoutsTab />
      </template>

    </div>
  </div>
</template>

<style scoped>
.result-in-enter-active {
  transition: all 0.25s ease;
}
.result-in-enter-from {
  opacity: 0;
  transform: translateY(-6px);
}
.modal-fade-enter-active {
  transition: opacity 0.2s ease;
}
.modal-fade-leave-active {
  transition: opacity 0.15s ease;
}
.modal-fade-enter-from,
.modal-fade-leave-to {
  opacity: 0;
}
.modal-fade-enter-active > div {
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.modal-fade-enter-from > div {
  transform: scale(0.92) translateY(10px);
}
.pb-slide-enter-active,
.pb-slide-leave-active {
  transition: opacity 0.3s ease, transform 0.3s ease;
}
.pb-slide-enter-from {
  opacity: 0;
  transform: translateX(12px);
}
.pb-slide-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}
/* ── UI v3 in-session strips + dialogs ─────────────────────────────────── */
.uf-insession { flex: none; display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 10px 40px; background: var(--uf-chrome); border-bottom: 1px solid var(--uf-line); }
.uf-insession-dot { width: 8px; height: 8px; background: var(--uf-red); flex: none; }
.uf-insession-end { margin-left: auto; display: inline-flex; align-items: center; gap: 18px; }
.uf-insession-steps { display: flex; gap: 4px; margin: 0; padding: 0; list-style: none; }
.uf-insession-steps li { width: 18px; height: 3px; background: var(--uf-line-2); }
.uf-insession-steps li.done { background: var(--uf-bone); }
.uf-insession-steps li.next { background: var(--uf-red); }
.uf-result-hero { display: flex; align-items: flex-end; gap: 22px; }
.uf-result-side { display: flex; flex-direction: column; gap: 6px; padding-bottom: 10px; }
.uf-result-bar { height: 3px; background: var(--uf-line); }
.uf-result-bar > span { display: block; height: 100%; background: var(--uf-bone); }
.uf-result-stats { display: flex; gap: 22px; margin: 0; }
.uf-result-stats > div:not(.uf-hair-v) { display: flex; flex-direction: column-reverse; gap: 4px; }
.uf-result-stats dd { margin: 0; }
.uf-summary-steps { list-style: none; margin: 0; padding: 0; }
.uf-summary-steps li { display: flex; align-items: baseline; gap: 12px; padding: 10px 0; border-top: 1px solid var(--uf-line); }
</style>
