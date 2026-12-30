import { describe, it, expect } from 'vitest'
import { teacherOptions, teacherLabel, checkAssign, sameEmail } from '../assign'

// Assigning a written test to a teacher (2026-12-29). The test's teacher is
// the `created_by` email: it decides whose day page shows the test and who may
// review and publish it.

const teachers = [
  { id: 't1', name: 'Akash Rathod Sir', email: 'akash2rathod2@gmail.com' },
  { id: 't2', name: 'Akash Singh Sir', email: 'AkashSingh@Gmail.com ' },
  { id: 't3', name: 'Bina Madam', email: 'bina@x.in' },
  { id: 't4', name: 'No Email Sir' },
]
const mappings = [
  { id: 'm1', teacherId: 't1', subject: 'Geography' },
  { id: 'm2', teacherId: 't3', subject: 'Geography' },
  { id: 'm3', teacherId: 't2', subject: 'Maths' },
]
const timetables = [
  { batchName: 'NDA A', grid: { mon: { p1: { type: 'class', mappingId: 'm1' }, p2: { type: 'class', mappingId: 'm3' } } } },
  { batchName: 'NDA B', grid: { mon: { p1: { type: 'class', mappingId: 'm2' } } } },
]
const test = { id: 'wt_1', subject: 'Geography', batch: 'NDA A', status: 'open', createdBy: 'office@x.in' }

describe('teacherOptions', () => {
  it('lists the teachers of that subject in that batch first, then the rest, by name', () => {
    const o = teacherOptions({ test, teachers, timetables, mappings })
    expect(o.teaching.map(t => t.name)).toEqual(['Akash Rathod Sir'])
    expect(o.others.map(t => t.name)).toEqual(['Akash Singh Sir', 'Bina Madam'])
  })

  it('counts a teacher of any of the batches when several wrote the test', () => {
    const o = teacherOptions({ test: { ...test, batch: 'NDA A, NDA B' }, teachers, timetables, mappings })
    expect(o.teaching.map(t => t.name)).toEqual(['Akash Rathod Sir', 'Bina Madam'])
    expect(o.firstLabel).toBe('Teaches Geography to NDA A or NDA B')
  })

  it('leaves out a teacher with no email, and trims and lowercases the email', () => {
    const o = teacherOptions({ test, teachers, timetables, mappings })
    const all = [...o.teaching, ...o.others]
    expect(all.find(t => t.name === 'No Email Sir')).toBeUndefined()
    expect(all.find(t => t.name === 'Akash Singh Sir').email).toBe('akashsingh@gmail.com')
  })

  it('says the first group is that batch', () => {
    expect(teacherOptions({ test, teachers, timetables, mappings }).firstLabel).toBe('Teaches Geography to NDA A')
  })

  it("falls back to the subject's teachers in any batch when nobody teaches it in this one", () => {
    // Geography is on Akash's and Bina's lists, but no Geography period sits in NDA C's week.
    const o = teacherOptions({ test: { ...test, batch: 'NDA C' }, teachers, timetables, mappings })
    expect(o.teaching.map(t => t.name)).toEqual(['Akash Rathod Sir', 'Bina Madam'])
    expect(o.firstLabel).toBe('Teaches Geography')
    expect(o.others.map(t => t.name)).toEqual(['Akash Singh Sir'])
  })

  it('copes with no timetable at all: everyone is in the rest', () => {
    const o = teacherOptions({ test, teachers, timetables: null, mappings: null })
    expect(o.teaching).toEqual([])
    expect(o.others).toHaveLength(3)
  })
})

describe('teacherLabel', () => {
  it("names the teacher whose email it is, whatever the case", () => {
    expect(teacherLabel('AKASH2RATHOD2@gmail.com', teachers)).toBe('Akash Rathod Sir')
  })
  it('falls back to the email, and to nothing for no email', () => {
    expect(teacherLabel('office@x.in', teachers)).toBe('office@x.in')
    expect(teacherLabel(null, teachers)).toBe('')
  })
})

describe('checkAssign', () => {
  it('accepts a test still uploading or open', () => {
    expect(checkAssign(test, 'bina@x.in')).toBe('')
    expect(checkAssign({ ...test, status: 'uploading' }, 'bina@x.in')).toBe('')
  })
  it('refuses a published test, a blank pick and the same teacher', () => {
    expect(checkAssign({ ...test, status: 'approved' }, 'bina@x.in')).toMatch(/published/i)
    expect(checkAssign(test, '  ')).toMatch(/pick a teacher/i)
    expect(checkAssign(test, 'Office@X.in')).toMatch(/already/i)
  })
})

describe('sameEmail', () => {
  it('ignores case and spaces, and never matches a blank', () => {
    expect(sameEmail(' A@x.in', 'a@X.IN')).toBe(true)
    expect(sameEmail('', '')).toBe(false)
    expect(sameEmail(null, undefined)).toBe(false)
  })
})
