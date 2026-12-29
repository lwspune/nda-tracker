import { writtenTestStatus } from '../../pages/WrittenTests/statusLabel'

// One list of every test on the Exams page (2026-12-29). PURE.
//
// A written test PYQ Vault checks becomes an exam (`exam_<test id>`) once
// published; until then it has no exam, so it would be missing from a list of
// exams. This folds the two together: each exam is one item (carrying its
// written test, if it has one, so a published test shows ONCE), and each test
// with no exam yet is an item of its own.
//
// An item waiting on the school (stage 'needs') goes first, whatever the sort:
// a test that needs a review must not sink to page 2 under newer results. The
// rest keep the page's sort (`compare` on { date, subject }).
//
//   filter: 'all' | 'needs' | 'vault'
//   returns { items: [{ key, exam, test, date, subject, stage }], counts: { needs, vault } }
export function buildTestList({ exams = [], tests = [], compare, filter = 'all' }) {
  const testByExamId = new Map(tests.map(t => [`exam_${t.id}`, t]))
  const items = []
  for (const exam of exams) {
    const test = testByExamId.get(exam.id) ?? null
    const stage = test ? writtenTestStatus(test, { hasExam: true }).stage : 'done'
    items.push({ key: exam.id, exam, test, date: exam.date, subject: exam.subject, stage })
  }
  const examIds = new Set(exams.map(e => e.id))
  for (const test of tests) {
    if (examIds.has(`exam_${test.id}`)) continue
    items.push({ key: test.id, exam: null, test, date: test.date, subject: test.subject, stage: writtenTestStatus(test).stage })
  }
  const counts = {
    needs: items.filter(i => i.stage === 'needs').length,
    vault: items.filter(i => i.stage === 'vault').length,
  }
  const shown = filter === 'all' ? items : items.filter(i => i.stage === filter)
  const sorted = [...shown].sort((a, b) =>
    (a.stage === 'needs' ? 0 : 1) - (b.stage === 'needs' ? 0 : 1) || (compare ? compare(a, b) : 0))
  return { items: sorted, counts }
}
