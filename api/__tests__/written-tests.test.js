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
  for (const m of ['select', 'eq', 'in', 'is', 'not', 'order', 'update', 'limit']) q[m] = vi.fn((...args) => { log.push([m, ...args]); return q })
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

const TEST = { id: 'wt_1', name: 'Unit test 2', test_date: '2026-12-20', subject: 'Maths', batch: 'NDA A', max_marks: 5, status: 'open',
  created_by: 't@x', paper_files: [{ path: 'wt_1/paper/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 9 }] }
const SHEETS = [
  { test_id: 'wt_1', lws_id: 'A', name: 'Asha', absent: false, round: 1, files: [{ path: 'wt_1/sheets/A/01.jpg', name: 'a.jpg', type: 'image/jpeg', size: 5 }] },
  { test_id: 'wt_1', lws_id: 'B', name: 'Bilal', absent: false, round: 2, files: [{ path: 'wt_1/sheets/B/01.jpg', name: 'b.jpg', type: 'image/jpeg', size: 5 }] },
  { test_id: 'wt_1', lws_id: 'C', name: 'Chetan', absent: true, round: null, files: [] },
]
const ROUND = { test_id: 'wt_1', round: 1, status: 'pulled', regrade_reason: null }
const REPORT = {
  kind: 'wt-report', testId: 'wt_1', round: 1,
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

describe.each(['wt-queue', 'wt-pulled', 'wt-upload-urls', 'wt-report', 'wt-feedback', 'wt-feedback-ack', 'wt-drive-queue', 'wt-drive-pulled'])('%s auth', kind => {
  it('refuses the wrong secret, touching nothing', async () => {
    mockDb({})
    const res = await call({ kind }, { auth: 'Bearer nope' })
    expect(statusOf(res)).toBe(401)
    expect(createClient).not.toHaveBeenCalled()
  })
})

describe('wt-queue', () => {
  it('lists each waiting round with links to its own sheets, by LWS ID', async () => {
    const { calls, storage } = mockDb(
      {
        written_test_rounds: [{ data: [{ ...ROUND, status: 'waiting' }], error: null }],
        written_tests: [{ data: [TEST], error: null }],
        written_test_sheets: [{ data: SHEETS, error: null }],
      },
      { signed: [{ path: 'wt_1/paper/01.pdf', signedUrl: 'https://s/p' }, { path: 'wt_1/sheets/A/01.jpg', signedUrl: 'https://s/a' }] },
    )
    const res = await call({ kind: 'wt-queue' })
    expect(statusOf(res)).toBe(200)
    expect(calls.written_test_rounds[0]).toContainEqual(['eq', 'status', 'waiting'])
    expect(storage.createSignedUrls.mock.calls[0][0]).toEqual(['wt_1/paper/01.pdf', 'wt_1/sheets/A/01.jpg'])
    const { tests } = payloadOf(res)
    expect(tests[0]).toMatchObject({ testId: 'wt_1', round: 1, status: 'waiting' })
    expect(tests[0].sheets).toEqual([{ lwsId: 'A', files: [expect.objectContaining({ url: 'https://s/a' })] }])
    expect(tests[0].absent).toEqual(['C'])
  })

  it('answers an empty queue without reading tests', async () => {
    const { calls } = mockDb({ written_test_rounds: [{ data: [], error: null }] })
    expect(payloadOf(await call({ kind: 'wt-queue' }))).toEqual({ ok: true, tests: [], skipped: [] })
    expect(calls.written_tests).toBeUndefined()
  })
})

describe('wt-pulled', () => {
  it('moves one waiting round to pulled', async () => {
    const { calls } = mockDb({ written_test_rounds: [{ data: [{ round: 1 }], error: null }] })
    const res = await call({ kind: 'wt-pulled', testId: 'wt_1', round: 1 })
    expect(payloadOf(res)).toEqual({ ok: true, testId: 'wt_1', round: 1 })
    expect(calls.written_test_rounds[0]).toEqual(expect.arrayContaining([['eq', 'test_id', 'wt_1'], ['eq', 'round', 1], ['eq', 'status', 'waiting']]))
  })
  it('needs the round, and 404s a round that is not waiting', async () => {
    mockDb({})
    expect(statusOf(await call({ kind: 'wt-pulled', testId: 'wt_1' }))).toBe(400)
    mockDb({ written_test_rounds: [{ data: [], error: null }] })
    expect(statusOf(await call({ kind: 'wt-pulled', testId: 'wt_1', round: 1 }))).toBe(404)
  })
})

describe('wt-upload-urls', () => {
  const db = round => mockDb({ written_tests: [{ data: TEST, error: null }], written_test_rounds: [{ data: round, error: null }], written_test_sheets: [{ data: SHEETS, error: null }] })
  it('gives one link per marked page of a sheet in this round', async () => {
    const { storage } = db(ROUND)
    const res = await call({ kind: 'wt-upload-urls', testId: 'wt_1', round: 1, pages: { A: 2 } })
    expect(statusOf(res)).toBe(200)
    expect(payloadOf(res).uploads.A.map(u => u.path)).toEqual(['wt_1/marked/A/01.jpg', 'wt_1/marked/A/02.jpg'])
    expect(storage.createSignedUploadUrl).toHaveBeenCalledWith('wt_1/marked/A/01.jpg', { upsert: true })
  })
  it('refuses a student not in this round, a round not pulled, and a missing round', async () => {
    db(ROUND)
    expect(statusOf(await call({ kind: 'wt-upload-urls', testId: 'wt_1', round: 1, pages: { B: 1 } }))).toBe(400)
    db({ ...ROUND, status: 'graded' })
    expect(statusOf(await call({ kind: 'wt-upload-urls', testId: 'wt_1', round: 1, pages: { A: 1 } }))).toBe(409)
    db(null)
    expect(statusOf(await call({ kind: 'wt-upload-urls', testId: 'wt_1', round: 9, pages: { A: 1 } }))).toBe(404)
  })
})

describe('wt-report', () => {
  const db = opts => mockDb({ written_tests: [{ data: TEST, error: null }], written_test_rounds: [{ data: ROUND, error: null }], written_test_sheets: [{ data: SHEETS, error: null }] }, opts)

  it('saves a checked report for one round whose pages are in storage, in one call', async () => {
    const { rpc } = db({ listed: { 'wt_1/marked/A': ['01.jpg'] } })
    const res = await call(REPORT)
    expect(statusOf(res)).toBe(200)
    expect(payloadOf(res)).toEqual({ ok: true, testId: 'wt_1', round: 1, graded: 1, unreadable: 0 })
    expect(rpc).toHaveBeenCalledWith('written_test_save_report', expect.objectContaining({ p_test: 'wt_1', p_round: 1, p_scheme: expect.objectContaining({ questions: expect.any(Array) }) }))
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

  it('refuses a report naming a student from another round', async () => {
    const { rpc } = db({ listed: { 'wt_1/marked/B': ['01.jpg'] } })
    const res = await call({ ...REPORT, sheets: [{ ...REPORT.sheets[0], lwsId: 'B' }] })
    expect(statusOf(res)).toBe(422)
    expect(rpc).not.toHaveBeenCalled()
  })
})

describe('wt-feedback', () => {
  it('returns approved tests not yet read, then marks them read', async () => {
    const approved = { ...TEST, status: 'approved', approved_at: '2026-12-28T00:00:00Z', published_at: '2026-12-29T00:00:00Z', approved_by: 't@x', scheme: {} }
    mockDb({ written_tests: [{ data: [approved], error: null }], written_test_sheets: [{ data: [], error: null }], written_test_grades: [{ data: [], error: null }] })
    const res = await call({ kind: 'wt-feedback' })
    expect(payloadOf(res).feedback[0]).toMatchObject({ testId: 'wt_1', publishedAt: '2026-12-29T00:00:00Z', changes: [] })
    const { calls } = mockDb({ written_tests: [{ data: [{ id: 'wt_1' }], error: null }] })
    const ack = await call({ kind: 'wt-feedback-ack', testIds: ['wt_1'] })
    expect(payloadOf(ack)).toEqual({ ok: true, acknowledged: ['wt_1'] })
    expect(calls.written_tests[0]).toContainEqual(['eq', 'status', 'approved'])
  })
})

describe('wt-drive-queue', () => {
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
  it('lists each Drive link not picked up yet, with the test it belongs to', async () => {
    const { calls } = mockDb({ written_tests: [{ data: [{ ...TEST, status: 'uploading', drive_link: link, drive_link_at: '2026-12-30T09:00:00Z' }], error: null }] })
    const res = await call({ kind: 'wt-drive-queue' })
    expect(payloadOf(res)).toEqual({ ok: true, tests: [{
      testId: 'wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 5,
      createdBy: 't@x', driveLink: link, sentAt: '2026-12-30T09:00:00Z',
    }] })
    expect(calls.written_tests[0]).toEqual(expect.arrayContaining([['not', 'drive_link', 'is', null], ['is', 'drive_pulled_at', null]]))
  })
})

describe('wt-drive-pulled', () => {
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
  it('marks the link picked up, only if it is still the same link', async () => {
    const { calls } = mockDb({ written_tests: [{ data: [{ id: 'wt_1' }], error: null }] })
    expect(payloadOf(await call({ kind: 'wt-drive-pulled', testId: 'wt_1', driveLink: link }))).toEqual({ ok: true, testId: 'wt_1' })
    expect(calls.written_tests[0]).toEqual(expect.arrayContaining([['eq', 'id', 'wt_1'], ['eq', 'drive_link', link], ['is', 'drive_pulled_at', null]]))
  })
  it('needs both fields, and 404s a link that has changed', async () => {
    mockDb({})
    expect(statusOf(await call({ kind: 'wt-drive-pulled', testId: 'wt_1' }))).toBe(400)
    mockDb({ written_tests: [{ data: [], error: null }] })
    expect(statusOf(await call({ kind: 'wt-drive-pulled', testId: 'wt_1', driveLink: link }))).toBe(404)
  })
})
