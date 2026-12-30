// Written tests graded by PYQ Vault (owner, 2026-12-27). Contract:
// CROSS_APP_SYNC.md section 4. Dispatched from api/quiz-import.js (12/12 Hobby
// functions; this `_` file is a helper and does not count). Every kind
// authenticates on VAULT_SYNC_SECRET, like the paper push and qp-*.
//
// Graded in parts (2026-12-28): a teacher sends sheets in ROUNDS, and every
// kind below but feedback names its round ({ testId, round }).
//
//   wt-queue        rounds waiting (a send-back round too), each with 10-minute
//                   links to the paper and that round's sheets, by LWS ID only
//   wt-pulled       PYQ Vault has its own copy of a round
//   wt-upload-urls  one signed upload link per marked page, for the vault to
//                   put the pages straight into storage
//   wt-report       one round's grades: checked by validateWrittenReport, the
//                   pages checked present, then saved in one transaction
//                   (written_test_save_report). The teacher reviews it next.
//   wt-feedback     published tests' reviews: every change with its private
//                   comment, for PYQ Vault to improve the grader. A test comes
//                   again after each publish, whole (publishedAt says which)
//   wt-feedback-ack PYQ Vault has stored them
//   wt-drive-queue  Google Drive folders of answer-sheet photos not picked up
//                   yet (2026-12-30); the vault sorts them by student
//   wt-drive-pulled PYQ Vault has the photos of that link
import { openVaultSync } from './_examPaper.js'
import { WRITTEN_TESTS_BUCKET, markedPath } from '../src/lib/writtenTests/upload.js'
import { validateWrittenReport, MAX_PAGES } from '../src/lib/writtenTests/report.js'
import { queueEntries, feedbackEntries, missingMarkedPages } from '../src/lib/writtenTests/queue.js'

const LINK_TTL_SECONDS = 600
const testIdOf = body => String(body?.testId || '').trim()
const roundOf = body => (Number.isInteger(body?.round) && body.round > 0 ? body.round : null)
const fail = (res, status, error, detail) => res.status(status).json({ ok: false, error, ...(detail ? { detail } : {}) })

// The test and one of its rounds, the round in `status`. Answers the error
// itself and returns null when either is missing or the round has moved on.
async function loadRound(supabase, res, body, status) {
  const testId = testIdOf(body)
  const round = roundOf(body)
  if (!testId) { fail(res, 400, 'testId is required'); return null }
  if (!round) { fail(res, 400, 'round is required'); return null }
  const { data: test, error } = await supabase.from('written_tests').select('*').eq('id', testId).maybeSingle()
  if (error) { fail(res, 500, 'Could not read the test', error.message); return null }
  if (!test) { fail(res, 404, `No written test ${testId}`); return null }
  const { data: r, error: rErr } = await supabase.from('written_test_rounds').select('*').eq('test_id', testId).eq('round', round).maybeSingle()
  if (rErr) { fail(res, 500, 'Could not read the round', rErr.message); return null }
  if (!r) { fail(res, 404, `No round ${round} on ${testId}`); return null }
  if (r.status !== status) { fail(res, 409, `Round ${round} of ${testId} is ${r.status}, not ${status}`); return null }
  return { test, round }
}

async function loadSheets(supabase, res, testIds) {
  const { data, error } = await supabase.from('written_test_sheets').select('*').in('test_id', testIds)
  if (error) { fail(res, 500, 'Could not read the sheets', error.message); return null }
  return data ?? []
}

export async function handleWtQueue(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const { data: rounds, error } = await supabase.from('written_test_rounds').select('*').eq('status', 'waiting').order('sent_at')
  if (error) return fail(res, 500, 'Could not read waiting rounds', error.message)
  if (!rounds?.length) return res.status(200).json({ ok: true, tests: [], skipped: [] })
  const ids = [...new Set(rounds.map(r => r.test_id))]
  const { data: tests, error: tErr } = await supabase.from('written_tests').select('*').in('id', ids)
  if (tErr) return fail(res, 500, 'Could not read the tests', tErr.message)
  const sheets = await loadSheets(supabase, res, ids)
  if (!sheets) return
  const waiting = new Set(rounds.map(r => `${r.test_id}#${r.round}`))
  const sent = sheets.filter(s => !s.absent && waiting.has(`${s.test_id}#${s.round}`))
  const paths = [...(tests ?? []).flatMap(t => (t.paper_files ?? []).map(f => f.path)), ...sent.flatMap(s => (s.files ?? []).map(f => f.path))]
  const urls = {}
  const { data: signed, error: signErr } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUrls(paths, LINK_TTL_SECONDS)
  if (signErr) return fail(res, 500, 'Could not sign the files', signErr.message)
  for (const d of signed ?? []) if (d?.signedUrl) urls[d.path] = d.signedUrl
  return res.status(200).json({ ok: true, ...queueEntries(tests, rounds, sheets, urls) })
}

export async function handleWtPulled(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const testId = testIdOf(req.body)
  const round = roundOf(req.body)
  if (!testId) return fail(res, 400, 'testId is required')
  if (!round) return fail(res, 400, 'round is required')
  const { data, error } = await supabase.from('written_test_rounds')
    .update({ status: 'pulled', pulled_at: new Date().toISOString() })
    .eq('test_id', testId).eq('round', round).eq('status', 'waiting').select('round')
  if (error) return fail(res, 500, 'Could not mark the round pulled', error.message)
  if (!data?.length) return fail(res, 404, `No waiting round ${round} on ${testId}`)
  return res.status(200).json({ ok: true, testId, round })
}

export async function handleWtUploadUrls(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const found = await loadRound(supabase, res, req.body, 'pulled')
  if (!found) return
  const { test, round } = found
  const pages = req.body?.pages
  if (!pages || typeof pages !== 'object' || Array.isArray(pages)) return fail(res, 400, 'pages must be { lwsId: page count }')
  const sheets = await loadSheets(supabase, res, [test.id])
  if (!sheets) return
  const inRound = new Set(sheets.filter(s => !s.absent && s.round === round).map(s => s.lws_id))
  const uploads = {}
  for (const [lwsId, count] of Object.entries(pages)) {
    if (!inRound.has(lwsId)) return fail(res, 400, `${lwsId} has no sheet in round ${round} of this test`)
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
  const found = await loadRound(supabase, res, req.body, 'pulled')
  if (!found) return
  const { test, round } = found
  const sheets = await loadSheets(supabase, res, [test.id])
  if (!sheets) return
  const expected = sheets.filter(s => !s.absent && s.round === round).map(s => s.lws_id)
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

  const { error } = await supabase.rpc('written_test_save_report', { p_test: test.id, p_round: round, p_scheme: checked.scheme, p_sheets: checked.sheets })
  if (error) return fail(res, 500, 'Could not save the report', error.message)
  const graded = checked.sheets.filter(s => s.status === 'graded').length
  return res.status(200).json({ ok: true, testId: test.id, round, graded, unreadable: checked.sheets.length - graded })
}

export async function handleWtFeedback(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const { data: tests, error } = await supabase.from('written_tests').select('*').eq('status', 'approved').is('feedback_pulled_at', null).order('published_at')
  if (error) return fail(res, 500, 'Could not read published tests', error.message)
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

export async function handleWtDriveQueue(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const { data, error } = await supabase.from('written_tests').select('*')
    .not('drive_link', 'is', null).is('drive_pulled_at', null).order('drive_link_at')
  if (error) return fail(res, 500, 'Could not read the Drive links', error.message)
  return res.status(200).json({ ok: true, tests: (data ?? []).map(t => ({
    testId: t.id, name: t.name, date: t.test_date, subject: t.subject, batch: t.batch, maxMarks: Number(t.max_marks),
    createdBy: t.created_by ?? null, driveLink: t.drive_link, sentAt: t.drive_link_at,
  })) })
}

// The link comes back with the id, so a teacher who changed it in between is
// not told that the new folder was picked up.
export async function handleWtDrivePulled(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const testId = testIdOf(req.body)
  const driveLink = String(req.body?.driveLink || '').trim()
  if (!testId || !driveLink) return fail(res, 400, 'testId and driveLink are required')
  const { data, error } = await supabase.from('written_tests').update({ drive_pulled_at: new Date().toISOString() })
    .eq('id', testId).eq('drive_link', driveLink).is('drive_pulled_at', null).select('id')
  if (error) return fail(res, 500, 'Could not mark the link picked up', error.message)
  if (!data?.length) return fail(res, 404, `No waiting Drive link like that on ${testId}`)
  return res.status(200).json({ ok: true, testId })
}
