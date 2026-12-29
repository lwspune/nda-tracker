import { useState, useMemo, useRef } from 'react'
import { downloadBlob } from '../../lib/download'
import * as XLSX from 'xlsx'
import useStore from '../../store/useStore'
import { parseOfflineResults, buildOfflineTemplateRows } from '../../lib/excel'
import { buildOfflineRoster, buildOfflineStudentRows, parseMarksPaste } from '../../lib/offlineRoster'
import { getExamBatches } from '../../lib/analytics'
import { visibleBatchOptions } from '../../lib/batchVisibility'
import { EXAM_SUBJECTS, subjectFromName } from '../../lib/examSubjects'
import { writtenQuizCompletion, findDuplicateWrittenQuiz } from '../../lib/writtenQuiz'
import { Alert, Spinner, DropZone } from '../ui'

// Add an exam conducted OFFLINE (hand-graded paper) where only a TOTAL mark per
// student is available — no per-question data. Stored as a normal exam with
// questions: [] and an explicit maxMarks (the paper ceiling), so it still feeds
// %-of-max trends / Toppers while per-question analytics show an offline notice.
//
// Two ways in, and the grid is the default: pick the batches and type the marks
// straight into the roster the app already holds. The file upload stays for bulk
// or legacy sheets. Both converge on the same student-row shape.
//
// Passing `exam` opens the same grid on an existing exam, pre-filled. That is
// also the ONLY correction path a written exam has: the re-upload modals both
// need per-question data (an Evalbee sheet / a tags file merged over
// exam.questions), which a hand-graded paper does not have. Before this, fixing
// one typo'd mark meant deleting the exam and re-entering the whole class.
//
// The ONE marks form (2026-12-29). It replaced the teacher's separate Written
// Quiz form: pass `teacher` ({ target: { subject, batchName }, email }) and it
// is that teacher's quiz for one class, saved with source 'teacher' (parents'
// reports say "Written Quiz") and never messaging parents. Office and teacher
// alike tick Absent explicitly: a blank means "not entered yet", so a half-typed
// grid can never save as a room full of absentees ("Mark the rest absent" keeps
// the office quick). The subject starts empty and is picked from the name when
// it names one (lib/examSubjects): it used to start on Maths.
export default function OfflineExamModal({ exam = null, onClose, teacher = null, date: forDate = null }) {
  const addExam          = useStore(s => s.addExam)
  const exams            = useStore(s => s.exams)
  const replaceExam      = useStore(s => s.replaceExam)
  const studentProfiles  = useStore(s => s.studentProfiles)
  const syllabusBatches  = useStore(s => s.syllabusBatches) || []
  const archivedBatches  = useStore(s => s.archivedBatches) || []

  const isTeacher = !!teacher?.target
  const today = new Date().toISOString().split('T')[0]
  const [source, setSource]     = useState('manual')   // 'manual' | 'file'
  const [file, setFile]         = useState(null)
  const [dragging, setDragging] = useState(false)
  const [fileStudents, setFileStudents] = useState(null)
  const [loading, setLoading]   = useState(false)
  const [error, setError]       = useState(null)

  const [marks, setMarks]           = useState({})     // { [canonical name]: string }
  const [absent, setAbsent]         = useState(() => new Set())   // canonical names ticked Absent
  const [pasteOpen, setPasteOpen]   = useState(false)
  const [pasteText, setPasteText]   = useState('')

  const [name, setName]         = useState('')
  const [date, setDate]         = useState(forDate ?? today)
  const [subject, setSubject]   = useState(isTeacher ? teacher.target.subject : '')
  const [subjectChosen, setSubjectChosen] = useState(isTeacher)   // once chosen, the name no longer picks it
  const [maxMarks, setMaxMarks] = useState('')
  const [batch, setBatch]       = useState(isTeacher ? teacher.target.batchName : '')
  const [branch, setBranch]     = useState('')
  const [notifyAbsentees, setNotifyAbsentees] = useState(false)

  const fileRef = useRef()

  // Seed the fields from the exam being edited. Keyed on the exam id and done in
  // render rather than an effect so a re-render can't clobber what's being typed.
  const [seeded, setSeeded] = useState(null)
  if (exam?.id && seeded !== exam.id) {
    setSeeded(exam.id)
    setName(exam.name ?? '')
    setDate(exam.date ?? today)
    setSubject(isTeacher ? teacher.target.subject : (exam.subject || ''))
    setSubjectChosen(true)
    setMaxMarks(exam.maxMarks != null ? String(exam.maxMarks) : '')
    setBatch(exam.batch || (isTeacher ? teacher.target.batchName : ''))
    setBranch(exam.branch || '')
    setSource('manual')
    const stored = (exam.students ?? []).filter(s => s?.name != null && s?.totalMarks != null)
    setMarks(Object.fromEntries(stored.map(s => [s.name, String(s.totalMarks)])))
    // A saved exam is complete, so anyone in its batches with no result did not
    // appear: they start ticked Absent.
    const withResult = new Set(stored.map(s => s.name))
    setAbsent(new Set(
      buildOfflineRoster(studentProfiles, getExamBatches({ batch: exam.batch || (isTeacher ? teacher.target.batchName : '') }))
        .map(r => r.name).filter(n => !withResult.has(n))
    ))
  }

  function changeName(value) {
    setName(value)
    if (!subjectChosen) setSubject(subjectFromName(value))
  }
  function chooseSubject(value) {
    setSubject(value)
    setSubjectChosen(true)
  }
  function toggleAbsent(studentName) {
    setAbsent(prev => {
      const next = new Set(prev)
      if (next.has(studentName)) next.delete(studentName)
      else next.add(studentName)
      return next
    })
    setMarks(m => ({ ...m, [studentName]: '' }))
  }

  const allBranches = [...new Set(
    Object.values(studentProfiles).map(p => p.branch).filter(Boolean)
  )].sort()
  const selectedBatches = new Set(getExamBatches({ batch }))

  // Current members of the selected batches — the grid's rows.
  //
  // When editing, anyone who already has a result but is no longer in those
  // batches is appended: batch membership is current, the exam is historical, so
  // deriving rows from the batch alone would drop a student who has since moved
  // and saving would then erase their mark.
  const roster = useMemo(() => {
    const current = buildOfflineRoster(studentProfiles, getExamBatches({ batch }))
    if (!exam) return current
    const present = new Set(current.map(r => r.name))
    const departed = (exam.students ?? [])
      .filter(s => s?.name && !present.has(s.name))
      .map(s => ({ lwsId: '', name: s.name }))
    return [...current, ...departed]
  }, [studentProfiles, batch, exam])
  const manualStudents = useMemo(
    () => buildOfflineStudentRows(roster.filter(r => !absent.has(r.name)), marks),
    [roster, marks, absent],
  )
  const completion = useMemo(
    () => writtenQuizCompletion({ roster, marks, absentIds: absent }),
    [roster, marks, absent],
  )

  function markRestAbsent() {
    setAbsent(prev => {
      const next = new Set(prev)
      for (const r of roster) {
        const raw = marks[r.name]
        if (raw == null || String(raw).trim() === '') next.add(r.name)
      }
      return next
    })
  }

  const students = source === 'manual' ? manualStudents : fileStudents

  async function handleFile(f) {
    setFile(f); setFileStudents(null); setError(null)
    if (!f) return
    setLoading(true)
    try {
      const { students: parsed } = await parseOfflineResults(f)
      if (!parsed.length) { setError('No student rows with marks found in the file.'); setLoading(false); return }
      setFileStudents(parsed)
    } catch (e) {
      setError(e.message)
    }
    setLoading(false)
  }

  // Pre-fills the Name column from the selected batches so only marks are typed.
  function downloadTemplate() {
    const ws = XLSX.utils.aoa_to_sheet(buildOfflineTemplateRows(roster.map(r => r.name)))
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Marks')
    const buf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' })
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
    downloadBlob(blob, 'offline-marks-template.xlsx')
  }

  // Hidden from the picker unless already selected; the JOIN below keeps using the
  // full syllabusBatches list. See BATCH_RETIREMENT.md §2.
  const visibleBatches = visibleBatchOptions(syllabusBatches, archivedBatches, selectedBatches)

  function toggleBatch(b) {
    const next = new Set(selectedBatches)
    next.has(b) ? next.delete(b) : next.add(b)
    setBatch(syllabusBatches.filter(x => next.has(x)).join(', '))
  }

  // Fills the grid top-down in roster order. Rows beyond the pasted column are
  // left untouched (a short paste tops up, it doesn't wipe what's already typed).
  function applyPaste() {
    const values = parseMarksPaste(pasteText)
    setMarks(prev => {
      const next = { ...prev }
      roster.forEach((r, i) => {
        if (i >= values.length) return
        next[r.name] = values[i] === null ? '' : String(values[i])
      })
      return next
    })
    setPasteText('')
    setPasteOpen(false)
  }

  const maxNum = parseFloat(maxMarks)
  const overMax = students && Number.isFinite(maxNum) && maxNum > 0
    ? students.filter(s => s.totalMarks > maxNum)
    : []
  const canSave = !!students?.length && !!name.trim() && !!subject && Number.isFinite(maxNum) && maxNum > 0
    && !overMax.length && (source !== 'manual' || completion.complete)

  function buildExam(id) {
    return {
      // Spread first so fields this modal doesn't edit survive a round-trip —
      // notably `source` and `createdBy`, which carry the Written Quiz badge and
      // the "by <teacher>" attribution on the Exams page.
      ...(exam ?? {}),
      id,
      name: name.trim(),
      date,
      subject,
      batch: batch || null,
      branch: branch || null,
      marking: { correct: 1, wrong: 0 },  // inert for offline — maxMarks drives %-of-max
      questions: [],                      // this grid only ever produces totals
      maxMarks: maxNum,
      students,
      createdAt: exam?.createdAt ?? new Date().toISOString(),
      ...(isTeacher ? { source: 'teacher', createdBy: exam?.createdBy ?? teacher.email ?? null } : {}),
    }
  }

  // Editing never counts as a duplicate of itself. The office replaces an exam
  // of the same name and date; a teacher is only warned about another test for
  // the class that day (saving adds a second one).
  const duplicate = isTeacher
    ? findDuplicateWrittenQuiz(exams, { date, subject, batchName: batch, excludeId: exam?.id ?? null })
    : exams.find(e =>
      e.id !== exam?.id &&
      e.name?.trim().toLowerCase() === name.trim().toLowerCase() && e.date === date
    )

  function handleSave() {
    if (!canSave) return
    if (isTeacher) {
      // Absence sync is passed explicitly false: a Written Quiz never messages parents.
      if (exam) replaceExam(exam.id, buildExam(exam.id), { syncAbsences: false })
      else addExam(buildExam(`wq_${Date.now().toString(36)}_${Math.floor(performance.now())}`), { syncAbsences: false })
      onClose()
      return
    }
    const target = exam ?? duplicate
    if (target) {
      replaceExam(target.id, buildExam(target.id), { syncAbsences: notifyAbsentees })
    } else {
      addExam(buildExam('exam_' + Date.now()), { syncAbsences: notifyAbsentees })
    }
    onClose()
  }

  const tabClass = (key) => `px-3.5 py-2 text-[12.5px] font-semibold rounded-lg border transition-colors
    ${source === key ? 'bg-accent text-white border-accent' : 'bg-surface text-ink-2 border-border hover:border-accent hover:text-accent'}`

  const subjectOptions = subject && !EXAM_SUBJECTS.includes(subject) ? [subject, ...EXAM_SUBJECTS] : EXAM_SUBJECTS
  const title = isTeacher ? `Written Quiz: ${subject} · ${batch}` : exam ? 'Edit marks' : 'Type the marks'

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center"
      style={{ background: 'rgba(15,18,45,0.55)', backdropFilter: 'blur(6px)' }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}
    >
      <div role="dialog" aria-modal="true" aria-labelledby="off-title"
           className="bg-surface rounded-2xl shadow-lg w-[560px] max-w-[95vw] max-h-[90vh] overflow-y-auto flex flex-col">
        <div className="flex items-center justify-between px-7 pt-6 pb-1">
          <h2 id="off-title" className="text-[18px] font-extrabold tracking-tight">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="text-ink-3 hover:text-ink text-[20px] leading-none">×</button>
        </div>
        <p className="px-7 text-[12px] text-ink-3 mb-4">
          {isTeacher
            ? 'Type each student’s marks. Parents see it as a Written Quiz. Nothing here is sent to parents.'
            : exam
              ? `Correct the marks for ${exam.name}. Saving replaces this exam's results.`
              : "Record a hand-marked paper: total marks only. Per-question analytics (chapters, audits) aren't available for it."}
        </p>

        <div className="px-7 pb-7 flex flex-col gap-4">
          {/* Exam meta */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="form-label" htmlFor="off-name">{isTeacher ? 'Quiz name' : 'Exam Name'} <span className="text-danger">*</span></label>
              <input id="off-name" className="form-input" value={name} onChange={e => changeName(e.target.value)}
                     placeholder={isTeacher ? 'e.g. Trigonometry test' : 'e.g. Unit Test 2 Chemistry'} />
            </div>
            <div>
              <label className="form-label" htmlFor="off-date">Date</label>
              <input id="off-date" type="date" className="form-input" value={date} onChange={e => setDate(e.target.value)} />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {!isTeacher && (
              <div>
                <label className="form-label" htmlFor="off-subject">Subject <span className="text-danger">*</span></label>
                <select id="off-subject" className="form-input" value={subject} onChange={e => chooseSubject(e.target.value)}>
                  <option value="" disabled>Choose a subject</option>
                  {subjectOptions.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="form-label" htmlFor="off-max">Max Marks <span className="text-danger">*</span></label>
              <input id="off-max" type="number" min="1" step="0.5" className="form-input" value={maxMarks}
                     onChange={e => setMaxMarks(e.target.value)} placeholder="e.g. 100" />
            </div>
          </div>

          {/* Batches: also the source of the marks grid's roster. A teacher's quiz is for one class. */}
          {!isTeacher && (
            <div>
              <label className="form-label" id="off-batch-label">Batches</label>
              {visibleBatches.length ? (
                <div role="group" aria-labelledby="off-batch-label" className="flex flex-wrap gap-2 p-2 border border-border rounded-lg bg-surface-2">
                  {visibleBatches.map(b => {
                    const checked = selectedBatches.has(b)
                    return (
                      <label key={b} className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[12px] font-mono border cursor-pointer min-h-[36px]
                        ${checked ? 'bg-accent text-white border-accent' : 'bg-surface text-ink-2 border-border hover:border-accent hover:text-accent'}`}>
                        <input type="checkbox" checked={checked} onChange={() => toggleBatch(b)} className="accent-current" />
                        <span>{b}</span>
                      </label>
                    )
                  })}
                </div>
              ) : (
                <div className="text-[12px] text-ink-3 italic px-3 py-2 border border-dashed border-border rounded-lg">
                  {syllabusBatches.length
                    ? 'Every batch is archived. Unarchive one in Settings → Batches.'
                    : 'No central batches yet. Add one in Settings → Batches.'}
                </div>
              )}
            </div>
          )}

          {/* Branch */}
          {!isTeacher && (
            <div>
              <label className="form-label" htmlFor="off-branch">Branch</label>
              {allBranches.length ? (
                <select id="off-branch" className="form-input" value={branch} onChange={e => setBranch(e.target.value)}>
                  <option value="">No branch assigned</option>
                  {allBranches.map(b => <option key={b} value={b}>{b}</option>)}
                </select>
              ) : (
                <input id="off-branch" className="form-input" value={branch} onChange={e => setBranch(e.target.value)} placeholder="e.g. LWS Pune" />
              )}
            </div>
          )}

          {/* Marks source */}
          <div>
            <label className="form-label">Marks <span className="text-danger">*</span></label>
            {!isTeacher && (
              <div role="tablist" aria-label="Marks source" className="flex gap-2 mb-3">
                <button role="tab" aria-selected={source === 'manual'} onClick={() => setSource('manual')} className={tabClass('manual')}>
                  ⌨ Enter marks
                </button>
                <button role="tab" aria-selected={source === 'file'} onClick={() => setSource('file')} className={tabClass('file')}>
                  📄 Upload file
                </button>
              </div>
            )}

            {source === 'manual' ? (
              roster.length ? (
                <div className="border border-border rounded-lg overflow-hidden">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 bg-surface-2 border-b border-border">
                    <span className={`text-[11.5px] font-semibold ${completion.pending > 0 ? 'text-amber-700' : 'text-ink-2'}`}>
                      {`${completion.entered} entered · ${completion.absent} absent`
                        + (completion.pending > 0 ? ` · ${completion.pending} not entered` : '')}
                    </span>
                    <span className="ml-auto flex gap-3">
                      <button type="button" onClick={markRestAbsent} disabled={completion.pending === 0}
                              className="text-[11px] text-accent hover:underline font-semibold disabled:opacity-40 disabled:no-underline">
                        Mark the rest absent
                      </button>
                      <button type="button" onClick={() => setPasteOpen(o => !o)} className="text-[11px] text-accent hover:underline font-semibold">
                        📋 Paste a column
                      </button>
                    </span>
                  </div>

                  {pasteOpen && (
                    <div className="px-3 py-2.5 border-b border-border bg-surface-2 flex flex-col gap-2">
                      <label className="text-[11.5px] text-ink-2" htmlFor="off-paste">
                        Paste marks, one per line, in the order listed below. A blank line stays empty.
                      </label>
                      <textarea id="off-paste" rows={4} value={pasteText} onChange={e => setPasteText(e.target.value)}
                                className="form-input font-mono text-[12px]" placeholder={'72\n55\n40'} />
                      <div className="flex justify-end gap-2">
                        <button onClick={() => { setPasteOpen(false); setPasteText('') }} className="btn btn-secondary text-[12px] py-1.5">Cancel</button>
                        <button onClick={applyPaste} className="btn btn-primary text-[12px] py-1.5">Apply</button>
                      </div>
                    </div>
                  )}

                  <div className="max-h-[300px] overflow-y-auto">
                    <table aria-label="Marks" className="w-full text-[12.5px]">
                      <tbody>
                        {roster.map(r => {
                          const isAbsent = absent.has(r.name)
                          return (
                            <tr key={r.lwsId || r.name} className="border-b border-border last:border-0">
                              <td className={`px-3 py-1.5 ${isAbsent ? 'text-ink-3 line-through' : 'text-ink-2'}`}>{r.name}</td>
                              <td className="px-2 py-1.5 w-[96px]">
                                <input
                                  type="number" min="0" step="0.5"
                                  aria-label={`Marks for ${r.name}`}
                                  className="form-input py-1 text-[12.5px] disabled:opacity-40"
                                  value={isAbsent ? '' : (marks[r.name] ?? '')}
                                  disabled={isAbsent}
                                  onChange={e => setMarks(m => ({ ...m, [r.name]: e.target.value }))}
                                />
                              </td>
                              <td className="pr-3 py-1.5 w-[84px]">
                                <button
                                  type="button"
                                  onClick={() => toggleAbsent(r.name)}
                                  aria-pressed={isAbsent}
                                  aria-label={`${r.name} absent`}
                                  className={`text-[11px] font-semibold px-2 rounded-lg border min-h-[36px] w-full
                                    ${isAbsent ? 'text-red-700 bg-red-50 border-red-300' : 'text-ink-3 border-border hover:text-ink'}`}
                                >Absent</button>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="px-3 py-2 bg-surface-2 border-t border-border text-[11px] text-ink-3">
                    An empty box is not the same as absent: tick Absent for anyone who didn’t sit it.
                  </div>
                </div>
              ) : (
                <div className="text-[12px] text-ink-3 italic px-3 py-2 border border-dashed border-border rounded-lg">
                  {isTeacher ? `No students in ${batch}.` : 'Select a batch above to load its students.'}
                </div>
              )
            ) : (
              <>
                <div className="flex justify-end mb-1.5">
                  <button onClick={downloadTemplate} className="text-[11px] text-accent hover:underline font-semibold">
                    ↓ Download template{roster.length ? ' (roster pre-filled)' : ''}
                  </button>
                </div>
                <DropZone
                  file={file}
                  dragging={dragging}
                  accept=".xlsx,.xls"
                  icon="📄"
                  hint="Columns: Name · Marks (Roll No optional)"
                  inputRef={fileRef}
                  onDragOver={e => { e.preventDefault(); setDragging(true) }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={e => { e.preventDefault(); setDragging(false); handleFile(e.dataTransfer.files[0] || null) }}
                  onChange={e => handleFile(e.target.files[0])}
                />
                {loading && <div className="mt-2 text-[12px] text-ink-3 flex items-center gap-2"><Spinner size="sm" /> Reading file…</div>}
                {fileStudents && (
                  <div className="mt-2 flex items-center gap-2 px-3 py-2 bg-green-50 border border-green-200 rounded-lg text-[12.5px] text-green-900">
                    <span>✅</span><span><strong>{fileStudents.length}</strong> students parsed</span>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Absentee opt-in: the office only. A teacher's quiz never messages parents. */}
          {!isTeacher && (
            <label className="flex items-start gap-2.5 px-3 py-2.5 border border-border rounded-lg bg-surface-2 cursor-pointer">
              <input type="checkbox" className="mt-0.5 accent-accent" checked={notifyAbsentees} onChange={e => setNotifyAbsentees(e.target.checked)} />
              <span className="text-[12px] text-ink-2">
                <strong>Flag absentees</strong>: record the students marked absent and enable the absence WhatsApp
                alert. Off by default.
              </span>
            </label>
          )}

          {overMax.length > 0 && (
            <Alert type="error">
              <span>⚠️</span>
              <span>{overMax.length} mark{overMax.length > 1 ? 's are' : ' is'} above {maxNum}, e.g. {overMax[0].name} ({overMax[0].totalMarks}). Fix the marks or raise Max Marks.</span>
            </Alert>
          )}

          {duplicate && (
            <Alert type="warning">
              <span>⚠️</span>
              {isTeacher
                ? <span>A test for this class already exists on this date: <strong>{duplicate.name}</strong>. Save only if this is genuinely a second one.</span>
                : <span>An exam named "{duplicate.name}" on {duplicate.date} already exists. Saving will <strong>replace</strong> it.</span>}
            </Alert>
          )}

          {error && <Alert type="error"><span>⚠️</span><span>{error}</span></Alert>}

          <div className="flex justify-end gap-3">
            <button onClick={onClose} className="btn btn-secondary">Cancel</button>
            <button onClick={handleSave} disabled={!canSave}
                    className={`btn btn-primary ${!canSave ? 'opacity-40 cursor-not-allowed' : ''}`}>
              {isTeacher
                ? (exam ? 'Save changes' : 'Save Written Quiz')
                : (exam ? '💾 Save changes' : duplicate ? '🔄 Replace Exam' : '💾 Save Exam')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
