import { supabase } from '../../lib/supabase'
import { getSession } from './session'

// The Teachers page's reads and leave actions. Supabase only, and stateless:
// every call returns what it read, nothing is kept in the store or persisted
// (no saveToStorage allow-list entry — this is not faculty_state data).
//
// The tables are private by RLS (migration teacher_attendance_1): a teacher
// reads their own rows, superadmin reads all, a plain admin reads none. Leave is
// written only through the teacher_leave_* functions, which re-check every rule;
// attendance is written only by the EIS pull (service role).
//
// A failed read returns { ok:false } — never an empty month, which would read
// as "no punch" on every day.

const hhmm = t => (t ? String(t).slice(0, 5) : null)

const toDay = r => ({
  date: r.date,
  branch: r.branch,
  inTime: hhmm(r.in_time),
  outTime: hhmm(r.out_time),
  punches: (r.punches ?? []).map(hhmm),
})
const toPull = r => ({ branch: r.branch, fromDate: r.from_date, toDate: r.to_date, pulledAt: r.pulled_at })

const toLeave = r => ({
  id: r.id,
  // Every request belongs to a person in the staff register; teacherId is
  // filled only when that person is a teacher (2026-12-21).
  personId: r.person_id ?? null,
  teacherId: r.teacher_id ?? null,
  fromDate: r.from_date,
  toDate: r.to_date,
  reason: r.reason,
  status: r.status,
  appliedAt: r.applied_at,
  decidedBy: r.decided_by ?? null,
  decidedAt: r.decided_at ?? null,
  decisionNote: r.decision_note ?? null,
})

const LEAVE_COLS = 'id, person_id, teacher_id, from_date, to_date, reason, status, applied_at, decided_by, decided_at, decision_note'

// The database's refusals, worded for the person who caused them.
function leaveError(error) {
  if (error?.code === '23P01') return 'This overlaps leave you have already applied for.'
  if (error?.code === '42501') return 'You are not allowed to do that.'
  const m = String(error?.message ?? 'Something went wrong.').trim()
  return m.charAt(0).toUpperCase() + m.slice(1).replace(/\.?$/, '.')
}

async function call(fn, args) {
  if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    console.error(`[teacherAttendance] ${fn} failed:`, error)
    return { ok: false, error: leaveError(error) }
  }
  return { ok: true, data }
}

export const createTeacherAttendanceSlice = (_set, _get) => ({
  async loadTeacherMonth({ teacherId, from, to }) {
    if (!teacherId) return { ok: false, error: 'No teacher.' }
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }

    const [att, pulls, leaves] = await Promise.all([
      supabase.from('teacher_attendance')
        .select('date, branch, in_time, out_time, punches')
        .eq('teacher_id', teacherId).gte('date', from).lte('date', to)
        .order('date', { ascending: false }),
      supabase.from('teacher_attendance_pulls')
        .select('branch, from_date, to_date, pulled_at')
        .eq('teacher_id', teacherId).lte('from_date', to).gte('to_date', from)
        .order('pulled_at', { ascending: false }),
      // From the month's start onward, not just within it: a request for next
      // week must be visible while the teacher is still looking at this month.
      supabase.from('teacher_leaves')
        .select(LEAVE_COLS)
        .eq('teacher_id', teacherId).gte('to_date', from)
        .order('from_date', { ascending: false }),
    ])
    const failed = [att, pulls, leaves].find(r => r.error)
    if (failed) {
      console.error('[teacherAttendance] loadTeacherMonth failed:', failed.error)
      return { ok: false, error: `Could not load attendance: ${failed.error.message}` }
    }

    return {
      ok: true,
      attendance: (att.data ?? []).map(toDay),
      pulls: (pulls.data ?? []).map(toPull),
      leaves: (leaves.data ?? []).map(toLeave),
    }
  },

  // Staff who are not teachers (owner, 2026-12-19): known by branch + EIS
  // employee code, pulled by the same EIS step. Superadmin only (RLS); they
  // have no sign-in and no leave in the app.
  async loadStaffList() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const { data, error } = await supabase.from('staff_members')
      .select('branch, emp_code, name, role')
      .order('branch').order('name')
    if (error) {
      console.error('[teacherAttendance] loadStaffList failed:', error)
      return { ok: false, error: `Could not load staff: ${error.message}` }
    }
    return { ok: true, staff: (data ?? []).map(r => ({ branch: r.branch, empCode: r.emp_code, name: r.name, role: r.role ?? '' })) }
  },

  // One person, read under every branch's code they hold (staffGroups.js).
  // With their personId, their leave too (any staff member can apply since
  // 2026-12-21); someone with no EIS code then reads leave alone.
  async loadStaffMonth({ members, personId = null, from, to }) {
    const list = members ?? []
    if ((!list.length && !personId) || list.some(m => !m?.branch || !m?.empCode)) return { ok: false, error: 'No staff member.' }
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const leaveRead = personId
      ? supabase.from('teacher_leaves').select(LEAVE_COLS)
          .eq('person_id', personId).gte('to_date', from)
          .order('from_date', { ascending: false })
      : Promise.resolve({ data: [], error: null })
    const [leaves, ...reads] = await Promise.all([leaveRead, ...list.flatMap(({ branch, empCode }) => [
      supabase.from('staff_attendance')
        .select('date, branch, in_time, out_time, punches')
        .eq('branch', branch).eq('emp_code', empCode).gte('date', from).lte('date', to)
        .order('date', { ascending: false }),
      supabase.from('staff_attendance_pulls')
        .select('branch, from_date, to_date, pulled_at')
        .eq('branch', branch).eq('emp_code', empCode).lte('from_date', to).gte('to_date', from)
        .order('pulled_at', { ascending: false }),
    ])])
    const failed = [leaves, ...reads].find(r => r.error)
    if (failed) {
      console.error('[teacherAttendance] loadStaffMonth failed:', failed.error)
      return { ok: false, error: `Could not load attendance: ${failed.error.message}` }
    }
    const att = reads.filter((_, i) => i % 2 === 0).flatMap(r => r.data ?? [])
    const pulls = reads.filter((_, i) => i % 2 === 1).flatMap(r => r.data ?? [])
    return {
      ok: true,
      attendance: att.map(toDay).sort((a, b) => b.date.localeCompare(a.date)),
      pulls: pulls.map(toPull).sort((a, b) => String(b.pulledAt).localeCompare(String(a.pulledAt))),
      leaves: (leaves.data ?? []).map(toLeave),
    }
  },

  // Superadmin's queue: every pending request. A manager gets their team's,
  // and anyone their own (RLS decides, 2026-12-21).
  async loadPendingTeacherLeaves() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const { data, error } = await supabase.from('teacher_leaves')
      .select(LEAVE_COLS).eq('status', 'pending').order('applied_at', { ascending: true })
    if (error) {
      console.error('[teacherAttendance] loadPendingTeacherLeaves failed:', error)
      return { ok: false, error: error.message }
    }
    return { ok: true, leaves: (data ?? []).map(toLeave) }
  },

  async applyTeacherLeave({ fromDate, toDate, reason }) {
    const r = await call('teacher_leave_apply', { p_from: fromDate, p_to: toDate, p_reason: String(reason ?? '').trim() })
    return r.ok ? { ok: true, id: r.data } : r
  },

  async cancelTeacherLeave(id) {
    const r = await call('teacher_leave_cancel', { p_id: id })
    return r.ok ? { ok: true } : r
  },

  async decideTeacherLeave(id, approve, note = null) {
    const r = await call('teacher_leave_decide', { p_id: id, p_approve: approve, p_note: note })
    return r.ok ? { ok: true } : r
  },
})
