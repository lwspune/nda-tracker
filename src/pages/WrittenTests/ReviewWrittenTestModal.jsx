import { useEffect, useMemo, useState } from 'react'
import { ModalShell, Alert, Spinner } from '../../components/ui'
import useStore from '../../store/useStore'
import { sheetReview, planPublish, countedGrades, splitForReview } from '../../lib/writtenTests/review'
import { absentByBatch, batchRoster } from '../../lib/writtenTests/batches'
import { markedPageOverlays } from '../../lib/writtenTests/pages'
import { MarkedPages } from '../Homework/MarkedPaperReport'
import { chapterStrength, classChapterStrength } from '../../lib/writtenTests/chapters'
import ChapterStrength from './ChapterStrength'
import AnswerStrip from './AnswerStrip'
import { answerStrips, stripImages } from '../../lib/writtenTests/answerStrips'

// The teacher's review of a written test PYQ Vault graded (2026-12-27): for
// each student, each question with PYQ Vault's marks and reasons. Accept them,
// or change them: a change needs a comment, which goes to PYQ Vault only, and
// may carry a note the student sees. Send back asks PYQ Vault to grade the
// whole test again (before the first publish only).
//
// Graded in parts (2026-12-28): sheets come back round by round. Publish
// records the results and opens the students' reports, after a confirm that
// names the students with no sheet (recorded absent). Late sheets can be
// reviewed and published again; a published sheet is read-only.
//
// Chapter bars (2026-12-28), when PYQ Vault matched the questions to bank
// chapters: the picked student's, from the marks as they stand, and the
// class's, pooled over every graded sheet, behind a toggle.
//
// Each question shows the student's answer cut from the marked page, found by
// where PYQ Vault put that question's marks (answerStrips.js, 2026-12-28).
//
// Full marks fold away (2026-12-29): only questions below full marks, unanswered
// ones and full-mark ones PYQ Vault was unsure about are listed; the rest sit
// under one folded line, each openable. Unopened ones are saved on publish as
// not checked by the teacher (review.js isFullMarks).

const STATE_TEXT = {
  absent: 'Absent', no_sheet: 'No sheet', not_sent: 'Not sent yet', with_vault: 'With PYQ Vault', needs_total: 'Needs a total',
  pending: 'To review', done: 'Reviewed', published: 'Published', not_graded: 'Not graded',
}
const OPENABLE = new Set(['needs_total', 'pending', 'done', 'published'])

function PublishedQuestion({ row, strips }) {
  return (
    <li className="px-3 py-2 flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <span className="font-semibold">Q.{row.label}</span>
        <span className="text-ink-2">{row.outcome === 'scored' ? `${row.awarded} / ${row.maxMarks}` : `not attempted / ${row.maxMarks}`}</span>
        {row.decision === 'edited' && <span className="ml-auto text-[11.5px] font-semibold text-ink-3">Changed by you</span>}
      </div>
      <AnswerStrip strips={strips} label={row.label} />
      {row.studentNote && <div className="text-ink-3">Note for the student: {row.studentNote}</div>}
    </li>
  )
}

function Question({ row, strips, onDecide }) {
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
        {!row.decision && row.checkThis && row.aiOutcome === 'scored' && Number(row.aiAwarded) === Number(row.maxMarks) && (
          <span className="ml-auto text-[11.5px] font-semibold text-amber-800">Full marks · check</span>
        )}
      </div>
      <AnswerStrip strips={strips} label={row.label} />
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

function FullMarksFold({ rows, renderQuestion }) {
  const [open, setOpen] = useState(false)
  const [checking, setChecking] = useState(() => new Set())
  const n = rows.length
  return (
    <div className="flex flex-col rounded-lg border border-border">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
              className="flex items-center gap-2 px-3 min-h-[48px] text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
        <span className="font-semibold text-green-800"><span aria-hidden="true">✓ </span>{n} {n === 1 ? 'question' : 'questions'} got full marks</span>
        <span className="ml-auto font-semibold text-accent">{open ? 'Hide' : 'Show'} <span aria-hidden="true">{open ? '▴' : '▾'}</span></span>
      </button>
      {!open && <p className="px-3 pb-2 text-ink-3">They keep PYQ Vault&rsquo;s marks when you publish. Open any one to check it.</p>}
      {open && (
        <ul className="flex flex-col divide-y divide-border border-t border-border">
          {rows.map(row => (checking.has(row.label) ? renderQuestion(row) : (
            <li key={row.label} className="px-3 py-1 flex items-center gap-2">
              <span className="font-semibold">Q.{row.label}</span>
              <span className="text-ink-3">{row.awarded ?? row.aiAwarded} / {row.maxMarks}</span>
              {row.decision && <span className="text-[11.5px] font-semibold text-green-800">{row.decision === 'edited' ? 'Changed' : 'Accepted'}</span>}
              <button type="button" aria-label={`Check Q.${row.label}`} aria-expanded="false"
                      onClick={() => setChecking(c => new Set(c).add(row.label))}
                      className="ml-auto min-h-[40px] px-2 font-semibold text-accent hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                Check <span aria-hidden="true">▾</span>
              </button>
            </li>
          )))}
        </ul>
      )}
    </div>
  )
}

export default function ReviewWrittenTestModal({ test, mode, email, onClose }) {
  const detail = useStore(s => s.writtenTestDetail[test.id])
  const load = useStore(s => s.loadWrittenTestDetail)
  const decideQuestion = useStore(s => s.decideQuestion)
  const setSheetTotal = useStore(s => s.setSheetTotal)
  const sendBack = useStore(s => s.sendBackWrittenTest)
  const publish = useStore(s => s.publishWrittenTest)
  const studentProfiles = useStore(s => s.studentProfiles)
  const [picked, setPicked] = useState(null)
  const [confirming, setConfirming] = useState(false)
  const [sendingBack, setSendingBack] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [classOpen, setClassOpen] = useState(false)

  useEffect(() => { if (!detail) load(test.id) }, [detail, load, test.id])

  const sheets = useMemo(() => detail?.sheets ?? [], [detail])
  const rounds = useMemo(() => detail?.rounds ?? {}, [detail])
  const stateOf = s => sheetReview(s, detail?.grades?.[s.lwsId], rounds).state
  const current = sheets.find(s => s.lwsId === picked)
    ?? sheets.find(s => ['pending', 'needs_total'].includes(stateOf(s)))
    ?? sheets.find(s => OPENABLE.has(stateOf(s))) ?? null
  // Students of the test's batches with no sheet row at all: recorded absent on publish.
  const missing = useMemo(() => {
    const have = new Set(sheets.map(s => s.lwsId))
    return batchRoster(studentProfiles ?? {}, test.batch)
      .filter(s => s.lwsId && !have.has(s.lwsId)).map(s => ({ lwsId: s.lwsId, name: s.name }))
  }, [sheets, studentProfiles, test.batch])
  const plan = detail ? planPublish(test, sheets, detail.grades, rounds, missing) : { blockers: ['Loading…'], absent: [], students: [], toPublish: 0 }
  const perBatch = absentByBatch(studentProfiles ?? {}, test.batch, plan.absent)
  const noneFrom = perBatch.filter(b => b.total > 0 && b.absent === b.total).map(b => b.batch)
  const again = test.status === 'approved'
  const canSendBack = test.status === 'open' && Object.values(rounds).every(st => st === 'graded')
  const currentPublished = current ? stateOf(current) === 'published' : false
  const counted = current ? countedGrades(detail?.grades?.[current.lwsId] ?? [], test.scheme?.choices ?? []) : []
  const sheetMarks = current ? detail?.marks?.[current.lwsId] ?? [] : []
  const split = splitForReview(counted)
  const stripsFor = row => (current?.pagesDeletedAt ? null : stripImages({
    testId: test.id, lwsId: current.lwsId, urls: detail.pageUrls, counted, marks: sheetMarks,
    strips: answerStrips(sheetMarks, row.label),
  }))
  const questionFor = row => (
    <Question key={`${current.lwsId}-${row.label}`} row={row} strips={stripsFor(row)} onDecide={(r, d) => decideQuestion(test.id, r, d)} />
  )
  const classChapters = useMemo(() => classChapterStrength(
    sheets.filter(s => s.graded && !s.absent).map(s => detail?.grades?.[s.lwsId] ?? []), test.scheme,
  ), [sheets, detail, test.scheme])

  // Publish stays clickable and says what is left (the tracker draws no
  // disabled style, 2026-12-28).
  function askPublish() {
    if (plan.blockers.length) { setError(`Before publishing: ${plan.blockers.join(' ')}`); return }
    setError('')
    setConfirming(true)
  }
  async function doPublish() {
    setBusy(true); setError('')
    const r = await publish(test, { mode, email, missing })
    setBusy(false)
    if (!r.ok) { setError(r.error); setConfirming(false); return }
    onClose()
  }
  async function doSendBack() {
    setBusy(true); setError('')
    const r = await sendBack(test.id, reason)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onClose()
  }

  const footer = confirming ? (
    <div className="flex flex-col gap-2">
      <p className="text-[13px] text-ink">
        {again ? 'Publish again' : 'Publish results'} for {plan.students.length} {plan.students.length === 1 ? 'student' : 'students'}? Students see their reports and the marks are recorded.
      </p>
      {plan.absent.length > 0 && <p className="text-[13px] text-amber-800">Recorded absent (no sheet): {plan.absent.join(', ')}.</p>}
      {plan.absent.length > 0 && perBatch.length > 0 && (
        <p className="text-[13px] text-amber-800">Absent by batch: {perBatch.map(b => `${b.batch} ${b.absent} of ${b.total}`).join(', ')}.</p>
      )}
      {noneFrom.length > 0 && (
        <p className="text-[13px] font-semibold text-red-800">No sheet from anyone in {noneFrom.join(' or ')}. If they have not written the test yet, cancel and publish later.</p>
      )}
      {plan.unchecked > 0 && (
        <p className="text-[13px] text-ink-3">
          {plan.unchecked === 1 ? '1 full-mark question you did not check keeps' : `${plan.unchecked} full-mark questions you did not check keep`} PYQ Vault&rsquo;s marks, saved as not checked by you.
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={doPublish} disabled={busy}>
          {busy ? <><Spinner size="sm" /> Publishing…</> : 'Yes, publish'}
        </button>
      </div>
    </div>
  ) : (
    <div className="flex flex-col gap-2">
      {sendingBack && (
        <textarea className="form-input min-h-[60px] text-[13px]" placeholder="What should PYQ Vault grade differently? (for example, the scheme for Q.4)"
                  value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} aria-label="Why send it back" />
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {canSendBack && (sendingBack
          ? <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={doSendBack} disabled={busy || !reason.trim()}>Send back to PYQ Vault</button>
          : <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={() => setSendingBack(true)} disabled={busy}>Send back…</button>)}
        <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={askPublish} disabled={busy || !detail}>
          {again ? 'Publish again' : 'Publish results'}
        </button>
      </div>
    </div>
  )

  return (
    <ModalShell title={`Review: ${test.name}`} onClose={onClose} footer={footer} fullScreen>
      {!detail ? (
        <div className="flex items-center gap-2 text-ink-3"><Spinner size="sm" /> Loading the grades…</div>
      ) : (
        <div className="flex flex-col gap-3 text-[12.5px]">
          {classChapters.length > 0 && (
            <div className="flex flex-col gap-2 rounded-lg border border-border px-3 py-2">
              <button type="button" onClick={() => setClassOpen(o => !o)} aria-expanded={classOpen}
                      className="self-start min-h-[40px] font-semibold text-accent hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
                The class, chapter by chapter <span aria-hidden="true">{classOpen ? '▴' : '▾'}</span>
              </button>
              {classOpen && <ChapterStrength chapters={classChapters} title="The class, chapter by chapter" students />}
            </div>
          )}
          <label className="flex flex-col gap-1">
            <span className="font-semibold">Student</span>
            <select className="form-input min-h-[44px]" value={current?.lwsId ?? ''} onChange={e => setPicked(e.target.value)}>
              {sheets.map(s => (
                <option key={s.lwsId} value={s.lwsId} disabled={!OPENABLE.has(stateOf(s))}>
                  {s.name} · {STATE_TEXT[stateOf(s)]}
                </option>
              ))}
            </select>
          </label>
          {currentPublished && <p className="font-semibold text-green-800">Published. Marks can no longer change.</p>}
          {currentPublished && !current.graded && current.manualTotal !== null && (
            <p>Total you typed: {current.manualTotal} / {test.maxMarks}</p>
          )}
          {current && !currentPublished && !current.graded && current.unreadableReason && (
            <TypedTotal key={current.lwsId} test={test} sheet={current} onSave={(t, c) => setSheetTotal(test.id, current.lwsId, t, c)} />
          )}
          {current?.graded && (
            <>
              <ChapterStrength chapters={chapterStrength(detail.grades[current.lwsId] ?? [], test.scheme)} />
              {currentPublished ? (
                <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                  {counted.map(row => <PublishedQuestion key={`${current.lwsId}-${row.label}`} row={row} strips={stripsFor(row)} />)}
                </ul>
              ) : (
                <>
                  <h3 className="font-semibold text-[13px]">To review · {split.review.length} {split.review.length === 1 ? 'question' : 'questions'}</h3>
                  {split.review.length > 0 && (
                    <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
                      {split.review.map(questionFor)}
                    </ul>
                  )}
                  {split.review.every(r => r.decision) && (
                    <p className="font-semibold text-green-800">{split.review.length ? 'Nothing left to review.' : 'Nothing below full marks.'}</p>
                  )}
                  {split.fullMarks.length > 0 && <FullMarksFold key={current.lwsId} rows={split.fullMarks} renderQuestion={questionFor} />}
                </>
              )}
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
