// Import the LWS Pune 11th + 12th school exam marks (2026-27) as offline exams:
// Unit Tests 1 and 2, the Mid Term (First Term Exam) and the Prelims.
//
// Usage:
//   SUPABASE_SERVICE_ROLE_KEY=<key> node migrate_lws_school_exams.js --file <path> [--dry-run] [--only=<exam id,…>]
//
// --file <path>  "11th and 12th Exams Marksheet" exported as .xlsx (Drive id
//                1p7pdMBIMt5LmJArxo0Mxq4pB2Dm2ih4hnQQM3rH5UEc). Always a fresh
//                export: the sheet is still being filled in.
//
// Dates come from the printed LWS timetables. Papers still blank on the sheet sit
// in `noExamColumns`, and a full run refuses once one holds marks: move it into
// `papers` with its date (noted beside it) and run again.
//
// The read, plan, report and write live in `scripts/schoolExamImport.js`
// (writes exams + results only, never sends; idempotent).

import { runSchoolExamImport } from './scripts/schoolExamImport.js'

const fileFlag = process.argv.indexOf('--file')
const WORKBOOK = fileFlag !== -1 ? process.argv[fileFlag + 1] : null
if (!WORKBOOK) {
  console.error('Error: --file <path to the exported .xlsx> is required.')
  process.exit(1)
}

const LAYOUT = { nameHeader: 'NAME', firstSubjectCol: 2 }
const C11 = { cls: '11th', batch: 'LWS_NDA_2Y_(26-28)_A', branch: 'LWS Pune', layout: LAYOUT }
const C12 = { cls: '12th', batch: 'LWS_NDA_2Y_(25-27)_A, LWS_NDA_2Y_(25-27)_B', branch: 'LWS Pune', layout: LAYOUT }

// The 12th tabs head this column with its max.
const ENGLISH_12 = 'English (Out of 80)'

const CLASSES = [
  {
    ...C11, examKey: 'lwsut1', examLabel: 'Unit Test 1', sheet: '11TH UNIT TEST 1', maxMarks: 25,
    papers: [
      { column: 'Physics',   subject: 'Physics',   date: '2026-08-10' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-08-10' },
      { column: 'Maths',     subject: 'Maths',     date: '2026-08-11' },
      { column: 'English',   subject: 'English',   date: '2026-08-11' },
      // Not on the announcement; the owner chose the next three days (2026-12-30).
      { column: 'Geography', subject: 'Geography', date: '2026-08-12' },
      { column: 'IT',        subject: 'IT',        date: '2026-08-13' },
      { column: 'Biology',   subject: 'Biology',   date: '2026-08-14' },
    ],
  },
  {
    ...C11, examKey: 'lwsut2', examLabel: 'Unit Test 2', sheet: '11TH UNIT TEST 2', maxMarks: 25,
    papers: [
      { column: 'English',   subject: 'English',   date: '2026-12-21' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-12-23' },
      { column: 'Maths',     subject: 'Maths',     date: '2026-12-24' },
      { column: 'IT',        subject: 'IT',        date: '2026-12-26' },
    ],
    noExamColumns: {
      Physics:   'marks not entered yet (sat 2026-12-22)',
      Geography: 'marks not entered yet (sat 2026-12-26)',
      Biology:   'marks not entered yet (sat 2026-12-26)',
    },
  },
  {
    ...C11, examKey: 'lwsmid', examLabel: 'Mid Term', sheet: '11TH MID TERM EXAM', maxMarks: 50,
    papers: [
      { column: 'English',   subject: 'English',   date: '2026-10-15' },
      { column: 'Physics',   subject: 'Physics',   date: '2026-10-16' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-10-17' },
      { column: 'Maths',     subject: 'Maths',     date: '2026-10-19' },
      { column: 'IT',        subject: 'IT',        date: '2026-10-21' },
      // Printed for 20 Oct, moved to the 22nd (Dussehra closure).
      { column: 'Geography', subject: 'Geography', date: '2026-10-22' },
      // Not on the timetable; Geography's date, as Unit Test 2 pairs the two.
      { column: 'Biology',   subject: 'Biology',   date: '2026-10-22' },
    ],
    leaveOut: { 'Ajay Atul Pawar': 'not in the tracker; owner said ignore (2026-12-30)' },
  },
  {
    ...C12, examKey: 'lwsmid', examLabel: 'Mid Term', sheet: '12TH MID TERM EXAM', maxMarks: 50,
    papers: [
      // The timetable prints 50, but marks run to 73: the sheet's 80 is right.
      { column: ENGLISH_12,  label: 'English', subject: 'English', date: '2026-10-15', maxMarks: 80 },
      { column: 'Physics',   subject: 'Physics',   date: '2026-10-16' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-10-17' },
      { column: 'Maths',     subject: 'Maths',     date: '2026-10-19' },
      // Printed for 20 Oct, when the institute was closed; the 11th's new date.
      { column: 'Geography', subject: 'Geography', date: '2026-10-22' },
    ],
  },
  {
    ...C12, examKey: 'lwsprelim1', examLabel: 'Prelim 1', sheet: '12TH PRELIM 1 EXAM', maxMarks: 70,
    papers: [
      { column: 'Physics',   subject: 'Physics',   date: '2026-12-16' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-12-17' },
      // 80 on the timetable; the tab title's 70 is for Physics and Chemistry.
      { column: 'Maths',     subject: 'Maths',     date: '2026-12-18', maxMarks: 80 },
    ],
    noExamColumns: {
      [ENGLISH_12]: 'marks not entered yet (sat 2026-12-15, out of 80)',
      Geography:    'not on the Prelim 1 timetable',
    },
  },
  {
    ...C12, examKey: 'lwsprelim2', examLabel: 'Prelim 2', sheet: '12TH PRELIM 2 EXAM', maxMarks: 70,
    papers: [
      { column: 'Physics',   subject: 'Physics',   date: '2026-12-22' },
      { column: 'Chemistry', subject: 'Chemistry', date: '2026-12-23' },
    ],
    noExamColumns: {
      Geography:    'marks not entered yet (sat 2026-12-21, out of 80)',
      Maths:        'marks not entered yet (sat 2026-12-24, out of 80)',
      [ENGLISH_12]: 'not on the Prelim 2 timetable',
    },
  },
  {
    // The timetable prints October, but its weekdays only fit December.
    ...C12, examKey: 'lwsprelim3', examLabel: 'Prelim 3', sheet: '12TH PRELIM 3 EXAM', maxMarks: 70,
    papers: [],
    noExamColumns: {
      Physics:      'marks not entered yet (2026-12-28)',
      Chemistry:    'marks not entered yet (2026-12-29)',
      Maths:        'marks not entered yet (2026-12-30, out of 80)',
      [ENGLISH_12]: 'not on the Prelim 3 timetable',
      Geography:    'not on the Prelim 3 timetable',
    },
  },
]

// Sheet misspellings; kept here rather than written to `students.name_variants`.
const NAME_ALIASES = {
  'Atharv Ingle':       'Atharva Satish Ingle',
  'Pratiksha Kesulkar': 'Pratiksha Kerulkar',
}

runSchoolExamImport({ workbook: WORKBOOK, classes: CLASSES, aliases: NAME_ALIASES })
  .catch(e => { console.error(e); process.exit(1) })
