import { useState } from 'react'
import useStore from '../../store/useStore'
import { EmptyState } from '../../components/ui'
import { fmtDate } from '../../lib/dates'
import { ESCALATE_AFTER_DAYS, describeLeaveQueue } from '../../lib/staff/leaveQueue'

const BTN = `text-[12px] px-3 py-1.5 rounded border min-h-[36px] disabled:opacity-40
             focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`

const dayWord = n => (n === 1 ? '1 day' : `${n} days`)

// Every leave request waiting on a decision, oldest first, across all staff.
// Each says whose decision it waits on: the person's manager (who decides it
// on their My Team page), or nobody, which makes it superadmin's. Superadmin
// can decide any of them (the owner's override, 2026-12-21);
// teacher_leave_decide is the boundary.
export default function LeaveTab({ pending, people = [], onChanged }) {
  const teachers = useStore(s => s.timetableTeachers)
  const decide = useStore(s => s.decideTeacherLeave)
  const [busyId, setBusyId] = useState(null)
  const [errors, setErrors] = useState({})

  if (pending.length === 0) {
    return <EmptyState icon="🗓" title="No leave requests waiting" sub="New requests from staff show here." />
  }

  const queue = describeLeaveQueue(pending, { people, teachers })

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
      {queue.map(l => (
        <li key={l.id} className={`card px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${l.overdue ? 'border-l-4 border-l-yellow-500' : ''}`}>
          <div className="min-w-0">
            <div className="text-[14px] font-semibold text-ink">{l.personName}</div>
            <div className="text-[12.5px] text-ink-2">
              {l.fromDate === l.toDate ? fmtDate(l.fromDate) : `${fmtDate(l.fromDate)} – ${fmtDate(l.toDate)}`}
            </div>
            <div className="text-[12.5px] text-ink-3">{l.reason}</div>
            <div className="text-[12px] text-ink-2 mt-0.5">
              {l.managerName ? `Waiting on ${l.managerName} · ${dayWord(l.days)}` : 'Reports to nobody: yours to decide'}
              {l.overdue && (
                <span className="ml-2 text-[11px] font-semibold text-yellow-900 bg-yellow-100 border border-yellow-300 rounded-full px-2 py-0.5">
                  Waiting too long (over {ESCALATE_AFTER_DAYS} days)
                </span>
              )}
            </div>
            {errors[l.id] && <div role="alert" className="text-[12px] text-red-700 mt-1">{errors[l.id]}</div>}
          </div>
          <div className="flex gap-2">
            <button type="button" className={`${BTN} border-green-300 text-green-800 hover:bg-green-50`}
                    disabled={busyId === l.id} onClick={() => act(l.id, true)}
                    aria-label={`Approve ${l.personName}'s leave`}>Approve</button>
            <button type="button" className={`${BTN} border-red-200 text-red-700 hover:bg-red-50`}
                    disabled={busyId === l.id} onClick={() => act(l.id, false)}
                    aria-label={`Reject ${l.personName}'s leave`}>Reject</button>
          </div>
        </li>
      ))}
    </ul>
  )
}
