// Chapter-wise strength of a written test graded by PYQ Vault (2026-12-28).
// PURE.
//
// PYQ Vault gives each scheme question the chapter of the bank question it is
// (its grading:offline --chapters) and sends it in the scheme. A sheet's marks
// roll up per chapter over exactly the questions that count toward its total
// (countedGrades), so the bars always add up to the total. A test whose scheme
// has no chapters (every test before 2026-12-28) gets no bars at all.
// PYQ Vault's scripts/grading/offline/chapters.ts draws the same bars on the
// graded PDF: change both together.
import { countedGrades } from './review.js'

export const OTHER = 'Other'
export const MAX_CHAPTER_CHARS = 80

const tidy = n => Math.round(n * 10) / 10
const pctOf = (awarded, max) => (max > 0 ? Math.round((100 * awarded) / max) : 0)

export const strengthBand = pct => (pct >= 75 ? 'strong' : pct >= 50 ? 'ok' : 'weak')

// Weakest first; ties keep their first-seen order; Other always last.
function sorted(rows) {
  return rows.map((r, i) => ({ r, i }))
    .sort((a, b) => ((a.r.chapter === OTHER) - (b.r.chapter === OTHER)) || a.r.pct - b.r.pct || a.i - b.i)
    .map(x => x.r)
}

// rows: grade rows ({ position, label, maxMarks, outcome, awarded }), final marks.
export function chapterStrength(rows, scheme) {
  const chapterOf = new Map((scheme?.questions ?? []).filter(q => q.chapter).map(q => [q.label, q.chapter]))
  if (chapterOf.size === 0) return []
  const by = new Map()
  for (const r of countedGrades(rows, scheme.choices ?? [])) {
    const ch = chapterOf.get(r.label) ?? OTHER
    const t = by.get(ch) ?? { awarded: 0, max: 0 }
    t.awarded += r.outcome === 'scored' ? Number(r.awarded) : 0
    t.max += Number(r.maxMarks)
    by.set(ch, t)
  }
  return sorted([...by].map(([chapter, t]) => ({ chapter, awarded: tidy(t.awarded), max: tidy(t.max), pct: pctOf(t.awarded, t.max) })))
}

// The class's marks pooled per chapter (not an average of percentages), with
// how many students' counted questions reached the chapter.
export function classChapterStrength(sheetsRows, scheme) {
  const by = new Map()
  for (const rows of sheetsRows ?? []) {
    for (const c of chapterStrength(rows, scheme)) {
      const t = by.get(c.chapter) ?? { awarded: 0, max: 0, students: 0 }
      t.awarded += c.awarded
      t.max += c.max
      t.students += 1
      by.set(c.chapter, t)
    }
  }
  return sorted([...by].map(([chapter, t]) => ({ chapter, awarded: tidy(t.awarded), max: tidy(t.max), pct: pctOf(t.awarded, t.max), students: t.students })))
}
