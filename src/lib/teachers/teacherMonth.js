// A teacher's month on the Teachers page: one row per day, newest first, built
// from four stored things — EIS swipes (teacher_attendance), the dates a pull
// covered (teacher_attendance_pulls), leave (teacher_leaves) and the attendance
// holidays — plus the timetable, which says which branches and batches the
// teacher's holidays are judged against.
//
// "No row" is ambiguous in an exception log ([[feedback_exception_log_needs_filing_record]]):
// a day with no swipe and a day nobody has pulled yet look the same in
// teacher_attendance. The pull record is what tells them apart, so a day only
// reads "no punch" once a pull has covered it.
//
// Pure; relative imports carry extensions.

import { getTeacherSubjectBatches } from '../teacherDay.js'
import { dayOffReason, isSunday } from '../holidays.js'

export const LEAVE_BACKDATE_DAYS = 7
export const LEAVE_MAX_DAYS = 31
export const LEAVE_REASON_MIN = 3
export const LEAVE_REASON_MAX = 300

const ISO = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86400000
const utc = iso => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
const iso = ms => new Date(ms).toISOString().slice(0, 10)
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** "2026-11" → every YYYY-MM-DD of that month. */
export function monthDays(month) {
  const [y, m] = month.split('-').map(Number)
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)
}

/** "2026-12", +1 → "2027-01". */
export function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** { branch: [batchName…] } for every batch the teacher teaches. Falls closed. */
export function teacherBranchBatches({ teacherId, timetables, mappings }) {
  const branchOf = new Map((timetables ?? []).map(t => [t.batchName, t.branch]))
  const out = {}
  for (const { batchName } of getTeacherSubjectBatches({ teacherId, timetables, mappings })) {
    const branch = branchOf.get(batchName)
    if (!branch) continue
    if (!out[branch]) out[branch] = []
    if (!out[branch].includes(batchName)) out[branch].push(batchName)
  }
  return out
}

/**
 * The holiday's name when the teacher has no classes that day: every branch
 * they teach in is off for all of their batches there (the student rule, one
 * branch at a time). A teacher with no classes never gets a holiday.
 */
export function teacherHoliday(holidays, branchBatches, date) {
  const branches = Object.entries(branchBatches ?? {})
  if (!branches.length) return null
  let name = null
  for (const [branch, batches] of branches) {
    const reason = dayOffReason(holidays, { branch, batches }, date)
    if (!reason || reason === 'Sunday') return null
    name ??= reason
  }
  return name
}

const covers = (range, date) => range.fromDate <= date && date <= range.toDate

/**
 * @returns rows newest first, today at most:
 *   { date, weekday, sunday, holiday, punches: [{branch,inTime,outTime}],
 *     leave: {id,status} | null, pulled, status }
 *   status: in-out | in-only | leave | sunday | holiday | no-punch | not-pulled
 */
export function buildTeacherMonth({ month, today, attendance = [], leaves = [], pulls = [], holidays = [], branchBatches = {} }) {
  const live = leaves.filter(l => l.status === 'approved' || l.status === 'pending')
  return monthDays(month)
    .filter(date => date <= today)
    .reverse()
    .map(date => {
      const punches = attendance
        .filter(a => a.date === date)
        .map(a => ({ branch: a.branch, inTime: a.inTime, outTime: a.outTime }))
        .sort((a, b) => String(a.branch).localeCompare(String(b.branch)))
      const onLeave = live.filter(l => covers(l, date))
      const leaveRow = onLeave.find(l => l.status === 'approved') ?? onLeave[0] ?? null
      const sunday = isSunday(date)
      const holiday = sunday ? null : teacherHoliday(holidays, branchBatches, date)
      const pulled = pulls.some(p => covers(p, date))

      let status
      if (punches.length) status = punches.every(p => p.outTime) ? 'in-out' : 'in-only'
      else if (leaveRow?.status === 'approved') status = 'leave'
      else if (sunday) status = 'sunday'
      else if (holiday) status = 'holiday'
      else status = pulled ? 'no-punch' : 'not-pulled'

      return {
        date,
        weekday: WEEKDAYS[new Date(utc(date)).getUTCDay()],
        sunday,
        holiday,
        punches,
        leave: leaveRow ? { id: leaveRow.id, status: leaveRow.status } : null,
        pulled,
        status,
      }
    })
}

const CLOCK = /^(\d{1,2}):(\d{2})/
const minutesOf = t => {
  const m = CLOCK.exec(String(t ?? ''))
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}

/**
 * Minutes from the first swipe to the last ("HH:MM" or "HH:MM:SS"). Null with
 * no out (one swipe), or when the times can't be read or run backwards — never
 * a guessed 0, which would read as a day worked for no time.
 */
export function workedMinutes(inTime, outTime) {
  const a = minutesOf(inTime)
  const b = minutesOf(outTime)
  if (a === null || b === null || b < a) return null
  return b - a
}

/** 433 → "7h 13m", 480 → "8h", 45 → "45m". */
export function fmtDuration(minutes) {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/**
 * Counts for the month header. Present includes in-only days. workedMinutes
 * adds every branch's in→out, leaving out swipes with no out.
 */
export function summarizeMonth(rows) {
  const n = s => rows.filter(r => r.status === s).length
  let worked = 0
  for (const r of rows) {
    for (const p of r.punches ?? []) worked += workedMinutes(p.inTime, p.outTime) ?? 0
  }
  return {
    present: n('in-out') + n('in-only'),
    inOnly: n('in-only'),
    noPunch: n('no-punch'),
    leave: n('leave'),
    notPulled: n('not-pulled'),
    workedMinutes: worked,
  }
}

/**
 * The form's check before sending. The database function teacher_leave_apply
 * re-checks every rule; this only saves a round trip and words the message.
 */
export function validateLeaveRequest({ fromDate, toDate, reason }, today) {
  if (!ISO.test(fromDate ?? '') || !ISO.test(toDate ?? '')) return 'Choose both dates.'
  if (toDate < fromDate) return 'The first day must be on or before the last day.'
  if (utc(fromDate) < utc(today) - LEAVE_BACKDATE_DAYS * DAY_MS) {
    return `Leave can start at most ${LEAVE_BACKDATE_DAYS} days ago (from ${iso(utc(today) - LEAVE_BACKDATE_DAYS * DAY_MS)}).`
  }
  if ((utc(toDate) - utc(fromDate)) / DAY_MS + 1 > LEAVE_MAX_DAYS) {
    return `One request can cover at most ${LEAVE_MAX_DAYS} days.`
  }
  const r = String(reason ?? '').trim()
  if (r.length < LEAVE_REASON_MIN) return 'Give a reason.'
  if (r.length > LEAVE_REASON_MAX) return `Keep the reason under ${LEAVE_REASON_MAX} characters.`
  return null
}
