import { useState } from 'react'
import useStore from '../../store/useStore'
import UploadWrittenTestModal from './UploadWrittenTestModal'
import ReviewWrittenTestModal from './ReviewWrittenTestModal'
import AssignTeacher from './AssignTeacher'

// The buttons a written test offers at its stage, with the windows they open
// (2026-12-29). Shared by its card in the Exams list (WrittenTestRow, or the
// exam card once published) and by the teacher's card on My Lectures.
//
//   targets - the subject and batch pairs this person may upload for
//   hasExam - its results are recorded (`exam_<test id>` exists)
// An admin may move a test that is not published yet to another teacher.

export default function WrittenTestActions({ test: t, mode, email, targets = [], hasExam = false }) {
  const loadWrittenTests = useStore(s => s.loadWrittenTests)
  const deleteWrittenTest = useStore(s => s.deleteWrittenTest)
  const publish = useStore(s => s.publishWrittenTest)
  const [uploading, setUploading] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function remove() {
    if (!window.confirm(`Delete "${t.name}" and its uploaded sheets?`)) return
    const r = await deleteWrittenTest(t)
    setError(r.ok ? '' : r.error)
  }
  async function rerecord() {
    const r = await publish(t, { mode, email, rerecord: true })
    setError(r.ok ? '' : r.error)
  }

  const graded = (t.rounds ?? []).some(r => r.status === 'graded')
  return (
    <>
      <div className="sm:ml-auto flex flex-wrap items-center gap-2">
        {graded && (
          <button type="button" className={`btn ${t.status === 'approved' && hasExam ? '' : 'btn-primary'} min-h-[40px] px-3`}
                  onClick={() => setReviewing(true)} aria-label={`Review marks for ${t.name}`}>Review marks</button>
        )}
        {t.status === 'approved' && !hasExam && <button type="button" className="btn min-h-[40px] px-3" onClick={rerecord}>Record results</button>}
        {t.status === 'uploading' && <button type="button" className="btn btn-primary min-h-[40px] px-3" onClick={() => setUploading(true)} aria-label={`Continue uploading ${t.name}`}>Continue upload</button>}
        {t.status !== 'uploading' && <button type="button" className="btn min-h-[40px] px-3" onClick={() => setUploading(true)} aria-label={`Add sheets to ${t.name}`}>Add sheets</button>}
        {t.status === 'uploading' && <button type="button" className="btn btn-secondary min-h-[40px] px-3" onClick={remove} aria-label={`Delete ${t.name}`}>Delete</button>}
        {mode !== 'teacher' && t.status !== 'approved' && !assigning && (
          <button type="button" className="min-h-[40px] px-1 text-[12.5px] font-semibold text-accent hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
                  onClick={() => { setAssigning(true); setNotice('') }} aria-label={`Change the teacher for ${t.name}`}>
            Change teacher
          </button>
        )}
      </div>
      {assigning && (
        <div className="basis-full">
          <AssignTeacher test={t} onCancel={() => setAssigning(false)} onDone={msg => { setAssigning(false); setNotice(msg) }} />
        </div>
      )}
      {error && <p role="alert" className="basis-full text-[12.5px] text-red-800">{error}</p>}
      {notice && <p role="status" className="basis-full text-[12.5px] text-green-800">{notice}</p>}
      {uploading && (
        <UploadWrittenTestModal targets={targets} mode={mode} email={email} test={t}
                                onClose={() => { setUploading(false); loadWrittenTests?.() }} onSent={() => setUploading(false)} />
      )}
      {reviewing && <ReviewWrittenTestModal test={t} mode={mode} email={email} onClose={() => setReviewing(false)} />}
    </>
  )
}
