import { describe, it, expect } from 'vitest'
import { GRADED_KEEP_DAYS, UNGRADED_KEEP_DAYS, ABANDONED_DAYS, purgeCutoffs, pagesRemovedNote } from '../retention'

const NOW = Date.parse('2026-12-27T00:00:00Z')
const daysAgo = n => new Date(NOW - n * 86_400_000).toISOString()

describe('homework page retention', () => {
  it('keeps a graded hand-in 600 days, and only a rejected or replaced one 30', () => {
    expect(GRADED_KEEP_DAYS).toBe(600)
    expect(UNGRADED_KEEP_DAYS).toBe(30)
    expect(ABANDONED_DAYS).toBe(2)
  })

  it('turns the days into cutoffs from now', () => {
    expect(purgeCutoffs(NOW)).toEqual({
      graded: daysAgo(600),
      rejected: daysAgo(30),
      replaced: daysAgo(30),
      abandoned: daysAgo(2),
    })
  })

  it('tells the student how long the pages were kept, from the same number', () => {
    expect(pagesRemovedNote()).toBe('Your marked pages were removed 600 days after grading. The marks and comments above are kept.')
  })
})
