import { describe, it, expect } from 'vitest'
import { chapterStrength, classChapterStrength, strengthBand } from '../chapters'

// The same cases as PYQ Vault's tests/grading-offline-chapters.test.ts: both
// sides must read a graded sheet's chapters the same way.
const scheme = {
  questions: [
    { label: '1', maxMarks: 2, chapter: 'Population' },
    { label: '2', maxMarks: 3, chapter: 'Population' },
    { label: '3 (1)', maxMarks: 3, chapter: 'Settlements' },
    { label: '3 (2)', maxMarks: 3, chapter: 'Settlements' },
    { label: '3 (3)', maxMarks: 3, chapter: 'Mining' },
    { label: '4', maxMarks: 4 },
  ],
  choices: [{ numbers: ['3 (1)', '3 (2)', '3 (3)'], attempt: 2 }],
}
const rows = list => list.map(([label, outcome, awarded], i) => ({
  position: i + 1, label, maxMarks: scheme.questions[i].maxMarks, outcome, awarded,
}))

describe('chapterStrength', () => {
  it('adds each chapter\'s marks, weakest first, with questions of no chapter as Other at the end', () => {
    const r = chapterStrength(rows([['1', 'scored', 2], ['2', 'scored', 1], ['3 (1)', 'scored', 3], ['3 (2)', 'scored', 1.5], ['3 (3)', 'not_attempted', null], ['4', 'not_attempted', null]]), scheme)
    expect(r).toEqual([
      { chapter: 'Population', awarded: 3, max: 5, pct: 60 },
      { chapter: 'Settlements', awarded: 4.5, max: 6, pct: 75 },
      { chapter: 'Other', awarded: 0, max: 4, pct: 0 },
    ])
  })

  it('in an attempt-any group counts what the total counts: a shortfall falls on unattempted ones in printed order', () => {
    const r = chapterStrength(rows([['1', 'scored', 2], ['2', 'scored', 3], ['3 (1)', 'not_attempted', null], ['3 (2)', 'not_attempted', null], ['3 (3)', 'scored', 2], ['4', 'scored', 4]]), scheme)
    expect(r).toEqual([
      { chapter: 'Settlements', awarded: 0, max: 3, pct: 0 },
      { chapter: 'Mining', awarded: 2, max: 3, pct: 67 },
      { chapter: 'Population', awarded: 5, max: 5, pct: 100 },
      { chapter: 'Other', awarded: 4, max: 4, pct: 100 },
    ])
  })

  it('leaves out an answer marked not counted', () => {
    const r = chapterStrength(rows([['1', 'scored', 2], ['2', 'scored', 3], ['3 (1)', 'not_counted', null], ['3 (2)', 'scored', 3], ['3 (3)', 'scored', 2], ['4', 'not_counted', null]]), scheme)
    expect(r).toEqual([
      { chapter: 'Mining', awarded: 2, max: 3, pct: 67 },
      { chapter: 'Population', awarded: 5, max: 5, pct: 100 },
      { chapter: 'Settlements', awarded: 3, max: 3, pct: 100 },
    ])
  })

  it('returns nothing for a test whose scheme has no chapters (every test before 2026-12-28)', () => {
    const bare = { ...scheme, questions: scheme.questions.map(({ chapter: _chapter, ...q }) => q) }
    expect(chapterStrength(rows([['1', 'scored', 2]]), bare)).toEqual([])
    expect(chapterStrength([], null)).toEqual([])
  })
})

describe('classChapterStrength', () => {
  it("pools the class's marks per chapter (not an average of percentages), with how many students", () => {
    const a = rows([['1', 'scored', 2], ['2', 'scored', 1], ['3 (1)', 'scored', 3], ['3 (2)', 'scored', 1.5], ['3 (3)', 'not_attempted', null], ['4', 'not_attempted', null]])
    const b = rows([['1', 'scored', 2], ['2', 'scored', 3], ['3 (1)', 'not_attempted', null], ['3 (2)', 'not_attempted', null], ['3 (3)', 'scored', 2], ['4', 'scored', 4]])
    expect(classChapterStrength([a, b], scheme)).toEqual([
      { chapter: 'Settlements', awarded: 4.5, max: 9, pct: 50, students: 2 },
      { chapter: 'Mining', awarded: 2, max: 3, pct: 67, students: 1 },
      { chapter: 'Population', awarded: 8, max: 10, pct: 80, students: 2 },
      { chapter: 'Other', awarded: 4, max: 8, pct: 50, students: 2 },
    ])
  })
})

describe('strengthBand', () => {
  it('is strong from 75%, ok from 50%, weak below', () => {
    expect([100, 75, 74, 50, 49, 0].map(strengthBand)).toEqual(['strong', 'strong', 'ok', 'ok', 'weak', 'weak'])
  })
})
