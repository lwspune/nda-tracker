import { useState } from 'react'
import useStore from '../../store/useStore'
import PaperPicker from './PaperPicker'
import { DEFAULT_BANK_EXAM } from '../../lib/examPaper/bankExams'
import { validatePaperFiles } from '../../lib/examPaper/upload'
import { Alert, Spinner } from '../ui'

// Attach (or, while it waits, replace) the question paper of an exam that was
// uploaded without a tags file. PYQ Vault reads it later and adds the tags.
export default function AttachPaperModal({ exam, onClose }) {
  const attach = useStore(s => s.attachExamPaper)
  const prior = useStore(s => s.examPaperRequests[exam.id])
  const [files, setFiles] = useState([])
  const [bankExam, setBankExam] = useState(prior?.bankExam || DEFAULT_BANK_EXAM)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const ready = files.length > 0 && validatePaperFiles(files).ok

  async function save() {
    setSaving(true)
    setError('')
    const r = await attach(exam.id, files, bankExam)
    setSaving(false)
    if (r.ok) onClose()
    else setError(r.error)
  }

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center"
      style={{ background: 'rgba(15,18,45,0.55)', backdropFilter: 'blur(6px)' }}
      onClick={e => { if (e.target === e.currentTarget && !saving) onClose() }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="attach-paper-title"
        className="bg-surface rounded-2xl shadow-lg w-[560px] max-w-[95vw] max-h-[90vh] overflow-y-auto p-7">
        <div className="flex items-center justify-between mb-4">
          <h2 id="attach-paper-title" className="text-[18px] font-extrabold tracking-tight">
            {prior ? 'Replace question paper' : 'Attach question paper'}
          </h2>
          <button onClick={onClose} disabled={saving} aria-label="Close"
            className="text-ink-3 hover:text-ink text-[20px] leading-none">×</button>
        </div>
        <p className="text-[12.5px] text-ink-2 mb-4">
          <span className="font-semibold">{exam.name}</span> · {exam.questions.length} questions.
          PYQ Vault will read the paper and add each question's chapter, text and solution here.
          Grades are not changed.
        </p>

        <PaperPicker files={files} onFiles={setFiles} bankExam={bankExam} onBankExam={setBankExam} idPrefix="attach-paper" />

        {error && <div className="mt-4"><Alert type="error"><span>⚠️</span><span>{error}</span></Alert></div>}

        <div className="flex justify-end gap-3 mt-6">
          <button onClick={onClose} disabled={saving} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={!ready || saving} className="btn btn-primary">
            {saving ? <><Spinner size="sm" /> Uploading…</> : 'Attach paper'}
          </button>
        </div>
      </div>
    </div>
  )
}
