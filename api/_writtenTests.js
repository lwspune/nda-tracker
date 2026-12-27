// Written tests graded by PYQ Vault (owner, 2026-12-27). Contract:
// CROSS_APP_SYNC.md section 4. Dispatched from api/quiz-import.js (12/12 Hobby
// functions; this `_` file is a helper and does not count). Every kind
// authenticates on VAULT_SYNC_SECRET, like the paper push and qp-*.
//
//   wt-queue        tests waiting (or sent back), each with 10-minute links to
//                   the paper and every sheet, sheets by LWS ID only
//   wt-pulled       PYQ Vault has its own copy; the files are frozen
//   wt-upload-urls  one signed upload link per marked page, for the vault to
//                   put the pages straight into storage
//   wt-report       the grades: checked by validateWrittenReport, the pages
//                   checked present, then saved in one transaction
//                   (written_test_save_report). The teacher reviews it next.
//   wt-feedback     approved tests' reviews: every change with its private
//                   comment, for PYQ Vault to improve the grader
//   wt-feedback-ack PYQ Vault has stored them
import { openVaultSync } from './_examPaper.js'
import { WRITTEN_TESTS_BUCKET, markedPath } from '../src/lib/writtenTests/upload.js'
import { validateWrittenReport, MAX_PAGES } from '../src/lib/writtenTests/report.js'
import { queueEntries, feedbackEntries, missingMarkedPages } from '../src/lib/writtenTests/queue.js'

const LINK_TTL_SECONDS = 600
const testIdOf = body => String(body?.testId || '').trim()
const fail = (res, status, error, detail) => res.status(status).json({ ok: false, error, ...(detail ? { detail } : {}) })

async function loadTest(supabase, res, testId, status) {
  if (!testId) { fail(res, 400, 'testId is required'); return null }
  const { data, error } = await supabase.from('written_tests').select('*').eq('id', testId).maybeSingle()
  if (error) { fail(res, 500, 'Could not read the test', error.message); return null }
  if (!data) { fail(res, 404, `No written test ${testId}`); return null }
  if (status && data.status !== status) { fail(res, 409, `Test ${testId} is ${data.status}, not ${status}`); return null }
  return data
}

async function loadSheets(supabase, res, testIds) {
  const { data, error } = await supabase.from('written_test_sheets').select('*').in('test_id', testIds)
  if (error) { fail(res, 500, 'Could not read the sheets', error.message); return null }
  return data ?? []
}

export async function handleWtQueue(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const { data: tests, error } = await supabase.from('written_tests').select('*').in('status', ['waiting', 'returned']).order('created_at')
  if (error) return fail(res, 500, 'Could not read waiting tests', error.message)
  if (!tests?.length) return res.status(200).json({ ok: true, tests: [], skipped: [] })
  const sheets = await loadSheets(supabase, res, tests.map(t => t.id))
  if (!sheets) return
  const paths = [...tests.flatMap(t => (t.paper_files ?? []).map(f => f.path)), ...sheets.flatMap(s => (s.files ?? []).map(f => f.path))]
  const urls = {}
  const { data: signed, error: signErr } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUrls(paths, LINK_TTL_SECONDS)
  if (signErr) return fail(res, 500, 'Could not sign the files', signErr.message)
  for (const d of signed ?? []) if (d?.signedUrl) urls[d.path] = d.signedUrl
  return res.status(200).json({ ok: true, ...queueEntries(tests, sheets, urls) })
}

export async function handleWtPulled(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const testId = testIdOf(req.body)
  if (!testId) return fail(res, 400, 'testId is required')
  const { data, error } = await supabase.from('written_tests')
    .update({ status: 'pulled', updated_at: new Date().toISOString() })
    .eq('id', testId).in('status', ['waiting', 'returned']).select('id')
  if (error) return fail(res, 500, 'Could not mark the test pulled', error.message)
  if (!data?.length) return fail(res, 404, `No waiting test ${testId}`)
  return res.status(200).json({ ok: true, testId })
}

export async function handleWtUploadUrls(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const test = await loadTest(supabase, res, testIdOf(req.body), 'pulled')
  if (!test) return
  const pages = req.body?.pages
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) return fail(res, 400, 'pages must be { lwsId: page count }')
  const sheets = await loadSheets(supabase, res, [test.id])
  if (!sheets) return
  const handedIn = new Set(sheets.filter(s => !s.absent).map(s => s.lws_id))
  const uploads = {}
  for (const [lwsId, count] of Object.entries(pages)) {
    if (!handedIn.has(lwsId)) return fail(res, 400, `${lwsId} did not hand in a sheet for this test`)
    if (!Number.isInteger(count) || count < 1 || count > MAX_PAGES) return fail(res, 400, `${lwsId}: page count must be 1 to ${MAX_PAGES}`)
    uploads[lwsId] = []
    for (let i = 0; i < count; i++) {
      const path = markedPath(test.id, lwsId, i)
      const { data, error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUploadUrl(path, { upsert: true })
      if (error) return fail(res, 500, `Could not make an upload link for ${path}`, error.message)
      uploads[lwsId].push({ page: i + 1, path, token: data.token, signedUrl: data.signedUrl })
    }
  }
  return res.status(200).json({ ok: true, uploads })
}

export async function handleWtReport(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const test = await loadTest(supabase, res, testIdOf(req.body), 'pulled')
  if (!test) return
  const sheets = await loadSheets(supabase, res, [test.id])
  if (!sheets) return
  const expected = sheets.filter(s => !s.absent).map(s => s.lws_id)
  const checked = validateWrittenReport({ test: { maxMarks: Number(test.max_marks) }, expected, payload: req.body })
  if (!checked.ok) return res.status(422).json({ ok: false, error: 'The report does not pass the tracker\'s check', errors: checked.errors })

  const listed = {}
  for (const s of checked.sheets.filter(x => x.status === 'graded')) {
    const { data, error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).list(`${test.id}/marked/${s.lwsId}`, { limit: 100 })
    if (error) return fail(res, 500, 'Could not list the marked pages', error.message)
    listed[s.lwsId] = (data ?? []).map(f => f.name)
  }
  const missing = missingMarkedPages(test.id, checked.sheets, listed)
  if (missing.length) return res.status(422).json({ ok: false, error: 'Marked pages are missing from storage', errors: missing })

  const { error } = await supabase.rpc('written_test_save_report', { p_test: test.id, p_scheme: checked.scheme, p_sheets: checked.sheets })
  if (error) return fail(res, 500, 'Could not save the report', error.message)
  const graded = checked.sheets.filter(s => s.status === 'graded').length
  return res.status(200).json({ ok: true, testId: test.id, graded, unreadable: checked.sheets.length - graded })
}

export async function handleWtFeedback(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const { data: tests, error } = await supabase.from('written_tests').select('*').eq('status', 'approved').is('feedback_pulled_at', null).order('approved_at')
  if (error) return fail(res, 500, 'Could not read approved tests', error.message)
  if (!tests?.length) return res.status(200).json({ ok: true, feedback: [] })
  const ids = tests.map(t => t.id)
  const sheets = await loadSheets(supabase, res, ids)
  if (!sheets) return
  const { data: grades, error: gErr } = await supabase.from('written_test_grades').select('*').in('test_id', ids)
  if (gErr) return fail(res, 500, 'Could not read the grades', gErr.message)
  return res.status(200).json({ ok: true, feedback: feedbackEntries(tests, sheets, grades) })
}

export async function handleWtFeedbackAck(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const ids = Array.isArray(req.body?.testIds) ? req.body.testIds.map(String).filter(Boolean) : []
  if (!ids.length) return fail(res, 400, 'testIds is required')
  const { data, error } = await supabase.from('written_tests').update({ feedback_pulled_at: new Date().toISOString() })
    .in('id', ids).eq('status', 'approved').select('id')
  if (error) return fail(res, 500, 'Could not record the feedback as read', error.message)
  return res.status(200).json({ ok: true, acknowledged: (data ?? []).map(r => r.id) })
}
