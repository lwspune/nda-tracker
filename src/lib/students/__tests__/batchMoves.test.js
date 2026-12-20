import { describe, it, expect } from 'vitest'
import { latestJoins, wasThereFor, movesToLog } from '../batchMoves'

describe('latestJoins — when a student joined each batch they moved into', () => {
  it('keeps the latest join per batch', () => {
    expect(latestJoins([
      { batch_name: 'B1', joined_on: '2026-09-01' },
      { batch_name: 'B1', joined_on: '2026-12-05' },
      { batch_name: 'B2', joined_on: '2026-10-10' },
    ])).toEqual({ B1: '2026-12-05', B2: '2026-10-10' })
  })

  it('gives an empty map for no rows, and skips rows without a batch or date', () => {
    expect(latestJoins(null)).toEqual({})
    expect(latestJoins([{ batch_name: '', joined_on: '2026-01-01' }, { batch_name: 'B', joined_on: null }])).toEqual({})
  })
})

describe('wasThereFor — was the student there to sit this paper?', () => {
  const exam = (date, batch = 'B1') => ({ date, batch })

  it('needs the paper to be tagged to one of their batches', () => {
    expect(wasThereFor(exam('2026-12-10', 'B9'), { batches: ['B1'] })).toBe(false)
    expect(wasThereFor(exam('2026-12-10', 'B9, B1'), { batches: ['B1'] })).toBe(true)
  })

  it('needs the paper dated on or after registration', () => {
    expect(wasThereFor(exam('2026-05-31'), { batches: ['B1'], regDate: '2026-06-01' })).toBe(false)
    expect(wasThereFor(exam('2026-06-01'), { batches: ['B1'], regDate: '2026-06-01' })).toBe(true)
  })

  it('needs the paper dated on or after the join, through any batch it is tagged to', () => {
    const who = { batches: ['B1', 'B2'], batchJoinedOn: { B1: '2026-12-05' } }
    expect(wasThereFor(exam('2026-12-04', 'B1'), who)).toBe(false)
    expect(wasThereFor(exam('2026-12-05', 'B1'), who)).toBe(true)
    expect(wasThereFor(exam('2026-12-04', 'B1, B2'), who)).toBe(true)
  })

  it('applies no date bound to an undated paper', () => {
    expect(wasThereFor(exam(''), { batches: ['B1'], regDate: '2026-06-01', batchJoinedOn: { B1: '2026-12-05' } })).toBe(true)
  })
})

describe('movesToLog — what a batch edit records as a move', () => {
  it('records each batch added to a student who already had one, with what they left', () => {
    expect(movesToLog(
      { branch: 'APJ', batches: ['APJ_A'] },
      { branch: 'LWS Pune', batches: ['LWS_A'] },
    )).toEqual([{ batch_name: 'LWS_A', left_batches: ['APJ_A'], from_branch: 'APJ', to_branch: 'LWS Pune' }])
  })

  it('records nothing for a first batch: registration already bounds their papers', () => {
    expect(movesToLog({ branch: 'APJ', batches: [] }, { branch: 'APJ', batches: ['APJ_A'] })).toEqual([])
  })

  it('records nothing when no batch was added', () => {
    expect(movesToLog({ branch: 'APJ', batches: ['A', 'B'] }, { branch: 'APJ', batches: ['A'] })).toEqual([])
    expect(movesToLog({ branch: 'APJ', batches: ['A'] }, { branch: 'LWS Pune', batches: ['A'] })).toEqual([])
  })

  it('records an added second batch with nothing left', () => {
    expect(movesToLog({ branch: 'APJ', batches: ['A'] }, { branch: 'APJ', batches: ['A', 'B'] }))
      .toEqual([{ batch_name: 'B', left_batches: [], from_branch: 'APJ', to_branch: 'APJ' }])
  })
})
