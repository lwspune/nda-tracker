import { useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { PageHeader, Card } from '../../components/ui'
import { managerOptions } from '../../lib/staff/register'
import AccessCard from './AccessCard'
import TeacherRecordCard from './TeacherRecordCard'
import LecturesSection from './LecturesSection'
import AttendanceSection from './AttendanceSection'

const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const LABEL = 'block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1'

// One person's page on the Staff page (superadmin): who they are and report
// to, what they may open and how they sign in, their teacher record, then
// their lectures and attendance. A teacher's name comes from the teacher
// record; everyone else's is the register's.
export default function PersonView({ person, people, staff, roles, loginEmails, loginsError, today, onBack, onChanged }) {
  const teachers = useStore(s => s.timetableTeachers)
  const updatePerson = useStore(s => s.updateStaffPerson)
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(null)
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)

  const teacher = person.teacherId ? teachers.find(t => t.id === person.teacherId) ?? null : null
  const rows = useMemo(() => (staff ?? []).filter(s => s.personId === person.id), [staff, person.id])
  // AttendanceSection reads a staffGroups.js group: one person under every code.
  const group = rows.length
    ? { key: rows.map(r => `${r.branch}|${r.empCode}`).join(','), name: person.displayName,
        roles: [...new Set(rows.map(r => r.role).filter(Boolean))], members: rows }
    : null
  const manager = person.reportsTo ? people.find(p => p.id === person.reportsTo) : null
  const options = useMemo(() => {
    const list = managerOptions(people, person.id)
    return manager && !list.some(x => x.id === manager.id) ? [manager, ...list] : list
  }, [people, person.id, manager])

  const sub = [
    person.designation,
    teacher?.email || null,
    group ? [group.roles.join(' / '), ...rows.map(r => `${r.branch} ${r.empCode}`)].filter(Boolean).join(' · ') : null,
    manager ? `Reports to ${manager.displayName}` : null,
    person.status === 'left' ? 'Has left' : null,
  ].filter(Boolean).join(' · ')

  function startEdit() {
    setForm({ name: person.name, designation: person.designation ?? '', status: person.status, reportsTo: person.reportsTo ?? '' })
    setStatus(null)
    setEditing(true)
  }
  async function save(e) {
    e.preventDefault()
    setBusy(true)
    const r = await updatePerson({
      id: person.id,
      name: person.kind === 'teacher' ? person.name : form.name,
      designation: form.designation.trim() || null,
      reportsTo: form.reportsTo || null,
      status: form.status,
    })
    setBusy(false)
    setStatus(r.ok ? { kind: 'ok', message: 'Saved.' } : { kind: 'error', message: r.error })
    if (r.ok) { setEditing(false); await onChanged() }
  }

  return (
    <div>
      <PageHeader
        title={person.displayName}
        sub={sub || null}
        actions={(
          <>
            <button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={editing ? () => setEditing(false) : startEdit}
                    aria-expanded={editing}>
              {editing ? 'Close details' : 'Edit details'}
            </button>
            <button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={onBack}>← All staff</button>
          </>
        )}
      />

      {status && (
        <div role={status.kind === 'error' ? 'alert' : 'status'}
             className={`mb-3 text-[12.5px] ${status.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>{status.message}</div>
      )}

      {editing && form && (
        <Card className="mb-4">
          <form onSubmit={save} aria-label="Details" className="grid gap-3 sm:grid-cols-2 items-end">
            {person.kind !== 'teacher' && (
              <div>
                <label htmlFor="person-name" className={LABEL}>Name</label>
                <input id="person-name" className="form-input w-full text-[13px]" value={form.name} maxLength={120}
                       onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
              </div>
            )}
            <div>
              <label htmlFor="person-designation" className={LABEL}>Designation</label>
              <input id="person-designation" className="form-input w-full text-[13px]" value={form.designation} maxLength={80}
                     placeholder="e.g. Maths coordinator" onChange={e => setForm(f => ({ ...f, designation: e.target.value }))} />
            </div>
            <div>
              <label htmlFor="person-manager" className={LABEL}>Reports to</label>
              <select id="person-manager" className="form-input w-full text-[13px]" value={form.reportsTo}
                      onChange={e => setForm(f => ({ ...f, reportsTo: e.target.value }))}>
                <option value="">Nobody (top)</option>
                {options.map(o => <option key={o.id} value={o.id}>{o.displayName}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="person-status" className={LABEL}>Status</label>
              <select id="person-status" className="form-input w-full text-[13px]" value={form.status}
                      onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                <option value="active">Works here</option>
                <option value="left">Has left</option>
              </select>
            </div>
            <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
              <button type="submit" className={BTN_PRIMARY} disabled={busy}>Save</button>
              {person.kind === 'teacher' && (
                <span className="text-[11px] text-ink-3">The name is the teacher record's: change it under Teacher record below.</span>
              )}
              {form.status === 'left' && person.status !== 'left' && (
                <span className="text-[11px] text-ink-3">Someone who has left holds no access. Delete their login too.</span>
              )}
            </div>
          </form>
        </Card>
      )}

      <div className="space-y-6">
        <AccessCard person={person} teacher={teacher} roles={roles} loginEmails={loginEmails}
                    loginsError={loginsError} onChanged={onChanged} />
        {person.kind === 'teacher' && <TeacherRecordCard teacher={teacher} loginEmails={loginEmails} />}
        {teacher && <LecturesSection teacher={teacher} today={today} />}
        {teacher && <AttendanceSection teacher={teacher} today={today} canDecide />}
        {/* Anyone who is not a teacher: their EIS days (if any) and their leave. */}
        {!teacher && (
          <AttendanceSection staff={{ members: rows.map(r => ({ branch: r.branch, empCode: r.empCode })), personId: person.id }} today={today} canDecide />
        )}
      </div>
    </div>
  )
}
