// The teacher's review of a written test PYQ Vault graded, and the result it
// becomes (2026-12-27). PURE.
//
// Each question shows PYQ Vault's marks. The teacher accepts them or changes
// them; a change needs a comment, which is PRIVATE (it comes back to PYQ Vault
// to improve the grader and is never shown to a student), and may carry a note
// for the student. Publishing records the totals as a written exam, the same
// object the office grid ("I marked it myself" under + Add a test) makes. The exam row has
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

// Full marks fold away (2026-12-29): a question PYQ Vault gave full marks and
// was not unsure about is not put in front of the teacher. Left unopened, it
// is saved on publish as decision 'unchecked' (PYQ Vault's marks, not checked
// by the teacher), so it never counts as the teacher agreeing. The database
// test is the same (written_test_publish, 20261229120000).
export function isFullMarks(row) {
  return row.aiOutcome === 'scored' && Number(row.aiAwarded) === Number(row.maxMarks) && !row.checkThis
}

// rows: counted grade rows in paper order → { review, fullMarks }.
export function splitForReview(rows) {
  const review = [], fullMarks = []
  for (const r of rows ?? []) (isFullMarks(r) ? fullMarks : review).push(r)
  return { review, fullMarks }
}

const needsDecision = r => r.aiOutcome !== 'not_counted' && !r.decision && !isFullMarks(r)
const unopened = r => !r.decision && isFullMarks(r)

// rounds: { [round]: status }. → { state, left }. States: absent ·
// no_sheet (a row with no pages) · not_sent · with_vault · needs_total ·
// pending · done · published · not_graded (a graded round that left this
// sheet ungraded; the database refuses that, so it is never expected).
export function sheetReview(sheet, grades, rounds = {}) {
  if (sheet.absent) return { state: 'absent', left: 0 }
  if (sheet.publishedAt) return { state: 'published', left: 0 }
  if (sheet.round === null || sheet.round === undefined) {
    return { state: (sheet.files ?? []).length ? 'not_sent' : 'no_sheet', left: 0 }
  }
  if (rounds?.[sheet.round] !== 'graded') return { state: 'with_vault', left: 0 }
  if (!sheet.graded) {
    if (sheet.unreadableReason) return { state: sheet.manualTotal === null || sheet.manualTotal === undefined ? 'needs_total' : 'done', left: 0 }
    return { state: 'not_graded', left: 0 }
  }
  const left = (grades ?? []).filter(needsDecision).length
  return { state: left ? 'pending' : 'done', left }
}

const sheetMarks = (s, rows, choices) => (s.graded ? sheetTotal(rows, choices) : Number(s.manualTotal))
const names = list => list.join(', ')

// Publishing (2026-12-28) records the results once the teacher says so, and
// can run again after late sheets. gradesByLws: { [lwsId]: grade rows };
// missing: students of the batch with no sheet row [{ lwsId, name }].
// → { blockers, students, absent, toPublish, unchecked }. `students` is the whole result:
// sheets published before plus the ones this publish adds.
export function planPublish(test, sheets, gradesByLws, rounds = {}, missing = []) {
  const choices = test.scheme?.choices ?? []
  const withVault = []
  const notSent = []
  const review = []
  const roster = []
  const marks = {}
  const absent = []
  let toPublish = 0
  let unchecked = 0
  for (const s of sheets ?? []) {
    const rows = gradesByLws?.[s.lwsId] ?? []
    const r = sheetReview(s, rows, rounds)
    if (r.state === 'absent' || r.state === 'no_sheet') { absent.push(s.name); continue }
    if (r.state === 'with_vault') { withVault.push(s.name); continue }
    if (r.state === 'not_sent') { notSent.push(s.name); continue }
    if (r.state === 'pending') { review.push(`${s.name}: ${plural(r.left, 'question', 'questions')} still to review.`); continue }
    if (r.state === 'needs_total') { review.push(`${s.name}: type the total (PYQ Vault could not read the sheet).`); continue }
    if (r.state === 'not_graded') { review.push(`${s.name}: no grade from PYQ Vault yet.`); continue }
    if (r.state === 'done') { toPublish++; unchecked += rows.filter(unopened).length }
    roster.push({ name: s.name })
    marks[s.name] = String(sheetMarks(s, rows, choices))
  }
  for (const m of missing ?? []) absent.push(m.name)
  const blockers = []
  if (withVault.length) blockers.push(`PYQ Vault still has ${plural(withVault.length, 'sheet', 'sheets')}: ${names(withVault)}.`)
  if (notSent.length) blockers.push(`${plural(notSent.length, 'uploaded sheet', 'uploaded sheets')} not sent: ${names(notSent)}.`)
  blockers.push(...review)
  if (!blockers.length && roster.length === 0) blockers.push('No sheet has marks yet.')
  return { blockers, students: buildOfflineStudentRows(roster, marks), absent, toPublish, unchecked }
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
