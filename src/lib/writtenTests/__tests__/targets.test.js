import { describe, it, expect } from 'vitest'
import { teacherWrittenTargets } from '../targets'

const cls = mappingId => ({ type: 'class', mappingId })
const timetables = [
  { batchName: 'NDA A', grid: { Mon: { p1: cls('m-maths') } } },
  { batchName: 'NDA B', grid: { Tue: { p2: cls('m-maths') } } },
]
const batches = ['NDA A', 'NDA B', 'HSC 12']
const keys = list => list.map(t => t.key)

describe('teacherWrittenTargets', () => {
  it('offers the timetabled batches of a subject the grid places', () => {
    const mappings = [{ id: 'm-maths', subject: 'Maths', teacherId: 't1' }]
    expect(keys(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches })))
      .toEqual(['Maths|NDA A', 'Maths|NDA B'])
  })

  // Geography is linked to a teacher but no batch has a Geography period (12-29).
  it('offers every batch for a linked subject with no period anywhere', () => {
    const mappings = [{ id: 'm-geo', subject: 'Geography', teacherId: 't1' }]
    expect(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches }))
      .toEqual([
        { key: 'Geography|HSC 12', subject: 'Geography', batchName: 'HSC 12' },
        { key: 'Geography|NDA A', subject: 'Geography', batchName: 'NDA A' },
        { key: 'Geography|NDA B', subject: 'Geography', batchName: 'NDA B' },
      ])
  })

  it('keeps a timetabled subject to its own batches while an untimetabled one gets all', () => {
    const mappings = [
      { id: 'm-maths', subject: 'Maths', teacherId: 't1' },
      { id: 'm-geo', subject: 'Geography', teacherId: 't1' },
    ]
    expect(keys(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches })))
      .toEqual(['Geography|HSC 12', 'Geography|NDA A', 'Maths|NDA A', 'Geography|NDA B', 'Maths|NDA B'])
  })

  it('treats the same subject in two mappings as one, whatever its case or spaces', () => {
    const mappings = [
      { id: 'm-maths', subject: 'Maths', teacherId: 't1' },
      { id: 'm-maths-2', subject: ' maths ', teacherId: 't1' },
      { id: 'm-geo-1', subject: 'Geography', teacherId: 't1' },
      { id: 'm-geo-2', subject: 'geography', teacherId: 't1' },
    ]
    const got = keys(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches }))
    expect(got.filter(k => k.toLowerCase().startsWith('maths|'))).toEqual(['Maths|NDA A', 'Maths|NDA B'])
    expect(got.filter(k => k.toLowerCase().startsWith('geography|'))).toHaveLength(3)
  })

  it("ignores other teachers' mappings and blank subjects", () => {
    const mappings = [
      { id: 'm-geo', subject: 'Geography', teacherId: 't2' },
      { id: 'm-blank', subject: '  ', teacherId: 't1' },
    ]
    expect(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches })).toEqual([])
  })

  it('offers nothing without a teacher, and no extra batches when there are none', () => {
    const mappings = [{ id: 'm-geo', subject: 'Geography', teacherId: 't1' }]
    expect(teacherWrittenTargets({ teacherId: null, timetables, mappings, batches })).toEqual([])
    expect(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches: [] })).toEqual([])
    expect(teacherWrittenTargets({ teacherId: 't1', timetables, mappings, batches: ['NDA A', 'NDA A', ''] }))
      .toEqual([{ key: 'Geography|NDA A', subject: 'Geography', batchName: 'NDA A' }])
  })
})
