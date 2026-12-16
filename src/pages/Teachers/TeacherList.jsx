import { useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { sortTeachersByName } from '../../lib/timetable'
import { PageHeader, EmptyState, Alert } from '../../components/ui'

// Superadmin's list: every teacher record from Settings → Teachers, with a
// count of leave requests waiting on a decision.
export default function TeacherList({ teachers, onOpen }) {
  const loadPending = useStore(s => s.loadPendingTeacherLeaves)
  const [pending, setPending] = useState({})
  const [error, setError] = useState(null)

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
        sub={`${sorted.length} teachers${waiting ? ` · ${waiting} leave request${waiting === 1 ? '' : 's'} waiting` : ''}`}
      />
      {error && <div className="mb-4"><Alert type="error">Could not load leave requests: {error}</Alert></div>}
      {sorted.length === 0 ? (
        <EmptyState icon="🧑‍🏫" title="No teachers yet" sub="Add teachers in Settings → Teachers." />
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {sorted.map(t => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpen(t.id)}
                className="card w-full text-left px-4 py-3 min-h-[44px] flex items-center justify-between gap-3
                           hover:border-accent/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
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
    </div>
  )
}
