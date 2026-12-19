// What the Fees page shows, from the planner input (toPlannerStudents). Pure.
// The reminders themselves come from planReminders(); this is everything else
// on the page: the four tiles, overdue ageing, the next 30 days.

import { daysBetween, DEFAULT_RULES } from './reminders.js'
import { formatRupees } from './feeMessage.js'
import { isBlockedStatus } from '../accountStatus.js'

// The send endpoint refuses data older than yesterday; the page says so first.
export function feeDataFreshness(reportDate, today) {
  if (!reportDate) return { fresh: false, ageDays: null }
  const ageDays = daysBetween(reportDate, today)
  return { fresh: ageDays <= 1, ageDays }
}

export const AGE_BUCKETS = [
  { label: '0–30', max: 30 },
  { label: '31–90', max: 90 },
  { label: '91–180', max: 180 },
  { label: '181–365', max: 365 },
  { label: 'Over 365', max: Infinity },
]

const round2 = (n) => Math.round(n * 100) / 100
const sum = (xs) => round2(xs.reduce((a, x) => a + x.amount, 0))
const isApj = (branch) => branch === 'APJ'

export function buildFeesSummary({ students, today, rules = DEFAULT_RULES }) {
  const dueSoon = { amount: 0, students: 0 }
  const overdueRecent = { amount: 0, students: 0 }
  const overdueOld = { amount: 0, students: 0 }
  const toCome = { amount: 0, students: 0, instalments: 0 }
  const rows = AGE_BUCKETS.map(b => ({ label: b.label, lws: 0, apj: 0, amount: 0 }))
  const upcoming = []
  const overdue = []

  for (const s of students) {
    const withDays = s.instalments.map(i => ({ ...i, until: daysBetween(today, i.dueDate) }))
    const late = withDays.filter(i => i.until < 0)
    const future = withDays.filter(i => i.until >= 0)
    const soon = future.filter(i => i.until >= 1 && i.until <= rules.beforeDays)

    if (soon.length) { dueSoon.amount += sum(soon); dueSoon.students++ }
    if (future.length) { toCome.amount += sum(future); toCome.students++; toCome.instalments += future.length }
    for (const i of future) {
      if (i.until <= 30) upcoming.push({ lwsId: s.lwsId, dueDate: i.dueDate, amount: i.amount, days: i.until })
    }

    if (late.length) {
      const daysLate = -Math.min(...late.map(i => i.until))
      const amount = sum(late)
      const bucket = daysLate > rules.callListAfterDays ? overdueOld : overdueRecent
      bucket.amount += amount
      bucket.students++
      const row = rows[AGE_BUCKETS.findIndex(b => daysLate <= b.max)]
      row[isApj(s.branch) ? 'apj' : 'lws']++
      row.amount = round2(row.amount + amount)
      overdue.push({ lwsId: s.lwsId, daysLate, amount, instalments: late.length })
    }
  }

  for (const t of [dueSoon, overdueRecent, overdueOld, toCome]) t.amount = round2(t.amount)
  upcoming.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.lwsId.localeCompare(b.lwsId))
  overdue.sort((a, b) => b.daysLate - a.daysLate)

  return {
    tiles: { dueSoon, overdueRecent, overdueOld, toCome },
    ageing: {
      rows,
      total: {
        lws: rows.reduce((a, r) => a + r.lws, 0),
        apj: rows.reduce((a, r) => a + r.apj, 0),
        amount: round2(rows.reduce((a, r) => a + r.amount, 0)),
      },
    },
    upcoming,
    overdue,
  }
}

// Students who have left (Block / Quit / Inactive: cancelled admission, batch over)
// still owe in EIS, but the page leaves them out unless asked (owner, 2026-12-19).
// Same rule as the WhatsApp gate, so a blank or unknown status stays current.
export function splitLeft(students) {
  const current = []
  const left = []
  for (const s of students) (isBlockedStatus(s.accountStatus) ? left : current).push(s)
  return { current, left }
}

export function maskMobile(m) {
  const digits = String(m ?? '').replace(/\D/g, '')
  return digits ? `••••${digits.slice(-4)}` : ''
}

export function describeReminder(r, rules = DEFAULT_RULES) {
  if (r.kind === 'before') return `${r.days} day${r.days === 1 ? '' : 's'} before`
  const n = Number(String(r.step).split('-')[1])
  const of = rules.overdueDays.length
  return `Overdue, reminder ${n} of ${of}${n === of ? ' (last)' : ''}`
}

// On screen the rupee sign is fine (the ASCII rule is for WhatsApp variables).
export function formatInr(n) {
  return formatRupees(n).replace('Rs ', '₹')
}

// 3 significant figures in lakh / crore, for the tiles.
export function formatInrShort(n) {
  const v = Number(n) || 0
  const short = (x, unit) => `₹${Number(x.toPrecision(3))} ${unit}`
  if (v >= 1e7) return short(v / 1e7, 'Cr')
  if (v >= 1e5) return short(v / 1e5, 'L')
  return formatInr(v)
}

// ── Added by ─────────────────────────────────────────────────────────────────
// students.added_by (from EIS's "Added By") names who registered the student,
// and they are who collects the student's fees (owner, 2026-12-16).

export const ADDED_BY_ALL = 'all'
export const ADDED_BY_NONE = '__not_recorded__'

const clean = (v) => String(v ?? '').trim()

export function addedByOptions(studentRows) {
  const names = new Set()
  let hasBlank = false
  for (const s of studentRows) {
    const n = clean(s.added_by)
    if (n) names.add(n)
    else hasBlank = true
  }
  return { names: [...names].sort((a, b) => a.localeCompare(b)), hasBlank }
}

export function matchesAddedBy(filter, addedBy) {
  if (filter === ADDED_BY_ALL) return true
  if (filter === ADDED_BY_NONE) return clean(addedBy) === ''
  return clean(addedBy) === filter
}

// Staff open the page on their own students; the superadmin on everyone.
export function defaultAddedBy(options, staffName) {
  const want = clean(staffName).toLowerCase()
  if (!want) return ADDED_BY_ALL
  return options.names.find(n => n.toLowerCase() === want) ?? ADDED_BY_ALL
}

// For a table cell: who added the student, or a dash.
export function addedByOf(byId, id) {
  return clean(byId.get(id)?.added_by) || '—'
}
