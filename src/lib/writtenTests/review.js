// The teacher's review of a written test PYQ Vault graded, and the result it
// becomes (2026-12-27). PURE.
//
// Each question shows PYQ Vault's marks. The teacher accepts them or changes
// them; a change needs a comment, which is PRIVATE (it comes back to PYQ Vault
// to improve the grader and is never shown to a student), and may carry a note
// for the student. Approval records the totals as a written exam, the same
// object `+ Offline marks` and Record-as-written-exam make. The exam row has
// fixed columns (examSupabase.js), so the link back is written_tests.exam_id.
import { buildOfflineStudentRows } from '../offlineRoster.js'
import { writtenTestExamId } from './upload.js'

export const MAX_COMMENT_CHARS = 1000
export const MAX_NOTE_CHARS = 300

const tidy = n => Math.round(n * 10) / 10
const halves = n => Number.isFinite(n) && Math.round(n * 2) === n * 2
const txt = v => (typeof v === 'string' ? v.trim() : '')
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

// The rows that count toward the total and the maximum: a not-counted
// alternative never does, and of an "attempt any N" group left unanswered only
// N count (else an OR pair would put both halves in the maximum).
export function countedGrades(rows, choices = []) {
  const drop = new Set()
  for (const r of rows ?? []) if (r.outcome === 'not_counted') drop.add(r.label)
  for (const c of choices ?? []) {
    const group = (rows ?? []).filter(r => c.numbers.includes(r.label) && r.outcome !== 'not_counted')
      .sort((a, b) => a.position - b.position)
    let room = c.attempt - group.filter(r => r.outcome === 'scored').length
    for (const r of group) {
      if (r.outcome !== 'not_attempted') continue
      if (room > 0) room--
      else drop.add(r.label)
    }
  }
  return (rows ?? []).filter(r => !drop.has(r.label)).sort((a, b) => a.position - b.position)
}

export function sheetTotal(rows, choices = []) {
  return tidy(countedGrades(rows, choices).reduce((s, r) => s + (r.outcome === 'scored' ? Number(r.awarded) : 0), 0))
}

// row: a grade row ({ maxMarks, aiOutcome, aiAwarded }). awarded: the marks the
// teacher settles on, or null to leave an unanswered question unanswered.
export function checkDecision({ row, awarded, comment, note }) {
  if (row.aiOutcome === 'not_counted') return { ok: false, error: 'A not counted alternative is not reviewed.' }
  const c = txt(comment), n = txt(note)
  if (c.length > MAX_COMMENT_CHARS) return { ok: false, error: `Keep the comment under ${MAX_COMMENT_CHARS} characters.` }
  if (n.length > MAX_NOTE_CHARS) return { ok: false, error: `Keep the note for the student under ${MAX_NOTE_CHARS} characters.` }
  let outcome
  if (awarded === null || awarded === undefined) {
    if (row.aiOutcome !== 'not_attempted') return { ok: false, error: 'Enter the marks.' }
    outcome = 'not_attempted'
  } else {
    const a = Number(awarded)
    if (!halves(a)) return { ok: false, error: 'Marks go in halves (0, 0.5, 1 ...).' }
    if (a < 0 || a > row.maxMarks) return { ok: false, error: `Marks must be 0 to ${row.maxMarks}.` }
    awarded = a
    outcome = 'scored'
  }
  const ai = row.aiAwarded === null || row.aiAwarded === undefined ? null : Number(row.aiAwarded)
  const decision = (awarded ?? null) === ai ? 'accepted' : 'edited'
  if (decision === 'edited' && !c) return { ok: false, error: 'Say why you changed the marks. The comment goes to PYQ Vault only.' }
  return { ok: true, decision, outcome, awarded: outcome === 'scored' ? awarded : null, comment: c || null, note: n || null }
}

// → { state: 'absent' | 'needs_total' | 'pending' | 'done' | 'not_graded', left }
export function sheetReview(sheet, grades) {
  if (sheet.absent) return { state: 'absent', left: 0 }
  if (!sheet.graded) {
    if (sheet.unreadableReason) return { state: sheet.manualTotal === null || sheet.manualTotal === undefined ? 'needs_total' : 'done', left: 0 }
    return { state: 'not_graded', left: 0 }
  }
  const left = (grades ?? []).filter(r => r.aiOutcome !== 'not_counted' && !r.decision).length
  return { state: left ? 'pending' : 'done', left }
}

// gradesByLws: { [lwsId]: grade rows }. → { blockers, students, absent }
export function planApproval(test, sheets, gradesByLws) {
  const choices = test.scheme?.choices ?? []
  const blockers = []
  const roster = []
  const marks = {}
  const absent = []
  for (const s of sheets ?? []) {
    const rows = gradesByLws?.[s.lwsId] ?? []
    const r = sheetReview(s, rows)
    if (r.state === 'absent') { absent.push(s.name); continue }
    if (r.state === 'pending') { blockers.push(`${s.name}: ${plural(r.left, 'question', 'questions')} still to review.`); continue }
    if (r.state === 'needs_total') { blockers.push(`${s.name}: type the total (PYQ Vault could not read the sheet).`); continue }
    if (r.state === 'not_graded') { blockers.push(`${s.name}: no grade from PYQ Vault yet.`); continue }
    roster.push({ name: s.name })
    marks[s.name] = String(s.graded ? sheetTotal(rows, choices) : Number(s.manualTotal))
  }
  if (!blockers.length && roster.length === 0) blockers.push('No sheet has marks yet.')
  return { blockers, students: buildOfflineStudentRows(roster, marks), absent }
}

// The exam object addExam/replaceExam take. `existing` (approved before, then
// re-recorded) is spread first so fields this flow does not own survive.
export function buildWrittenTestExam(test, students, { mode, email, createdBy = null, existing = null, now = new Date() }) {
  const teacher = mode === 'teacher'
  return {
    ...(existing ?? {}),
    id: writtenTestExamId(test.id),
    name: test.name,
    date: test.date,
    subject: test.subject,
    batch: test.batch,
    branch: existing?.branch ?? null,
    marking: { correct: 1, wrong: 0 },  // inert for a written exam: maxMarks drives %-of-max
    questions: [],
    maxMarks: test.maxMarks,
    students,
    source: existing?.source ?? (teacher ? 'teacher' : 'admin'),
    createdBy: existing ? (existing.createdBy ?? null) : (createdBy ?? (teacher ? email ?? null : null)),
    createdAt: existing?.createdAt ?? now.toISOString(),
  }
}
