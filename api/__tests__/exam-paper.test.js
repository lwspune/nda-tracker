// @vitest-environment node
//
// Question papers attached to MCQ exams, read by PYQ Vault (CROSS_APP_SYNC.md
// section 3). Three kinds inside quiz-import.js (12/12 Hobby functions), all on
// VAULT_SYNC_SECRET like the paper push:
//   qp-queue  — the vault asks for waiting papers; gets exam facts + short links
//   qp-pulled — the vault says it has its own copy
//   qp-tags   — the vault sends the tags; merged onto the exam, students untouched
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClient } from '@supabase/supabase-js'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('fs', () => ({ readFileSync: vi.fn(() => { throw new Error('no .env.local') }) }))

// A chainable query that records every call and resolves to `result`.
function query(result, log) {
  const q = {}
  for (const m of ['select', 'eq', 'in', 'order', 'update', 'upsert', 'neq']) {
    q[m] = vi.fn((...args) => { log.push([m, ...args]); return q })
  }
  q.maybeSingle = vi.fn(() => Promise.resolve(result))
  q.then = (ok, bad) => Promise.resolve(result).then(ok, bad)
  return q
}

/** results: { [table]: [result for 1st from(table), result for 2nd, …] } */
function mockDb(results, signed = []) {
  const calls = {}
  const counters = {}
  const createSignedUrls = vi.fn().mockResolvedValue({ data: signed, error: null })
  createClient.mockReturnValue({
    from: vi.fn((table) => {
      const i = counters[table] = (counters[table] ?? -1) + 1
      calls[table] = calls[table] || []
      const log = []
      calls[table].push(log)
      const r = (results[table] || [])[i] ?? { data: null, error: null }
      return query(r, log)
    }),
    storage: { from: vi.fn(() => ({ createSignedUrls })) },
  })
  return { calls, createSignedUrls }
}

async function call(body, { auth = 'Bearer institute-secret' } = {}) {
  const { default: handler } = await import('../quiz-import.js')
  const req = { method: 'POST', body, headers: auth ? { authorization: auth } : {} }
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  await handler(req, res)
  return res
}
const payloadOf = (res) => res.json.mock.calls[0][0]
const statusOf = (res) => res.status.mock.calls[0][0]

const REQUEST = {
  exam_id: 'exam_1', bank_exam: 'nda', status: 'waiting', uploaded_by: 'admin@x',
  files: [{ path: 'exam_1/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 10 }],
  created_at: '2026-12-27T10:00:00Z',
}
const EXAM = {
  id: 'exam_1', name: 'Maths Test 4', date: '2026-12-20', subject: 'Maths',
  marking: { correct: 4, wrong: -1 },
  questions: [
    { q: 1, chapter: 'Logarithms', subtopic: 'General', question: null, answer: 'A' },
    { q: 2, chapter: 'Logarithms', subtopic: 'General', question: null, answer: 'C' },
  ],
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

describe.each(['qp-queue', 'qp-pulled', 'qp-tags'])('%s auth', (kind) => {
  it('refuses no secret and the wrong secret, touching nothing', async () => {
    mockDb({})
    for (const auth of [null, 'Bearer import-secret']) {
      const res = await call({ kind, examId: 'exam_1' }, { auth })
      expect(statusOf(res)).toBe(401)
    }
    expect(createClient).not.toHaveBeenCalled()
  })
})

describe('qp-queue', () => {
  it('returns each waiting paper with exam facts, the stored key and short links', async () => {
    const { createSignedUrls } = mockDb(
      { exam_paper_requests: [{ data: [REQUEST], error: null }], exams: [{ data: [EXAM], error: null }] },
      [{ path: 'exam_1/01.pdf', signedUrl: 'https://signed/01', error: null }],
    )
    const res = await call({ kind: 'qp-queue' })
    expect(statusOf(res)).toBe(200)
    const p = payloadOf(res)
    expect(p.papers).toHaveLength(1)
    expect(p.papers[0]).toMatchObject({
      examId: 'exam_1', name: 'Maths Test 4', date: '2026-12-20', subject: 'Maths',
      bankExam: 'nda', questionCount: 2, marking: { correct: 4, wrong: -1 },
      answerKey: { 1: 'A', 2: 'C' }, uploadedBy: 'admin@x',
      files: [{ name: 'qp.pdf', type: 'application/pdf', size: 10, url: 'https://signed/01' }],
    })
    expect(createSignedUrls).toHaveBeenCalledWith(['exam_1/01.pdf'], 600)
  })

  it('skips a request whose exam is gone or has no questions, and says why', async () => {
    mockDb(
      {
        exam_paper_requests: [{ data: [REQUEST, { ...REQUEST, exam_id: 'exam_2' }], error: null }],
        exams: [{ data: [{ ...EXAM, id: 'exam_2', questions: [] }], error: null }],
      },
      [],
    )
    const p = payloadOf(await call({ kind: 'qp-queue' }))
    expect(p.papers).toEqual([])
    expect(p.skipped.map(s => s.examId).sort()).toEqual(['exam_1', 'exam_2'])
  })

  it('fails loudly on a read error rather than answering an empty queue', async () => {
    mockDb({ exam_paper_requests: [{ data: null, error: { message: 'boom' } }] })
    const res = await call({ kind: 'qp-queue' })
    expect(statusOf(res)).toBe(500)
  })
})

describe('qp-pulled', () => {
  it('moves a waiting request to pulled', async () => {
    const { calls } = mockDb({ exam_paper_requests: [{ data: [{ exam_id: 'exam_1' }], error: null }] })
    const res = await call({ kind: 'qp-pulled', examId: 'exam_1', vaultPaperId: 'p-1' })
    expect(statusOf(res)).toBe(200)
    const log = calls.exam_paper_requests[0]
    const upd = log.find(c => c[0] === 'update')[1]
    expect(upd).toMatchObject({ status: 'pulled', vault_paper_id: 'p-1' })
    expect(log).toContainEqual(['eq', 'status', 'waiting'])
  })

  it('answers 404 when no waiting request matched', async () => {
    mockDb({ exam_paper_requests: [{ data: [], error: null }] })
    const res = await call({ kind: 'qp-pulled', examId: 'exam_9' })
    expect(statusOf(res)).toBe(404)
  })
})

describe('qp-tags', () => {
  const tags = [
    { q: 1, chapter: 'Matrices & Determinants', subtopic: 'Determinants', question: 'stem 1', answer: 'A', questionId: 'v1' },
    { q: 2, chapter: 'Functions', subtopic: 'Domain', question: 'stem 2', answer: 'B', questionId: 'v2' },
  ]

  it('merges the tags onto the exam, keeps the stored answer and reports the mismatch', async () => {
    const { calls } = mockDb({
      exam_paper_requests: [{ data: { ...REQUEST, status: 'pulled' }, error: null }, { error: null }],
      exams: [{ data: EXAM, error: null }, { error: null }],
    })
    const res = await call({ kind: 'qp-tags', examId: 'exam_1', vaultPaperId: 'p-1', questions: tags })
    expect(statusOf(res)).toBe(200)
    expect(payloadOf(res)).toMatchObject({ ok: true, firstSend: true, mismatches: [{ q: 2, tracker: 'C', vault: 'B' }] })

    const examUpdate = calls.exams[1].find(c => c[0] === 'update')[1]
    expect(examUpdate.questions[0]).toMatchObject({ chapter: 'Matrices & Determinants', question: 'stem 1', questionId: 'v1' })
    expect(examUpdate.questions[1].answer).toBe('C')
    // Only `questions` (and the stamp) is written: never students or marks.
    expect(Object.keys(examUpdate).sort()).toEqual(['questions', 'updated_at'])

    const reqUpdate = calls.exam_paper_requests[1].find(c => c[0] === 'update')[1]
    expect(reqUpdate).toMatchObject({ status: 'tagged', vault_paper_id: 'p-1', mismatches: [{ q: 2, tracker: 'C', vault: 'B' }] })
  })

  it('never touches exam_results', async () => {
    const db = mockDb({
      exam_paper_requests: [{ data: REQUEST, error: null }, { error: null }],
      exams: [{ data: EXAM, error: null }, { error: null }],
    })
    await call({ kind: 'qp-tags', examId: 'exam_1', questions: tags })
    expect(db.calls.exam_results).toBeUndefined()
  })

  it('a re-send after tagging only fills what is empty', async () => {
    const tagged = { ...EXAM, questions: EXAM.questions.map(q => ({ ...q, chapter: 'Kept', subtopic: 'Kept' })) }
    const { calls } = mockDb({
      exam_paper_requests: [{ data: { ...REQUEST, status: 'tagged' }, error: null }, { error: null }],
      exams: [{ data: tagged, error: null }, { error: null }],
    })
    const res = await call({ kind: 'qp-tags', examId: 'exam_1', questions: tags })
    expect(payloadOf(res).firstSend).toBe(false)
    const examUpdate = calls.exams[1].find(c => c[0] === 'update')[1]
    expect(examUpdate.questions[0].chapter).toBe('Kept')
  })

  it('refuses a count that does not match, writing nothing', async () => {
    const { calls } = mockDb({
      exam_paper_requests: [{ data: REQUEST, error: null }],
      exams: [{ data: EXAM, error: null }],
    })
    const res = await call({ kind: 'qp-tags', examId: 'exam_1', questions: [tags[0]] })
    expect(statusOf(res)).toBe(409)
    expect(payloadOf(res).code).toBe('count_mismatch')
    expect(calls.exams).toHaveLength(1)
    expect(calls.exam_paper_requests).toHaveLength(1)
  })

  it('refuses an exam that never asked for its paper to be read', async () => {
    mockDb({ exam_paper_requests: [{ data: null, error: null }] })
    const res = await call({ kind: 'qp-tags', examId: 'exam_1', questions: tags })
    expect(statusOf(res)).toBe(404)
  })

  it('refuses a missing examId or empty questions', async () => {
    mockDb({})
    expect(statusOf(await call({ kind: 'qp-tags', questions: tags }))).toBe(400)
    expect(statusOf(await call({ kind: 'qp-tags', examId: 'exam_1', questions: [] }))).toBe(400)
  })
})
