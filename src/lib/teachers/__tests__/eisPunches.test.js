import { describe, it, expect } from 'vitest'
import {
  parseEisDate,
  punchesToInOut,
  parsePunchDetail,
  normalizePersonName,
  matchEisEmployee,
} from '../eisPunches.js'

// The EIS "Punch Monitor Detail" table, as read off the page: one employee,
// one row per day that has a swipe. EIS's own In Time / Out Time columns say
// N/A on every row — the swipes live only in All Marks.
const HEADERS = ['Sr.', 'Date', 'In Time', 'Out Time', 'Total Time', 'Att Status', 'All Marks', 'Emp Shift']
const row = (sr, date, marks, status = 'P') => [String(sr), date, 'N/A', 'N/A', '', status, marks, 'N/A']

describe('parseEisDate', () => {
  it('reads DD/MM/YYYY into an ISO date', () => {
    expect(parseEisDate('30/11/2026')).toBe('2026-11-30')
    expect(parseEisDate(' 03/11/2026 ')).toBe('2026-11-03')
  })
  it('refuses impossible and malformed dates', () => {
    expect(parseEisDate('31/11/2026')).toBeNull()
    expect(parseEisDate('2026-11-30')).toBeNull()
    expect(parseEisDate('')).toBeNull()
    expect(parseEisDate(undefined)).toBeNull()
  })
})

describe('punchesToInOut', () => {
  it('takes the first swipe as in and the last as out', () => {
    expect(punchesToInOut(['10:37', '13:02', '17:25'])).toEqual({ inTime: '10:37', outTime: '17:25' })
  })
  it('gives a single swipe an in time and no out', () => {
    expect(punchesToInOut(['17:06'])).toEqual({ inTime: '17:06', outTime: null })
  })
  it('gives no punches neither', () => {
    expect(punchesToInOut([])).toEqual({ inTime: null, outTime: null })
  })
})

describe('parsePunchDetail', () => {
  it('reads the swipes from All Marks, never the N/A In/Out columns', () => {
    const { days, errors } = parsePunchDetail({
      headers: HEADERS,
      rows: [row(1, '30/11/2026', '10:37 AM,05:25 PM')],
    })
    expect(errors).toEqual([])
    expect(days).toEqual([
      { date: '2026-11-30', punches: ['10:37', '17:25'], inTime: '10:37', outTime: '17:25', eisStatus: 'P' },
    ])
  })

  it('keeps a lone swipe as in-only, even a late one EIS labels IN', () => {
    const { days } = parsePunchDetail({ headers: HEADERS, rows: [row(1, '03/11/2026', '05:06 PM')] })
    expect(days[0]).toMatchObject({ punches: ['17:06'], inTime: '17:06', outTime: null })
  })

  it('orders swipes by the clock and drops exact repeats', () => {
    const { days } = parsePunchDetail({
      headers: HEADERS,
      rows: [row(1, '24/11/2026', '06:06 PM, 10:35 AM,10:35 AM')],
    })
    expect(days[0].punches).toEqual(['10:35', '18:06'])
  })

  it('skips the IN/OUT bubble rows the page puts under each day', () => {
    const { days, errors } = parsePunchDetail({
      headers: HEADERS,
      rows: [
        row(1, '30/11/2026', '10:37 AM,05:25 PM'),
        ['10:37 AM 05:25 PM IN OUT'],
        row(2, '27/11/2026', '10:38 AM,05:40 PM'),
      ],
    })
    expect(errors).toEqual([])
    expect(days.map(d => d.date)).toEqual(['2026-11-30', '2026-11-27'])
  })

  it('finds the columns by header, not by position', () => {
    const headers = ['Date', 'All Marks', 'Att Status']
    const { days } = parsePunchDetail({ headers, rows: [['01/12/2026', '09:58 AM', 'P']] })
    expect(days).toEqual([
      { date: '2026-12-01', punches: ['09:58'], inTime: '09:58', outTime: null, eisStatus: 'P' },
    ])
  })

  it('refuses a table without Date or All Marks', () => {
    expect(() => parsePunchDetail({ headers: ['Sr.', 'Date', 'In Time'], rows: [] }))
      .toThrow(/All Marks/)
    expect(() => parsePunchDetail({ headers: ['Sr.', 'All Marks'], rows: [] }))
      .toThrow(/Date/)
  })

  it('reports a full-width row with a bad date instead of dropping it', () => {
    const { days, errors } = parsePunchDetail({ headers: HEADERS, rows: [row(1, '31/11/2026', '10:00 AM')] })
    expect(days).toEqual([])
    expect(errors).toHaveLength(1)
    expect(errors[0]).toMatch(/31\/11\/2026/)
  })

  it('reports a mark that is not a clock time', () => {
    const { days, errors } = parsePunchDetail({ headers: HEADERS, rows: [row(1, '30/11/2026', '10:37 AM,later')] })
    expect(days).toEqual([])
    expect(errors[0]).toMatch(/later/)
  })

  it('reports the same date twice', () => {
    const { errors } = parsePunchDetail({
      headers: HEADERS,
      rows: [row(1, '30/11/2026', '10:37 AM'), row(2, '30/11/2026', '05:25 PM')],
    })
    expect(errors[0]).toMatch(/2026-11-30.*twice/)
  })

  it('treats a dated row with no marks as no swipe, not an error', () => {
    const { days, errors } = parsePunchDetail({ headers: HEADERS, rows: [row(1, '29/11/2026', 'N/A', 'A')] })
    expect(errors).toEqual([])
    expect(days).toEqual([])
  })
})

describe('normalizePersonName', () => {
  it('drops titles, dots, case and extra spaces', () => {
    expect(normalizePersonName('Mr. Vishal  Bangar')).toBe('vishal bangar')
    expect(normalizePersonName('MRS. Priya Kulkarni')).toBe('priya kulkarni')
    expect(normalizePersonName('Dr Prof. A. K. Rao')).toBe('a k rao')
    expect(normalizePersonName('Ms.Pranjali Kate')).toBe('pranjali kate')
  })
  it('keeps a name that merely starts like a title', () => {
    expect(normalizePersonName('Mrinal Desai')).toBe('mrinal desai')
  })
})

describe('matchEisEmployee', () => {
  const teachers = [
    { id: 't1', name: 'Vishal Bangar', email: 'Vishal@Example.com ' },
    { id: 't2', name: 'Pranjali Kate', email: '' },
    { id: 't3', name: 'Amit Shah', email: 'amit1@example.com' },
    { id: 't4', name: 'Amit Shah', email: 'amit2@example.com' },
  ]

  it('uses a saved link for the branch and employee code first', () => {
    const links = [{ branch: 'LWS Pune', empCode: 'EMP34', teacherId: 't2' }]
    expect(matchEisEmployee({ branch: 'LWS Pune', empCode: 'EMP34', name: 'Mr. Vishal Bangar' }, { teachers, links }))
      .toEqual({ teacherId: 't2', via: 'link' })
  })

  it('does not reuse a link from the other branch', () => {
    const links = [{ branch: 'APJSCH', empCode: 'EMP34', teacherId: 't2' }]
    expect(matchEisEmployee({ branch: 'LWS Pune', empCode: 'EMP34', name: 'Mr. Vishal Bangar' }, { teachers, links }))
      .toEqual({ teacherId: 't1', via: 'name' })
  })

  it('reports a link to a teacher who no longer exists', () => {
    const links = [{ branch: 'LWS Pune', empCode: 'EMP9', teacherId: 'gone' }]
    expect(matchEisEmployee({ branch: 'LWS Pune', empCode: 'EMP9', name: 'Vishal Bangar' }, { teachers, links }))
      .toMatchObject({ teacherId: null, reason: 'stale-link' })
  })

  it('matches the EIS login email, ignoring case and spaces', () => {
    expect(matchEisEmployee({ empCode: 'EMP1', name: 'Someone Else', email: 'vishal@example.com' }, { teachers }))
      .toEqual({ teacherId: 't1', via: 'email' })
  })

  it('falls back to the name', () => {
    expect(matchEisEmployee({ empCode: 'EMP33', name: 'Ms. Pranjali Kate', email: 'p@x.com' }, { teachers }))
      .toEqual({ teacherId: 't2', via: 'name' })
  })

  it('never guesses between two teachers with the same name', () => {
    expect(matchEisEmployee({ empCode: 'EMP5', name: 'Mr. Amit Shah' }, { teachers }))
      .toEqual({ teacherId: null, reason: 'ambiguous', candidates: ['t3', 't4'] })
  })

  it('says so when nobody matches', () => {
    expect(matchEisEmployee({ empCode: 'EMP7', name: 'Mr. Om Prakash' }, { teachers }))
      .toEqual({ teacherId: null, reason: 'none', candidates: [] })
  })

  it('never matches a blank email to a teacher with no email', () => {
    expect(matchEisEmployee({ empCode: 'EMP8', name: 'Nobody', email: '' }, { teachers }))
      .toMatchObject({ teacherId: null, reason: 'none' })
  })

  it('can be told not to match by name, keeping the link and email steps', () => {
    const opts = { teachers, byName: false }
    expect(matchEisEmployee({ empCode: 'EMP33', name: 'Ms. Pranjali Kate', email: '' }, opts))
      .toEqual({ teacherId: null, reason: 'none', candidates: [] })
    expect(matchEisEmployee({ empCode: 'EMP1', name: 'Someone Else', email: 'vishal@example.com' }, opts))
      .toEqual({ teacherId: 't1', via: 'email' })
    const links = [{ branch: 'LWS Pune', empCode: 'EMP34', teacherId: 't2' }]
    expect(matchEisEmployee({ branch: 'LWS Pune', empCode: 'EMP34', name: 'Nobody' }, { ...opts, links }))
      .toEqual({ teacherId: 't2', via: 'link' })
  })
})
