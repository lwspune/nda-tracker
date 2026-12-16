// Import today's EIS due reports into fee_dues (the "update data" routine).
//
//   npm run fees:import -- "<Over Due Report List ….xls>" "<EMI Report List ….xls>" [--apply] [--force] [--date=YYYY-MM-DD]
//
// Dry run by default: parses both files, joins them to the tracker by EIS
// number and prints counts only (no names, no numbers). --apply stores the
// result through fee_import_apply, which replaces every outstanding
// instalment in one transaction. --force passes the function's guards (an
// older report, or fewer than half last import's instalments); use it only
// when the drop is understood.
//
// Both files must be exported from EIS → Due & Over Due report with
// "All Data" (the on-screen view is cut to the last 365 days).
//
// Needs SUPABASE_SERVICE_ROLE_KEY in .env.local.

import { createRequire } from 'module'
import { createClient } from '@supabase/supabase-js'
import { readEnvLocal } from '../../api/_env.js'
import { parseDueReport } from '../../src/lib/fees/eisDueReport.js'
import { buildImportPayload } from '../../src/lib/fees/importPayload.js'
import { planReminders } from '../../src/lib/fees/reminders.js'
import { toPlannerStudents, sentLogFromRows } from '../../src/lib/fees/feeMessage.js'
import { istToday } from '../../src/lib/fees/feesData.js'

const XLSX = createRequire(import.meta.url)('xlsx')

const args = process.argv.slice(2)
const files = args.filter(a => !a.startsWith('--'))
const apply = args.includes('--apply')
const force = args.includes('--force')
const dateArg = args.find(a => a.startsWith('--date='))?.slice('--date='.length)

function fail(message) {
  console.error(`\nNot imported: ${message}`)
  process.exit(1)
}

if (files.length !== 2) fail('give the Over Due report file, then the EMI report file.')

const readRows = (file) => {
  const book = XLSX.readFile(file)
  return XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' })
}

let overdue, upcoming
try {
  overdue = parseDueReport(readRows(files[0]))
  upcoming = parseDueReport(readRows(files[1]))
} catch (e) {
  fail(e.message)
}

const env = readEnvLocal()
const url = env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL
const key = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) fail('VITE_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set in .env.local.')
const db = createClient(url, key, { auth: { persistSession: false } })

const { data: students, error: sErr } = await db.from('students').select('lws_id, eis_reg_no, canonical_name, branch, account_status, mobile, parent_mobiles')
if (sErr) fail(`could not read students: ${sErr.message}`)

let payload
try {
  payload = buildImportPayload({ overdue, upcoming, students, reportDate: dateArg })
} catch (e) {
  fail(e.message)
}

const { data: last } = await db.from('fee_imports')
  .select('report_date, instalment_count, total_amount').order('imported_at', { ascending: false }).limit(1)

const rupees = (n) => `Rs ${Math.round(n).toLocaleString('en-IN')}`
const c = payload.counts
console.log(`Reports taken on ${payload.report_date}`)
console.log(`  Over Due: ${overdue.students.length} students   EMI: ${upcoming.students.length} students`)
console.log(`  Matched:  ${c.students} students, ${c.instalments} instalments, ${rupees(c.amount)} outstanding`)
console.log(`  Not in the tracker: ${c.unmatched} EIS students (${rupees(payload.unmatched.reduce((a, u) => a + u.amount, 0))})`)
console.log(`  Problems: ${payload.problems.length}`)
for (const p of payload.problems.slice(0, 10)) console.log(`    EIS ${p.reg_no}: ${p.reason}`)
if (last?.[0]) {
  console.log(`  Last import: reports of ${last[0].report_date}, ${last[0].instalment_count} instalments, ${rupees(last[0].total_amount)}`)
} else {
  console.log('  Last import: none (first import)')
}

// Today's reminders from these dues, counts only, with the planner the Fees
// page and the send endpoint use.
const { data: log, error: lErr } = await db.from('fee_reminders').select('lws_id, due_date, step, status')
if (lErr) fail(`could not read the reminder log: ${lErr.message}`)
const today = istToday()
const plan = planReminders({ students: toPlannerStudents(students, payload.dues), today, sent: sentLogFromRows(log) })
const countBy = (xs, key) => Object.entries(xs.reduce((a, x) => ((a[key(x)] = (a[key(x)] || 0) + 1), a), {}))
  .map(([k, n]) => `${n} ${k}`).join(', ') || 'none'
console.log(`\nReminders for ${today}:`)
console.log(`  Ready:    ${countBy(plan.send, r => `${r.kind} to ${r.recipient.role}`)}`)
console.log(`  Not sent: ${countBy(plan.skipped, r => r.reason)}`)
console.log(`  Call list (over 90 days late): ${plan.callList.length} (${plan.callList.filter(c => c.blocked).length} blocked/quit)`)

if (!apply) {
  console.log('\nDry run: nothing stored. Add --apply to import.')
  process.exit(0)
}

const { data: result, error } = await db.rpc('fee_import_apply', {
  p: { ...payload, imported_by: 'update-data (Claude)' },
  p_force: force,
})
if (error) fail(error.message)
console.log(`\nImported: ${result.instalments} instalments from the reports of ${result.report_date}.`)
