import { useState } from 'react'
import { supabase } from '../../lib/supabase'
import { Alert } from '../../components/ui'
import { fmtDate, fmtTimestamp } from '../../lib/dates'
import { AGE_BUCKETS, describeReminder, formatInr, maskMobile, addedByOf } from '../../lib/fees/feesView'
import { addCallNote } from '../../lib/fees/feesData'

const TH = 'py-2 px-3 font-semibold'
const TD = 'py-2 px-3'

function Table({ head, children, foot }) {
  return (
    <div className="overflow-x-auto card p-0">
      <table className="w-full text-[13px]">
        <thead>
          <tr className="text-left text-ink-2 text-[12px] bg-surface-2">
            {head.map(h => <th key={h} scope="col" className={TH}>{h}</th>)}
          </tr>
        </thead>
        <tbody>{children}</tbody>
        {foot && <tfoot>{foot}</tfoot>}
      </table>
    </div>
  )
}

const nameOf = (byId, id) => byId.get(id)?.canonical_name ?? id

export function UpcomingTab({ rows, byId }) {
  if (!rows.length) return <p className="text-[13px] text-ink-2">No instalments fall due in the next 30 days.</p>
  return (
    <Table head={['Due', 'Student', 'Branch', 'Added by', 'Amount', 'In']}>
      {rows.map(r => (
        <tr key={`${r.lwsId}|${r.dueDate}`} className="border-t border-border">
          <td className={TD}>{fmtDate(r.dueDate)}</td>
          <td className={`${TD} font-semibold`}>{nameOf(byId, r.lwsId)}</td>
          <td className={TD}>{byId.get(r.lwsId)?.branch}</td>
          <td className={TD}>{addedByOf(byId, r.lwsId)}</td>
          <td className={TD}>{formatInr(r.amount)}</td>
          <td className={TD}>{r.days === 0 ? 'today' : `${r.days} day${r.days === 1 ? '' : 's'}`}</td>
        </tr>
      ))}
    </Table>
  )
}

const WHAT_HAPPENS = ['WhatsApp: day 3, then weekly', 'WhatsApp, until 4 reminders sent', 'Call list', 'Call list', 'Call list']

export function OverdueTab({ ageing, overdue, byId }) {
  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Overdue by how late">
        <h2 className="text-[15px] font-bold mb-2">Overdue by how late</h2>
        <Table
          head={['Days late', 'LWS Pune students', 'APJ students', 'Amount overdue', 'What happens']}
          foot={(
            <tr className="border-t border-border-2 font-bold">
              <th scope="row" className={`${TD} text-left`}>Total</th>
              <td className={TD}>{ageing.total.lws}</td>
              <td className={TD}>{ageing.total.apj}</td>
              <td className={TD}>{formatInr(ageing.total.amount)}</td>
              <td className={TD} />
            </tr>
          )}
        >
          {ageing.rows.map((r, i) => (
            <tr key={r.label} className="border-t border-border">
              <th scope="row" className={`${TD} text-left font-semibold`}>{r.label}</th>
              <td className={TD}>{r.lws}</td>
              <td className={TD}>{r.apj}</td>
              <td className={TD}>{formatInr(r.amount)}</td>
              <td className={TD}>{WHAT_HAPPENS[i] ?? ''}</td>
            </tr>
          ))}
        </Table>
        <p className="text-[12px] text-ink-3 mt-1">
          A student is counted once, by their oldest unpaid instalment. Buckets: {AGE_BUCKETS.map(b => b.label).join(', ')} days.
        </p>
      </section>

      <section aria-label="Every overdue student">
        <h2 className="text-[15px] font-bold mb-2">Every overdue student ({overdue.length})</h2>
        <Table head={['Student', 'Branch', 'Added by', 'Days late', 'Instalments late', 'Owed overdue']}>
          {overdue.map(o => (
            <tr key={o.lwsId} className="border-t border-border">
              <td className={`${TD} font-semibold`}>{nameOf(byId, o.lwsId)}</td>
              <td className={TD}>{byId.get(o.lwsId)?.branch}</td>
              <td className={TD}>{addedByOf(byId, o.lwsId)}</td>
              <td className={TD}>{o.daysLate}</td>
              <td className={TD}>{o.instalments}</td>
              <td className={TD}>{formatInr(o.amount)}</td>
            </tr>
          ))}
        </Table>
      </section>
    </div>
  )
}

export function CallListTab({ callList, byId, notes, userEmail, onNoteAdded }) {
  const [hideBlocked, setHideBlocked] = useState(true)
  const [editing, setEditing] = useState(null)
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  const lastNote = new Map()
  for (const n of notes) if (!lastNote.has(n.lws_id)) lastNote.set(n.lws_id, n)
  const blockedCount = callList.filter(c => c.blocked).length
  const rows = hideBlocked ? callList.filter(c => !c.blocked) : callList

  async function save(lwsId) {
    setSaving(true)
    setError(null)
    try {
      const note = await addCallNote(supabase, lwsId, draft, userEmail)
      onNoteAdded(note)
      setEditing(null)
      setDraft('')
    } catch (e) {
      setError(e.message || String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] text-ink-2">
        Over 90 days late. No WhatsApp here: someone calls the family, then notes what was agreed.
      </p>
      <label className="flex items-center gap-2 text-[13px] min-h-[44px]">
        <input type="checkbox" checked={hideBlocked} onChange={e => setHideBlocked(e.target.checked)} />
        Hide blocked / quit ({blockedCount})
      </label>
      {error && <Alert type="error">{error}</Alert>}
      <Table head={['Student', 'Branch', 'Added by', 'Days late', 'Owed overdue', 'Last note', 'Action']}>
        {rows.map(c => {
          const name = nameOf(byId, c.lwsId)
          const note = lastNote.get(c.lwsId)
          return (
            <tr key={c.lwsId} className="border-t border-border align-top">
              <td className={TD}>
                <div className="font-semibold">{name}</div>
                <div className="text-[11.5px] text-ink-2">
                  {c.instalments} instalment{c.instalments === 1 ? '' : 's'} late{c.blocked ? ' · blocked/quit' : ''}
                </div>
              </td>
              <td className={TD}>{byId.get(c.lwsId)?.branch}</td>
              <td className={TD}>{addedByOf(byId, c.lwsId)}</td>
              <td className={TD}>{c.daysLate}</td>
              <td className={TD}>{formatInr(c.amount)}</td>
              <td className={TD}>
                {note ? (
                  <>
                    <div>{note.note}</div>
                    <div className="text-[11.5px] text-ink-3">{fmtTimestamp(note.created_at)}</div>
                  </>
                ) : '—'}
                {editing === c.lwsId && (
                  <div className="flex flex-col gap-2 mt-2">
                    <textarea aria-label={`Call note for ${name}`} value={draft} maxLength={2000}
                      onChange={e => setDraft(e.target.value)} rows={3}
                      className="form-input text-[13px] px-3 py-2 w-full min-w-[220px]" />
                    <div className="flex gap-2">
                      <button type="button" className="btn btn-primary text-[13px] min-h-[44px] px-4"
                        disabled={saving || !draft.trim()} onClick={() => save(c.lwsId)}>Save note</button>
                      <button type="button" className="btn text-[13px] min-h-[44px] px-4"
                        onClick={() => { setEditing(null); setDraft('') }}>Cancel</button>
                    </div>
                  </div>
                )}
              </td>
              <td className={TD}>
                {editing !== c.lwsId && (
                  <button type="button" className="btn text-[12.5px] min-h-[44px] px-3"
                    aria-label={`Add call note for ${name}`}
                    onClick={() => { setEditing(c.lwsId); setDraft('') }}>
                    Add call note
                  </button>
                )}
              </td>
            </tr>
          )
        })}
      </Table>
    </div>
  )
}

const STATUS = { sent: 'Sent', sending: 'Sending', failed: 'Failed' }

export function ReminderLogTab({ reminders, byId }) {
  if (!reminders.length) return <p className="text-[13px] text-ink-2">No reminders sent yet.</p>
  return (
    <Table head={['Sent', 'Student', 'Added by', 'Reminder', 'For', 'To', 'Status']}>
      {reminders.map(r => {
        const n = Number(String(r.step).split('-')[1])
        return (
          <tr key={r.id} className="border-t border-border">
            <td className={TD}>{fmtTimestamp(r.created_at)}</td>
            <td className={`${TD} font-semibold`}>{nameOf(byId, r.lws_id)}</td>
            <td className={TD}>{addedByOf(byId, r.lws_id)}</td>
            <td className={TD}>{describeReminder({ kind: r.kind, step: r.step, days: n })}</td>
            <td className={TD}>{fmtDate(r.due_date)} · {formatInr(r.amount)}</td>
            <td className={TD}>{r.recipient_role === 'parent' ? 'Parent' : 'Student'} {maskMobile(r.mobile)}</td>
            <td className={TD}>
              <span className={r.status === 'failed' ? 'text-danger font-semibold' : ''}>{STATUS[r.status] ?? r.status}</span>
              {r.detail && <span className="text-ink-2">: {r.detail}</span>}
            </td>
          </tr>
        )
      })}
    </Table>
  )
}
