// A student's written tests graded by PYQ Vault, once their teacher published
// them (2026-12-27; per sheet since 2026-12-28, when a late sheet can be graded
// after the first publish): the full report and the marked pages. Served from
// api/student-quizzes.js behind `kind: 'written-tests'` (12-function cap).
//
// Identity is the homework requests' (the student's own mobile plus their LWS
// ID, resolveStudent). Students have no Supabase session: every read here is
// the service role, so THIS file is the boundary. The grade columns are named
// one by one so the teacher's private comment and PYQ Vault's original marks
// are never read, let alone sent.
import { normMobile } from './_mobile.js'
import { resolveStudent } from '../src/lib/assignments/studentHomework.js'
import { WRITTEN_TESTS_BUCKET, markedPath } from '../src/lib/writtenTests/upload.js'
import { studentTestReport } from '../src/lib/writtenTests/student.js'

export const WRITTEN_TEST_KINDS = new Set(['written-tests'])
export const STUDENT_GRADE_COLUMNS = 'test_id, position, label, max_marks, outcome, awarded, earned, missing, cause, topic, decision, student_note'
const LINK_TTL_SECONDS = 3600

const fail = (res, status, error) => res.status(status).json({ error })

export async function handleStudentWrittenTests(supabase, body, res) {
  const { data: students, error: studentsErr } = await supabase
    .from('students')
    .select('canonical_name, lws_id, mobile, account_status, student_batches(batch_name)')
  if (studentsErr || !students) {
    console.error('[student-written-tests] students read failed:', studentsErr?.message)
    return fail(res, 500, 'Could not load student data')
  }
  const who = resolveStudent(students, body.mobile, body.lwsId, normMobile)
  if (!who.ok) return fail(res, who.status, who.error)
  const lwsId = who.student.lws_id

  const { data: sheets, error: sErr } = await supabase.from('written_test_sheets')
    .select('test_id, lws_id, absent, went_well, next_steps, marked_pages, manual_total, pages_deleted_at')
    .eq('lws_id', lwsId).eq('absent', false).not('published_at', 'is', null)
  if (sErr) { console.error('[student-written-tests] sheets read failed:', sErr.message); return fail(res, 500, 'Could not load your tests') }
  if (!sheets?.length) return res.status(200).json({ reports: [] })

  const { data: tests, error: tErr } = await supabase.from('written_tests')
    .select('id, name, test_date, subject, max_marks, scheme, approved_at')
    .in('id', sheets.map(s => s.test_id)).eq('status', 'approved')
  if (tErr) { console.error('[student-written-tests] tests read failed:', tErr.message); return fail(res, 500, 'Could not load your tests') }
  if (!tests?.length) return res.status(200).json({ reports: [] })
  const ids = tests.map(t => t.id)

  const [{ data: grades, error: gErr }, { data: marks, error: mErr }] = await Promise.all([
    supabase.from('written_test_grades').select(STUDENT_GRADE_COLUMNS).in('test_id', ids).eq('lws_id', lwsId),
    supabase.from('written_test_page_marks').select('test_id, page, label, kind, x, y').in('test_id', ids).eq('lws_id', lwsId).eq('kind', 'score'),
  ])
  if (gErr || mErr) { console.error('[student-written-tests] grades read failed:', (gErr ?? mErr).message); return fail(res, 500, 'Could not load your tests') }

  const sheetOf = new Map(sheets.map(s => [s.test_id, s]))
  const paths = tests.flatMap(t => {
    const s = sheetOf.get(t.id)
    if (!s || s.pages_deleted_at) return []
    return Array.from({ length: s.marked_pages ?? 0 }, (_, i) => markedPath(t.id, lwsId, i))
  })
  const urls = {}
  if (paths.length) {
    const { data, error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUrls(paths, LINK_TTL_SECONDS)
    if (error) console.error('[student-written-tests] page signing failed:', error.message)
    for (const d of data ?? []) if (d?.signedUrl) urls[d.path] = d.signedUrl
  }

  const reports = tests
    .map(t => studentTestReport({
      test: t, sheet: sheetOf.get(t.id),
      grades: (grades ?? []).filter(g => g.test_id === t.id),
      marks: (marks ?? []).filter(m => m.test_id === t.id),
      urls,
    }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
  return res.status(200).json({ reports })
}
