import { supabase } from '../../lib/supabase'
import { getSession } from './session'

// The staff register (Settings → Staff): who works here and who each person
// reports to. Supabase only and stateless, like teacherAttendanceSlice: every
// call returns what it read, nothing is kept in the store or persisted.
//
// staff_people is superadmin-only by RLS and written only through
// staff_person_add / staff_person_update; the reporting-line rules (no loops,
// nobody reports to someone who left) are a database trigger.

const toPerson = r => ({
  id: r.id,
  name: r.name,
  designation: r.designation ?? null,
  teacherId: r.teacher_id ?? null,
  reportsTo: r.reports_to ?? null,
  status: r.status,
})
const toStaff = r => ({ branch: r.branch, empCode: r.emp_code, name: r.name, role: r.role ?? '', personId: r.person_id ?? null })

function registerError(error) {
  if (error?.code === '42501') return 'Only superadmin can change the staff register.'
  if (error?.code === '23505') return 'This teacher is already in the register. Reload the page.'
  const m = String(error?.message ?? 'Something went wrong.').trim()
  return m.charAt(0).toUpperCase() + m.slice(1).replace(/\.?$/, '.')
}

async function call(fn, args) {
  if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
  const { data, error } = await supabase.rpc(fn, args)
  if (error) {
    console.error(`[staffRegister] ${fn} failed:`, error)
    return { ok: false, error: registerError(error) }
  }
  return { ok: true, data }
}

export const createStaffRegisterSlice = (_set, _get) => ({
  async loadStaffRegister() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const [people, staff] = await Promise.all([
      supabase.from('staff_people').select('id, name, designation, teacher_id, reports_to, status').order('name'),
      supabase.from('staff_members').select('branch, emp_code, name, role, person_id').order('branch').order('name'),
    ])
    const failed = [people, staff].find(r => r.error)
    if (failed) {
      console.error('[staffRegister] loadStaffRegister failed:', failed.error)
      return { ok: false, error: `Could not load the staff register: ${failed.error.message}` }
    }
    return { ok: true, people: (people.data ?? []).map(toPerson), staff: (staff.data ?? []).map(toStaff) }
  },

  async addStaffPerson({ name, teacherId = null, eis = [] }) {
    const r = await call('staff_person_add', {
      p_name: String(name ?? '').trim(),
      p_teacher_id: teacherId ?? null,
      p_eis: (eis ?? []).map(e => ({ branch: e.branch, emp_code: e.empCode })),
    })
    return r.ok ? { ok: true, id: r.data } : r
  },

  async updateStaffPerson({ id, name, designation, reportsTo, status }) {
    const r = await call('staff_person_update', {
      p_id: id,
      p_name: String(name ?? '').trim(),
      p_designation: String(designation ?? '').trim() || null,
      p_reports_to: reportsTo || null,
      p_status: status,
    })
    return r.ok ? { ok: true } : r
  },
})
