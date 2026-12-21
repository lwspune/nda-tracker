import { useEffect } from 'react'
import useStore from '../../store/useStore'
import { useMode } from '../../context/ModeContext'
import { findTeacherByEmail } from '../../lib/teacherDay'
import { EmptyState } from '../../components/ui'
import TeacherView from './TeacherView'
import StaffHome from './StaffHome'
import StaffSelfView from './StaffSelfView'

// The local calendar date, which in this app is always IST.
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Staff (superadmin) and My Page (any staff sign-in). Superadmin gets the Staff
// page: everyone who works here, their roles, logins, leave and feedback
// (StaffHome, 2026-12-21). A teacher sees only themselves, resolved from the
// sign-in email the same way /school-attendance does; staff who do not teach
// see their own in/out times and leave (StaffSelfView). A plain admin sees
// nothing: the page is superadmin's (owner, 2026-12-08).
//
// The tables behind it are private by RLS, so this routing is presentation —
// a teacher who reached another teacher's id would still read no rows.
export default function TeachersPage({ email = null, today = todayIso() }) {
  const mode         = useMode()
  const isSuperadmin = useStore(s => s.isSuperadmin)
  const teachers     = useStore(s => s.timetableTeachers)
  const staffAccess  = useStore(s => s.staffAccess)
  const holidaysLoaded = useStore(s => s.holidaysLoaded)
  const loadHolidays   = useStore(s => s.loadHolidays)

  const allowed = mode === 'teacher' || (mode === 'admin' && isSuperadmin)
  useEffect(() => {
    if (allowed && !holidaysLoaded) loadHolidays?.()
  }, [allowed, holidaysLoaded, loadHolidays])

  if (mode === 'teacher') {
    const me = findTeacherByEmail(teachers, email)
    if (!me && staffAccess?.personId && !staffAccess.teacherId) {
      return <StaffSelfView access={staffAccess} today={today} />
    }
    if (!me) {
      return (
        <EmptyState
          icon="🧑‍🏫"
          title="Your sign-in is not linked to a teacher record"
          sub="Ask the office to add your email to your teacher record on the Staff page."
        />
      )
    }
    return <TeacherView teacher={me} today={today} canApply />
  }

  if (mode !== 'admin' || !isSuperadmin) {
    return <EmptyState icon="🔒" title="Staff" sub="This page is only for superadmin." />
  }

  return <StaffHome today={today} />
}
