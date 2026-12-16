import { describe, it, expect } from 'vitest'
import {
  monthDays,
  shiftMonth,
  teacherBranchBatches,
  teacherHoliday,
  buildTeacherMonth,
  summarizeMonth,
  workedMinutes,
  fmtDuration,
  validateLeaveRequest,
  LEAVE_BACKDATE_DAYS,
  LEAVE_MAX_DAYS,
} from '../teacherMonth.js'

describe('monthDays / shiftMonth', () => {
  it('lists every day of the month', () => {
    const days = monthDays('2026-11')
    expect(days).toHaveLength(30)
    expect(days[0]).toBe('2026-11-01')
    expect(days[29]).toBe('2026-11-30')
    expect(monthDays('2028-02')).toHaveLength(29)
  })
  it('steps across a year boundary', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01')
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  })
})

// Two timetables in two branches; t1 teaches Maths in both, t2 only in one.
const timetables = [
  { id: 'a', batchName: '12th_A', branch: 'LWS Pune', grid: { s1: { Monday: { type: 'class', mappingId: 'm1' } } } },
  { id: 'b', batchName: '12th_B', branch: 'LWS Pune', grid: { s1: { Monday: { type: 'class', mappingId: 'm3' } } } },
  { id: 'c', batchName: 'APJ_11', branch: 'APJ', grid: { s1: { Tuesday: { type: 'class', mappingId: 'm2' } } } },
]
const mappings = [
  { id: 'm1', teacherId: 't1', subject: 'Maths' },
  { id: 'm2', teacherId: 't1', subject: 'Maths' },
  { id: 'm3', teacherId: 't2', subject: 'Physics' },
]

describe('teacherBranchBatches', () => {
  it('groups the batches a teacher teaches by branch', () => {
    expect(teacherBranchBatches({ teacherId: 't1', timetables, mappings }))
      .toEqual({ 'LWS Pune': ['12th_A'], APJ: ['APJ_11'] })
  })
  it('falls closed on an unknown teacher', () => {
    expect(teacherBranchBatches({ teacherId: '', timetables, mappings })).toEqual({})
  })
})

describe('teacherHoliday', () => {
  const lwsWhole = { name: 'Diwali', fromDate: '2026-11-08', toDate: '2026-11-10', branch: 'LWS Pune', batchNames: [] }
  const apjWhole = { name: 'Diwali (APJ)', fromDate: '2026-11-09', toDate: '2026-11-09', branch: 'APJ', batchNames: [] }

  it('is a holiday only when every branch the teacher teaches in is off', () => {
    const bb = { 'LWS Pune': ['12th_A'], APJ: ['APJ_11'] }
    expect(teacherHoliday([lwsWhole], bb, '2026-11-09')).toBeNull()
    expect(teacherHoliday([lwsWhole, apjWhole], bb, '2026-11-09')).toBe('Diwali')
  })
  it('honours a batch-scoped holiday that covers all of their batches', () => {
    const scoped = { name: 'Study leave', fromDate: '2026-11-20', toDate: '2026-11-20', branch: 'LWS Pune', batchNames: ['12th_A'] }
    expect(teacherHoliday([scoped], { 'LWS Pune': ['12th_A'] }, '2026-11-20')).toBe('Study leave')
    expect(teacherHoliday([scoped], { 'LWS Pune': ['12th_A', '12th_B'] }, '2026-11-20')).toBeNull()
  })
  it('never calls a day a holiday for a teacher with no classes', () => {
    expect(teacherHoliday([lwsWhole], {}, '2026-11-09')).toBeNull()
  })
})

describe('buildTeacherMonth', () => {
  const base = {
    month: '2026-11',
    today: '2026-11-30',
    attendance: [],
    leaves: [],
    pulls: [{ fromDate: '2026-11-01', toDate: '2026-11-30' }],
    holidays: [],
    branchBatches: { 'LWS Pune': ['12th_A'] },
  }
  const day = (rows, date) => rows.find(r => r.date === date)

  it('lists the days newest first and stops at today', () => {
    const rows = buildTeacherMonth({ ...base, today: '2026-11-05' })
    expect(rows.map(r => r.date)).toEqual(['2026-11-05', '2026-11-04', '2026-11-03', '2026-11-02', '2026-11-01'])
  })

  it('shows in and out, and an in-only day', () => {
    const rows = buildTeacherMonth({
      ...base,
      attendance: [
        { date: '2026-11-30', branch: 'LWS Pune', inTime: '10:37', outTime: '17:25' },
        { date: '2026-11-25', branch: 'LWS Pune', inTime: '10:41', outTime: null },
      ],
    })
    expect(day(rows, '2026-11-30')).toMatchObject({ status: 'in-out', punches: [{ branch: 'LWS Pune', inTime: '10:37', outTime: '17:25' }] })
    expect(day(rows, '2026-11-25').status).toBe('in-only')
  })

  it('keeps both branches on a day the teacher punched at two', () => {
    const rows = buildTeacherMonth({
      ...base,
      attendance: [
        { date: '2026-11-30', branch: 'LWS Pune', inTime: '14:00', outTime: '17:00' },
        { date: '2026-11-30', branch: 'APJ', inTime: '08:00', outTime: '13:00' },
      ],
    })
    expect(day(rows, '2026-11-30').punches.map(p => p.branch)).toEqual(['APJ', 'LWS Pune'])
  })

  it('separates "no punch" from "not pulled yet"', () => {
    const rows = buildTeacherMonth({ ...base, pulls: [{ fromDate: '2026-11-01', toDate: '2026-11-20' }] })
    expect(day(rows, '2026-11-20').status).toBe('no-punch')
    expect(day(rows, '2026-11-21').status).toBe('not-pulled')
  })

  it('labels Sundays and holidays', () => {
    const rows = buildTeacherMonth({
      ...base,
      holidays: [{ name: 'Diwali', fromDate: '2026-11-09', toDate: '2026-11-09', branch: 'LWS Pune', batchNames: [] }],
    })
    expect(day(rows, '2026-11-08')).toMatchObject({ sunday: true, status: 'sunday' })
    expect(day(rows, '2026-11-09')).toMatchObject({ holiday: 'Diwali', status: 'holiday' })
  })

  it('shows approved leave as leave and pending leave as a flag', () => {
    const rows = buildTeacherMonth({
      ...base,
      leaves: [
        { id: 'l1', fromDate: '2026-11-10', toDate: '2026-11-11', status: 'approved' },
        { id: 'l2', fromDate: '2026-11-12', toDate: '2026-11-12', status: 'pending' },
        { id: 'l3', fromDate: '2026-11-13', toDate: '2026-11-13', status: 'rejected' },
        { id: 'l4', fromDate: '2026-11-14', toDate: '2026-11-14', status: 'cancelled' },
      ],
    })
    expect(day(rows, '2026-11-10')).toMatchObject({ status: 'leave', leave: { id: 'l1', status: 'approved' } })
    expect(day(rows, '2026-11-12')).toMatchObject({ status: 'no-punch', leave: { id: 'l2', status: 'pending' } })
    expect(day(rows, '2026-11-13').leave).toBeNull()
    expect(day(rows, '2026-11-14').leave).toBeNull()
  })

  it('still shows punches on a day of approved leave', () => {
    const rows = buildTeacherMonth({
      ...base,
      leaves: [{ id: 'l1', fromDate: '2026-11-10', toDate: '2026-11-10', status: 'approved' }],
      attendance: [{ date: '2026-11-10', branch: 'LWS Pune', inTime: '10:00', outTime: '12:00' }],
    })
    expect(day(rows, '2026-11-10')).toMatchObject({ status: 'in-out', leave: { status: 'approved' } })
  })

  it('shows nothing for a month entirely in the future', () => {
    expect(buildTeacherMonth({ ...base, month: '2026-12', today: '2026-11-30' })).toEqual([])
  })
})

describe('summarizeMonth', () => {
  it('counts each kind of day', () => {
    const rows = [
      { status: 'in-out' }, { status: 'in-out' }, { status: 'in-only' },
      { status: 'no-punch' }, { status: 'leave' }, { status: 'sunday' }, { status: 'not-pulled' },
    ]
    expect(summarizeMonth(rows)).toEqual({ present: 3, inOnly: 1, noPunch: 1, leave: 1, notPulled: 1, workedMinutes: 0 })
  })

  it('adds up the time worked, leaving out days with no punch-out', () => {
    const rows = [
      { status: 'in-out', punches: [{ branch: 'LWS Pune', inTime: '10:52', outTime: '18:05' }] },
      { status: 'in-out', punches: [{ branch: 'APJ', inTime: '08:00', outTime: '09:30' },
                                    { branch: 'LWS Pune', inTime: '11:00', outTime: '17:00' }] },
      { status: 'in-only', punches: [{ branch: 'LWS Pune', inTime: '10:41', outTime: null }] },
    ]
    expect(summarizeMonth(rows).workedMinutes).toBe(433 + 90 + 360)
  })
})

describe('workedMinutes', () => {
  it('is out minus in, in minutes', () => {
    expect(workedMinutes('10:52', '18:05')).toBe(433)
    expect(workedMinutes('09:00', '09:00')).toBe(0)
  })

  it('reads times with seconds', () => {
    expect(workedMinutes('10:52:00', '18:05:00')).toBe(433)
  })

  it('is null with no out, or anything unreadable', () => {
    expect(workedMinutes('10:41', null)).toBeNull()
    expect(workedMinutes(null, '18:00')).toBeNull()
    expect(workedMinutes('soon', '18:00')).toBeNull()
    expect(workedMinutes('18:00', '10:00')).toBeNull()
  })
})

describe('fmtDuration', () => {
  it('writes hours and minutes', () => {
    expect(fmtDuration(433)).toBe('7h 13m')
    expect(fmtDuration(480)).toBe('8h')
    expect(fmtDuration(45)).toBe('45m')
    expect(fmtDuration(0)).toBe('0m')
    expect(fmtDuration(1574)).toBe('26h 14m')
  })
})

describe('validateLeaveRequest', () => {
  const today = '2026-12-08'
  const ok = { fromDate: '2026-12-10', toDate: '2026-12-11', reason: 'Family function' }

  it('accepts a sensible request', () => {
    expect(validateLeaveRequest(ok, today)).toBeNull()
  })
  it('needs both dates, in order', () => {
    expect(validateLeaveRequest({ ...ok, fromDate: '' }, today)).toMatch(/dates/i)
    expect(validateLeaveRequest({ ...ok, fromDate: '2026-12-12' }, today)).toMatch(/before/i)
  })
  it(`goes back at most ${LEAVE_BACKDATE_DAYS} days`, () => {
    expect(validateLeaveRequest({ ...ok, fromDate: '2026-12-01', toDate: '2026-12-01' }, today)).toBeNull()
    expect(validateLeaveRequest({ ...ok, fromDate: '2026-11-30', toDate: '2026-11-30' }, today)).toMatch(/7 days/)
  })
  it(`spans at most ${LEAVE_MAX_DAYS} days`, () => {
    expect(validateLeaveRequest({ ...ok, fromDate: '2026-12-10', toDate: '2027-01-09' }, today)).toBeNull()
    expect(validateLeaveRequest({ ...ok, fromDate: '2026-12-10', toDate: '2027-01-10' }, today)).toMatch(/31 days/)
  })
  it('needs a reason of 3 to 300 characters', () => {
    expect(validateLeaveRequest({ ...ok, reason: '  ' }, today)).toMatch(/reason/i)
    expect(validateLeaveRequest({ ...ok, reason: 'x'.repeat(301) }, today)).toMatch(/300/)
  })
})
