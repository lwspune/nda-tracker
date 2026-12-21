import { useMemo, useState } from 'react'
import useStore from '../../store/useStore'
import { Card } from '../../components/ui'
import { buildOrgTree, managerOptions, directReportCounts } from '../../lib/staff/register'

// Who reports to whom (owner, 2026-12-21). Lines are picked by hand and save at
// once; the database refuses loops and lines to people who have left
// (staff_people_guard), and the refusal is shown beside the person. Name,
// designation and status are edited on the person's own page.
export default function OrgChartTab({ people, onChanged }) {
  const updatePerson = useStore(s => s.updateStaffPerson)
  const [showLeft, setShowLeft] = useState(false)
  const [rowStatus, setRowStatus] = useState({}) // id → { kind, message }
  const [busyId, setBusyId] = useState(null)

  const tree = useMemo(() => buildOrgTree(people, { includeLeft: showLeft }), [people, showLeft])
  const counts = useMemo(() => directReportCounts(people), [people])
  const leftCount = people.filter(p => p.status === 'left').length
  const linesSet = people.filter(p => p.status === 'active' && p.reportsTo).length

  async function setManager(person, reportsTo) {
    setBusyId(person.id)
    setRowStatus(s => ({ ...s, [person.id]: null }))
    const r = await updatePerson({
      id: person.id, name: person.name, designation: person.designation, reportsTo, status: person.status,
    })
    setBusyId(null)
    setRowStatus(s => ({ ...s, [person.id]: r.ok ? { kind: 'ok', message: 'Saved.' } : { kind: 'error', message: r.error } }))
    if (r.ok) await onChanged()
  }

  return (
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
                          busyId={busyId} rowStatus={rowStatus} onSetManager={setManager} />
            ))}
          </ul>
        )}
    </Card>
  )
}

function PersonNode({ node, people, counts, busyId, rowStatus, onSetManager }) {
  const p = node.person
  const options = useMemo(() => {
    const list = managerOptions(people, p.id)
    // A select cannot show a value it does not offer: keep the current manager
    // listed even when they could not be picked anew (someone who left).
    const current = p.reportsTo && people.find(x => x.id === p.reportsTo)
    return current && !list.some(x => x.id === current.id) ? [current, ...list] : list
  }, [people, p.id, p.reportsTo])
  const n = counts.get(p.id) ?? 0
  const status = rowStatus[p.id]

  return (
    <li>
      <div className={`rounded-md border border-border px-3 py-2 ${p.status === 'left' ? 'bg-surface-2 opacity-75' : 'bg-white'}`}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <div className="flex-1 min-w-[12rem]">
            <div className="flex flex-wrap items-center gap-2">
              <span data-person-name className="text-[14px] font-semibold text-ink">{p.displayName}</span>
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
              <span>{p.detail}</span>{n > 0 && <> · <span>{n} {n === 1 ? 'reports' : 'report'} to them</span></>}
            </div>
          </div>
          <select
            className="form-input text-[12px] py-1 min-h-[36px] w-full sm:w-56"
            aria-label={`Who ${p.displayName} reports to`}
            value={p.reportsTo ?? ''}
            disabled={busyId === p.id}
            onChange={e => {
              const next = e.target.value || null
              if (next !== (p.reportsTo ?? null)) onSetManager(p, next)
            }}
          >
            <option value="">Reports to nobody (top)</option>
            {options.map(o => <option key={o.id} value={o.id}>{o.displayName}</option>)}
          </select>
        </div>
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
                        busyId={busyId} rowStatus={rowStatus} onSetManager={onSetManager} />
          ))}
        </ul>
      )}
    </li>
  )
}
