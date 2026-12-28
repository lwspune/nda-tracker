// What a student sees of their written test once the teacher approved it
// (2026-12-27). PURE. Built from database rows (snake_case) by the student
// API, which is the boundary: the teacher's comment and PYQ Vault's original
// marks never leave this function.
import { countedGrades, sheetTotal } from './review.js'
import { markedPageOverlays } from './pages.js'
import { chapterStrength } from './chapters.js'

const n = v => (v === null || v === undefined ? null : Number(v))

export function studentTestReport({ test, sheet, grades, marks, urls }) {
  const choices = test.scheme?.choices ?? []
  const rows = (grades ?? []).map(g => ({
    position: g.position, label: g.label, maxMarks: Number(g.max_marks), outcome: g.outcome, awarded: n(g.awarded),
    earned: g.earned ?? '', missing: g.missing ?? '', cause: g.cause ?? null, topic: g.topic ?? null,
    changedByTeacher: g.decision === 'edited', studentNote: g.student_note ?? null,
  }))
  const counted = countedGrades(rows, choices)
  const manual = sheet.manual_total !== null && sheet.manual_total !== undefined

  const pagesRemoved = Boolean(sheet.pages_deleted_at)
  const pages = markedPageOverlays({
    testId: test.id, lwsId: sheet.lws_id, markedPages: sheet.marked_pages, counted, marks, urls, pagesRemoved,
  })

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
    chapters: manual ? [] : chapterStrength(rows, test.scheme),
  }
}
