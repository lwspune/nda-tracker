import { useState } from 'react'
import useStore from '../../store/useStore'

const BTN = `text-[12px] px-3 py-1.5 rounded border border-border text-ink-2 hover:bg-surface-2 min-h-[36px]
             disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const LABEL = 'block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1'

// The teacher record (faculty_state.timetableTeachers): the name the timetable
// shows, the email schedules go to and the login uses, the WhatsApp number for
// mentorship nudges. It holds no permissions (those are the Access card's).
export default function TeacherRecordCard({ teacher, loginEmails }) {
  const update = useStore(s => s.updateTimetableTeacher)
  const remove = useStore(s => s.deleteTimetableTeacher)
  const mappings = useStore(s => s.timetableMappings)
  const examSchedules = useStore(s => s.examSchedules)
  const [form, setForm] = useState(null)

  if (!teacher) {
    return (
      <section aria-label="Teacher record" className="card px-4 py-4">
        <h2 className="text-[15px] font-bold text-ink mb-1">Teacher record</h2>
        <p className="text-[12.5px] text-ink-2">The teacher record was deleted. Mark them as left under Edit details if they no longer work here.</p>
      </section>
    )
  }

  const mappingCount = (mappings ?? []).filter(m => m.teacherId === teacher.id).length
  const examCount = (examSchedules ?? []).filter(e => e.teacherId === teacher.id).length
  const loginEmail = (teacher.email ?? '').trim().toLowerCase()
  const hasLogin = Boolean(loginEmail && loginEmails?.has(loginEmail))
  const emailMoved = form && hasLogin && form.email.trim().toLowerCase() !== loginEmail

  function save(e) {
    e.preventDefault()
    if (!form.name.trim()) return
    update(teacher.id, { name: form.name, email: form.email, mobile: form.mobile })
    setForm(null)
  }

  function del() {
    const refs = []
    if (mappingCount) refs.push(`${mappingCount} timetable mapping${mappingCount > 1 ? 's' : ''}`)
    if (examCount) refs.push(`${examCount} exam schedule${examCount > 1 ? 's' : ''}`)
    const refSummary = refs.length ? ` ${refs.join(' and ')} will be unlinked (teacher cleared).` : ''
    const loginNote = hasLogin ? ' Their login is not deleted: delete it under Access first.' : ''
    if (window.confirm(`Delete the teacher record "${teacher.name}"?${refSummary}${loginNote}`)) remove(teacher.id)
  }

  return (
    <section aria-label="Teacher record" className="card px-4 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <h2 className="text-[15px] font-bold text-ink">Teacher record</h2>
        {!form && (
          <div className="flex gap-2">
            <button type="button" className={BTN}
                    onClick={() => setForm({ name: teacher.name, email: teacher.email ?? '', mobile: teacher.mobile ?? '' })}>
              Edit teacher record
            </button>
            <button type="button" className={`${BTN} text-red-700 border-red-200 hover:bg-red-50`} onClick={del}>Delete teacher record</button>
          </div>
        )}
      </div>
      {form ? (
        <form onSubmit={save} className="grid gap-3 sm:grid-cols-3 items-end">
          <div>
            <label htmlFor="tr-name" className={LABEL}>Name</label>
            <input id="tr-name" className="form-input w-full text-[13px]" value={form.name} maxLength={120}
                   onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
          </div>
          <div>
            <label htmlFor="tr-email" className={LABEL}>Email</label>
            <input id="tr-email" type="email" className="form-input w-full text-[13px]" value={form.email}
                   onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
          </div>
          <div>
            <label htmlFor="tr-mobile" className={LABEL}>Mobile</label>
            <input id="tr-mobile" type="tel" inputMode="numeric" className="form-input w-full text-[13px]" value={form.mobile}
                   placeholder="WhatsApp, for mentorship nudges" onChange={e => setForm(f => ({ ...f, mobile: e.target.value }))} />
          </div>
          {emailMoved && (
            <p className="sm:col-span-3 text-[12px] text-amber-800">
              Their login stays {loginEmail}. Changing the email here does not move it: delete the login and create a new one.
            </p>
          )}
          <div className="sm:col-span-3 flex gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={!form.name.trim()}>Save</button>
            <button type="button" className={BTN} onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      ) : (
        <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-3 text-[12.5px]">
          <div><dt className="text-ink-3">Email</dt><dd className="text-ink">{teacher.email || <span className="italic text-amber-700">None: no schedule emails, no login</span>}</dd></div>
          <div><dt className="text-ink-3">Mobile</dt><dd className="text-ink">{teacher.mobile || <span className="italic text-amber-700">None: no mentorship nudges</span>}</dd></div>
          <div><dt className="text-ink-3">Used by</dt><dd className="text-ink">{mappingCount} timetable mapping{mappingCount === 1 ? '' : 's'} · {examCount} exam schedule{examCount === 1 ? '' : 's'}</dd></div>
        </dl>
      )}
    </section>
  )
}
