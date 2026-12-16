import { useState } from 'react'
import useStore from '../../store/useStore'
import { Alert, ModalShell } from '../../components/ui'
import { validateLeaveRequest, LEAVE_BACKDATE_DAYS, LEAVE_REASON_MAX } from '../../lib/teachers/teacherMonth'

// A teacher's own leave request. Full days only. The form checks the rules to
// save a round trip; teacher_leave_apply in the database is the boundary and
// re-checks every one (and the overlap, which only it can see).
export default function ApplyLeaveModal({ today, onClose, onApplied }) {
  const applyLeave = useStore(s => s.applyTeacherLeave)
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState(null)
  const [sending, setSending] = useState(false)

  async function submit(e) {
    e.preventDefault()
    const problem = validateLeaveRequest({ fromDate, toDate, reason }, today)
    if (problem) { setError(problem); return }
    setSending(true); setError(null)
    const r = await applyLeave({ fromDate, toDate, reason: reason.trim() })
    setSending(false)
    if (!r.ok) { setError(r.error); return }
    onApplied()
  }

  return (
    <ModalShell
      title="Apply for leave"
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className="btn btn-secondary min-h-[44px]" onClick={onClose}>Cancel</button>
          <button type="submit" form="apply-leave" className="btn btn-primary min-h-[44px] disabled:opacity-40 disabled:cursor-not-allowed" disabled={sending}>
            {sending ? 'Sending…' : 'Send request'}
          </button>
        </div>
      )}
    >
      <form id="apply-leave" onSubmit={submit} className="space-y-3" noValidate>
        <p className="text-[12.5px] text-ink-2">
          Full days. You can ask for up to {LEAVE_BACKDATE_DAYS} days back. Superadmin approves or rejects it.
        </p>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-[12px] font-semibold text-ink-2">
            First day
            <input type="date" className="form-input mt-1" value={fromDate}
                   onChange={e => { setFromDate(e.target.value); if (!toDate) setToDate(e.target.value) }} />
          </label>
          <label className="block text-[12px] font-semibold text-ink-2">
            Last day
            <input type="date" className="form-input mt-1" value={toDate} min={fromDate || undefined}
                   onChange={e => setToDate(e.target.value)} />
          </label>
        </div>
        <label className="block text-[12px] font-semibold text-ink-2">
          Reason
          <textarea className="form-input mt-1" rows={3} maxLength={LEAVE_REASON_MAX} value={reason}
                    onChange={e => setReason(e.target.value)} />
        </label>
        {error && <Alert type="error">{error}</Alert>}
      </form>
    </ModalShell>
  )
}
