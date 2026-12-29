import { getTeacherSubjectBatches } from '../teacherDay'

// The subject and batch pairs a teacher may start a written test for.
//
// A subject the timetable places in a period offers those batches only. A
// subject the teacher is linked to (a timetable mapping) that has no period in
// any batch offers every batch: on 12-29 Geography was linked to two teachers
// with no Geography period anywhere, which left them unable to start a test.
// `batches` is the batch list to offer then (the visible syllabus batches).
const subjectKey = s => String(s ?? '').trim().toLowerCase()

export function teacherWrittenTargets({ teacherId, timetables, mappings, batches }) {
  if (!teacherId) return []
  const timetabled = getTeacherSubjectBatches({ teacherId, timetables, mappings })
  const covered = new Set(timetabled.map(t => subjectKey(t.subject)))

  const loose = new Map()
  for (const m of mappings ?? []) {
    if (m?.teacherId !== teacherId) continue
    const k = subjectKey(m.subject)
    if (k && !covered.has(k) && !loose.has(k)) loose.set(k, String(m.subject).trim())
  }
  const allBatches = [...new Set((batches ?? []).filter(Boolean))]
  const extra = [...loose.values()].flatMap(subject =>
    allBatches.map(batchName => ({ key: `${subject}|${batchName}`, subject, batchName })))

  return [...timetabled, ...extra].sort(
    (a, b) => String(a.batchName).localeCompare(String(b.batchName))
      || String(a.subject).localeCompare(String(b.subject)))
}
