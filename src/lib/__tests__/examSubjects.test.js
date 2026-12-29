import { describe, it, expect } from 'vitest'
import { EXAM_SUBJECTS, SCHOOL_SUBJECTS, subjectFromName } from '../examSubjects'
import { SUBJECTS } from '../ndaFreq'

// An exam's subject (2026-12-29). Every form used to start on "Maths" and the
// Excel upload's name guess knew only GAT and Maths, so a Chemistry mock or a
// Science unit test was silently saved as Maths. The name now decides when it
// says one subject; otherwise the form asks.

describe('EXAM_SUBJECTS', () => {
  it('offers every NDA subject, then the school ones, with Others last', () => {
    expect(SCHOOL_SUBJECTS).toEqual(['Science', 'Social Science', 'Marathi', 'Hindi', 'Sanskrit', 'IT'])
    for (const s of SUBJECTS) expect(EXAM_SUBJECTS).toContain(s)
    for (const s of SCHOOL_SUBJECTS) expect(EXAM_SUBJECTS).toContain(s)
    expect(EXAM_SUBJECTS.at(-1)).toBe('Others')
    expect(new Set(EXAM_SUBJECTS).size).toBe(EXAM_SUBJECTS.length)
  })

  it('leaves the NDA list itself alone (it drives the chapter tables)', () => {
    expect(SUBJECTS).not.toContain('Science')
  })
})

describe('subjectFromName', () => {
  // Real names from the tracker, 2026-12-29.
  it.each([
    ['Chem : Chemical Kinetics', 'Chemistry'],
    ['Chem Mock CM1', 'Chemistry'],
    ['Chem-Chemical Bonding MPT', 'Chemistry'],
    ['Unit Test 2  Chemistry Karna Batch', 'Chemistry'],
    ['Physics - Motion', 'Physics'],
    ['Geography - Pressure Belt', 'Geography'],
    ['Unit Test 2 .Geography  Arjuna Batch', 'Geography'],
    ['Physical Geography Final Dance Test 1', 'Geography'],
    ['Unit test 2   Science 1', 'Science'],
    ['Unit test 2  science', 'Science'],
    ['Unit Test 2  marathi', 'Marathi'],
    ['Unit Test 2 Hindi', 'Hindi'],
    ['Unit test 2 IT Karna Batch', 'IT'],
    ['unit test 2  IT Arjuna Batch', 'IT'],
    ['Unit Test 2 History 9 th class', 'History'],
    ['English Practice Test', 'English'],
    ['NDA Maths Mock 2', 'Maths'],
    ['NDA Math Quiz', 'Maths'],
    ['Unit test 2   maths 2', 'Maths'],
    ['GAT Mock 1', 'GAT'],
    ['NDA GAT 2', 'GAT'],
    ['Social Science Unit Test', 'Social Science'],
    ['Political Science test', 'Polity'],
    ['Sanskrit test', 'Sanskrit'],
    ['Biology Cell test', 'Biology'],
    ['Economics MCQ', 'Economics'],
  ])('%s -> %s', (name, subject) => {
    expect(subjectFromName(name)).toBe(subject)
  })

  it('says nothing when the name names no subject', () => {
    expect(subjectFromName('Rotational motion')).toBe('')
    expect(subjectFromName('Format Test 1')).toBe('')
    expect(subjectFromName('')).toBe('')
    expect(subjectFromName(null)).toBe('')
    expect(subjectFromName(undefined)).toBe('')
  })

  it('says nothing when the name names two subjects', () => {
    expect(subjectFromName("English + Math's Test")).toBe('')
    expect(subjectFromName('Physics and Chemistry combined')).toBe('')
  })

  it('does not read "it" in ordinary words as IT', () => {
    expect(subjectFromName('Unit test on limits')).toBe('')
    expect(subjectFromName('Writing it out')).toBe('')
  })

  it('never returns a number picked out of the name', () => {
    expect(subjectFromName('NDA Maths Mock 5')).toBe('Maths')
  })
})
