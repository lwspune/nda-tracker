// Per-person permissions for staff sign-ins (owner, 2026-12-21).
//
// A person holds the permissions of their ROLE (staff_roles: Teacher,
// Coordinator, Warden, Accountant, Office, or one superadmin adds) plus any
// EXTRAS given to them alone, both edited on the Staff page and stored in the
// superadmin-only staff_people / staff_roles tables. The database answers "may
// this person do X" (staff_has_permission); the app reads the same answer once
// per sign-in through my_staff_access() and keeps it as `staffAccess`
// ({ personId, teacherId, name, status, permissions[] }), never persisted.
//
// Never a new auth role: every staff sign-in carries app_metadata.role =
// 'teacher', because every gate in this codebase is a deny-list on that value
// and a new value would inherit ADMIN defaults at all of them.
//
// Until 2026-12-21 each permission was a boolean on the teacher record in
// faculty_state (hostelAccess, timetableAccess, …). The staff_roles migration
// copied them once; nothing reads those fields any more.
//
// A new permission is: one entry here + the same key in the staff_roles
// migration's CHECK lists (a test pins them) + whatever gate it opens.
export const STAFF_PERMISSIONS = [
  {
    key: 'hostel',
    label: 'Hostel & mess attendance',
    description: 'Opens the hostel & mess capture page for APJ boarders.',
    badge: '🏠 hostel & mess',
  },
  {
    key: 'timetable',
    label: 'Edit timetable',
    description: 'Cells, mappings, new time slots, notes and the exam schedule. Cannot retime or delete an existing slot, or create, rename or delete a timetable.',
    badge: '🗓 edits timetable',
  },
  {
    // Opens the admin-only Monthly Reports page. Read + local download: it
    // reads tables every staff session can already read, and sends nothing.
    key: 'reports',
    label: 'Monthly reports',
    description: 'Build each student\'s monthly report for download (PDF, Word, ZIP). Sends nothing to parents.',
    badge: '📨 monthly reports',
  },
  {
    // Shows the Exams page's upload controls (+ Add a test with its office
    // grid and Excel choices, Update Results / Tags, Edit marks) to the teacher. Never the WhatsApp
    // sends, delete, or scanning — those stay admin. Visibility only: the exam
    // tables' RLS is `authenticated`, same posture as the hostel switch.
    key: 'results',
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
    label: 'Lecture log & homework',
    description: 'Mark lecture absentees and homework / notes defaulters for any batch. Cannot send the WhatsApp alerts to parents.',
    badge: '📋 lecture log & homework',
  },
  {
    // Opens the superadmin-only Fees page to the people who collect fees
    // (owner, 2026-12-16). Unlike the switches above this is a DATABASE
    // boundary, not visibility: the fee tables are superadmin-only by RLS, and
    // is_fee_staff() asks staff_has_permission('fees') on every query, so a
    // change takes effect at once. Read + call notes only: sending stays with the
    // superadmin, and the send endpoint 403s teachers regardless.
    key: 'fees',
    label: 'Fee collection',
    description: 'See the Fees page (reminders, upcoming, overdue, call list) and add call notes. Cannot send reminders or import fee data.',
    badge: '₹ fee collection',
  },
]

const BY_KEY = Object.fromEntries(STAFF_PERMISSIONS.map(p => [p.key, p]))

/**
 * Whether the signed-in staff member holds `key`. `access` is my_staff_access()'s
 * answer. Falls closed on anything unidentifiable. An unknown key throws: a typo
 * would otherwise deny forever with nothing to say why.
 */
export function hasPermission(access, key) {
  if (!BY_KEY[key]) throw new Error(`Unknown permission "${key}"`)
  return Array.isArray(access?.permissions) && access.permissions.includes(key)
}

// The page each permission opens for a staff member who does NOT teach (an
// accountant, a warden from the office). A teacher sees every teacher page
// anyway; someone without a teacher record sees only what these open.
export const PERMISSION_PAGES = {
  hostel: 'hostelAttendance',
  timetable: 'timetable',
  reports: 'monthlyReports',
  results: 'exams',
  attendanceLogs: 'attendance',
  fees: 'fees',
}

/** The set of page ids opened by a list of permission keys. */
export function pagesOpenedBy(grants) {
  return new Set((grants ?? []).map(k => PERMISSION_PAGES[k]).filter(Boolean))
}

// The faculty_state keys a teacher with the timetable permission may write,
// via the save_timetable database function (supabase/migrations/*_create_save_timetable.sql).
// The function holds the same list and is the actual boundary; a test pins the two together.
export const TIMETABLE_EDIT_KEYS = ['timetables', 'timetableMappings', 'examSchedules']
