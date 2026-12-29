import { describe, it, expect } from 'vitest'
import { buildTestList } from '../testList'

const ex = (id, date, over = {}) => ({ id, name: id, date, subject: 'Maths', questions: [], students: [], ...over })
const graded = [{ round: 1, status: 'graded', regradeReason: null, gradedAt: '2026-12-28T09:00:00Z' }]
const waiting = [{ round: 1, status: 'waiting', regradeReason: null, gradedAt: null }]
const wt = (id, date, over = {}) => ({ id, name: id, date, subject: 'Physics', batch: 'NDA A', status: 'open', rounds: graded, ...over })
const newest = (a, b) => b.date.localeCompare(a.date)

describe('buildTestList (one list of every test, 2026-12-29)', () => {
  it('puts a written test with no results yet in the list, and the one waiting on the school first', () => {
    const { items } = buildTestList({
      exams: [ex('exam_a', '2026-12-25'), ex('exam_b', '2026-12-10')],
      tests: [wt('wt_1', '2026-12-01'), wt('wt_2', '2026-12-20', { rounds: waiting })],
      compare: newest,
    })
    expect(items.map(i => i.key)).toEqual(['wt_1', 'exam_a', 'wt_2', 'exam_b'])
    expect(items[0]).toMatchObject({ exam: null, stage: 'needs' })
    expect(items[2]).toMatchObject({ exam: null, stage: 'vault' })
  })

  it('shows a published test once: as its exam, carrying the test', () => {
    const t = wt('wt_5', '2026-12-18', { status: 'approved', publishedAt: '2026-12-28T10:00:00Z' })
    const { items } = buildTestList({ exams: [ex('exam_wt_5', '2026-12-18')], tests: [t], compare: newest })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ key: 'exam_wt_5', test: t, stage: 'done' })
  })

  it('keeps a published test with late sheets at the top, still as one card', () => {
    const t = wt('wt_5', '2026-12-01', {
      status: 'approved', publishedAt: '2026-12-28T10:00:00Z',
      rounds: [...graded, { round: 2, status: 'graded', regradeReason: null, gradedAt: '2026-12-29T09:00:00Z' }],
    })
    const { items } = buildTestList({ exams: [ex('exam_x', '2026-12-25'), ex('exam_wt_5', '2026-12-01')], tests: [t], compare: newest })
    expect(items.map(i => [i.key, i.stage])).toEqual([['exam_wt_5', 'needs'], ['exam_x', 'done']])
  })

  it('counts and filters by who has to act', () => {
    const args = {
      exams: [ex('exam_a', '2026-12-25')],
      tests: [wt('wt_1', '2026-12-01'), wt('wt_2', '2026-12-20', { rounds: waiting }), wt('wt_3', '2026-12-21', { status: 'uploading', rounds: [] })],
      compare: newest,
    }
    expect(buildTestList(args).counts).toEqual({ needs: 2, vault: 1 })
    expect(buildTestList({ ...args, filter: 'needs' }).items.map(i => i.key)).toEqual(['wt_3', 'wt_1'])
    expect(buildTestList({ ...args, filter: 'vault' }).items.map(i => i.key)).toEqual(['wt_2'])
  })
})
