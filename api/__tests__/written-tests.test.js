// @vitest-environment node
//
// Written tests graded by PYQ Vault (CROSS_APP_SYNC.md section 4): six kinds in
// quiz-import.js (12/12 Hobby functions), all on VAULT_SYNC_SECRET.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClient } from '@supabase/supabase-js'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('fs', () => ({ readFileSync: vi.fn(() => { throw new Error('no .env.local') }) }))

function query(result, log) {
  const q = {}
  for (const m of ['select', 'eq', 'in', 'is', 'order', 'update']) q[m] = vi.fn((...args) => { log.push([m, ...args]); return q })
  q.maybeSingle = vi.fn(() => Promise.resolve(result))
  q.then = (ok, bad) => Promise.resolve(result).then(ok, bad)
  return q
}

function mockDb(results, { signed = [], listed = {}, rpcError = null } = {}) {
  const calls = {}
  const counters = {}
  const storage = {
    createSignedUrls: vi.fn().mockResolvedValue({ data: signed, error: null }),
    createSignedUploadUrl: vi.fn(path => Promise.resolve({ data: { token: 'tok', signedUrl: `https://up/${path}` }, error: null })),
    list: vi.fn(folder => Promise.resolve({ data: (listed[folder] ?? []).map(name => ({ name })), error: null })),
  }
  const rpc = vi.fn().mockResolvedValue({ data: null, error: rpcError })
  createClient.mockReturnValue({
    from: vi.fn(table => {
      const i = counters[table] = (counters[table] ?? -1) + 1
      const log = []
      ;(calls[table] = calls[table] || []).push(log)
      return query((results[table] || [])[i] ?? { data: null, error: null }, log)
    }),
    storage: { from: vi.fn(() => storage) },
    rpc,
  })
  return { calls, storage, rpc }
}

async function call(body, { auth = 'Bearer institute-secret' } = {}) {
  const { default: handler } = await import('../quiz-import.js')
  const req = { method: 'POST', body, headers: auth ? { authorization: auth } : {} }
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  await handler(req, res)
  return res
}
const payloadOf = res => res.json.mock.calls[0][0]
const statusOf = res => res.status.mock.calls[0][0]

const TEST = { id: 'wt_1', name: 'Unit test 2', test_date: '2026-12-20', subject: 'Maths', batch: 'NDA A', max_marks: 5, status: 'pulled',
  created_by: 't@x', paper_files: [{ path: 'wt_1/paper/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 9 }] }
const SHEETS = [
  { test_id: 'wt_1', lws_id: 'A', name: 'Asha', absent: false, files: [{ path: 'wt_1/sheets/A/01.jpg', name: 'a.jpg', type: 'image/jpeg', size: 5 }] },
  { test_id: 'wt_1', lws_id: 'C', name: 'Chetan', absent: true, files: [] },
]
const REPORT = {
  kind: 'wt-report', testId: 'wt_1',
  scheme: { questions: [{ label: '1', maxMarks: 2 }, { label: '2', maxMarks: 3 }], choices: [] },
  sheets: [{ lwsId: 'A', status: 'graded', wentWell: 'Neat.', nextSteps: 'Units.', markedPages: 1, marks: [{ page: 1, label: '2', kind: 'score', x: 80, y: 30 }],
    grades: [{ label: '1', outcome: 'scored', awarded: 2, earned: 'Right.', missing: '', cause: '', topic: '' },
             { label: '2', outcome: 'scored', awarded: 1.5, earned: 'Formula.', missing: 'Slip.', cause: 'careless', topic: '' }] }],
}

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://tracker.supabase.co')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'anon-key')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key')
  vi.stubEnv('VAULT_SYNC_SECRET', 'institute-secret')
  vi.stubEnv('QUIZ_IMPORT_SECRET', 'import-secret')
})

describe.each(['wt-queue', 'wt-pulled', 'wt-upload-urls', 'wt-report', 'wt-feedback', 'wt-feedback-ack'])('%s auth', kind => {
  it('refuses the wrong secret, touching nothing', async () => {
    mockDb({})
    const res = await call({ kind }, { auth: 'Bearer nope' })
    expect(statusOf(res)).toBe(401)
    expect(createClient).not.toHaveBeenCalled()
  })
})

describe('wt-queue', () => {
  it('lists waiting and sent-back tests with links, sheets by LWS ID', async () => {
    const { calls } = mockDb(
      { written_tests: [{ data: [{ ...TEST, status: 'waiting' }], error: null }], written_test_sheets: [{ data: SHEETS, error: null }] },
      { signed: [{ path: 'wt_1/paper/01.pdf', signedUrl: 'https://s/p' }, { path: 'wt_1/sheets/A/01.jpg', signedUrl: 'https://s/a' }] },
    )
    const res = await call({ kind: 'wt-queue' })
    expect(statusOf(res)).toBe(200)
    expect(calls.written_tests[0]).toContainEqual(['in', 'status', ['waiting', 'returned']])
    const { tests } = payloadOf(res)
    expect(tests[0].sheets).toEqual([{ lwsId: 'A', files: [expect.objectContaining({ url: 'https://s/a' })] }])
    expect(tests[0].absent).toEqual(['C'])
  })
})

describe('wt-pulled', () => {
  it('moves only a waiting or sent-back test, 404 otherwise', async () => {
    mockDb({ written_tests: [{ data: [], error: null }] })
    expect(statusOf(await call({ kind: 'wt-pulled', testId: 'wt_1' }))).toBe(404)
  })
})

describe('wt-upload-urls', () => {
  it('gives one link per marked page of a handed-in sheet', async () => {
    const { storage } = mockDb({ written_tests: [{ data: TEST, error: null }], written_test_sheets: [{ data: SHEETS, error: null }] })
    const res = await call({ kind: 'wt-upload-urls', testId: 'wt_1', pages: { A: 2 } })
    expect(statusOf(res)).toBe(200)
    expect(payloadOf(res).uploads.A.map(u => u.path)).toEqual(['wt_1/marked/A/01.jpg', 'wt_1/marked/A/02.jpg'])
    expect(storage.createSignedUploadUrl).toHaveBeenCalledWith('wt_1/marked/A/01.jpg', { upsert: true })
  })
  it('refuses a student who did not hand in, and a test not pulled', async () => {
    mockDb({ written_tests: [{ data: TEST, error: null }], written_test_sheets: [{ data: SHEETS, error: null }] })
    expect(statusOf(await call({ kind: 'wt-upload-urls', testId: 'wt_1', pages: { C: 1 } }))).toBe(400)
    mockDb({ written_tests: [{ data: { ...TEST, status: 'graded' }, error: null }] })
    expect(statusOf(await call({ kind: 'wt-upload-urls', testId: 'wt_1', pages: { A: 1 } }))).toBe(409)
  })
})

describe('wt-report', () => {
  const db = opts => mockDb({ written_tests: [{ data: TEST, error: null }], written_test_sheets: [{ data: SHEETS, error: null }] }, opts)

  it('saves a checked report whose pages are in storage, in one call', async () => {
    const { rpc } = db({ listed: { 'wt_1/marked/A': ['01.jpg'] } })
    const res = await call(REPORT)
    expect(statusOf(res)).toBe(200)
    expect(payloadOf(res)).toEqual({ ok: true, testId: 'wt_1', graded: 1, unreadable: 0 })
    expect(rpc).toHaveBeenCalledWith('written_test_save_report', expect.objectContaining({ p_test: 'wt_1' }))
  })

  it('refuses a report that fails the check, or whose pages are missing, saving nothing', async () => {
    const first = db({ listed: { 'wt_1/marked/A': [] } })
    const bad = await call({ ...REPORT, sheets: [{ ...REPORT.sheets[0], grades: REPORT.sheets[0].grades.slice(0, 1) }] })
    expect(statusOf(bad)).toBe(422)
    expect(first.rpc).not.toHaveBeenCalled()
    const { rpc } = db({ listed: { 'wt_1/marked/A': [] } })
    const missing = await call(REPORT)
    expect(statusOf(missing)).toBe(422)
    expect(payloadOf(missing).errors).toEqual(['wt_1/marked/A/01.jpg'])
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('wt-feedback', () => {
  it('returns approved tests not yet read, then marks them read', async () => {
    const approved = { ...TEST, status: 'approved', approved_at: '2026-12-28T00:00:00Z', approved_by: 't@x', scheme: {} }
    mockDb({ written_tests: [{ data: [approved], error: null }], written_test_sheets: [{ data: [], error: null }], written_test_grades: [{ data: [], error: null }] })
    const res = await call({ kind: 'wt-feedback' })
    expect(payloadOf(res).feedback[0]).toMatchObject({ testId: 'wt_1', changes: [] })
    const { calls } = mockDb({ written_tests: [{ data: [{ id: 'wt_1' }], error: null }] })
    const ack = await call({ kind: 'wt-feedback-ack', testIds: ['wt_1'] })
    expect(payloadOf(ack)).toEqual({ ok: true, acknowledged: ['wt_1'] })
    expect(calls.written_tests[0]).toContainEqual(['eq', 'status', 'approved'])
  })
})
