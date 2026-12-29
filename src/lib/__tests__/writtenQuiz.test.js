import { describe, it, expect } from 'vitest'
import { writtenQuizCompletion, findDuplicateWrittenQuiz } from '../writtenQuiz'

const ROSTER = [
  { lwsId: 'LWS-1', name: 'Aarav Nair' },
  { lwsId: 'LWS-2', name: 'Bhavya Rao' },
  { lwsId: 'LWS-3', name: 'Chetan Joshi' },
]

describe('writtenQuizCompletion', () => {
  // The whole point of the explicit absent tick: a blank means "not entered
  // yet", NOT "did not appear". Without this gate a half-finished session would
  // silently save as a room full of no-shows. Keyed by NAME (2026-12-29): the
  // one marks form keys by name, since a student who has left keeps no lwsId.
  it('counts a blank as pending, not as absent', () => {
    const c = writtenQuizCompletion({ roster: ROSTER, marks: { 'Aarav Nair': 8 }, absentIds: new Set() })
    expect(c).toMatchObject({ entered: 1, absent: 0, pending: 2, complete: false })
  })

  it('is complete only when every student is marked or ticked absent', () => {
    const c = writtenQuizCompletion({
      roster: ROSTER, marks: { 'Aarav Nair': 8, 'Chetan Joshi': 0 }, absentIds: new Set(['Bhavya Rao']),
    })
    expect(c).toMatchObject({ entered: 2, absent: 1, pending: 0, complete: true })
  })

  it('treats an explicit zero as entered, not as blank', () => {
    const c = writtenQuizCompletion({ roster: ROSTER, marks: { 'Aarav Nair': 0 }, absentIds: new Set() })
    expect(c.entered).toBe(1)
  })

  it('does not count a mark for a student who is also ticked absent', () => {
    // Absent wins — the tick is the deliberate action.
    const c = writtenQuizCompletion({
      roster: ROSTER, marks: { 'Aarav Nair': 8, 'Bhavya Rao': 5, 'Chetan Joshi': 4 }, absentIds: new Set(['Bhavya Rao']),
    })
    expect(c).toMatchObject({ entered: 2, absent: 1, pending: 0, complete: true })
  })

  it('is not complete for an empty roster', () => {
    // Nothing to record — saving would create an exam with no results.
    expect(writtenQuizCompletion({ roster: [], marks: {}, absentIds: new Set() }))
      .toMatchObject({ entered: 0, absent: 0, pending: 0, complete: false })
  })

  it('counts a student with no lwsId by name', () => {
    const c = writtenQuizCompletion({ roster: [{ lwsId: '', name: 'Left Student' }], marks: { 'Left Student': 3 }, absentIds: new Set() })
    expect(c).toMatchObject({ entered: 1, complete: true })
  })
})

describe('findDuplicateWrittenQuiz', () => {
  const exams = [
    { id: 'e1', date: '2026-07-28', subject: 'Maths', batch: '12th_A', name: 'Trig Test' },
    { id: 'e2', date: '2026-07-28', subject: 'Physics', batch: '12th_A', name: 'Optics' },
    { id: 'e3', date: '2026-07-27', subject: 'Maths', batch: '12th_A', name: 'Older' },
  ]

  it('flags an exam already on the same date + subject + batch', () => {
    expect(findDuplicateWrittenQuiz(exams, { date: '2026-07-28', subject: 'Maths', batchName: '12th_A' }))
      .toMatchObject({ id: 'e1' })
  })

  it('does not flag a different subject, batch or date', () => {
    expect(findDuplicateWrittenQuiz(exams, { date: '2026-07-28', subject: 'Chemistry', batchName: '12th_A' })).toBeNull()
    expect(findDuplicateWrittenQuiz(exams, { date: '2026-07-28', subject: 'Maths', batchName: '11th_B' })).toBeNull()
    expect(findDuplicateWrittenQuiz(exams, { date: '2026-07-26', subject: 'Maths', batchName: '12th_A' })).toBeNull()
  })

  it('matches a multi-batch exam whose comma list contains the batch', () => {
    const multi = [{ id: 'm1', date: '2026-07-28', subject: 'Maths', batch: '12th_A, 11th_B' }]
    expect(findDuplicateWrittenQuiz(multi, { date: '2026-07-28', subject: 'Maths', batchName: '11th_B' }))
      .toMatchObject({ id: 'm1' })
  })

  it('ignores the exam being edited, and tolerates empty input', () => {
    expect(findDuplicateWrittenQuiz(exams, { date: '2026-07-28', subject: 'Maths', batchName: '12th_A', excludeId: 'e1' }))
      .toBeNull()
    expect(findDuplicateWrittenQuiz(null, { date: '2026-07-28', subject: 'Maths', batchName: '12th_A' })).toBeNull()
  })
})
