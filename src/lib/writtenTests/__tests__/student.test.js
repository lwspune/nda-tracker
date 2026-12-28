import { describe, it, expect } from 'vitest'
import { studentTestReport } from '../student'

const test = { id: 'wt_1', name: 'Unit test 2', test_date: '2026-12-20', subject: 'Maths', max_marks: 5, scheme: { choices: [{ numbers: ['2', '3'], attempt: 1 }] }, approved_at: '2026-12-27T10:00:00Z' }
const sheet = { lws_id: 'A', absent: false, went_well: 'Neat.', next_steps: 'Units.', marked_pages: 1, manual_total: null, pages_deleted_at: null }
const grades = [
  { position: 1, label: '1', max_marks: 2, outcome: 'scored', awarded: 2, ai_outcome: 'scored', ai_awarded: 2, earned: 'Right.', missing: '', cause: null, topic: null, student_note: null, decision: 'accepted', teacher_comment: null },
  { position: 2, label: '2', max_marks: 3, outcome: 'scored', awarded: 2.5, ai_outcome: 'scored', ai_awarded: 1.5, earned: 'Formula.', missing: 'Slip.', cause: 'careless', topic: null, student_note: 'Good method.', decision: 'edited', teacher_comment: 'AI missed method marks' },
  { position: 3, label: '3', max_marks: 3, outcome: 'not_counted', awarded: null, ai_outcome: 'not_counted', ai_awarded: null, earned: '', missing: 'Q.2 first.', cause: null, topic: null, student_note: null, decision: null, teacher_comment: null },
]
const marks = [{ page: 1, label: '2', kind: 'score', x: 80, y: 30 }, { page: 1, label: '1', kind: 'tick', x: 5, y: 5 }]
const urls = { 'wt_1/marked/A/01.jpg': 'https://signed/1' }

describe('studentTestReport', () => {
  it("shows the final marks, never the teacher's private comment or our original marks", () => {
    const r = studentTestReport({ test, sheet, grades, marks, urls })
    const json = JSON.stringify(r)
    expect(json).not.toContain('AI missed method marks')
    expect(json).not.toContain('aiAwarded')
    expect(r.total).toBe(4.5)
    expect(r.maxMarks).toBe(5)
    expect(r.grades.map(g => [g.label, g.awarded, g.changedByTeacher, g.studentNote])).toEqual([['1', 2, false, null], ['2', 2.5, true, 'Good method.']])
  })

  it('puts each score on its page from the final grade', () => {
    const r = studentTestReport({ test, sheet, grades, marks, urls })
    expect(r.pages).toEqual([{ url: 'https://signed/1', scores: [{ x: 80, y: 30, text: '2.5/3' }] }])
  })

  it('says when the pages have been removed, and keeps the marks', () => {
    const r = studentTestReport({ test, sheet: { ...sheet, pages_deleted_at: '2028-08-01T00:00:00Z' }, grades, marks, urls: {} })
    expect(r.pages).toEqual([])
    expect(r.pagesRemoved).toBe(true)
    expect(r.grades).toHaveLength(2)
  })

  it('shows a typed total alone when PYQ Vault could not read the sheet', () => {
    const r = studentTestReport({ test, sheet: { ...sheet, manual_total: 3, marked_pages: 0 }, grades: [], marks: [], urls: {} })
    expect(r).toMatchObject({ total: 3, grades: [], pages: [], chapters: [] })
  })

  it('carries chapter-wise strength from the final marks when the scheme has chapters, none when it has not', () => {
    expect(studentTestReport({ test, sheet, grades, marks, urls }).chapters).toEqual([])
    const tagged = { ...test, scheme: { ...test.scheme, questions: [
      { label: '1', maxMarks: 2, chapter: 'Algebra' }, { label: '2', maxMarks: 3, chapter: 'Calculus' }, { label: '3', maxMarks: 3, chapter: 'Calculus' },
    ] } }
    // Q.2 counts at the teacher's 2.5, not PYQ Vault's 1.5; Q.3 is not counted.
    expect(studentTestReport({ test: tagged, sheet, grades, marks, urls }).chapters).toEqual([
      { chapter: 'Calculus', awarded: 2.5, max: 3, pct: 83 },
      { chapter: 'Algebra', awarded: 2, max: 2, pct: 100 },
    ])
  })
})
