// What the purge deletes of a written-test sheet (2026-12-27): the student's
// scans and the marked pages, GRADED_KEEP_DAYS after the test was approved.
// The marks, the reasons and the question paper stay. PURE.
import { markedPath } from './upload.js'

export function sheetPagePaths(testId, sheet) {
  const scans = (sheet.files ?? []).map(f => f.path).filter(Boolean)
  const marked = Array.from({ length: sheet.marked_pages ?? 0 }, (_, i) => markedPath(testId, sheet.lws_id, i))
  return [...scans, ...marked]
}
