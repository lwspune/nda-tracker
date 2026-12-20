import { createClient } from '@supabase/supabase-js'
import { readEnvLocal } from './_env.js'
import { normMobile } from './_mobile.js'
import { filterWorkingDays, normalizeHolidayRow } from '../src/lib/holidays.js'
import { latestJoins, wasThereFor } from '../src/lib/students/batchMoves.js'

// Account statuses that revoke portal access. The gate fails CLOSED on these
// explicit values but fails OPEN on blank/unknown — many legacy rows have no
// account_status and must still be able to log in. (Deliberately the opposite
// of the analytics posture, which excludes blanks.)
const INACTIVE_STATUSES = new Set(['Block', 'Quit', 'Inactive'])
function isInactive(student) {
  return INACTIVE_STATUSES.has(String(student?.account_status || '').trim())
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' })
    return
  }

  const { mobile, lwsId } = req.body || {}
  if (!mobile) {
    res.status(400).json({ error: 'mobile is required' })
    return
  }

  const normalized = normMobile(String(mobile))
  if (!normalized) {
    res.status(400).json({ error: 'Invalid mobile number — must be a 10-digit Indian number' })
    return
  }

  const env = readEnvLocal()
  const supabaseUrl = env.VITE_SUPABASE_URL         || process.env.VITE_SUPABASE_URL         || ''
  const serviceKey  = env.SUPABASE_SERVICE_ROLE_KEY  || process.env.SUPABASE_SERVICE_ROLE_KEY  || ''

  if (!supabaseUrl || !serviceKey) {
    res.status(500).json({ error: 'Supabase not configured on server' })
    return
  }

  const supabase = createClient(supabaseUrl, serviceKey)

  // ── 1. Find student by mobile ────────────────────────────────────────────

  const { data: students, error: studentsErr } = await supabase
    .from('students')
    .select('canonical_name, lws_id, mobile, name_variants, parent_mobiles, branch, registration_date, account_status, coming_status, dob, gender, student_batches(batch_name), student_batch_moves(batch_name, joined_on)')

  if (studentsErr || !students) {
    res.status(500).json({ error: 'Could not load student data' })
    return
  }

  // A number may be a student's own mobile OR a parent number (parent_mobiles[]).
  // Build the full candidate set so a parent can reach their child's dashboard,
  // and siblings sharing a parent number can be disambiguated via a picker.
  const candidates = students.filter(s =>
    normMobile(s.mobile) === normalized ||
    (s.parent_mobiles || []).some(pm => normMobile(pm) === normalized)
  )

  if (candidates.length === 0) {
    res.status(404).json({ error: 'Mobile number not found. Please check your number or contact LWS Pune.' })
    return
  }

  // Drop inactive (Block/Quit/Inactive) students before resolution. A blocked
  // sibling is hidden from the picker; if the number resolves ONLY to inactive
  // students, deny with a specific message rather than a generic not-found.
  const activeCandidates = candidates.filter(c => !isInactive(c))
  if (activeCandidates.length === 0) {
    res.status(403).json({ error: 'This account is inactive. Please contact LWS Pune.' })
    return
  }

  let student
  if (lwsId) {
    // Disambiguation step (sibling picker) OR session restore. The lwsId is only
    // honoured when it is actually among the active candidates for this number —
    // never trust a client-supplied lwsId on its own, or any number could pull
    // any student's data. A blocked student's lwsId is not in activeCandidates.
    student = activeCandidates.find(c => c.lws_id === lwsId)
    if (!student) {
      res.status(404).json({ error: 'That student is not linked to this mobile number.' })
      return
    }
  } else if (activeCandidates.length === 1) {
    student = activeCandidates[0]
  } else {
    // Multiple students share this number (siblings) — return a lightweight
    // picker payload (no exam data, no login recorded). The client re-calls with
    // the chosen lwsId.
    res.status(200).json({
      multiple: true,
      candidates: activeCandidates.map(c => ({
        lwsId:   c.lws_id,
        name:    c.canonical_name,
        branch:  c.branch || '',
        batches: (c.student_batches || []).map(b => b.batch_name),
      })),
    })
    return
  }

  // viaParent = the number matched a parent entry, not the student's own mobile.
  const viaParent = normMobile(student.mobile) !== normalized

  const canonicalName = student.canonical_name
  const allNames = [
    canonicalName,
    ...(student.name_variants || []),
  ]

  // ── 2. Load this student's exam results from normalised table ────────────

  const { data: resultRows, error: resultsErr } = await supabase
    .from('exam_results')
    .select('*')
    .in('student_name', allNames)

  if (resultsErr) {
    res.status(500).json({ error: 'Could not load exam results' })
    return
  }

  // ── 3. Load exam metadata for those exam ids ─────────────────────────────

  const examIds = [...new Set((resultRows || []).map(r => r.exam_id))]
  let examRows = []

  if (examIds.length > 0) {
    const { data, error: examsErr } = await supabase
      .from('exams')
      .select('*')
      .in('id', examIds)

    if (examsErr) {
      res.status(500).json({ error: 'Could not load exams' })
      return
    }
    examRows = data || []
  }

  // ── 4. Reconstruct exam objects (merge metadata + student result) ─────────

  const resultByExamId = {}
  for (const r of (resultRows || [])) {
    // keep first match per exam (handles edge case of duplicate rows)
    if (!resultByExamId[r.exam_id]) resultByExamId[r.exam_id] = r
  }

  const exams = examRows
    .map(exam => {
      const r = resultByExamId[exam.id]
      return {
        ...exam,
        marking:   exam.marking   || { correct: 4, wrong: -1 },
        questions: exam.questions || [],
        // snake_case → camelCase, mirroring loadExamsFromSupabase. Every reader
        // (examMaxMarks, StudentView, ExamHistoryTable, FocusedExamResult) looks
        // for `maxMarks`; the raw row spread above only carries `max_marks`, so
        // without this an OFFLINE exam has no derivable denominator anywhere in
        // the student portal — the parent sees a bare mark with no total, no %.
        maxMarks:  exam.max_marks ?? null,
        students: r ? [{
          name:          r.student_name,
          rollNo:        r.roll_no       || '',
          totalMarks:    r.total_marks,
          correct:       r.correct,
          incorrect:     r.incorrect,
          notAttempted:  r.not_attempted,
          responses:     r.responses     || {},
          choices:       r.choices       || {},   // chosen letters → highlight the pick in the parent/student report
        }] : [],
      }
    })
    .filter(exam => exam.students.length > 0)

  // ── 4b. Exams this student's BATCH sat that they have no result row in ───
  // These power the "absent" bucket of the practice-set download: questions
  // their cohort saw and they did not. Shipped with `students: []`, so
  // getStudentExams still excludes them from exam history — they are reachable
  // only through findAbsentExams, which matches on the batch tag.
  //
  // Scoped by the exam's batch tag, NOT by "some classmate has a result here":
  // for one real student the latter returned 12 exams where only 3 were their
  // cohort's, because a single batch-mate had sat another cohort's paper.
  const myBatches = (student.student_batches || []).map(b => b.batch_name).filter(Boolean)
  // Only papers the student was there to sit (2026-12-20): on or after they registered,
  // and on or after they moved into the batch when a move was logged. Same rule as the
  // practice set's findAbsentExams, which re-applies it in the browser.
  const batchJoinedOn = latestJoins(student.student_batch_moves)
  const wasThere = { batches: myBatches, regDate: student.registration_date || '', batchJoinedOn }
  let absentExams = []
  if (myBatches.length > 0) {
    const { data: batchExamRows } = await supabase
      .from('exams')
      .select('id, name, date, batch, subject, questions, max_marks, marking')
      .or(myBatches.map(b => `batch.ilike.%${b}%`).join(','))

    const sat = new Set(examIds)
    absentExams = (batchExamRows || [])
      // ilike is a substring match, so re-check the tag exactly — it is a
      // comma-joined list and `_A` would otherwise also match `_A2`.
      .filter(e => String(e.batch || '').split(',').map(s => s.trim()).some(b => myBatches.includes(b)))
      .filter(e => wasThereFor(e, wasThere))
      .filter(e => !sat.has(e.id) && Array.isArray(e.questions) && e.questions.length > 0)
      .map(e => ({
        ...e,
        marking:  e.marking || { correct: 4, wrong: -1 },
        maxMarks: e.max_marks ?? null,
        students: [],
      }))
  }

  // ── 5. Load attendance for this student ─────────────────────────────────

  const { data: attendanceRows } = await supabase
    .from('student_attendance')
    .select('date, status')
    .eq('lws_id', student.lws_id)

  // Days off (Sundays + the branch/batch holidays) are dropped here: the
  // register marks everyone 'A' on them, and the student session cannot read
  // attendance_holidays to filter them client-side. A failed holiday read must
  // not block a login, so it degrades to Sundays-only and is logged.
  let holidays = []
  if (student.branch) {
    const { data: holidayRows, error: holidayErr } = await supabase
      .from('attendance_holidays')
      .select('name, from_date, to_date, branch, batch_names')
      .eq('branch', student.branch)
    if (holidayErr) console.error('[student-login] holiday read failed:', holidayErr.message)
    else holidays = (holidayRows || []).map(normalizeHolidayRow)
  }
  const workingAttendance = filterWorkingDays(attendanceRows || [], holidays, {
    branch: student.branch || '',
    batches: (student.student_batches || []).map(b => b.batch_name),
  })

  // ── 5a. Load lecture + exam absences for the last 12 months ──────────────
  // 12-month window matches AttendanceRings' monthly chips; RecentIncidents
  // narrows to 30 days client-side.
  const since = new Date()
  since.setMonth(since.getMonth() - 12)
  const sinceIso = `${since.getFullYear()}-${String(since.getMonth()+1).padStart(2,'0')}-${String(since.getDate()).padStart(2,'0')}`
  const { data: lectureRows } = await supabase
    .from('lecture_absences')
    .select('date, subject')
    .eq('lws_id', student.lws_id)
    .gte('date', sinceIso)
    .order('date', { ascending: false })

  const { data: examAbsenceRows } = await supabase
    .from('exam_absences')
    .select('exam_id, marked_at, notified_at')
    .eq('lws_id', student.lws_id)
    .gte('marked_at', sinceIso + 'T00:00:00.000Z')
    .order('marked_at', { ascending: false })

  // Incomplete homework / notes (event log). Includes resolved rows so the
  // student portal can render closure too; RecentIncidents narrows client-side.
  const { data: homeworkRows } = await supabase
    .from('homework_pending')
    .select('id, date, subject, chapter, type, resolved_at, notified_at')
    .eq('lws_id', student.lws_id)
    .gte('date', sinceIso)
    .order('date', { ascending: false })

  // Confirmed academic-integrity incidents (admitted copying). Self-contained —
  // exam name/date + evidence are snapshotted on the row, no join needed.
  const { data: integrityRows } = await supabase
    .from('integrity_incidents')
    .select('id, exam_id, exam_name, exam_date, counterpart_name, shared_wrong, diff, status, note, created_at, created_by')
    .eq('lws_id', student.lws_id)
    .order('created_at', { ascending: false })

  // ── 5a-ii. Fetch metadata for ABSENT exams (the student didn't sit them,
  // so they're not in `exams` above). Without this, the student-portal join
  // in MissedExams / RecentIncidents / AttendanceRings would drop all rows.
  const absentExamIds = [...new Set((examAbsenceRows || []).map(r => r.exam_id))]
  let absentExamMetaById = new Map()
  if (absentExamIds.length > 0) {
    const { data: absentExamMeta } = await supabase
      .from('exams')
      .select('id, name, date, batch')
      .in('id', absentExamIds)
    absentExamMetaById = new Map((absentExamMeta || []).map(e => [e.id, e]))
  }

  // ── 5b. Record login event (fire-and-forget) ─────────────────────────────
  supabase.from('student_logins').insert({ lws_id: student.lws_id }).then(() => {})

  // ── 6. Load ndaFreqBySubject from faculty_state ──────────────────────────

  const { data: stateRow, error: stateErr } = await supabase
    .from('faculty_state')
    .select('data')
    .eq('id', 1)
    .single()

  if (stateErr || !stateRow) {
    res.status(500).json({ error: 'Could not load frequency data' })
    return
  }

  const profile = {
    lwsId:         student.lws_id,
    name:          canonicalName,
    mobile:        student.mobile,
    dob:           student.dob            || '',
    gender:        student.gender         || '',
    branch:        student.branch         || '',
    batches:       (student.student_batches || []).map(b => b.batch_name),
    parentMobiles: student.parent_mobiles || [],
    accountStatus: student.account_status || '',
    comingStatus:  student.coming_status  || '',
    regDate:       student.registration_date || '',
    batchJoinedOn,
    nameVariants:  student.name_variants  || [],
  }

  res.status(200).json({
    name:             canonicalName,
    lwsId:            student.lws_id,
    viaParent,
    profile,
    exams: [...exams, ...absentExams],
    attendance:       workingAttendance,
    lectureAbsences:  (lectureRows || []).map(r => ({ lws_id: student.lws_id, date: r.date, subject: r.subject })),
    homeworkPending:  (homeworkRows || []).map(r => ({ lws_id: student.lws_id, ...r })),
    examAbsences:     (examAbsenceRows || []).map(r => {
      const meta = absentExamMetaById.get(r.exam_id)
      return {
        lws_id:      student.lws_id,
        exam_id:     r.exam_id,
        marked_at:   r.marked_at,
        notified_at: r.notified_at,
        exam_name:   meta?.name  ?? null,
        exam_date:   meta?.date  ?? null,
        exam_batch:  meta?.batch ?? null,
      }
    }),
    integrityIncidents: integrityRows || [],
    ndaFreqBySubject: stateRow.data?.ndaFreqBySubject || {},
  })
}
