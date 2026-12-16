// @vitest-environment node
//
// The current-families feed for GoPost (the marketing app). GoPost's WhatsApp inbox gets messages from students and
// parents on the number that sends attendance, which nobody reads; it answers listed numbers with "please call the
// office" and never counts them as leads. This feed is how GoPost learns who they are: every current student's own
// mobile and their parents' mobiles, as 91 + 10 digits, with nothing else (no names, batches, marks or fees).
//
// "Current" is the WhatsApp send gate's rule (isBlockedStatus): Block / Quit / Inactive are left out, a blank status
// counts as active. These are exactly the families the attendance number messages.
//
// Lives inside quiz-import.js behind `kind: 'families'` (12/12 Hobby functions), with its own shared secret
// (GOPOST_FAMILIES_SECRET), so the PYQ Vault secrets can't read it and this one can't push papers.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { familyNumbers } from '../_families.js'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('fs', () => ({ readFileSync: vi.fn(() => { throw new Error('no .env.local') }) }))

// Made-up numbers only.
const student = (over = {}) => ({ mobile: '9876500001', parent_mobiles: ['9876500002'], account_status: 'Active', ...over })

describe('familyNumbers', () => {
  it('lists each current student and their parents as 91 + 10 digits, marked student or parent', () => {
    const r = familyNumbers([student(), student({ mobile: '98765 00003', parent_mobiles: ['+91 98765-00004', '09876500005'] })])
    expect(r.numbers).toEqual([
      { phone: '919876500001', role: 'student' },
      { phone: '919876500002', role: 'parent' },
      { phone: '919876500003', role: 'student' },
      { phone: '919876500004', role: 'parent' },
      { phone: '919876500005', role: 'parent' },
    ])
    expect(r.students).toBe(2)
  })

  it('leaves out Block, Quit and Inactive students; a blank status counts as current (the send gate)', () => {
    const r = familyNumbers([
      student({ account_status: 'Quit' }),
      student({ mobile: '9876500011', parent_mobiles: [], account_status: 'Block' }),
      student({ mobile: '9876500012', parent_mobiles: [], account_status: ' Inactive ' }),
      student({ mobile: '9876500013', parent_mobiles: [], account_status: '' }),
      student({ mobile: '9876500014', parent_mobiles: [], account_status: null }),
    ])
    expect(r.numbers.map(n => n.phone)).toEqual(['919876500013', '919876500014'])
    expect(r.students).toBe(2)
  })

  it('lists a number once: siblings share a parent, and a student number also given as a parent stays "student"', () => {
    const r = familyNumbers([
      student({ mobile: '9876500021', parent_mobiles: ['9876500020'] }),
      student({ mobile: '9876500022', parent_mobiles: ['9876500020', '9876500021'] }),
    ])
    expect(r.numbers).toEqual([
      { phone: '919876500020', role: 'parent' },
      { phone: '919876500021', role: 'student' },
      { phone: '919876500022', role: 'student' },
    ])
  })

  it('skips blanks and numbers that are not 10-digit mobiles, and counts what it could not read', () => {
    const r = familyNumbers([student({ mobile: '', parent_mobiles: ['12345', '', null, 'n/a'] }), student({ mobile: '9876500031', parent_mobiles: null })])
    expect(r.numbers).toEqual([{ phone: '919876500031', role: 'student' }])
    expect(r.unreadable).toBe(2)
  })
})

/** students rows served 1,000 at a time, like Supabase; `error` fails the read. */
function mockDb({ rows = [], error = null } = {}) {
  const ranges = []
  createClient.mockReturnValue({
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        order: vi.fn(() => ({
          range: vi.fn(async (from, to) => {
            ranges.push([from, to])
            return error ? { data: null, error } : { data: rows.slice(from, to + 1), error: null }
          }),
        })),
      })),
    })),
  })
  return { ranges }
}

async function call(b, { auth = 'Bearer families-secret' } = {}) {
  const { default: handler } = await import('../quiz-import.js')
  const req = { method: 'POST', body: b, headers: auth ? { authorization: auth } : {} }
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn() }
  await handler(req, res)
  return res
}
const payloadOf = (res) => res.json.mock.calls[0][0]

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  vi.stubEnv('VITE_SUPABASE_URL', 'https://tracker.supabase.co')
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-key')
  vi.stubEnv('GOPOST_FAMILIES_SECRET', 'families-secret')
  vi.stubEnv('VAULT_SYNC_SECRET', 'institute-secret')
  vi.stubEnv('QUIZ_IMPORT_SECRET', 'import-secret')
})

describe("quiz-import kind:'families'", () => {
  it('answers the numbers to the right secret', async () => {
    mockDb({ rows: [student()] })
    const res = await call({ kind: 'families' })
    expect(res.status).toHaveBeenCalledWith(200)
    expect(payloadOf(res)).toEqual({
      ok: true,
      numbers: [{ phone: '919876500001', role: 'student' }, { phone: '919876500002', role: 'parent' }],
      students: 1,
      unreadable: 0,
    })
  })

  it('refuses a missing or wrong secret, and the other apps\' secrets, before reading anything', async () => {
    for (const auth of [null, 'Bearer nope', 'Bearer institute-secret', 'Bearer import-secret', 'Bearer ']) {
      mockDb({ rows: [student()] })
      const res = await call({ kind: 'families' }, { auth })
      expect(res.status).toHaveBeenCalledWith(401)
      expect(createClient).not.toHaveBeenCalled()
    }
  })

  it('is switched off (500) until GOPOST_FAMILIES_SECRET is set', async () => {
    vi.stubEnv('GOPOST_FAMILIES_SECRET', '')
    mockDb({ rows: [student()] })
    const res = await call({ kind: 'families' }, { auth: 'Bearer ' })
    expect(res.status).toHaveBeenCalledWith(500)
    expect(createClient).not.toHaveBeenCalled()
  })

  it('reads every page, past the 1,000-row cap', async () => {
    const rows = Array.from({ length: 2345 }, (_, i) => student({ mobile: `98${String(i).padStart(8, '0')}`, parent_mobiles: [] }))
    const { ranges } = mockDb({ rows })
    const res = await call({ kind: 'families' })
    expect(ranges).toEqual([[0, 999], [1000, 1999], [2000, 2999]])
    expect(payloadOf(res).numbers).toHaveLength(2345)
  })

  it('fails closed on a read error: no partial list', async () => {
    mockDb({ error: { message: 'boom' } })
    const res = await call({ kind: 'families' })
    expect(res.status).toHaveBeenCalledWith(500)
    expect(payloadOf(res)).toEqual({ ok: false, error: 'Could not read the students' })
  })
})
