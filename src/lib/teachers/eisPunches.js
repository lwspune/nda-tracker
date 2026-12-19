// Teacher attendance read off EIS: the per-employee "Punch Monitor Detail"
// page (HRM → Employee List → the teacher → Punch Detail), one teacher at a
// time. There is no all-staff export, so the pull is a Claude-in-Chrome job
// (.claude/skills/staff-attendance) and this module is everything it relies on
// that can be tested: reading the table and deciding which teacher it belongs to.
//
// Three facts about the page, from the 2026-12-08 survey:
//   - EIS's own In Time / Out Time columns say N/A on every row. The swipes are
//     only in "All Marks" ("10:37 AM,05:25 PM"), so that is the only column read.
//   - A day with no swipe has NO row. Absence of a row is "no punch", never
//     "absent" — the page itself says Absent 0 over a month with gaps.
//   - Under each day the page draws an IN/OUT bubble row. It is not a day.
//
// In and out follow the student report's rule (punchReport.js, owner 2026-11-23):
// the first swipe is in, the last is out, and a single swipe is in with no out —
// even a lone evening swipe EIS labels "IN". Nothing here guesses it was an out.
//
// Pure, and relative imports carry extensions: scripts/staff-attendance runs this
// under plain Node.

import { toDbTime } from '../punchReport.js'

const text = v => String(v ?? '').replace(/\s+/g, ' ').trim()

/** "30/11/2026" → "2026-11-30"; null for anything that is not a real date. */
export function parseEisDate(v) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text(v))
  if (!m) return null
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const back = new Date(Date.UTC(y, mo - 1, d))
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d) return null
  return `${m[3]}-${m[2]}-${m[1]}`
}

/** Sorted "HH:MM" swipes → the day's in and out. One swipe has no out. */
export function punchesToInOut(punches) {
  if (!punches?.length) return { inTime: null, outTime: null }
  const first = punches[0], last = punches[punches.length - 1]
  return { inTime: first, outTime: last > first ? last : null }
}

/**
 * Read the Punch Detail table.
 *
 * @param {{ headers: string[], rows: string[][] }} table  cell texts as on the page
 * @returns {{ days: Array<{date, punches, inTime, outTime, eisStatus}>, errors: string[] }}
 *   A row that cannot be read is reported in `errors`, never silently dropped.
 * @throws when the table lacks a Date or All Marks column — the wrong page.
 */
export function parsePunchDetail({ headers, rows }) {
  const h = (headers ?? []).map(text)
  const col = { date: h.indexOf('Date'), marks: h.indexOf('All Marks'), status: h.indexOf('Att Status') }
  if (col.date < 0) throw new Error('No "Date" column — is this the Punch Detail page?')
  if (col.marks < 0) throw new Error('No "All Marks" column — is this the Punch Detail page?')
  const width = Math.max(col.date, col.marks, col.status) + 1

  const days = []
  const errors = []
  const seen = new Set()
  for (const r of rows ?? []) {
    // The bubble row under each day spans the table in one cell.
    if (!Array.isArray(r) || r.length < width) continue
    const rawDate = text(r[col.date])
    const date = parseEisDate(rawDate)
    if (!date) { errors.push(`Row with date "${rawDate}": not a real DD/MM/YYYY date`); continue }

    const marks = text(r[col.marks])
    const tokens = marks && marks.toUpperCase() !== 'N/A'
      ? marks.split(',').map(text).filter(Boolean)
      : []
    const bad = tokens.filter(t => toDbTime(t) === null)
    if (bad.length) { errors.push(`${date}: "${bad.join('", "')}" is not a clock time`); continue }
    if (!tokens.length) continue
    if (seen.has(date)) { errors.push(`${date} appears twice`); continue }
    seen.add(date)

    const punches = [...new Set(tokens.map(toDbTime))].sort()
    days.push({
      date,
      punches,
      ...punchesToInOut(punches),
      eisStatus: col.status >= 0 ? text(r[col.status]) : '',
    })
  }
  return { days, errors }
}

const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sir'])

/** "MRS. Priya  Kulkarni" → "priya kulkarni": the name without titles or dots. */
export function normalizePersonName(v) {
  const words = text(v).toLowerCase().replace(/\./g, ' ').split(' ').filter(Boolean)
  while (words.length > 1 && TITLES.has(words[0])) words.shift()
  return words.join(' ')
}

const normEmail = v => text(v).toLowerCase()

/**
 * Which teacher an EIS employee is. First hit wins:
 *   1. a saved link for (branch, empCode) — written when a row was resolved once;
 *   2. the EIS login email against the teacher record's email;
 *   3. the name, titles stripped.
 * Two teachers on one step is `ambiguous` and nobody is picked
 * ([[feedback_conservative_auto_merge]]).
 *
 * @returns {{teacherId, via}} or {{teacherId: null, reason, candidates}}
 */
export function matchEisEmployee(emp, { teachers = [], links = [], byName = true } = {}) {
  const ids = new Set(teachers.map(t => t.id))

  const link = links.find(l => l.branch === emp.branch && l.empCode === emp.empCode)
  if (link) {
    return ids.has(link.teacherId)
      ? { teacherId: link.teacherId, via: 'link' }
      : { teacherId: null, reason: 'stale-link', candidates: [] }
  }

  const step = (via, hits) => {
    if (hits.length === 1) return { teacherId: hits[0].id, via }
    if (hits.length > 1) return { teacherId: null, reason: 'ambiguous', candidates: hits.map(t => t.id) }
    return null
  }

  const email = normEmail(emp.email)
  if (email) {
    const hit = step('email', teachers.filter(t => normEmail(t.email) === email))
    if (hit) return hit
  }

  const name = byName ? normalizePersonName(emp.name) : ''
  if (name) {
    const hit = step('name', teachers.filter(t => normalizePersonName(t.name) === name))
    if (hit) return hit
  }

  return { teacherId: null, reason: 'none', candidates: [] }
}
