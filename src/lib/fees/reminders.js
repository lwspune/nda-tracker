// Who gets a fee reminder today, and which one. Pure: the page previews it, the
// send endpoint runs it again server-side, and both must agree
// ([[feedback_preview_shares_producer_computation]]).
//
// Rules (owner, 2026-12-16):
//   before the due date  — every day for the 15 days before (not on the day itself)
//   after the due date   — day 3, then weekly (10, 17, 24): four reminders at most
//   over 90 days late    — no WhatsApp; the student goes on the call list
//   one message per student per day; an overdue reminder beats an upcoming one
//   recipient            — first parent number; an APJ student with none gets it on
//                          their own mobile; never a Block / Quit / Inactive student
//
// `sent` is the reminder log. A reminder is identified by (lwsId, dueDate, step),
// where step is `before-<days left>` or `overdue-<1..4>`, so each day before the
// due date is its own reminder and a missed overdue step is caught up once, with
// the latest step that is due.

import { isBlockedStatus } from '../accountStatus.js'

export const DEFAULT_RULES = Object.freeze({
  beforeDays: 15,
  overdueDays: [3, 10, 17, 24],
  callListAfterDays: 90,
})

// Branches whose students get the reminder on their own mobile when no parent
// number is on file. APJ is a school: the office often holds only one number.
const STUDENT_FALLBACK_BRANCHES = new Set(['APJ'])

const DAY = 86400000

export function daysBetween(fromIso, toIso) {
  return Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY)
}

// Ten digits, optionally behind +91 / 91 / 0. Anything else is not a number we
// can message. The send endpoint normalises again with api/_mobile.js.
export function usableMobile(raw) {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return /^[6-9]\d{9}$/.test(d) ? d : null
}

export function pickRecipient(s) {
  const hasParentNumbers = (s.parentMobiles ?? []).some(m => String(m ?? '').trim())
  for (const m of s.parentMobiles ?? []) {
    const ok = usableMobile(m)
    if (ok) return { recipient: { role: 'parent', mobile: ok } }
  }
  if (STUDENT_FALLBACK_BRANCHES.has(s.branch)) {
    const own = usableMobile(s.mobile)
    if (own) return { recipient: { role: 'student', mobile: own } }
    return { reason: 'no usable number' }
  }
  return { reason: hasParentNumbers ? 'no usable number' : 'no parent number' }
}

const total = (xs) => Math.round(xs.reduce((a, x) => a + Number(x.amount || 0), 0) * 100) / 100

// The one reminder this student is due today, or null.
function reminderFor(s, today, rules) {
  const withDays = (s.instalments ?? []).map(i => ({ ...i, until: daysBetween(today, i.dueDate) }))
  const overdue = withDays.filter(i => i.until < 0).sort((a, b) => a.until - b.until)

  if (overdue.length) {
    const oldest = overdue[0]
    const daysLate = -oldest.until
    if (daysLate > rules.callListAfterDays) return { callList: { daysLate, amount: total(overdue), instalments: overdue.length } }
    const stepIndex = rules.overdueDays.filter(d => d <= daysLate).length
    // Days 1–2: overdue, but its first reminder is not due yet. Nothing about
    // the next instalment either — that would read as if the late one were paid.
    if (stepIndex === 0) return null
    return { kind: 'overdue', step: `overdue-${stepIndex}`, dueDate: oldest.dueDate, amount: total(overdue), days: daysLate }
  }

  const next = withDays
    .filter(i => i.until >= 1 && i.until <= rules.beforeDays)
    .sort((a, b) => a.until - b.until)[0]
  if (!next) return null
  return { kind: 'before', step: `before-${next.until}`, dueDate: next.dueDate, amount: Number(next.amount), days: next.until }
}

export function planReminders({ students, today, sent = [], rules = DEFAULT_RULES }) {
  const logged = new Set(sent.map(r => `${r.lwsId}|${r.dueDate}|${r.step}`))
  const send = []
  const skipped = []
  const callList = []

  for (const s of students) {
    const blocked = isBlockedStatus(s.accountStatus)
    const due = reminderFor(s, today, rules)
    if (!due) continue

    if (due.callList) {
      callList.push({ lwsId: s.lwsId, ...due.callList, blocked })
      continue
    }
    if (blocked) { skipped.push({ lwsId: s.lwsId, reason: 'blocked' }); continue }
    if (logged.has(`${s.lwsId}|${due.dueDate}|${due.step}`)) {
      skipped.push({ lwsId: s.lwsId, reason: 'already sent' })
      continue
    }
    const who = pickRecipient(s)
    if (!who.recipient) { skipped.push({ lwsId: s.lwsId, reason: who.reason }); continue }
    send.push({ lwsId: s.lwsId, ...due, recipient: who.recipient })
  }

  callList.sort((a, b) => b.daysLate - a.daysLate)
  return { send, skipped, callList }
}
