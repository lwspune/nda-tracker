import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } },
}))
vi.mock('../../persist', () => ({ setStaffGrants: vi.fn(), whenSaved: vi.fn(() => Promise.resolve()) }))

import { supabase } from '../../../lib/supabase'
import { setStaffGrants, whenSaved } from '../../persist'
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
    const people = builder({ data: [{ id: 'p1', name: 'Om Prakash', designation: 'Manager', teacher_id: null, reports_to: null, status: 'active', role_id: 'office', extra_permissions: ['fees'], login_email: 'om@lwspune.com' }] })
    const staff = builder({ data: [{ branch: 'APJ', emp_code: 'EMP7', name: 'Mr. Om Prakash', role: 'Manager', person_id: 'p1' }] })
    supabase.from.mockImplementation(t => ({ staff_people: people, staff_members: staff })[t])

    const r = await slice.loadStaffRegister()

    expect(r).toEqual({
      ok: true,
      people: [{ id: 'p1', name: 'Om Prakash', designation: 'Manager', teacherId: null, reportsTo: null, status: 'active', roleId: 'office', extraPermissions: ['fees'], loginEmail: 'om@lwspune.com' }],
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

// What the signed-in staff member may do, as the database says. Kept in the
// store (session-only, never persisted) and handed to persist, which decides
// whether a timetable save may go out.
describe('loadStaffAccess', () => {
  function storeWith() {
    let state = { staffAccess: null }
    const set = patch => { state = { ...state, ...patch } }
    return { get: () => state, s: createStaffRegisterSlice(set, () => state) }
  }

  it('keeps what my_staff_access returned and hands the grants to persist', async () => {
    session()
    const access = { personId: 'p1', teacherId: 't1', name: 'Asha Bade Mam', status: 'active', permissions: ['results', 'timetable'],
      directReports: 2, teamSize: 3, members: [{ branch: 'APJ', empCode: 'EMP5' }] }
    supabase.rpc.mockResolvedValue({ data: access, error: null })
    const { get, s } = storeWith()

    expect(await s.loadStaffAccess()).toEqual(access)
    expect(supabase.rpc).toHaveBeenCalledWith('my_staff_access')
    expect(get().staffAccess).toEqual(access)
    expect(setStaffGrants).toHaveBeenLastCalledWith(['results', 'timetable'])
  })

  // An older database (or a field it left out) means no team and no EIS code.
  it('reads a missing team or code as none', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: { personId: 'p1', teacherId: null, name: 'X', status: 'active', permissions: [] }, error: null })
    const { s } = storeWith()
    expect(await s.loadStaffAccess()).toMatchObject({ directReports: 0, teamSize: 0, members: [] })
  })

  // Someone not in the register (or a read that failed) holds nothing.
  it('holds nothing when the database has no answer', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    const { get, s } = storeWith()
    expect(await s.loadStaffAccess()).toBeNull()
    expect(get().staffAccess).toBeNull()
    expect(setStaffGrants).toHaveBeenLastCalledWith([])
  })

  it('holds nothing when the read fails', async () => {
    session()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    supabase.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    const { get, s } = storeWith()
    expect(await s.loadStaffAccess()).toBeNull()
    expect(get().staffAccess).toBeNull()
    expect(setStaffGrants).toHaveBeenLastCalledWith([])
  })

  it('drops a permission the app does not know', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: { personId: 'p1', teacherId: null, name: 'X', status: 'active', permissions: ['fees', 'launchRockets'] }, error: null })
    const { get, s } = storeWith()
    await s.loadStaffAccess()
    expect(get().staffAccess.permissions).toEqual(['fees'])
  })
})

describe('roles and access (superadmin)', () => {
  it('reads the roles', async () => {
    session()
    supabase.from.mockImplementation(() => builder({ data: [{ id: 'warden', name: 'Warden', permissions: ['hostel'] }] }))
    expect(await slice.loadStaffRoles()).toEqual({ ok: true, roles: [{ id: 'warden', name: 'Warden', permissions: ['hostel'] }] })
    expect(supabase.from).toHaveBeenCalledWith('staff_roles')
  })

  it('saves a role through staff_role_save', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    expect(await slice.saveStaffRole({ id: 'lab', name: ' Lab assistant ', permissions: ['reports'] })).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_role_save', { p_id: 'lab', p_name: 'Lab assistant', p_permissions: ['reports'] })
  })

  it('deletes a role through staff_role_delete, passing a refusal through', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: '2 people still hold this role' } })
    expect(await slice.deleteStaffRole('warden')).toEqual({ ok: false, error: '2 people still hold this role.' })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_role_delete', { p_id: 'warden' })
  })

  it("sets a person's role and extras through staff_person_set_access", async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    expect(await slice.setStaffPersonAccess({ id: 'p1', roleId: '', extras: ['fees'] })).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('staff_person_set_access', { p_id: 'p1', p_role_id: null, p_extras: ['fees'] })
  })
})

// A teacher record lives in faculty_state; staff_person_add checks it is there,
// so the register row is added only after the record's save has landed.
describe('addTeacher', () => {
  function storeWith(addTimetableTeacher) {
    const state = { addTimetableTeacher }
    return createStaffRegisterSlice(() => {}, () => state)
  }

  it('saves the teacher record, waits for the save, then registers them', async () => {
    session()
    const order = []
    const addTimetableTeacher = vi.fn(() => { order.push('record'); return 't9' })
    whenSaved.mockImplementation(async () => { order.push('saved') })
    supabase.rpc.mockImplementation(async () => { order.push('register'); return { data: 'p9', error: null } })

    const r = await storeWith(addTimetableTeacher).addTeacher({ name: ' Neha Joshi ', email: 'neha@lws.in' })

    expect(r).toEqual({ ok: true, teacherId: 't9', personId: 'p9' })
    expect(addTimetableTeacher).toHaveBeenCalledWith('Neha Joshi', 'neha@lws.in')
    expect(supabase.rpc).toHaveBeenCalledWith('staff_person_add', { p_name: 'Neha Joshi', p_teacher_id: 't9', p_eis: [] })
    expect(order).toEqual(['record', 'saved', 'register'])
  })

  it('says the teacher was saved but not registered when the register refuses', async () => {
    session()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    whenSaved.mockResolvedValue()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'no teacher record t9' } })
    const r = await storeWith(vi.fn(() => 't9')).addTeacher({ name: 'Neha', email: '' })
    expect(r.ok).toBe(false)
    expect(r.teacherId).toBe('t9')
    expect(r.error).toMatch(/Not in the register yet/)
  })

  it('refuses a blank name without touching anything', async () => {
    session()
    const add = vi.fn(() => null)
    const r = await storeWith(add).addTeacher({ name: '   ' })
    expect(r).toEqual({ ok: false, error: 'Give the teacher a name.' })
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('loadMyTeam', () => {
  it('returns the people below the signed-in staff member', async () => {
    session()
    const team = [
      { id: 'p2', name: 'Navneet Sir', designation: null, teacherId: 't2', reportsTo: 'p1', direct: true, members: [] },
      { id: 'p3', name: 'Probe Clerk', designation: 'Clerk', teacherId: null, reportsTo: 'p2', direct: false, members: [{ branch: 'APJ', empCode: 'EMP9' }] },
    ]
    supabase.rpc.mockResolvedValue({ data: team, error: null })
    expect(await slice.loadMyTeam()).toEqual({ ok: true, people: team })
    expect(supabase.rpc).toHaveBeenCalledWith('my_team')
  })

  it('reads no answer as an empty team', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    expect(await slice.loadMyTeam()).toEqual({ ok: true, people: [] })
  })

  it('reports a failed read', async () => {
    session()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    supabase.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } })
    expect(await slice.loadMyTeam()).toEqual({ ok: false, error: expect.stringMatching(/boom/) })
  })

  it('refuses without a session', async () => {
    session(false)
    expect((await slice.loadMyTeam()).ok).toBe(false)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
})
