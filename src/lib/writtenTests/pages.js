// A sheet's marked pages with each scored question's FINAL marks laid over
// them (2026-12-27). PURE. PYQ Vault draws the ticks, crosses and notes into
// the page image but never the score, so a teacher's change shows on the page
// without redrawing it. Shared by the teacher's review and the student report.
import { markedPath } from './upload.js'
import { scoreText } from '../assignments/pageMarks.js'

// counted: the grade rows that count (countedGrades). marks: score marks
// { kind, page (1-based), label, x, y } in page percent. urls: path -> link.
export function markedPageOverlays({ testId, lwsId, markedPages, counted, marks, urls, pagesRemoved = false }) {
  if (pagesRemoved) return []
  const byLabel = new Map((counted ?? []).map(r => [r.label, r]))
  const pages = []
  for (let i = 0; i < (markedPages ?? 0); i++) {
    const url = urls?.[markedPath(testId, lwsId, i)]
    if (!url) continue
    const scores = (marks ?? [])
      .filter(m => m.kind === 'score' && m.page === i + 1 && byLabel.get(m.label)?.outcome === 'scored')
      .map(m => ({ x: Number(m.x), y: Number(m.y), text: scoreText(byLabel.get(m.label)) }))
    pages.push({ url, scores })
  }
  return pages
}
