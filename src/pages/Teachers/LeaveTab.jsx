import { useState } from 'react'
import useStore from '../../store/useStore'
import { EmptyState } from '../../components/ui'
import { fmtDate } from '../../lib/dates'

const BTN = `text-[12px] px-3 py-1.5 rounded border min-h-[36px] disabled:opacity-40
             focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`

// Every leave request waiting on a decision, oldest first, across all teachers.
// The same decision is on each teacher's own page; this is the one place to
// clear them all. teacher_leave_decide is the boundary (superadmin only).
export default function LeaveTab({ pending, onChanged }) {
  const teachers = useStore(s => s.timetableTeachers)
  const decide = useStore(s => s.decideTeacherLeave)
  const [busyId, setBusyId] = useState(null)
  const [errors, setErrors] = useState({})

  if (pending.length === 0) {
    return <EmptyState icon="🗓" title="No leave requests waiting" sub="New requests from teachers show here." />
  }

  const nameOf = id => teachers.find(t => t.id === id)?.name ?? 'A removed teacher record'

  async function act(id, approve) {
    setBusyId(id)
    setErrors(e => ({ ...e, [id]: null }))
    const r = await decide(id, approve)
    setBusyId(null)
    if (!r.ok) { setErrors(e => ({ ...e, [id]: r.error })); return }
    await onChanged()
  }

  return (
    <ul className="space-y-2">
      {pending.map(l => (
        <li key={l.id} className="card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-ink">{nameOf(l.teacherId)}</div>
            <div className="text-[12.5px] text-ink-2">
              {l.fromDate === l.toDate ? fmtDate(l.fromDate) : `${fmtDate(l.fromDate)} – ${fmtDate(l.toDate)}`}
            </div>
            <div className="text-[12.5px] text-ink-3">{l.reason}</div>
            {errors[l.id] && <div role="alert" className="text-[12px] text-red-700 mt-1">{errors[l.id]}</div>}
          </div>
          <div className="flex gap-2">
            <button type="button" className={`${BTN} border-green-300 text-green-800 hover:bg-green-50`}
                    disabled={busyId === l.id} onClick={() => act(l.id, true)}
                    aria-label={`Approve ${nameOf(l.teacherId)}'s leave`}>Approve</button>
            <button type="button" className={`${BTN} border-red-200 text-red-700 hover:bg-red-50`}
                    disabled={busyId === l.id} onClick={() => act(l.id, false)}
                    aria-label={`Reject ${nameOf(l.teacherId)}'s leave`}>Reject</button>
          </div>
        </li>
      ))}
    </ul>
  )
}
