import { useCallback, useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Card, Alert, EmptyState } from '../../components/ui'
import {
  describePeople, buildOrgTree, managerOptions, directReportCounts, missingFromRegister,
} from '../../lib/staff/register'

const BTN = `text-[12px] px-3 py-1.5 rounded border border-border text-ink-2 hover:bg-surface-2 min-h-[36px]
             disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const LABEL = 'block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1'

// Settings → Staff (owner, 2026-12-21): every person who works here and who
// each one reports to. Superadmin only — the table is superadmin-only by RLS,
// so a plain admin would read nothing anyway. Reporting lines are picked by
// hand and save at once; the database refuses loops and lines to people who
// have left (staff_people_guard), and the refusal is shown beside the person.
export default function StaffTab() {
  const isSuperadmin = useStore(s => s.isSuperadmin)
  const teachers = useStore(s => s.timetableTeachers)
  const loadRegister = useStore(s => s.loadStaffRegister)
  const addPerson = useStore(s => s.addStaffPerson)
  const updatePerson = useStore(s => s.updateStaffPerson)

  const [data, setData] = useState(null)       // { people, staff }
  const [loadError, setLoadError] = useState(null)
  const [showLeft, setShowLeft] = useState(false)
  const [rowStatus, setRowStatus] = useState({}) // id → { kind, message }
  const [busyId, setBusyId] = useState(null)
  const [adding, setAdding] = useState(false)
  const [addNote, setAddNote] = useState(null)
  const [newName, setNewName] = useState('')

  const reload = useCallback(async () => {
    const r = await loadRegister()
    if (!r.ok) { setLoadError(r.error); return }
    setLoadError(null)
    setData({ people: r.people, staff: r.staff })
  }, [loadRegister])

  useEffect(() => {
    if (!isSuperadmin) return
    let cancelled = false
    loadRegister().then(r => {
      if (cancelled) return
      if (!r.ok) { setLoadError(r.error); return }
      setData({ people: r.people, staff: r.staff })
    })
    return () => { cancelled = true }
  }, [isSuperadmin, loadRegister])

  const people = useMemo(
    () => (data ? describePeople(data.people, { teachers, staff: data.staff }) : []),
    [data, teachers])
  const tree = useMemo(() => buildOrgTree(people, { includeLeft: showLeft }), [people, showLeft])
  const counts = useMemo(() => directReportCounts(people), [people])
  const missing = useMemo(
    () => (data ? missingFromRegister({ teachers, staff: data.staff, people: data.people }) : { teachers: [], staff: [] }),
    [data, teachers])
  const missingCount = missing.teachers.length + missing.staff.length
  const leftCount = people.filter(p => p.status === 'left').length
  const linesSet = people.filter(p => p.status === 'active' && p.reportsTo).length

  if (!isSuperadmin) {
    return <EmptyState icon="🔒" title="Staff" sub="The staff register is only for superadmin." />
  }

  async function save(person, patch) {
    setBusyId(person.id)
    setRowStatus(s => ({ ...s, [person.id]: null }))
    const r = await updatePerson({
      id: person.id, name: person.name, designation: person.designation,
      reportsTo: person.reportsTo, status: person.status, ...patch,
    })
    setBusyId(null)
    if (!r.ok) {
      setRowStatus(s => ({ ...s, [person.id]: { kind: 'error', message: r.error } }))
      return false
    }
    setRowStatus(s => ({ ...s, [person.id]: { kind: 'ok', message: 'Saved.' } }))
    await reload()
    return true
  }

  async function addMissing(items) {
    setAdding(true)
    setAddNote(null)
    const failures = []
    for (const it of items) {
      const r = it.teacherId
        ? await addPerson({ name: it.name, teacherId: it.teacherId })
        : await addPerson({ name: it.name, eis: it.members.map(m => ({ branch: m.branch, empCode: m.empCode })) })
      if (!r.ok) failures.push(`${it.name}: ${r.error}`)
    }
    setAdding(false)
    setAddNote(failures.length
      ? { kind: 'error', message: `Could not add ${failures.length}: ${failures.join(' ')}` }
      : { kind: 'ok', message: `Added ${items.length}.` })
    await reload()
  }

  async function addByName(e) {
    e.preventDefault()
    const name = newName.trim()
    if (!name) return
    setAdding(true)
    const r = await addPerson({ name })
    setAdding(false)
    setAddNote(r.ok ? { kind: 'ok', message: `Added ${name}.` } : { kind: 'error', message: r.error })
    if (r.ok) { setNewName(''); await reload() }
  }

  if (loadError) return <Alert type="error">{loadError}</Alert>
  if (!data) return <p className="text-[13px] text-ink-3 italic">Loading the staff register…</p>

  const allMissing = [...missing.teachers, ...missing.staff]

  return (
    <div className="space-y-4">
      {addNote && <div role="status"><Alert type={addNote.kind === 'ok' ? 'success' : 'error'}>{addNote.message}</Alert></div>}

      {missingCount > 0 && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <div>
              <div className="text-[13px] font-semibold text-ink">Not in the register yet</div>
              <p className="text-[12px] text-ink-3">New teacher records, or people a new EIS pull found.</p>
            </div>
            <button type="button" className={BTN_PRIMARY} disabled={adding} onClick={() => addMissing(allMissing)}>
              Add all {missingCount}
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
                <button type="button" className={BTN} disabled={adding} onClick={() => addMissing([it])}
                        aria-label={`Add ${it.name}`}>Add</button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card>
        <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
          <div>
            <div className="text-[13px] font-semibold text-ink">Who reports to whom</div>
            <p className="text-[12px] text-ink-3">
              {people.length - leftCount} people · {linesSet} with a manager set. Pick each person's manager; it saves at once.
            </p>
          </div>
          {leftCount > 0 && (
            <label className="flex items-center gap-2 text-[12px] text-ink-2 cursor-pointer select-none min-h-[36px]">
              <input type="checkbox" className="w-4 h-4" checked={showLeft} onChange={e => setShowLeft(e.target.checked)} />
              Show people who have left ({leftCount})
            </label>
          )}
        </div>
        {tree.length === 0
          ? <p className="text-[13px] text-ink-3 italic">Nobody in the register yet.</p>
          : (
            <ul className="space-y-1.5">
              {tree.map(n => (
                <PersonNode key={n.person.id} node={n} people={people} counts={counts}
                            busyId={busyId} rowStatus={rowStatus} onSave={save} />
              ))}
            </ul>
          )}
      </Card>

      <Card>
        <form onSubmit={addByName} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[12rem]">
            <label htmlFor="staff-new-name" className={LABEL}>Add someone who is not in EIS or the timetable</label>
            <input id="staff-new-name" className="form-input w-full text-[13px]" value={newName} maxLength={120}
                   onChange={e => setNewName(e.target.value)} placeholder="e.g. the director"
                   aria-label="Name of the person to add" />
          </div>
          <button type="submit" className={BTN_PRIMARY} disabled={adding || !newName.trim()}>Add person</button>
        </form>
      </Card>
    </div>
  )
}

function PersonNode({ node, people, counts, busyId, rowStatus, onSave }) {
  const p = node.person
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState(null)
  const options = useMemo(() => {
    const list = managerOptions(people, p.id)
    // A select cannot show a value it does not offer: keep the current manager
    // listed even when they could not be picked anew (someone who left).
    const current = p.reportsTo && people.find(x => x.id === p.reportsTo)
    return current && !list.some(x => x.id === current.id) ? [current, ...list] : list
  }, [people, p.id, p.reportsTo])
  const n = counts.get(p.id) ?? 0
  const status = rowStatus[p.id]
  const busy = busyId === p.id
  const nameId = `staff-name-${p.id}`

  function startEdit() {
    setForm({ name: p.name, designation: p.designation ?? '', status: p.status })
    setEditing(true)
  }
  async function submit(e) {
    e.preventDefault()
    const ok = await onSave(p, {
      name: p.kind === 'teacher' ? p.name : form.name,
      designation: form.designation.trim() || null,
      status: form.status,
    })
    if (ok) setEditing(false)
  }

  return (
    <li>
      <div className={`rounded-md border border-border px-3 py-2 ${p.status === 'left' ? 'bg-surface-2 opacity-75' : 'bg-white'}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex-1 min-w-[12rem]">
            <div className="flex flex-wrap items-center gap-2">
              <span id={nameId} data-person-name className="text-[14px] font-semibold text-ink">{p.displayName}</span>
              {p.designation && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200">
                  {p.designation}
                </span>
              )}
              {p.status === 'left' && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700 border border-gray-300">Left</span>
              )}
            </div>
            <div className="text-[11px] text-ink-3">
              <span>{p.detail}</span>{n > 0 &&<> · <span>{n} {n === 1 ? 'reports' : 'report'} to them</span></>}
            </div>
          </div>
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              className="form-input text-[12px] py-1 min-h-[36px] flex-1 sm:flex-none sm:w-56"
              aria-label={`Who ${p.displayName} reports to`}
              value={p.reportsTo ?? ''}
              disabled={busy}
              onChange={e => {
                const next = e.target.value || null
                if (next !== (p.reportsTo ?? null)) onSave(p, { reportsTo: next })
              }}
            >
              <option value="">Reports to nobody (top)</option>
              {options.map(o => <option key={o.id} value={o.id}>{o.displayName}</option>)}
            </select>
            <button type="button" className={BTN} onClick={editing ? () => setEditing(false) : startEdit}
                    aria-label={editing ? `Close editing ${p.displayName}` : `Edit ${p.displayName}`} aria-expanded={editing}>
              {editing ? 'Close' : 'Edit'}
            </button>
          </div>
        </div>

        {editing && form && (
          <form onSubmit={submit} className="mt-3 grid gap-2 sm:grid-cols-3 items-end">
            {p.kind !== 'teacher' && (
              <div>
                <label htmlFor={`${nameId}-n`} className={LABEL}>Name</label>
                <input id={`${nameId}-n`} className="form-input w-full text-[13px]" value={form.name} maxLength={120}
                       onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
              </div>
            )}
            <div>
              <label htmlFor={`${nameId}-d`} className={LABEL}>Designation</label>
              <input id={`${nameId}-d`} className="form-input w-full text-[13px]" value={form.designation} maxLength={80}
                     placeholder="e.g. Maths coordinator"
                     onChange={e => setForm(f => ({ ...f, designation: e.target.value }))} />
            </div>
            <div>
              <label htmlFor={`${nameId}-s`} className={LABEL}>Status</label>
              <select id={`${nameId}-s`} className="form-input w-full text-[13px]" value={form.status}
                      onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                <option value="active">Works here</option>
                <option value="left">Has left</option>
              </select>
            </div>
            <div className="sm:col-span-3 flex flex-wrap items-center gap-2">
              <button type="submit" className={BTN_PRIMARY} disabled={busy}>Save</button>
              {p.kind === 'teacher' && (
                <span className="text-[11px] text-ink-3">The name comes from the teacher record (Settings → Teachers).</span>
              )}
            </div>
          </form>
        )}

        {status && (
          <div role={status.kind === 'error' ? 'alert' : 'status'}
               className={`mt-1 text-[12px] ${status.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>
            {status.message}
          </div>
        )}
      </div>

      {node.children.length > 0 && (
        <ul className="mt-1.5 space-y-1.5 pl-3 sm:pl-6 border-l-2 border-border ml-2" aria-label={`Reports to ${p.displayName}`}>
          {node.children.map(c => (
            <PersonNode key={c.person.id} node={c} people={people} counts={counts}
                        busyId={busyId} rowStatus={rowStatus} onSave={onSave} />
          ))}
        </ul>
      )}
    </li>
  )
}
