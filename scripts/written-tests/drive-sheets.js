// npm run written:drive-sheets -- --test=<test id> --dir=<folder> — file photos
// sorted from a teacher's Google Drive folder as students' answer sheets, and
// send them to PYQ Vault as a round (CROSS_APP_SYNC.md section 4).
//
//   <folder>/<LWS ID>/01.jpg, 02.jpg …   one folder per student, upright, in page order
//
//   (default)  dry run: what would be filed, and every reason it would not
//   --apply    upload the pages, save the sheets, send the round
//   --pulled   with --apply: also mark the Drive link picked up, so the teacher
//              sees PYQ Vault has the photos and can say when more are added
//
// Service role: written_test_send needs a signed-in teacher. This writes the
// same rows in the same order; stopped half way, run it again. Nothing reaches
// a student: the round is graded by PYQ Vault and the teacher publishes.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { serviceClient, arg, fail } from '../grading/_client.js'
import { WRITTEN_TESTS_BUCKET } from '../../src/lib/writtenTests/upload.js'
import { planDriveSheets } from '../../src/lib/writtenTests/driveSheets.js'

const need = (r, what) => { if (r.error) throw new Error(`${what}: ${r.error.message}`); return r.data }

async function main() {
  const testId = arg('test'), dir = arg('dir')
  if (!testId || !dir) throw new Error('Usage: npm run written:drive-sheets -- --test=<test id> --dir=<folder of LWS ID folders> [--apply] [--pulled]')
  if (!existsSync(dir)) throw new Error(`No folder ${dir}`)
  const db = serviceClient()

  const books = readdirSync(dir).filter(d => statSync(join(dir, d)).isDirectory()).sort().map(lwsId => ({
    lwsId, files: readdirSync(join(dir, lwsId)).map(name => ({ name, size: statSync(join(dir, lwsId, name)).size })),
  }))
  const ids = books.map(b => b.lwsId)
  const test = need(await db.from('written_tests').select('*').eq('id', testId).maybeSingle(), 'test')
  if (!test) throw new Error(`No written test ${testId}`)
  const saved = need(await db.from('written_test_sheets').select('*').eq('test_id', testId), 'sheets')
  const rounds = need(await db.from('written_test_rounds').select('*').eq('test_id', testId), 'rounds')
  const people = need(await db.from('students').select('lws_id, canonical_name').in('lws_id', ids), 'students')
  const inBatch = need(await db.from('student_batches').select('lws_id, batch_name').in('lws_id', ids), 'batches')
  const students = people.map(p => ({ ...p, batches: inBatch.filter(b => b.lws_id === p.lws_id).map(b => b.batch_name) }))

  const plan = planDriveSheets({ test, students, saved, rounds, books })
  console.log(`${test.name} (${testId}), ${test.status}`)
  for (const s of plan.add) console.log(`  ${s.lwsId}: ${s.files.length} page(s)`)
  if (!plan.ok) throw new Error(plan.errors.join('\n'))
  console.log(`  -> round ${plan.round.round}${plan.round.isNew ? '' : ' (joins the one waiting)'}`)
  if (!process.argv.includes('--apply')) { console.log('[dry run] pass --apply to file and send them.'); return }

  for (const s of plan.add) {
    for (const f of s.files) {
      need(await db.storage.from(WRITTEN_TESTS_BUCKET).upload(f.path, readFileSync(join(dir, s.lwsId, f.from)), { contentType: f.type, upsert: true }), `${s.lwsId} ${f.name}`)
    }
    const files = s.files.map(({ path, name, type, size }) => ({ path, name, type, size }))
    need(await db.from('written_test_sheets').upsert({ test_id: testId, lws_id: s.lwsId, name: s.name, absent: false, files }, { onConflict: 'test_id,lws_id' }), `${s.lwsId} sheet`)
    console.log(`  ${s.lwsId}: filed`)
  }
  if (plan.round.isNew) need(await db.from('written_test_rounds').insert({ test_id: testId, round: plan.round.round, sent_by: 'PYQ Vault (Drive link)' }), 'round')
  need(await db.from('written_test_sheets').update({ round: plan.round.round }).eq('test_id', testId).in('lws_id', ids).is('round', null), 'send')
  if (test.status === 'uploading') need(await db.from('written_tests').update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', testId), 'open')
  if (process.argv.includes('--pulled') && test.drive_link) {
    need(await db.from('written_tests').update({ drive_pulled_at: new Date().toISOString() }).eq('id', testId).eq('drive_link', test.drive_link), 'link')
  }
  console.log(`Sent round ${plan.round.round}: ${plan.add.length} sheet(s). Next, in PYQ Vault: npm run tracker-grade:pull -- --apply`)
}

main().catch(fail)
