import { findTeacherByEmail } from './teacherDay'

// Per-person permissions for staff accounts, switched on and off in
// Settings → Teachers. Each one is a boolean field on the TEACHER RECORD
// (`timetableTeachers[]` in faculty_state), not a new auth role: every
// permission gate in this codebase is a deny-list on role='teacher', so a new
// role would silently inherit ADMIN defaults at all of them (see
// lib/teacherDay.js hasHostelAccess). Admin accounts need none of these — they
// can already do everything.
//
// Teachers cannot grant themselves anything: faculty_state's write policies
// exclude role='teacher', and save_timetable refuses the teacher list.
//
// A new permission is: one entry here (the Settings switch, the slice's patch
// allow-list and the row badge all read this list) + whatever gate it opens.
// `hostelAccess` keeps the field name it shipped with — renaming it would
// silently revoke every warden.
export const STAFF_PERMISSIONS = [
  {
    key: 'hostel',
    field: 'hostelAccess',
    label: 'Hostel & mess attendance',
    description: 'Opens the hostel & mess capture page for APJ boarders.',
    badge: '🏠 hostel & mess',
  },
  {
    key: 'timetable',
    field: 'timetableAccess',
    label: 'Edit timetable',
    description: 'Cells, mappings, new time slots, notes and the exam schedule. Cannot retime or delete an existing slot, or create, rename or delete a timetable.',
    badge: '🗓 edits timetable',
  },
  {
    // Opens the admin-only Monthly Reports page. Read + local download: it
    // reads tables every staff session can already read, and sends nothing.
    key: 'reports',
    field: 'reportsAccess',
    label: 'Monthly reports',
    description: 'Build each student\'s monthly report for download (PDF, Word, ZIP). Sends nothing to parents.',
    badge: '📨 monthly reports',
  },
  {
    // Shows the Exams page's upload controls (+ Add Exam, + Offline marks,
    // Update Results / Tags, Edit marks) to the teacher. Never the WhatsApp
    // sends, delete, or scanning — those stay admin. Visibility only: the exam
    // tables' RLS is `authenticated`, same posture as the hostel switch.
    key: 'results',
    field: 'resultsAccess',
    label: 'Upload exam results',
    description: 'Add exams and correct their results: Evalbee results + tags, offline marks. Cannot send results to parents or delete an exam.',
    badge: '📊 uploads results',
  },
  {
    // Shows Attendance → Lecture log and Homework / Notes to the teacher, for
    // every batch (not only their own periods, which My Lectures covers).
    // Capture only: the parent WhatsApp send buttons stay hidden, and every send
    // endpoint 403s role='teacher' regardless. Visibility only: lecture_absences,
    // lecture_submissions and homework_pending RLS is `authenticated`.
    key: 'attendanceLogs',
    field: 'attendanceLogsAccess',
    label: 'Lecture log & homework',
    description: 'Mark lecture absentees and homework / notes defaulters for any batch. Cannot send the WhatsApp alerts to parents.',
    badge: '📋 lecture log & homework',
  },
  {
    // Opens the superadmin-only Fees page to the people who collect fees
    // (owner, 2026-12-16). Unlike the switches above this is a DATABASE
    // boundary, not visibility: the fee tables are superadmin-only by RLS, and
    // is_fee_staff() (supabase/migrations/*_fee_staff_access.sql) reads this
    // field from the live row. Read + call notes only: sending stays with the
    // superadmin, and the send endpoint 403s teachers regardless.
    key: 'fees',
    field: 'feesAccess',
    label: 'Fee collection',
    description: 'See the Fees page (reminders, upcoming, overdue, call list) and add call notes. Cannot send reminders or import fee data.',
    badge: '₹ fee collection',
  },
]

const BY_KEY = Object.fromEntries(STAFF_PERMISSIONS.map(p => [p.key, p]))

// Whether the signed-in staff member holds `key`. Falls closed on every
// unidentifiable case and requires a literal `true`, so a stray truthy value
// in the JSONB grants nothing. An unknown key throws: a typo would otherwise
// deny forever with nothing to say why.
export function hasPermission(teachers, email, key) {
  const perm = BY_KEY[key]
  if (!perm) throw new Error(`Unknown permission "${key}"`)
  return findTeacherByEmail(teachers, email)?.[perm.field] === true
}

// The faculty_state keys a teacher with the timetable permission may write,
// via the save_timetable database function (supabase/migrations/*_create_save_timetable.sql).
// The function holds the same list and is the actual boundary; a test pins the two together.
export const TIMETABLE_EDIT_KEYS = ['timetables', 'timetableMappings', 'examSchedules']
