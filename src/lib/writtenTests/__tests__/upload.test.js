import { describe, it, expect } from 'vitest'
import {
  WRITTEN_TESTS_BUCKET, PAPER_TYPES, SHEET_TYPES, TEST_STATUSES, ROUND_STATUSES,
  newTestId, writtenTestExamId, paperPath, sheetPath, markedPath, checkFiles, validateTestForm, sheetProgress, progressText,
} from '../upload'

const f = (name, type, size = 1000) => ({ name, type, size })

describe('written test files', () => {
  it('names the bucket and the statuses', () => {
    expect(WRITTEN_TESTS_BUCKET).toBe('written-tests')
    expect(TEST_STATUSES).toEqual(['uploading', 'open', 'approved'])
    expect(ROUND_STATUSES).toEqual(['waiting', 'pulled', 'graded'])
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
    expect(validateTestForm({ ...ok, batch: '' }).error).toMatch(/batch/i)
    expect(validateTestForm({ ...ok, batch: 'x'.repeat(400) }).ok).toBe(true)
    expect(validateTestForm({ ...ok, batch: 'x'.repeat(401) }).error).toMatch(/fewer batches/i)
  })

  it('gives each student a state and counts what is ready to send', () => {
    const roster = ['A', 'B', 'C', 'D', 'E', 'F', 'G'].map(id => ({ lwsId: id, name: id }))
    const f = [{ path: 'p' }]
    const saved = [
      { lwsId: 'A', absent: false, files: f, round: null },
      { lwsId: 'B', absent: true, files: [], round: null },
      { lwsId: 'C', absent: false, files: f, round: 1 },
      { lwsId: 'D', absent: false, files: f, round: 2 },
      { lwsId: 'E', absent: false, files: f, round: 1, publishedAt: '2026-12-28' },
      { lwsId: 'F', absent: false, files: [], round: null },
    ]
    const p = sheetProgress({ roster, saved, rounds: { 1: 'graded', 2: 'waiting' } })
    expect(p.states).toEqual({ A: 'uploaded', B: 'absent', C: 'graded', D: 'with_vault', E: 'published', F: 'todo', G: 'todo' })
    expect(p).toMatchObject({ toSend: 1, todo: ['F', 'G'], total: 7, counts: { uploaded: 1, absent: 1, graded: 1, with_vault: 1, published: 1, todo: 2 } })
  })

  it('keeps a saved sheet for a student who has left the batch, and sends it too', () => {
    const p = sheetProgress({ roster: [{ lwsId: 'A', name: 'Asha' }], saved: [
      { lwsId: 'A', name: 'Asha', absent: true, files: [] },
      { lwsId: 'Z', name: 'Zara', absent: false, files: [{ path: 'wt_1/sheets/Z/01.jpg' }], round: null },
    ], rounds: {} })
    expect(p.extra.map(s => s.lwsId)).toEqual(['Z'])
    expect(p.toSend).toBe(1)
  })

  it('says the progress in one line, leaving out what is zero', () => {
    const counts = { todo: 4, uploaded: 2, absent: 1, with_vault: 1, graded: 1, published: 1 }
    expect(progressText({ toSend: 2, counts, todo: ['a', 'b', 'c', 'd'] })).toBe('2 ready to send · 3 sent · 1 absent · 4 to add')
    expect(progressText({ toSend: 0, counts: { ...counts, absent: 0, with_vault: 0, graded: 0, published: 0 }, todo: [] })).toBe('0 ready to send')
  })
})
