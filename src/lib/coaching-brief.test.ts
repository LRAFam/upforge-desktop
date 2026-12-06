import { describe, expect, it } from 'vitest'
import { briefLabel, buildTacticalIntelBrief, parseCoachingEvidence, stripScaffoldLabel } from './coaching-brief'

describe('coaching brief evidence', () => {
  it('parses references followed by a callout into clickable evidence', () => {
    const parsed = parseCoachingEvidence(
      'R3 [04:56] @ A Cave — visibility was obscured by smoke.',
    )

    expect(parsed.headline).toBe('')
    expect(parsed.evidence).toEqual([
      {
        roundNumber: 2,
        roundLabel: 'R3',
        timeLabel: '04:56',
        timeSeconds: 296,
        text: '@ A Cave — visibility was obscured by smoke',
      },
    ])
  })

  it('parses every cited moment in a combined note', () => {
    const brief = buildTacticalIntelBrief(
      'HIGH — Review these fights. R7 [10:41] @ B Site — passive hold. R10 [16:28] @ B Site — isolated swing.',
    )

    expect(brief.headline).toBe('Review these fights')
    expect(brief.evidence.map(item => item.timeSeconds)).toEqual([641, 988])
  })
})

describe('coaching brief copy', () => {
  it('drops a literal "Demo:" scaffold label from tips and fixes', () => {
    expect(stripScaffoldLabel('Demo: check one angle before committing to the next')).toBe('Check one angle before committing to the next')
    expect(stripScaffoldLabel('Demolition was fine')).toBe('Demolition was fine')
    const brief = buildTacticalIntelBrief('HIGH — You peek wide. Fix: demo: hold one angle.', { improvements: ['Demo: check one angle first', 'Trade your entry'] })
    expect(brief.fix).toBe('Hold one angle')
    expect(brief.improvements).toEqual(['Check one angle first', 'Trade your entry'])
  })

  it('only AI coaching is labelled "AI synthesis"; the heatmap read is match data', () => {
    expect(briefLabel({ source: 'coaching' })).toBe('AI synthesis')
    expect(briefLabel({ source: 'heatmap' })).toBe('From your match data')
  })
})
