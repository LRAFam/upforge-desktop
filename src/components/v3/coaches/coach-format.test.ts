import { describe, expect, it } from 'vitest'
import {
  allowanceLine, blockedLine, COACHES_PROMISE, coachesHeadline, draftLine, initial, limitPct, planLabel, resultTone, rosterMemberLine,
  roundScore, sendBlockedText, settingsSummaryText, studentsHeadline, studentsSummary, waitingPhrase,
} from './coach-format'

describe('coach-format', () => {
  it('caps limit bars and survives missing limits', () => {
    expect(limitPct(3, 4)).toBe(75)
    expect(limitPct(9, 4)).toBe(100)
    expect(limitPct(1, 0)).toBe(0)
    expect(limitPct(null, 4)).toBe(0)
  })

  it('formats scores and results from real fields only', () => {
    expect(roundScore(9, 13)).toBe('9–13')
    expect(roundScore(null, 13)).toBeNull()
    expect(resultTone({ rounds_won: 13, rounds_lost: 8 })).toBe('win')
    expect(resultTone({ rounds_won: 9, rounds_lost: 13 })).toBe('loss')
    expect(resultTone({ won: false })).toBe('loss')
    expect(resultTone({})).toBeNull()
  })

  it('gives an initial or a placeholder', () => {
    expect(initial('rook')).toBe('R')
    expect(initial('')).toBe('?')
  })

  it('summarises Students in plain words (roster-wide cap apart from the per-student allowance)', () => {
    const nov = new Date(2026, 10, 24)
    expect(studentsSummary(2, 'free', 9.99, { roster_reviews_this_month: 0, roster_reviews_limit: 8 }, nov)).toBe('2 students · free plan · Coach total: 0 of 8 reviews this month · resets 1 Dec')
    expect(studentsSummary(1, 'paid', 9.99, { roster_reviews_this_month: 5, roster_reviews_limit: null }, nov)).toBe('1 student · $9.99 a month plan · 5 reviews this month · resets 1 Dec')
    expect(studentsSummary(0, 'free', 0, null, new Date(2026, 11, 31))).toBe('0 students · free plan · 0 reviews this month · resets 1 Jan')
    expect(settingsSummaryText('free', 9.99, 3, false)).toBe('Student plan: free · Per student: up to 3 reviews a month')
    expect(settingsSummaryText('paid', 9.99, 1, true)).toBe('Student plan: $9.99 a month · Per student: up to 1 review a month · needs setup')
    expect(studentsHeadline(0)).toBe('Queue is clear')
    expect(studentsHeadline(1)).toBe('1 match needs your notes')
    expect(studentsHeadline(3)).toBe('3 matches need your notes')
    expect(draftLine('payouts')).toContain('payouts')
    expect(draftLine(null)).toBe('Almost live. Finish setup on upforge.gg.')
  })

  it('names human coaches and never uses roster jargon on the student side', () => {
    expect(planLabel({ membership_is_paid: true })).toBe('Paid plan')
    expect(planLabel({ roster_membership_mode: 'free' })).toBe('Free plan')
    expect(allowanceLine('Sample Coach', { active_reviews: 1, active_reviews_limit: 1, reviews_this_month: 1, reviews_month_limit: 3 })).toBe('1 match with Sample Coach now · 2 left this month')
    expect(allowanceLine('Sample Coach', { active_reviews: 0, active_reviews_limit: 1, reviews_this_month: 5, reviews_month_limit: 3 })).toBe('Nothing with Sample Coach now · 0 left this month')
    expect(allowanceLine('Sample Coach', undefined)).toBeNull()
    expect(blockedLine('Sample Coach', 'student_active_limit', null, 'Summit')).toBe('You can send again when Sample Coach finishes Summit.')
    expect(blockedLine('Sample Coach', 'student_monthly_limit')).toBe('You’ve sent Sample Coach all your matches for this month. More next month.')
    expect(blockedLine('Sample Coach', 'roster_closed')).toBe('Sample Coach isn’t taking matches right now.')
    expect(blockedLine('Sample Coach', 'weird', 'API reason')).toBe('API reason')
    expect(sendBlockedText([
      { name: 'Other Coach', code: 'student_active_limit', waitingMap: 'Lotus' },
      { name: 'Sample Coach', code: 'student_active_limit', waitingMap: 'Summit' },
    ])).toBe('You can send again when Other Coach finishes Lotus or Sample Coach finishes Summit.')
    expect(sendBlockedText([{ name: 'a', code: 'student_active_limit' }, { name: 'b', code: 'roster_closed' }]))
      .toBe('You can send again when a finishes your last match. b isn’t taking matches right now.')
    expect(waitingPhrase('Sample Coach', 'Summit', 'pending')).toBe('Sample Coach has your Summit match')
    expect(waitingPhrase('Other Coach', 'Lotus', 'in_progress')).toBe('Other Coach is reviewing Lotus')
    for (const line of [allowanceLine('a', { active_reviews: 1, active_reviews_limit: 1, reviews_this_month: 0, reviews_month_limit: 3 }), blockedLine('a', 'roster_closed'), COACHES_PROMISE]) {
      expect(line).not.toMatch(/roster|community/i)
    }
  })

  it('puts the real state in the Coaches H1: notes ready › waiting › send › your coaches', () => {
    const base = { coachCount: 2, unseenNotes: [], waiting: [], canSend: false, sendTo: null }
    expect(coachesHeadline({ ...base, coachCount: 0 })).toEqual({ title: 'Get notes from a real coach', sub: COACHES_PROMISE })
    expect(coachesHeadline({ ...base, unseenNotes: [{ coachName: 'Sample Coach' }], waiting: ['x'] }).title).toBe('Sample Coach left you notes')
    expect(coachesHeadline({ ...base, unseenNotes: [{ coachName: 'a' }, { coachName: 'b' }] }).title).toBe('2 matches have new notes')
    expect(coachesHeadline({ ...base, waiting: ['Sample Coach has your Summit match', 'Other Coach is reviewing Lotus'] }))
      .toEqual({ title: '2 matches waiting for notes', sub: 'Sample Coach has your Summit match · Other Coach is reviewing Lotus' })
    expect(coachesHeadline({ ...base, canSend: true, sendTo: 'Sample Coach' }).title).toBe('Send your last match to Sample Coach')
    expect(coachesHeadline({ ...base, canSend: true }).title).toBe('Send your last match to a coach')
    expect(coachesHeadline(base).title).toBe('Your coaches')
  })

  it('builds the member line without repeating open reviews', () => {
    expect(rosterMemberLine({ games_analysed: 15, membership_tier: 'free', last_active_at: null })).toBe('15 analysed · Free plan')
  })
})

describe('open coach requests: states, last activity, overdue (UX1124-34)', () => {
  it('tells sent, reviewing and overdue apart', async () => {
    const { openReviewStatus } = await import('./coach-format')
    expect(openReviewStatus({ status: 'pending' }, 'Sample Coach')).toEqual({ text: 'Sent · Sample Coach hasn’t started', overdue: false })
    expect(openReviewStatus({ status: 'in_progress' }, 'Sample Coach')).toEqual({ text: 'Sample Coach is reviewing', overdue: false })
    expect(openReviewStatus({ status: 'in_progress', overdue: true }, 'Sample Coach')).toEqual({ text: 'Overdue', overdue: true })
  })

  it('shows the latest activity date when it differs from the send date', async () => {
    const { openReviewSubtitle } = await import('./coach-format')
    expect(openReviewSubtitle({ status: 'pending', requested_at: '2026-07-03T10:00:00Z', last_activity_at: '2026-07-05T10:00:00Z' }, '4–9'))
      .toBe('4–9 · sent 3 Jul · last activity 5 Jul')
    expect(openReviewSubtitle({ status: 'pending', requested_at: '2026-07-03T10:00:00Z', last_activity_at: '2026-07-03T12:00:00Z' }, null))
      .toBe('sent 3 Jul')
  })

  it('says an overdue request no longer blocks and what to do', async () => {
    const { overdueLine } = await import('./coach-format')
    expect(overdueLine('Sample Coach', 14)).toBe('No activity from Sample Coach for over 14 days. This request no longer stops you sending Sample Coach another match. Message them from their page, or contact support to cancel it.')
    expect(overdueLine('Sample Coach', undefined)).toContain('for over a while')
  })

  it('Coaches uses them and the match row names the rating as the analysis rating', async () => {
    const { readFileSync } = await import('fs')
    const { join } = await import('path')
    const view = readFileSync(join(__dirname, '..', '..', '..', 'views', 'v3', 'RostersV3.vue'), 'utf8')
    expect(view).toContain('openReviewStatus(r, coachName(r)).text')
    expect(view).toContain('overdueLine(coachName(r), r.overdue_after_days)')
    const row = readFileSync(join(__dirname, 'RosterMatchRowV3.vue'), 'utf8')
    expect(row).not.toContain("'Coach rating'")
    expect(row).toContain('Not a score from your coach.')
  })
})

describe('Students: open a student, allowances with scope and reset (UX1124-35)', () => {
  it('labels the per-student allowance with its reset date', async () => {
    const { studentAllowanceLine, studentReviewStatus, nextMonthStart } = await import('./coach-format')
    expect(studentAllowanceLine(1, 3, '2026-12-01T00:00:00Z')).toBe('Per student: 1 of 3 used this month · resets 1 Dec')
    expect(studentAllowanceLine(0, 3, null)).toBe('Per student: 0 of 3 used this month')
    expect(studentReviewStatus('completed')).toBe('Notes sent')
    expect(studentReviewStatus('pending')).toBe('Waiting for you')
    expect(studentReviewStatus('in_progress')).toBe('You started notes')
    expect(nextMonthStart(new Date(2026, 11, 15)).getMonth()).toBe(0)
  })

  it('each student row opens their matches sent to you', async () => {
    const { readFileSync } = await import('fs')
    const { join } = await import('path')
    const roster = readFileSync(join(__dirname, 'CoachRosterV3.vue'), 'utf8')
    expect(roster).toMatch(/<button type="button" class="uf-cr-member" :aria-expanded=/)
    expect(roster).toContain('<StudentDetailV3 v-if="openStudentId === entry.student.id" :student-id="entry.student.id" @open-review="openAnalysis" />')
    const detail = readFileSync(join(__dirname, 'StudentDetailV3.vue'), 'utf8')
    expect(detail).toContain('window.api.coach.getRosterStudent?.(props.studentId)')
    const ipc = readFileSync(join(__dirname, '..', '..', '..', '..', 'electron', 'main', 'auth-manager.ts'), 'utf8')
    expect(ipc).toContain('`/api/coach/roster/students/${studentId}`')
  })
})
