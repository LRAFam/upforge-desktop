/**
 * UXQ1225-D05: "Make a guide on this" helpers. Personal guides are Plus/Pro (API guides_per_month:
 * Free 0, Plus 4, Pro 10); the API counts and caps them, this only decides what to show.
 */
import type { GuideType, GuideUsage } from '../../../../electron/main/ipc/personal-guides-ipc'

/** Same tiers the API lets write personal guides (GuideController::personalGuideDenied). */
export function canMakeGuides(tier: string | null | undefined): boolean {
  const t = (tier ?? '').toLowerCase()
  return t === 'premium' || t === 'pro' || t === 'admin'
}

const MECHANICS = /headshot|leg_hit|body_hit|accuracy|adr|aim|spray/i

/** Aim numbers get the aim guide; everything else (openings, trades, clutches…) game sense. */
export function guideTypeFor(metric: string | null | undefined): GuideType {
  return metric && MECHANICS.test(metric) ? 'mechanics' : 'game_sense'
}

/** "3 of 4 left this month"; empty when uncapped or unknown. */
export function guidesLeftLine(u: GuideUsage | null): string {
  if (!u || u.limit == null || u.remaining == null) return ''
  return `${u.remaining} of ${u.limit} left this month`
}

/** Said before the guide is made, so the player knows it counts. */
export function guideConfirmLine(u: GuideUsage | null): string {
  if (!u || u.remaining == null) return "This uses one of this month's guides."
  if (u.remaining === 1) return "This uses your last guide this month."
  return `This uses 1 of your ${u.remaining} guides left this month.`
}

export function guidesUsedUp(u: GuideUsage | null): boolean {
  return !!u && u.remaining === 0
}

/** The focus to write about: the first one missed this match, else the first one. */
export function guideFocus<T extends { label: string; hit: boolean; metric?: string }>(checks: readonly T[]): T | null {
  return checks.find(c => !c.hit) ?? checks[0] ?? null
}
