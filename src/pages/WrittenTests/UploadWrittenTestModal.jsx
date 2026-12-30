import { useEffect, useMemo, useState } from 'react'
import { ModalShell, Spinner } from '../../components/ui'
import useStore from '../../store/useStore'
import { batchRoster, commonSubjects, joinBatches, testBatches } from '../../lib/writtenTests/batches'
import DriveLinkBox from './DriveLinkBox'
import { ACCEPT, sheetProgress, progressText } from '../../lib/writtenTests/upload'

// Upload a written test for PYQ Vault to grade (2026-12-27): the question
// paper and each student's answer sheet, or a tick for absent. The roster is
// the batch's, so which sheet is whose is settled here, not read off a page.
//
// Saved as it goes (2026-12-28): the details and paper make a draft first,
// then each sheet uploads the moment it is picked and each Absent tick is
// saved at once, so a teacher can close this and finish another day
// ("Continue upload" on the card, which passes the draft as `test`).
//
// Graded in parts (2026-12-28): Send takes the sheets uploaded so far as a
// round; the rest can be added and sent later ("Add sheets" on the card opens
// this again). A sent sheet is locked here and shows where it is.
//
// targets: [{ key, subject, batchName }] the person may choose from (a
// teacher's own subject and batch pairs; every pair for an admin).
export default function UploadWrittenTestModal({ targets, mode, email, test = null, onClose, onSent }) {
  const [testId, setTestId] = useState(test?.id ?? null)
  const [info, setInfo] = useState(() => (test
    ? { name: test.name, date: test.date, subject: test.subject, batch: test.batch, maxMarks: test.maxMarks, paperCount: (test.paperFiles ?? []).length }
    : null))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const close = () => { if (!busy) onClose() }

  return testId ? (
    <SheetsStep testId={testId} info={info} draft={test} isDraft={!!test} setBusy={setBusy}
                error={error} setError={setError} onClose={close} onSent={onSent} />
  ) : (
    <DetailsStep targets={targets} mode={mode} email={email} busy={busy} setBusy={setBusy}
                 error={error} setError={setError} onClose={close}
                 onStarted={(id, saved) => { setInfo(saved); setTestId(id) }} />
  )
}

function DetailsStep({ targets, mode, email, busy, setBusy, error, setError, onClose, onStarted }) {
  const startWrittenTest = useStore(s => s.startWrittenTest)
  // Batches first (chips, one or more that wrote the same paper), then a short
  // list of the subjects they share: one list of every subject x batch pair ran
  // to dozens of rows for an admin.
  const batches = useMemo(() => [...new Set(targets.map(t => t.batchName))], [targets])
  const [picked, setPicked] = useState(() => (batches.length === 1 ? batches : []))
  const [subject, setSubject] = useState(() => {
    const only = batches.length === 1 ? commonSubjects(targets, batches) : []
    return only.length === 1 ? only[0] : ''
  })
  const [name, setName] = useState('')
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [maxMarks, setMaxMarks] = useState('')
  const [paper, setPaper] = useState([])

  const batch = joinBatches(batches, picked)
  const subjects = commonSubjects(targets, picked)

  function toggleBatch(b) {
    const next = picked.includes(b) ? picked.filter(x => x !== b) : [...picked, b]
    const shared = commonSubjects(targets, next)
    setPicked(next)
    if (!shared.includes(subject)) setSubject(shared.length === 1 ? shared[0] : '')
  }

  async function save() {
    setBusy(true)
    setError('')
    const form = { name, date, subject, batch, maxMarks }
    const r = await startWrittenTest({ form, paperFiles: paper, mode, email })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    onStarted(r.id, { name: name.trim(), date, subject, batch, maxMarks: Number(maxMarks), paperCount: paper.length })
  }

  // The reason sits in the footer, beside the button, so it is in view however far the form is scrolled.
  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error && <p role="alert" className="basis-full text-right text-[13px] text-red-800">{error}</p>}
      <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={onClose} disabled={busy}>Cancel</button>
      <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={save}
              disabled={busy}>
        {busy ? <><Spinner size="sm" /> Saving…</> : 'Save and add sheets'}
      </button>
    </div>
  )

  return (
    <ModalShell title="Grade a written test" onClose={onClose} footer={footer} wide>
      <div className="flex flex-col gap-4 text-[13px]">
        <p className="text-ink-2">PYQ Vault grades every sheet against the paper. You then check each question before the marks become results. Sheets are saved as you add them, so you can finish later.</p>
        <div className="flex flex-col gap-1">
          <span className="font-semibold" id="wt-batch-label">Batches <span className="font-normal text-ink-3">(pick one or more that wrote this same paper)</span></span>
          {batches.length ? (
            <div role="group" aria-labelledby="wt-batch-label" className="flex flex-wrap gap-2">
              {batches.map(b => {
                const on = picked.includes(b)
                return (
                  <button key={b} type="button" aria-pressed={on} onClick={() => toggleBatch(b)}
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
          <select className="form-input min-h-[44px]" value={subject} disabled={!subjects.length} onChange={e => setSubject(e.target.value)}>
            <option value="">{picked.length ? 'Pick the subject' : 'Pick a batch first'}</option>
            {subjects.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        {picked.length > 1 && !subjects.length && (
          <p role="status" className="-mt-2 text-amber-800">These batches have no subject in common. Take one off to pick a subject.</p>
        )}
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
      </div>
    </ModalShell>
  )
}

const files = n => `${n} ${n === 1 ? 'file' : 'files'}`
// The batch shows only when the test has several.
const StudentName = ({ student, showBatch }) => (
  <span className="min-w-[9rem] font-medium">
    {student.name}
    {showBatch && <span className="block font-mono text-[11px] font-normal text-ink-3">{student.batches.join(', ')}</span>}
  </span>
)
const sheetsWord = n => `${n} ${n === 1 ? 'sheet' : 'sheets'}`
const LOCKED_TEXT = { with_vault: 'With PYQ Vault', graded: 'Graded, to review', published: 'Published' }

function SheetsStep({ testId, info, draft, isDraft, setBusy, error, setError, onClose, onSent }) {
  const studentProfiles = useStore(s => s.studentProfiles)
  const loadWrittenTestDetail = useStore(s => s.loadWrittenTestDetail)
  const addPages = useStore(s => s.addWrittenTestPages)
  const removePage = useStore(s => s.removeWrittenTestPage)
  const signFiles = useStore(s => s.signWrittenTestFiles)
  const setAbsent = useStore(s => s.setWrittenTestAbsent)
  const removeSheet = useStore(s => s.removeWrittenTestSheet)
  const sendWrittenTest = useStore(s => s.sendWrittenTest)
  const [saved, setSaved] = useState(isDraft ? null : [])   // null while a draft loads
  const [rounds, setRounds] = useState({})                   // round -> status
  const [rowBusy, setRowBusy] = useState({})                // lwsId -> 'Uploading…' | 'Saving…'
  const [rowError, setRowError] = useState({})
  const [sending, setSending] = useState(false)
  const [open, setOpen] = useState({})                      // lwsId -> pages shown
  const [driveLink, setDriveLink] = useState(draft?.driveLink ?? null)
  const [linkNote, setLinkNote] = useState(false)           // Send tapped with a link and no sheets

  useEffect(() => {
    if (!isDraft) return
    let live = true
    loadWrittenTestDetail(testId).then(d => {
      if (!live) return
      if (!d) { setError('Could not load what was saved. Close and try again.'); setSaved([]); return }
      setSaved(d.sheets.map(s => ({ lwsId: s.lwsId, name: s.name, absent: s.absent, files: s.files, round: s.round ?? null, publishedAt: s.publishedAt ?? null })))
      setRounds(d.rounds ?? {})
    })
    return () => { live = false }
  }, [isDraft, testId, loadWrittenTestDetail, setError])

  // A sheet is filed and recorded under the student's LWS ID, so a student
  // without one cannot be graded here; they are named so the admin can fix it.
  const [roster, noId] = useMemo(() => {
    const all = batchRoster(studentProfiles, info?.batch)
    return [all.filter(s => s.lwsId), all.filter(s => !s.lwsId)]
  }, [studentProfiles, info])
  const severalBatches = testBatches(info?.batch).length > 1
  const list = saved ?? []
  const savedOf = id => list.find(s => s.lwsId === id) ?? null
  const progress = sheetProgress({ roster, saved: list, rounds })
  const anyBusy = Object.keys(rowBusy).length > 0

  const working = anyBusy || sending
  // The parent's close (the X) is blocked while anything is in flight; this
  // step's own buttons read `working` directly, in the same render.
  useEffect(() => { setBusy(working) }, [working, setBusy])

  const put = (id, row) => setSaved(prev => [...(prev ?? []).filter(s => s.lwsId !== id), ...(row ? [row] : [])])
  const mark = (id, label) => setRowBusy(prev => {
    const next = { ...prev }
    if (label) next[id] = label
    else delete next[id]
    return next
  })

  async function run(student, label, action) {
    mark(student.lwsId, label)
    setRowError(prev => ({ ...prev, [student.lwsId]: '' }))
    const r = await action()
    mark(student.lwsId, null)
    if (r.ok) put(student.lwsId, r.sheet)
    else {
      if (r.cleared) put(student.lwsId, null)
      setRowError(prev => ({ ...prev, [student.lwsId]: r.error }))
    }
  }

  const pick = (student, picked) => {
    if (picked.length === 0) return
    // Adds after the pages already saved (2026-12-28); it never replaces them.
    run(student, 'Uploading…', () => addPages(testId, student, picked, savedOf(student.lwsId)))
  }
  const toggleAbsent = student => {
    const old = savedOf(student.lwsId)
    run(student, 'Saving…', () => setAbsent(testId, student, !old?.absent, old))
  }
  const remove = sheet => run(sheet, 'Removing…', async () => {
    const r = await removeSheet(testId, sheet)
    return r.ok ? { ok: true, sheet: null } : r
  })
  const removeOne = (student, path) => run(student, 'Removing…', () => removePage(testId, student, savedOf(student.lwsId), path))
  const removeAll = student => {
    if (!window.confirm(`Remove all pages for ${student.name}?`)) return
    remove(savedOf(student.lwsId))
  }

  // The buttons stay clickable and say what is missing (2026-12-28): the
  // tracker draws no disabled style, so a switched-off button looked like a
  // broken one ("button not clicking").
  async function send() {
    if (progress.toSend === 0) {
      if (driveLink) { setError(''); setLinkNote(true) }
      else setError('No sheets uploaded yet. For a Google Drive folder, use "Send link to PYQ Vault" above.')
      return
    }
    setLinkNote(false)
    setSending(true)
    setError('')
    const r = await sendWrittenTest(testId)
    setSending(false)
    if (!r.ok) { setError(r.error); return }
    onSent?.(testId)
  }

  const footer = (
    <div className="flex flex-wrap items-center justify-end gap-2">
      {error && <p role="alert" className="basis-full text-right text-[13px] text-red-800">{error}</p>}
      {linkNote && progress.toSend === 0 && <p role="status" className="basis-full text-right text-[13px] text-green-800">Your Drive link is already with PYQ Vault. You can close this.</p>}
      <button type="button" className="btn min-h-[44px] px-4 text-[13px]" onClick={onClose} disabled={working}>Finish later</button>
      <button type="button" className="btn btn-primary min-h-[44px] px-4 text-[13px]" onClick={send}
              disabled={working || saved === null}>
        {sending ? <><Spinner size="sm" /> Sending…</> : progress.toSend ? `Send ${sheetsWord(progress.toSend)} to PYQ Vault` : 'Send to PYQ Vault'}
      </button>
    </div>
  )

  return (
    <ModalShell title="Grade a written test" onClose={onClose} footer={footer} wide>
      <div className="flex flex-col gap-4 text-[13px]">
        {info && (
          <div>
            <div className="font-semibold text-ink">{info.name}</div>
            <div className="text-ink-3">{info.subject} · {info.batch} · {info.date} · {info.maxMarks} marks · paper: {files(info.paperCount)}</div>
          </div>
        )}
        <DriveLinkBox testId={testId} link={draft?.driveLink ?? null} pulled={!!draft?.drivePulledAt}
                      onLink={l => { setDriveLink(l); setLinkNote(false); setError('') }} />
        <p className="text-ink-2">Or add each student's sheet here. Each sheet is saved as soon as you pick it. Send the sheets you have now and the rest later: results reach students only when you publish them.</p>
        {saved === null ? (
          <span className="text-ink-3"><Spinner size="sm" /> Loading what was saved…</span>
        ) : (
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2">
              <span className="font-semibold">Answer sheets (PDF or photos, in page order)</span>
              <span className="ml-auto text-ink-2" aria-live="polite">{progressText(progress)}</span>
            </div>
            {roster.length === 0 && <span className="text-ink-3">No students in {info?.batch}.</span>}
            <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
              {roster.map(s => {
                const row = savedOf(s.lwsId)
                const state = progress.states[s.lwsId]
                const working = rowBusy[s.lwsId]
                if (LOCKED_TEXT[state]) {
                  return (
                    <li key={s.lwsId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <StudentName student={s} showBatch={severalBatches} />
                      <span className="text-ink-3">{files(row.files.length)}</span>
                      <span className="ml-auto font-semibold text-ink-2">{LOCKED_TEXT[state]}</span>
                    </li>
                  )
                }
                return (
                  <li key={s.lwsId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                    <StudentName student={s} showBatch={severalBatches} />
                    <input type="file" multiple accept={ACCEPT.sheet} disabled={state === 'absent' || !!working}
                           aria-label={`Answer sheet for ${s.name}`}
                           onChange={e => { pick(s, Array.from(e.target.files ?? [])); e.target.value = '' }} />
                    {working ? (
                      <span className="text-ink-3"><Spinner size="sm" /> {working}</span>
                    ) : state === 'uploaded' ? (
                      <button type="button" aria-expanded={!!open[s.lwsId]} aria-label={`Show the pages for ${s.name}`}
                              onClick={() => setOpen(prev => ({ ...prev, [s.lwsId]: !prev[s.lwsId] }))}
                              className="min-h-[44px] rounded-md px-2 text-green-800 underline underline-offset-2 hover:text-green-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                        {`Uploaded · ${files(row.files.length)}`}
                      </button>
                    ) : null}
                    <label className="ml-auto flex items-center gap-1.5 min-h-[44px]">
                      <input type="checkbox" checked={state === 'absent'} disabled={!!working} onChange={() => toggleAbsent(s)} aria-label={`${s.name} was absent`} />
                      Absent
                    </label>
                    {rowError[s.lwsId] && <span role="alert" className="basis-full text-red-800">{rowError[s.lwsId]}</span>}
                    {state === 'uploaded' && open[s.lwsId] && (
                      <PagesPanel student={s} pages={row.files} sign={signFiles} disabled={!!working}
                                  onRemove={path => removeOne(s, path)} onRemoveAll={() => removeAll(s)} />
                    )}
                  </li>
                )
              })}
              {progress.extra.map(s => (
                <li key={s.lwsId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                  <span className="min-w-[9rem] font-medium">{s.name} <span className="font-normal text-amber-800">(no longer in {info?.batch})</span></span>
                  {s.round !== null && s.round !== undefined ? (
                    <span className="ml-auto font-semibold text-ink-2">{s.publishedAt ? 'Published' : 'Sent'}</span>
                  ) : (
                    <>
                      <span className="text-ink-3">{rowBusy[s.lwsId] ?? `Uploaded · ${files(s.files.length)}`}</span>
                      <button type="button" className="btn ml-auto min-h-[44px] px-3" disabled={!!rowBusy[s.lwsId]}
                              onClick={() => remove(s)} aria-label={`Remove the sheet for ${s.name}`}>Remove</button>
                    </>
                  )}
                  {rowError[s.lwsId] && <span role="alert" className="basis-full text-red-800">{rowError[s.lwsId]}</span>}
                </li>
              ))}
            </ul>
            {noId.length > 0 && (
              <span className="text-amber-800">No LWS ID, so not on this test: {noId.map(s => s.name).join(', ')}. Add the ID on the student's profile.</span>
            )}
            {progress.todo.length > 0 && (
              <span className="text-ink-3">No sheet yet: {progress.todo.join(', ')}. Add them later, or they are recorded absent when you publish.</span>
            )}
          </div>
        )}
      </div>
    </ModalShell>
  )
}

// A student's uploaded pages, in page order, each with Remove (2026-12-28: a
// teacher could not see or take out a wrong photo). Links are signed on open
// and for each page added while open.
function PagesPanel({ student, pages, sign, disabled, onRemove, onRemoveAll }) {
  const [urls, setUrls] = useState({})
  const missing = pages.map(f => f.path).filter(p => !(p in urls))
  const key = missing.join('|')
  useEffect(() => {
    if (!key) return
    let live = true
    sign(key.split('|')).then(got => {
      if (live) setUrls(prev => ({ ...prev, ...Object.fromEntries(key.split('|').map(p => [p, got?.[p] ?? null])) }))
    })
    return () => { live = false }
  }, [key, sign])

  return (
    <div className="basis-full rounded-md bg-surface-2 p-3">
      <ol className="flex flex-wrap gap-3">
        {pages.map((f, i) => (
          <li key={f.path} className="flex w-24 flex-col items-center gap-1">
            {f.type?.startsWith('image/') && urls[f.path] ? (
              <img src={urls[f.path]} alt={`Page ${i + 1} for ${student.name}`} loading="lazy"
                   className="h-28 w-24 rounded border border-border object-cover" />
            ) : (
              <div className="flex h-28 w-24 items-center justify-center rounded border border-border bg-surface px-1 text-center text-[11px] text-ink-3 break-all">
                {f.type === 'application/pdf' ? `PDF · ${f.name}` : f.name}
              </div>
            )}
            <span className="text-[12px] text-ink-2">Page {i + 1}</span>
            <button type="button" className="btn min-h-[36px] px-2 text-[12px]" disabled={disabled}
                    onClick={() => onRemove(f.path)} aria-label={`Remove page ${i + 1} for ${student.name}`}>Remove</button>
          </li>
        ))}
      </ol>
      <div className="mt-2 flex items-center gap-2">
        <span className="text-ink-3">To add pages, pick more files on this row: they go after page {pages.length}.</span>
        <button type="button" className="btn ml-auto min-h-[40px] px-3 text-[12px]" disabled={disabled}
                onClick={onRemoveAll} aria-label={`Remove all pages for ${student.name}`}>Remove all</button>
      </div>
    </div>
  )
}
