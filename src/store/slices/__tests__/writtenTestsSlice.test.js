import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), storage: { from: vi.fn() }, auth: { getSession: vi.fn() } },
}))

import { supabase } from '../../../lib/supabase'
import { createWrittenTestsSlice } from '../writtenTestsSlice'

// A fake Supabase that records every write in order. data: rows a read of
// that table returns.
function fake({ failUpload = false, rpcError = null, rpcData = null, data = {} } = {}) {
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
  supabase.rpc.mockImplementation((name, args) => { log.push(['rpc', name, args.p_test, ...(args.p_absent ? [args.p_absent] : [])]); return Promise.resolve({ data: rpcData, error: rpcError }) })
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
  it('sends what is uploaded in one database call, which says the round', async () => {
    const { log } = fake({ rpcData: { round: 2, sheets: 3 } })
    const r = await store().get().sendWrittenTest('wt_1')
    expect(r).toEqual({ ok: true, round: 2, sheets: 3 })
    expect(log[0]).toEqual(['rpc', 'written_test_send', 'wt_1'])
  })

  it('passes on the database refusal', async () => {
    fake({ rpcError: { message: 'no new sheet to send' } })
    expect((await store().get().sendWrittenTest('wt_1')).error).toMatch(/no new sheet/)
  })
})

describe('publishWrittenTest', () => {
  const test = { id: 'wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 5, scheme: { choices: [] }, createdBy: 't@x' }
  const row = (lwsId, decision) => ({ lwsId, position: 1, label: '1', maxMarks: 5, aiOutcome: 'scored', aiAwarded: 4, outcome: 'scored', awarded: 4, decision })
  const detail = (decision, extra = []) => ({
    sheets: [{ lwsId: 'A', name: 'Asha', absent: false, graded: true, round: 1, publishedAt: null, files: [{}] }, { lwsId: 'B', name: 'Bilal', absent: true, round: null }, ...extra],
    grades: { A: [row('A', decision)], P: [row('P', 'accepted')] }, rounds: { 1: 'graded' }, scores: {}, pageUrls: {},
  })
  const missing = [{ lwsId: 'Z', name: 'Zoya' }]

  it('refuses while a question is unreviewed, without calling the database', async () => {
    const { log } = fake()
    const s = store({ writtenTestDetail: { wt_1: detail(null) } })
    const r = await s.get().publishWrittenTest(test, { mode: 'teacher', email: 't@x', missing })
    expect(r.error).toMatch(/Asha: 1 question still to review/)
    expect(log).toEqual([])
    expect(s.get().addExam).not.toHaveBeenCalled()
  })

  it('publishes first, recording students with no sheet absent, then writes the written exam without messaging parents', async () => {
    const { log } = fake()
    const s = store({ writtenTestDetail: { wt_1: detail('accepted') } })
    const r = await s.get().publishWrittenTest(test, { mode: 'teacher', email: 't@x', missing })
    expect(r).toMatchObject({ ok: true, examId: 'exam_wt_1', absent: ['Bilal', 'Zoya'] })
    expect(log[0]).toEqual(['rpc', 'written_test_publish', 'wt_1', [{ lwsId: 'Z', name: 'Zoya' }]])
    const [exam, opts] = s.get().addExam.mock.calls[0]
    expect(exam).toMatchObject({ id: 'exam_wt_1', maxMarks: 5, questions: [], students: [expect.objectContaining({ name: 'Asha', totalMarks: 4 })] })
    expect(opts).toEqual({ syncAbsences: false })
  })

  it('publishing again after late sheets replaces the exam with every published sheet', async () => {
    fake()
    const pooja = { lwsId: 'P', name: 'Pooja', absent: false, graded: true, round: 1, publishedAt: '2026-12-27', files: [{}] }
    const existing = { id: 'exam_wt_1', createdAt: '2026-12-27T00:00:00Z', students: [] }
    const s = store({ writtenTestDetail: { wt_1: detail('accepted', [pooja]) }, exams: [existing] })
    await s.get().publishWrittenTest(test, { mode: 'teacher', email: 't@x', missing: [] })
    const [id, exam] = s.get().replaceExam.mock.calls[0]
    expect(id).toBe('exam_wt_1')
    expect(exam.students.map(x => x.name)).toEqual(['Asha', 'Pooja'])
  })

  it('recording again writes only the published sheets and calls no database function', async () => {
    const { log } = fake()
    const pooja = { lwsId: 'P', name: 'Pooja', absent: false, graded: true, round: 1, publishedAt: '2026-12-27', files: [{}] }
    const s = store({ writtenTestDetail: { wt_1: detail(null, [pooja]) } })
    const r = await s.get().publishWrittenTest(test, { mode: 'teacher', email: 't@x', rerecord: true })
    expect(r.ok).toBe(true)
    expect(log.some(l => l[0] === 'rpc')).toBe(false)
    expect(s.get().addExam.mock.calls[0][0].students.map(x => x.name)).toEqual(['Pooja'])
  })

  it('writes no result when the database refuses', async () => {
    fake({ rpcError: { message: 'PYQ Vault still has sheets from this test' } })
    const s = store({ writtenTestDetail: { wt_1: detail('accepted') } })
    const r = await s.get().publishWrittenTest(test, { mode: 'teacher', email: 't@x', missing: [] })
    expect(r.error).toMatch(/PYQ Vault still has/)
    expect(s.get().addExam).not.toHaveBeenCalled()
  })
})

describe('sendBackWrittenTest', () => {
  it('returns the new round', async () => {
    fake({ rpcData: 3 })
    expect(await store().get().sendBackWrittenTest('wt_1', 'Q4')).toEqual({ ok: true, round: 3 })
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

describe('assignWrittenTest', () => {
  it('calls the assign function with the trimmed, lowercased email, then reloads', async () => {
    const { log } = fake()
    const r = await store().get().assignWrittenTest({ id: 'wt_1', status: 'open', createdBy: 'office@x.in' }, ' Bina@X.in ')
    expect(r).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('written_test_assign', { p_test: 'wt_1', p_email: 'bina@x.in' })
    expect(log.some(([kind, table]) => kind === 'rpc' || table === 'written_tests')).toBe(true)
  })

  it('refuses a published test without calling the database', async () => {
    fake()
    const r = await store().get().assignWrittenTest({ id: 'wt_1', status: 'approved', createdBy: 'office@x.in' }, 'bina@x.in')
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/published/i)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })

  it("passes the database's refusal on", async () => {
    fake({ rpcError: { message: 'only an admin can assign a written test' } })
    const r = await store().get().assignWrittenTest({ id: 'wt_1', status: 'open', createdBy: 'office@x.in' }, 'bina@x.in')
    expect(r).toEqual({ ok: false, error: 'only an admin can assign a written test' })
  })
})

describe('setWrittenTestDriveLink', () => {
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
  it('saves the clean link', async () => {
    fake()
    const r = await store().get().setWrittenTestDriveLink('wt_1', `${link}?usp=sharing`)
    expect(r).toEqual({ ok: true, link })
    expect(supabase.rpc).toHaveBeenCalledWith('written_test_set_drive_link', { p_test: 'wt_1', p_link: link })
  })
  it('refuses a bad link without calling the database', async () => {
    fake()
    expect((await store().get().setWrittenTestDriveLink('wt_1', 'hello')).ok).toBe(false)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
  it('removes the link with null', async () => {
    fake()
    expect(await store().get().setWrittenTestDriveLink('wt_1', null)).toEqual({ ok: true, link: null })
    expect(supabase.rpc).toHaveBeenCalledWith('written_test_set_drive_link', { p_test: 'wt_1', p_link: null })
  })
  it("passes the database's refusal on", async () => {
    fake({ rpcError: { message: 'not your written test' } })
    expect(await store().get().setWrittenTestDriveLink('wt_1', link)).toEqual({ ok: false, error: 'not your written test' })
  })
})
