import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } },
}))

import { supabase } from '../../../lib/supabase'
import { createStaffRegisterSlice } from '../staffRegisterSlice'

function builder({ data = [], error = null } = {}) {
  const b = {}
  for (const m of ['select', 'eq', 'order']) b[m] = vi.fn(() => b)
  b.then = (res, rej) => Promise.resolve({ data, error }).then(res, rej)
  return b
}

function session(active = true) {
  supabase.auth.getSession.mockResolvedValue({ data: { session: active ? { user: { email: 's@lws' } } : null } })
}

const slice = createStaffRegisterSlice(() => {}, () => ({}))

beforeEach(() => {
  vi.clearAllMocks()
  supabase.from.mockReset()
  supabase.rpc.mockReset()
})

describe('loadStaffRegister', () => {
  it('reads the people and the EIS staff rows with their person link', async () => {
    session()
    const people = builder({ data: [{ id: 'p1', name: 'Om Prakash', designation: 'Manager', teacher_id: null, reports_to: null, status: 'active' }] })
    const staff = builder({ data: [{ branch: 'APJ', emp_code: 'EMP7', name: 'Mr. Om Prakash', role: 'Manager', person_id: 'p1' }] })
    supabase.from.mockImplementation(t => ({ staff_people: people, staff_members: staff })[t])

    const r = await slice.loadStaffRegister()

    expect(r).toEqual({
      ok: true,
      people: [{ id: 'p1', name: 'Om Prakash', designation: 'Manager', teacherId: null, reportsTo: null, status: 'active' }],
      staff: [{ branch: 'APJ', empCode: 'EMP7', name: 'Mr. Om Prakash', role: 'Manager', personId: 'p1' }],
    })
  })

  it('reports a failed read instead of an empty register', async () => {
    session()
    supabase.from.mockImplementation(t => (t === 'staff_members' ? builder({ error: { message: 'boom' } }) : builder()))
    const r = await slice.loadStaffRegister()
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/boom/)
  })

  it('asks for a sign-in first', async () => {
    session(false)
    expect(await slice.loadStaffRegister()).toEqual({ ok: false, error: 'Sign in first.' })
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('addStaffPerson / updateStaffPerson', () => {
  it('adds through staff_person_add with EIS rows in the database shape', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: 'new-id', error: null })
    const r = await slice.addStaffPerson({ name: ' Monika Negi ', eis: [{ branch: 'APJ', empCode: 'EMP17' }] })
    expect(r).toEqual({ ok: true, id: 'new-id' })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_person_add', {
      p_name: 'Monika Negi', p_teacher_id: null, p_eis: [{ branch: 'APJ', emp_code: 'EMP17' }],
    })
  })

  it('saves every editable field through staff_person_update', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    const r = await slice.updateStaffPerson({ id: 'p1', name: 'Amit', designation: '', reportsTo: 'p2', status: 'active' })
    expect(r).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_person_update', {
      p_id: 'p1', p_name: 'Amit', p_designation: null, p_reports_to: 'p2', p_status: 'active',
    })
  })

  it('passes the database refusal through in words', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'that would make a loop: Amit is already above Bela in the chain' } })
    const r = await slice.updateStaffPerson({ id: 'p1', name: 'Amit', designation: null, reportsTo: 'p2', status: 'active' })
    expect(r).toEqual({ ok: false, error: 'That would make a loop: Amit is already above Bela in the chain.' })
  })

  it('words a permission refusal plainly', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'only superadmin edits the staff register' } })
    const r = await slice.addStaffPerson({ name: 'X' })
    expect(r).toEqual({ ok: false, error: 'Only superadmin can change the staff register.' })
  })

  it('words an already-registered teacher plainly', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } })
    const r = await slice.addStaffPerson({ name: 'X', teacherId: 't1' })
    expect(r).toEqual({ ok: false, error: 'This teacher is already in the register. Reload the page.' })
  })
})
