import { useCallback, useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { PageHeader, Alert } from '../../components/ui'
import { describePeople } from '../../lib/staff/register'
import { callStaffLogin } from './staffLogin'
import PeopleTab from './PeopleTab'
import OrgChartTab from './OrgChartTab'
import RolesTab from './RolesTab'
import LeaveTab from './LeaveTab'
import PersonView from './PersonView'
import TeacherFeedbackPage from '../TeacherFeedback'

const TABS = [
  { id: 'people', label: 'People' },
  { id: 'org', label: 'Org chart' },
  { id: 'roles', label: 'Roles' },
  { id: 'leave', label: 'Leave' },
  { id: 'feedback', label: 'Feedback' },
]

// The Staff page (superadmin, 2026-12-21): everyone who works here, who they
// report to, what each may do, their leave and their feedback, plus one page
// per person. It replaced Settings → Teachers and Settings → Staff.
//
// Everything is read once here and handed down, so a change on one tab (a new
// role, a login) shows on the others after one reload().
export default function StaffHome({ today }) {
  const teachers = useStore(s => s.timetableTeachers)
  const loadRegister = useStore(s => s.loadStaffRegister)
  const loadRoles = useStore(s => s.loadStaffRoles)
  const loadPending = useStore(s => s.loadPendingTeacherLeaves)

  const [tab, setTab] = useState('people')
  const [selectedId, setSelectedId] = useState(null)
  const [register, setRegister] = useState(null)   // { people, staff }
  const [roles, setRoles] = useState([])
  const [pending, setPending] = useState([])
  const [loginEmails, setLoginEmails] = useState(null) // Set, or null while unknown
  const [errors, setErrors] = useState({})

  const reload = useCallback(async () => {
    const [reg, rol, pen, logins] = await Promise.all([
      loadRegister(), loadRoles(), loadPending(), callStaffLogin({ action: 'list' }),
    ])
    setErrors({
      register: reg.ok ? null : reg.error,
      roles: rol.ok ? null : rol.error,
      leave: pen.ok ? null : `Could not load leave requests: ${pen.error}`,
      logins: logins.ok ? null : `Could not read the logins: ${logins.error}`,
    })
    if (reg.ok) setRegister({ people: reg.people, staff: reg.staff })
    if (rol.ok) setRoles(rol.roles)
    if (pen.ok) setPending(pen.leaves)
    setLoginEmails(logins.ok ? new Set(logins.emails ?? []) : null)
  }, [loadRegister, loadRoles, loadPending])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read, same call as every later reload
    reload()
  }, [reload])

  const people = useMemo(
    () => (register ? describePeople(register.people, { teachers, staff: register.staff }) : []),
    [register, teachers])
  const selected = selectedId && people.find(p => p.id === selectedId)

  if (errors.register) return <Alert type="error">{errors.register}</Alert>

  if (selected) {
    return (
      <PersonView
        person={selected} people={people} staff={register.staff} roles={roles} loginEmails={loginEmails}
        loginsError={errors.logins} today={today} onBack={() => setSelectedId(null)} onChanged={reload}
      />
    )
  }

  const notes = [errors.roles, errors.leave, errors.logins].filter(Boolean)

  return (
    <div>
      <PageHeader title="Staff" sub="Everyone who works here: who they report to, what they can open, their leave and feedback." />
      {notes.map(n => <div key={n} className="mb-3"><Alert type="error">{n}</Alert></div>)}

      <div role="tablist" aria-label="Staff views"
           className="flex gap-1 border-b border-border mb-5 max-md:overflow-x-auto max-md:max-w-[calc(100vw-2rem)]">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`staff-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`staff-panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 text-[13px] font-semibold whitespace-nowrap border-b-2 md:-mb-px min-h-[44px] max-md:shrink-0
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent
              ${tab === t.id ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            {t.label}
            {t.id === 'leave' && pending.length > 0 && ` (${pending.length})`}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`staff-panel-${tab}`} aria-labelledby={`staff-tab-${tab}`}>
        {!register && tab !== 'feedback'
          ? <p className="text-[13px] text-ink-3 italic">Loading the staff register…</p>
          : (
            <>
              {tab === 'people' && (
                <PeopleTab people={people} register={register} roles={roles} pending={pending}
                           onOpen={setSelectedId} onChanged={reload} />
              )}
              {tab === 'org' && <OrgChartTab people={people} onChanged={reload} />}
              {tab === 'roles' && <RolesTab roles={roles} people={people} onChanged={reload} />}
              {tab === 'leave' && <LeaveTab pending={pending} people={register?.people ?? []} onChanged={reload} />}
            </>
          )}
        {tab === 'feedback' && <TeacherFeedbackPage />}
      </div>
    </div>
  )
}
