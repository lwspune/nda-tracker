import { getTeacherSubjectBatches } from '../teacherDay'
import { testBatches } from './batches'

// Assigning a written test to a teacher (2026-12-29). The test's teacher is
// its `created_by` email: it decides whose day page shows the test and who may
// review, publish and add sheets. An admin changes it through
// written_test_assign (migration 20261229100000), which repeats these checks.

export const normEmail = e => String(e ?? '').trim().toLowerCase()

// Two emails name the same person: case and spaces ignored, a blank never matches.
export function sameEmail(a, b) {
  const x = normEmail(a)
  return x !== '' && x === normEmail(b)
}

// The teacher an email belongs to, by name; else the email itself.
export function teacherLabel(email, teachers) {
  if (!normEmail(email)) return ''
  const t = (teachers ?? []).find(x => sameEmail(x?.email, email))
  return t?.name ?? String(email).trim()
}

// Who the test can go to: the teachers of its subject in any of its batches first, then
// everyone else with an email, each list by name. When nobody teaches the
// subject in that batch's week (a subject on a teacher's list but not yet in
// the grid), the subject's teachers in any batch come first instead.
export function teacherOptions({ test, teachers, timetables, mappings }) {
  const batches = testBatches(test.batch)
  const keys = new Set(batches.map(b => `${test.subject}|${b}`))
  const subject = String(test.subject ?? '').trim().toLowerCase()
  const byName = (a, b) => a.name.localeCompare(b.name)
  const rows = (teachers ?? []).filter(t => normEmail(t?.email)).map(t => ({
    id: t.id, name: t.name ?? normEmail(t.email), email: normEmail(t.email),
    inBatch: getTeacherSubjectBatches({ teacherId: t.id, timetables, mappings }).some(x => keys.has(x.key)),
    inSubject: (mappings ?? []).some(m => m?.teacherId === t.id && String(m.subject ?? '').trim().toLowerCase() === subject),
  }))
  const byBatch = rows.some(r => r.inBatch)
  const first = r => (byBatch ? r.inBatch : r.inSubject)
  const strip = ({ id, name, email }) => ({ id, name, email })
  return {
    teaching: rows.filter(first).map(strip).sort(byName),
    others: rows.filter(r => !first(r)).map(strip).sort(byName),
    firstLabel: byBatch ? `Teaches ${test.subject} to ${batches.join(' or ')}` : `Teaches ${test.subject}`,
  }
}

// '' when the test may move to this email, else why not.
export function checkAssign(test, email) {
  if (test?.status === 'approved') return "This test's results are published, so its teacher can't change."
  if (!normEmail(email)) return 'Pick a teacher.'
  if (sameEmail(test?.createdBy, email)) return 'The test is already with this teacher.'
  return ''
}
