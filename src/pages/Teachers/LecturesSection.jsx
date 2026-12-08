import { useEffect, useId, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Spinner } from '../../components/ui'
import { getTeacherLecturesForDate, withFilingStatus } from '../../lib/teacherDay'

// Daily lectures: the teacher's periods on one day and whether each was filed.
// Read-only — filing stays on My Lectures (teachers) and Attendance → Lecture
// log (office), so there is one place to file a period.
//
// Timetabled periods come from the CURRENT timetable (getTeacherLecturesForDate),
// so a past day shows today's routine; `filed` comes from lecture_submissions,
// which is stored. Extra classes have no slot, so they are rebuilt from this
// teacher's adhoc_ submissions, the same way /school-attendance does.
export default function LecturesSection({ teacher, today }) {
  const headingId = useId()
  const dateId = useId()
  const timetables = useStore(s => s.timetables)
  const mappings   = useStore(s => s.timetableMappings)
  const getSubmissionsForDate = useStore(s => s.getSubmissionsForDate)

  const [date, setDate] = useState(today)
  const [submissions, setSubmissions] = useState(null)

  useEffect(() => {
    let cancelled = false
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSubmissions(null)
    getSubmissionsForDate(date).then(r => { if (!cancelled) setSubmissions(r ?? []) })
    return () => { cancelled = true }
  }, [getSubmissionsForDate, date])

  const lectures = useMemo(() => {
    if (!submissions) return []
    const timetabled = withFilingStatus(
      getTeacherLecturesForDate({ teacherId: teacher.id, timetables, mappings, date }),
      submissions
    )
    const extra = submissions
      .filter(s => s.teacher_id === teacher.id && String(s.slot_id).startsWith('adhoc_'))
      .map(s => ({
        slotId: s.slot_id, batchName: s.batch_name, subject: s.subject ?? '—',
        adhoc: true, filed: true, absentCount: s.absent_count ?? 0,
      }))
    return [...timetabled, ...extra]
  }, [submissions, teacher.id, timetables, mappings, date])

  return (
    <section aria-labelledby={headingId} className="card px-4 py-4 md:px-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 id={headingId} className="text-[16px] font-bold text-ink">Daily lectures</h2>
        <div className="flex items-center gap-2">
          <label htmlFor={dateId} className="text-[12px] font-semibold text-ink-2">Day</label>
          <input id={dateId} type="date" className="form-input w-auto" value={date} max={today}
                 onChange={e => e.target.value && setDate(e.target.value)} />
        </div>
      </div>

      {submissions === null ? (
        <div className="py-6 text-center"><Spinner /></div>
      ) : lectures.length === 0 ? (
        <p className="text-[13px] text-ink-3">No periods on this day.</p>
      ) : (
        <ul className="space-y-2">
          {lectures.map(l => (
            <li key={`${l.slotId}|${l.batchName}`}
                className="flex flex-wrap items-center justify-between gap-2 border border-border rounded-lg px-3 py-2">
              <div className="min-w-0">
                <div className="text-[14px] font-semibold text-ink">{l.subject} · {l.batchName}</div>
                <div className="text-[12px] text-ink-3">
                  {l.adhoc ? 'Extra class' : `${l.startTime ?? ''} – ${l.endTime ?? ''}`}
                </div>
              </div>
              {l.filed ? (
                <span className="text-[11px] font-semibold text-green-900 bg-green-100 border border-green-300 rounded-full px-2 py-0.5">
                  Filed · {l.absentCount} absent
                </span>
              ) : (
                <span className="text-[11px] font-semibold text-yellow-900 bg-yellow-100 border border-yellow-300 rounded-full px-2 py-0.5">
                  Not filed
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
