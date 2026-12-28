import { describe, it, expect } from 'vitest'
import { validateWrittenReport } from '../report'

const scheme = {
  questions: [{ label: '1', maxMarks: 2 }, { label: '2', maxMarks: 3 }, { label: '3', maxMarks: 3 }],
  choices: [{ numbers: ['2', '3'], attempt: 1 }],
}
const grades = [
  { label: '1', outcome: 'scored', awarded: 2, earned: 'Right.', missing: '', cause: '', topic: '', checkThis: '' },
  { label: '2', outcome: 'scored', awarded: 1.5, earned: 'Formula.', missing: 'Slip.', cause: 'careless', topic: '', checkThis: '' },
  { label: '3', outcome: 'not_counted', awarded: null, earned: '', missing: 'Q.2 answered first.', cause: '', topic: '', checkThis: '' },
]
const sheet = { lwsId: 'A', status: 'graded', wentWell: 'Neat.', nextSteps: 'Check units.', markedPages: 2, grades,
  marks: [{ page: 1, label: '1', kind: 'tick', x: 10, y: 20 }, { page: 2, label: '2', kind: 'score', x: 80, y: 30 }] }
const test = { maxMarks: 5 }
const payload = (over = {}) => ({ scheme, sheets: [sheet, { lwsId: 'B', status: 'unreadable', reason: 'Pages too dark to read.' }], ...over })

describe('validateWrittenReport', () => {
  it('accepts a full report, with positions in scheme order', () => {
    const r = validateWrittenReport({ test, expected: ['A', 'B'], payload: payload() })
    expect(r.ok).toBe(true)
    expect(r.sheets[0].grades.map(g => [g.position, g.label, g.maxMarks])).toEqual([[1, '1', 2], [2, '2', 3], [3, '3', 3]])
    expect(r.sheets[1]).toEqual({ lwsId: 'B', status: 'unreadable', reason: 'Pages too dark to read.' })
  })

  it("keeps each question's chapter (2026-12-28), and refuses one too long", () => {
    const tagged = { ...scheme, questions: scheme.questions.map((q, i) => (i < 2 ? { ...q, chapter: `  Chapter ${q.label} ` } : q)) }
    const r = validateWrittenReport({ test, expected: ['A', 'B'], payload: payload({ scheme: tagged }) })
    expect(r.ok).toBe(true)
    expect(r.scheme.questions.map(q => q.chapter)).toEqual(['Chapter 1', 'Chapter 2', undefined])
    expect('chapter' in r.scheme.questions[2]).toBe(false)
    const long = { ...scheme, questions: scheme.questions.map((q, i) => (i === 0 ? { ...q, chapter: 'x'.repeat(81) } : q)) }
    expect(validateWrittenReport({ test, expected: ['A', 'B'], payload: payload({ scheme: long }) }).errors.join(' ')).toMatch(/chapter/)
  })

  it("refuses a scheme whose counted total is not the test's max marks", () => {
    const r = validateWrittenReport({ test: { maxMarks: 8 }, expected: ['A', 'B'], payload: payload() })
    expect(r.ok).toBe(false)
    expect(r.errors.join(' ')).toMatch(/adds up to 5.*8/)
  })

  it('needs every expected sheet once, and no stranger', () => {
    expect(validateWrittenReport({ test, expected: ['A', 'B', 'C'], payload: payload() }).errors.join(' ')).toMatch(/C/)
    const extra = payload({ sheets: [...payload().sheets, { lwsId: 'Z', status: 'unreadable', reason: 'x' }] })
    expect(validateWrittenReport({ test, expected: ['A', 'B'], payload: extra }).errors.join(' ')).toMatch(/Z/)
  })

  it('checks each grade: halves, within max, a cause when marks are lost, none at full marks', () => {
    const bad = g => payload({ sheets: [{ ...sheet, grades: grades.map((x, i) => (i === 1 ? { ...x, ...g } : x)) }, payload().sheets[1]] })
    const err = g => validateWrittenReport({ test, expected: ['A', 'B'], payload: bad(g) }).errors.join(' ')
    expect(err({ awarded: 1.3 })).toMatch(/halves/)
    expect(err({ awarded: 4 })).toMatch(/0 to 3/)
    expect(err({ cause: '' })).toMatch(/cause/)
    expect(err({ awarded: 3, cause: 'careless' })).toMatch(/full marks/)
    expect(err({ cause: 'concept', topic: '' })).toMatch(/topic/)
    expect(err({ outcome: 'not_attempted', awarded: 1 })).toMatch(/only a scored/i)
  })

  it('checks the marks on the pages are on a real page, inside it, for a real question', () => {
    const withMark = m => payload({ sheets: [{ ...sheet, marks: [m] }, payload().sheets[1]] })
    const err = m => validateWrittenReport({ test, expected: ['A', 'B'], payload: withMark(m) }).errors.join(' ')
    expect(err({ page: 3, label: '1', kind: 'tick', x: 1, y: 1 })).toMatch(/page/)
    expect(err({ page: 1, label: '1', kind: 'tick', x: 120, y: 1 })).toMatch(/0 to 100/)
    expect(err({ page: 1, label: '9', kind: 'tick', x: 1, y: 1 })).toMatch(/9/)
    expect(err({ page: 1, label: '1', kind: 'note', x: 1, y: 1 })).toMatch(/text/)
    expect(err({ page: 1, label: '1', kind: 'score', x: 1, y: 1, text: '2/2' })).toMatch(/score/)
  })
})
