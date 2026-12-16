import { useState } from 'react'
import useStore from '../../store/useStore'
import { supabase } from '../../lib/supabase'
import { Alert } from '../../components/ui'
import FlowOffNote from '../../components/ui/FlowOffNote'
import { fmtDate } from '../../lib/dates'
import { isFlowEnabled, getFlow } from '../../lib/whatsappFlows'
import { FEE_SEND_GROUP } from '../../lib/fees/feeMessage'
import { describeReminder, formatInr, maskMobile, addedByOf } from '../../lib/fees/feesView'
import { sendFeeGroup } from '../../lib/fees/feesData'

const SECTIONS = [
  { which: 'before', flow: 'feeBefore', title: 'Before the due date', noun: 'before-due reminder' },
  { which: 'overdue', flow: 'feeOverdue', title: 'Overdue', noun: 'overdue reminder' },
]

const REASONS = {
  blocked: 'blocked or quit',
  'already sent': 'already sent',
  'no parent number': 'no parent number (LWS Pune)',
  'no usable number': 'no usable number',
}

// The preview and the send use the same planReminders(): the server re-plans
// from the database and sends only what this list shows, for the ids posted.
// canSend=false (fee collection staff): the list only, no send or test controls.
export default function RemindersToday({ plan, byId, freshness, templates, onSent, canSend = true }) {
  const skipped = Object.entries(plan.skipped.reduce((a, s) => {
    (a[s.reason] ??= []).push(s.lwsId)
    return a
  }, {}))

  return (
    <div className="flex flex-col gap-6">
      {SECTIONS.map(sec => (
        <Section key={sec.which} sec={sec} rows={plan.send.filter(r => r.kind === sec.which)}
          byId={byId} freshness={freshness} templates={templates} onSent={onSent} canSend={canSend} />
      ))}

      {skipped.length > 0 && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-ink-2 font-semibold min-h-[44px] flex items-center">
            Not sent today: {skipped.map(([reason, ids]) => `${ids.length} ${REASONS[reason] ?? reason}`).join(' · ')}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {skipped.map(([reason, ids]) => (
              <li key={reason}>
                <span className="font-semibold">{REASONS[reason] ?? reason}:</span>{' '}
                {ids.map(id => byId.get(id)?.canonical_name ?? id).join(', ')}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  )
}

function Section({ sec, rows, byId, freshness, templates, onSent, canSend }) {
  const flowOn = useStore(s => isFlowEnabled(s.whatsappFlows, sec.flow))
  const [confirming, setConfirming] = useState(false)
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)
  const [testNumber, setTestNumber] = useState('')

  const envVar = getFlow(sec.flow).envVar
  const templateMissing = templates != null && !(templates.shared && templates.configured?.[sec.flow])
  const sendBlocked = !freshness.fresh || !flowOn || templateMissing || progress != null
  const n = rows.length
  const label = `Send ${n} ${sec.noun}${n === 1 ? '' : 's'}`

  async function run(groups, redirectTo) {
    const tally = { test: Boolean(redirectTo), sent: 0, failed: 0, skipped: 0, alreadySent: 0, problems: [] }
    setResult(null)
    setProgress({ done: 0, total: groups.flat().length })
    try {
      let done = 0
      for (const lwsIds of groups) {
        const r = await sendFeeGroup(supabase, { which: sec.which, lwsIds, ...(redirectTo ? { redirectTo } : {}) })
        tally.sent += r.sent ?? 0
        tally.failed += r.failed ?? 0
        tally.skipped += r.skipped ?? 0
        tally.alreadySent += r.alreadySent ?? 0
        tally.problems.push(...(r.lines ?? []).filter(l => /^\s*(FAIL|WARN|STOP)/.test(l)).map(l => l.trim()))
        done += lwsIds.length
        setProgress({ done, total: groups.flat().length })
      }
    } catch (e) {
      tally.error = e.message || String(e)
    } finally {
      setProgress(null)
      setResult(tally)
      if (!redirectTo) onSent()
    }
  }

  function sendAll() {
    setConfirming(false)
    const ids = rows.map(r => r.lwsId)
    const groups = []
    for (let i = 0; i < ids.length; i += FEE_SEND_GROUP) groups.push(ids.slice(i, i + FEE_SEND_GROUP))
    run(groups)
  }

  return (
    <section aria-label={sec.title} className="card">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="text-[15px] font-bold">{sec.title} ({n})</h2>
        {canSend && n > 0 && !confirming && (
          <button type="button" className="btn btn-primary text-[13px] min-h-[44px] px-4"
            disabled={sendBlocked} onClick={() => setConfirming(true)}>
            {label}
          </button>
        )}
        {confirming && (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <span>Send {n} WhatsApp message{n === 1 ? '' : 's'} to families now?</span>
            <button type="button" className="btn btn-primary text-[13px] min-h-[44px] px-4" onClick={sendAll}>Yes, send</button>
            <button type="button" className="btn text-[13px] min-h-[44px] px-4" onClick={() => setConfirming(false)}>Cancel</button>
          </div>
        )}
      </div>

      {canSend && <div className="flex flex-col gap-1 mb-3">
        {!flowOn && <FlowOffNote flow={sec.flow} />}
        {templateMissing && (
          <span className="text-[12px] text-ink-2">
            Template not approved yet: sending is off until {envVar} is set in Vercel.
          </span>
        )}
        {progress && <span className="text-[12px] text-ink-2" role="status">Sending {progress.done} of {progress.total}…</span>}
      </div>}

      {result && <SendResult result={result} />}

      {n === 0 ? (
        <p className="text-[13px] text-ink-2">Nothing to send today.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-ink-2 text-[12px] bg-surface-2">
                  <th className="py-2 px-3">Student</th><th className="py-2 px-3">Branch</th>
                  <th className="py-2 px-3">Added by</th>
                  <th className="py-2 px-3">Reminder</th><th className="py-2 px-3">Instalment</th>
                  <th className="py-2 px-3">Amount</th><th className="py-2 px-3">Sent to</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(r => {
                  const st = byId.get(r.lwsId)
                  return (
                    <tr key={r.lwsId} className="border-t border-border">
                      <td className="py-2 px-3 font-semibold">{st?.canonical_name ?? r.lwsId}</td>
                      <td className="py-2 px-3">{st?.branch}</td>
                      <td className="py-2 px-3">{addedByOf(byId, r.lwsId)}</td>
                      <td className="py-2 px-3">{describeReminder(r)}</td>
                      <td className="py-2 px-3">{r.kind === 'before' ? 'Due' : 'Was due'} {fmtDate(r.dueDate)}</td>
                      <td className="py-2 px-3">{formatInr(r.amount)}</td>
                      <td className="py-2 px-3">
                        {r.recipient.role === 'parent' ? 'Parent' : 'Student (no parent no.)'} {maskMobile(r.recipient.mobile)}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {canSend && <div className="flex flex-wrap items-end gap-2 mt-4">
            <label className="flex flex-col gap-1 text-[12px] text-ink-2">
              Test number
              <input type="tel" inputMode="numeric" value={testNumber} onChange={e => setTestNumber(e.target.value)}
                className="form-input text-[13px] min-h-[44px] px-3 w-[180px]" placeholder="Your WhatsApp number" />
            </label>
            <button type="button" className="btn text-[13px] min-h-[44px] px-4"
              disabled={!testNumber.trim() || templateMissing || progress != null}
              onClick={() => run([[rows[0].lwsId]], testNumber.trim())}>
              Send test of the first
            </button>
            <span className="text-[12px] text-ink-2">Goes only to this number and is not logged.</span>
          </div>}
        </>
      )}
    </section>
  )
}

function SendResult({ result }) {
  if (result.error) {
    return <div className="mb-3"><Alert type="error">{result.error} Sent before it stopped: {result.sent}.</Alert></div>
  }
  return (
    <div className="mb-3">
      <Alert type={result.failed ? 'warning' : 'success'}>
        <div>
          {result.test ? 'Test: ' : ''}Sent {result.sent} · failed {result.failed} · already sent {result.alreadySent}
          {result.skipped ? ` · not due ${result.skipped}` : ''}
          {result.problems.length > 0 && (
            <ul className="mt-1 font-mono text-[11.5px]">{result.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
          )}
        </div>
      </Alert>
    </div>
  )
}
