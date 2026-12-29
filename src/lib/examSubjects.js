import { SUBJECTS } from './ndaFreq'

// An exam's subject (2026-12-29). PURE.
//
// The exam forms offer the NDA subjects plus the school ones the APJ classes
// test. SUBJECTS itself stays the NDA list: it drives the chapter frequency
// tables and question tags, where a school subject means nothing.
//
// Every form used to start on "Maths" and the Excel upload's name guess knew
// only GAT and Maths, so five Chemistry mocks and three Science unit tests were
// saved as Maths (19 exams corrected by hand on 2026-12-29). The name now picks
// the subject when it names exactly one; otherwise the form asks.

export const SCHOOL_SUBJECTS = ['Science', 'Social Science', 'Marathi', 'Hindi', 'Sanskrit', 'IT']

export const EXAM_SUBJECTS = [
  ...SUBJECTS.filter(s => s !== 'Others'),
  ...SCHOOL_SUBJECTS,
  'Others',
]

// Checked in this order. Each test sees the name with the phrases of earlier
// subjects removed, so "Social Science" and "Political Science" are not also
// read as Science, and "Physical Geography" is not read as Physics.
const RULES = [
  ['Social Science', /\bsocial\s+science\b|\bs\.\s?st\.?\b|\bsst\b/gi],
  ['Polity',         /\bpolitical\s+science\b|\bpolity\b|\bcivics\b/gi],
  ['Geography',      /\bphysical\s+geography\b|\bgeog\w*|\bgeo\b/gi],
  ['Science',        /\bscience\b/gi],
  ['GAT',            /\bgat\b/gi],
  ['Maths',          /\bmaths?\b|\bmath's\b|\bmathematics\b/gi],
  ['English',        /\benglish\b/gi],
  ['Physics',        /\bphysics\b|\bphy\b/gi],
  ['Chemistry',      /\bchem\w*/gi],
  ['Biology',        /\bbio\w*/gi],
  ['History',        /\bhistory\b|\bhist\b/gi],
  ['Economics',      /\becon\w*|\beco\b/gi],
  ['Marathi',        /\bmarathi\b/gi],
  ['Hindi',          /\bhindi\b/gi],
  ['Sanskrit',       /\bsanskrit\b/gi],
  // Capitals only, so "it" in ordinary words is never read as IT.
  ['IT',             /\bIT\b|\binformation\s+technology\b/g],
]

/** The one subject an exam's name names, or '' (none, or more than one). */
export function subjectFromName(name) {
  let rest = String(name ?? '')
  const found = new Set()
  for (const [subject, re] of RULES) {
    if (re.test(rest)) {
      found.add(subject)
      rest = rest.replace(re, ' ')
    }
    re.lastIndex = 0
  }
  return found.size === 1 ? [...found][0] : ''
}
