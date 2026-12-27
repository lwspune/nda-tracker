import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() }, auth: { getSession: vi.fn() } },
}))

import { supabase } from '../../../lib/supabase'
import { createWrittenTestsSlice } from '../writtenTestsSlice'

// A fake Supabase that records every write in order.
function fake({ failUpload = false, rpcError = null } = {}) {
  const log = []
  supabase.auth.getSession.mockResolvedValue({ data: { session: { user: { email: 't@x' } } } })
  supabase.from.mockImplementation(table => {
    const b = {}
    for (const m of ['select', 'order', 'limit', 'eq', 'in']) b[m] = vi.fn(() => b)
    b.insert = vi.fn(row => { log.push(['insert', table, Array.isArray(row) ? row.length : row.status]); return b })
    b.update = vi.fn(row => { log.push(['update', table, row.status]); return b })
    b.delete = vi.fn(() => { log.push(['delete', table]); return b })
    b.then = (ok, bad) => Promise.resolve({ data: [], error: null }).then(ok, bad)
    return b
  })
  supabase.storage.from.mockImplementation(() => ({
    upload: vi.fn(path => { log.push(['upload', path]); return Promise.resolve(failUpload && path.includes('/sheets/') ? { error: { message: 'too big' } } : { error: null }) }),
    remove: vi.fn(paths => { log.push(['remove', paths.length]); return Promise.resolve({ error: null }) }),
  }))
  supabase.rpc.mockImplementation((name, args) => { log.push(['rpc', name, args.p_test]); return Promise.resolve({ error: rpcError }) })
  return { log }
}

function store(extra = {}) {
  let state = {}
  const set = fn => { state = { ...state, ...(typeof fn === 'function' ? fn(state) : fn) } }
  const get = () => state
  state = { ...createWrittenTestsSlice(set, get), exams: [], addExam: vi.fn(), replaceExam: vi.fn(), ...extra }
  return { get }
}

const file = (name, type = 'image/jpeg') => ({ name, type, size: 100 })
const form = { name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: '5' }
const roster = [{ lwsId: 'A', name: 'Asha' }, { lwsId: 'B', name: 'Bilal' }]

beforeEach(() => vi.clearAllMocks())

describe('createWrittenTest', () => {
  it('refuses before touching anything when a student has no sheet and is not absent', async () => {
    const { log } = fake()
    const r = await store().get().createWrittenTest({ form, paperFiles: [file('qp.pdf', 'application/pdf')], roster, sheets: { A: [file('a.jpg')] }, absentIds: new Set(), mode: 'teacher', email: 't@x' })
    expect(r.error).toMatch(/Bilal/)
    expect(log).toEqual([])
  })

  it('makes the row, uploads paper then sheets, saves the sheets, then sends it to PYQ Vault', async () => {
    const { log } = fake()
    const r = await store().get().createWrittenTest({ form, paperFiles: [file('qp.pdf', 'application/pdf')], roster, sheets: { A: [file('a.jpg')] }, absentIds: new Set(['B']), mode: 'teacher', email: 't@x' })
    expect(r.ok).toBe(true)
    expect(log.map(l => l.slice(0, 2).join(' '))).toEqual([
      'insert written_tests', `upload ${r.id}/paper/01.pdf`, `upload ${r.id}/sheets/A/01.jpg`, 'insert written_test_sheets', 'update written_tests',
    ])
    expect(log[0][2]).toBe('uploading')
    expect(log.at(-1)[2]).toBe('waiting')
  })

  it('leaves nothing half made when an upload fails', async () => {
    const { log } = fake({ failUpload: true })
    const r = await store().get().createWrittenTest({ form, paperFiles: [file('qp.pdf', 'application/pdf')], roster, sheets: { A: [file('a.jpg')] }, absentIds: new Set(['B']), mode: 'admin', email: 'a@x' })
    expect(r.error).toMatch(/a\.jpg/)
    expect(log.slice(-2)).toEqual([['remove', 1], ['delete', 'written_tests']])
  })
})

describe('approveWrittenTest', () => {
  const test = { id: 'wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 5, scheme: { choices: [] }, createdBy: 't@x' }
  const row = (decision) => ({ lwsId: 'A', position: 1, label: '1', maxMarks: 5, aiOutcome: 'scored', aiAwarded: 4, outcome: 'scored', awarded: 4, decision })
  const detail = decision => ({ sheets: [{ lwsId: 'A', name: 'Asha', absent: false, graded: true }, { lwsId: 'B', name: 'Bilal', absent: true }], grades: { A: [row(decision)] }, scores: {}, pageUrls: {} })

  it('refuses while a question is unreviewed, without calling the database', async () => {
    const { log } = fake()
    const s = store({ writtenTestDetail: { wt_1: detail(null) } })
    const r = await s.get().approveWrittenTest(test, { mode: 'teacher', email: 't@x' })
    expect(r.error).toMatch(/Asha: 1 question still to review/)
    expect(log).toEqual([])
    expect(s.get().addExam).not.toHaveBeenCalled()
  })

  it('approves first, then writes the written exam without messaging parents', async () => {
    const { log } = fake()
    const s = store({ writtenTestDetail: { wt_1: detail('accepted') } })
    const r = await s.get().approveWrittenTest(test, { mode: 'teacher', email: 't@x' })
    expect(r).toMatchObject({ ok: true, examId: 'exam_wt_1', absent: ['Bilal'] })
    expect(log[0]).toEqual(['rpc', 'written_test_approve', 'wt_1'])
    const [exam, opts] = s.get().addExam.mock.calls[0]
    expect(exam).toMatchObject({ id: 'exam_wt_1', maxMarks: 5, questions: [], students: [expect.objectContaining({ name: 'Asha', totalMarks: 4 })] })
    expect(opts).toEqual({ syncAbsences: false })
  })

  it('writes no result when the database refuses the approval', async () => {
    fake({ rpcError: { message: 'some questions are not reviewed yet' } })
    const s = store({ writtenTestDetail: { wt_1: detail('accepted') } })
    const r = await s.get().approveWrittenTest(test, { mode: 'teacher', email: 't@x' })
    expect(r.error).toMatch(/not reviewed/)
    expect(s.get().addExam).not.toHaveBeenCalled()
  })
})

describe('decideQuestion', () => {
  it('checks the decision before calling the database', async () => {
    const { log } = fake()
    const s = store({ writtenTestDetail: {} })
    const r = await s.get().decideQuestion('wt_1', { lwsId: 'A', label: '1', maxMarks: 5, aiOutcome: 'scored', aiAwarded: 4 }, { awarded: 5 })
    expect(r.error).toMatch(/comment/i)
    expect(log).toEqual([])
  })
})
