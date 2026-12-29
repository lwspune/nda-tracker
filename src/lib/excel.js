import * as XLSX from 'xlsx'
import { parsePunchSheet } from './punchReport'
import { subjectFromName } from './examSubjects'

// How many non-reconciling students to NAME. A wholly broken sheet would otherwise
// list the whole class; the count is always exact, only the sample is capped.
const RECONCILE_SAMPLE = 5

const round2 = v => Math.round(v * 100) / 100

// Detect exam-level subject by *presence* of a known keyword in the name.
// Returns one of EXAM_SUBJECTS, or '' when the name names none (or several):
// the wizard then asks. It used to fall back to Maths, which is how five
// Chemistry mocks were saved as Maths (2026-12-29).
export function detectSubjectFromName(name) {
  return subjectFromName(name)
}

// ============================================================
// PARSE RESULTS EXCEL
// Reads the student responses file from Evalbee/similar
// Returns: { examName, examDate, subject, markCorrect, markWrong,
//            hasNegative, totalQs, students }
// Each student: { name, rollNo, totalMarks, correct, incorrect, notAttempted, responses }
// rollNo is '' when the file has no "Roll No" column.
// ============================================================
export async function parseExcelFull(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1 })

  // Find header row (contains 'Name')
  let hi = -1
  for (let i = 0; i < Math.min(raw.length, 5); i++) {
    if (raw[i]?.some(c => String(c || '').toLowerCase() === 'name')) { hi = i; break }
  }
  if (hi === -1) throw new Error("Cannot find header row with 'Name' column")

  const headers = raw[hi].map(h => String(h || '').trim())
  const idx = l => headers.findIndex(h => h.toLowerCase() === l.toLowerCase())

  const examCol = idx('exam')
  const ni  = idx('name')
  const ri  = idx('roll no')
  const ti  = idx('total marks')
  const ci  = idx('correct answers')
  const ii  = idx('incorrect answers')
  const nai = idx('not attempted')

  const REQUIRED_COLS = ['name', 'total marks', 'correct answers', 'incorrect answers']
  const missing = REQUIRED_COLS.filter(col => idx(col) === -1)
  if (missing.length > 0) {
    throw new Error(`Missing required columns: ${missing.join(', ')}. Check your Excel headers.`)
  }

  // Q columns: "Q N Marks", "Q N Options", "Q N Key"
  const qm = {}, qo = {}, qk = {}
  headers.forEach((h, i) => {
    const m = h.match(/^Q\s+(\d+)\s+Marks$/i);   if (m) qm[parseInt(m[1])] = i
    const o = h.match(/^Q\s+(\d+)\s+Options$/i);  if (o) qo[parseInt(o[1])] = i
    const k = h.match(/^Q\s+(\d+)\s+Key$/i);      if (k) qk[parseInt(k[1])] = i
  })
  const totalQs = Object.keys(qm).length

  // Exam name from first data row
  const firstData = raw[hi + 1] || []
  const rawExamName = examCol >= 0 ? String(firstData[examCol] || '').trim() : ''

  // Detect marking scheme
  const markVals = new Set()
  for (let r = hi + 1; r < raw.length; r++) {
    const row = raw[r]; if (!row || !row[ni]) continue
    Object.values(qm).forEach(ci2 => {
      const v = parseFloat(row[ci2]); if (!isNaN(v)) markVals.add(v)
    })
  }
  const vals = [...markVals].sort((a, b) => a - b)
  const markCorrect = Math.max(...vals, 1)
  const markWrong   = Math.min(...vals, 0)
  const hasNegative = vals.some(v => v < 0)

  // Date from filename — an Evalbee export carries NO date column and no workbook
  // properties, so the name (`<Exam Name>_YYYY-MM-DD.xlsx`) is the only date it
  // ships, and it is the conduct date. `examDate` keeps its today-fallback for the
  // upload wizard; `examDateFromFile` reports the FACT, so a consumer can tell
  // "the name carries no date" from a real answer instead of silently stamping
  // today ([[feedback_silent_fallback_hides_edge_errors]]). RESULTS_REUPLOAD.md §2.1.
  const dateMatch = file.name.match(/(\d{4}-\d{2}-\d{2})/)
  const examDateFromFile = dateMatch ? dateMatch[1] : null
  const examDate = examDateFromFile ?? new Date().toISOString().split('T')[0]

  // Detect subject by presence of a known keyword.
  // (Old logic stripped the keywords and kept the leftover, which produced
  // garbage like "2" for "NDA Maths Mock 2".)
  const subject = detectSubjectFromName(rawExamName)

  // Answer key per question — sample any data row (key is identical for every student).
  const answerKeys = {}
  const sampleRow = raw.slice(hi + 1).find(r => r && r[ni])
  if (sampleRow) {
    Object.entries(qk).forEach(([qn, ci2]) => {
      const v = String(sampleRow[ci2] ?? '').trim().toUpperCase()
      if (/^[ABCD]$/.test(v)) answerKeys[parseInt(qn)] = v
    })
  }

  // Parse students
  const students = []
  // Sum identity: Σ(Q N Marks) vs the Total Marks column. Across 210 real exports
  // it held for EVERY student without exception, so a failure means a genuinely
  // broken sheet. Deliberately NOT built on the Correct/Incorrect count columns,
  // which are unreliable in the wild — see RESULTS_REUPLOAD.md §2.3.
  const reconcileFailed = []
  let reconcileChecked = 0
  let reconcileOk = 0
  for (let r = hi + 1; r < raw.length; r++) {
    const row = raw[r]; if (!row || !row[ni]) continue
    const tm = row[ti]; if (tm === null || tm === undefined || tm === '') continue
    const responses = {}
    const choices = {}
    let marksSum = 0
    Object.entries(qm).forEach(([qn, ci2]) => {
      const mk = parseFloat(row[ci2])
      if (!isNaN(mk)) marksSum += mk
      const op = row[qo[qn]]
      responses[qn] = (!op || op === '' || op === null) ? 0 : (mk > 0 ? 1 : -1)
      // Capture the student's chosen letter (additive — enables re-grading
      // against a corrected key later). null = blank/unrecognised. The 1/-1/0
      // verdict above is unchanged; grading stays Evalbee-authoritative.
      const letter = String(op ?? '').trim().toUpperCase()
      choices[qn] = /^[A-Z]$/.test(letter) ? letter : null
    })
    const name = String(row[ni]).trim()
    const sheetTotal = parseFloat(tm) || 0
    reconcileChecked += 1
    // Round both sides: 3 × -0.83 is -2.4899999999999998 in IEEE754 while the
    // sheet holds -2.49. A bare equality would report that as a mismatch.
    if (Math.abs(marksSum - sheetTotal) < 0.005) reconcileOk += 1
    else if (reconcileFailed.length < RECONCILE_SAMPLE)
      reconcileFailed.push({ name, sheetTotal, sumOfMarks: round2(marksSum) })

    students.push({
      name,
      rollNo:       ri >= 0 ? String(row[ri] || '').trim() : '',
      totalMarks:   sheetTotal,
      correct:      parseInt(row[ci])  || 0,
      incorrect:    parseInt(row[ii])  || 0,
      notAttempted: parseInt(row[nai]) || 0,
      responses,
      choices,
    })
  }

  return {
    examName: rawExamName, examDate, examDateFromFile, subject,
    markCorrect, markWrong: hasNegative ? markWrong : 0,
    hasNegative, totalQs, students, answerKeys,
    // The distinct per-question mark values, ascending — the marking scheme as the
    // sheet states it, so a consumer can VERIFY max/min rather than trust it.
    markValues: vals,
    totalsReconcile: {
      checked: reconcileChecked,
      ok: reconcileOk,
      failed: reconcileFailed,
    },
  }
}

// ============================================================
// PARSE OFFLINE RESULTS (XLSX)
// A minimal "Name, Marks" template for exams conducted offline (hand-graded
// papers) where only a TOTAL mark per student is available — no per-question
// data. Returns the same student shape as parseExcelFull but with
// correct/incorrect/notAttempted = 0 and responses = {}.
//
// Required columns: Name, and one of Marks / Total Marks / Score.
// Optional: Roll No. Rows with a blank name OR blank marks are skipped
// (an explicit 0 is a valid mark). Exam name/date/maxMarks are entered in the
// UI, not read from the file.
// Returns { students }.
// ============================================================
export async function parseOfflineResults(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1 })

  // Find header row (contains 'Name') within the first few rows.
  let hi = -1
  for (let i = 0; i < Math.min(raw.length, 5); i++) {
    if (raw[i]?.some(c => String(c || '').trim().toLowerCase() === 'name')) { hi = i; break }
  }
  if (hi === -1) throw new Error("Cannot find a 'Name' column in the file.")

  const headers = raw[hi].map(h => String(h || '').trim())
  const has = names => headers.findIndex(h => names.includes(h.toLowerCase()))
  const ni = has(['name'])
  const ri = has(['roll no', 'roll no.', 'rollno'])
  const mi = has(['marks', 'total marks', 'score', 'marks obtained'])

  if (ni === -1) throw new Error("Cannot find a 'Name' column in the file.")
  if (mi === -1) throw new Error("Cannot find a 'Marks' column (accepted: Marks, Total Marks, Score).")

  const students = []
  for (let r = hi + 1; r < raw.length; r++) {
    const row = raw[r]; if (!row) continue
    const name = String(row[ni] ?? '').trim()
    const rawMark = row[mi]
    if (!name) continue
    if (rawMark === null || rawMark === undefined || String(rawMark).trim() === '') continue
    const totalMarks = parseFloat(rawMark)
    if (isNaN(totalMarks)) continue
    students.push({
      name,
      rollNo:       ri >= 0 ? String(row[ri] ?? '').trim() : '',
      totalMarks,
      correct:      0,
      incorrect:    0,
      notAttempted: 0,
      responses:    {},
    })
  }

  return { students }
}

// Rows for the downloadable offline-marks template. Given the selected batches'
// roster, the Name column is pre-filled and only Marks is left to type — the app
// already knows who is in the batch, and pre-filled canonical names avoid the
// spelling variants hand-typed rosters introduce. Falls back to the header + one
// example row when no roster is available (no batch selected yet).
//
// The example row's Marks cell is BLANK, never 0 — a 0 is a valid mark, so an
// untouched example row parsed as a real student scoring zero and reached three
// live exams before this was caught. Blank is what the parser reads as "did not
// appear", and it is what the roster branch below already emits.
export function buildOfflineTemplateRows(rosterNames) {
  const header = ['Name', 'Marks']
  if (!rosterNames?.length) return [header, ['Student Full Name', '']]
  return [header, ...rosterNames.map(n => [n, ''])]
}

// ============================================================
// PARSE TAGS FILE (XLSX)
// Reads the enriched tags file with columns:
// Q | Subject | Chapter | Subtopic | Question | OptionA | OptionB |
// OptionC | OptionD | Answer | Solution | Difficulty | Context
//
// All columns except Q, Chapter are optional — the file is backwards
// compatible with the old 3-column format. `Context` (alias `Passage`) carries
// the shared passage for comprehension/RC sets so a question is reviewable
// without its passage being lost.
// ============================================================
export async function parseTagsFile(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1 })

  if (!rows.length) throw new Error('Tags file is empty')

  // Find header row (first 3 rows)
  let hi = 0
  for (let i = 0; i < Math.min(rows.length, 3); i++) {
    const r = rows[i].map(c => String(c || '').trim().toLowerCase())
    if (r.some(c => /^q(uestion)?#?$/.test(c)) && r.some(c => c.includes('chapter'))) {
      hi = i; break
    }
  }

  const headers = rows[hi].map(c => String(c || '').trim().toLowerCase())

  // Column indices
  const qi   = headers.findIndex(c => /^q(uestion)?#?$/.test(c))
  const chi  = headers.findIndex(c => c.includes('chapter'))
  const sti  = headers.findIndex(c => c.includes('subtopic') || c.includes('sub topic') || c === 'topic')
  const subi = headers.findIndex(c => c === 'subject')
  const qui  = headers.findIndex(c => c === 'question')
  const oai  = headers.findIndex(c => c === 'optiona' || c === 'option a' || c === 'option_a')
  const obi  = headers.findIndex(c => c === 'optionb' || c === 'option b' || c === 'option_b')
  const oci  = headers.findIndex(c => c === 'optionc' || c === 'option c' || c === 'option_c')
  const odi  = headers.findIndex(c => c === 'optiond' || c === 'option d' || c === 'option_d')
  const ani  = headers.findIndex(c => c === 'answer')
  const soli = headers.findIndex(c => c === 'solution')
  const difi = headers.findIndex(c => c.includes('difficulty'))
  const cxi  = headers.findIndex(c => c === 'context' || c === 'passage')
  // Notes slugs (exact-match so they don't collide with the `includes('subtopic')`
  // finder above) — enable slug-precise /go remediation links. Optional.
  const ssi  = headers.findIndex(c => c === 'subtopicslug' || c === 'subtopic slug' || c === 'subtopic_slug')
  const csi  = headers.findIndex(c => c === 'conceptslug' || c === 'concept slug' || c === 'concept_slug')
  // PYQ Vault's `questions.id` for this row - cross-app provenance, so a result
  // can be traced back to the bank item. Exact-match finders again: 'questionid'
  // must not be caught by the `Q` regex or the exact-'question' stem finder.
  // A SOFT reference (different Supabase projects, no FK) and always optional -
  // hand-typed sheets, teacher quizzes and every historical file have no such
  // column, so every consumer must tolerate null and fall back to name-based
  // behaviour. Provenance for linking/reporting ONLY: the stored question text
  // stays the record of what the student actually sat.
  const qidi = headers.findIndex(c =>
    c === 'questionid' || c === 'question id' || c === 'question_id' ||
    c === 'pyqid' || c === 'pyq id' || c === 'pyq_id')

  if (qi < 0)  throw new Error('Could not find "Q" column')
  if (chi < 0) throw new Error('Could not find "Chapter" column')

  const tags = []
  for (let r = hi + 1; r < rows.length; r++) {
    const row = rows[r]
    if (!row || row[qi] === undefined || row[qi] === '') continue
    const qNum = parseInt(row[qi])
    if (isNaN(qNum)) continue

    tags.push({
      q:          qNum,
      subject:    cell(row, subi),   // null when column absent — per-tag subject override
      chapter:    cell(row, chi) || 'Unknown',
      subtopic:   cell(row, sti) || 'General',
      // Enriched columns (optional — null if not present)
      question:   cell(row, qui),
      optionA:    cell(row, oai),
      optionB:    cell(row, obi),
      optionC:    cell(row, oci),
      optionD:    cell(row, odi),
      answer:     cell(row, ani)?.toUpperCase() || null,
      solution:   cell(row, soli),
      difficulty: cell(row, difi),   // 'Easy' | 'Moderate' | 'Hard' | null
      context:    cell(row, cxi),    // shared passage / context, null when absent
      subtopicSlug: cell(row, ssi),  // notes subtopic slug, null when untagged
      conceptSlug:  cell(row, csi),  // notes concept slug, null when untagged
      questionId:   cell(row, qidi), // PYQ Vault question id, null when absent
    })
  }

  if (!tags.length) throw new Error('No valid rows found in tags file')
  tags.sort((a, b) => a.q - b.q)
  return tags
}

// ============================================================
// PARSE STUDENTS EXCEL
// Reads the LWS student list exported from EIS.
// Row 0 is a title row; row 1 is headers; rows 2+ are data.
//
// Returns an array of student objects ready for mergeStudents():
// { eis_reg_no, canonical_name, gender, dob, mobile, email,
//   batches, coming_status, account_status, registration_date, quit_date }
// ============================================================
export async function parseStudentsExcel(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1 })

  if (raw.length < 3) throw new Error('Student Excel file appears empty')

  // Row 1 (index 1) is headers; row 0 is the title
  const headers = raw[1].map(h => String(h || '').trim())
  const idx = label => headers.findIndex(h => h === label)

  const cols = {
    eisRegNo:      idx('RegistrationNo.'),
    name:          idx('Name'),
    gender:        idx('Gender'),
    dob:           idx('DOB'),
    mobile:        idx('Mobile No'),
    email:         idx('Email'),
    batch:         idx('Batch'),
    branch:        idx('Branch'),
    comingStatus:  idx('Coming Status'),
    accountStatus: idx('Account Status'),
    regDate:       idx('RegistrationDate'),
    quitDate:      idx('Quit Date'),
    guardianMobile: idx('Guardian No.'),
  }

  if (cols.name < 0)     throw new Error('Could not find "Name" column in student Excel')
  if (cols.eisRegNo < 0) throw new Error('Could not find "RegistrationNo." column in student Excel')

  const rows = []
  for (let r = 2; r < raw.length; r++) {
    const row = raw[r]
    if (!row) continue
    const name = cols.name >= 0 ? String(row[cols.name] || '').trim() : ''
    if (!name) continue

    rows.push({
      eis_reg_no:        String(row[cols.eisRegNo] || '').trim(),
      canonical_name:    name,
      gender:            cols.gender        >= 0 ? String(row[cols.gender]        || '').trim() : '',
      dob:               parseStudentDate(row[cols.dob]),
      mobile:            cols.mobile        >= 0 ? String(row[cols.mobile]        || '').trim() : '',
      email:             cols.email         >= 0 ? String(row[cols.email]         || '').trim() : '',
      batches:           parseBatchCell(row[cols.batch]),
      branch:            cols.branch        >= 0 ? String(row[cols.branch]        || '').trim() : '',
      coming_status:     cols.comingStatus   >= 0 ? String(row[cols.comingStatus]   || '').trim() : '',
      account_status:    cols.accountStatus  >= 0 ? String(row[cols.accountStatus]  || '').trim() : '',
      registration_date: parseStudentDate(row[cols.regDate]),
      quit_date:         parseStudentDate(row[cols.quitDate]),
      guardian_mobile:   cols.guardianMobile >= 0 ? String(row[cols.guardianMobile] || '').trim() : '',
    })
  }

  if (!rows.length) throw new Error('No valid student rows found in file')
  return rows
}

// ── Helpers (also exported for testing) ─────────────────────

/** DD/MM/YYYY → YYYY-MM-DD. Returns null for empty/unrecognised values. */
export function parseStudentDate(val) {
  if (val === null || val === undefined || val === '') return null
  const s = String(val).trim()
  if (!s) return null
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return s   // already ISO or unknown — pass through
}

/** Wrap a single batch string in an array; return [] for blank. */
function parseBatchCell(val) {
  if (val === null || val === undefined || val === '') return []
  const s = String(val).trim()
  return s ? [s] : []
}

// ============================================================
// PARSE ATTENDANCE EXCEL
// LWS/EISM attendance export format:
//   Row 0: title, Row 1: headers, Row 2+: student data
// Date columns have DD-MM-YYYY headers; values are P, A, or -
// Returns: { students: [{ name, mobile, dates: { 'YYYY-MM-DD': 'P'|'A' } }] }
// ============================================================
export async function parseAttendanceExcel(file) {
  const buf = await file.arrayBuffer()
  const wb  = XLSX.read(buf, { type: 'array' })
  const ws  = wb.Sheets[wb.SheetNames[0]]
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1 })

  if (raw.length < 3) throw new Error('Attendance file appears empty')

  const headers = raw[1].map(h => String(h || '').trim())
  const nameIdx   = headers.findIndex(h => h === 'Student Name')
  const mobileIdx = headers.findIndex(h => h === 'Mobile No.')

  if (nameIdx < 0) throw new Error('Cannot find "Student Name" column in attendance file')

  // Identify date columns: headers matching DD-MM-YYYY
  const dateColPattern = /^(\d{2})-(\d{2})-(\d{4})$/
  const dateCols = headers
    .map((h, i) => {
      const m = h.match(dateColPattern)
      if (!m) return null
      return { colIdx: i, isoDate: `${m[3]}-${m[2]}-${m[1]}` }
    })
    .filter(Boolean)

  const students = []
  for (let r = 2; r < raw.length; r++) {
    const row  = raw[r]
    if (!row) continue
    const name = String(row[nameIdx] || '').trim()
    if (!name) continue

    const mobile = mobileIdx >= 0 ? String(row[mobileIdx] || '').trim() : ''
    const dates  = {}
    for (const { colIdx, isoDate } of dateCols) {
      const val = String(row[colIdx] || '').trim()
      if (val === 'P' || val === 'A') dates[isoDate] = val
    }
    students.push({ name, mobile, dates })
  }

  return { students }
}

// ============================================================
// PARSE PUNCH MONITOR EXPORT (EIS, one day)
// Row 0: "Punch_Monitor_list_23 Oct 2026", Row 1: headers, Row 2+: students,
// then footer lines. Interpretation lives in src/lib/punchReport.js.
// ============================================================
export async function parsePunchReportExcel(file) {
  const buf = await file.arrayBuffer()
  const wb  = XLSX.read(buf, { type: 'array' })
  const ws  = wb.Sheets[wb.SheetNames[0]]
  return parsePunchSheet(XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' }))
}

// ── Helper ───────────────────────────────────────────────────
function cell(row, idx) {
  if (idx < 0 || row[idx] === undefined || row[idx] === null || row[idx] === '') return null
  return String(row[idx]).trim()
}

// ============================================================
// PARSE TEACHER FEEDBACK (Google Form responses export — XLSX or CSV)
// Returns the raw matrix (array of arrays): matrix[0] = header, matrix[1..] = data.
// The wide per-teacher block structure is interpreted by src/lib/teacherFeedback.js
// (reshapeFeedbackMatrix), since the teacher identity lives in the form's section
// titles and must be mapped at import time.
// ============================================================
export async function parseFeedbackExcel(file) {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { type: 'array' })
  const ws = wb.Sheets[wb.SheetNames[0]]
  return XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false, defval: '' })
}
