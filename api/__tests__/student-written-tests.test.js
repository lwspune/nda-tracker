// @vitest-environment node
//
// A student sees a written test's report only once the teacher PUBLISHED their
// sheet (2026-12-28, graded in parts): a late sheet graded after the first
// publish stays hidden until the teacher publishes again.
import { describe, it, expect, vi } from 'vitest'
import { handleStudentWrittenTests } from '../_studentWrittenTests.js'

function fakeDb(tables) {
  const log = []
  const from = vi.fn(table => {
    const calls = []
    log.push([table, calls])
    const q = {}
    for (const m of ['select', 'eq', 'in', 'not', 'is']) q[m] = vi.fn((...a) => { calls.push([m, ...a]); return q })
    q.then = (ok, bad) => Promise.resolve(tables[table] ?? { data: [], error: null }).then(ok, bad)
    return q
  })
  return { log, db: { from, storage: { from: () => ({ createSignedUrls: vi.fn().mockResolvedValue({ data: [], error: null }) }) } } }
}

describe('student written tests', () => {
  it('reads only published sheets', async () => {
    const { db, log } = fakeDb({
      students: { data: [{ canonical_name: 'Asha', lws_id: 'A', mobile: '9876543210', account_status: 'active', student_batches: [] }], error: null },
      written_test_sheets: { data: [], error: null },
    })
    const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
    await handleStudentWrittenTests(db, { mobile: '9876543210', lwsId: 'A' }, res)
    expect(res.json).toHaveBeenCalledWith({ reports: [] })
    const sheetCalls = log.find(([t]) => t === 'written_test_sheets')[1]
    expect(sheetCalls).toContainEqual(['not', 'published_at', 'is', null])
  })
})
