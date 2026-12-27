// What a student sees of their written test once the teacher approved it
// (2026-12-27). PURE. Built from database rows (snake_case) by the student
// API, which is the boundary: the teacher's comment and PYQ Vault's original
// marks never leave this function.
import { countedGrades, sheetTotal } from './review.js'
import { markedPath } from './upload.js'
import { scoreText } from '../assignments/pageMarks.js'

const n = v => (v === null || v === undefined ? null : Number(v))

export function studentTestReport({ test, sheet, grades, marks, urls }) {
  const choices = test.scheme?.choices ?? []
  const rows = (grades ?? []).map(g => ({
    position: g.position, label: g.label, maxMarks: Number(g.max_marks), outcome: g.outcome, awarded: n(g.awarded),
    earned: g.earned ?? '', missing: g.missing ?? '', cause: g.cause ?? null, topic: g.topic ?? null,
    changedByTeacher: g.decision === 'edited', studentNote: g.student_note ?? null,
  }))
  const counted = countedGrades(rows, choices)
  const byLabel = new Map(counted.map(r => [r.label, r]))
  const manual = sheet.manual_total !== null && sheet.manual_total !== undefined

  const pagesRemoved = Boolean(sheet.pages_deleted_at)
  const pages = []
  if (!pagesRemoved) {
    for (let i = 0; i < (sheet.marked_pages ?? 0); i++) {
      const url = urls?.[markedPath(test.id, sheet.lws_id, i)]
      if (!url) continue
      const scores = (marks ?? [])
        .filter(m => m.kind === 'score' && m.page === i + 1 && byLabel.get(m.label)?.outcome === 'scored')
        .map(m => ({ x: Number(m.x), y: Number(m.y), text: scoreText(byLabel.get(m.label)) }))
      pages.push({ url, scores })
    }
  }

  return {
    id: test.id,
    name: test.name,
    date: test.test_date,
    subject: test.subject,
    maxMarks: Number(test.max_marks),
    total: manual ? Number(sheet.manual_total) : sheetTotal(rows, choices),
    wentWell: sheet.went_well ?? '',
    nextSteps: sheet.next_steps ?? '',
    grades: manual ? [] : counted.map(({ position, label, maxMarks, outcome, awarded, earned, missing, cause, topic, changedByTeacher, studentNote }) =>
      ({ position, label, maxMarks, outcome, awarded, earned, missing, cause, topic, changedByTeacher, studentNote })),
    pages,
    pagesRemoved,
  }
}
