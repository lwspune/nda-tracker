import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: {
    from: vi.fn(),
    rpc: vi.fn(),
    auth: { getSession: vi.fn() },
  },
}))

import { supabase } from '../../../lib/supabase'
import { createStudentSlice } from '../studentSlice'

function makeStore() {
  let state = { studentProfiles: {}, studentList: [] }
  let slice
  const get = () => ({
    ...state,
    _save: () => {},
    ...Object.fromEntries(Object.entries(slice ?? {}).filter(([, v]) => typeof v === 'function')),
  })
  const set = fn => { state = { ...state, ...(typeof fn === 'function' ? fn(state) : fn) } }
  slice = createStudentSlice(set, get)
  return { slice, getState: () => state }
}

// What checkNewStudent hands over.
const RECORD = {
  canonical_name: 'Aarav Kulkarni',
  mobile: '9876543210',
  parent_mobiles: ['9822011111'],
  branch: 'LWS Pune',
  batches: ['12th_A'],
  registration_date: '2026-11-23',
  eis_reg_no: '',
  dob: '',
  gender: '',
  residential: true,
  account_status: 'Active',
  coming_status: 'Coming',
  name_variants: ['Aarav Kulkarni'],
  match_signatures: ['aarav kulkarni', '9876543210'],
}

// students select → the reloaded roster (students + their batches).
function stubRosterRead(rows) {
  supabase.from.mockReturnValue({
    select: vi.fn(() => Promise.resolve({ data: rows, error: null })),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('addStudent — online (Supabase session)', () => {
  beforeEach(() => {
    supabase.auth.getSession.mockResolvedValue({ data: { session: { user: {} } } })
  })

  it('saves through the add_student database function, never a client-minted id', async () => {
    supabase.rpc.mockResolvedValue({ data: 'LWS-578', error: null })
    stubRosterRead([])
    const { slice } = makeStore()

    await slice.addStudent(RECORD)

    expect(supabase.rpc).toHaveBeenCalledWith('add_student', { p_student: RECORD })
    expect(supabase.rpc.mock.calls[0][1].p_student).not.toHaveProperty('lws_id')
  })

  it('returns the new id and reloads the roster so the student shows at once', async () => {
    supabase.rpc.mockResolvedValue({ data: 'LWS-578', error: null })
    stubRosterRead([{
      ...RECORD, lws_id: 'LWS-578', student_batches: [{ batch_name: '12th_A' }],
    }])
    const { slice, getState } = makeStore()

    const res = await slice.addStudent(RECORD)

    expect(res).toEqual({ ok: true, lwsId: 'LWS-578' })
    expect(getState().studentList.map(s => s.lws_id)).toEqual(['LWS-578'])
    expect(getState().studentProfiles['Aarav Kulkarni'].batches).toEqual(['12th_A'])
  })

  it('a refusal comes back as an error to show, not swallowed', async () => {
    const err = { code: '23505', message: 'EIS 261001001 already belongs to Rohan Deshmukh (LWS-100).' }
    supabase.rpc.mockResolvedValue({ data: null, error: err })
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { slice } = makeStore()

    const res = await slice.addStudent(RECORD)

    expect(res).toEqual({ ok: false, error: err.message })
    expect(supabase.from).not.toHaveBeenCalled()
    expect(spy).toHaveBeenCalled()
  })

  it('a thrown network error is also returned', async () => {
    supabase.rpc.mockRejectedValue(new Error('Failed to fetch'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { slice } = makeStore()

    const res = await slice.addStudent(RECORD)

    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/Failed to fetch/)
  })
})

describe('addStudent — local dev (students_db.json)', () => {
  beforeEach(() => {
    supabase.auth.getSession.mockResolvedValue({ data: { session: null } })
  })

  function stubDevDb(students) {
    const posts = []
    vi.stubGlobal('fetch', vi.fn((_url, opts) => {
      if (opts?.method === 'POST') {
        posts.push(JSON.parse(opts.body))
        return Promise.resolve({ ok: true })
      }
      return Promise.resolve({ json: () => Promise.resolve({ students }) })
    }))
    return posts
  }

  it('appends the student with the next LWS id and writes the file', async () => {
    const posts = stubDevDb([{ lws_id: 'LWS-577', canonical_name: 'Someone', eis_reg_no: '1' }])
    const { slice, getState } = makeStore()

    const res = await slice.addStudent(RECORD)

    expect(res).toEqual({ ok: true, lwsId: 'LWS-578' })
    expect(posts).toHaveLength(1)
    const saved = posts[0].students.find(s => s.lws_id === 'LWS-578')
    expect(saved).toMatchObject({ canonical_name: 'Aarav Kulkarni', batches: ['12th_A'] })
    expect(getState().studentProfiles['Aarav Kulkarni'].lwsId).toBe('LWS-578')
  })

  it('refuses an EIS number already in the file, like the database does', async () => {
    const posts = stubDevDb([{ lws_id: 'LWS-100', canonical_name: 'Rohan Deshmukh', eis_reg_no: '261001001' }])
    const { slice } = makeStore()

    const res = await slice.addStudent({ ...RECORD, eis_reg_no: '261001001' })

    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/Rohan Deshmukh/)
    expect(posts).toHaveLength(0)
  })
})

describe('addStudent — no record', () => {
  it('does nothing when the form did not produce a record', async () => {
    const { slice } = makeStore()
    const res = await slice.addStudent(null)
    expect(res.ok).toBe(false)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
})
