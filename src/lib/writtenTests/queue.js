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

// 2026-12-28, graded in parts: one entry per round PYQ Vault has to grade.
// tests: their test rows. rounds: the rounds to list. sheets: the tests' sheet
// rows. urls: path -> link. A later round carries the scheme the test was
// graded with (PYQ Vault grades against it, not a new one); a send-back round
// (regrade_reason) carries none, and its reason.  → { tests, skipped }
export function queueEntries(tests, rounds, sheets, urls) {
  const byId = new Map((tests ?? []).map(t => [t.id, t]))
  const out = []
  const skipped = []
  for (const r of rounds ?? []) {
    const t = byId.get(r.test_id)
    if (!t) continue
    const mine = (sheets ?? []).filter(s => s.test_id === t.id)
    const missing = []
    const paper = linked(t.paper_files, urls, missing)
    const handedIn = mine.filter(s => !s.absent && s.round === r.round).map(s => ({ lwsId: s.lws_id, files: linked(s.files, urls, missing) }))
    if (missing.length) { skipped.push({ testId: t.id, round: r.round, reason: `no link for ${missing.join(', ')}` }); continue }
    if (handedIn.length === 0) { skipped.push({ testId: t.id, round: r.round, reason: 'no sheet in this round' }); continue }
    const regrade = !!r.regrade_reason
    out.push({
      testId: t.id, round: r.round, name: t.name, date: t.test_date, subject: t.subject, batch: t.batch, maxMarks: n(t.max_marks),
      status: regrade ? 'returned' : 'waiting', sentBackReason: r.regrade_reason ?? null, createdBy: t.created_by ?? null,
      scheme: regrade ? null : t.scheme ?? null,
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

// The review of each published test, for PYQ Vault to learn from. A test is
// sent again, whole, after each publish: PYQ Vault keys it by publishedAt.
export function feedbackEntries(tests, sheets, grades) {
  return (tests ?? []).map(t => {
    const rows = (grades ?? []).filter(g => g.test_id === t.id && g.ai_outcome !== 'not_counted')
    return {
      testId: t.id, name: t.name, date: t.test_date, subject: t.subject, maxMarks: n(t.max_marks), scheme: t.scheme ?? null,
      approvedAt: t.approved_at, publishedAt: t.published_at ?? null, approvedBy: t.approved_by ?? null,
      // 'unchecked' = full marks the teacher never opened: not a review.
      reviewed: rows.filter(g => g.decision === 'accepted' || g.decision === 'edited').length,
      notChecked: rows.filter(g => g.decision === 'unchecked').length,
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
