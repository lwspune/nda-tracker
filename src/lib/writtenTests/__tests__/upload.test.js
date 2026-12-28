import { describe, it, expect } from 'vitest'
import {
  WRITTEN_TESTS_BUCKET, PAPER_TYPES, SHEET_TYPES, TEST_STATUSES,
  newTestId, writtenTestExamId, paperPath, sheetPath, markedPath, checkFiles, validateTestForm, draftProgress,
} from '../upload'

const f = (name, type, size = 1000) => ({ name, type, size })

describe('written test files', () => {
  it('names the bucket and the statuses', () => {
    expect(WRITTEN_TESTS_BUCKET).toBe('written-tests')
    expect(TEST_STATUSES).toEqual(['uploading', 'waiting', 'pulled', 'graded', 'returned', 'approved'])
  })

  it('takes a Word paper but only PDFs and photos as answer sheets', () => {
    expect(checkFiles([f('p.docx', PAPER_TYPES.docx)], 'paper').ok).toBe(true)
    expect(checkFiles([f('s.docx', PAPER_TYPES.docx)], 'sheet').ok).toBe(false)
    expect(checkFiles([f('s.jpg', 'image/jpeg'), f('s.pdf', 'application/pdf')], 'sheet').files.map(x => x.ext)).toEqual(['jpg', 'pdf'])
    expect(SHEET_TYPES).not.toContain(PAPER_TYPES.docx)
  })

  it('refuses no files, too big a file and an unknown type, naming the file', () => {
    expect(checkFiles([], 'sheet').error).toMatch(/at least one/i)
    expect(checkFiles([f('big.pdf', 'application/pdf', 21 * 1024 * 1024)], 'sheet').error).toMatch(/big\.pdf/)
    expect(checkFiles([f('a.gif', 'image/gif')], 'paper').error).toMatch(/a\.gif/)
  })

  it('files paper, sheets and marked pages under the test, numbered from 01', () => {
    expect(paperPath('wt_1', 0, 'pdf')).toBe('wt_1/paper/01.pdf')
    expect(sheetPath('wt_1', 'LWS12', 9, 'jpg')).toBe('wt_1/sheets/LWS12/10.jpg')
    expect(markedPath('wt_1', 'LWS12', 0)).toBe('wt_1/marked/LWS12/01.jpg')
    expect(() => sheetPath('wt_1', '../x', 0, 'jpg')).toThrow()
  })

  it('makes a safe test id and an exam id from it', () => {
    const id = newTestId(1700000000000, 'ab12')
    expect(id).toBe('wt_1700000000000_ab12')
    expect(writtenTestExamId(id)).toBe('exam_wt_1700000000000_ab12')
  })

  it('checks the form: name, date, subject, batch, max marks in halves', () => {
    const ok = { name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: '40' }
    expect(validateTestForm(ok)).toEqual({ ok: true, test: { name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 40 } })
    expect(validateTestForm({ ...ok, name: ' ' }).error).toMatch(/name/i)
    expect(validateTestForm({ ...ok, maxMarks: '40.3' }).error).toMatch(/max/i)
    expect(validateTestForm({ ...ok, date: '20-12-2026' }).error).toMatch(/date/i)
  })

  it('is complete only when every student has a saved sheet or is saved absent, and one has a sheet', () => {
    const roster = [{ lwsId: 'A', name: 'Asha' }, { lwsId: 'B', name: 'Bilal' }]
    const sheet = (lwsId, over = {}) => ({ lwsId, name: lwsId, absent: false, files: [{ path: `wt_1/sheets/${lwsId}/01.jpg` }], ...over })
    expect(draftProgress({ roster, saved: [sheet('A')] })).toEqual({
      states: { A: 'uploaded', B: 'todo' }, extra: [], missing: ['Bilal'], withSheets: 1, done: 1, total: 2, complete: false,
    })
    expect(draftProgress({ roster, saved: [sheet('A'), sheet('B', { absent: true, files: [] })] }).complete).toBe(true)
    expect(draftProgress({ roster, saved: [sheet('A', { absent: true, files: [] }), sheet('B', { absent: true, files: [] })] }).complete).toBe(false)
    // A row with no files is not a sheet.
    expect(draftProgress({ roster, saved: [sheet('A', { files: [] })] }).states.A).toBe('todo')
  })

  it('keeps a saved sheet for a student who has left the batch, and counts it', () => {
    const roster = [{ lwsId: 'A', name: 'Asha' }]
    const p = draftProgress({ roster, saved: [
      { lwsId: 'A', name: 'Asha', absent: true, files: [] },
      { lwsId: 'Z', name: 'Zara', absent: false, files: [{ path: 'wt_1/sheets/Z/01.jpg' }] },
    ] })
    expect(p.extra.map(s => s.lwsId)).toEqual(['Z'])
    expect(p).toMatchObject({ withSheets: 1, done: 1, total: 1, complete: true })
  })
})
