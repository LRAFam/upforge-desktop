/**
 * UXQ1225-D03 copy for the included 10-week plan on "Your plan". Only shown to players whose
 * plan already includes it (see parseRoadmapOffer), so nothing here is an upsell.
 */
import type { RoadmapOffer } from '../../../../electron/main/ipc/progress-plan-ipc'

const INCLUDED: Record<RoadmapOffer['source'], string> = {
  pro: 'Pro includes a 10-week plan each quarter.',
  plus: 'Plus includes one 10-week plan a year.',
  purchase: 'Your 10-week plan is paid for.',
}

export function roadmapOfferLine(o: RoadmapOffer): string {
  const head = INCLUDED[o.source]
  if (o.canGenerate) {
    return o.quickReady
      ? `${head} Build it from your last ${o.matchCount} ${o.matchCount === 1 ? 'match' : 'matches'}.`
      : `${head} It's ready to build.`
  }
  if (o.missing === 'riot') return `${head} Link your Riot ID so we can build it from your matches.`
  const n = o.matchesNeeded
  return `${head} Play ${n} more comp ${n === 1 ? 'match' : 'matches'} and we can build it from them.`
}

export function roadmapConfirmLine(source: RoadmapOffer['source']): string {
  if (source === 'pro') return "This uses this quarter's Pro plan."
  if (source === 'plus') return "This uses this year's Plus plan."
  return 'This uses the plan you bought.'
}
