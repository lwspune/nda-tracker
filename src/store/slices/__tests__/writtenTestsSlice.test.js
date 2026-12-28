import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() }, auth: { getSession: vi.fn() } },
}))

import { supabase } from '../../../lib/supabase'
import { createWrittenTestsSlice } from '../writtenTestsSlice'

// A fake Supabase that records every write in order. data: rows a read of
// that table returns.
function fake({ failUpload = false, rpcError = null, data = {} } = {}) {
  const log = []
  supabase.auth.getSession.mockResolvedValue({ data: { session: { user: { email: 't@x' } } } })
  supabase.from.mockImplementation(table => {
    const b = {}
    for (const m of ['select', 'order', 'limit', 'eq', 'in']) b[m] = vi.fn(() => b)
    b.insert = vi.fn(row => { log.push(['insert', table, Array.isArray(row) ? row.length : row.status]); return b })
    b.upsert = vi.fn(row => { log.push(['upsert', table, row.lws_id, row.absent, row.files.length]); return b })
    b.update = vi.fn(row => { log.push(['update', table, row.status ?? Object.keys(row).join(',')]); return b })
    b.delete = vi.fn(() => { log.push(['delete', table]); return b })
    b.then = (ok, bad) => Promise.resolve({ data: data[table] ?? [], error: null }).then(ok, bad)
    return b
  })
  supabase.storage.from.mockImplementation(() => ({
    upload: vi.fn(path => { log.push(['upload', path]); return Promise.resolve(failUpload && path.includes('/sheets/') ? { error: { message: 'too big' } } : { error: null }) }),
    remove: vi.fn(paths => { log.push(['remove', [...paths].sort()]); return Promise.resolve({ error: null }) }),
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

describe('startWrittenTest', () => {
  it('refuses a bad form before touching anything', async () => {
    const { log } = fake()
    const r = await store().get().startWrittenTest({ form: { ...form, name: '' }, paperFiles: [file('qp.pdf', 'application/pdf')], mode: 'teacher', email: 't@x' })
    expect(r.error).toMatch(/name/i)
    expect(log).toEqual([])
  })

  it('saves a draft: the row, then the paper, then the paper list, and leaves it uploading', async () => {
    const { log } = fake()
    const r = await store().get().startWrittenTest({ form, paperFiles: [file('qp.pdf', 'application/pdf')], mode: 'teacher', email: 't@x' })
    expect(r.ok).toBe(true)
    expect(log).toEqual([
      ['insert', 'written_tests', 'uploading'], ['upload', `${r.id}/paper/01.pdf`], ['update', 'written_tests', 'paper_files,updated_at'],
    ])
  })
})

describe('addWrittenTestPages', () => {
  const asha = { lwsId: 'A', name: 'Asha' }
  const page = n => ({ path: `wt_1/sheets/A/${n}.jpg`, name: `${n}.jpg`, type: 'image/jpeg', size: 100 })

  it('uploads the first pages, then saves the row', async () => {
    const { log } = fake()
    const r = await store().get().addWrittenTestPages('wt_1', asha, [file('p1.jpg'), file('p2.jpg')])
    expect(r.ok).toBe(true)
    expect(r.sheet).toMatchObject({ lwsId: 'A', absent: false, files: [{ path: 'wt_1/sheets/A/01.jpg' }, { path: 'wt_1/sheets/A/02.jpg' }] })
    expect(log).toEqual([['upload', 'wt_1/sheets/A/01.jpg'], ['upload', 'wt_1/sheets/A/02.jpg'], ['upsert', 'written_test_sheets', 'A', false, 2]])
  })

  it('adds after the pages already there, numbered past the highest, and removes nothing', async () => {
    const { log } = fake()
    const old = { lwsId: 'A', absent: false, files: [page('01'), page('03')] }
    const r = await store().get().addWrittenTestPages('wt_1', asha, [file('scan.pdf', 'application/pdf')], old)
    expect(r.sheet.files.map(f => f.path)).toEqual(['wt_1/sheets/A/01.jpg', 'wt_1/sheets/A/03.jpg', 'wt_1/sheets/A/04.pdf'])
    expect(log).toEqual([['upload', 'wt_1/sheets/A/04.pdf'], ['upsert', 'written_test_sheets', 'A', false, 3]])
  })

  it('refuses more than 40 pages in all before uploading anything', async () => {
    const { log } = fake()
    const old = { lwsId: 'A', absent: false, files: Array.from({ length: 39 }, (_, i) => page(String(i + 1).padStart(2, '0'))) }
    const r = await store().get().addWrittenTestPages('wt_1', asha, [file('a.jpg'), file('b.jpg')], old)
    expect(r.error).toMatch(/40/)
    expect(log).toEqual([])
  })

  it('checks the files before uploading anything', async () => {
    const { log } = fake()
    const r = await store().get().addWrittenTestPages('wt_1', asha, [file('s.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')])
    expect(r.error).toMatch(/s\.docx/)
    expect(log).toEqual([])
  })

  it('when an upload fails, removes only the new pages and keeps the saved ones', async () => {
    const { log } = fake({ failUpload: true })
    const old = { lwsId: 'A', absent: false, files: [page('01')] }
    const r = await store().get().addWrittenTestPages('wt_1', asha, [file('p2.jpg')], old)
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/p2\.jpg/)
    expect(log.slice(-1)).toEqual([['remove', ['wt_1/sheets/A/02.jpg']]])
    expect(log.some(l => l[0] === 'delete' || l[0] === 'upsert')).toBe(false)
  })
})

describe('removeWrittenTestPage', () => {
  const asha = { lwsId: 'A', name: 'Asha' }
  const page = n => ({ path: `wt_1/sheets/A/${n}.jpg`, name: `${n}.jpg`, type: 'image/jpeg', size: 100 })

  it('saves the sheet without that page, then deletes its file', async () => {
    const { log } = fake()
    const old = { lwsId: 'A', name: 'Asha', absent: false, files: [page('01'), page('02'), page('03')] }
    const r = await store().get().removeWrittenTestPage('wt_1', asha, old, 'wt_1/sheets/A/02.jpg')
    expect(r.sheet.files.map(f => f.path)).toEqual(['wt_1/sheets/A/01.jpg', 'wt_1/sheets/A/03.jpg'])
    expect(log).toEqual([['upsert', 'written_test_sheets', 'A', false, 2], ['remove', ['wt_1/sheets/A/02.jpg']]])
  })

  it('removing the last page deletes the row, so the student is to do again', async () => {
    const { log } = fake()
    const r = await store().get().removeWrittenTestPage('wt_1', asha, { lwsId: 'A', absent: false, files: [page('01')] }, 'wt_1/sheets/A/01.jpg')
    expect(r).toEqual({ ok: true, sheet: null })
    expect(log).toEqual([['delete', 'written_test_sheets'], ['remove', ['wt_1/sheets/A/01.jpg']]])
  })
})

describe('setWrittenTestAbsent', () => {
  it('saves absent and removes any pages already uploaded', async () => {
    const { log } = fake()
    const old = { lwsId: 'A', absent: false, files: [{ path: 'wt_1/sheets/A/01.jpg' }] }
    const r = await store().get().setWrittenTestAbsent('wt_1', { lwsId: 'A', name: 'Asha' }, true, old)
    expect(r.sheet).toMatchObject({ lwsId: 'A', absent: true, files: [] })
    expect(log).toEqual([['upsert', 'written_test_sheets', 'A', true, 0], ['remove', ['wt_1/sheets/A/01.jpg']]])
  })

  it('untick deletes the row, so the student is to do again', async () => {
    const { log } = fake()
    const r = await store().get().setWrittenTestAbsent('wt_1', { lwsId: 'A', name: 'Asha' }, false, { lwsId: 'A', absent: true, files: [] })
    expect(r).toEqual({ ok: true, sheet: null })
    expect(log).toEqual([['delete', 'written_test_sheets']])
  })
})

describe('sendWrittenTest', () => {
  const saved = [
    { test_id: 'wt_1', lws_id: 'A', name: 'Asha', absent: false, files: [{ path: 'wt_1/sheets/A/01.jpg' }] },
  ]
  const draft = [{ id: 'wt_1', status: 'uploading', paper_files: [{ path: 'wt_1/paper/01.pdf' }] }]

  it('reads the saved sheets again and refuses while a student is still to do', async () => {
    const { log } = fake({ data: { written_test_sheets: saved, written_tests: draft } })
    const r = await store().get().sendWrittenTest('wt_1', roster)
    expect(r.error).toMatch(/Bilal/)
    expect(log.filter(l => l[0] === 'update')).toEqual([])
  })

  it('refuses a draft with no paper', async () => {
    fake({ data: { written_test_sheets: saved, written_tests: [{ ...draft[0], paper_files: [] }] } })
    const r = await store().get().sendWrittenTest('wt_1', roster.slice(0, 1))
    expect(r.error).toMatch(/paper/i)
  })

  it('moves a complete draft to waiting', async () => {
    const { log } = fake({ data: { written_test_sheets: [...saved, { test_id: 'wt_1', lws_id: 'B', name: 'Bilal', absent: true, files: [] }], written_tests: draft } })
    const r = await store().get().sendWrittenTest('wt_1', roster)
    expect(r.ok).toBe(true)
    expect(log).toContainEqual(['update', 'written_tests', 'waiting'])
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
