import { describe, it, expect } from 'vitest'
import {
  feeDataFreshness, buildFeesSummary, maskMobile, describeReminder, AGE_BUCKETS, formatInr, formatInrShort,
  addedByOptions, matchesAddedBy, defaultAddedBy, addedByOf, ADDED_BY_ALL, ADDED_BY_NONE, splitLeft,
} from '../feesView'

const TODAY = '2026-12-16'
const s = (lwsId, branch, instalments, extra = {}) => ({ lwsId, name: lwsId, branch, accountStatus: 'Active', mobile: '', parentMobiles: [], instalments, ...extra })

describe('feeDataFreshness', () => {
  it("is fresh on the day's or yesterday's reports, as the send endpoint requires", () => {
    expect(feeDataFreshness('2026-12-16', TODAY)).toEqual({ fresh: true, ageDays: 0 })
    expect(feeDataFreshness('2026-12-15', TODAY)).toEqual({ fresh: true, ageDays: 1 })
  })
  it('is stale from two days old, and when nothing was imported', () => {
    expect(feeDataFreshness('2026-12-14', TODAY)).toEqual({ fresh: false, ageDays: 2 })
    expect(feeDataFreshness(null, TODAY)).toEqual({ fresh: false, ageDays: null })
  })
})

describe('buildFeesSummary', () => {
  const students = [
    s('A', 'APJ', [{ dueDate: '2026-12-21', amount: 25000 }, { dueDate: '2027-03-01', amount: 25000 }]), // due in 5
    s('B', 'LWS Pune', [{ dueDate: '2026-12-06', amount: 12000 }]),                                       // 10 late
    s('C', 'LWS Pune', [{ dueDate: '2026-08-01', amount: 30000 }, { dueDate: '2026-09-01', amount: 30000 }]), // 137 late
    s('D', 'APJ', [{ dueDate: '2025-10-01', amount: 5000 }]),                                             // 441 late
    s('E', 'APJ', [{ dueDate: '2027-01-01', amount: 8000 }]),                                             // due in 16
  ]

  it('adds up the four tiles', () => {
    const { tiles } = buildFeesSummary({ students, today: TODAY })
    expect(tiles).toEqual({
      dueSoon: { amount: 25000, students: 1 },
      overdueRecent: { amount: 12000, students: 1 },
      overdueOld: { amount: 65000, students: 2 },
      toCome: { amount: 58000, students: 2, instalments: 3 },
    })
  })

  it('counts an instalment due today as still to come, not overdue', () => {
    const { tiles } = buildFeesSummary({ students: [s('X', 'APJ', [{ dueDate: TODAY, amount: 100 }])], today: TODAY })
    expect(tiles.toCome.amount).toBe(100)
    expect(tiles.overdueRecent.students).toBe(0)
  })

  it('splits overdue students by how late their oldest instalment is, per branch', () => {
    const { ageing } = buildFeesSummary({ students, today: TODAY })
    expect(AGE_BUCKETS.map(b => b.label)).toEqual(['0–30', '31–90', '91–180', '181–365', 'Over 365'])
    expect(ageing.rows).toEqual([
      { label: '0–30', lws: 1, apj: 0, amount: 12000 },
      { label: '31–90', lws: 0, apj: 0, amount: 0 },
      { label: '91–180', lws: 1, apj: 0, amount: 60000 },
      { label: '181–365', lws: 0, apj: 0, amount: 0 },
      { label: 'Over 365', lws: 0, apj: 1, amount: 5000 },
    ])
    expect(ageing.total).toEqual({ lws: 2, apj: 1, amount: 77000 })
  })

  it('lists every instalment of the next 30 days by date', () => {
    const { upcoming } = buildFeesSummary({ students, today: TODAY })
    expect(upcoming).toEqual([
      { lwsId: 'A', dueDate: '2026-12-21', amount: 25000, days: 5 },
      { lwsId: 'E', dueDate: '2027-01-01', amount: 8000, days: 16 },
    ])
  })

  it('lists overdue students, latest first, with what they owe overdue', () => {
    const { overdue } = buildFeesSummary({ students, today: TODAY })
    expect(overdue.map(o => [o.lwsId, o.daysLate, o.amount, o.instalments])).toEqual([
      ['D', 441, 5000, 1],
      ['C', 137, 60000, 2],
      ['B', 10, 12000, 1],
    ])
  })
})

describe('maskMobile', () => {
  it('shows only the last four digits', () => {
    expect(maskMobile('919876543210')).toBe('••••3210')
    expect(maskMobile('')).toBe('')
  })
})

describe('describeReminder', () => {
  it('names a before-due reminder by the days to go', () => {
    expect(describeReminder({ kind: 'before', step: 'before-15', days: 15 })).toBe('15 days before')
    expect(describeReminder({ kind: 'before', step: 'before-1', days: 1 })).toBe('1 day before')
  })
  it('names an overdue reminder by its number out of four', () => {
    expect(describeReminder({ kind: 'overdue', step: 'overdue-1', days: 3 })).toBe('Overdue, reminder 1 of 4')
    expect(describeReminder({ kind: 'overdue', step: 'overdue-4', days: 24 })).toBe('Overdue, reminder 4 of 4 (last)')
  })
})

describe('formatInr / formatInrShort', () => {
  it('shows a full amount with Indian grouping', () => {
    expect(formatInr(1234567)).toBe('₹12,34,567')
    expect(formatInr(0)).toBe('₹0')
  })
  it('shortens to lakh and crore for the tiles', () => {
    expect(formatInrShort(16921732)).toBe('₹1.69 Cr')
    expect(formatInrShort(3520000)).toBe('₹35.2 L')
    expect(formatInrShort(508000)).toBe('₹5.08 L')
    expect(formatInrShort(45000)).toBe('₹45,000')
  })
})

// Who registered the student in EIS (students.added_by) is who collects their
// fees. The page filters by it; staff open it on their own name.
describe('Added by filter', () => {
  const rows = [
    { lws_id: 'A', added_by: 'Ravi Nagpurkar' },
    { lws_id: 'B', added_by: 'Chaitanya Takale' },
    { lws_id: 'C', added_by: 'Ravi Nagpurkar' },
    { lws_id: 'D', added_by: '' },
    { lws_id: 'E' },
  ]

  it('offers each name once, sorted, and says whether anyone is unrecorded', () => {
    expect(addedByOptions(rows)).toEqual({ names: ['Chaitanya Takale', 'Ravi Nagpurkar'], hasBlank: true })
    expect(addedByOptions(rows.slice(0, 3))).toEqual({ names: ['Chaitanya Takale', 'Ravi Nagpurkar'], hasBlank: false })
    expect(addedByOptions([])).toEqual({ names: [], hasBlank: false })
  })

  it('matches everyone, one name, or the unrecorded', () => {
    expect(matchesAddedBy(ADDED_BY_ALL, 'Ravi Nagpurkar')).toBe(true)
    expect(matchesAddedBy(ADDED_BY_ALL, '')).toBe(true)
    expect(matchesAddedBy('Ravi Nagpurkar', 'Ravi Nagpurkar')).toBe(true)
    expect(matchesAddedBy('Ravi Nagpurkar', 'Chaitanya Takale')).toBe(false)
    expect(matchesAddedBy('Ravi Nagpurkar', undefined)).toBe(false)
    expect(matchesAddedBy(ADDED_BY_NONE, '')).toBe(true)
    expect(matchesAddedBy(ADDED_BY_NONE, undefined)).toBe(true)
    expect(matchesAddedBy(ADDED_BY_NONE, 'Ravi Nagpurkar')).toBe(false)
  })

  it("opens on the staff member's own name when it is one of the options", () => {
    const opts = addedByOptions(rows)
    expect(defaultAddedBy(opts, 'Ravi Nagpurkar')).toBe('Ravi Nagpurkar')
    expect(defaultAddedBy(opts, '  ravi nagpurkar ')).toBe('Ravi Nagpurkar')
  })

  it('shows the name in a table cell, or a dash when there is none', () => {
    const byId = new Map(rows.map(r => [r.lws_id, r]))
    expect(addedByOf(byId, 'A')).toBe('Ravi Nagpurkar')
    expect(addedByOf(byId, 'D')).toBe('—')
    expect(addedByOf(byId, 'missing')).toBe('—')
  })

  it('opens on everyone for the superadmin, or a name no student carries', () => {
    const opts = addedByOptions(rows)
    expect(defaultAddedBy(opts, null)).toBe(ADDED_BY_ALL)
    expect(defaultAddedBy(opts, 'Someone Else')).toBe(ADDED_BY_ALL)
  })
})

describe('splitLeft', () => {
  const one = [{ dueDate: '2026-08-01', amount: 1000 }]

  it('puts Block, Quit and Inactive students apart from the current ones', () => {
    const students = [
      s('A', 'APJ', one),
      s('B', 'APJ', one, { accountStatus: 'Block' }),
      s('C', 'LWS Pune', one, { accountStatus: 'Quit' }),
      s('D', 'LWS Pune', one, { accountStatus: 'Inactive' }),
    ]
    const { current, left } = splitLeft(students)
    expect(current.map(x => x.lwsId)).toEqual(['A'])
    expect(left.map(x => x.lwsId)).toEqual(['B', 'C', 'D'])
  })

  it('keeps a blank or unknown status as current, like the WhatsApp gate', () => {
    const { current, left } = splitLeft([
      s('A', 'APJ', one, { accountStatus: '' }),
      s('B', 'APJ', one, { accountStatus: 'Pending' }),
    ])
    expect(current.map(x => x.lwsId)).toEqual(['A', 'B'])
    expect(left).toEqual([])
  })
})
