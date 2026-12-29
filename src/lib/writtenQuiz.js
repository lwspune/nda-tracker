import { getExamBatches } from './analytics/filters'

// A "Written Quiz" — a pen-and-paper class test a teacher conducts and marks
// themselves, typed into the shared marks form (OfflineExamModal, teacher
// mode) instead of being read out to the office. Stored as a normal OFFLINE exam (`questions: []` + explicit
// `maxMarks`), stamped `source:'teacher'` so parent-facing reports can label it
// "Written Quiz" rather than let it read like a full mock.
//
// "Written" is load-bearing in that label: this app also has an in-app Daily
// Quiz (`quizzes`/`quiz_attempts`), which is deliberately never folded into
// `exams`. Do not shorten the label to "Quiz" anywhere a parent sees it.

// Has this student had a mark typed for them? An explicit 0 counts; blank,
// whitespace and non-numeric do not.
function hasMark(raw) {
  if (raw === null || raw === undefined || String(raw).trim() === '') return false
  return Number.isFinite(parseFloat(raw))
}

// Progress through the grid — and, crucially, what a BLANK means here.
//
// A blank mark means "not entered yet", never "absent": a half-finished
// session must never save as a room full of no-shows. So absence is an
// explicit tick, and `complete` gates the Save button until every student is
// one or the other. Marks and ticks are keyed by student NAME, the key the
// marks form already uses (a student without an lwsId still counts).
export function writtenQuizCompletion({ roster, marks, absentIds }) {
  const absent = absentIds instanceof Set ? absentIds : new Set(absentIds ?? [])
  let entered = 0, absentCount = 0
  for (const s of roster ?? []) {
    if (absent.has(s.name)) { absentCount++; continue }  // the tick is the deliberate action
    if (hasMark(marks?.[s.name])) entered++
  }
  const total = (roster ?? []).length
  const pending = total - entered - absentCount
  return { entered, absent: absentCount, pending, complete: total > 0 && pending === 0 }
}

// An exam already on this (date, subject, batch)? Warned about before creating,
// because `exams` has no dedup of its own — unlike students, there is no
// variant-linking or merge tooling to clean up afterwards.
//
// `exam.batch` is a comma-joined list, so a multi-batch exam matches if it
// CONTAINS the batch.
export function findDuplicateWrittenQuiz(exams, { date, subject, batchName, excludeId = null }) {
  for (const e of exams ?? []) {
    if (!e || e.id === excludeId) continue
    if (e.date !== date) continue
    if ((e.subject || null) !== (subject || null)) continue
    if (!getExamBatches(e).includes(batchName)) continue
    return e
  }
  return null
}
