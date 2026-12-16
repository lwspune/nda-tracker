import { describe, it, expect } from 'vitest'
import { toPlannerStudents, sentLogFromRows, feeMessageVariables, formatRupees, formatLongDate } from '../feeMessage'

describe('toPlannerStudents', () => {
  const STUDENTS = [
    { lws_id: 'LWS-1', canonical_name: 'Asha Rao', branch: 'APJ', account_status: 'Active', mobile: '9876543210', parent_mobiles: ['9123456780'] },
    { lws_id: 'LWS-2', canonical_name: 'Ravi K', branch: 'LWS Pune', account_status: null, mobile: null, parent_mobiles: null },
    { lws_id: 'LWS-3', canonical_name: 'No Dues', branch: 'APJ', account_status: 'Active', mobile: '', parent_mobiles: [] },
  ]
  const DUES = [
    { lws_id: 'LWS-1', due_date: '2026-12-31', amount: '7000' },
    { lws_id: 'LWS-1', due_date: '2026-11-05', amount: 10000 },
    { lws_id: 'LWS-2', due_date: '2027-01-01', amount: 5000 },
    { lws_id: 'LWS-404', due_date: '2027-01-01', amount: 1 },
  ]

  it('gives each student with dues their instalments, oldest first, and their contact details', () => {
    expect(toPlannerStudents(STUDENTS, DUES)).toEqual([
      {
        lwsId: 'LWS-1', name: 'Asha Rao', branch: 'APJ', accountStatus: 'Active',
        mobile: '9876543210', parentMobiles: ['9123456780'],
        instalments: [{ dueDate: '2026-11-05', amount: 10000 }, { dueDate: '2026-12-31', amount: 7000 }],
      },
      {
        lwsId: 'LWS-2', name: 'Ravi K', branch: 'LWS Pune', accountStatus: '',
        mobile: '', parentMobiles: [],
        instalments: [{ dueDate: '2027-01-01', amount: 5000 }],
      },
    ])
  })

  it('leaves out a due whose student is not loaded, never inventing one', () => {
    expect(toPlannerStudents(STUDENTS, DUES).map(s => s.lwsId)).not.toContain('LWS-404')
  })
})

describe('sentLogFromRows', () => {
  it('counts a reminder being sent or sent, but lets a failed one be sent again', () => {
    expect(sentLogFromRows([
      { lws_id: 'A', due_date: '2026-12-31', step: 'before-5', status: 'sent' },
      { lws_id: 'B', due_date: '2026-12-31', step: 'before-5', status: 'sending' },
      { lws_id: 'C', due_date: '2026-12-31', step: 'before-5', status: 'failed' },
    ])).toEqual([
      { lwsId: 'A', dueDate: '2026-12-31', step: 'before-5' },
      { lwsId: 'B', dueDate: '2026-12-31', step: 'before-5' },
    ])
  })
})

describe('formatRupees', () => {
  it('groups in the Indian way, in plain ASCII', () => {
    expect(formatRupees(25000)).toBe('Rs 25,000')
    expect(formatRupees(1234567)).toBe('Rs 12,34,567')
    expect(formatRupees(999)).toBe('Rs 999')
    expect(formatRupees(100000)).toBe('Rs 1,00,000')
  })
  it('rounds paise to the nearest rupee', () => {
    expect(formatRupees(22333.5)).toBe('Rs 22,334')
  })
})

describe('formatLongDate', () => {
  it('writes the date out, with no leading zero', () => {
    expect(formatLongDate('2027-01-05')).toBe('5 January 2027')
  })
})

describe('feeMessageVariables', () => {
  it('before the due date: name, amount, due date', () => {
    expect(feeMessageVariables({ kind: 'before', amount: 25000, dueDate: '2026-12-31', days: 5 }, 'Asha Rao'))
      .toEqual(['Asha Rao', 'Rs 25,000', '31 December 2026'])
  })

  it('after it: name, amount overdue, the oldest unpaid due date, and days late', () => {
    expect(feeMessageVariables({ kind: 'overdue', amount: 17000, dueDate: '2026-11-05', days: 41 }, 'Asha Rao'))
      .toEqual(['Asha Rao', 'Rs 17,000', '5 November 2026', '41'])
  })

  it('cleans the name to plain ASCII, which Meta requires of every variable', () => {
    expect(feeMessageVariables({ kind: 'before', amount: 1, dueDate: '2026-12-31' }, '  Zoë–Ann\n  Shah '))
      .toEqual(['Zo -Ann Shah', 'Rs 1', '31 December 2026'])
  })
})
