import { describe, it, expect } from 'vitest'
import { buildImportPayload, REQUIRED_EIS_BRANCHES } from '../importPayload'

// Shapes exactly as parseDueReport returns them.
const report = (kind, students, { reportDate = '2026-12-16', problems = [] } = {}) => ({
  kind,
  reportDate,
  students,
  problems,
  branches: [...new Set(students.map(s => s.branch))].sort(),
})
const st = (regNo, branch, instalments) => ({
  regNo, branch, instalments, amount: instalments.reduce((a, i) => a + i.amount, 0),
})

const OVERDUE = report('overdue', [
  st('100', 'LWS', [{ dueDate: '2026-11-01', amount: 5000 }]),
  st('200', 'APJSCH', [{ dueDate: '2026-10-05', amount: 10000 }, { dueDate: '2026-11-05', amount: 10000 }]),
])
const UPCOMING = report('upcoming', [
  st('100', 'LWS', [{ dueDate: '2027-01-01', amount: 5000 }]),
  st('300', 'APJSCH', [{ dueDate: '2026-12-31', amount: 7000 }]),
])
const TRACKER = [
  { lws_id: 'LWS-1', eis_reg_no: '100' },
  { lws_id: 'LWS-2', eis_reg_no: '200' },
  { lws_id: 'LWS-3', eis_reg_no: '300' },
  { lws_id: 'LWS-4', eis_reg_no: null },
]

describe('buildImportPayload', () => {
  it('needs both EIS branches, because one export filtered to a branch would wipe the other', () => {
    expect(REQUIRED_EIS_BRANCHES).toEqual(['APJSCH', 'LWS'])
  })

  it('joins every instalment from both reports to the tracker student by EIS number', () => {
    const p = buildImportPayload({ overdue: OVERDUE, upcoming: UPCOMING, students: TRACKER })
    expect(p.dues).toEqual([
      { lws_id: 'LWS-1', due_date: '2026-11-01', amount: 5000, eis_branch: 'LWS' },
      { lws_id: 'LWS-1', due_date: '2027-01-01', amount: 5000, eis_branch: 'LWS' },
      { lws_id: 'LWS-2', due_date: '2026-10-05', amount: 10000, eis_branch: 'APJSCH' },
      { lws_id: 'LWS-2', due_date: '2026-11-05', amount: 10000, eis_branch: 'APJSCH' },
      { lws_id: 'LWS-3', due_date: '2026-12-31', amount: 7000, eis_branch: 'APJSCH' },
    ])
    expect(p.report_date).toBe('2026-12-16')
    expect(p.branches).toEqual(['APJSCH', 'LWS'])
    expect(p.counts).toEqual({ students: 3, instalments: 5, amount: 37000, unmatched: 0 })
  })

  it('matches the EIS number ignoring surrounding space and letter case', () => {
    const p = buildImportPayload({
      overdue: report('overdue', [st(' ab12 ', 'LWS', [{ dueDate: '2026-11-01', amount: 1 }]), st('200', 'APJSCH', [{ dueDate: '2026-11-01', amount: 1 }])]),
      upcoming: UPCOMING,
      students: [...TRACKER, { lws_id: 'LWS-9', eis_reg_no: 'AB12' }],
    })
    expect(p.dues.some(d => d.lws_id === 'LWS-9')).toBe(true)
  })

  it('lists an EIS student the tracker does not hold instead of dropping them silently', () => {
    const p = buildImportPayload({
      overdue: report('overdue', [...OVERDUE.students, st('999', 'LWS', [{ dueDate: '2026-01-01', amount: 4000 }])]),
      upcoming: UPCOMING,
      students: TRACKER,
    })
    expect(p.unmatched).toEqual([{ reg_no: '999', eis_branch: 'LWS', amount: 4000, oldest_due: '2026-01-01' }])
    expect(p.dues.some(d => d.due_date === '2026-01-01')).toBe(false)
    expect(p.counts.unmatched).toBe(1)
  })

  it('merges an unmatched student who is in both reports into one entry', () => {
    const p = buildImportPayload({
      overdue: report('overdue', [...OVERDUE.students, st('999', 'LWS', [{ dueDate: '2026-01-01', amount: 4000 }])]),
      upcoming: report('upcoming', [...UPCOMING.students, st('999', 'LWS', [{ dueDate: '2027-02-01', amount: 1000 }])]),
      students: TRACKER,
    })
    expect(p.unmatched).toEqual([{ reg_no: '999', eis_branch: 'LWS', amount: 5000, oldest_due: '2026-01-01' }])
  })

  it('adds two instalments falling on the same day, keeping the outstanding total', () => {
    const p = buildImportPayload({
      overdue: OVERDUE,
      upcoming: report('upcoming', [st('300', 'APJSCH', [{ dueDate: '2026-12-31', amount: 7000 }, { dueDate: '2026-12-31', amount: 500 }]), st('100', 'LWS', [{ dueDate: '2027-01-01', amount: 5000 }])]),
      students: TRACKER,
    })
    expect(p.dues.filter(d => d.lws_id === 'LWS-3')).toEqual([
      { lws_id: 'LWS-3', due_date: '2026-12-31', amount: 7500, eis_branch: 'APJSCH' },
    ])
  })

  it('keeps one copy of an instalment both reports list, and says so', () => {
    const p = buildImportPayload({
      overdue: OVERDUE,
      upcoming: report('upcoming', [st('100', 'LWS', [{ dueDate: '2026-11-01', amount: 5000 }]), st('300', 'APJSCH', [{ dueDate: '2026-12-31', amount: 7000 }])]),
      students: TRACKER,
    })
    expect(p.dues.filter(d => d.lws_id === 'LWS-1')).toHaveLength(1)
    expect(p.problems).toContainEqual({ reg_no: '100', reason: 'instalment of 2026-11-01 is in both reports; counted once' })
  })

  it("carries each report's own problems through, naming the report", () => {
    const p = buildImportPayload({
      overdue: report('overdue', OVERDUE.students, { problems: [{ regNo: '5', reason: 'listed twice; kept the first' }] }),
      upcoming: UPCOMING,
      students: TRACKER,
    })
    expect(p.problems).toContainEqual({ reg_no: '5', reason: 'Over Due report: listed twice; kept the first' })
  })

  it('refuses the files given the wrong way round', () => {
    expect(() => buildImportPayload({ overdue: UPCOMING, upcoming: OVERDUE, students: TRACKER }))
      .toThrow(/Over Due report.*EMI report/)
  })

  it('refuses a report missing a branch', () => {
    const lwsOnly = report('upcoming', [st('100', 'LWS', [{ dueDate: '2027-01-01', amount: 5000 }])])
    expect(() => buildImportPayload({ overdue: OVERDUE, upcoming: lwsOnly, students: TRACKER }))
      .toThrow('The EMI report has no APJSCH students. Export it again with All Data for every branch.')
  })

  it('refuses reports taken on different days', () => {
    const later = { ...UPCOMING, reportDate: '2026-12-17' }
    expect(() => buildImportPayload({ overdue: OVERDUE, upcoming: later, students: TRACKER }))
      .toThrow('The two reports were taken on different days (2026-12-16 and 2026-12-17). Export both again.')
  })

  it('refuses a report whose date cannot be read, unless one is given', () => {
    const undated = { ...OVERDUE, reportDate: null }
    expect(() => buildImportPayload({ overdue: undated, upcoming: UPCOMING, students: TRACKER }))
      .toThrow(/date/)
    expect(buildImportPayload({ overdue: undated, upcoming: UPCOMING, students: TRACKER, reportDate: '2026-12-16' }).report_date)
      .toBe('2026-12-16')
  })
})
