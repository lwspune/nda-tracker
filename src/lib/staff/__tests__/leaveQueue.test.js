import { describe, it, expect } from 'vitest'
import { ESCALATE_AFTER_DAYS, daysWaiting, describeLeaveQueue, splitTeamLeave } from '../leaveQueue.js'

const NOW = new Date('2026-12-21T10:00:00+05:30')

describe('daysWaiting', () => {
  it('counts whole days since the request', () => {
    expect(daysWaiting('2026-12-21T09:00:00+05:30', NOW)).toBe(0)
    expect(daysWaiting('2026-12-20T09:00:00+05:30', NOW)).toBe(1)
    expect(daysWaiting('2026-12-18T11:00:00+05:30', NOW)).toBe(2)
  })

  it('reads an unknown time as no wait, never a negative one', () => {
    expect(daysWaiting(null, NOW)).toBe(0)
    expect(daysWaiting('not a date', NOW)).toBe(0)
    expect(daysWaiting('2026-12-25T00:00:00+05:30', NOW)).toBe(0)
  })
})

describe('describeLeaveQueue', () => {
  const people = [
    { id: 'm', name: 'Mr. Sumit Kumar', teacherId: null, reportsTo: null },
    { id: 'pt', name: 'Navneet (register)', teacherId: 't1', reportsTo: 'm' },
    { id: 'pc', name: 'Probe Clerk', teacherId: null, reportsTo: null },
  ]
  const teachers = [{ id: 't1', name: 'Navneet Sir' }]

  it('names the person from the live teacher record, and the manager it waits on', () => {
    const [l] = describeLeaveQueue([{ id: 'l1', personId: 'pt', teacherId: 't1', appliedAt: '2026-12-20T09:00:00+05:30' }], { people, teachers, now: NOW })
    expect(l).toMatchObject({ personName: 'Navneet Sir', managerName: 'Mr. Sumit Kumar', days: 1, overdue: false })
  })

  it('has no manager to wait on for someone who reports to nobody', () => {
    const [l] = describeLeaveQueue([{ id: 'l2', personId: 'pc', teacherId: null, appliedAt: '2026-12-21T09:00:00+05:30' }], { people, teachers, now: NOW })
    expect(l).toMatchObject({ personName: 'Probe Clerk', managerName: null })
  })

  it(`flags a request waiting more than ${ESCALATE_AFTER_DAYS} days`, () => {
    const q = describeLeaveQueue([
      { id: 'a', personId: 'pt', appliedAt: '2026-12-19T11:00:00+05:30' },
      { id: 'b', personId: 'pt', appliedAt: '2026-12-18T09:00:00+05:30' },
    ], { people, teachers, now: NOW })
    expect(q.map(l => [l.id, l.days, l.overdue])).toEqual([['a', 1, false], ['b', 3, true]])
  })

  it('finds an older request by its teacher id, and says when the person is gone', () => {
    const q = describeLeaveQueue([
      { id: 'c', personId: null, teacherId: 't1', appliedAt: null },
      { id: 'd', personId: 'gone', teacherId: null, appliedAt: null },
    ], { people, teachers, now: NOW })
    expect(q[0].personName).toBe('Navneet Sir')
    expect(q[1]).toMatchObject({ personName: 'Someone no longer on the Staff page', managerName: null })
  })
})

describe('splitTeamLeave', () => {
  const team = [
    { id: 'pt', name: 'Navneet Sir', teacherId: 't1', reportsTo: 'm', direct: true },
    { id: 'pc', name: 'Probe Clerk', teacherId: null, reportsTo: 'pt', direct: false },
  ]
  const pending = [
    { id: 'l1', personId: 'pt', appliedAt: '2026-12-20T09:00:00+05:30' },
    { id: 'l2', personId: 'pc', appliedAt: '2026-12-17T09:00:00+05:30' },
    { id: 'l3', personId: 'm', appliedAt: '2026-12-20T09:00:00+05:30' },
  ]

  it('puts direct reports\' requests in "waiting for you", the rest of the team in "others"', () => {
    const { forYou, others } = splitTeamLeave(pending, { team, myId: 'm', now: NOW })
    expect(forYou.map(l => [l.id, l.personName])).toEqual([['l1', 'Navneet Sir']])
    expect(others.map(l => [l.id, l.personName, l.managerName, l.overdue])).toEqual([['l2', 'Probe Clerk', 'Navneet Sir', true]])
  })

  it('leaves out the manager\'s own request', () => {
    const { forYou, others } = splitTeamLeave(pending, { team, myId: 'm', now: NOW })
    expect([...forYou, ...others].some(l => l.id === 'l3')).toBe(false)
  })

  it('handles an empty team', () => {
    expect(splitTeamLeave(pending, { team: [], myId: 'm', now: NOW })).toEqual({ forYou: [], others: [] })
  })
})
