import { useEffect, useId, useState } from 'react'
import { Card, Alert, Spinner } from '../../components/ui'
import MarkedPaperReport from './MarkedPaperReport'

// Written tests graded by PYQ Vault, shown to the student once their teacher
// approved them (2026-12-27): the total, then the full report: where the marks
// went, the comments on each question (with any change and note from the
// teacher) and the marked pages. Served by api/_studentWrittenTests.js, which
// never sends the teacher's private comment.

async function post(body) {
  const r = await fetch('/api/student-quizzes', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  })
  const json = await r.json().catch(() => ({}))
  return { ok: r.ok, body: json }
}

const fmtDate = iso => {
  const d = new Date(`${iso}T00:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export default function StudentTestReports({ mobile, lwsId }) {
  const [reports, setReports] = useState(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(() => new Set())
  const bodyId = useId()
  const known = Boolean(mobile && lwsId)

  useEffect(() => {
    if (!known) return undefined
    let alive = true
    post({ kind: 'written-tests', mobile, lwsId }).then(r => {
      if (!alive) return
      if (!r.ok) { setError(r.body?.error || 'Could not load your test reports.'); setReports([]); return }
      setError('')
      setReports(r.body.reports ?? [])
    })
    return () => { alive = false }
  }, [known, mobile, lwsId])

  if (!known) return null
  if (reports === null) {
    return <Card className="mb-5 flex items-center gap-2 text-[13px] text-ink-3"><Spinner size="sm" /> Loading test reports…</Card>
  }
  if (error) return <div className="mb-5"><Alert type="error">{error}</Alert></div>
  if (reports.length === 0) return null

  const toggle = id => setShown(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })

  return (
    <div className="mb-6">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls={bodyId}
        className="w-full flex items-center gap-2 mb-2 min-h-[44px] text-left rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <span className="text-[13px] font-extrabold text-ink uppercase tracking-wide">📝 Test reports</span>
        <span className="ml-auto text-[12px] text-ink-3">{reports.length} {reports.length === 1 ? 'test' : 'tests'}</span>
        <span aria-hidden="true" className="text-ink-3">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div id={bodyId} className="space-y-2">
          {reports.map(r => (
            <Card key={r.id} className="px-4 py-3">
              <div className="flex items-baseline gap-2">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-ink">{r.name}</div>
                  <div className="text-[12px] text-ink-3">{r.subject} · {fmtDate(r.date)}</div>
                </div>
                <div className="ml-auto font-mono text-[14px] font-bold text-ink">{r.total} / {r.maxMarks}</div>
              </div>
              <button
                type="button"
                onClick={() => toggle(r.id)}
                aria-expanded={shown.has(r.id)}
                className="mt-2 text-[12.5px] font-semibold text-accent hover:underline min-h-[32px] rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
              >
                {shown.has(r.id) ? 'Hide marks' : 'See marks'}
              </button>
              {shown.has(r.id) && (
                <div className="mt-2">
                  {r.grades.length === 0
                    ? <p className="text-[12.5px] text-ink-2">Marked by your teacher: {r.total} out of {r.maxMarks}.</p>
                    : <MarkedPaperReport sub={{ grades: r.grades, wentWell: r.wentWell, nextSteps: r.nextSteps, markedPages: r.pages, pagesRemoved: r.pagesRemoved, chapters: r.chapters }} />}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}
