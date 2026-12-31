/**
 * riot-lookup-tables.ts
 * Static UUID→name lookup tables and resolver functions for the Riot Local API.
 * Extracted from riot-local-api.ts to keep that file focused on network I/O.
 *
 * Source: valorant-api.com — update tables when new agents/weapons/maps are released.
 * Agents and maps missing here fall back to names fetched from valorant-api.com at runtime
 * (valorant-content-fallback.ts), so a new release never shows as a raw id.
 */
import { fallbackAgentName, fallbackMapName, fallbackWeaponName } from './valorant-content-fallback'

// Source: valorant-api.com/v1/agents?isPlayableCharacter=true — regenerated 2026-04-25
const AGENT_UUID_TO_NAME: Record<string, string> = {
  '41fb69c1-4189-7b37-f117-bcaf1e96f1bf': 'Astra',
  '5f8d3a7f-467b-97f3-062c-13acf203c006': 'Breach',
  '9f0d8ba9-4140-b941-57d3-a7ad57c6b417': 'Brimstone',
  '22697a3d-45bf-8dd7-4fec-84a9e28c69d7': 'Chamber',
  '1dbf2edd-4729-0984-3115-daa5eed44993': 'Clove',
  '117ed9e3-49f3-6512-3ccf-0cada7e3823b': 'Cypher',
  'cc8b64c8-4b25-4ff9-6e7f-37b4da43d235': 'Deadlock',
  'dade69b4-4f5a-8528-247b-219e5a1facd6': 'Fade',
  'e370fa57-4757-3604-3648-499e1f642d3f': 'Gekko',
  '95b78ed7-4637-86d9-7e41-71ba8c293152': 'Harbor',
  'ddd5a15c-4fbe-42fa-3789-11a55ca5ee04': 'Hush',
  '0e38b510-41a8-5780-5e8f-568b2a4f2d6c': 'Iso',
  'add6443a-41bd-e414-f6ad-e58d267f4e95': 'Jett',
  '601dbbe7-43ce-be57-2a40-4abd24953621': 'KAY/O',
  '1e58de9c-4950-5125-93e9-a0aee9f98746': 'Killjoy',
  '7c8a4701-4de6-9355-b254-e09bc2a34b72': 'Miks',
  'bb2a4828-46eb-8cd1-e765-15848195d751': 'Neon',
  '8e253930-4c05-31dd-1b6c-968525494517': 'Omen',
  'eb93336a-449b-9c1b-0a54-a891f7921d69': 'Phoenix',
  'f94c3b30-42be-e959-889c-5aa313dba261': 'Raze',
  'a3bfb853-43b2-7238-a4f1-ad90e9e46bcc': 'Reyna',
  '569fdd95-4d10-43ab-ca70-79becc718b46': 'Sage',
  '6f2a04ca-43e0-be17-7f36-b3908627744d': 'Skye',
  '320b2a48-4d9b-a075-30f1-1f93a9b638fa': 'Sova',
  'b444168c-4e35-8076-db47-ef9bf368f384': 'Tejo',
  '92eeef5d-43b5-1d4a-8d03-b3927a09034b': 'Veto',
  '707eab51-4836-f488-046a-cda6bf494859': 'Viper',
  'efba5359-4016-a1e5-7626-b1ae76895940': 'Vyse',
  'df1cb487-4902-002e-5c17-d28e83e78588': 'Waylay',
  '7f94d92c-4234-0a36-9646-3a87eb8b5c89': 'Yoru',
}

/**
 * Resolve a Riot characterId UUID to a display name: static table, then the fetched
 * valorant-api.com names, else the UUID unchanged (a later call resolves it once fetched).
 */
export function resolveAgentName(characterId: string | null | undefined): string | null {
  const id = characterId?.trim()
  if (!id) return null
  return AGENT_UUID_TO_NAME[id.toLowerCase()] ?? fallbackAgentName(id) ?? id
}

/**
 * Maps Riot weapon UUIDs (from finishingDamage.damageItem) to display names.
 * Mirrors the map in src/lib/valorant.ts — keep in sync when adding new weapons.
 */
const WEAPON_UUID_TO_NAME: Record<string, string> = {
  '29a0cfab-485b-f5d5-779a-b59f85e204a8': 'Classic',
  '42da8ccc-40d5-affc-beec-15aa47b42eda': 'Shorty',
  '44d4e95c-4157-0037-81b2-17841bf2e8e3': 'Frenzy',
  '1baa85b4-4c70-1284-64bb-6481dfc3bb4e': 'Ghost',
  'e336c6b8-418d-9340-d77f-7a9e4cfe0702': 'Sheriff',
  'f7e1b454-4ad4-1063-ec0a-159e56b58941': 'Stinger',
  '462080d1-4035-2937-7c09-27aa2a5c27a7': 'Spectre',
  '910be174-449b-c412-ab22-d0873436b21b': 'Bucky',
  'ec845bf4-4f79-ddda-a3da-0db3774b2794': 'Judge',
  'ae3de142-4d85-2547-dd26-4e90bed35cf7': 'Bulldog',
  '4ade7faa-4cf1-8376-95ef-39884480959b': 'Guardian',
  'ee8e8d15-496b-07ac-e5f6-8fae5d4c7b1a': 'Phantom',
  '9c82e19d-4575-0200-1a81-3eacf00cf872': 'Vandal',
  'c4883e50-4494-202c-3ec3-6b8a9284f00b': 'Marshal',
  '5f0aaf7a-4289-3998-d5ff-eb9a5cf7ef5c': 'Outlaw',
  '8db0a1bf-4a50-832a-4566-faaaa6d250ca': 'Warden',
  '410b2e0b-4ceb-1321-1727-20858f7f3477': 'Bandit',
  'a03b24d3-4319-996d-0f8c-94bbfba1dfc7': 'Operator',
  '55d8a0f4-4274-ca67-fe2c-06ab45efdf58': 'Ares',
  '63e6c2b6-4a8e-869c-3d4c-e38355226584': 'Odin',
  '2f59173c-4bed-b6c3-2191-dea9b58be9c7': 'Melee',
}

/** Shown for a gun id nothing can name yet, so a kill or buy is never blank. */
const UNKNOWN_GUN = 'Unknown gun'

/** Gun name: static table, then the fetched valorant-api.com names, else "Unknown gun". */
function weaponNameFromId(id: string): string | null {
  const key = id.trim()
  if (!key) return null
  return WEAPON_UUID_TO_NAME[key.toLowerCase()] ?? fallbackWeaponName(key) ?? UNKNOWN_GUN
}

export type AbilitySlotKey = 'grenade' | 'ability1' | 'ability2' | 'ultimate'

/** Map Riot finishingDamage.damageItem to a valorant-api ability slot. */
export function parseAbilitySlotFromDamageItem(
  damageItem: string | null | undefined,
): AbilitySlotKey | null {
  if (!damageItem) return null
  const item = damageItem.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (item === 'grenade' || item === 'grenadeability') return 'grenade'
  if (item === 'ability1') return 'ability1'
  if (item === 'ability2') return 'ability2'
  if (item === 'ultimate') return 'ultimate'
  return null
}

export interface FinishingDamageInfo {
  weapon: string | null
  abilitySlot: AbilitySlotKey | null
}

/** Resolve weapon label and ability slot from Riot match kill finishingDamage. */
export function resolveFinishingDamage(
  damageType: string | null | undefined,
  damageItem: string | null | undefined,
): FinishingDamageInfo {
  if (!damageType) return { weapon: null, abilitySlot: null }
  if (damageType === 'Weapon' && damageItem) {
    return {
      weapon: weaponNameFromId(damageItem),
      abilitySlot: null,
    }
  }
  if (damageType === 'Bomb') return { weapon: 'Spike', abilitySlot: null }
  if (damageType === 'Fall') return { weapon: 'Fall', abilitySlot: null }
  if (damageType === 'Melee') return { weapon: 'Melee', abilitySlot: null }

  const slot = parseAbilitySlotFromDamageItem(damageItem)
  const isUltimate =
    damageType === 'Ultimate' || damageItem?.toLowerCase() === 'ultimate'

  if (damageType === 'Ability' || damageType === 'Ultimate' || isUltimate) {
    return {
      weapon: isUltimate ? 'Ultimate' : 'Ability',
      abilitySlot: slot ?? (isUltimate ? 'ultimate' : 'ability2'),
    }
  }

  return { weapon: null, abilitySlot: null }
}

export function resolveWeaponName(
  damageType: string | null | undefined,
  damageItem: string | null | undefined,
): string | null {
  return resolveFinishingDamage(damageType, damageItem).weapon
}

/**
 * Resolve a weapon from a round economy.weapon field.
 * Handles both the object form { id, name } and plain UUID string returned by the Riot PVP API.
 */
export function resolveEconomyWeapon(weapon: unknown): string | null {
  if (!weapon) return null
  if (typeof weapon === 'object' && weapon !== null) {
    const w = weapon as Record<string, unknown>
    if (typeof w.name === 'string' && w.name) return w.name
    if (typeof w.id === 'string') return weaponNameFromId(w.id)
  }
  if (typeof weapon === 'string') return weaponNameFromId(weapon)
  return null
}

const ARMOR_UUID_TO_NAME: Record<string, string> = {
  '4dec83d5-4702-bcde-9244-9f8bc6a5ea5c': 'Light Shields',
  '822bcab2-40a8-01dd-9d31-13c8cdcc7d8a': 'Heavy Shields',
}

/**
 * Resolve armor from a round economy.armor field.
 * Handles both the object form { id, name } and plain UUID string returned by the Riot PVP API.
 */
export function resolveEconomyArmor(armor: unknown): string | null {
  if (!armor) return null
  if (typeof armor === 'object' && armor !== null) {
    const a = armor as Record<string, unknown>
    if (typeof a.name === 'string' && a.name) return a.name
    if (typeof a.id === 'string') return ARMOR_UUID_TO_NAME[a.id.toLowerCase()] ?? null
  }
  if (typeof armor === 'string') return ARMOR_UUID_TO_NAME[armor.toLowerCase()] ?? null
  return null
}

/**
 * Maps Riot's internal map codenames (the last segment of a mapId path) to display names.
 * Source: valorant-api.com — update when new maps are released.
 *
 * Riot returns paths like "/Game/Maps/Duality/Duality" — we take the last segment ("Duality")
 * and resolve it here. Also handles the full path and partial matches.
 */
const MAP_CODENAME_TO_NAME: Record<string, string> = {
  // Current maps
  ascent: 'Ascent',
  duality: 'Bind',
  triad: 'Haven',
  bonsai: 'Split',
  port: 'Icebox',
  foxtrot: 'Breeze',
  canyon: 'Fracture',
  pitt: 'Pearl',
  jam: 'Lotus',
  juliett: 'Sunset',
  infinity: 'Abyss',
  rook: 'Corrode',
  plummet: 'Summit',
  // TDM / HURM maps (valorant-api mapUrl last segment → displayName)
  hurm_alley: 'District',
  hurm_bowl: 'Kasbah',
  hurm_helix: 'Drift',
  hurm_hightide: 'Glitch',
  hurm_yard: 'Piazza',
  yard: 'Piazza',
  // Legacy/alternate codenames
  hurm_district: 'District',
  hurm_kasbah: 'Kasbah',
  // Range
  range: 'The Range',
  rangev2: 'The Range',
  // Other modes (valorant-api /v1/maps, checked 2026-11-09)
  abilitydraft: 'Gauntlet',
  skirmish_a: 'Skirmish A',
  skirmish_b: 'Skirmish B',
  skirmish_c: 'Skirmish C',
  skirmish_d: 'Skirmish D',
  skirmish_e: 'Skirmish E',
  npev2: 'Basic Training',
}

/** "HURM_Frost" → "HURM Frost": a map newer than this build and the fetched names stays readable. */
function readableMapCodename(segment: string): string {
  return segment.replace(/_+/g, ' ').trim() || segment
}

/** Resolve a Riot map ID (full path or last segment) to a display name. */
export function resolveMapName(mapId: string | null | undefined): string | null {
  const id = mapId?.trim()
  if (!id) return null
  const segment = id.split('/').filter(Boolean).pop() ?? id
  return MAP_CODENAME_TO_NAME[segment.toLowerCase()] ?? fallbackMapName(segment) ?? readableMapCodename(segment)
}

/** Convert a Riot competitive tier number to a human-readable rank string. */
export function resolveTierName(tier: number): string {
  const TIER_NAMES = [
    'Unranked', 'Unranked', 'Unranked',
    'Iron 1', 'Iron 2', 'Iron 3',
    'Bronze 1', 'Bronze 2', 'Bronze 3',
    'Silver 1', 'Silver 2', 'Silver 3',
    'Gold 1', 'Gold 2', 'Gold 3',
    'Platinum 1', 'Platinum 2', 'Platinum 3',
    'Diamond 1', 'Diamond 2', 'Diamond 3',
    'Ascendant 1', 'Ascendant 2', 'Ascendant 3',
    'Immortal 1', 'Immortal 2', 'Immortal 3',
    'Radiant',
  ]
  return TIER_NAMES[tier] ?? 'Unranked'
}
