import { describe, it, expect } from 'vitest'
import { mapRequestRow, buildRequestRow, paperStatus, canAttachPaper } from '../requests'
import { BANK_EXAMS, isBankExam, DEFAULT_BANK_EXAM } from '../bankExams'

const row = {
  exam_id: 'exam_1', bank_exam: 'nda', status: 'tagged', uploaded_by: 'a@x',
  files: [{ path: 'exam_1/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 9 }],
  vault_paper_id: 'p1', mismatches: [{ q: 3, tracker: 'A', vault: 'B' }], differences: 2,
  created_at: 't0', updated_at: 't1', pulled_at: 't2', tagged_at: 't3',
}

describe('request rows', () => {
  it('maps a database row to the store shape and back', () => {
    const r = mapRequestRow(row)
    expect(r).toMatchObject({
      examId: 'exam_1', bankExam: 'nda', status: 'tagged', uploadedBy: 'a@x',
      mismatches: [{ q: 3, tracker: 'A', vault: 'B' }], differences: 2, taggedAt: 't3',
    })
    const back = buildRequestRow({ examId: 'exam_1', bankExam: 'cds', files: r.files, uploadedBy: 'b@x' })
    expect(back).toMatchObject({ exam_id: 'exam_1', bank_exam: 'cds', status: 'waiting', uploaded_by: 'b@x' })
    expect(back.files).toEqual(row.files)
  })
})

describe('paperStatus', () => {
  it('names each stage, and counts answer differences once tagged', () => {
    expect(paperStatus({ status: 'waiting' }).label).toMatch(/waiting/i)
    expect(paperStatus({ status: 'pulled' }).label).toMatch(/being read/i)
    expect(paperStatus({ status: 'tagged', mismatches: [] }).label).toMatch(/tags added/i)
    expect(paperStatus({ status: 'tagged', mismatches: [{}, {}] }).note).toMatch(/2 answers differ/)
    expect(paperStatus(null)).toBeNull()
  })
})

describe('canAttachPaper', () => {
  const placeholderExam = { questions: [{ q: 1, chapter: 'Logarithms', question: null }] }
  const taggedExam = { questions: [{ q: 1, chapter: 'Functions', question: 'Find the domain' }] }

  it('offers attach on an MCQ exam with no question text yet', () => {
    expect(canAttachPaper(placeholderExam, null)).toBe(true)
  })
  it('offers replace while the paper is still waiting', () => {
    expect(canAttachPaper(placeholderExam, { status: 'waiting' })).toBe(true)
  })
  it('not once the vault has pulled it, nor on a tagged or written exam', () => {
    expect(canAttachPaper(placeholderExam, { status: 'pulled' })).toBe(false)
    expect(canAttachPaper(taggedExam, null)).toBe(false)
    expect(canAttachPaper({ questions: [] }, null)).toBe(false)
  })
})

describe('bank exams', () => {
  it('defaults to NDA and every slug is a bank slug shape', () => {
    expect(DEFAULT_BANK_EXAM).toBe('nda')
    for (const e of BANK_EXAMS) expect(e.slug).toMatch(/^[a-z0-9-]+$/)
    expect(new Set(BANK_EXAMS.map(e => e.slug)).size).toBe(BANK_EXAMS.length)
    expect(isBankExam('cbse-10')).toBe(true)
    expect(isBankExam('Other')).toBe(false)
  })
})
