// When a student joined a batch they moved into, and what that means for the papers
// they can be said to have missed. Pure: shared by the student portal's login
// (api/student-login.js), the faculty store and the practice / error sets.
//
// student_batches has no join date, and several writers delete and re-insert a
// student's rows on every save, so a date there would not survive. Moves are kept in
// their own log, student_batch_moves (2026-12-20), written by the daily EIS check and
// by the batch editors. No logged move = the student has been in the batch since they
// registered, which is what the registration-date bound already covers.

const splitTag = (batch) => String(batch || '').split(',').map((s) => s.trim()).filter(Boolean)

/** Move-log rows [{ batch_name, joined_on }] → { [batch]: latest joined_on }. */
export function latestJoins(rows) {
  const out = {}
  for (const r of rows || []) {
    const b = r?.batch_name
    const d = r?.joined_on ? String(r.joined_on).slice(0, 10) : ''
    if (!b || !d) continue
    if (!out[b] || d > out[b]) out[b] = d
  }
  return out
}

/**
 * Was the student there to sit this paper? It must be tagged to one of their batches,
 * dated on or after they registered, and on or after they joined at least one of the
 * tagged batches they are in. An undated paper, or a date we do not know, puts no bound.
 * Dates are YYYY-MM-DD strings, compared as text.
 */
export function wasThereFor(exam, { batches = [], regDate = '', batchJoinedOn = {} } = {}) {
  const mine = new Set(batches)
  const tagged = splitTag(exam?.batch).filter((b) => mine.has(b))
  if (!tagged.length) return false
  const date = exam?.date ? String(exam.date).slice(0, 10) : ''
  if (!date) return true
  if (regDate && date < String(regDate).slice(0, 10)) return false
  return tagged.some((b) => !batchJoinedOn?.[b] || date >= batchJoinedOn[b])
}

/**
 * A batch edit (before → after) as move-log rows: one per batch added to a student who
 * already held a batch. A first batch is not a move: their registration date bounds it.
 */
export function movesToLog(before, after) {
  const had = before?.batches || []
  const now = after?.batches || []
  if (!had.length) return []
  const left = had.filter((b) => !now.includes(b))
  return now
    .filter((b) => !had.includes(b))
    .map((b) => ({
      batch_name: b,
      left_batches: left,
      from_branch: before?.branch || '',
      to_branch: after?.branch || '',
    }))
}
