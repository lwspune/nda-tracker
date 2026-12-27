import { useEffect, useMemo, useState } from 'react'
import { ModalShell, Alert, Spinner } from '../../components/ui'
import useStore from '../../store/useStore'
import { sheetReview, planApproval, countedGrades } from '../../lib/writtenTests/review'
import { markedPageOverlays } from '../../lib/writtenTests/pages'
import { MarkedPages } from '../Homework/MarkedPaperReport'

// The teacher's review of a written test PYQ Vault graded (2026-12-27): for
// each student, each question with PYQ Vault's marks and reasons. Accept them,
// or change them: a change needs a comment, which goes to PYQ Vault only, and
// may carry a note the student sees. Approve records the results; Send back
// asks PYQ Vault to grade the whole test again.

const STATE_TEXT = { absent: 'Absent', needs_total: 'Needs a total', pending: 'To review', done: 'Reviewed', not_graded: 'Not graded' }

function Question({ row, onDecide }) {
  const [value, setValue] = useState(row.awarded === null ? '' : String(row.awarded))
  const [comment, setComment] = useState(row.teacherComment ?? '')
  const [note, setNote] = useState(row.studentNote ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const awarded = value.trim() === '' ? null : Number(value)
  const ai = row.aiAwarded
  const changed = (awarded ?? null) !== (ai ?? null)

  async function decide() {
    setBusy(true)
    setError('')
    const r = await onDecide(row, { awarded, comment, note })
    setBusy(false)
    if (!r.ok) setError(r.error)
  }

  return (
    <li className="px-3 py-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <span className="font-semibold">Q.{row.label}</span>
        <span className="text-ink-3">PYQ Vault: {row.aiOutcome === 'scored' ? `${ai} / ${row.maxMarks}` : `not attempted / ${row.maxMarks}`}</span>
        {row.decision && <span className="ml-auto text-[11.5px] font-semibold text-green-800">{row.decision === 'edited' ? 'Changed' : 'Accepted'}</span>}
      </div>
      {row.earned && <div className="text-green-800"><span aria-hidden="true">✓ </span><span className="sr-only">Earned: </span>{row.earned}</div>}
      {row.missing && <div className="text-red-800"><span aria-hidden="true">✗ </span><span className="sr-only">Missing: </span>{row.missing}</div>}
      {row.checkThis && <div className="text-amber-800"><span className="font-semibold">PYQ Vault was unsure: </span>{row.checkThis}</div>}
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="text-[11.5px] text-ink-3">Marks</span>
          <input type="number" min="0" max={row.maxMarks} step="0.5" className="form-input w-24 min-h-[40px]" value={value}
                 aria-label={`Marks for Q.${row.label}`} onChange={e => setValue(e.target.value)} />
        </label>
        <button type="button" className="btn btn-primary min-h-[40px] px-3 text-[12.5px]" onClick={decide} disabled={busy}>
          {busy ? <Spinner size="sm" /> : changed ? 'Save change' : 'Accept'}
        </button>
      </div>
      {changed && (
        <label className="flex flex-col gap-0.5">
          <span className="text-[11.5px] text-ink-3">Why you changed it (PYQ Vault only, the student never sees this)</span>
          <textarea className="form-input min-h-[60px]" maxLength={1000} value={comment} aria-label={`Why you changed Q.${row.label}`} onChange={e => setComment(e.target.value)} />
        </label>
      )}
      <label className="flex flex-col gap-0.5">
        <span className="text-[11.5px] text-ink-3">Note for the student (optional)</span>
        <input className="form-input min-h-[40px]" maxLength={300} value={note} aria-label={`Note for the student on Q.${row.label}`} onChange={e => setNote(e.target.value)} />
      </label>
      {error && <span role="alert" className="text-red-800">{error}</span>}
    </li>
  )
}

function TypedTotal({ test, sheet, onSave }) {
  const [total, setTotal] = useState(sheet.manualTotal === null ? '' : String(sheet.manualTotal))
  const [comment, setComment] = useState(sheet.manualComment ?? '')
  const [error, setError] = useState('')
  async function save() {
    const r = await onSave(Number(total), comment)
    setError(r.ok ? '' : r.error)
  }
  return (
    <div className="flex flex-col gap-2">
      <Alert type="warning">PYQ Vault could not grade this sheet: {sheet.unreadableReason}. Mark it yourself and type the total.</Alert>
      <div className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-0.5">
          <span className="text-[11.5px] text-ink-3">Total out of {test.maxMarks}</span>
          <input type="number" min="0" max={test.maxMarks} step="0.5" className="form-input w-28 min-h-[40px]" value={total} onChange={e => setTotal(e.target.value)} aria-label="Total marks" />
        </label>
        <input className="form-input min-h-[40px] flex-1" placeholder="Comment for PYQ Vault (optional)" value={comment} onChange={e => setComment(e.target.value)} />
        <button type="button" className="btn btn-primary min-h-[40px] px-3 text-[12.5px]" onClick={save} disabled={total === ''}>Save total</button>
      </div>
      {error && <span role="alert" className="text-red-800">{error}</span>}
    </div>
  )
}

export default function ReviewWrittenTestModal({ test, mode, email, onClose }) {
  const detail = useStore(s => s.writtenTestDetail[test.id])
  const load = useStore(s => s.loadWrittenTestDetail)
  const decideQuestion = useStore(s => s.decideQuestion)
  const setSheetTotal = useStore(s => s.setSheetTotal)
  const sendBack = useStore(s => s.sendBackWrittenTest)
  const approve = useStore(s => s.approveWrittenTest)
  const [picked, setPicked] = useState(null)
  const [sendingBack, setSendingBack] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { if (!detail) load(test.id) }, [detail, load, test.id])

  const sheets = useMemo(() => detail?.sheets ?? [], [detail])
  const current = sheets.find(s => s.lwsId === picked) ?? sheets.find(s => !s.absent) ?? null
  const plan = detail ? planApproval(test, sheets, detail.grades) : { blockers: ['Loading…'] }

  async function doApprove() {
    setBusy(true); setError('')
    const r = await approve(test, { mode, email })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onClose()
  }
  async function doSendBack() {
    setBusy(true); setError('')
    const r = await sendBack(test.id, reason)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onClose()
  }

  const footer = (
    <div className="flex flex-col gap-2">
      {plan.blockers.length > 0 && detail && <p className="text-[12px] text-ink-3">Before approving: {plan.blockers.join(' ')}</p>}
      {sendingBack && (
        <textarea className="form-input min-h-[60px] text-[13px]" placeholder="What should PYQ Vault grade differently? (for example, the scheme for Q.4)"
                  value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} aria-label="Why send it back" />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {sendingBack
          ? <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={doSendBack} disabled={busy || !reason.trim()}>Send back to PYQ Vault</button>
          : <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={() => setSendingBack(true)} disabled={busy}>Send back…</button>}
        <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={doApprove} disabled={busy || plan.blockers.length > 0}>
          Approve and record results
        </button>
      </div>
    </div>
  )

  return (
    <ModalShell title={`Review: ${test.name}`} onClose={onClose} footer={footer} wide>
      {!detail ? (
        <div className="flex items-center gap-2 text-ink-3"><Spinner size="sm" /> Loading the grades…</div>
      ) : (
        <div className="flex flex-col gap-3 text-[12.5px]">
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Student</span>
            <select className="form-input min-h-[44px]" value={current?.lwsId ?? ''} onChange={e => setPicked(e.target.value)}>
              {sheets.map(s => (
                <option key={s.lwsId} value={s.lwsId} disabled={s.absent}>
                  {s.name} · {STATE_TEXT[sheetReview(s, detail.grades[s.lwsId]).state]}
                </option>
              ))}
            </select>
          </label>
          {current && !current.graded && current.unreadableReason && (
            <TypedTotal key={current.lwsId} test={test} sheet={current} onSave={(t, c) => setSheetTotal(test.id, current.lwsId, t, c)} />
          )}
          {current?.graded && (
            <>
              <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                {countedGrades(detail.grades[current.lwsId] ?? [], test.scheme?.choices ?? []).map(row => (
                  <Question key={`${current.lwsId}-${row.label}`} row={row} onDecide={(r, d) => decideQuestion(test.id, r, d)} />
                ))}
              </ul>
              {(detail.grades[current.lwsId] ?? []).filter(r => r.outcome === 'not_counted').map(r => (
                <p key={r.label} className="text-ink-3">Q.{r.label} not counted: {r.missing}</p>
              ))}
              <MarkedPages title="Marked pages" pages={markedPageOverlays({
                testId: test.id, lwsId: current.lwsId, markedPages: current.markedPages, pagesRemoved: Boolean(current.pagesDeletedAt),
                counted: countedGrades(detail.grades[current.lwsId] ?? [], test.scheme?.choices ?? []),
                marks: detail.scores[current.lwsId], urls: detail.pageUrls,
              })} />
            </>
          )}
          {error && <Alert type="error">{error}</Alert>}
        </div>
      )}
    </ModalShell>
  )
}
