import { supabase } from '../../lib/supabase'
import { getSession } from './session'
import { setStaffGrants, whenSaved } from '../persist'
import { STAFF_PERMISSIONS } from '../../lib/staffPermissions'

const KNOWN = new Set(STAFF_PERMISSIONS.map(p => p.key))

// The staff register (the Staff page): who works here, who each person reports
// to, and what each may do (a role + extras). Supabase only. The register
// calls are stateless, like teacherAttendanceSlice: each returns what it read.
// The one thing kept in the store is staffAccess, the signed-in person's own
// access (session-only, never persisted).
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
  roleId: r.role_id ?? null,
  extraPermissions: r.extra_permissions ?? [],
  loginEmail: r.login_email ?? null,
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

export const createStaffRegisterSlice = (set, get) => ({
  // What the signed-in staff member may do, as the database says (my_staff_access).
  // Nothing when they are not in the register or the read fails: the database
  // checks every permission again, so holding nothing is always the safe answer.
  async loadStaffAccess() {
    let access = null
    if (await getSession()) {
      const { data, error } = await supabase.rpc('my_staff_access')
      if (error) console.error('[staffRegister] my_staff_access failed:', error)
      else if (data) {
        access = {
          personId: data.personId ?? null,
          teacherId: data.teacherId ?? null,
          name: data.name ?? null,
          status: data.status ?? null,
          permissions: (data.permissions ?? []).filter(k => KNOWN.has(k)),
          // Their team (2026-12-21): who reports to them, how many are below
          // them in all, and their own EIS codes (own in/out on My Page).
          directReports: Number(data.directReports ?? 0),
          teamSize: Number(data.teamSize ?? 0),
          members: Array.isArray(data.members) ? data.members : [],
        }
      }
    }
    set({ staffAccess: access })
    setStaffGrants(access?.permissions ?? [])
    return access
  },

  // The people below the signed-in staff member (my_team): the My Team page.
  // Session-only, never persisted.
  async loadMyTeam() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const { data, error } = await supabase.rpc('my_team')
    if (error) {
      console.error('[staffRegister] my_team failed:', error)
      return { ok: false, error: `Could not load your team: ${error.message}` }
    }
    return { ok: true, people: Array.isArray(data) ? data : [] }
  },

  async loadStaffRoles() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const { data, error } = await supabase.from('staff_roles').select('id, name, permissions').order('name')
    if (error) {
      console.error('[staffRegister] loadStaffRoles failed:', error)
      return { ok: false, error: `Could not load the roles: ${error.message}` }
    }
    return { ok: true, roles: (data ?? []).map(r => ({ id: r.id, name: r.name, permissions: r.permissions ?? [] })) }
  },

  async saveStaffRole({ id, name, permissions }) {
    const r = await call('staff_role_save', { p_id: id, p_name: String(name ?? '').trim(), p_permissions: permissions ?? [] })
    return r.ok ? { ok: true } : r
  },

  async deleteStaffRole(id) {
    const r = await call('staff_role_delete', { p_id: id })
    return r.ok ? { ok: true } : r
  },

  async setStaffPersonAccess({ id, roleId, extras }) {
    const r = await call('staff_person_set_access', { p_id: id, p_role_id: roleId || null, p_extras: extras ?? [] })
    return r.ok ? { ok: true } : r
  },

  async loadStaffRegister() {
    if (!(await getSession())) return { ok: false, error: 'Sign in first.' }
    const [people, staff] = await Promise.all([
      supabase.from('staff_people').select('id, name, designation, teacher_id, reports_to, status, role_id, extra_permissions, login_email').order('name'),
      supabase.from('staff_members').select('branch, emp_code, name, role, person_id').order('branch').order('name'),
    ])
    const failed = [people, staff].find(r => r.error)
    if (failed) {
      console.error('[staffRegister] loadStaffRegister failed:', failed.error)
      return { ok: false, error: `Could not load the staff register: ${failed.error.message}` }
    }
    return { ok: true, people: (people.data ?? []).map(toPerson), staff: (staff.data ?? []).map(toStaff) }
  },

  // A new teacher: the record (faculty_state, used by the timetable) and their
  // register row. staff_person_add checks the record is in faculty_state, so it
  // runs only after the record's save has landed.
  async addTeacher({ name, email = '' }) {
    const clean = String(name ?? '').trim()
    if (!clean) return { ok: false, error: 'Give the teacher a name.' }
    const teacherId = get().addTimetableTeacher(clean, String(email ?? '').trim())
    if (!teacherId) return { ok: false, error: 'Give the teacher a name.' }
    await whenSaved()
    const r = await call('staff_person_add', { p_name: clean, p_teacher_id: teacherId, p_eis: [] })
    if (!r.ok) {
      return { ok: false, teacherId, error: `${clean} is saved as a teacher but is Not in the register yet (${r.error}) Reload and add them from that list.` }
    }
    return { ok: true, teacherId, personId: r.data }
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
