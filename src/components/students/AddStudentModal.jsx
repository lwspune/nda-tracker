import { useEffect, useId, useMemo, useState } from 'react'
import { Alert, ModalShell, Spinner } from '../ui'
import useStore from '../../store/useStore'
import { checkNewStudent, blankNewStudent } from '../../lib/students/newStudent'
import { dominantBranch } from '../../lib/students/dominantBranch'
import { loadExistingStudents } from '../../lib/students/loadExistingStudents'
import { visibleBatchOptions } from '../../lib/batchVisibility'
import { HOSTEL_BRANCHES } from '../../lib/hostelRoster'
import { istDateString } from '../../lib/mentorNudge'

// Add ONE student by hand — for a walk-in who is not on an EIS export yet. The
// Excel import (👤 Import Students) stays the bulk path. Rules and wording:
// src/lib/students/newStudent.js; the database function add_student is the
// boundary and re-checks all of it.

const REASON = {
  same_mobile: 'same mobile',
  similar_name: 'similar name',
}

function Field({ id, label, required, error, hint, children }) {
  return (
    <div>
      <label htmlFor={id} className="form-label">
        {label}{required && <span className="text-danger" aria-hidden="true"> *</span>}
      </label>
      {children}
      {hint && <p id={`${id}-hint`} className="text-[11px] text-ink-3 mt-1">{hint}</p>}
      {error && <p id={`${id}-error`} className="text-[11.5px] text-danger mt-1">{error}</p>}
    </div>
  )
}

export default function AddStudentModal({ onClose }) {
  const addStudent            = useStore(s => s.addStudent)
  const studentList           = useStore(s => s.studentList)
  const branches              = useStore(s => s.branches)
  const syllabusBatches       = useStore(s => s.syllabusBatches)
  const archivedBatches       = useStore(s => s.archivedBatches)
  const syllabusBatchBranches = useStore(s => s.syllabusBatchBranches)

  const uid = useId()
  const fid = key => `${uid}-${key}`
  const today = istDateString(new Date())
  const startBranch = () => {
    const d = dominantBranch(studentList || [])
    return (branches || []).includes(d) ? d : ''
  }

  const [form, setForm]         = useState(() => blankNewStudent({ today, branch: startBranch() }))
  const [triedSave, setTried]   = useState(false)
  const [confirmed, setConfirm] = useState(false)
  const [saving, setSaving]     = useState(false)
  const [saveError, setSaveErr] = useState(null)
  const [added, setAdded]       = useState(null)   // { lwsId, name }

  // The duplicate checks need the WHOLE roster, as it is now. The store's
  // studentList can be stale (another admin added someone since this tab
  // loaded) or absent (local dev never fills it), so re-read on open — the same
  // baseline the Excel import uses — and fall back to the store's copy.
  const [freshRoster, setFreshRoster] = useState(null)
  useEffect(() => {
    let live = true
    loadExistingStudents().then(arr => { if (live && arr?.length) setFreshRoster(arr) })
    return () => { live = false }
  }, [added])
  const roster = useMemo(() => freshRoster || studentList || [], [freshRoster, studentList])

  // Pre-select the branch most of the roster is in, once it is known — never
  // over a branch the admin already picked.
  const [branchTouched, setBranchTouched] = useState(false)
  useEffect(() => {
    if (branchTouched || form.branch || !freshRoster) return
    const d = dominantBranch(freshRoster)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-shot default once the roster arrives
    if ((branches || []).includes(d)) setForm(f => ({ ...f, branch: d }))
  }, [freshRoster, branches, branchTouched, form.branch])

  const check = useMemo(
    () => checkNewStudent(form, roster, {
      branches: branches || [],
      batchBranches: syllabusBatchBranches || {},
      today,
    }),
    [form, roster, branches, syllabusBatchBranches, today],
  )

  const batchOptions = useMemo(
    () => visibleBatchOptions(syllabusBatches, archivedBatches)
      .filter(b => (syllabusBatchBranches || {})[b] === form.branch),
    [syllabusBatches, archivedBatches, syllabusBatchBranches, form.branch],
  )
  const isHostelBranch = HOSTEL_BRANCHES.includes(form.branch)

  function update(patch) {
    setForm(f => ({ ...f, ...patch }))
    setSaveErr(null)
    // A confirmation answers the warnings it was given; new name/mobile, new question.
    if ('name' in patch || 'mobile' in patch) setConfirm(false)
  }

  function changeBranch(branch) {
    setBranchTouched(true)
    const keep = new Set(
      visibleBatchOptions(syllabusBatches, archivedBatches)
        .filter(b => (syllabusBatchBranches || {})[b] === branch),
    )
    update({
      branch,
      batches: form.batches.filter(b => keep.has(b)),
      residential: HOSTEL_BRANCHES.includes(branch) ? form.residential : true,
    })
  }

  function toggleBatch(b) {
    const next = form.batches.includes(b) ? form.batches.filter(x => x !== b) : [...form.batches, b]
    update({ batches: batchOptions.filter(x => next.includes(x)) })
  }

  const errors = triedSave ? check.errors : {}
  const needsConfirm = check.warnings.length > 0 && !confirmed

  async function handleSave() {
    setTried(true)
    if (!check.record || needsConfirm) return
    setSaving(true)
    const res = await addStudent(check.record)
    setSaving(false)
    if (res?.ok) setAdded({ lwsId: res.lwsId, name: check.record.canonical_name })
    else setSaveErr(res?.error || 'The student could not be added.')
  }

  function addAnother() {
    setForm(blankNewStudent({ today, branch: form.branch }))
    setTried(false)
    setConfirm(false)
    setSaveErr(null)
    setAdded(null)
  }

  // Ids are prefixed (useId) so a field called "name" cannot collide with the page.
  const HINTED = new Set(['mobile', 'registrationDate', 'parentMobiles', 'eisRegNo'])
  const input = (key, props = {}) => ({
    id: fid(key),
    'aria-invalid': errors[key] ? 'true' : undefined,
    'aria-describedby': [
      HINTED.has(key) && `${fid(key)}-hint`,
      errors[key] && `${fid(key)}-error`,
    ].filter(Boolean).join(' ') || undefined,
    className: 'form-input',
    ...props,
  })

  if (added) {
    return (
      <ModalShell
        title="➕ Add Student"
        onClose={onClose}
        footer={(
          <div className="flex justify-end gap-3">
            <button type="button" onClick={addAnother} className="btn btn-secondary">Add another</button>
            <button type="button" onClick={onClose} className="btn btn-primary">Done</button>
          </div>
        )}
      >
        <Alert type="success">
          <span aria-hidden="true">✅</span>
          <span>
            <strong>{added.name}</strong> was added as <span className="font-mono">{added.lwsId}</span>.
            They can log in to the student portal with their mobile number.
          </span>
        </Alert>
      </ModalShell>
    )
  }

  return (
    <ModalShell
      title="➕ Add Student"
      onClose={onClose}
      wide
      footer={(
        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="btn btn-primary disabled:opacity-40"
          >
            {saving ? <><Spinner size="sm" /> Saving…</> : 'Add student'}
          </button>
        </div>
      )}
    >
      <p className="text-[12.5px] text-ink-2">
        For one new student. To add many at once, use <strong>Import Students</strong> with the EIS export.
      </p>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Field id={fid('name')} label="Name" required error={errors.name}>
          <input {...input('name', { autoComplete: 'off' })} value={form.name}
            onChange={e => update({ name: e.target.value })} />
        </Field>
        <Field id={fid('mobile')} label="Mobile" required error={errors.mobile}
          hint="The student’s own number. They log in with it.">
          <input {...input('mobile', { inputMode: 'tel', autoComplete: 'off' })} value={form.mobile}
            onChange={e => update({ mobile: e.target.value })} />
        </Field>

        <Field id={fid('branch')} label="Branch" required error={errors.branch}>
          {(branches || []).length === 0 ? (
            <p className="text-[12px] text-ink-3 italic">
              No branches yet — add one in <strong>Settings → Branches</strong>.
            </p>
          ) : (
            <select {...input('branch')} value={form.branch} onChange={e => changeBranch(e.target.value)}>
              <option value="">— choose —</option>
              {branches.map(b => <option key={b} value={b}>{b}</option>)}
            </select>
          )}
        </Field>
        <Field id={fid('registrationDate')} label="Registration date" required error={errors.registrationDate}
          hint="Only exams on or after this date count towards their analytics.">
          <input type="date" {...input('registrationDate')} value={form.registrationDate}
            onChange={e => update({ registrationDate: e.target.value })} />
        </Field>

        <Field id={fid('parentMobiles')} label="Parent mobile(s)" error={errors.parentMobiles}
          hint="Separate two numbers with a comma. Parents can log in with these too.">
          <input {...input('parentMobiles', { inputMode: 'tel', autoComplete: 'off' })} value={form.parentMobiles}
            onChange={e => update({ parentMobiles: e.target.value })} />
        </Field>
        <Field id={fid('eisRegNo')} label="EIS reg. no." error={errors.eisRegNo}
          hint="Leave blank if the office has not issued one. The next Excel import fills it in by mobile.">
          <input {...input('eisRegNo', { autoComplete: 'off' })} value={form.eisRegNo}
            onChange={e => update({ eisRegNo: e.target.value })} />
        </Field>

        <Field id={fid('dob')} label="Date of birth" error={errors.dob}>
          <input type="date" {...input('dob', { max: today })} value={form.dob}
            onChange={e => update({ dob: e.target.value })} />
        </Field>
        <Field id={fid('gender')} label="Gender">
          <select {...input('gender')} value={form.gender} onChange={e => update({ gender: e.target.value })}>
            <option value="">—</option>
            <option value="Male">Male</option>
            <option value="Female">Female</option>
          </select>
        </Field>
      </div>

      <fieldset aria-describedby={errors.batches ? fid('batches-error') : undefined}>
        <legend className="form-label">Batches</legend>
        {!form.branch ? (
          <p className="text-[12px] text-ink-3 italic">Choose a branch first.</p>
        ) : batchOptions.length === 0 ? (
          <p className="text-[12px] text-ink-3 italic">{form.branch} has no batches in Settings.</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {batchOptions.map(b => (
              <label key={b}
                className="inline-flex items-center gap-1.5 text-[12px] px-2.5 py-1.5 rounded-full border border-border
                           cursor-pointer has-[:checked]:bg-accent-soft has-[:checked]:border-accent/30
                           has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40">
                <input type="checkbox" checked={form.batches.includes(b)} onChange={() => toggleBatch(b)}
                  className="accent-accent" />
                {b}
              </label>
            ))}
          </div>
        )}
        {errors.batches && <p id={fid('batches-error')} className="text-[11.5px] text-danger mt-1">{errors.batches}</p>}
      </fieldset>

      {isHostelBranch && (
        <label className="flex items-start gap-2 text-[12.5px] text-ink-2">
          <input type="checkbox" className="mt-0.5 accent-accent" checked={!form.residential}
            onChange={e => update({ residential: !e.target.checked })} />
          <span>Day scholar (lives at home). Day scholars are left out of hostel and mess attendance.</span>
        </label>
      )}

      {check.warnings.length > 0 && (
        <div role="alert" className="border border-warning/50 bg-yellow-50 rounded-lg px-4 py-3 text-[12.5px] text-yellow-900">
          <p className="font-semibold mb-1.5">This may be a student who is already on record:</p>
          <ul className="space-y-1 mb-2.5">
            {check.warnings.map(w => (
              <li key={w.student.lws_id}>
                <span className="font-mono">{w.student.lws_id}</span>{' '}
                <strong>{w.student.canonical_name}</strong>
                {w.student.branch && <> · {w.student.branch}</>}
                {w.student.mobile && <> · {w.student.mobile}</>}
                {w.student.account_status === 'Block' && <> · <strong>Blocked</strong> (unblock them instead of adding again)</>}
                <span className="text-yellow-800"> — {w.kinds.map(k => REASON[k]).join(', ')}</span>
              </li>
            ))}
          </ul>
          <label className="flex items-center gap-2 font-medium">
            <input type="checkbox" checked={confirmed} onChange={e => setConfirm(e.target.checked)}
              className="accent-accent" />
            This is a different student — add them anyway
          </label>
          {triedSave && needsConfirm && (
            <p className="text-danger mt-1.5">Tick the box above to add them, or cancel.</p>
          )}
        </div>
      )}

      {saveError && (
        <div role="alert">
          <Alert type="error"><span aria-hidden="true">⚠️</span><span>{saveError}</span></Alert>
        </div>
      )}
    </ModalShell>
  )
}
