import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn(), rpc: vi.fn(), auth: { getSession: vi.fn() } },
}))

import { supabase } from '../../../lib/supabase'
import { createTeacherAttendanceSlice } from '../teacherAttendanceSlice'

// A chainable query builder; each table gets its own so the three reads of a
// month can answer differently.
function builder({ data = [], error = null } = {}) {
  const b = {}
  for (const m of ['select', 'eq', 'lte', 'gte', 'order', 'in']) b[m] = vi.fn(() => b)
  b.then = (res, rej) => Promise.resolve({ data, error }).then(res, rej)
  return b
}

function session(active = true) {
  supabase.auth.getSession.mockResolvedValue({
    data: { session: active ? { user: { email: 't@lws' } } : null },
  })
}

const slice = createTeacherAttendanceSlice(() => {}, () => ({}))

beforeEach(() => {
  vi.clearAllMocks()
  supabase.from.mockReset()
  supabase.rpc.mockReset()
})

describe('loadTeacherMonth', () => {
  it('reads attendance, pulls and leave for the teacher and range', async () => {
    session()
    const att = builder({ data: [{ date: '2026-11-30', branch: 'LWS Pune', in_time: '10:37:00', out_time: '17:25:00', punches: ['10:37:00', '17:25:00'] }] })
    const pulls = builder({ data: [{ branch: 'LWS Pune', from_date: '2026-11-01', to_date: '2026-11-30', pulled_at: '2026-12-01T05:00:00Z' }] })
    const leaves = builder({ data: [{ id: 'l1', from_date: '2026-11-10', to_date: '2026-11-11', reason: 'Fever', status: 'approved', applied_at: 'x', decided_by: 's', decided_at: 'y', decision_note: null }] })
    supabase.from.mockImplementation(t => ({ teacher_attendance: att, teacher_attendance_pulls: pulls, teacher_leaves: leaves })[t])

    const r = await slice.loadTeacherMonth({ teacherId: 't1', from: '2026-11-01', to: '2026-11-30' })

    expect(r.ok).toBe(true)
    expect(r.attendance).toEqual([{ date: '2026-11-30', branch: 'LWS Pune', inTime: '10:37', outTime: '17:25', punches: ['10:37', '17:25'] }])
    expect(r.pulls).toEqual([{ branch: 'LWS Pune', fromDate: '2026-11-01', toDate: '2026-11-30', pulledAt: '2026-12-01T05:00:00Z' }])
    expect(r.leaves[0]).toMatchObject({ id: 'l1', fromDate: '2026-11-10', toDate: '2026-11-11', status: 'approved', reason: 'Fever' })

    expect(att.eq).toHaveBeenCalledWith('teacher_id', 't1')
    expect(att.gte).toHaveBeenCalledWith('date', '2026-11-01')
    expect(att.lte).toHaveBeenCalledWith('date', '2026-11-30')
    // Ranges that merely overlap the month count.
    expect(pulls.lte).toHaveBeenCalledWith('from_date', '2026-11-30')
    expect(pulls.gte).toHaveBeenCalledWith('to_date', '2026-11-01')
    // Leave runs from the month's start onward, so a request for next week
    // is visible while the teacher is still looking at this month.
    expect(leaves.gte).toHaveBeenCalledWith('to_date', '2026-11-01')
    expect(leaves.lte).not.toHaveBeenCalled()
  })

  it('keeps an in-only day in-only', async () => {
    session()
    const att = builder({ data: [{ date: '2026-11-25', branch: 'LWS Pune', in_time: '10:41:00', out_time: null, punches: ['10:41:00'] }] })
    supabase.from.mockImplementation(t => (t === 'teacher_attendance' ? att : builder()))
    const r = await slice.loadTeacherMonth({ teacherId: 't1', from: '2026-11-01', to: '2026-11-30' })
    expect(r.attendance[0]).toMatchObject({ inTime: '10:41', outTime: null })
  })

  it('reports a failed read instead of returning an empty month', async () => {
    session()
    supabase.from.mockImplementation(t => (t === 'teacher_attendance_pulls' ? builder({ error: { message: 'boom' } }) : builder()))
    const r = await slice.loadTeacherMonth({ teacherId: 't1', from: '2026-11-01', to: '2026-11-30' })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/boom/) })
  })

  it('refuses without a session or a teacher', async () => {
    session(false)
    expect((await slice.loadTeacherMonth({ teacherId: 't1', from: 'a', to: 'b' })).ok).toBe(false)
    session()
    expect((await slice.loadTeacherMonth({ teacherId: '', from: 'a', to: 'b' })).ok).toBe(false)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('loadPendingTeacherLeaves', () => {
  it('returns every pending request, oldest first', async () => {
    session()
    const b = builder({ data: [{ id: 'l1', teacher_id: 't1', from_date: '2026-12-10', to_date: '2026-12-10', reason: 'x', status: 'pending' }] })
    supabase.from.mockReturnValue(b)
    const r = await slice.loadPendingTeacherLeaves()
    expect(r).toEqual({ ok: true, leaves: [expect.objectContaining({ id: 'l1', teacherId: 't1', status: 'pending' })] })
    expect(b.eq).toHaveBeenCalledWith('status', 'pending')
    expect(b.order).toHaveBeenCalledWith('applied_at', { ascending: true })
  })

  it('carries the person a request belongs to, teacher or not', async () => {
    session()
    supabase.from.mockReturnValue(builder({ data: [
      { id: 'l1', person_id: 'p1', teacher_id: 't1', from_date: '2026-12-10', to_date: '2026-12-10', reason: 'x', status: 'pending' },
      { id: 'l2', person_id: 'p2', teacher_id: null, from_date: '2026-12-11', to_date: '2026-12-11', reason: 'y', status: 'pending' },
    ] }))
    const r = await slice.loadPendingTeacherLeaves()
    expect(r.leaves.map(l => [l.personId, l.teacherId])).toEqual([['p1', 't1'], ['p2', null]])
  })
})

describe('leave actions go through the database functions', () => {
  it('applies', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: 'new-id', error: null })
    const r = await slice.applyTeacherLeave({ fromDate: '2026-12-10', toDate: '2026-12-11', reason: '  Family function ' })
    expect(supabase.rpc).toHaveBeenCalledWith('teacher_leave_apply', { p_from: '2026-12-10', p_to: '2026-12-11', p_reason: 'Family function' })
    expect(r).toEqual({ ok: true, id: 'new-id' })
  })

  it('words an overlap for the teacher', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '23P01', message: 'this overlaps leave you have already applied for' } })
    const r = await slice.applyTeacherLeave({ fromDate: '2026-12-10', toDate: '2026-12-11', reason: 'x y z' })
    expect(r).toEqual({ ok: false, error: 'This overlaps leave you have already applied for.' })
  })

  it('passes the database wording through for a rule it broke', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: { code: '22023', message: 'leave can start at most 7 days ago' } })
    const r = await slice.applyTeacherLeave({ fromDate: '2026-11-01', toDate: '2026-11-01', reason: 'x y z' })
    expect(r).toEqual({ ok: false, error: 'Leave can start at most 7 days ago.' })
  })

  it('cancels', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    expect(await slice.cancelTeacherLeave('l1')).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('teacher_leave_cancel', { p_id: 'l1' })
  })

  it('decides', async () => {
    session()
    supabase.rpc.mockResolvedValue({ data: null, error: null })
    expect(await slice.decideTeacherLeave('l1', false, 'Exam week')).toEqual({ ok: true })
    expect(supabase.rpc).toHaveBeenCalledWith('teacher_leave_decide', { p_id: 'l1', p_approve: false, p_note: 'Exam week' })
  })

  it('refuses without a session', async () => {
    session(false)
    expect((await slice.cancelTeacherLeave('l1')).ok).toBe(false)
    expect(supabase.rpc).not.toHaveBeenCalled()
  })
})

describe('loadStaffList', () => {
  it('reads every staff member, by branch then name', async () => {
    session()
    const members = builder({ data: [{ branch: 'LWS Pune', emp_code: 'EMP40', name: 'Asha Rao', role: 'Marketing' }] })
    supabase.from.mockImplementation(t => (t === 'staff_members' ? members : builder()))
    const r = await slice.loadStaffList()
    expect(r).toEqual({ ok: true, staff: [{ branch: 'LWS Pune', empCode: 'EMP40', name: 'Asha Rao', role: 'Marketing' }] })
    expect(members.order).toHaveBeenCalledWith('branch')
    expect(members.order).toHaveBeenCalledWith('name')
  })

  it('reports a failed read', async () => {
    session()
    supabase.from.mockImplementation(() => builder({ error: { message: 'denied' } }))
    expect(await slice.loadStaffList()).toEqual({ ok: false, error: expect.stringMatching(/denied/) })
  })

  it('asks for a sign-in first', async () => {
    session(false)
    expect((await slice.loadStaffList()).ok).toBe(false)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})

describe('loadStaffMonth', () => {
  it('reads one staff member\'s days and pulls for the range, with no leave', async () => {
    session()
    const att = builder({ data: [{ date: '2026-12-18', branch: 'LWS Pune', in_time: '09:58:00', out_time: '18:02:00', punches: ['09:58:00', '18:02:00'] }] })
    const pulls = builder({ data: [{ branch: 'LWS Pune', from_date: '2026-12-01', to_date: '2026-12-19', pulled_at: '2026-12-19T12:00:00Z' }] })
    supabase.from.mockImplementation(t => ({ staff_attendance: att, staff_attendance_pulls: pulls })[t])

    const r = await slice.loadStaffMonth({ members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], from: '2026-12-01', to: '2026-12-31' })

    expect(r).toEqual({
      ok: true,
      attendance: [{ date: '2026-12-18', branch: 'LWS Pune', inTime: '09:58', outTime: '18:02', punches: ['09:58', '18:02'] }],
      pulls: [{ branch: 'LWS Pune', fromDate: '2026-12-01', toDate: '2026-12-19', pulledAt: '2026-12-19T12:00:00Z' }],
      leaves: [],
    })
    for (const b of [att, pulls]) {
      expect(b.eq).toHaveBeenCalledWith('branch', 'LWS Pune')
      expect(b.eq).toHaveBeenCalledWith('emp_code', 'EMP40')
    }
    expect(att.gte).toHaveBeenCalledWith('date', '2026-12-01')
    expect(pulls.lte).toHaveBeenCalledWith('from_date', '2026-12-31')
  })

  it('reads one person on both branches as one month, each branch under its own code', async () => {
    session()
    const reads = []
    supabase.from.mockImplementation(t => {
      const b = builder({ data: t === 'staff_attendance'
        ? [{ date: '2026-12-18', branch: 'X', in_time: '09:00:00', out_time: '17:00:00', punches: ['09:00:00', '17:00:00'] }]
        : [{ branch: 'X', from_date: '2026-12-01', to_date: '2026-12-19', pulled_at: '2026-12-19T12:00:00Z' }] })
      reads.push({ t, b })
      return b
    })

    const r = await slice.loadStaffMonth({
      members: [{ branch: 'APJ', empCode: 'EMP16' }, { branch: 'LWS Pune', empCode: 'EMP32' }],
      from: '2026-12-01', to: '2026-12-31',
    })

    expect(r.ok).toBe(true)
    expect(r.attendance).toHaveLength(2)
    expect(r.pulls).toHaveLength(2)
    const asked = reads.map(({ t, b }) => [t, b.eq.mock.calls.map(c => c.join('=')).join(',')])
    expect(asked).toEqual(expect.arrayContaining([
      ['staff_attendance', 'branch=APJ,emp_code=EMP16'],
      ['staff_attendance', 'branch=LWS Pune,emp_code=EMP32'],
      ['staff_attendance_pulls', 'branch=APJ,emp_code=EMP16'],
      ['staff_attendance_pulls', 'branch=LWS Pune,emp_code=EMP32'],
    ]))
  })

  it('reports a failed read instead of returning an empty month', async () => {
    session()
    supabase.from.mockImplementation(t => (t === 'staff_attendance_pulls' ? builder({ error: { message: 'boom' } }) : builder()))
    const r = await slice.loadStaffMonth({ members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], from: '2026-12-01', to: '2026-12-31' })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/boom/) })
  })

  it('reads the person\'s leave when given their person id', async () => {
    session()
    const leaves = builder({ data: [{ id: 'l9', person_id: 'p7', teacher_id: null, from_date: '2026-12-20', to_date: '2026-12-21', reason: 'Wedding', status: 'pending', applied_at: 'x' }] })
    supabase.from.mockImplementation(t => (t === 'teacher_leaves' ? leaves : builder()))
    const r = await slice.loadStaffMonth({ members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], personId: 'p7', from: '2026-12-01', to: '2026-12-31' })
    expect(r.ok).toBe(true)
    expect(r.leaves).toEqual([expect.objectContaining({ id: 'l9', personId: 'p7', fromDate: '2026-12-20', status: 'pending' })])
    expect(leaves.eq).toHaveBeenCalledWith('person_id', 'p7')
    expect(leaves.gte).toHaveBeenCalledWith('to_date', '2026-12-01')
  })

  it('reads leave alone for a person with no EIS code', async () => {
    session()
    supabase.from.mockImplementation(t => builder({ data: t === 'teacher_leaves'
      ? [{ id: 'l9', person_id: 'p7', from_date: '2026-12-20', to_date: '2026-12-20', reason: 'x', status: 'approved' }] : [] }))
    const r = await slice.loadStaffMonth({ members: [], personId: 'p7', from: '2026-12-01', to: '2026-12-31' })
    expect(r).toMatchObject({ ok: true, attendance: [], pulls: [] })
    expect(r.leaves).toHaveLength(1)
    expect(supabase.from).not.toHaveBeenCalledWith('staff_attendance')
  })

  it('reports a failed leave read instead of an empty list', async () => {
    session()
    supabase.from.mockImplementation(t => (t === 'teacher_leaves' ? builder({ error: { message: 'nope' } }) : builder()))
    const r = await slice.loadStaffMonth({ members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], personId: 'p7', from: '2026-12-01', to: '2026-12-31' })
    expect(r).toEqual({ ok: false, error: expect.stringMatching(/nope/) })
  })

  it('refuses without a branch and code for every member', async () => {
    session()
    expect((await slice.loadStaffMonth({ members: [{ branch: '', empCode: 'EMP40' }], from: 'a', to: 'b' })).ok).toBe(false)
    expect((await slice.loadStaffMonth({ members: [], from: 'a', to: 'b' })).ok).toBe(false)
    expect((await slice.loadStaffMonth({ from: 'a', to: 'b' })).ok).toBe(false)
    expect(supabase.from).not.toHaveBeenCalled()
  })
})
