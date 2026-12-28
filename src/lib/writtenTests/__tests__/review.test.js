import { describe, it, expect } from 'vitest'
import { countedGrades, sheetTotal, checkDecision, sheetReview, planPublish, buildWrittenTestExam } from '../review'

const choices = [{ numbers: ['2', '3'], attempt: 1 }]
const g = (label, maxMarks, outcome, awarded, extra = {}) =>
  ({ label, position: Number(label), maxMarks, outcome, awarded, aiOutcome: outcome, aiAwarded: awarded, decision: null, ...extra })

describe('countedGrades and sheetTotal', () => {
  it('drops a not-counted alternative and counts the rest', () => {
    const rows = [g('1', 2, 'scored', 2), g('2', 3, 'scored', 1.5), g('3', 3, 'not_counted', null)]
    expect(countedGrades(rows, choices).map(r => r.label)).toEqual(['1', '2'])
    expect(sheetTotal(rows, choices)).toBe(3.5)
  })

  it('keeps only as many unanswered alternatives as the paper asks for', () => {
    const rows = [g('1', 2, 'scored', 0, {}), g('2', 3, 'not_attempted', null), g('3', 3, 'not_attempted', null)]
    expect(countedGrades(rows, choices).map(r => r.label)).toEqual(['1', '2'])
  })
})

describe('checkDecision', () => {
  const row = g('2', 3, 'scored', 1.5)
  it('accepting our marks needs no comment', () => {
    expect(checkDecision({ row, awarded: 1.5 })).toEqual({ ok: true, decision: 'accepted', outcome: 'scored', awarded: 1.5, comment: null, note: null })
  })
  it('changing them needs a comment for PYQ Vault, and may carry a note for the student', () => {
    expect(checkDecision({ row, awarded: 2.5 }).error).toMatch(/comment/i)
    expect(checkDecision({ row, awarded: 2.5, comment: 'Method marks missed', note: 'Good method.' }))
      .toEqual({ ok: true, decision: 'edited', outcome: 'scored', awarded: 2.5, comment: 'Method marks missed', note: 'Good method.' })
  })
  it('refuses marks out of range or not in halves', () => {
    expect(checkDecision({ row, awarded: 3.5, comment: 'x' }).error).toMatch(/0 to 3/)
    expect(checkDecision({ row, awarded: 1.2, comment: 'x' }).error).toMatch(/halves/)
  })
  it('lets an unanswered question stay unanswered, or be given marks with a comment', () => {
    const na = g('2', 3, 'not_attempted', null)
    expect(checkDecision({ row: na, awarded: null }).decision).toBe('accepted')
    expect(checkDecision({ row: na, awarded: 1, comment: 'Answer was on the last page' })).toMatchObject({ decision: 'edited', outcome: 'scored', awarded: 1 })
  })
  it('does not review a not-counted alternative', () => {
    expect(checkDecision({ row: g('3', 3, 'not_counted', null), awarded: null }).error).toMatch(/not counted/i)
  })
})

describe('sheetReview and planPublish', () => {
  const test = { id: 'wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 5, scheme: { choices } }
  const rounds = { 1: 'graded', 2: 'pulled' }
  const sheets = [
    { lwsId: 'A', name: 'Asha', absent: false, graded: true, round: 1, publishedAt: null, files: [{}] },
    { lwsId: 'B', name: 'Bilal', absent: true, round: null, publishedAt: null, files: [] },
    { lwsId: 'C', name: 'Chetan', absent: false, graded: false, unreadableReason: 'Too dark', manualTotal: null, round: 1, publishedAt: null, files: [{}] },
    { lwsId: 'D', name: 'Divya', absent: false, graded: false, round: 2, publishedAt: null, files: [{}] },
    { lwsId: 'E', name: 'Esha', absent: false, graded: false, round: null, publishedAt: null, files: [{}] },
  ]
  const grades = { A: [g('1', 2, 'scored', 2, { decision: 'accepted' }), g('2', 3, 'scored', 1.5), g('3', 3, 'not_counted', null)] }
  const done = { A: grades.A.map(r => ({ ...r, decision: r.outcome === 'not_counted' ? null : 'accepted' })) }

  it('says what each sheet still needs, including sheets not sent and sheets with PYQ Vault', () => {
    expect(sheetReview(sheets[0], grades.A, rounds).left).toBe(1)
    expect(sheetReview(sheets[1], [], rounds).state).toBe('absent')
    expect(sheetReview(sheets[2], [], rounds).state).toBe('needs_total')
    expect(sheetReview(sheets[3], [], rounds).state).toBe('with_vault')
    expect(sheetReview(sheets[4], [], rounds).state).toBe('not_sent')
    expect(sheetReview({ ...sheets[0], publishedAt: '2026-12-28' }, done.A, rounds).state).toBe('published')
  })

  it('blocks publishing while PYQ Vault has sheets, a sheet is not sent, or a review is left', () => {
    const plan = planPublish(test, sheets, grades, rounds)
    expect(plan.blockers).toEqual([
      'PYQ Vault still has 1 sheet: Divya.',
      '1 uploaded sheet not sent: Esha.',
      'Asha: 1 question still to review.',
      'Chetan: type the total (PYQ Vault could not read the sheet).',
    ])
  })

  it('publishes every reviewed sheet, keeps sheets published before, and lists the absent with students who have no sheet', () => {
    const ready = [
      sheets[0], sheets[1], { ...sheets[2], manualTotal: 4 },
      { lwsId: 'P', name: 'Pooja', absent: false, graded: true, round: 1, publishedAt: '2026-12-27', files: [{}] },
      { lwsId: 'T', name: 'Tara', absent: false, round: null, publishedAt: null, files: [] },
    ]
    const plan = planPublish(test, ready, { ...done, P: done.A }, { 1: 'graded' }, [{ lwsId: 'Z', name: 'Zoya' }])
    expect(plan.blockers).toEqual([])
    expect(plan.toPublish).toBe(2)
    expect(plan.absent).toEqual(['Bilal', 'Tara', 'Zoya'])
    expect(plan.students.map(s => [s.name, s.totalMarks])).toEqual([['Asha', 3.5], ['Chetan', 4], ['Pooja', 3.5]])
  })

  it('needs at least one sheet with marks', () => {
    expect(planPublish(test, [sheets[1]], {}, {}).blockers).toEqual(['No sheet has marks yet.'])
  })

  it('builds the written exam the Exams page already shows', () => {
    const exam = buildWrittenTestExam(test, [{ name: 'Asha', totalMarks: 3.5 }], { mode: 'teacher', email: 't@x', createdBy: 't@x', now: new Date('2026-12-27T00:00:00Z') })
    expect(exam).toMatchObject({ id: 'exam_wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', questions: [], maxMarks: 5, source: 'teacher', createdBy: 't@x' })
  })
})
