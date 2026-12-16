// Reads EIS's two due reports, exported with "All Data" from
// eisdigital.com/cloud/ezeon/dueAndOverDueReport:
//
//   Over Due Report  — instalments already past their date
//   EMI Report       — instalments still to come
//
// Both carry one row per student and an `EMI` cell listing every outstanding
// instalment as `[DD/MM/YYYY:amount]`. EIS drops an instalment from both once it
// is paid, so the pair is the student's whole outstanding schedule.
//
// Pure: takes the rows `XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' })`
// returns, so the browser, a Node script and the tests share it.
//
// Never trust the report's own "N EMI due, D days remains" text: it runs one day
// short of the instalment date (checked 2026-12-16). Dates come from the EMI cell.

const PAIR = /\[(\d{2})\/(\d{2})\/(\d{4}):([\d.]+)\]/g

export function parseEmiCell(cell) {
  const out = []
  for (const m of String(cell ?? '').matchAll(PAIR)) {
    const [, dd, mm, yyyy, amt] = m
    const iso = `${yyyy}-${mm}-${dd}`
    // Round-trip through UTC so 31/02 is refused instead of rolling into March.
    const d = new Date(`${iso}T00:00:00Z`)
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso) continue
    out.push({ dueDate: iso, amount: Number(amt) })
  }
  return out
}

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 }

// The title row ends with the day the report was taken: "EMI Report List 16 DEC 2026".
// Null when it cannot be read: the import then asks for the date instead of
// assuming today, because a stale file imported as fresh would send reminders
// for fees already paid.
function readReportDate(rows) {
  const title = rows.slice(0, 3).flat().map(c => String(c)).find(c => /\d{1,2} [A-Z]{3} \d{4}/i.test(c))
  const m = title?.match(/(\d{1,2}) ([A-Z]{3}) (\d{4})/i)
  const month = m && MONTHS[m[2].toUpperCase()]
  if (!month) return null
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`
}

const toNumber = (v) => Number(String(v ?? '').replace(/,/g, ''))
const sum = (xs) => Math.round(xs.reduce((a, x) => a + x.amount, 0) * 100) / 100

export function parseDueReport(rows) {
  const headerAt = rows.findIndex(r => r.some(c => String(c).trim() === 'RegistrationNo'))
  const header = headerAt === -1 ? [] : rows[headerAt].map(c => String(c).trim())
  const col = (name) => header.indexOf(name)

  const kind = header.includes('Over Due') ? 'overdue' : header.includes('Due') ? 'upcoming' : null
  if (!kind || col('EMI') === -1 || col('Amount') === -1) {
    throw new Error('This file is not an EIS Over Due or EMI report (exported with All Data).')
  }

  const [iBranch, iReg, iAmount, iEmi] = [col('Branch'), col('RegistrationNo'), col('Amount'), col('EMI')]
  const students = []
  const problems = []
  const seen = new Set()

  for (const r of rows.slice(headerAt + 1)) {
    // Data rows are numbered in the first column; title, blank and footer rows are not.
    if (!/^\d+$/.test(String(r[0]).trim())) continue
    const regNo = String(r[iReg] ?? '').trim()
    if (!regNo) continue

    if (seen.has(regNo)) {
      problems.push({ regNo, reason: 'listed twice; kept the first' })
      continue
    }
    seen.add(regNo)

    const instalments = parseEmiCell(r[iEmi])
    const amount = toNumber(r[iAmount])
    if (instalments.length === 0) {
      problems.push({ regNo, reason: 'no instalment dates could be read' })
      continue
    }
    if (Math.abs(sum(instalments) - amount) > 1) {
      problems.push({ regNo, reason: `instalments add up to ${sum(instalments)}, Amount says ${amount}` })
      continue
    }
    students.push({ regNo, branch: String(r[iBranch] ?? '').trim(), amount, instalments })
  }

  const branches = [...new Set(students.map(s => s.branch))].sort()
  return { kind, reportDate: readReportDate(rows.slice(0, headerAt)), students, problems, branches }
}
