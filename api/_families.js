// The current-families list served to GoPost (the marketing app), `kind: 'families'` on quiz-import.js.
//
// GoPost answers students and parents who write to the attendance WhatsApp number ("this number isn't read, please
// call the office") and never counts them as leads; this is how it learns their numbers. Only the numbers leave, each
// marked student or parent: no names, batches, marks or fees.
//
// "Current" is the WhatsApp send gate (isBlockedStatus): Block / Quit / Inactive are out, blank counts as active, so
// the list is exactly the families the attendance number messages.
//
// Underscore-prefixed: Vercel does not count it against the 12-function Hobby cap, but api/__tests__/importGraph.test.js
// still walks it, so relative imports here need their file extensions.

import { isBlockedStatus } from '../src/lib/accountStatus.js'
import { normMobile } from './_mobile.js'

/**
 * students rows ({ mobile, parent_mobiles, account_status }) → { numbers: [{ phone, role }], students, unreadable }.
 * One entry per number, sorted; a number that is some student's own stays 'student' even if listed as a parent too.
 * `unreadable` counts non-blank numbers that aren't a 10-digit mobile.
 */
export function familyNumbers(rows) {
  const roles = new Map()
  let students = 0, unreadable = 0
  const add = (raw, role) => {
    if (raw == null || String(raw).trim() === '') return
    const phone = normMobile(raw)
    if (!phone) { unreadable++; return }
    if (roles.get(phone) !== 'student') roles.set(phone, role)
  }
  for (const s of rows || []) {
    if (isBlockedStatus(s.account_status)) continue
    students++
    add(s.mobile, 'student')
    for (const p of s.parent_mobiles || []) add(p, 'parent')
  }
  const numbers = [...roles].sort(([a], [b]) => a.localeCompare(b)).map(([phone, role]) => ({ phone, role }))
  return { numbers, students, unreadable }
}
