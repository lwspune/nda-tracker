import { useCallback, useEffect, useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { supabase } from '../../lib/supabase'
import { PageHeader, Alert, Spinner } from '../../components/ui'
import { fmtDate } from '../../lib/dates'
import { planReminders } from '../../lib/fees/reminders'
import { toPlannerStudents, sentLogFromRows } from '../../lib/fees/feeMessage'
import { buildFeesSummary, feeDataFreshness, formatInr, formatInrShort } from '../../lib/fees/feesView'
import { loadFeesData, loadTemplateStatus, istToday } from '../../lib/fees/feesData'
import { TRACKER_BRANCH_FOR_EIS } from '../../lib/eisStudentCheck'
import RemindersToday from './RemindersToday'
import { UpcomingTab, OverdueTab, CallListTab, ReminderLogTab } from './FeeTabs'

// Superadmin-only. Fee data is held in this page's own state and never put in
// the store: the store is persisted into faculty_state, which teachers can read.
// The database (RLS on every fee table) is the boundary; this gate is the
// courtesy that keeps everyone else from seeing an empty page.
export default function FeesPage() {
  const isSuperadmin = useStore(s => s.isSuperadmin)
  if (!isSuperadmin) {
    return (
      <div>
        <PageHeader title="Fees" />
        <Alert type="info">Only the superadmin can see fees.</Alert>
      </div>
    )
  }
  if (!supabase) return <SignInElsewhere />
  return <FeesBody />
}

function SignInElsewhere() {
  return (
    <div>
      <PageHeader title="Fees" />
      <Alert type="info">
        Fees are read from the database, which needs the superadmin's sign-in. Sign in on the live site
        (nda-tracker.vercel.app) to see them.
      </Alert>
    </div>
  )
}

const TABS = [
  { id: 'today', label: 'Reminders today' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'calls', label: 'Call list' },
  { id: 'log', label: 'Reminder log' },
]

function FeesBody() {
  const today = istToday()
  const [state, setState] = useState({ status: 'loading' })
  const [templates, setTemplates] = useState(null)
  const [tab, setTab] = useState('today')
  const [userEmail, setUserEmail] = useState(null)
  const [branch, setBranch] = useState('all')

  const reload = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) { setState({ status: 'signedOut' }); return }
      setUserEmail(session.user?.email ?? null)
      const data = await loadFeesData(supabase, today)
      setState({ status: 'ready', data })
    } catch (e) {
      setState({ status: 'error', error: e.message || String(e) })
    }
  }, [today])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load on mount
    reload()
    loadTemplateStatus(supabase).then(setTemplates).catch(() => setTemplates(null))
  }, [reload])

  const view = useMemo(() => {
    if (state.status !== 'ready') return null
    const { data } = state
    const allStudents = toPlannerStudents(data.students, data.dues)
    const branches = [...new Set(allStudents.map(s => s.branch).filter(Boolean))].sort()
    // Filtering the planner's input, not its output, keeps tiles, tabs and the ids a Send
    // posts in step: the server re-plans those ids, so it never sends outside the branch.
    const inBranch = (b) => branch === 'all' || b === branch
    const students = allStudents.filter(s => inBranch(s.branch))
    const plan = planReminders({ students, today, sent: sentLogFromRows(data.reminders) })
    const summary = buildFeesSummary({ students, today })
    const byId = new Map(data.students.map(s => [s.lws_id, s]))
    const reminders = data.reminders.filter(r => inBranch(byId.get(r.lws_id)?.branch))
    const unmatched = (data.lastImport?.unmatched ?? []).filter(u => inBranch(TRACKER_BRANCH_FOR_EIS[u.eis_branch]))
    return {
      plan, summary, byId, branches, reminders, unmatched,
      freshness: feeDataFreshness(data.lastImport?.report_date, today),
    }
  }, [state, today, branch])

  if (state.status === 'signedOut') return <SignInElsewhere />
  if (state.status === 'loading') {
    return (
      <div>
        <PageHeader title="Fees" />
        <div className="flex items-center gap-3 py-16 justify-center text-ink-3"><Spinner /> Loading fees…</div>
      </div>
    )
  }
  if (state.status === 'error') {
    return (
      <div>
        <PageHeader title="Fees" />
        <Alert type="error">Could not load fees: {state.error}</Alert>
      </div>
    )
  }

  const { data } = state
  const { plan, summary, byId, branches, reminders, unmatched, freshness } = view
  const imp = data.lastImport
  const callListShown = plan.callList.length

  return (
    <div>
      <PageHeader
        title="Fees"
        sub="From the EIS due reports. Only the superadmin can see this page."
      />

      <FreshnessLine lastImport={imp} freshness={freshness} />

      <div className="flex items-center gap-2 mb-4">
        <label htmlFor="fees-branch" className="text-[12.5px] font-semibold text-ink-2">Branch</label>
        <select id="fees-branch" value={branch} onChange={e => setBranch(e.target.value)}
          className="form-input text-[13px] w-auto min-h-[44px]">
          <option value="all">All branches</option>
          {branches.map(b => <option key={b} value={b}>{b}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <Tile label="Due in next 15 days" value={formatInrShort(summary.tiles.dueSoon.amount)}
          sub={`${summary.tiles.dueSoon.students} students`} />
        <Tile label="Overdue up to 90 days" value={formatInrShort(summary.tiles.overdueRecent.amount)}
          sub={`${summary.tiles.overdueRecent.students} students · WhatsApp reminders`} tone="text-warning" />
        <Tile label="Overdue over 90 days" value={formatInrShort(summary.tiles.overdueOld.amount)}
          sub={`${summary.tiles.overdueOld.students} students · call list`} tone="text-danger" />
        <Tile label="Still to come" value={formatInrShort(summary.tiles.toCome.amount)}
          sub={`${summary.tiles.toCome.students} students · ${summary.tiles.toCome.instalments} instalments`} />
      </div>

      <div role="tablist" aria-label="Fees views" className="flex gap-1 border-b border-border mb-4 overflow-x-auto">
        {TABS.map(t => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`fees-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`fees-panel-${t.id}`}
            onClick={() => setTab(t.id)}
            className={`px-3 py-2 text-[13px] font-semibold whitespace-nowrap border-b-2 -mb-px min-h-[44px]
              focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent
              ${tab === t.id ? 'border-accent text-accent' : 'border-transparent text-ink-2 hover:text-ink'}`}
          >
            {t.label}
            {t.id === 'today' && ` (${plan.send.length})`}
            {t.id === 'calls' && ` (${callListShown})`}
          </button>
        ))}
      </div>

      <div role="tabpanel" id={`fees-panel-${tab}`} aria-labelledby={`fees-tab-${tab}`}>
        {tab === 'today' && (
          <RemindersToday plan={plan} byId={byId} freshness={freshness} templates={templates} onSent={reload} />
        )}
        {tab === 'upcoming' && <UpcomingTab rows={summary.upcoming} byId={byId} />}
        {tab === 'overdue' && <OverdueTab ageing={summary.ageing} overdue={summary.overdue} byId={byId} />}
        {tab === 'calls' && (
          <CallListTab callList={plan.callList} byId={byId} notes={data.notes} userEmail={userEmail}
            onNoteAdded={(note) => setState(s => ({ ...s, data: { ...s.data, notes: [note, ...s.data.notes] } }))} />
        )}
        {tab === 'log' && <ReminderLogTab reminders={reminders} byId={byId} />}
      </div>

      <Unmatched rows={unmatched} />
    </div>
  )
}

function FreshnessLine({ lastImport, freshness }) {
  if (!lastImport) {
    return <div className="mb-4"><Alert type="warning">No fee data imported yet. Type "update data" to Claude to import today's EIS reports.</Alert></div>
  }
  const when = freshness.ageDays === 0 ? 'today' : freshness.ageDays === 1 ? 'yesterday' : `${freshness.ageDays} days old`
  if (!freshness.fresh) {
    return (
      <div className="mb-4">
        <Alert type="warning">
          The fee data is from the EIS reports of {fmtDate(lastImport.report_date)}, {when}. Payments made since are
          not in it, so sending is off. Type "update data" to Claude to refresh it.
        </Alert>
      </div>
    )
  }
  return (
    <p className="text-[12.5px] text-ink-2 mb-4">
      From the EIS reports of {fmtDate(lastImport.report_date)} ({when}).
    </p>
  )
}

function Tile({ label, value, sub, tone = 'text-ink' }) {
  return (
    <div className="stat-card">
      <div className="text-[10.5px] text-ink-3 uppercase tracking-[1px] font-bold">{label}</div>
      <div className={`font-extrabold text-[24px] tracking-tight leading-none my-1.5 ${tone}`}>{value}</div>
      <div className="text-[11.5px] text-ink-2">{sub}</div>
    </div>
  )
}

function Unmatched({ rows }) {
  if (!rows.length) return null
  return (
    <details className="mt-6 text-[13px]">
      <summary className="cursor-pointer text-ink-2 font-semibold min-h-[44px] flex items-center">
        {rows.length} EIS student{rows.length === 1 ? '' : 's'} not in the tracker ({formatInr(rows.reduce((a, r) => a + Number(r.amount), 0))})
      </summary>
      <p className="text-ink-2 my-2">
        EIS lists them with fees outstanding, but no tracker student carries their EIS number, so they get no
        reminders. Add the EIS number to the student, or add the student.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-[13px]">
          <thead><tr className="text-left text-ink-2 text-[12px]">
            <th className="py-2 pr-3">EIS number</th><th className="py-2 pr-3">EIS branch</th>
            <th className="py-2 pr-3">Owed</th><th className="py-2 pr-3">Oldest due</th>
          </tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.reg_no} className="border-t border-border">
                <td className="py-2 pr-3 font-mono">{r.reg_no}</td>
                <td className="py-2 pr-3">{r.eis_branch}</td>
                <td className="py-2 pr-3">{formatInr(r.amount)}</td>
                <td className="py-2 pr-3">{fmtDate(r.oldest_due)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}
