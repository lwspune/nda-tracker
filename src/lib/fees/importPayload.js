// Turns the two parsed EIS reports (Over Due + EMI, see eisDueReport.js) into
// the payload the database function fee_import_apply stores.
//
// The import REPLACES every outstanding instalment, so the dangerous input is
// an incomplete one: a report exported for one branch, the files swapped, or
// two files taken on different days. Each of those is refused here, before the
// database sees anything. The function re-checks the branches as a backstop.
//
// Pure: no I/O, no clock. Called by scripts/fees/importDueReports.js.

export const REQUIRED_EIS_BRANCHES = ['APJSCH', 'LWS']

const REPORT_NAME = { overdue: 'Over Due report', upcoming: 'EMI report' }
const SHORT_NAME = { overdue: 'Over Due', upcoming: 'EMI' }
const round2 = (n) => Math.round(n * 100) / 100
const regKey = (v) => String(v ?? '').trim().toUpperCase()

function checkReport(report, kind) {
  if (report?.kind !== kind) {
    throw new Error('Give the Over Due report first and the EMI report second.')
  }
  for (const b of REQUIRED_EIS_BRANCHES) {
    if (!report.branches.includes(b)) {
      throw new Error(`The ${REPORT_NAME[kind]} has no ${b} students. Export it again with All Data for every branch.`)
    }
  }
}

/**
 * @param {object} args
 * @param {object} args.overdue   parseDueReport() of the Over Due export
 * @param {object} args.upcoming  parseDueReport() of the EMI export
 * @param {{lws_id:string, eis_reg_no:string|null}[]} args.students  tracker students
 * @param {string} [args.reportDate]  YYYY-MM-DD, only when the titles carry none
 */
export function buildImportPayload({ overdue, upcoming, students, reportDate }) {
  checkReport(overdue, 'overdue')
  checkReport(upcoming, 'upcoming')

  const dates = [overdue.reportDate, upcoming.reportDate].filter(Boolean)
  if (dates.length === 2 && dates[0] !== dates[1]) {
    throw new Error(`The two reports were taken on different days (${dates[0]} and ${dates[1]}). Export both again.`)
  }
  if (dates.length < 2 && !reportDate) {
    throw new Error('Could not read the date the reports were taken from their titles. Give it with --date=YYYY-MM-DD.')
  }
  if (reportDate && dates.some(d => d !== reportDate)) {
    throw new Error(`--date=${reportDate} does not match the date in the report titles (${dates[0]}).`)
  }
  const report_date = dates[0] ?? reportDate

  const lwsByReg = new Map()
  for (const s of students) {
    const k = regKey(s.eis_reg_no)
    if (k) lwsByReg.set(k, s.lws_id)
  }

  const problems = []
  for (const report of [overdue, upcoming]) {
    for (const p of report.problems) {
      problems.push({ reg_no: p.regNo, reason: `${SHORT_NAME[report.kind]} report: ${p.reason}` })
    }
  }

  // (lws_id|due_date) -> due row; regNo -> unmatched entry
  const dues = new Map()
  const unmatched = new Map()
  const seenFrom = new Map() // lws_id|due_date -> report kind that first listed it

  for (const report of [overdue, upcoming]) {
    for (const s of report.students) {
      const lws_id = lwsByReg.get(regKey(s.regNo))
      if (!lws_id) {
        const u = unmatched.get(s.regNo) ?? { reg_no: s.regNo, eis_branch: s.branch, amount: 0, oldest_due: null }
        for (const i of s.instalments) {
          u.amount = round2(u.amount + i.amount)
          if (!u.oldest_due || i.dueDate < u.oldest_due) u.oldest_due = i.dueDate
        }
        unmatched.set(s.regNo, u)
        continue
      }
      for (const i of s.instalments) {
        const key = `${lws_id}|${i.dueDate}`
        const from = seenFrom.get(key)
        if (from && from !== report.kind) {
          problems.push({ reg_no: s.regNo, reason: `instalment of ${i.dueDate} is in both reports; counted once` })
          continue
        }
        seenFrom.set(key, report.kind)
        const d = dues.get(key)
        if (d) d.amount = round2(d.amount + i.amount)
        else dues.set(key, { lws_id, due_date: i.dueDate, amount: i.amount, eis_branch: s.branch })
      }
    }
  }

  const rows = [...dues.values()].sort((a, b) =>
    a.lws_id.localeCompare(b.lws_id) || a.due_date.localeCompare(b.due_date))

  return {
    report_date,
    branches: [...REQUIRED_EIS_BRANCHES],
    dues: rows,
    unmatched: [...unmatched.values()].sort((a, b) => a.reg_no.localeCompare(b.reg_no)),
    problems,
    counts: {
      students: new Set(rows.map(r => r.lws_id)).size,
      instalments: rows.length,
      amount: round2(rows.reduce((a, r) => a + r.amount, 0)),
      unmatched: unmatched.size,
    },
  }
}
