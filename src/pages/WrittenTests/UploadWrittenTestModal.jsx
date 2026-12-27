import { useMemo, useState } from 'react'
import { ModalShell, Alert, Spinner } from '../../components/ui'
import useStore from '../../store/useStore'
import { buildOfflineRoster } from '../../lib/offlineRoster'
import { ACCEPT, uploadCompletion } from '../../lib/writtenTests/upload'

// Upload a written test for PYQ Vault to grade (2026-12-27): the question
// paper and each student's answer sheet, or a tick for absent. The roster is
// the batch's, so which sheet is whose is settled here, not read off a page.
//
// targets: [{ key, subject, batchName }] the person may choose from (a
// teacher's own subject and batch pairs; every pair for an admin).
export default function UploadWrittenTestModal({ targets, mode, email, onClose, onSaved }) {
  const studentProfiles = useStore(s => s.studentProfiles)
  const createWrittenTest = useStore(s => s.createWrittenTest)
  // Batch first (chips), then a short subject list for that batch: one list of
  // every subject x batch pair ran to dozens of rows for an admin.
  const batches = useMemo(() => [...new Set(targets.map(t => t.batchName))], [targets])
  const subjectsIn = b => targets.filter(t => t.batchName === b).map(t => t.subject)
  const [batch, setBatch] = useState(() => (batches.length === 1 ? batches[0] : ''))
  const [subject, setSubject] = useState(() => {
    const only = batches.length === 1 ? subjectsIn(batches[0]) : []
    return only.length === 1 ? only[0] : ''
  })
  const [name, setName] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [maxMarks, setMaxMarks] = useState('')
  const [paper, setPaper] = useState([])
  const [sheets, setSheets] = useState({})
  const [absent, setAbsent] = useState(() => new Set())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const target = targets.find(t => t.batchName === batch && t.subject === subject) ?? null
  const subjects = batch ? subjectsIn(batch) : []

  function pickBatch(b) {
    if (b === batch) return
    const only = subjectsIn(b)
    setBatch(b)
    setSubject(only.length === 1 ? only[0] : '')
    // A new batch is a new roster: sheets and ticks from the old one do not carry over.
    setSheets({})
    setAbsent(new Set())
  }
  // A sheet is filed and recorded under the student's LWS ID, so a student
  // without one cannot be graded here; they are named so the admin can fix it.
  const [roster, noId] = useMemo(() => {
    const all = target ? buildOfflineRoster(studentProfiles, [target.batchName]) : []
    return [all.filter(s => s.lwsId), all.filter(s => !s.lwsId)]
  }, [studentProfiles, target])
  const done = uploadCompletion({ roster, sheets, absentIds: absent })

  const toggleAbsent = id => setAbsent(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  async function save() {
    setSaving(true)
    setError('')
    const r = await createWrittenTest({
      form: { name, date, subject: target?.subject, batch: target?.batchName, maxMarks },
      paperFiles: paper, roster, sheets, absentIds: absent, mode, email,
    })
    setSaving(false)
    if (!r.ok) { setError(r.error); return }
    onSaved?.(r.id)
  }

  const footer = (
    <div className="flex items-center justify-end gap-2">
      <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={onClose} disabled={saving}>Cancel</button>
      <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={save}
              disabled={saving || !target || !done.complete || paper.length === 0}>
        {saving ? <><Spinner size="sm" /> Uploading…</> : 'Send to PYQ Vault'}
      </button>
    </div>
  )

  return (
    <ModalShell title="Grade a written test" onClose={() => !saving && onClose()} footer={footer} wide>
      <div className="flex flex-col gap-4 text-[13px]">
        <p className="text-ink-2">PYQ Vault grades every sheet against the paper. You then check each question before the marks become results.</p>
        <div className="flex flex-col gap-1">
          <span className="font-semibold" id="wt-batch-label">Batch</span>
          {batches.length ? (
            <div role="group" aria-labelledby="wt-batch-label" className="flex flex-wrap gap-2">
              {batches.map(b => {
                const on = b === batch
                return (
                  <button key={b} type="button" aria-pressed={on} onClick={() => pickBatch(b)}
                          className={`px-3 rounded-md text-[12px] font-mono border min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent
                            ${on ? 'bg-accent text-white border-accent' : 'bg-surface text-ink-2 border-border hover:border-accent hover:text-accent'}`}>
                    {b}
                  </button>
                )
              })}
            </div>
          ) : (
            <span className="text-ink-3">No batch to grade for yet.</span>
          )}
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-semibold">Subject</span>
          <select className="form-input min-h-[44px]" value={subject} disabled={!batch} onChange={e => setSubject(e.target.value)}>
            <option value="">{batch ? 'Pick the subject' : 'Pick a batch first'}</option>
            {subjects.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="font-semibold">Test name</span>
            <input className="form-input min-h-[44px]" value={name} onChange={e => setName(e.target.value)} maxLength={120} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Date written</span>
            <input type="date" className="form-input min-h-[44px]" value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Max marks</span>
            <input type="number" min="0.5" step="0.5" className="form-input min-h-[44px]" value={maxMarks} onChange={e => setMaxMarks(e.target.value)} />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">
            <span className="font-semibold">Question paper (PDF, Word or photos)</span>
            <input type="file" multiple accept={ACCEPT.paper} className="min-h-[44px]" onChange={e => setPaper(Array.from(e.target.files ?? []))} />
            {paper.length > 0 && <span className="text-ink-3">{paper.length} {paper.length === 1 ? 'file' : 'files'}</span>}
          </label>
        </div>

        {target && (
          <div className="flex flex-col gap-1">
            <span className="font-semibold">Answer sheets (PDF or photos, in page order)</span>
            {roster.length === 0 && <span className="text-ink-3">No students in {target.batchName}.</span>}
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {roster.map(s => {
                const files = sheets[s.lwsId] ?? []
                const isAbsent = absent.has(s.lwsId)
                return (
                  <li key={s.lwsId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <span className="min-w-[9rem] font-medium">{s.name}</span>
                    <input type="file" multiple accept={ACCEPT.sheet} disabled={isAbsent} aria-label={`Answer sheet for ${s.name}`}
                           onChange={e => setSheets(prev => ({ ...prev, [s.lwsId]: Array.from(e.target.files ?? []) }))} />
                    <span className="text-ink-3">{files.length ? `${files.length} ${files.length === 1 ? 'file' : 'files'}` : ''}</span>
                    <label className="ml-auto flex items-center gap-1.5 min-h-[44px]">
                      <input type="checkbox" checked={isAbsent} onChange={() => toggleAbsent(s.lwsId)} aria-label={`${s.name} was absent`} />
                      Absent
                    </label>
                  </li>
                )
              })}
            </ul>
            {noId.length > 0 && (
              <span className="text-amber-800">No LWS ID, so not on this test: {noId.map(s => s.name).join(', ')}. Add the ID on the student's profile.</span>
            )}
            {!done.complete && done.missing.length > 0 && (
              <span className="text-ink-3">Still to add a sheet or tick absent: {done.missing.length}</span>
            )}
          </div>
        )}
        {error && <Alert type="error">{error}</Alert>}
      </div>
    </ModalShell>
  )
}
