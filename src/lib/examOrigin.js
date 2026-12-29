// How a test was marked, for the tag on its Exams page card (2026-12-29).
// Staff-facing; parents' reports go by examFormat (MCQ or written). PURE.
//
// An exam's id and fields carry its origin: `exam_wt_<test>` is a written test
// PYQ Vault checked, `exam_vault_*` a paper pushed from PYQ Vault, source
// 'teacher' a teacher's own Written Quiz, gradedBy 'scanner' sheets read by
// /scan; anything else with questions came from an Evalbee Excel, and a
// totals-only result had its marks typed in.
export function examOriginLabel(exam) {
  const id = String(exam?.id ?? '')
  if (id.startsWith('exam_wt_')) return 'PYQ Vault check'
  if (exam?.source === 'teacher') return 'Written Quiz'
  if (id.startsWith('exam_vault_')) return 'From PYQ Vault'
  if (exam?.gradedBy === 'scanner') return 'Scanned sheets'
  if (exam?.questions?.length) return 'Evalbee'
  return 'Typed marks'
}
