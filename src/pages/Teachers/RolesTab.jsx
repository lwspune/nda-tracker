import { useState } from 'react'
import useStore from '../../store/useStore'
import { Card, Alert } from '../../components/ui'
import { STAFF_PERMISSIONS } from '../../lib/staffPermissions'

const BTN = `text-[12px] px-3 py-1.5 rounded border border-border text-ink-2 hover:bg-surface-2 min-h-[36px]
             disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`

// A role's id is made from its name once and never changes; the name can.
function roleIdFromName(name) {
  return String(name ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31)
}
const ROLE_ID = /^[a-z][a-z0-9_]{1,30}$/

// Roles (superadmin): a named set of permissions. Each person holds one role
// plus any extras (on their page). The database keeps the permission list and
// refuses deleting a role someone still holds.
export default function RolesTab({ roles, people, onChanged }) {
  const saveRole = useStore(s => s.saveStaffRole)
  const [newName, setNewName] = useState('')
  const [note, setNote] = useState(null)
  const [busy, setBusy] = useState(false)

  async function add(e) {
    e.preventDefault()
    const name = newName.trim()
    const id = roleIdFromName(name)
    if (!ROLE_ID.test(id)) { setNote({ kind: 'error', message: 'Start the role name with a letter, two letters at least.' }); return }
    if (roles.some(r => r.id === id)) { setNote({ kind: 'error', message: `There is already a role called ${name}.` }); return }
    setBusy(true)
    const r = await saveRole({ id, name, permissions: [] })
    setBusy(false)
    setNote(r.ok ? { kind: 'ok', message: `Added ${name}. Tick what it opens and save.` } : { kind: 'error', message: r.error })
    if (r.ok) { setNewName(''); await onChanged() }
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-ink-2">
        A role is what a job opens. Give each person a role on their page; anything extra they need goes there too.
      </p>
      {note && <div role="status"><Alert type={note.kind === 'ok' ? 'success' : 'error'}>{note.message}</Alert></div>}
      <div className="grid gap-3 lg:grid-cols-2">
        {roles.map(role => (
          <RoleCard key={role.id} role={role} holders={people.filter(p => p.roleId === role.id && p.status === 'active').length}
                    onChanged={onChanged} />
        ))}
      </div>
      <Card>
        <form onSubmit={add} className="flex flex-wrap items-end gap-2">
          <div className="flex-1 min-w-[12rem]">
            <label htmlFor="new-role-name" className="block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1">New role name</label>
            <input id="new-role-name" className="form-input w-full text-[13px]" value={newName} maxLength={40}
                   placeholder="e.g. Lab assistant" onChange={e => setNewName(e.target.value)} />
          </div>
          <button type="submit" className={BTN_PRIMARY} disabled={busy || !newName.trim()}>Add role</button>
        </form>
      </Card>
    </div>
  )
}

function RoleCard({ role, holders, onChanged }) {
  const saveRole = useStore(s => s.saveStaffRole)
  const deleteRole = useStore(s => s.deleteStaffRole)
  const [name, setName] = useState(role.name)
  const [grants, setGrants] = useState(() => new Set(role.permissions))
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)
  const legendId = `role-${role.id}`

  const changed = name.trim() !== role.name
    || grants.size !== role.permissions.length || role.permissions.some(k => !grants.has(k))

  async function save() {
    setBusy(true)
    const r = await saveRole({ id: role.id, name: name.trim(), permissions: STAFF_PERMISSIONS.map(p => p.key).filter(k => grants.has(k)) })
    setBusy(false)
    setStatus(r.ok ? { kind: 'ok', message: 'Saved.' } : { kind: 'error', message: r.error })
    if (r.ok) await onChanged()
  }
  async function remove() {
    if (!window.confirm(`Delete the role "${role.name}"?`)) return
    setBusy(true)
    const r = await deleteRole(role.id)
    setBusy(false)
    if (!r.ok) { setStatus({ kind: 'error', message: r.error }); return }
    await onChanged()
  }

  return (
    <fieldset className="card px-4 py-3" aria-labelledby={legendId}>
      <legend id={legendId} className="sr-only">{role.name}</legend>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <input className="form-input text-[14px] font-semibold flex-1 min-w-[10rem]" value={name} maxLength={40}
               aria-label={`Name of the ${role.name} role`} onChange={e => setName(e.target.value)} />
        <span className="text-[12px] text-ink-3">{holders} {holders === 1 ? 'person' : 'people'}</span>
      </div>
      <ul className="space-y-1">
        {STAFF_PERMISSIONS.map(p => {
          const id = `${legendId}-${p.key}`
          return (
            <li key={p.key} className="flex items-start gap-2">
              <input id={id} type="checkbox" className="w-4 h-4 mt-0.5 shrink-0" checked={grants.has(p.key)}
                     aria-describedby={`${id}-desc`}
                     onChange={e => setGrants(g => {
                       const next = new Set(g)
                       if (e.target.checked) next.add(p.key)
                       else next.delete(p.key)
                       return next
                     })} />
              <span>
                <label htmlFor={id} className="block text-[12.5px] text-ink cursor-pointer">{p.label}</label>
                <span id={`${id}-desc`} className="block text-[11px] text-ink-3">{p.description}</span>
              </span>
            </li>
          )
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={BTN_PRIMARY} disabled={busy || !changed || !name.trim()} onClick={save}
                aria-label={`Save ${role.name}`}>Save</button>
        <button type="button" className={`${BTN} text-red-700 border-red-200 hover:bg-red-50`} disabled={busy} onClick={remove}
                aria-label={`Delete ${role.name}`}>Delete</button>
        {status && (
          <span role={status.kind === 'error' ? 'alert' : 'status'}
                className={`text-[12px] ${status.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>{status.message}</span>
        )}
      </div>
    </fieldset>
  )
}
