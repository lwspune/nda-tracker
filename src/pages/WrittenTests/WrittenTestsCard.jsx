import { useEffect } from 'react'
import useStore from '../../store/useStore'
import { writtenTestStatus } from './statusLabel'
import WrittenTestActions from './WrittenTestActions'
import { sameEmail, teacherLabel } from '../../lib/writtenTests/assign'

// Written tests graded by PYQ Vault (2026-12-27; CROSS_APP_SYNC.md section 4).
// On the Exams page for admins (every test) and on the teacher's page (their
// own). targets: the subject and batch pairs this person may upload for.
// Graded in parts (2026-12-28): sheets go to PYQ Vault in rounds ("Add
// sheets"), the teacher reviews each round as it comes back, and publishing
// records the results; late sheets can be added and published again.
// A new test starts from "+ Add a test" (pages/AddTest, 2026-12-29), so this
// card lists tests and shows nothing until there is one. Since 2026-12-29 the
// Exams page lists these tests in its one list instead (WrittenTestRow); this
// card stays on the teacher's My Lectures page. The buttons are shared
// (WrittenTestActions).

const TONE = { green: 'text-green-800', amber: 'text-amber-800', neutral: 'text-ink-3' }

export default function WrittenTestsCard({ mode, email, targets, className = 'mt-5' }) {
  const tests = useStore(s => s.writtenTests) ?? []
  const exams = useStore(s => s.exams) ?? []
  const loadWrittenTests = useStore(s => s.loadWrittenTests)
  const teachers = useStore(s => s.timetableTeachers)

  useEffect(() => { loadWrittenTests?.() }, [loadWrittenTests])

  const mine = mode === 'teacher' ? tests.filter(t => sameEmail(t.createdBy, email)) : tests
  const examIds = new Set(exams.map(e => e.id))

  if (mine.length === 0) return null

  return (
    <div className={`card px-4 py-3 ${className}`} data-testid="written-tests">
      <div className="flex items-center gap-2">
        <h2 className="text-[13px] font-extrabold uppercase tracking-wide text-ink">Written tests graded by PYQ Vault</h2>
      </div>
      <ul className="mt-2 flex flex-col divide-y divide-border">
        {mine.map(t => {
          const hasExam = examIds.has(`exam_${t.id}`)
          const st = writtenTestStatus(t, { hasExam })
          return (
            <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-[12.5px]">
              <div className="min-w-0">
                <div className="font-semibold text-ink">{t.name}</div>
                <div className="text-ink-3">{t.subject} · {t.batch} · {t.date}</div>
                <div className={TONE[st.tone]}>{st.label}</div>
                {mode !== 'teacher' && <div className="text-ink-3">Teacher: {teacherLabel(t.createdBy, teachers) || 'none'}</div>}
              </div>
              <WrittenTestActions test={t} mode={mode} email={email} targets={targets} hasExam={hasExam} />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
