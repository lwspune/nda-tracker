import { useMemo, useState } from 'react'
import { Badge } from '../../components/ui'
import StudentRowEditor from './StudentRowEditor'
import { visibleBatchOptions } from '../../lib/batchVisibility'

const PAGE_SIZE = 25
const NOT_RECORDED = '__not_recorded__'

// Build a name → exam-count + last-activity lookup once per render.
function buildActivityIndex(exams, students) {
  // Map every student's canonical name + variants → canonical name
  const nameToCanonical = new Map()
  for (const s of students) {
    nameToCanonical.set(s.name, s.name)
    for (const v of s.nameVariants || []) nameToCanonical.set(v, s.name)
  }

  const counts = new Map()       // canonical → exam count
  const latest = new Map()       // canonical → latest exam date (YYYY-MM-DD)

  for (const exam of exams) {
    for (const er of exam.students || []) {
      const canonical = nameToCanonical.get(er.name)
      if (!canonical) continue
      counts.set(canonical, (counts.get(canonical) || 0) + 1)
      const prev = latest.get(canonical)
      if (!prev || exam.date > prev) latest.set(canonical, exam.date)
    }
  }
  return { counts, latest }
}

export default function StudentsTable({
  students = [],
  exams = [],
  activeStudent = null,
  onSelect,
  onEdit,
  onDelete,
  onSetStatus,
  isAdmin = false,
  centralBranches = [],
  centralBatches = [],
  // Retired batches. A DISPLAY filter only: `centralBatches` above stays the full
  // list, because it is also the alignment RECORD — filtering archived names out of
  // it would flag every member of a retired cohort as "Needs review", which is the
  // exact bug archiving exists to prevent. See BATCH_RETIREMENT.md §2.
  archivedBatches = [],
  batchBranchMap = {},
}) {
  const [search, setSearch]         = useState('')
  const [branchFilter, setBranch]   = useState('all')
  const [batchFilter, setBatchF]    = useState('all')
  const [statusFilter, setStatus]   = useState('all')
  const [alignFilter, setAlignF]    = useState('all')
  const [addedByFilter, setAddedBy] = useState('all')
  const [page, setPage]             = useState(1)
  const [editingId, setEditingId]   = useState(null)

  // Central-batch set for O(1) alignment checks. When the caller doesn't pass
  // centralBatches (e.g. legacy tests), alignment is treated as "off" — no rows
  // get the needs-review pill and the filter is a no-op.
  const centralSet  = useMemo(() => new Set(centralBatches), [centralBatches])
  const showAlign   = centralBatches.length > 0

  function isAligned(student) {
    if (!showAlign) return true
    const list = student.batches || []
    if (list.length === 0) return false
    return list.every(b => centralSet.has(b))
  }

  // Distinct filter options
  const allBranches = useMemo(
    () => [...new Set(students.map(s => s.branch).filter(Boolean))].sort(),
    [students]
  )
  // Who added them (EIS "Added By"). NOT_RECORDED is a sentinel no staff name can equal.
  const allAddedBy = useMemo(
    () => [...new Set(students.map(s => s.addedBy).filter(Boolean))].sort(),
    [students]
  )
  const allBatches = useMemo(
    () => [...new Set(students.flatMap(s => s.batches || []).filter(Boolean))].sort(),
    [students]
  )

  // Dropdown shows central batches when provided (Settings is the source of truth);
  // falls back to student-derived batches for legacy callers that don't pass centralBatches.
  const batchOptions = useMemo(
    () => (centralBatches.length > 0 ? [...centralBatches].sort() : allBatches),
    [centralBatches, allBatches]
  )

  // Batches a student may be newly ASSIGNED to — archived ones are withheld here
  // (an offer list) while staying in isAligned and in the batch filter below.
  const assignableBatches = useMemo(
    () => visibleBatchOptions(centralBatches, archivedBatches),
    [centralBatches, archivedBatches]
  )

  // Activity counts
  const activity = useMemo(() => buildActivityIndex(exams, students), [exams, students])

  // Apply filters
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return students.filter(s => {
      if (branchFilter !== 'all' && s.branch !== branchFilter) return false
      if (batchFilter  !== 'all' && !(s.batches || []).includes(batchFilter)) return false
      if (statusFilter !== 'all' && s.accountStatus !== statusFilter) return false
      if (addedByFilter === NOT_RECORDED && s.addedBy) return false
      if (addedByFilter !== 'all' && addedByFilter !== NOT_RECORDED && s.addedBy !== addedByFilter) return false
      if (alignFilter  === 'aligned'   && !isAligned(s)) return false
      if (alignFilter  === 'unaligned' &&  isAligned(s)) return false
      if (q) {
        const haystack = [
          s.name,
          s.lwsId,
          ...(s.nameVariants || []),
        ].join(' ').toLowerCase()
        if (!haystack.includes(q)) return false
      }
      return true
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students, search, branchFilter, batchFilter, statusFilter, alignFilter, addedByFilter, centralSet, showAlign])

  // Reset to page 1 whenever a filter changes — useMemo above changes identity, page state below resets
  // (Use a derived clamp so we don't need a useEffect with `set` inside.)
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  if (safePage !== page) {
    // Synchronously reset — React batches this safely on the next render
    setTimeout(() => setPage(safePage), 0)
  }

  const pageStart = (safePage - 1) * PAGE_SIZE
  const pageItems = filtered.slice(pageStart, pageStart + PAGE_SIZE)

  function resetPage() { setPage(1) }

  return (
    <div className="bg-surface border border-border rounded-2xl overflow-hidden mb-6">
      {/* Toolbar */}
      <div className="px-4 py-3 border-b border-border flex flex-wrap items-center gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <input
            type="search"
            placeholder="Search name, LWS ID, or variant…"
            value={search}
            onChange={e => { setSearch(e.target.value); resetPage() }}
            className="form-input text-[12px] pr-7 w-full"
          />
          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-3 text-[12px]">🔍</span>
        </div>

        <select
          aria-label="Branch filter"
          value={branchFilter}
          onChange={e => { setBranch(e.target.value); resetPage() }}
          className="form-input text-[12px] w-auto"
        >
          <option value="all">All branches</option>
          {allBranches.map(b => <option key={b} value={b}>{b}</option>)}
        </select>

        <select
          aria-label="Batch filter"
          value={batchFilter}
          onChange={e => { setBatchF(e.target.value); resetPage() }}
          className="form-input text-[12px] w-auto max-w-[220px]"
        >
          <option value="all">All batches</option>
          {batchOptions.map(b => <option key={b} value={b}>{b}</option>)}
        </select>

        <select
          aria-label="Status filter"
          value={statusFilter}
          onChange={e => { setStatus(e.target.value); resetPage() }}
          className="form-input text-[12px] w-auto"
        >
          <option value="all">All statuses</option>
          <option value="Active">Active</option>
          <option value="Block">Blocked</option>
          <option value="Quit">Quit</option>
        </select>

        <select
          aria-label="Added by filter"
          value={addedByFilter}
          onChange={e => { setAddedBy(e.target.value); resetPage() }}
          className="form-input text-[12px] w-auto max-w-[200px]"
        >
          <option value="all">Added by: anyone</option>
          {allAddedBy.map(n => <option key={n} value={n}>{n}</option>)}
          <option value={NOT_RECORDED}>Not recorded</option>
        </select>

        {showAlign && (
          <select
            aria-label="Alignment filter"
            value={alignFilter}
            onChange={e => { setAlignF(e.target.value); resetPage() }}
            className="form-input text-[12px] w-auto"
          >
            <option value="all">All alignment</option>
            <option value="aligned">✓ Aligned</option>
            <option value="unaligned">⚠ Needs review</option>
          </select>
        )}

        <span className="text-[11px] font-mono text-ink-3 ml-auto">
          {filtered.length} of {students.length}
        </span>
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-[12px]">
          <thead className="bg-surface-2 border-b border-border">
            <tr className="text-left text-[10px] font-bold uppercase tracking-widest text-ink-3">
              <th className="px-4 py-2">Name</th>
              <th className="px-3 py-2 hidden md:table-cell">LWS ID</th>
              <th className="px-3 py-2">Branch</th>
              <th className="px-3 py-2">Batch(es)</th>
              <th className="px-3 py-2 hidden md:table-cell">Mobile</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2 hidden md:table-cell">Added by</th>
              {showAlign && <th className="px-3 py-2">Aligned</th>}
              <th className="px-3 py-2 hidden md:table-cell text-right">Exams</th>
              <th className="px-3 py-2 hidden md:table-cell">Last activity</th>
              {isAdmin && <th className="px-3 py-2"></th>}
            </tr>
          </thead>
          <tbody>
            {pageItems.length === 0 && (
              <tr>
                <td colSpan={showAlign ? 11 : 10} className="px-4 py-8 text-center text-ink-3 italic">
                  No students match the current filters.
                </td>
              </tr>
            )}
            {pageItems.map(s => {
              const examCount = activity.counts.get(s.name) || 0
              const lastDate  = activity.latest.get(s.name) || null
              const isActive  = activeStudent === s.name
              const isEditing = editingId === s.lwsId

              return (
                <>
                  <tr
                    key={s.lwsId}
                    aria-current={isActive ? 'true' : undefined}
                    className={`border-b border-border last:border-0 transition-colors
                                ${isActive ? 'bg-accent-soft/40' : 'hover:bg-surface-2'}`}
                  >
                    <td className="px-4 py-2 font-medium">
                      <button
                        onClick={() => onSelect && onSelect(s.name)}
                        className="text-left text-accent hover:underline"
                      >
                        {s.name}
                      </button>
                    </td>
                    <td className="px-3 py-2 font-mono text-ink-3 hidden md:table-cell">{s.lwsId}</td>
                    <td className="px-3 py-2 text-ink-2">{s.branch || '—'}</td>
                    <td className="px-3 py-2 text-ink-2">
                      {(s.batches || []).length === 0
                        ? <span className="text-ink-3 italic">—</span>
                        : (
                          <span>
                            {s.batches[0]}
                            {s.batches.length > 1 && (
                              <span className="ml-1 text-[10px] font-mono text-ink-3">+{s.batches.length - 1}</span>
                            )}
                          </span>
                        )
                      }
                    </td>
                    <td className="px-3 py-2 font-mono text-ink-2 hidden md:table-cell">{s.mobile || '—'}</td>
                    <td className="px-3 py-2">
                      <Badge variant={
                        s.accountStatus === 'Active' ? 'green'
                        : s.accountStatus === 'Block' ? 'red'
                        : 'gray'
                      }>
                        {s.accountStatus === 'Block' ? 'Blocked' : (s.accountStatus || '—')}
                      </Badge>
                    </td>
                    <td data-testid="added-by" className="px-3 py-2 text-ink-2 hidden md:table-cell whitespace-nowrap">
                      {s.addedBy || '—'}
                    </td>
                    {showAlign && (
                      <td className="px-3 py-2">
                        {isAligned(s) ? (
                          <span aria-label="Aligned"><Badge variant="green">✓</Badge></span>
                        ) : (
                          <span aria-label="Needs review"><Badge variant="yellow">⚠</Badge></span>
                        )}
                      </td>
                    )}
                    <td className="px-3 py-2 font-mono text-ink-2 text-right hidden md:table-cell">{examCount}</td>
                    <td className="px-3 py-2 font-mono text-ink-3 hidden md:table-cell">{lastDate || '—'}</td>
                    {isAdmin && (
                      <td className="px-3 py-2">
                        <button
                          onClick={() => setEditingId(isEditing ? null : s.lwsId)}
                          className="btn btn-secondary text-[11px] min-h-[28px] px-2.5"
                        >
                          {isEditing ? 'Close' : 'Edit'}
                        </button>
                      </td>
                    )}
                  </tr>
                  {isEditing && (
                    <tr key={`${s.lwsId}-editor`}>
                      <td colSpan={showAlign ? 11 : 10} className="p-0">
                        <StudentRowEditor
                          lwsId={s.lwsId}
                          name={s.name}
                          branch={s.branch || ''}
                          batches={s.batches || []}
                          availableBranches={centralBranches.length ? centralBranches : allBranches}
                          availableBatches={assignableBatches.length ? assignableBatches : allBatches}
                          batchBranches={Object.keys(batchBranchMap).length ? batchBranchMap : null}
                          accountStatus={s.accountStatus || ''}
                          onSetStatus={onSetStatus}
                          onSave={(patch) => {
                            onEdit && onEdit(s.lwsId, s.name, patch)
                            setEditingId(null)
                          }}
                          onCancel={() => setEditingId(null)}
                          onDelete={onDelete ? (lwsId) => {
                            onDelete(lwsId)
                            setEditingId(null)
                          } : undefined}
                        />
                      </td>
                    </tr>
                  )}
                </>
              )
            })}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="px-4 py-3 border-t border-border flex items-center justify-between text-[12px]">
          <button
            onClick={() => setPage(p => Math.max(1, p - 1))}
            disabled={safePage <= 1}
            className="btn btn-secondary text-[12px] min-h-[36px] px-3 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            ← Previous
          </button>
          <span className="font-mono text-ink-3">
            Page {safePage} of {totalPages}
          </span>
          <button
            onClick={() => setPage(p => Math.min(totalPages, p + 1))}
            disabled={safePage >= totalPages}
            className="btn btn-secondary text-[12px] min-h-[36px] px-3 disabled:opacity-40 disabled:cursor-not-allowed"
          >
            Next →
          </button>
        </div>
      )}
    </div>
  )
}
