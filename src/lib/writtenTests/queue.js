// What PYQ Vault reads from the tracker for written tests, and the feedback it
// reads back (2026-12-27). PURE; api/_writtenTests.js does the I/O.
// CROSS_APP_SYNC.md section 4.
//
// Sheets travel by LWS ID only: PYQ Vault grades without names, and a name is
// one less thing to send to a grading model.
import { markedPath } from './upload.js'

const n = v => (v === null || v === undefined ? null : Number(v))
const linked = (files, urls, missing) => (files ?? []).map(f => {
  if (!urls?.[f.path]) missing.push(f.path)
  return { path: f.path, name: f.name, type: f.type, size: f.size, url: urls?.[f.path] ?? null }
})

// tests: rows waiting or returned. sheets: their sheet rows. urls: path -> link.
// → { tests, skipped }
export function queueEntries(tests, sheets, urls) {
  const out = []
  const skipped = []
  for (const t of tests ?? []) {
    const mine = (sheets ?? []).filter(s => s.test_id === t.id)
    const missing = []
    const paper = linked(t.paper_files, urls, missing)
    const handedIn = mine.filter(s => !s.absent).map(s => ({ lwsId: s.lws_id, files: linked(s.files, urls, missing) }))
    if (missing.length) { skipped.push({ testId: t.id, reason: `no link for ${missing.join(', ')}` }); continue }
    if (handedIn.length === 0) { skipped.push({ testId: t.id, reason: 'no sheet was handed in' }); continue }
    out.push({
      testId: t.id, name: t.name, date: t.test_date, subject: t.subject, batch: t.batch, maxMarks: n(t.max_marks),
      status: t.status, sentBackReason: t.sent_back_reason ?? null, createdBy: t.created_by ?? null,
      paper, sheets: handedIn, absent: mine.filter(s => s.absent).map(s => s.lws_id),
    })
  }
  return { tests: out, skipped }
}

// listed: { [lwsId]: file names in <test>/marked/<lwsId>/ }. → missing paths
export function missingMarkedPages(testId, reportSheets, listed) {
  const missing = []
  for (const s of reportSheets ?? []) {
    if (s.status !== 'graded') continue
    const have = new Set(listed?.[s.lwsId] ?? [])
    for (let i = 0; i < s.markedPages; i++) {
      const path = markedPath(testId, s.lwsId, i)
      if (!have.has(path.split('/').pop())) missing.push(path)
    }
  }
  return missing
}

// The review of each approved test, for PYQ Vault to learn from.
export function feedbackEntries(tests, sheets, grades) {
  return (tests ?? []).map(t => {
    const rows = (grades ?? []).filter(g => g.test_id === t.id && g.ai_outcome !== 'not_counted')
    return {
      testId: t.id, name: t.name, date: t.test_date, subject: t.subject, maxMarks: n(t.max_marks), scheme: t.scheme ?? null,
      approvedAt: t.approved_at, approvedBy: t.approved_by ?? null,
      reviewed: rows.filter(g => g.decision).length,
      changes: rows.filter(g => g.decision === 'edited').map(g => ({
        lwsId: g.lws_id, label: g.label, maxMarks: n(g.max_marks), aiOutcome: g.ai_outcome, aiAwarded: n(g.ai_awarded),
        outcome: g.outcome, awarded: n(g.awarded), earned: g.earned ?? '', missing: g.missing ?? '', cause: g.cause ?? null,
        topic: g.topic ?? null, checkThis: g.check_this ?? null, comment: g.teacher_comment, studentNote: g.student_note ?? null,
      })),
      flaggedAccepted: rows.filter(g => g.decision === 'accepted' && g.check_this).map(g => ({
        lwsId: g.lws_id, label: g.label, awarded: n(g.awarded), checkThis: g.check_this, comment: g.teacher_comment ?? null,
      })),
      typedTotals: (sheets ?? []).filter(s => s.test_id === t.id && s.unreadable_reason).map(s => ({
        lwsId: s.lws_id, reason: s.unreadable_reason, total: n(s.manual_total), comment: s.manual_comment ?? null,
      })),
    }
  })
}
