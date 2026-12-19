import { useEffect, useState } from 'react'
import useStore from '../../store/useStore'
import { useMode } from '../../context/ModeContext'
import { findTeacherByEmail } from '../../lib/teacherDay'
import { EmptyState } from '../../components/ui'
import TeacherList from './TeacherList'
import TeacherView from './TeacherView'
import StaffView from './StaffView'

// The local calendar date, which in this app is always IST.
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// Teachers (superadmin) and My Page (a teacher). Superadmin picks any teacher
// from a list; a teacher sees only themselves, resolved from the sign-in email
// the same way /school-attendance does. A plain admin sees nothing: the page is
// superadmin's (owner, 2026-12-08).
//
// The tables behind it are private by RLS, so this routing is presentation —
// a teacher who reached another teacher's id would still read no rows.
export default function TeachersPage({ email = null, today = todayIso() }) {
  const mode         = useMode()
  const isSuperadmin = useStore(s => s.isSuperadmin)
  const teachers     = useStore(s => s.timetableTeachers)
  const holidaysLoaded = useStore(s => s.holidaysLoaded)
  const loadHolidays   = useStore(s => s.loadHolidays)
  // { kind: 'teacher', id } or { kind: 'staff', member }
  const [selected, setSelected] = useState(null)

  const allowed = mode === 'teacher' || (mode === 'admin' && isSuperadmin)
  useEffect(() => {
    if (allowed && !holidaysLoaded) loadHolidays?.()
  }, [allowed, holidaysLoaded, loadHolidays])

  if (mode === 'teacher') {
    const me = findTeacherByEmail(teachers, email)
    if (!me) {
      return (
        <EmptyState
          icon="🧑‍🏫"
          title="Your sign-in is not linked to a teacher record"
          sub="Ask the office to add your email to your teacher record in Settings → Teachers."
        />
      )
    }
    return <TeacherView teacher={me} today={today} canApply />
  }

  if (mode !== 'admin' || !isSuperadmin) {
    return <EmptyState icon="🔒" title="Teachers" sub="This page is only for superadmin." />
  }

  const back = () => setSelected(null)
  if (selected?.kind === 'staff') return <StaffView member={selected.member} today={today} onBack={back} />
  const teacher = selected?.kind === 'teacher' && teachers.find(t => t.id === selected.id)
  if (teacher) return <TeacherView teacher={teacher} today={today} canDecide onBack={back} />
  return (
    <TeacherList
      teachers={teachers}
      onOpen={id => setSelected({ kind: 'teacher', id })}
      onOpenStaff={member => setSelected({ kind: 'staff', member })}
    />
  )
}
