import { useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Card, Alert, CopyLinkBar } from '../../components/ui'
import { missingFromRegister } from '../../lib/staff/register'
import { buildCaptureUrl, MY_PAGE_PATH } from '../../lib/routing'
import { callStaffLogin, MIN_PASSWORD, looksLikeEmail } from './staffLogin'

const CARD = `card w-full text-left px-4 py-3 min-h-[44px] flex items-center justify-between gap-3
              hover:border-accent/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN = `text-[12px] px-3 py-1.5 rounded border border-border text-ink-2 hover:bg-surface-2 min-h-[36px]
             disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const LABEL = 'block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1'
const byName = (a, b) => a.displayName.localeCompare(b.displayName)

// People: everyone in the register, teachers first, each opening their own
// page; then adding people (a new teacher, someone EIS or the timetable has
// that the register lacks, or someone in neither).
export default function PeopleTab({ people, register, roles, pending, onOpen, onChanged }) {
  const teachers = useStore(s => s.timetableTeachers)
  const addTeacher = useStore(s => s.addTeacher)
  const addPerson = useStore(s => s.addStaffPerson)
  const [showLeft, setShowLeft] = useState(false)
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)
  const [form, setForm] = useState({ name: '', email: '', login: false, password: '' })
  const [otherName, setOtherName] = useState('')

  const roleName = useMemo(() => new Map(roles.map(r => [r.id, r.name])), [roles])
  // Waiting requests per person: every request carries its person since
  // 2026-12-21 (teacher id kept as the fallback for an older row).
  const pendingByPerson = useMemo(() => {
    const byTeacher = new Map(people.filter(p => p.teacherId).map(p => [p.teacherId, p.id]))
    const m = {}
    for (const l of pending) {
      const id = l.personId ?? byTeacher.get(l.teacherId)
      if (id) m[id] = (m[id] ?? 0) + 1
    }
    return m
  }, [pending, people])
  const shown = people.filter(p => showLeft || p.status !== 'left')
  const teacherPeople = shown.filter(p => p.kind === 'teacher').sort(byName)
  const others = shown.filter(p => p.kind !== 'teacher').sort(byName)
  const leftCount = people.filter(p => p.status === 'left').length
  const missing = useMemo(
    () => missingFromRegister({ teachers, staff: register.staff, people: register.people }),
    [teachers, register])
  const allMissing = [...missing.teachers, ...missing.staff]
  const waiting = pending.length

  async function submitTeacher(e) {
    e.preventDefault()
    const name = form.name.trim()
    const email = form.email.trim()
    if (!name) return
    if (form.login && (!looksLikeEmail(email) || form.password.length < MIN_PASSWORD)) {
      setNote({ kind: 'error', message: `A login needs an email and a password of at least ${MIN_PASSWORD} characters.` })
      return
    }
    setBusy(true)
    setNote(null)
    const r = await addTeacher({ name, email })
    if (!r.ok) {
      setBusy(false)
      setNote({ kind: 'error', message: r.error })
      await onChanged()
      return
    }
    let message = `Added ${name}.`
    let kind = 'ok'
    if (form.login) {
      const l = await callStaffLogin({ action: 'create', email, password: form.password, name })
      if (l.ok) message = `Added ${name} and their login. Share the password with ${email}.`
      else { kind = 'error'; message = `Added ${name}, but the login was not created: ${l.error}` }
    }
    setBusy(false)
    setNote({ kind, message })
    setForm({ name: '', email: '', login: false, password: '' })
    await onChanged()
  }

  async function addMissing(items) {
    setBusy(true)
    setNote(null)
    const failures = []
    for (const it of items) {
      const r = it.teacherId
        ? await addPerson({ name: it.name, teacherId: it.teacherId })
        : await addPerson({ name: it.name, eis: it.members.map(m => ({ branch: m.branch, empCode: m.empCode })) })
      if (!r.ok) failures.push(`${it.name}: ${r.error}`)
    }
    setBusy(false)
    setNote(failures.length
      ? { kind: 'error', message: `Could not add ${failures.length}: ${failures.join(' ')}` }
      : { kind: 'ok', message: `Added ${items.length}.` })
    await onChanged()
  }

  async function submitOther(e) {
    e.preventDefault()
    const name = otherName.trim()
    if (!name) return
    setBusy(true)
    const r = await addPerson({ name })
    setBusy(false)
    setNote(r.ok ? { kind: 'ok', message: `Added ${name}.` } : { kind: 'error', message: r.error })
    if (r.ok) { setOtherName(''); await onChanged() }
  }

  const card = p => {
    const n = pendingByPerson[p.id] ?? 0
    const line = [p.designation, p.kind === 'teacher' ? null : p.detail].filter(Boolean).join(' · ')
    const role = p.roleId ? roleName.get(p.roleId) ?? p.roleId : null
    return (
      <li key={p.id}>
        <button type="button" onClick={() => onOpen(p.id)} className={CARD}>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold text-ink truncate">{p.displayName}</span>
            {line && <span className="block text-[12px] text-ink-3 truncate">{line}</span>}
          </span>
          <span className="shrink-0 flex flex-col items-end gap-1">
            {role && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-purple-50 text-purple-800 border border-purple-200">{role}</span>
            )}
            {p.status === 'left' && (
              <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700 border border-gray-300">Left</span>
            )}
            {n > 0 && (
              <span className="text-[11px] font-semibold text-yellow-900 bg-yellow-100 border border-yellow-300 rounded-full px-2 py-0.5">
                {n} leave request{n === 1 ? '' : 's'}
              </span>
            )}
          </span>
        </button>
      </li>
    )
  }

  return (
    <div className="space-y-5">
      <p className="text-[13px] text-ink-2">
        {teacherPeople.length} teachers{others.length ? ` · ${others.length} other staff` : ''}
        {waiting ? ` · ${waiting} leave request${waiting === 1 ? '' : 's'} waiting` : ''}
      </p>
      <CopyLinkBar
        label="Staff link"
        url={buildCaptureUrl(MY_PAGE_PATH, window.location.origin, import.meta.env.BASE_URL)}
        hint="Staff sign in with their own login and see only what their role opens."
      />
      {note && <div role="status"><Alert type={note.kind === 'ok' ? 'success' : 'error'}>{note.message}</Alert></div>}

      <section aria-labelledby="people-teachers">
        <h2 id="people-teachers" className="text-[15px] font-bold text-ink mb-2">Teachers</h2>
        {teacherPeople.length === 0
          ? <p className="text-[13px] text-ink-3 italic">No teachers in the register yet.</p>
          : <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{teacherPeople.map(card)}</ul>}
      </section>

      {others.length > 0 && (
        <section aria-labelledby="people-others">
          <h2 id="people-others" className="text-[15px] font-bold text-ink mb-2">Other staff</h2>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">{others.map(card)}</ul>
        </section>
      )}

      {leftCount > 0 && (
        <label className="flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer select-none min-h-[36px]">
          <input type="checkbox" className="w-4 h-4" checked={showLeft} onChange={e => setShowLeft(e.target.checked)} />
          Show people who have left ({leftCount})
        </label>
      )}

      {allMissing.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <div className="text-[13px] font-semibold text-ink">Not in the register yet</div>
              <p className="text-[12px] text-ink-3">Teacher records or people a new EIS pull found. Add them to give them a role or a manager.</p>
            </div>
            <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => addMissing(allMissing)}>
              Add all {allMissing.length}
            </button>
          </div>
          <ul className="divide-y divide-border">
            {allMissing.map(it => (
              <li key={it.teacherId ?? it.key} className="py-2 flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-[13px] text-ink truncate">{it.name}</span>
                  <span className="block text-[11px] text-ink-3 truncate">
                    {it.teacherId ? 'Teacher' : [it.roles.join(' / '), it.members.map(m => m.branch).join(', ')].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <button type="button" className={BTN} disabled={busy} onClick={() => addMissing([it])}
                        aria-label={`Add ${it.name}`}>Add</button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <form onSubmit={submitTeacher} className="space-y-2" aria-label="Add a teacher">
          <div className="text-[13px] font-semibold text-ink">Add a teacher</div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label htmlFor="new-teacher-name" className={LABEL}>New teacher name</label>
              <input id="new-teacher-name" className="form-input w-full text-[13px]"
                     value={form.name} maxLength={120} placeholder="e.g. Navneet Sir"
                     onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="new-teacher-email" className={LABEL}>New teacher email</label>
              <input id="new-teacher-email" type="email" className="form-input w-full text-[13px]"
                     value={form.email} placeholder="Schedule emails go here"
                     onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
            </div>
          </div>
          <label className="flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer select-none min-h-[36px]">
            <input type="checkbox" className="w-4 h-4" checked={form.login}
                   onChange={e => setForm(f => ({ ...f, login: e.target.checked }))} />
            Also create a login for them
          </label>
          {form.login && (
            <input aria-label="Password for the new login" type="text" autoComplete="off" className="form-input w-full text-[13px]"
                   value={form.password} placeholder={`Password (at least ${MIN_PASSWORD} characters), which you share with them`}
                   onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
          )}
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !form.name.trim()}>Add teacher</button>
        </form>
      </Card>

      <Card>
        <form onSubmit={submitOther} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[12rem]">
            <label htmlFor="staff-new-name" className={LABEL}>Add someone who is not in EIS or the timetable</label>
            <input id="staff-new-name" className="form-input w-full text-[13px]" value={otherName} maxLength={120}
                   onChange={e => setOtherName(e.target.value)} placeholder="e.g. the director"
                   aria-label="Name of the person to add" />
          </div>
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !otherName.trim()}>Add person</button>
        </form>
      </Card>
    </div>
  )
}
