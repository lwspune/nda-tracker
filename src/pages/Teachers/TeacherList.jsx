import { useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { sortTeachersByName } from '../../lib/timetable'
import { groupStaff } from '../../lib/teachers/staffGroups'
import { PageHeader, EmptyState, Alert, CopyLinkBar } from '../../components/ui'
import { buildCaptureUrl, MY_PAGE_PATH } from '../../lib/routing'

const CARD = `card w-full text-left px-4 py-3 min-h-[44px] flex items-center justify-between gap-3
              hover:border-accent/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`

// Superadmin's list: every teacher record from Settings → Teachers, with a
// count of leave requests waiting on a decision; then every other employee
// the EIS pull has seen (staff_members, owner 2026-12-19), one card per
// person even when EIS lists them at both branches.
export default function TeacherList({ teachers, onOpen, onOpenStaff }) {
  const loadPending = useStore(s => s.loadPendingTeacherLeaves)
  const loadStaff = useStore(s => s.loadStaffList)
  const [pending, setPending] = useState({})
  const [error, setError] = useState(null)
  const [staff, setStaff] = useState([])
  const [staffError, setStaffError] = useState(null)

  useEffect(() => {
    let cancelled = false
    loadStaff().then(r => {
      if (cancelled) return
      if (!r.ok) { setStaffError(r.error); return }
      setStaff(groupStaff(r.staff))
    })
    return () => { cancelled = true }
  }, [loadStaff])

  useEffect(() => {
    let cancelled = false
    loadPending().then(r => {
      if (cancelled) return
      if (!r.ok) { setError(r.error); return }
      const counts = {}
      for (const l of r.leaves) counts[l.teacherId] = (counts[l.teacherId] ?? 0) + 1
      setPending(counts)
    })
    return () => { cancelled = true }
  }, [loadPending])

  const sorted = useMemo(() => sortTeachersByName(teachers), [teachers])
  const waiting = Object.values(pending).reduce((a, b) => a + b, 0)

  return (
    <div>
      <PageHeader
        title="Teachers"
        sub={`${sorted.length} teachers${staff.length ? ` · ${staff.length} other staff` : ''}${waiting ? ` · ${waiting} leave request${waiting === 1 ? '' : 's'} waiting` : ''}`}
      />
      <CopyLinkBar
        label="Teacher link"
        url={buildCaptureUrl(MY_PAGE_PATH, window.location.origin, import.meta.env.BASE_URL)}
        hint="Teachers sign in with their own login and see only their own page."
      />
      {error && <div className="mb-4"><Alert type="error">Could not load leave requests: {error}</Alert></div>}
      {staffError && <div className="mb-4"><Alert type="error">{staffError}</Alert></div>}
      {sorted.length === 0 ? (
        <EmptyState icon="🧑‍🏫" title="No teachers yet" sub="Add teachers in Settings → Teachers." />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map(t => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpen(t.id)}
                className={CARD}
              >
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold text-ink truncate">{t.name}</span>
                  {t.email && <span className="block text-[12px] text-ink-3 truncate">{t.email}</span>}
                </span>
                {pending[t.id] > 0 && (
                  <span className="shrink-0 text-[11px] font-semibold text-yellow-900 bg-yellow-100
                                   border border-yellow-300 rounded-full px-2 py-0.5">
                    {pending[t.id]} leave request{pending[t.id] === 1 ? '' : 's'}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      {staff.length > 0 && (
        <section aria-labelledby="other-staff-heading" className="mt-6">
          <h2 id="other-staff-heading" className="text-[15px] font-bold text-ink mb-1">Other staff</h2>
          <p className="text-[12.5px] text-ink-2 mb-3">Everyone else in EIS. In and out times only: no leave or lectures here.</p>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {staff.map(m => (
              <li key={m.key}>
                <button type="button" onClick={() => onOpenStaff(m)} className={CARD}>
                  <span className="min-w-0">
                    <span className="block text-[14px] font-semibold text-ink truncate">{m.name}</span>
                    <span className="block text-[12px] text-ink-3 truncate">{[m.roles.join(' / '), m.members.map(x => x.branch).join(', ')].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
