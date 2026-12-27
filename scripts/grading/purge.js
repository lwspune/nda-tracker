// npm run grading:purge — delete students' pages 600 days after grading (30
// for a rejected hand-in; src/lib/assignments/retention.js). The grade stays.
// Also the pages of a hand-in the student replaced (30 days after it was
// replaced), uploads abandoned for 2+ days (started, never sent) and the
// local grading-inbox/<id>/ copy of every purged submission.
//
// NEVER a handwriting reference (homework_hand_references): it is kept until
// faculty delete it by hand. A held grade is never purged either (it is not
// graded until released).
//
//   npm run grading:purge             # DRY RUN: what would go
//   npm run grading:purge -- --apply  # delete
//
// Written tests graded by PYQ Vault (2026-12-27) follow the same keep: each
// sheet's scans and marked pages go GRADED_KEEP_DAYS after the test was
// approved (pages_deleted_at), and an upload left in 'uploading' for
// ABANDONED_DAYS is removed. The marks and the question paper stay.
//
// Idempotent: a purged submission carries scans_deleted_at and is skipped.
import { existsSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { serviceClient, INBOX, fail } from './_client.js'
import { SUBMISSIONS_BUCKET, markedPagePaths } from '../../src/lib/assignments/upload.js'
import { withoutReferences } from '../../src/lib/assignments/handwriting.js'
import { GRADED_KEEP_DAYS, UNGRADED_KEEP_DAYS, purgeCutoffs } from '../../src/lib/assignments/retention.js'
import { WRITTEN_TESTS_BUCKET } from '../../src/lib/writtenTests/upload.js'
import { sheetPagePaths } from '../../src/lib/writtenTests/purge.js'

async function removeFiles(db, paths) {
  if (!paths?.length) return 0
  const { error } = await db.storage.from(SUBMISSIONS_BUCKET).remove(paths)
  if (error) throw new Error(`remove: ${error.message}`)
  return paths.length
}

async function removeTestFiles(db, paths) {
  for (let i = 0; i < paths.length; i += 500) {
    const { error } = await db.storage.from(WRITTEN_TESTS_BUCKET).remove(paths.slice(i, i + 500))
    if (error) throw new Error(`remove: ${error.message}`)
  }
  return paths.length
}

async function purgeWrittenTests(db, cut, apply) {
  const { data: old, error } = await db.from('written_tests').select('id')
    .eq('status', 'approved').lt('approved_at', cut.graded).limit(500)
  if (error) throw new Error(`written tests: ${error.message}`)
  const ids = (old ?? []).map(t => t.id)
  const sheets = []
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error: shErr } = await db.from('written_test_sheets')
      .select('test_id, lws_id, absent, files, marked_pages')
      .in('test_id', ids.slice(i, i + 100)).is('pages_deleted_at', null).eq('absent', false)
    if (shErr) throw new Error(`written test sheets: ${shErr.message}`)
    sheets.push(...(data ?? []))
  }
  const { data: stuck, error: stErr } = await db.from('written_tests').select('id, paper_files')
    .eq('status', 'uploading').lt('created_at', cut.abandoned).limit(500)
  if (stErr) throw new Error(`written tests: ${stErr.message}`)

  console.log(`Written tests: ${sheets.length} sheet(s) past ${GRADED_KEEP_DAYS} days since approval; ${stuck.length} abandoned upload(s).`)
  if (!apply) return

  for (const s of sheets) {
    const n = await removeTestFiles(db, sheetPagePaths(s.test_id, s))
    const { error: upErr } = await db.from('written_test_sheets')
      .update({ pages_deleted_at: new Date().toISOString() }).eq('test_id', s.test_id).eq('lws_id', s.lws_id)
    if (upErr) throw new Error(upErr.message)
    console.log(`  ${s.test_id}/${s.lws_id}: ${n} page(s) deleted`)
  }
  for (const t of stuck) {
    // An upload never finished: whatever reached storage is LISTED, since the
    // row's paper_files and the sheet rows are written only after the files.
    const bucket = db.storage.from(WRITTEN_TESTS_BUCKET)
    const ls = async dir => {
      const { data, error: lsErr } = await bucket.list(dir, { limit: 1000 })
      if (lsErr) throw new Error(`list ${dir}: ${lsErr.message}`)
      return data ?? []
    }
    const paths = (await ls(`${t.id}/paper`)).map(f => `${t.id}/paper/${f.name}`)
    for (const folder of await ls(`${t.id}/sheets`)) {
      for (const f of await ls(`${t.id}/sheets/${folder.name}`)) paths.push(`${t.id}/sheets/${folder.name}/${f.name}`)
    }
    await removeTestFiles(db, paths)
    const { error: delErr } = await db.from('written_tests').delete().eq('id', t.id).eq('status', 'uploading')
    if (delErr) throw new Error(delErr.message)
    console.log(`  ${t.id}: abandoned written-test upload removed`)
  }
}

async function main() {
  const apply = process.argv.includes('--apply')
  const db = serviceClient()
  const cut = purgeCutoffs()

  const { data: graded, error } = await db
    .from('homework_submissions')
    .select('id, files, assignment_id, lws_id, marked_pages')
    .eq('status', 'graded')
    .is('scans_deleted_at', null)
    .lt('graded_at', cut.graded)
    .limit(1000)
  if (error) throw new Error(error.message)
  const { data: rejected, error: rejErr } = await db
    .from('homework_submissions')
    .select('id, files, assignment_id, lws_id, marked_pages')
    .eq('status', 'rejected')
    .is('scans_deleted_at', null)
    .lt('graded_at', cut.rejected)
    .limit(1000)
  if (rejErr) throw new Error(rejErr.message)
  const past = [...graded, ...rejected]
  const { data: replaced, error: repErr } = await db
    .from('homework_submissions')
    .select('id, files, assignment_id, lws_id, marked_pages')
    .eq('status', 'replaced')
    .is('scans_deleted_at', null)
    .lt('replaced_at', cut.replaced)
    .limit(1000)
  if (repErr) throw new Error(repErr.message)
  // Fail closed: without the reference list, purge nothing.
  const { data: refs, error: refErr } = await db.from('homework_hand_references').select('submission_id')
  if (refErr) throw new Error(`references: ${refErr.message}`)
  const done = withoutReferences([...past, ...replaced], refs.map(r => r.submission_id))
  const { data: abandoned, error: abErr } = await db
    .from('homework_submissions')
    .select('id, files')
    .eq('status', 'uploading')
    .lt('created_at', cut.abandoned)
    .limit(1000)
  if (abErr) throw new Error(abErr.message)

  console.log(`${done.length} graded or replaced submission(s) past their keep (graded ${GRADED_KEEP_DAYS} days, rejected or replaced ${UNGRADED_KEEP_DAYS}; ${past.length + replaced.length - done.length} kept as handwriting references); ${abandoned.length} abandoned upload(s).`)
  await purgeWrittenTests(db, cut, apply)
  if (!apply) { console.log('Dry run. Add -- --apply to delete.'); return }

  for (const s of done) {
    // The hand-in files and the marked pages go together (2026-10-16); the
    // grade and its marks stay.
    const n = await removeFiles(db, [...(s.files ?? []), ...markedPagePaths(s)])
    const { error: upErr } = await db.from('homework_submissions')
      .update({ scans_deleted_at: new Date().toISOString() }).eq('id', s.id)
    if (upErr) throw new Error(upErr.message)
    const local = join(INBOX, s.id)
    if (existsSync(local)) rmSync(local, { recursive: true, force: true })
    console.log(`  ${s.id}: ${n} page(s) deleted`)
  }
  for (const s of abandoned) {
    await removeFiles(db, s.files)
    const { error: delErr } = await db.from('homework_submissions').delete().eq('id', s.id).eq('status', 'uploading')
    if (delErr) throw new Error(delErr.message)
    console.log(`  ${s.id}: abandoned upload removed`)
  }
}

main().catch(fail)
