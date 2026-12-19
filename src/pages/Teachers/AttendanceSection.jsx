import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Alert, Spinner } from '../../components/ui'
import { fmtClock, fmtDate, fmtDateShort, fmtTimestamp } from '../../lib/dates'
import { buildTeacherMonth, fmtDuration, shiftMonth, summarizeMonth, teacherBranchBatches, workedMinutes } from '../../lib/teachers/teacherMonth'
import ApplyLeaveModal from './ApplyLeaveModal'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December']
const monthLabel = m => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`
const lastDay = m => {
  const [y, mo] = m.split('-').map(Number)
  return `${m}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, '0')}`
}

const STATUS_TEXT = {
  'leave': 'On leave',
  'sunday': 'Sunday',
  'no-punch': 'No punch',
  'not-pulled': 'Not pulled yet',
}
const LEAVE_BADGE = {
  pending:   'text-yellow-900 bg-yellow-100 border-yellow-300',
  approved:  'text-green-900 bg-green-100 border-green-300',
  rejected:  'text-red-900 bg-red-100 border-red-300',
  cancelled: 'text-ink-2 bg-bg border-border',
}
const LEAVE_WORD = { pending: 'Waiting', approved: 'Approved', rejected: 'Rejected', cancelled: 'Withdrawn' }

const range = l => (l.fromDate === l.toDate ? fmtDate(l.fromDate) : `${fmtDate(l.fromDate)} – ${fmtDate(l.toDate)}`)

// Daily attendance: one row per day of the month, newest first. In and out come
// from EIS (the pull); leave from teacher_leaves. A day reads "No punch" only
// once a pull has covered it — before that it is "Not pulled yet".
// Either a teacher, or a staff member (a staffGroups.js group: one person,
// every branch + code they hold; no leave, and only branch-wide holidays,
// since staff have no batches).
// "APJ|EMP16,LWS Pune|EMP32" → [{ branch, empCode }]. Branch names hold no | or ,.
const staffMembersOf = key => key.split(',').map(p => {
  const [branch, empCode] = p.split('|')
  return { branch, empCode }
})

export default function AttendanceSection({ teacher = null, staff = null, today, canApply = false, canDecide = false }) {
  const headingId = useId()
  const timetables = useStore(s => s.timetables)
  const mappings   = useStore(s => s.timetableMappings)
  const holidays   = useStore(s => s.holidays)
  const loadMonth  = useStore(s => s.loadTeacherMonth)
  const loadStaffMonth = useStore(s => s.loadStaffMonth)
  const cancelLeave = useStore(s => s.cancelTeacherLeave)
  const decideLeave = useStore(s => s.decideTeacherLeave)

  const thisMonth = today.slice(0, 7)
  const [month, setMonth] = useState(thisMonth)
  const [data, setData] = useState(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [applyOpen, setApplyOpen] = useState(false)
  const [busy, setBusy] = useState(null)
  const [actionError, setActionError] = useState(null)

  const teacherId   = teacher?.id
  // A string, so the effects re-run only when the person changes.
  const staffKey = staff ? staff.members.map(m => `${m.branch}|${m.empCode}`).join(',') : ''

  useEffect(() => {
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setData(null)
    const range = { from: `${month}-01`, to: lastDay(month) }
    const read = staffKey
      ? loadStaffMonth({ members: staffMembersOf(staffKey), ...range })
      : loadMonth({ teacherId, ...range })
    read.then(r => { if (!cancelled) setData(r) })
    return () => { cancelled = true }
  }, [loadMonth, loadStaffMonth, teacherId, staffKey, month, reloadKey])

  const reload = useCallback(() => setReloadKey(k => k + 1), [])

  const branchBatches = useMemo(
    () => (staffKey
      ? Object.fromEntries(staffMembersOf(staffKey).map(m => [m.branch, []]))
      : teacherBranchBatches({ teacherId, timetables, mappings })),
    [staffKey, teacherId, timetables, mappings]
  )
  const rows = useMemo(() => (data?.ok ? buildTeacherMonth({
    month, today,
    attendance: data.attendance, leaves: data.leaves, pulls: data.pulls,
    holidays, branchBatches,
  }) : []), [data, month, today, holidays, branchBatches])
  const summary = summarizeMonth(rows)
  const multiBranch = new Set((data?.attendance ?? []).map(a => a.branch)).size > 1
  const lastPulled = (data?.pulls ?? []).map(p => p.pulledAt).sort().at(-1)

  async function act(id, fn) {
    setBusy(id); setActionError(null)
    const r = await fn()
    setBusy(null)
    if (!r.ok) setActionError(r.error)
    else reload()
  }

  return (
    <section aria-labelledby={headingId} className="card px-4 py-4 md:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 id={headingId} className="text-[16px] font-bold text-ink">Daily attendance</h2>
        <div className="flex items-center gap-2">
          <button type="button" className="btn btn-secondary min-h-[44px] min-w-[44px] justify-center disabled:opacity-40 disabled:cursor-not-allowed" aria-label="Previous month"
                  onClick={() => setMonth(m => shiftMonth(m, -1))}>‹</button>
          <span className="text-[13px] font-semibold text-ink-2 min-w-[120px] text-center">{monthLabel(month)}</span>
          <button type="button" className="btn btn-secondary min-h-[44px] min-w-[44px] justify-center disabled:opacity-40 disabled:cursor-not-allowed" aria-label="Next month"
                  disabled={month >= thisMonth} onClick={() => setMonth(m => shiftMonth(m, 1))}>›</button>
          {canApply && (
            <button type="button" className="btn btn-primary min-h-[44px] text-[13px]" onClick={() => setApplyOpen(true)}>
              Apply for leave
            </button>
          )}
        </div>
      </div>

      {data === null && <div className="py-6 text-center"><Spinner /></div>}
      {data && !data.ok && <Alert type="error">{data.error}</Alert>}

      {data?.ok && (
        <>
          <p className="text-[12.5px] text-ink-2 mb-1">
            Present {summary.present}
            {summary.inOnly > 0 && <> · Not punched out {summary.inOnly}</>}
            {' '}· No punch {summary.noPunch} · On leave {summary.leave}
            {summary.notPulled > 0 && <> · Not pulled yet {summary.notPulled}</>}
            {summary.workedMinutes > 0 && <> · {fmtDuration(summary.workedMinutes)} worked</>}
          </p>
          <p className="text-[12px] text-ink-3 mb-4">
            {lastPulled ? `Last pulled from EIS on ${fmtTimestamp(lastPulled)}.` : 'Not pulled from EIS yet for this month.'}
            {' '}In is the first swipe of the day and out the last.
          </p>

          {actionError && <div className="mb-3"><Alert type="error">{actionError}</Alert></div>}

          {data.leaves.length > 0 && (
            <div className="mb-4">
              <h3 className="text-[13px] font-semibold text-ink mb-2">Leave</h3>
              <ul className="space-y-2">
                {[...data.leaves].sort((a, b) => b.fromDate.localeCompare(a.fromDate)).map(l => (
                  <li key={l.id} data-testid={`leave-${l.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 border border-border rounded-lg px-3 py-2">
                    <div className="min-w-0 text-[13px]">
                      <span className="font-semibold text-ink">{range(l)}</span>
                      <span className="text-ink-2"> · {l.reason}</span>
                      {l.decisionNote && <span className="text-ink-3"> · “{l.decisionNote}”</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={`text-[11px] font-semibold border rounded-full px-2 py-0.5 ${LEAVE_BADGE[l.status]}`}>
                        {LEAVE_WORD[l.status]}
                      </span>
                      {canApply && l.status === 'pending' && (
                        <button type="button" className="btn btn-secondary text-[12px] min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed" disabled={busy === l.id}
                                onClick={() => act(l.id, () => cancelLeave(l.id))}>Withdraw</button>
                      )}
                      {canDecide && l.status === 'pending' && (
                        <>
                          <button type="button" className="btn btn-primary text-[12px] min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed" disabled={busy === l.id}
                                  onClick={() => act(l.id, () => decideLeave(l.id, true))}>Approve</button>
                          <button type="button" className="btn btn-secondary text-[12px] min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed" disabled={busy === l.id}
                                  onClick={() => act(l.id, () => decideLeave(l.id, false))}>Reject</button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {rows.length === 0 ? (
            <p className="text-[13px] text-ink-3">Nothing to show for this month yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="text-left text-[11px] uppercase tracking-wider text-ink-3 border-b border-border">
                    <th scope="col" className="py-2 pr-3 font-semibold">Day</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">In</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">Out</th>
                    <th scope="col" className="py-2 pr-3 font-semibold">Hours</th>
                    <th scope="col" className="py-2 font-semibold">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(r => (
                    <tr key={r.date} data-testid={`day-${r.date}`}
                        className={`border-b border-border/60 ${r.sunday || r.holiday ? 'text-ink-3' : ''}`}>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <span className="font-semibold text-ink">{fmtDateShort(r.date)}</span>
                        <span className="text-ink-3"> {r.weekday}</span>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {r.punches.map(p => (
                          <div key={p.branch}>{multiBranch && <span className="text-ink-3">{p.branch} </span>}{fmtClock(p.inTime)}</div>
                        ))}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {r.punches.map(p => (
                          <div key={p.branch}>
                            {p.outTime ? fmtClock(p.outTime) : <span className="text-yellow-800">Not punched out</span>}
                          </div>
                        ))}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {r.punches.map(p => {
                          const mins = workedMinutes(p.inTime, p.outTime)
                          return (
                            <div key={p.branch}>
                              {mins === null
                                ? <span className="text-ink-3" aria-label="No hours: not punched out">—</span>
                                : fmtDuration(mins)}
                            </div>
                          )
                        })}
                      </td>
                      <td className="py-2">
                        {STATUS_TEXT[r.status] ?? (r.status === 'holiday' ? r.holiday : '')}
                        {r.leave?.status === 'pending' && <span className="text-yellow-800"> Leave requested</span>}
                        {r.leave?.status === 'approved' && r.punches.length > 0 && <span className="text-ink-3"> On leave</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {applyOpen && (
        <ApplyLeaveModal
          today={today}
          onClose={() => setApplyOpen(false)}
          onApplied={() => { setApplyOpen(false); reload() }}
        />
      )}
    </section>
  )
}
