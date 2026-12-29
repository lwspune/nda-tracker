import { describe, it, expect } from 'vitest'
import { examOriginLabel } from '../examOrigin'

// The tag on each Exams page card says how the test was marked (2026-12-29).
// Parents' reports go by examFormat instead.
describe('examOriginLabel', () => {
  it('names a PYQ Vault-checked written test by its id', () => {
    expect(examOriginLabel({ id: 'exam_wt_17', questions: [], source: 'admin' })).toBe('PYQ Vault check')
  })
  it("names a teacher's own quiz a Written Quiz", () => {
    expect(examOriginLabel({ id: 'wq_1', questions: [], source: 'teacher' })).toBe('Written Quiz')
  })
  it('names a paper pushed from PYQ Vault', () => {
    expect(examOriginLabel({ id: 'exam_vault_9', questions: [{}], source: 'admin' })).toBe('From PYQ Vault')
  })
  it('names sheets read by the scanner', () => {
    expect(examOriginLabel({ id: 'exam_1', questions: [{}], gradedBy: 'scanner' })).toBe('Scanned sheets')
  })
  it('names an OMR result with questions Evalbee', () => {
    expect(examOriginLabel({ id: 'exam_1', questions: [{}], gradedBy: 'evalbee' })).toBe('Evalbee')
  })
  it('names a totals-only result typed marks', () => {
    expect(examOriginLabel({ id: 'exam_1', questions: [] })).toBe('Typed marks')
    expect(examOriginLabel({ id: 'exam_ut2_x' })).toBe('Typed marks')
  })
})
