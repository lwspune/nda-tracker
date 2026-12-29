import { getTeacherSubjectBatches } from '../teacherDay'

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

// Who the test can go to: the teachers of its subject in its batch first, then
// everyone else with an email, each list by name.
export function teacherOptions({ test, teachers, timetables, mappings }) {
  const key = `${test.subject}|${test.batch}`
  const byName = (a, b) => a.name.localeCompare(b.name)
  const teaching = []
  const others = []
  for (const t of teachers ?? []) {
    const email = normEmail(t?.email)
    if (!email) continue
    const row = { id: t.id, name: t.name ?? email, email }
    const teaches = getTeacherSubjectBatches({ teacherId: t.id, timetables, mappings }).some(x => x.key === key)
    ;(teaches ? teaching : others).push(row)
  }
  return { teaching: teaching.sort(byName), others: others.sort(byName) }
}

// '' when the test may move to this email, else why not.
export function checkAssign(test, email) {
  if (test?.status === 'approved') return "This test's results are published, so its teacher can't change."
  if (!normEmail(email)) return 'Pick a teacher.'
  if (sameEmail(test?.createdBy, email)) return 'The test is already with this teacher.'
  return ''
}
