/**
 * Static Valorant helpers for the desktop renderer.
 * Mirrors the pure-function portions of the website's useValorant composable.
 * No Vue reactivity — safe to import anywhere in the Electron renderer.
 */

// ── Agent images ──────────────────────────────────────────────────────────────

/** valorant-api.com content UUIDs used for CDN media URLs */
const AGENT_CDN_UUIDS: Record<string, string> = {
  astra: '41fb69c1-4189-7b37-f117-bcaf1e96f1bf',
  breach: '5f8d3a7f-467b-97f3-062c-13acf203c006',
  brimstone: '9f0d8ba9-4140-b941-57d3-a7ad57c6b417',
  chamber: '22697a3d-45bf-8dd7-4fec-84a9e28c69d7',
  clove: '1dbf2edd-4729-0984-3115-daa5eed44993',
  cypher: '117ed9e3-49f3-6512-3ccf-0cada7e3823b',
  deadlock: 'cc8b64c8-4b25-4ff9-6e7f-37b4da43d235',
  fade: 'dade69b4-4f5a-8528-247b-219e5a1facd6',
  gekko: 'e370fa57-4757-3604-3648-499e1f642d3f',
  harbor: '95b78ed7-4637-86d9-7e41-71ba8c293152',
  hush: 'ddd5a15c-4fbe-42fa-3789-11a55ca5ee04',
  iso: '0e38b510-41a8-5780-5e8f-568b2a4f2d6c',
  jett: 'add6443a-41bd-e414-f6ad-e58d267f4e95',
  kayo: '601dbbe7-43ce-be57-2a40-4abd24953621',
  killjoy: '1e58de9c-4950-5125-93e9-a0aee9f98746',
  miks: '7c8a4701-4de6-9355-b254-e09bc2a34b72',
  neon: 'bb2a4828-46eb-8cd1-e765-15848195d751',
  omen: '8e253930-4c05-31dd-1b6c-968525494517',
  phoenix: 'eb93336a-449b-9c1b-0a54-a891f7921d69',
  raze: 'f94c3b30-42be-e959-889c-5aa313dba261',
  reyna: 'a3bfb853-43b2-7238-a4f1-ad90e9e46bcc',
  sage: '569fdd95-4d10-43ab-ca70-79becc718b46',
  skye: '6f2a04ca-43e0-be17-7f36-b3908627744d',
  sova: '320b2a48-4d9b-a075-30f1-1f93a9b638fa',
  tejo: 'b444168c-4e35-8076-db47-ef9bf368f384',
  veto: '92eeef5d-43b5-1d4a-8d03-b3927a09034b',
  viper: '707eab51-4836-f488-046a-cda6bf494859',
  vyse: 'efba5359-4016-a1e5-7626-b1ae76895940',
  waylay: 'df1cb487-4902-002e-5c17-d28e83e78588',
  yoru: '7f94d92c-4234-0a36-9646-3a87eb8b5c89',
}

const AGENT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const AGENT_NAME_BY_UUID: Record<string, string> = Object.fromEntries(
  Object.entries(AGENT_CDN_UUIDS).map(([key, uuid]) => [
    uuid,
    key === 'kayo' ? 'KAY/O' : key.charAt(0).toUpperCase() + key.slice(1),
  ]),
)

/**
 * Display name for a stored agent value. Older builds stored the raw Riot uuid when an agent
 * was newer than their tables; turn known uuids back into names and leave everything else as is.
 */
export function normalizeAgentName(agent: string | null | undefined): string | null {
  const value = agent?.trim()
  if (!value) return null
  if (AGENT_UUID_RE.test(value)) return AGENT_NAME_BY_UUID[value.toLowerCase()] ?? value
  return value
}

/**
 * Returns a CDN display-icon URL for the given agent name (or raw Riot agent uuid).
 */
export function getAgentImage(agentName: string | null | undefined): string {
  if (!agentName) return ''
  const trimmed = agentName.trim()
  // An agent newer than this build is stored as its uuid — the CDN serves art by uuid directly.
  if (AGENT_UUID_RE.test(trimmed)) return `https://media.valorant-api.com/agents/${trimmed.toLowerCase()}/displayicon.png`
  const key = trimmed.toLowerCase().replace(/[/\s]/g, '')
  const uuid = AGENT_CDN_UUIDS[key]
  if (uuid) return `https://media.valorant-api.com/agents/${uuid}/displayicon.png`
  return ''
}

// ── Weapon images ─────────────────────────────────────────────────────────────

const WEAPON_CDN_UUIDS: Record<string, string> = {
  classic:  '29a0cfab-485b-f5d5-779a-b59f85e204a8',
  shorty:   '42da8ccc-40d5-affc-beec-15aa47b42eda',
  frenzy:   '44d4e95c-4157-0037-81b2-17841bf2e8e3',
  ghost:    '1baa85b4-4c70-1284-64bb-6481dfc3bb4e',
  sheriff:  'e336c6b8-418d-9340-d77f-7a9e4cfe0702',
  stinger:  'f7e1b454-4ad4-1063-ec0a-159e56b58941',
  spectre:  '462080d1-4035-2937-7c09-27aa2a5c27a7',
  bucky:    '910be174-449b-c412-ab22-d0873436b21b',
  judge:    'ec845bf4-4f79-ddda-a3da-0db3774b2794',
  bulldog:  'ae3de142-4d85-2547-dd26-4e90bed35cf7',
  guardian: '4ade7faa-4cf1-8376-95ef-39884480959b',
  phantom:  'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a',
  vandal:   '9c82e19d-4575-0200-1a81-3eacf00cf872',
  marshal:  'c4883e50-4494-202c-3ec3-6b8a9284f00b',
  outlaw:   '5f0aaf7a-4289-3998-d5ff-eb9a5cf7ef5c',
  warden:   '8db0a1bf-4a50-832a-4566-faaaa6d250ca',
  bandit:   '410b2e0b-4ceb-1321-1727-20858f7f3477',
  operator: 'a03b24d3-4319-996d-0f8c-94bbfba1dfc7',
  ares:     '55d8a0f4-4274-ca67-fe2c-06ab45efdf58',
  odin:     '63e6c2b6-4a8e-869c-3d4c-e38355226584',
  melee:    '2f59173c-4bed-b6c3-2191-dea9b58be9c7',
  knife:    '2f59173c-4bed-b6c3-2191-dea9b58be9c7',
}

/** Returns the display-icon CDN URL for a Valorant weapon name. */
export function getWeaponImage(weaponName: string | null | undefined): string {
  if (!weaponName) return ''
  const key = weaponName.toLowerCase().replace(/[/\s-]/g, '')
  const uuid = WEAPON_CDN_UUIDS[key]
  return uuid ? `https://media.valorant-api.com/weapons/${uuid}/displayicon.png` : ''
}

/** valorant-api.com ability slot path segment (lowercase). */
export type AbilitySlotKey = 'grenade' | 'ability1' | 'ability2' | 'ultimate'

/** Normalise Riot / valorant-api slot names to CDN path keys. */
export function normalizeAbilitySlot(
  slot: string | null | undefined,
): AbilitySlotKey | null {
  if (!slot) return null
  const s = slot.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (s === 'grenade' || s === 'grenadeability') return 'grenade'
  if (s === 'ability1') return 'ability1'
  if (s === 'ability2') return 'ability2'
  if (s === 'ultimate') return 'ultimate'
  return null
}

/**
 * Returns a CDN URL for a specific agent ability icon (official valorant-api.com assets).
 * Slots: grenade=C, ability1=Q, ability2=E, ultimate=X
 */
export function getAbilityIcon(
  agentName: string | null | undefined,
  slot: AbilitySlotKey | string | null | undefined,
): string {
  if (!agentName || !slot) return ''
  const slotKey = typeof slot === 'string' && !slot.includes('/')
    ? normalizeAbilitySlot(slot)
    : (slot as AbilitySlotKey)
  if (!slotKey) return ''
  const key = agentName.toLowerCase().replace(/[/\s]/g, '')
  const uuid = AGENT_CDN_UUIDS[key]
  if (!uuid) return ''
  return `https://media.valorant-api.com/agents/${uuid}/abilities/${slotKey}/displayicon.png`
}

// ── Agent roles ───────────────────────────────────────────────────────────────

const AGENT_ROLES: Record<string, string> = {
  jett: 'Duelist',
  phoenix: 'Duelist',
  reyna: 'Duelist',
  raze: 'Duelist',
  yoru: 'Duelist',
  neon: 'Duelist',
  iso: 'Duelist',
  waylay: 'Duelist',
  hush: 'Duelist',
  brimstone: 'Controller',
  omen: 'Controller',
  viper: 'Controller',
  astra: 'Controller',
  harbor: 'Controller',
  harbour: 'Controller',
  clove: 'Controller',
  miks: 'Controller',
  breach: 'Initiator',
  sova: 'Initiator',
  skye: 'Initiator',
  fade: 'Initiator',
  gekko: 'Initiator',
  tejo: 'Initiator',
  kayo: 'Initiator',
  killjoy: 'Sentinel',
  cypher: 'Sentinel',
  sage: 'Sentinel',
  chamber: 'Sentinel',
  deadlock: 'Sentinel',
  vyse: 'Sentinel',
  veto: 'Sentinel',
}

/** Returns the role string for a given agent name. */
export function getAgentRole(agentName: string | null | undefined): string {
  if (!agentName) return 'Agent'
  const key = agentName.toLowerCase().replace(/[/\s]/g, '')
  return AGENT_ROLES[key] ?? 'Agent'
}

// ── Agent colours ─────────────────────────────────────────────────────────────

const AGENT_COLORS: Record<string, string> = {
  astra: '#9b6dff',
  breach: '#e07030',
  brimstone: '#d94f1e',
  chamber: '#c8a227',
  clove: '#c87de8',
  cypher: '#4ca3d4',
  deadlock: '#3bcfb4',
  fade: '#7b3fa8',
  gekko: '#4ec94e',
  harbor: '#17b0a0',
  hush: '#f47ac7',
  iso: '#3a85d4',
  jett: '#91c9f0',
  kayo: '#d43a3a',
  killjoy: '#f0c330',
  miks: '#462b75',
  neon: '#5baaff',
  omen: '#9052c8',
  phoenix: '#f05a1e',
  raze: '#e88020',
  reyna: '#bf47c8',
  sage: '#24c69e',
  skye: '#42cc6a',
  sova: '#2b6cc4',
  tejo: '#8ecf5a',
  viper: '#36c46a',
  vyse: '#8898aa',
  yoru: '#5c3cc8',
  waylay: '#f03060',
  veto: '#6a8aa8',
}

/** Returns a hex accent colour for a given agent name (for glows, borders, etc.). */
export function getAgentColor(agentName: string | null | undefined): string {
  if (!agentName) return '#6366f1'
  const key = agentName.toLowerCase().replace(/[/\s]/g, '')
  return AGENT_COLORS[key] ?? '#6366f1'
}

// ── Map images ────────────────────────────────────────────────────────────────

/** Game modes / practice areas stored as map names — not real maps. */
export const NON_MAP_NAMES = new Set([
  'teamdeathmatch',
  'deathmatch',
  'training',
  'basictraining',
  'npev2',
])

/** Riot codenames and legacy stored names → canonical asset key. */
const MAP_NAME_ALIASES: Record<string, string> = {
  duality: 'bind',
  triad: 'haven',
  bonsai: 'split',
  port: 'icebox',
  foxtrot: 'breeze',
  canyon: 'fracture',
  pitt: 'pearl',
  jam: 'lotus',
  juliett: 'sunset',
  infinity: 'abyss',
  rook: 'corrode',
  plummet: 'summit',
  hurmalley: 'district',
  hurmdistrict: 'district',
  hurmbowl: 'kasbah',
  hurmkasbah: 'kasbah',
  hurmhelix: 'drift',
  hurmhightide: 'glitch',
  hurmyard: 'piazza',
  yard: 'piazza',
  range: 'therange',
  abilitydraft: 'gauntlet',
  npev2: 'basictraining',
}

const MAP_DISPLAY_NAMES: Record<string, string> = {
  ascent: 'Ascent',
  bind: 'Bind',
  haven: 'Haven',
  split: 'Split',
  icebox: 'Icebox',
  breeze: 'Breeze',
  fracture: 'Fracture',
  pearl: 'Pearl',
  lotus: 'Lotus',
  sunset: 'Sunset',
  abyss: 'Abyss',
  corrode: 'Corrode',
  summit: 'Summit',
  district: 'District',
  kasbah: 'Kasbah',
  drift: 'Drift',
  glitch: 'Glitch',
  piazza: 'Piazza',
  therange: 'The Range',
  rangev2: 'The Range',
  gauntlet: 'Gauntlet',
  skirmisha: 'Skirmish A',
  skirmishb: 'Skirmish B',
  skirmishc: 'Skirmish C',
  skirmishd: 'Skirmish D',
  skirmishe: 'Skirmish E',
  basictraining: 'Basic Training',
}

const MAP_SPLASH_URLS: Record<string, string> = {
  abyss: 'https://media.valorant-api.com/maps/224b0a95-48b9-f703-1bd8-67aca101a61f/splash.png',
  ascent: 'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/splash.png',
  bind: 'https://media.valorant-api.com/maps/2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba/splash.png',
  breeze: 'https://media.valorant-api.com/maps/2fb9a4fd-47b8-4e7d-a969-74b4046ebd53/splash.png',
  corrode: 'https://media.valorant-api.com/maps/1c18ab1f-420d-0d8b-71d0-77ad3c439115/splash.png',
  district: 'https://media.valorant-api.com/maps/690b3ed2-4dff-945b-8223-6da834e30d24/splash.png',
  drift: 'https://media.valorant-api.com/maps/2c09d728-42d5-30d8-43dc-96a05cc7ee9d/splash.png',
  fracture: 'https://media.valorant-api.com/maps/b529448b-4d60-346e-e89e-00a4c527a405/splash.png',
  glitch: 'https://media.valorant-api.com/maps/d6336a5a-428f-c591-98db-c8a291159134/splash.png',
  haven: 'https://media.valorant-api.com/maps/2bee0dc9-4ffe-519b-1cbd-7fbe763a6047/splash.png',
  icebox: 'https://media.valorant-api.com/maps/e2ad5c54-4114-a870-9641-8ea21279579a/splash.png',
  kasbah: 'https://media.valorant-api.com/maps/12452a9d-48c3-0b02-e7eb-0381c3520404/splash.png',
  lotus: 'https://media.valorant-api.com/maps/2fe4ed3a-450a-948b-6d6b-e89a78e680a9/splash.png',
  pearl: 'https://media.valorant-api.com/maps/fd267378-4d1d-484f-ff52-77821ed10dc2/splash.png',
  piazza: 'https://media.valorant-api.com/maps/de28aa9b-4cbe-1003-320e-6cb3ec309557/splash.png',
  split: 'https://media.valorant-api.com/maps/d960549e-485c-e861-8d71-aa9d1aed12a2/splash.png',
  summit: 'https://media.valorant-api.com/maps/756da597-416b-c0f2-f47b-afbdf28670bc/splash.png',
  sunset: 'https://media.valorant-api.com/maps/92584fbe-486a-b1b2-9faa-39b0f486b498/splash.png',
  therange: 'https://media.valorant-api.com/maps/ee613ee9-28b7-4beb-9666-08db13bb2244/splash.png',
  rangev2: 'https://media.valorant-api.com/maps/5914d1e0-40c4-cfdd-6b88-eba06347686c/splash.png',
}

const MAP_MINIMAP_URLS: Record<string, string> = {
  abyss: 'https://media.valorant-api.com/maps/224b0a95-48b9-f703-1bd8-67aca101a61f/displayicon.png',
  ascent: 'https://media.valorant-api.com/maps/7eaecc1b-4337-bbf6-6ab9-04b8f06b3319/displayicon.png',
  bind: 'https://media.valorant-api.com/maps/2c9d57ec-4431-9c5e-2939-8f9ef6dd5cba/displayicon.png',
  breeze: 'https://media.valorant-api.com/maps/2fb9a4fd-47b8-4e7d-a969-74b4046ebd53/displayicon.png',
  corrode: 'https://media.valorant-api.com/maps/1c18ab1f-420d-0d8b-71d0-77ad3c439115/displayicon.png',
  district: 'https://media.valorant-api.com/maps/690b3ed2-4dff-945b-8223-6da834e30d24/displayicon.png',
  drift: 'https://media.valorant-api.com/maps/2c09d728-42d5-30d8-43dc-96a05cc7ee9d/displayicon.png',
  fracture: 'https://media.valorant-api.com/maps/b529448b-4d60-346e-e89e-00a4c527a405/displayicon.png',
  glitch: 'https://media.valorant-api.com/maps/d6336a5a-428f-c591-98db-c8a291159134/displayicon.png',
  haven: 'https://media.valorant-api.com/maps/2bee0dc9-4ffe-519b-1cbd-7fbe763a6047/displayicon.png',
  icebox: 'https://media.valorant-api.com/maps/e2ad5c54-4114-a870-9641-8ea21279579a/displayicon.png',
  kasbah: 'https://media.valorant-api.com/maps/12452a9d-48c3-0b02-e7eb-0381c3520404/displayicon.png',
  lotus: 'https://media.valorant-api.com/maps/2fe4ed3a-450a-948b-6d6b-e89a78e680a9/displayicon.png',
  pearl: 'https://media.valorant-api.com/maps/fd267378-4d1d-484f-ff52-77821ed10dc2/displayicon.png',
  piazza: 'https://media.valorant-api.com/maps/de28aa9b-4cbe-1003-320e-6cb3ec309557/displayicon.png',
  split: 'https://media.valorant-api.com/maps/d960549e-485c-e861-8d71-aa9d1aed12a2/displayicon.png',
  summit: 'https://media.valorant-api.com/maps/756da597-416b-c0f2-f47b-afbdf28670bc/displayicon.png',
  sunset: 'https://media.valorant-api.com/maps/92584fbe-486a-b1b2-9faa-39b0f486b498/displayicon.png',
}

/** Range maps have no displayicon on valorant-api — use listViewIcon for chips. */
const MAP_CHIP_ICON_URLS: Record<string, string> = {
  therange: 'https://media.valorant-api.com/maps/ee613ee9-28b7-4beb-9666-08db13bb2244/listviewicon.png',
  rangev2: 'https://media.valorant-api.com/maps/5914d1e0-40c4-cfdd-6b88-eba06347686c/listviewicon.png',
}

function compactMapKey(mapName: string): string {
  return mapName.toLowerCase().replace(/[\s_/-]/g, '')
}

/** A raw Riot map id ("/Game/Maps/Juliett/Juliett") → its codename ("Juliett"); names pass through. */
function mapCodename(mapName: string): string {
  const trimmed = mapName.trim()
  if (!trimmed.includes('/')) return trimmed
  return trimmed.split('/').filter(Boolean).pop() ?? trimmed
}

/** Normalise stored map names (codenames, HURM paths, raw Riot map ids) to canonical asset keys. */
export function normalizeMapAssetKey(mapName: string | null | undefined): string {
  if (!mapName) return ''
  const compact = compactMapKey(mapCodename(mapName))
  return MAP_NAME_ALIASES[compact] ?? compact
}

/** Human-readable map label for UI (resolves codenames like Duality → Bind and raw Riot map ids). */
export function formatMapLabel(mapName: string | null | undefined): string {
  if (!mapName) return ''
  const key = normalizeMapAssetKey(mapName)
  if (MAP_DISPLAY_NAMES[key]) return MAP_DISPLAY_NAMES[key]
  // A map newer than this build: show its codename readably, never the whole path.
  const name = mapCodename(mapName).replace(/_+/g, ' ').trim()
  if (name === name.toLowerCase()) {
    return name.replace(/\b\w/g, c => c.toUpperCase())
  }
  return name
}

/** Returns the full-art splash URL for a Valorant map. */
export function getMapImage(mapName: string | null | undefined): string {
  const key = normalizeMapAssetKey(mapName)
  if (!key || NON_MAP_NAMES.has(key)) return ''
  return MAP_SPLASH_URLS[key] ?? ''
}

/**
 * Compact landscape artwork for chips and small list thumbnails.
 * Valorant API splashes are commonly 1.5–7 MB; list-view icons are generally
 * tens of KB and use the same map UUID/path.
 */
export function getMapListViewImage(mapName: string | null | undefined): string {
  const splash = getMapImage(mapName)
  return splash ? splash.replace('/splash.png', '/listviewicon.png') : ''
}

/** Returns the minimap / display-icon URL for a Valorant map. */
export function getMapMinimap(mapName: string | null | undefined): string {
  const key = normalizeMapAssetKey(mapName)
  if (!key || NON_MAP_NAMES.has(key)) return ''
  return MAP_MINIMAP_URLS[key] ?? MAP_CHIP_ICON_URLS[key] ?? ''
}

// ── Rank colours ──────────────────────────────────────────────────────────────

const RANK_TIER_UUID = '03621f52-342b-cf4e-4f86-9350a49c6d04'

const RANK_TIER_MAP: Record<string, number> = {
  'iron 1': 3, 'iron 2': 4, 'iron 3': 5,
  'bronze 1': 6, 'bronze 2': 7, 'bronze 3': 8,
  'silver 1': 9, 'silver 2': 10, 'silver 3': 11,
  'gold 1': 12, 'gold 2': 13, 'gold 3': 14,
  'platinum 1': 15, 'platinum 2': 16, 'platinum 3': 17,
  'diamond 1': 18, 'diamond 2': 19, 'diamond 3': 20,
  'ascendant 1': 21, 'ascendant 2': 22, 'ascendant 3': 23,
  'immortal 1': 24, 'immortal 2': 25, 'immortal 3': 26,
  'radiant': 27,
}

/** Returns the CDN icon URL for a given rank string (e.g. "Platinum 2"). */
export function getRankIconUrl(rank: string | null | undefined): string | null {
  if (!rank) return null
  const tier = RANK_TIER_MAP[rank.toLowerCase()]
  if (!tier) return null
  return `https://media.valorant-api.com/competitivetiers/${RANK_TIER_UUID}/${tier}/smallicon.png`
}

/** Returns a hex accent colour for a given rank string (e.g. "Immortal 3"). */
export function getRankHexColor(rank: string | null | undefined): string {
  if (!rank) return '#6b7280'
  const lower = rank.toLowerCase()
  if (lower.includes('radiant')) return '#fde68a'
  if (lower.includes('immortal')) return '#f87171'
  if (lower.includes('ascendant')) return '#34d399'
  if (lower.includes('diamond')) return '#60a5fa'
  if (lower.includes('platinum')) return '#22d3ee'
  if (lower.includes('gold')) return '#fbbf24'
  if (lower.includes('silver')) return '#d1d5db'
  if (lower.includes('bronze')) return '#fb923c'
  if (lower.includes('iron')) return '#6b7280'
  return '#6b7280'
}

// ── Role colours ──────────────────────────────────────────────────────────────

const ROLE_COLORS: Record<string, string> = {
  Duelist: '#f87171',
  Sentinel: '#fbbf24',
  Controller: '#a78bfa',
  Initiator: '#60a5fa',
  Agent: '#9ca3af',
}

/** Returns the hex colour for a role label. */
export function getRoleColor(role: string): string {
  return ROLE_COLORS[role] ?? '#9ca3af'
}

// ── Tier helpers ──────────────────────────────────────────────────────────────

/** Returns Tailwind classes for a subscription tier badge. */
export function getTierClass(tier: string | null | undefined): string {
  switch (tier?.toLowerCase()) {
    case 'admin':   return 'border-red-500/30 text-red-400 bg-red-500/[0.08]'
    case 'pro':     return 'border-purple-500/30 text-purple-400 bg-purple-500/[0.08]'
    case 'elite':   return 'border-yellow-500/30 text-yellow-500 bg-yellow-500/[0.08]'
    case 'premium': return 'border-red-500/30 text-red-400 bg-red-500/[0.08]'
    default:        return 'border-white/[0.08] text-gray-500 bg-white/[0.03]'
  }
}

/** Returns Tailwind classes for a small tier badge (mini version). */
export function getTierBadgeClass(tier: string | null | undefined): string {
  switch (tier?.toLowerCase()) {
    case 'admin':   return 'bg-red-500/20 text-red-400 border border-red-500/30'
    case 'pro':     return 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
    case 'elite':   return 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30'
    case 'premium': return 'bg-purple-500/20 text-purple-400 border border-purple-500/30'
    case 'squad-4':
    case 'squad-6':
    case 'squad_4':
    case 'squad_6':
      return 'bg-teal-500/20 text-teal-400 border border-teal-500/30'
    default:        return 'bg-white/10 text-gray-400'
  }
}

export function getTierBadgeLabel(tier: string | null | undefined): string {
  switch (tier?.toLowerCase()) {
    case 'admin':   return 'Admin'
    case 'pro':     return 'Pro'
    case 'elite':   return 'Elite'
    case 'premium': return 'Plus'
    case 'free':    return 'Free'
    case 'founder': return 'Founder'
    case 'squad-4':
    case 'squad_4': return 'Squad'
    case 'squad-6':
    case 'squad_6': return 'Squad'
    default:        return tier ? tier.charAt(0).toUpperCase() + tier.slice(1) : 'Free'
  }
}

/** User-facing tier for badges — never upgrades free users to a paid label. */
export function getDisplayTier(tier: string | null | undefined): string {
  return (tier ?? 'free').toLowerCase()
}

// ── Mode label ────────────────────────────────────────────────────────────────

const MODE_LABELS: Record<string, string> = {
  COMPETITIVE: 'Competitive',
  PREMIER: 'Premier',
  CLASSIC: 'Unrated',
  DEATHMATCH: 'Deathmatch',
  TEAMDEATHMATCH: 'Team Deathmatch',
  SPIKERUSH: 'Spike Rush',
  SWIFTPLAY: 'Swift Play',
  SNOWBALL: 'Snowball Fight',
  SHOOTING_RANGE: 'The Range',
  RANGEV2: 'The Range',
  // League — CLASSIC is Summoner's Rift (ranked + normals share one Live Client mode)
  ARAM: 'ARAM',
  ARENA: 'Arena',
  CUSTOM: 'Custom',
  BOT: 'Co-op vs AI',
  RANKED_SOLO: 'Ranked Solo/Duo',
  RANKED_FLEX: 'Ranked Flex',
  // CS2
  WINGMAN: 'Wingman',
  CASUAL: 'Casual',
  RUSH: 'Rush',
}

const PLACEHOLDER_MODE_VALUES = new Set(['', 'null', 'undefined', 'unknown', 'none', 'n/a'])

/** Drop API placeholders and whitespace — returns a queue id or null. */
export function normalizeGameModeId(mode: string | null | undefined): string | null {
  if (mode == null) return null
  const trimmed = mode.trim()
  if (!trimmed) return null
  if (PLACEHOLDER_MODE_VALUES.has(trimmed.toLowerCase())) return null
  return trimmed
}

/** Whether to show a non-competitive mode pill in match lists. */
export function isDisplayableGameMode(mode: string | null | undefined): boolean {
  const normalized = normalizeGameModeId(mode)
  if (!normalized) return false
  const lower = normalized.toLowerCase()
  return lower !== 'competitive' && lower !== 'ranked' && lower !== 'premier'
}

/** Returns a human-readable label for a Valorant queue/mode ID. */
export function formatGameMode(mode: string | null | undefined): string {
  const normalized = normalizeGameModeId(mode)
  if (!normalized) return ''
  const key = normalized.toUpperCase()
  if (MODE_LABELS[key]) return MODE_LABELS[key]
  return normalized
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .split(' ')
    .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ')
}

// ── ACS (Average Combat Score) ───────────────────────────────────────────────

/** ACS values above this are extremely rare; larger numbers are almost certainly match totals. */
const TOTAL_COMBAT_SCORE_THRESHOLD = 500

/** Convert Riot cumulative combat score to per-round ACS. */
export function computeAcs(totalScore: number, rounds: number): number {
  if (!Number.isFinite(totalScore) || totalScore <= 0) return 0
  if (!Number.isFinite(rounds) || rounds <= 0) return Math.round(totalScore)
  return Math.round(totalScore / rounds)
}

/** Normalize a stored score to ACS when it looks like a Riot match total. */
export function normalizeCombatScoreToAcs(
  score: number | null | undefined,
  rounds: number | null | undefined,
): number | null {
  if (score == null || !Number.isFinite(score)) return null
  if (score <= TOTAL_COMBAT_SCORE_THRESHOLD) return Math.round(score)
  if (rounds != null && rounds > 0) return computeAcs(score, rounds)
  return null
}
