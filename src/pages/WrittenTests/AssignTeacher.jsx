import { useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { teacherOptions, checkAssign } from '../../lib/writtenTests/assign'

// An admin moves a written test to another teacher (2026-12-29): the test then
// shows on that teacher's day page, and they review and publish it. Opened
// from the test's row on the admin card; closes itself on success.

export default function AssignTeacher({ test, onDone, onCancel }) {
  const teachers = useStore(s => s.timetableTeachers)
  const timetables = useStore(s => s.timetables)
  const mappings = useStore(s => s.timetableMappings)
  const assign = useStore(s => s.assignWrittenTest)
  const options = useMemo(() => teacherOptions({ test, teachers, timetables, mappings }), [test, teachers, timetables, mappings])
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    const why = checkAssign(test, email)
    if (why) { setError(why); return }
    setBusy(true)
    const r = await assign(test, email)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    const name = [...options.teaching, ...options.others].find(t => t.email === email)?.name ?? email
    onDone(`${test.name} is now with ${name}.`)
  }

  const id = `assign-${test.id}`
  return (
    <div className="mt-2 flex w-full flex-wrap items-center gap-2" data-testid="assign-teacher">
      <label htmlFor={id} className="sr-only">Teacher for {test.name}</label>
      <select id={id} className="form-input min-h-[40px] min-w-0 max-w-full flex-1 text-[12.5px]" value={email}
              onChange={e => { setEmail(e.target.value); setError('') }}>
        <option value="">Pick a teacher</option>
        {options.teaching.length > 0 && (
          <optgroup label={`Teaches ${test.subject} to ${test.batch}`}>
            {options.teaching.map(t => <option key={t.email} value={t.email}>{t.name}</option>)}
          </optgroup>
        )}
        <optgroup label={options.teaching.length > 0 ? 'Other teachers' : 'Teachers'}>
          {options.others.map(t => <option key={t.email} value={t.email}>{t.name}</option>)}
        </optgroup>
      </select>
      <button type="button" className="btn btn-primary min-h-[40px] px-3" onClick={save} disabled={busy}>
        {busy ? 'Saving…' : 'Save teacher'}
      </button>
      <button type="button" className="btn min-h-[40px] px-3" onClick={onCancel}>Cancel</button>
      {error && <p role="alert" className="w-full text-[12.5px] text-red-800">{error}</p>}
    </div>
  )
}
