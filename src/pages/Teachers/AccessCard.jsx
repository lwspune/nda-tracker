import { useState } from 'react'
import useStore from '../../store/useStore'
import { STAFF_PERMISSIONS } from '../../lib/staffPermissions'
import { callStaffLogin, MIN_PASSWORD, looksLikeEmail } from './staffLogin'

const BTN = `text-[12px] px-3 py-1.5 rounded border border-border text-ink-2 hover:bg-surface-2 min-h-[36px]
             disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const BTN_PRIMARY = `btn btn-primary px-4 text-[12px] min-h-[36px] disabled:opacity-40
                     focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`
const LABEL = 'block text-[10px] font-bold text-ink-3 uppercase tracking-wide mb-1'

// What a person may open (one role + extras) and how they sign in.
//
// Every staff login is role='teacher' on the auth side. A teacher signs in with
// their teacher record's email; anyone else with the login email kept on their
// register row (the endpoint writes it). The database (staff_has_permission)
// is what every check asks; this only sets it.
export default function AccessCard({ person, teacher, roles, loginEmails, loginsError, onChanged }) {
  const setAccess = useStore(s => s.setStaffPersonAccess)
  const [roleId, setRoleId] = useState(person.roleId ?? '')
  const [extras, setExtras] = useState(() => new Set(person.extraPermissions))
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)

  const fromRole = new Set(roles.find(r => r.id === roleId)?.permissions ?? [])
  const keptExtras = STAFF_PERMISSIONS.map(p => p.key).filter(k => extras.has(k) && !fromRole.has(k))
  const changed = (roleId || null) !== (person.roleId ?? null)
    || keptExtras.length !== person.extraPermissions.length
    || keptExtras.some(k => !person.extraPermissions.includes(k))

  async function save() {
    setBusy(true)
    const r = await setAccess({ id: person.id, roleId: roleId || null, extras: keptExtras })
    setBusy(false)
    setStatus(r.ok ? { kind: 'ok', message: 'Saved. It applies the next time they open the app.' } : { kind: 'error', message: r.error })
    if (r.ok) await onChanged()
  }

  return (
    <section aria-labelledby={`access-${person.id}`} className="card px-4 py-4">
      <h2 id={`access-${person.id}`} className="text-[15px] font-bold text-ink mb-3">Access</h2>
      {person.status === 'left' && (
        <p className="text-[12.5px] text-ink-2 mb-3">They have left, so they hold no access whatever is set here.</p>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        <div>
          <label htmlFor={`role-${person.id}`} className={LABEL}>Role</label>
          <select id={`role-${person.id}`} className="form-input w-full text-[13px] mb-3" value={roleId}
                  onChange={e => setRoleId(e.target.value)}>
            <option value="">No role</option>
            {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <fieldset>
            <legend className={LABEL}>What they can open</legend>
            <ul className="space-y-1">
              {STAFF_PERMISSIONS.map(p => {
                const id = `perm-${person.id}-${p.key}`
                const inRole = fromRole.has(p.key)
                return (
                  <li key={p.key} className="flex items-start gap-2">
                    <input id={id} type="checkbox" className="w-4 h-4 mt-0.5 shrink-0"
                           checked={inRole || extras.has(p.key)} disabled={inRole}
                           aria-describedby={`${id}-desc`}
                           onChange={e => setExtras(x => {
                             const next = new Set(x)
                             if (e.target.checked) next.add(p.key)
                             else next.delete(p.key)
                             return next
                           })} />
                    <span>
                      <label htmlFor={id} className="block text-[12.5px] text-ink cursor-pointer">{p.label}</label>
                      <span id={`${id}-desc`} className="block text-[11px] text-ink-3">
                        {inRole ? 'From the role.' : p.description}
                      </span>
                    </span>
                  </li>
                )
              })}
            </ul>
          </fieldset>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" className={BTN_PRIMARY} disabled={busy || !changed} onClick={save}>Save access</button>
            {status && (
              <span role={status.kind === 'error' ? 'alert' : 'status'}
                    className={`text-[12px] ${status.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>{status.message}</span>
            )}
          </div>
        </div>
        <LoginBlock person={person} teacher={teacher} loginEmails={loginEmails} loginsError={loginsError} onChanged={onChanged} />
      </div>
    </section>
  )
}

function LoginBlock({ person, teacher, loginEmails, loginsError, onChanged }) {
  const isTeacher = person.kind === 'teacher'
  const fixedEmail = isTeacher ? (teacher?.email ?? '').trim() : (person.loginEmail ?? '')
  const hasLogin = Boolean(fixedEmail && loginEmails?.has(fixedEmail.toLowerCase()))
  const [email, setEmail] = useState(fixedEmail)
  const [password, setPassword] = useState('')
  const [resetting, setResetting] = useState(false)
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(false)

  async function run(body, ok) {
    setBusy(true)
    setStatus(null)
    const r = await callStaffLogin(body)
    setBusy(false)
    if (!r.ok) { setStatus({ kind: 'error', message: r.error || 'That did not work.' }); return }
    setStatus({ kind: 'ok', message: ok })
    setPassword('')
    setResetting(false)
    await onChanged()
  }

  const create = () => {
    const to = (isTeacher ? fixedEmail : email).trim()
    run(
      isTeacher
        ? { action: 'create', email: to, password, name: person.displayName }
        : { action: 'create', email: to, password, name: person.displayName, personId: person.id },
      `Login created. Share the password with ${to}.`,
    )
  }
  const reset = () => run({ action: 'reset', email: fixedEmail, newPassword: password }, `Password set. Share it with ${fixedEmail}.`)
  const remove = () => {
    if (!window.confirm(`Delete the login ${fixedEmail}? ${person.displayName} will no longer be able to sign in.`)) return
    run({ action: 'delete', email: fixedEmail }, 'Login deleted.')
  }

  const passwordField = (
    <div>
      <label htmlFor={`pw-${person.id}`} className={LABEL}>New password</label>
      <input id={`pw-${person.id}`} type="text" autoComplete="off" className="form-input w-full text-[13px]"
             value={password} placeholder={`At least ${MIN_PASSWORD} characters`} onChange={e => setPassword(e.target.value)} />
    </div>
  )

  let body
  if (loginEmails === null) {
    body = <p className="text-[12.5px] text-red-700">{loginsError || 'Could not read the logins.'}</p>
  } else if (hasLogin) {
    body = (
      <>
        <p className="text-[12.5px] text-ink-2 mb-2 break-all">{`Signs in as ${fixedEmail}.`}</p>
        {resetting ? (
          <div className="space-y-2">
            {passwordField}
            <div className="flex gap-2">
              <button type="button" className={BTN_PRIMARY} disabled={busy || password.length < MIN_PASSWORD} onClick={reset}>Set password</button>
              <button type="button" className={BTN} onClick={() => { setResetting(false); setPassword('') }}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN} disabled={busy} onClick={() => setResetting(true)}>Reset password</button>
            <button type="button" className={`${BTN} text-red-700 border-red-200 hover:bg-red-50`} disabled={busy} onClick={remove}>Delete login</button>
          </div>
        )}
      </>
    )
  } else if (isTeacher && !fixedEmail) {
    body = <p className="text-[12.5px] text-ink-2">Add an email to the teacher record below to give them a login.</p>
  } else {
    const to = isTeacher ? fixedEmail : email
    body = (
      <div className="space-y-2">
        <p className="text-[12.5px] text-ink-2">No login yet.</p>
        {isTeacher ? (
          <p className="text-[12.5px] text-ink-2">The login will be <span className="font-mono">{fixedEmail}</span>, their teacher record's email.</p>
        ) : (
          <div>
            <label htmlFor={`login-${person.id}`} className={LABEL}>Login email</label>
            <input id={`login-${person.id}`} type="email" className="form-input w-full text-[13px]" value={email}
                   placeholder="Their own email" onChange={e => setEmail(e.target.value)} />
          </div>
        )}
        {passwordField}
        <button type="button" className={BTN_PRIMARY}
                disabled={busy || !looksLikeEmail(to) || password.length < MIN_PASSWORD} onClick={create}>Create login</button>
      </div>
    )
  }

  return (
    <div>
      <div className={LABEL}>Login</div>
      {body}
      {status && (
        <div role={status.kind === 'error' ? 'alert' : 'status'}
             className={`mt-2 text-[12px] ${status.kind === 'error' ? 'text-red-700' : 'text-green-700'}`}>{status.message}</div>
      )}
    </div>
  )
}
