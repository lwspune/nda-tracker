import { useEffect, useState } from 'react'
import useStore from '../../store/useStore'
import { writtenTestStatus } from './statusLabel'
import UploadWrittenTestModal from './UploadWrittenTestModal'
import ReviewWrittenTestModal from './ReviewWrittenTestModal'
import AssignTeacher from './AssignTeacher'
import { sameEmail, teacherLabel } from '../../lib/writtenTests/assign'

// Written tests graded by PYQ Vault (2026-12-27; CROSS_APP_SYNC.md section 4).
// On the Exams page for admins (every test) and on the teacher's page (their
// own). targets: the subject and batch pairs this person may upload for.
// Graded in parts (2026-12-28): sheets go to PYQ Vault in rounds ("Add
// sheets"), the teacher reviews each round as it comes back, and publishing
// records the results; late sheets can be added and published again.
// An admin sees each test's teacher and can move it to another (2026-12-29).

const TONE = { green: 'text-green-800', amber: 'text-amber-800', neutral: 'text-ink-3' }

export default function WrittenTestsCard({ mode, email, targets, className = 'mt-5' }) {
  const tests = useStore(s => s.writtenTests) ?? []
  const exams = useStore(s => s.exams) ?? []
  const loadWrittenTests = useStore(s => s.loadWrittenTests)
  const deleteWrittenTest = useStore(s => s.deleteWrittenTest)
  const publish = useStore(s => s.publishWrittenTest)
  const teachers = useStore(s => s.timetableTeachers)
  const [uploadFor, setUploadFor] = useState(null)   // 'new' | the draft being continued
  const [reviewing, setReviewing] = useState(null)
  const [error, setError] = useState('')
  const [assigning, setAssigning] = useState(null)   // the test id whose teacher is being changed
  const [notice, setNotice] = useState('')

  useEffect(() => { loadWrittenTests?.() }, [loadWrittenTests])

  const mine = mode === 'teacher' ? tests.filter(t => sameEmail(t.createdBy, email)) : tests
  const examIds = new Set(exams.map(e => e.id))

  async function remove(t) {
    if (!window.confirm(`Delete "${t.name}" and its uploaded sheets?`)) return
    const r = await deleteWrittenTest(t)
    setError(r.ok ? '' : r.error)
  }
  async function rerecord(t) {
    const r = await publish(t, { mode, email, rerecord: true })
    setError(r.ok ? '' : r.error)
  }

  return (
    <div className={`card px-4 py-3 ${className}`} data-testid="written-tests">
      <div className="flex items-center gap-2">
        <h2 className="text-[13px] font-extrabold uppercase tracking-wide text-ink">Written tests graded by PYQ Vault</h2>
        <button type="button" className="btn btn-primary ml-auto min-h-[44px] px-3 text-[12.5px]" onClick={() => setUploadFor('new')} disabled={targets.length === 0}>
          Grade a written test
        </button>
      </div>
      {mine.length === 0 ? (
        <p className="mt-2 text-[12.5px] text-ink-3">Upload a test's paper and answer sheets, all at once or a few at a time. PYQ Vault grades them, you check the marks, and publishing records the results.</p>
      ) : (
        <ul className="mt-2 flex flex-col divide-y divide-border">
          {mine.map(t => {
            const st = writtenTestStatus(t, { hasExam: examIds.has(`exam_${t.id}`) })
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-[12.5px]">
                <div className="min-w-0">
                  <div className="font-semibold text-ink">{t.name}</div>
                  <div className="text-ink-3">{t.subject} · {t.batch} · {t.date}</div>
                  <div className={TONE[st.tone]}>{st.label}</div>
                  {mode !== 'teacher' && (
                    <div className="flex flex-wrap items-center gap-x-2 text-ink-3">
                      <span>Teacher: {teacherLabel(t.createdBy, teachers) || 'none'}</span>
                      {t.status !== 'approved' && assigning !== t.id && (
                        <button type="button" className="min-h-[32px] font-semibold text-accent hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                                onClick={() => { setAssigning(t.id); setNotice('') }} aria-label={`Change the teacher for ${t.name}`}>
                          Change
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="ml-auto flex gap-2">
                  {(t.rounds ?? []).some(r => r.status === 'graded') && (
                    <button type="button" className="btn btn-primary min-h-[40px] px-3" onClick={() => setReviewing(t)} aria-label={`Review marks for ${t.name}`}>Review marks</button>
                  )}
                  {t.status === 'approved' && !examIds.has(`exam_${t.id}`) && <button type="button" className="btn min-h-[40px] px-3" onClick={() => rerecord(t)}>Record results</button>}
                  {t.status === 'uploading' && <button type="button" className="btn btn-primary min-h-[40px] px-3" onClick={() => setUploadFor(t)} aria-label={`Continue uploading ${t.name}`}>Continue upload</button>}
                  {t.status !== 'uploading' && <button type="button" className="btn min-h-[40px] px-3" onClick={() => setUploadFor(t)} aria-label={`Add sheets to ${t.name}`}>Add sheets</button>}
                  {t.status === 'uploading' && <button type="button" className="btn min-h-[40px] px-3" onClick={() => remove(t)} aria-label={`Delete ${t.name}`}>Delete</button>}
                </div>
                {assigning === t.id && (
                  <AssignTeacher test={t} onCancel={() => setAssigning(null)}
                                 onDone={msg => { setAssigning(null); setNotice(msg) }} />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {error && <p role="alert" className="mt-2 text-[12.5px] text-red-800">{error}</p>}
      {notice && <p role="status" className="mt-2 text-[12.5px] text-green-800">{notice}</p>}
      {uploadFor && (
        <UploadWrittenTestModal targets={targets} mode={mode} email={email} test={uploadFor === 'new' ? null : uploadFor}
                                onClose={() => { setUploadFor(null); loadWrittenTests?.() }} onSent={() => setUploadFor(null)} />
      )}
      {reviewing && <ReviewWrittenTestModal test={reviewing} mode={mode} email={email} onClose={() => setReviewing(null)} />}
    </div>
  )
}
