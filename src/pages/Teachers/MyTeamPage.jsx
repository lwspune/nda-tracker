import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Alert, PageHeader, Spinner } from '../../components/ui'
import { fmtDate } from '../../lib/dates'
import { buildOrgTree } from '../../lib/staff/register'
import { ESCALATE_AFTER_DAYS, splitTeamLeave } from '../../lib/staff/leaveQueue'
import AttendanceSection from './AttendanceSection'
import LecturesSection from './LecturesSection'

// The local calendar date, which in this app is always IST.
function todayIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const BTN = `text-[12px] px-3 py-1.5 rounded border min-h-[44px] disabled:opacity-40
             focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const CARD = `w-full text-left card px-4 py-3 min-h-[44px] hover:border-accent/50
              focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`

const dayWord = n => (n === 1 ? '1 day' : `${n} days`)
const range = l => (l.fromDate === l.toDate ? fmtDate(l.fromDate) : `${fmtDate(l.fromDate)} – ${fmtDate(l.toDate)}`)

// My Team (owner, 2026-12-21): anyone with people reporting to them, teacher or
// not. They decide their DIRECT reports' leave and see everyone below them:
// in/out times, leave, and a teacher's lectures. Further down is read-only;
// that leave waits on the person's own manager. Everything comes through
// my_team() and the tables' row policies; teacher_leave_decide is the boundary.
export default function MyTeamPage({ today = todayIso() }) {
  const access = useStore(s => s.staffAccess)
  const teachers = useStore(s => s.timetableTeachers)
  const loadMyTeam = useStore(s => s.loadMyTeam)
  const loadPending = useStore(s => s.loadPendingTeacherLeaves)
  const decide = useStore(s => s.decideTeacherLeave)

  const [team, setTeam] = useState(null)
  const [pending, setPending] = useState([])
  const [error, setError] = useState(null)
  const [selectedId, setSelectedId] = useState(null)

  const reload = useCallback(async () => {
    const [t, p] = await Promise.all([loadMyTeam(), loadPending()])
    setError(!t.ok ? t.error : !p.ok ? `Could not load leave requests: ${p.error}` : null)
    if (t.ok) setTeam(t.people)
    if (p.ok) setPending(p.leaves)
  }, [loadMyTeam, loadPending])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read, same call as every later reload
    reload()
  }, [reload])

  // A teacher is named from their live teacher record, like the Staff page.
  const people = useMemo(() => {
    const teacherName = new Map((teachers ?? []).map(t => [t.id, t.name]))
    return (team ?? []).map(p => ({ ...p, displayName: (p.teacherId && teacherName.get(p.teacherId)) || p.name }))
  }, [team, teachers])
  const myId = access?.personId ?? null
  const { forYou, others } = useMemo(
    () => splitTeamLeave(pending, { team: people, teachers, myId }),
    [pending, people, teachers, myId],
  )

  const selected = selectedId ? people.find(p => p.id === selectedId) : null
  if (selected) {
    return <TeamMember person={selected} people={people} teachers={teachers} today={today} onBack={() => setSelectedId(null)} />
  }

  const direct = people.filter(p => p.direct).length

  return (
    <div>
      <PageHeader
        title="My team"
        sub={team ? `${people.length} ${people.length === 1 ? 'person' : 'people'} · ${direct} ${direct === 1 ? 'reports' : 'report'} to you directly` : null}
      />
      {error && <div className="mb-4"><Alert type="error">{error}</Alert></div>}
      {team === null && !error && <div className="py-6 text-center"><Spinner /></div>}

      {team && (
        <div className="space-y-6">
          <LeaveList title="Waiting for you" leaves={forYou} onDecide={decide} onChanged={reload}
                     empty="Nothing is waiting for you." />
          {others.length > 0 && (
            <LeaveList title="Waiting on others in your team" leaves={others}
                       note="Their own manager decides these. You can see them because they are in your team." />
          )}
          <TeamTree people={people} onOpen={setSelectedId} />
        </div>
      )}
    </div>
  )
}

// A list of waiting requests. With onDecide, each has Approve / Reject (the
// manager's direct reports); without, it says who it waits on.
function LeaveList({ title, leaves, onDecide = null, onChanged, empty = null, note = null }) {
  const headingId = useId()
  const [busyId, setBusyId] = useState(null)
  const [errors, setErrors] = useState({})

  async function act(id, approve) {
    setBusyId(id)
    setErrors(e => ({ ...e, [id]: null }))
    const r = await onDecide(id, approve)
    setBusyId(null)
    if (!r.ok) { setErrors(e => ({ ...e, [id]: r.error })); return }
    await onChanged()
  }

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-[15px] font-bold text-ink mb-1">{title}</h2>
      {note && <p className="text-[12.5px] text-ink-3 mb-2">{note}</p>}
      {leaves.length === 0 ? (
        <p className="text-[13px] text-ink-3">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {leaves.map(l => (
            <li key={l.id} className={`card px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${l.overdue ? 'border-l-4 border-l-yellow-500' : ''}`}>
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-ink">{l.personName}</div>
                <div className="text-[12.5px] text-ink-2">{range(l)}</div>
                <div className="text-[12.5px] text-ink-3">{l.reason}</div>
                <div className="text-[12px] text-ink-2 mt-0.5">
                  {onDecide ? `Asked ${l.days === 0 ? 'today' : `${dayWord(l.days)} ago`}` : `Waiting on ${l.managerName ?? 'their manager'} · ${dayWord(l.days)}`}
                  {l.overdue && (
                    <span className="ml-2 text-[11px] font-semibold text-yellow-900 bg-yellow-100 border border-yellow-300 rounded-full px-2 py-0.5">
                      Waiting too long (over {ESCALATE_AFTER_DAYS} days)
                    </span>
                  )}
                </div>
                {errors[l.id] && <div role="alert" className="text-[12px] text-red-700 mt-1">{errors[l.id]}</div>}
              </div>
              {onDecide && (
                <div className="flex gap-2">
                  <button type="button" className={`${BTN} border-green-300 text-green-800 hover:bg-green-50`}
                          disabled={busyId === l.id} onClick={() => act(l.id, true)}
                          aria-label={`Approve ${l.personName}'s leave`}>Approve</button>
                  <button type="button" className={`${BTN} border-red-200 text-red-700 hover:bg-red-50`}
                          disabled={busyId === l.id} onClick={() => act(l.id, false)}
                          aria-label={`Reject ${l.personName}'s leave`}>Reject</button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

// Everyone below the manager as a tree: direct reports at the top.
function TeamTree({ people, onOpen }) {
  const headingId = useId()
  const tree = useMemo(() => buildOrgTree(people), [people])
  const branch = (nodes, depth) => (
    <ul className={depth ? 'mt-2 ml-4 pl-3 border-l border-border space-y-2' : 'space-y-2'}>
      {nodes.map(({ person, children }) => (
        <li key={person.id}>
          <button type="button" className={CARD} onClick={() => onOpen(person.id)}>
            <span className="block text-[14px] font-semibold text-ink">{person.displayName}</span>
            <span className="block text-[12px] text-ink-3">
              {[person.designation, person.teacherId ? 'Teacher' : null].filter(Boolean).join(' · ') || 'Staff'}
            </span>
          </button>
          {children.length > 0 && branch(children, depth + 1)}
        </li>
      ))}
    </ul>
  )
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="text-[15px] font-bold text-ink mb-2">Your team</h2>
      {branch(tree, 0)}
    </section>
  )
}

// One person in the team: lectures (a teacher), in/out times and leave. Leave
// can be decided here only for a direct report.
function TeamMember({ person, people, teachers, today, onBack }) {
  const teacher = person.teacherId ? (teachers ?? []).find(t => t.id === person.teacherId) ?? null : null
  const manager = person.direct ? null : people.find(p => p.id === person.reportsTo)
  const sub = [person.designation, person.direct ? 'Reports to you' : manager ? `Reports to ${manager.displayName}` : null]
    .filter(Boolean).join(' · ')
  return (
    <div>
      <PageHeader
        title={person.displayName}
        sub={sub || null}
        actions={<button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={onBack}>← My team</button>}
      />
      <div className="space-y-6">
        {teacher && <LecturesSection teacher={teacher} today={today} />}
        {teacher
          ? <AttendanceSection teacher={teacher} today={today} canDecide={person.direct} />
          : <AttendanceSection staff={{ members: person.members ?? [], personId: person.id }} today={today} canDecide={person.direct} />}
      </div>
    </div>
  )
}
