import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchReportView, type MatchReportResponse } from './match-report'
import { evidenceLineKeys, isLineKey, lineFeedbackState, nextVerdict, verdictsFromAnswer } from './report-line-feedback'

const report = (evidence: Array<{ text?: string } | null>): MatchReportResponse => ({
  match_id: 'm1',
  report: { notes: { headline: { text: 'H' }, evidence } as never },
})

describe('report line feedback', () => {
  it('stays hidden unless the API sends the switch on', () => {
    expect(lineFeedbackState({})).toBeNull()
    expect(lineFeedbackState({ line_feedback: { enabled: false } })).toBeNull()
    expect(lineFeedbackState({ line_feedback: null })).toBeNull()
    expect(lineFeedbackState({ line_feedback: { enabled: true } })).toEqual({ enabled: true, verdicts: {} })
  })

  it('keeps only known keys and verdicts', () => {
    const s = lineFeedbackState({ line_feedback: { enabled: true, verdicts: { headline: 'wrong', 'evidence.1': 'helpful', bogus: 'wrong', drill: 'meh' } } })
    expect(s?.verdicts).toEqual({ headline: 'wrong', 'evidence.1': 'helpful' })
    expect(verdictsFromAnswer({ success: true, line_feedback: { enabled: true, verdicts: { next_action: 'helpful' } } })).toEqual({ next_action: 'helpful' })
    expect(verdictsFromAnswer(null)).toEqual({})
  })

  it('accepts the API line keys only', () => {
    for (const k of ['headline', 'subline', 'positive', 'next_action', 'enemy_read', 'drill', 'evidence.0', 'evidence.9']) expect(isLineKey(k)).toBe(true)
    for (const k of ['evidence', 'evidence.10', 'focus', '', null, 3]) expect(isLineKey(k)).toBe(false)
  })

  it('keys evidence by its stored index, counted before blanks drop, aligned with the view', () => {
    const r = report([{ text: '  ' }, { text: 'A' }, null, { text: 'B' }, { text: 'C' }, { text: 'D' }])
    expect(evidenceLineKeys(r)).toEqual(['evidence.1', 'evidence.3', 'evidence.4'])
    expect(matchReportView(r).evidence).toEqual(['A', 'B', 'C'])
    expect(evidenceLineKeys(null)).toEqual([])
  })

  it('tapping the chosen verdict clears it, the other switches', () => {
    expect(nextVerdict(null, 'wrong')).toBe('wrong')
    expect(nextVerdict('wrong', 'wrong')).toBe('none')
    expect(nextVerdict('helpful', 'wrong')).toBe('wrong')
  })

  it('the report page wires every API line key and the main process validates them', () => {
    const page = readFileSync(join(__dirname, '../views/v3/MatchReportV3.vue'), 'utf8')
    for (const k of ['headline', 'subline', 'positive', 'next_action', 'enemy_read', 'drill']) expect(page).toContain(`line="${k}"`)
    expect(page).toContain(':line="lineFb.evidenceKeys[i]"')
    const main = readFileSync(join(__dirname, '../../electron/main/main-startup.ts'), 'utf8')
    expect(main).toContain("ipcMain.handle('match-report:line-feedback'")
    expect(main).toContain('/line-feedback`')
  })
})
