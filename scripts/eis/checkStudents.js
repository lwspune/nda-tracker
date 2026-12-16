// Compare EIS's student lists with the tracker (part of the "update data" routine).
//
//   npm run eis:check -- --apj="<APJSCH Student List ….xls>" --lws="<LWS Student List ….xls>" [--apply]
//
// Both files come from EIS → Student Search → Export Data → All Data, one per EIS branch
// (the export has no Branch column, so which file is which must be said).
//
// Every run copies EIS's "Added By" onto students.added_by (EIS's own record of who registered
// the student; owner's standing OK, 2026-12-16). A blank in EIS never clears a stored name.
//
// Status changes are a dry run by default. It prints counts and ids only (LWS id + EIS number;
// no student names, no numbers):
//   - left in EIS but active here  → --apply marks these Quit (only on the owner's OK)
//   - active in EIS but blocked here → reported, never changed
//   - branch differs                 → reported, never changed
//   - EIS students not in the tracker, and tracker students missing from both files
// Batch differences are not checked: the owner edits batches by hand.
//
// Needs SUPABASE_SERVICE_ROLE_KEY in .env.local.

import { createRequire } from 'module'
import { createClient } from '@supabase/supabase-js'
import { readEnvLocal } from '../../api/_env.js'
import { parseEisStudentList, compareEisStudents } from '../../src/lib/eisStudentCheck.js'

const XLSX = createRequire(import.meta.url)('xlsx')

const args = process.argv.slice(2)
const arg = (name) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const apply = args.includes('--apply')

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

const { data: tracker, error } = await db.from('students').select('lws_id, eis_reg_no, branch, account_status, added_by')
if (error) fail(`could not read students: ${error.message}`)

const r = compareEisStudents({ lists, tracker })

// Added by: one update per staff name, so a handful of queries however many students.
const byName = new Map()
for (const u of r.addedByUpdates) byName.set(u.addedBy, [...(byName.get(u.addedBy) || []), u.lwsId])
let copied = 0
for (const [name, lwsIds] of byName) {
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
console.log(`Added by: copied from EIS for ${copied} students (${withAddedBy} in the files name someone)`)
console.log(`\nLeft in EIS, active here: ${r.leftButActive.length}`)
if (r.leftButActive.length) console.log(ids(r.leftButActive, x => `  (${x.signals.join(', ')})`))
console.log(`Active in EIS, blocked here: ${r.activeButBlocked.length}  (report only)`)
if (r.activeButBlocked.length) console.log(ids(r.activeButBlocked, x => `  tracker ${x.status}`))
console.log(`Branch differs: ${r.branchDiffers.length}  (report only)`)
if (r.branchDiffers.length) console.log(ids(r.branchDiffers, x => `  tracker ${x.trackerBranch || '(blank)'}`))
for (const [b, n] of Object.entries(r.notInTracker)) {
  console.log(`${b} students not in the tracker: ${n.active} active, ${n.left} left`)
}
for (const [b, n] of Object.entries(r.missingFromFile)) {
  console.log(`Tracker students of ${b} with an EIS number in neither file (not checked): ${n}`)
}

if (!apply) {
  if (r.leftButActive.length) console.log('\nDry run. Add --apply to mark the students above Quit (only with the owner\'s OK).')
  return
}
if (!r.leftButActive.length) {
  console.log('\nNothing to mark.')
  return
}

// Same write as the Students page's Block/Unblock control (studentSlice.setAccountStatus),
// guarded so a status someone changed since the read is left alone.
const { data: updated, error: uErr } = await db.from('students')
  .update({ account_status: 'Quit', updated_at: new Date().toISOString() })
  .in('lws_id', r.leftButActive.map(x => x.lwsId))
  .or('account_status.is.null,account_status.not.in.(Block,Quit,Inactive)')
  .select('lws_id')
if (uErr) fail(`could not update: ${uErr.message}`)
console.log(`\nMarked Quit: ${updated.length} of ${r.leftButActive.length}`)
}

// No process.exit: on Windows it can abort while the Supabase client is closing its handles.
main().catch((e) => {
  console.error(`\nNot checked: ${e instanceof Refusal ? e.message : e.stack}`)
  process.exitCode = 1
})
