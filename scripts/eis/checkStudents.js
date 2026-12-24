// Compare EIS's student lists with the tracker (part of the "update data" routine).
//
//   npm run eis:check -- --apj="<APJSCH Student List ….xls>" --lws="<LWS Student List ….xls>" [--dry] [--allow-many] [--allow-many-moves]
//
// Both files come from EIS → Student Search (Batch: Current + Complete, Archive Status: Both) → Export Data → Search
// Criteria → Excel, one per EIS branch (the export has no Branch column, so which file is which
// must be said). Never the CSV: it shifts columns.
//
// Every run, with the owner's standing OK (2026-12-16):
//   - copies EIS's "Added By" onto students.added_by through addedByName (Om Prakash and
//     Chaitanya Takale → Chaitanya Takale, every other name → Ravi Nagpurkar). A blank in EIS
//     never clears a stored name.
//   - blocks students who left in EIS (a Block/Old account, or archived) but are active here,
//     at most MAX_AUTO_BLOCK at once; more than that blocks nobody (--allow-many on the
//     owner's word).
// With the owner's OK (2026-12-20):
//   - moves a student EIS lists under the other branch, or whose tracker batch is on the
//     other branch: branch set to EIS's, the other-branch batches swapped for the tracker
//     batch EIS names, the join logged in student_batch_moves (it bounds their missed
//     papers). Only through TRACKER_BATCH_FOR_EIS (one-to-one pairs); anything else is
//     listed as "needs a batch" and left alone. At most MAX_AUTO_MOVE at once
//     (--allow-many-moves on the owner's word). Each move is guarded in the database:
//     a student edited since the read is skipped.
// --dry writes nothing at all: use it to try a file.
//
// It prints counts and ids only (LWS id + EIS number; no student names, no numbers). Also:
//   - active in EIS but blocked here → reported, never changed
//   - branch differs but not moved   → reported (left in EIS, or blocked here)
//   - EIS students not in the tracker, and tracker students missing from both files
// Batch differences within a branch are not checked: the owner edits sections by hand.
//
// Needs SUPABASE_SERVICE_ROLE_KEY in .env.local.

import { createRequire } from 'module'
import { createClient } from '@supabase/supabase-js'
import { readEnvLocal } from '../../api/_env.js'
import {
  parseEisStudentList, compareEisStudents, planBlocks, MAX_AUTO_BLOCK, planMoves, MAX_AUTO_MOVE,
} from '../../src/lib/eisStudentCheck.js'
import { istToday } from '../../src/lib/fees/feesData.js'

const XLSX = createRequire(import.meta.url)('xlsx')

const args = process.argv.slice(2)
const arg = (name) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const dry = args.includes('--dry')
const allowMany = args.includes('--allow-many')
const allowManyMoves = args.includes('--allow-many-moves')

class Refusal extends Error {}
function fail(message) {
  throw new Refusal(message)
}

async function main() {

const files = { APJSCH: arg('apj'), LWS: arg('lws') }
if (!files.APJSCH || !files.LWS) fail('give both files: --apj=<APJSCH Student List> --lws=<LWS Student List>.')

// EIS's CSV export does not quote fields, so commas in addresses shift the columns.
for (const [branch, file] of Object.entries(files)) {
  if (/\.csv$/i.test(file)) fail(`${branch} file is a CSV. Export it again as Excel (.xls): EIS's CSV shifts columns.`)
}

const lists = {}
for (const [branch, file] of Object.entries(files)) {
  try {
    const book = XLSX.readFile(file)
    lists[branch] = parseEisStudentList(
      XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' }),
    )
  } catch (e) {
    fail(`${branch} file: ${e.message}`)
  }
}

const env = readEnvLocal()
const url = env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL
const key = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) fail('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.')
const db = createClient(url, key, { auth: { persistSession: false } })

const { data: rawTracker, error } = await db.from('students')
  .select('lws_id, eis_reg_no, branch, account_status, added_by, student_batches(batch_name)')
if (error) fail(`could not read students: ${error.message}`)
const tracker = rawTracker.map(s => ({ ...s, batches: (s.student_batches || []).map(b => b.batch_name) }))
const { data: state, error: sErr } = await db.from('faculty_state').select('data->syllabusBatchBranches').eq('id', 1).single()
if (sErr) fail(`could not read the batch list: ${sErr.message}`)
const batchBranch = state?.syllabusBatchBranches || {}

const r = compareEisStudents({ lists, tracker })
const moves = planMoves({ lists, tracker, batchBranch, allowMany: allowManyMoves })
const planned = new Set([...moves.move, ...moves.needsBatch, ...moves.held].map(m => m.lwsId))

// Added by: one update per staff name, so a handful of queries however many students.
const byName = new Map()
for (const u of r.addedByUpdates) byName.set(u.addedBy, [...(byName.get(u.addedBy) || []), u.lwsId])
let copied = 0
for (const [name, lwsIds] of dry ? [] : byName) {
  const { data, error: aErr } = await db.from('students').update({ added_by: name }).in('lws_id', lwsIds).select('lws_id')
  if (aErr) fail(`could not save Added By: ${aErr.message}`)
  copied += data.length
}
const ids = (rows, extra = () => '') => rows.map(x => `    ${x.lwsId}  EIS ${x.regNo}  ${x.eisBranch}${extra(x)}`).join('\n')

for (const [b, list] of Object.entries(lists)) {
  const left = list.filter(s => s.left).length
  console.log(`${b}: ${list.length} students in the file (${list.length - left} active, ${left} left)`)
}
const withAddedBy = Object.values(lists).flat().filter(s => s.addedBy).length
console.log(`Added by: ${dry ? `would update ${r.addedByUpdates.length}` : `updated ${copied}`} students (${withAddedBy} in the files name someone)`)
const plan = planBlocks(r.leftButActive, { allowMany })
const keptSet = new Set(plan.kept)
const toBlock = r.leftButActive.filter(x => !keptSet.has(x.lwsId))
console.log(`\nLeft in EIS, active here (blocked automatically): ${toBlock.length}`)
if (toBlock.length) console.log(ids(toBlock, x => `  (${x.signals.join(', ')})`))
if (plan.kept.length) console.log(`Left in EIS, kept active (owner's exception): ${plan.kept.join(', ')}`)
console.log(`Active in EIS, blocked here: ${r.activeButBlocked.length}  (report only)`)
if (r.activeButBlocked.length) console.log(ids(r.activeButBlocked, x => `  tracker ${x.status}`))
const notMoved = r.branchDiffers.filter(x => !planned.has(x.lwsId))
console.log(`Branch differs, not moved (left in EIS or blocked here): ${notMoved.length}  (report only)`)
if (notMoved.length) console.log(ids(notMoved, x => `  tracker ${x.trackerBranch || '(blank)'}`))
console.log(`Moved in EIS, needs a batch (no one-to-one batch; nothing changed): ${moves.needsBatch.length}`)
if (moves.needsBatch.length) {
  console.log(ids(moves.needsBatch, x => `  EIS batch "${x.eisBatch || '(blank)'}"  tracker ${x.trackerBranch || '(blank)'}: ${x.trackerBatches.join(', ') || '(no batch)'}`))
}
for (const [b, n] of Object.entries(r.notInTracker)) {
  console.log(`${b} students not in the tracker: ${n.active} active, ${n.left} left`)
}
for (const [b, n] of Object.entries(r.missingFromFile)) {
  console.log(`Tracker students of ${b} with an EIS number in neither file (not checked): ${n}`)
}

// Moves, before blocks: a refusal below returns early and must not skip them.
const moveLine = (m) => `    ${m.lwsId}  EIS ${m.regNo}  ${m.fromBranch || '(blank)'} → ${m.toBranch}: `
  + `${m.leave.length ? `leaves ${m.leave.join(', ')}; ` : ''}${m.join ? `joins ${m.join}` : 'already in the batch'}`
if (moves.held.length) {
  console.log(`\nNOT MOVED: ${moves.held.length} students would move at once (more than ${MAX_AUTO_MOVE}).`)
  console.log(moves.held.map(moveLine).join('\n'))
  console.log('That is what a misread or wrong file looks like. Check the files; move them only on the owner\'s word (--allow-many-moves).')
} else if (moves.move.length && dry) {
  console.log(`\nDry run: would move ${moves.move.length}:`)
  console.log(moves.move.map(moveLine).join('\n'))
} else if (moves.move.length) {
  const today = istToday()
  const done = []
  const skipped = []
  for (const m of moves.move) {
    const { data: ok, error: mErr } = await db.rpc('move_student_batch', {
      p_lws_id: m.lwsId, p_from_branch: m.fromBranch, p_to_branch: m.toBranch,
      p_leave: m.leave, p_join: m.join, p_joined_on: today,
    })
    if (mErr) fail(`could not move ${m.lwsId}: ${mErr.message}`)
    ;(ok ? done : skipped).push(m)
  }
  console.log(`\nMoved: ${done.length} of ${moves.move.length}`)
  if (done.length) console.log(done.map(moveLine).join('\n'))
  if (skipped.length) console.log(`Skipped (edited since the read): ${skipped.map(m => m.lwsId).join(', ')}`)
} else {
  console.log('\nMoved: 0')
}

if (plan.held.length) {
  console.log(`\nNOT BLOCKED: ${plan.held.length} students would be blocked at once (more than ${MAX_AUTO_BLOCK}).`)
  console.log('That is what a misread or wrong file looks like. Check the files; block them only on the owner\'s word (--allow-many).')
  return
}
if (!plan.block.length) return
if (dry) {
  console.log(`\nDry run: would block ${plan.block.length}.`)
  return
}
// Same write as the Students page's Block control (studentSlice.setAccountStatus), guarded so
// a status someone changed since the read is left alone.
const { data: updated, error: uErr } = await db.from('students')
  .update({ account_status: 'Block', updated_at: new Date().toISOString() })
  .in('lws_id', plan.block)
  .or('account_status.is.null,account_status.not.in.(Block,Quit,Inactive)')
  .select('lws_id')
if (uErr) fail(`could not block: ${uErr.message}`)
console.log(`\nBlocked: ${updated.length} of ${plan.block.length} (${updated.map(u => u.lws_id).join(', ')})`)
}

// No process.exit: on Windows it can abort while the Supabase client is closing its handles.
main().catch((e) => {
  console.error(`\nNot checked: ${e instanceof Refusal ? e.message : e.stack}`)
  process.exitCode = 1
})
