import { describe, it, expect } from 'vitest'
import { writtenTestStatus } from '../statusLabel'

const r = (round, status, extra = {}) => ({ round, status, regradeReason: null, gradedAt: null, ...extra })

describe('writtenTestStatus (graded in parts)', () => {
  it('reads the upload, PYQ Vault and review stages from the rounds', () => {
    expect(writtenTestStatus({ status: 'uploading', rounds: [] }).label).toBe('Upload not finished')
    expect(writtenTestStatus({ status: 'open', rounds: [r(1, 'graded', { gradedAt: 'x' }), r(2, 'waiting')] }).label).toBe('With PYQ Vault')
    expect(writtenTestStatus({ status: 'open', rounds: [r(1, 'pulled', { regradeReason: 'Q4' })] }).label).toBe('Sent back to PYQ Vault')
    expect(writtenTestStatus({ status: 'open', rounds: [r(1, 'graded', { gradedAt: 'x' })] })).toEqual({ label: 'Graded: review, then publish', tone: 'amber', stage: 'needs' })
  })

  it('after publishing: recorded or not, and late sheets graded since', () => {
    const t = { status: 'approved', publishedAt: '2026-12-28T10:00:00Z', rounds: [r(1, 'graded', { gradedAt: '2026-12-28T09:00:00Z' })] }
    expect(writtenTestStatus(t, { hasExam: true })).toEqual({ label: 'Published: results recorded', tone: 'green', stage: 'done' })
    expect(writtenTestStatus(t).label).toBe('Published: results not recorded yet')
    const late = { ...t, rounds: [...t.rounds, r(2, 'graded', { gradedAt: '2026-12-29T09:00:00Z' })] }
    expect(writtenTestStatus(late, { hasExam: true }).label).toBe('Late sheets graded: review, then publish again')
  })

  // The Exams list (2026-12-29) groups tests by who has to act next.
  it('says whose move it is: the school, PYQ Vault, or nobody', () => {
    const stage = (t, o) => writtenTestStatus(t, o).stage
    expect(stage({ status: 'uploading', rounds: [] })).toBe('needs')
    expect(stage({ status: 'open', rounds: [r(1, 'waiting')] })).toBe('vault')
    expect(stage({ status: 'open', rounds: [r(1, 'pulled', { regradeReason: 'Q4' })] })).toBe('vault')
    expect(stage({ status: 'open', rounds: [r(1, 'graded', { gradedAt: 'x' })] })).toBe('needs')
    const pub = { status: 'approved', publishedAt: '2026-12-28T10:00:00Z', rounds: [r(1, 'graded', { gradedAt: '2026-12-28T09:00:00Z' })] }
    expect(stage(pub, { hasExam: true })).toBe('done')
    expect(stage(pub)).toBe('needs')
    expect(stage({ ...pub, rounds: [...pub.rounds, r(2, 'graded', { gradedAt: '2026-12-29T09:00:00Z' })] }, { hasExam: true })).toBe('needs')
  })
})

describe('writtenTestStatus with a Google Drive link', () => {
  const t = { status: 'uploading', rounds: [], driveLink: 'https://drive.google.com/drive/folders/x', drivePulledAt: null }
  it("is PYQ Vault's move once the link is sent", () => {
    expect(writtenTestStatus(t)).toEqual({ label: 'Drive link sent to PYQ Vault', tone: 'neutral', stage: 'vault' })
    expect(writtenTestStatus({ ...t, drivePulledAt: 'x' })).toEqual({ label: 'PYQ Vault is sorting the photos', tone: 'neutral', stage: 'vault' })
  })
  it('gives way to the rounds once sheets are sent', () => {
    expect(writtenTestStatus({ ...t, status: 'open', rounds: [r(1, 'graded', { gradedAt: 'x' })] }).stage).toBe('needs')
  })
})
