import { describe, it, expect } from 'vitest'
import { planReminders, daysBetween, DEFAULT_RULES } from '../reminders'

const TODAY = '2026-12-16'

const student = (over = {}) => ({
  lwsId: 'LWS-1',
  branch: 'LWS Pune',
  accountStatus: 'Active',
  parentMobiles: ['9876543210'],
  mobile: '9123456780',
  instalments: [],
  ...over,
})

const plan = (students, sent = [], rules) => planReminders({ students, today: TODAY, sent, rules })

describe('daysBetween', () => {
  it('counts calendar days from the first date to the second', () => {
    expect(daysBetween('2026-12-16', '2026-12-31')).toBe(15)
    expect(daysBetween('2026-12-16', '2026-12-13')).toBe(-3)
    expect(daysBetween('2026-12-31', '2027-01-01')).toBe(1)
  })
})

describe('planReminders — before the due date (owner: every day for 15 days)', () => {
  it('sends on each of the 15 days before, and not on the 16th', () => {
    for (const [due, expected] of [['2026-12-31', 1], ['2026-12-17', 1], ['2027-01-01', 0]]) {
      const r = plan([student({ instalments: [{ dueDate: due, amount: 20000 }] })])
      expect(r.send).toHaveLength(expected)
    }
  })

  it('names the step by days left, so each day is its own reminder', () => {
    const r = plan([student({ instalments: [{ dueDate: '2026-12-31', amount: 20000 }] })])
    expect(r.send[0]).toMatchObject({
      lwsId: 'LWS-1', kind: 'before', step: 'before-15', dueDate: '2026-12-31', amount: 20000, days: 15,
    })
  })

  it('sends nothing on the due date itself', () => {
    expect(plan([student({ instalments: [{ dueDate: TODAY, amount: 5000 }] })]).send).toEqual([])
  })

  it('reminds about the nearest instalment only', () => {
    const r = plan([student({ instalments: [
      { dueDate: '2026-12-30', amount: 1000 }, { dueDate: '2026-12-20', amount: 2000 },
    ] })])
    expect(r.send).toHaveLength(1)
    expect(r.send[0]).toMatchObject({ dueDate: '2026-12-20', amount: 2000, step: 'before-4' })
  })

  it('does not repeat a reminder already in the log', () => {
    const s = student({ instalments: [{ dueDate: '2026-12-31', amount: 20000 }] })
    const r = plan([s], [{ lwsId: 'LWS-1', dueDate: '2026-12-31', step: 'before-15' }])
    expect(r.send).toEqual([])
    expect(r.skipped).toEqual([{ lwsId: 'LWS-1', reason: 'already sent' }])
  })
})

describe('planReminders — after the due date (day 3, then weekly, at most 4, up to 90 days)', () => {
  const lateBy = (n) => [{ dueDate: addDays(TODAY, -n), amount: 25000 }]

  it('waits until day 3', () => {
    expect(plan([student({ instalments: lateBy(1) })]).send).toEqual([])
    expect(plan([student({ instalments: lateBy(2) })]).send).toEqual([])
    expect(plan([student({ instalments: lateBy(3) })]).send[0]).toMatchObject({ kind: 'overdue', step: 'overdue-1', days: 3 })
  })

  it('steps on days 3, 10, 17 and 24', () => {
    expect(DEFAULT_RULES.overdueDays).toEqual([3, 10, 17, 24])
    expect(plan([student({ instalments: lateBy(10) })]).send[0].step).toBe('overdue-2')
    expect(plan([student({ instalments: lateBy(24) })]).send[0].step).toBe('overdue-4')
  })

  it('catches up a missed step once, with the latest step due', () => {
    // Day 12, nothing sent since day 3: send step 2 now, not step 2 then step 1.
    const s = student({ instalments: lateBy(12) })
    const r = plan([s], [{ lwsId: 'LWS-1', dueDate: addDays(TODAY, -12), step: 'overdue-1' }])
    expect(r.send.map(x => x.step)).toEqual(['overdue-2'])
    // Next day, step 2 is in the log: nothing.
    const again = plan([s], [{ lwsId: 'LWS-1', dueDate: addDays(TODAY, -12), step: 'overdue-2' }])
    expect(again.send).toEqual([])
  })

  it('sends nothing more after the fourth reminder', () => {
    const s = student({ instalments: lateBy(40) })
    expect(plan([s], [{ lwsId: 'LWS-1', dueDate: addDays(TODAY, -40), step: 'overdue-4' }]).send).toEqual([])
  })

  it('moves a student over 90 days late to the call list instead of messaging', () => {
    const r = plan([student({ instalments: lateBy(91) })])
    expect(r.send).toEqual([])
    expect(r.callList).toEqual([{ lwsId: 'LWS-1', daysLate: 91, amount: 25000, instalments: 1, blocked: false }])
  })

  it('keeps a student at exactly 90 days off the call list', () => {
    expect(plan([student({ instalments: lateBy(90) })]).callList).toEqual([])
  })

  it('adds up every overdue instalment and dates the message by the oldest', () => {
    const r = plan([student({ instalments: [
      { dueDate: addDays(TODAY, -3), amount: 10000 },
      { dueDate: addDays(TODAY, -34), amount: 10000 },
    ] })])
    expect(r.send[0]).toMatchObject({ amount: 20000, dueDate: addDays(TODAY, -34), days: 34, step: 'overdue-4' })
  })

  it('sends one message a day per student: an overdue one beats an upcoming one', () => {
    const r = plan([student({ instalments: [
      { dueDate: addDays(TODAY, -3), amount: 10000 },
      { dueDate: addDays(TODAY, 5), amount: 10000 },
    ] })])
    expect(r.send).toHaveLength(1)
    expect(r.send[0].kind).toBe('overdue')
  })

  it('sends no upcoming reminder in the 2 days before overdue reminders start', () => {
    const r = plan([student({ instalments: [
      { dueDate: addDays(TODAY, -1), amount: 10000 },
      { dueDate: addDays(TODAY, 5), amount: 10000 },
    ] })])
    expect(r.send).toEqual([])
  })
})

describe('planReminders — who receives it', () => {
  const due = [{ dueDate: '2026-12-20', amount: 5000 }]

  it('goes to the first parent number', () => {
    const r = plan([student({ instalments: due, parentMobiles: ['+91 98765 43210', '9000000000'] })])
    expect(r.send[0].recipient).toEqual({ role: 'parent', mobile: '9876543210' })
  })

  it('falls back to an APJ student\'s own mobile when no parent number is on file (owner, 2026-12-16)', () => {
    const r = plan([student({ branch: 'APJ', instalments: due, parentMobiles: [] })])
    expect(r.send[0].recipient).toEqual({ role: 'student', mobile: '9123456780' })
  })

  it('does not fall back for an LWS Pune student: skipped with a reason', () => {
    const r = plan([student({ instalments: due, parentMobiles: [] })])
    expect(r.send).toEqual([])
    expect(r.skipped).toEqual([{ lwsId: 'LWS-1', reason: 'no parent number' }])
  })

  it('treats a malformed number as no number', () => {
    const r = plan([student({ branch: 'APJ', instalments: due, parentMobiles: ['12345'], mobile: '' })])
    expect(r.skipped).toEqual([{ lwsId: 'LWS-1', reason: 'no usable number' }])
  })

  it('never messages a blocked, quit or inactive student', () => {
    for (const accountStatus of ['Block', 'Quit', 'Inactive']) {
      const r = plan([student({ accountStatus, instalments: due })])
      expect(r.send).toEqual([])
      expect(r.skipped).toEqual([{ lwsId: 'LWS-1', reason: 'blocked' }])
    }
  })

  it('still lists a blocked student on the call list, marked, so the office can choose', () => {
    const r = plan([student({ accountStatus: 'Quit', instalments: [{ dueDate: addDays(TODAY, -200), amount: 1 }] })])
    expect(r.callList[0]).toMatchObject({ lwsId: 'LWS-1', blocked: true })
  })
})

describe('planReminders — rules are settings', () => {
  it('honours a shorter before-window', () => {
    const s = student({ instalments: [{ dueDate: '2026-12-31', amount: 1 }] })
    expect(plan([s], [], { ...DEFAULT_RULES, beforeDays: 7 }).send).toEqual([])
  })
})

function addDays(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
