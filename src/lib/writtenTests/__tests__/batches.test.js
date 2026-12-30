import { describe, it, expect } from 'vitest'
import { joinBatches, commonSubjects, batchRoster, absentByBatch } from '../batches'

// One written test for several batches that wrote the same paper (owner, 2026-12-30).

const targets = [
  { subject: 'Physics', batchName: 'NDA A' }, { subject: 'Maths', batchName: 'NDA A' },
  { subject: 'Maths', batchName: 'NDA B' }, { subject: 'English', batchName: 'NDA C' },
]
const profiles = {
  Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] },
  Ravi: { name: 'Ravi', lwsId: 'L2', batches: ['NDA B', 'NDA A'] },
  Meena: { name: 'Meena', lwsId: 'L3', batches: ['NDA B', 'Hostel'] },
  Gone: { name: 'Gone', lwsId: 'L4', batches: ['NDA B'], accountStatus: 'Quit' },
}

describe('written tests for several batches', () => {
  it('stores the batches the way every exam does, in list order whatever the tap order', () => {
    expect(joinBatches(['NDA A', 'NDA B', 'NDA C'], ['NDA C', 'NDA A'])).toBe('NDA A, NDA C')
    expect(joinBatches(['NDA A'], ['NDA A'])).toBe('NDA A')
    expect(joinBatches(['NDA A'], [])).toBe('')
  })

  it('offers only the subjects taken in every picked batch', () => {
    expect(commonSubjects(targets, ['NDA A'])).toEqual(['Physics', 'Maths'])
    expect(commonSubjects(targets, ['NDA A', 'NDA B'])).toEqual(['Maths'])
    expect(commonSubjects(targets, ['NDA A', 'NDA C'])).toEqual([])
    expect(commonSubjects(targets, [])).toEqual([])
  })

  it("lists each student once, tagged with the test's batches they are in", () => {
    expect(batchRoster(profiles, 'NDA A, NDA B')).toEqual([
      { lwsId: 'L1', name: 'Asha', batches: ['NDA A'] },
      { lwsId: 'L3', name: 'Meena', batches: ['NDA B'] },
      { lwsId: 'L2', name: 'Ravi', batches: ['NDA A', 'NDA B'] },
    ])
    expect(batchRoster(profiles, '')).toEqual([])
  })

  it('counts the absent per batch, out of the batch', () => {
    expect(absentByBatch(profiles, 'NDA A, NDA B', ['Meena', 'Ravi'])).toEqual([
      { batch: 'NDA A', absent: 1, total: 2 }, { batch: 'NDA B', absent: 2, total: 2 },
    ])
  })

  it('has nothing to split for a one-batch test', () => {
    expect(absentByBatch(profiles, 'NDA A', ['Asha'])).toEqual([])
  })
})
