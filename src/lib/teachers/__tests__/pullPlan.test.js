import { describe, it, expect } from 'vitest'
import { planPull, parseLinkArg } from '../pullPlan.js'

const HEADERS = ['Sr.', 'Date', 'In Time', 'Out Time', 'Total Time', 'Att Status', 'All Marks', 'Emp Shift']
const row = (date, marks) => ['1', date, 'N/A', 'N/A', '', 'P', marks, 'N/A']

const teachers = [
  { id: 't1', name: 'Vishal Bangar', email: 'vishal@x.com' },
  { id: 't2', name: 'Pranjali Kate', email: 'pranjali@x.com' },
]

const emp = over => ({
  branch: 'LWS Pune', empCode: 'EMP34', name: 'Mr. Vishal Bangar', email: 'vishal@x.com', role: 'Faculty',
  from: '2026-11-01', to: '2026-11-30', headers: HEADERS,
  rows: [row('30/11/2026', '10:37 AM,05:25 PM'), row('25/11/2026', '10:41 AM')],
  ...over,
})

describe('planPull', () => {
  it('saves a matched Faculty member with their days', () => {
    const plan = planPull({ employees: [emp()] }, { teachers })
    expect(plan.problems).toEqual([])
    expect(plan.save).toEqual([{
      teacherId: 't1', teacherName: 'Vishal Bangar', via: 'email',
      branch: 'LWS Pune', empCode: 'EMP34', eisName: 'Mr. Vishal Bangar',
      from: '2026-11-01', to: '2026-11-30',
      days: [
        { date: '2026-11-30', punches: ['10:37', '17:25'], eisStatus: 'P' },
        { date: '2026-11-25', punches: ['10:41'], eisStatus: 'P' },
      ],
      inOnly: 1,
      newLink: true,
    }])
  })

  it('skips anyone who is not Faculty', () => {
    const plan = planPull({ employees: [emp({ role: 'Marketing', name: 'Ms. Monika Negi', email: '' })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.skipped).toEqual([{ empCode: 'EMP34', name: 'Ms. Monika Negi', branch: 'LWS Pune', role: 'Marketing' }])
  })

  it('reports a Faculty member who matches no teacher, and saves nothing for them', () => {
    const plan = planPull({ employees: [emp({ name: 'Mr. Om Prakash', email: 'om@x.com' })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems[0]).toMatchObject({ empCode: 'EMP34', name: 'Mr. Om Prakash', problem: expect.stringMatching(/no teacher/i) })
  })

  it('reports an unreadable row and saves nothing for that teacher', () => {
    const plan = planPull({ employees: [emp({ rows: [row('31/11/2026', '10:00 AM')] })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems[0].problem).toMatch(/31\/11\/2026/)
  })

  it('reports a day outside the range the page was set to', () => {
    const plan = planPull({ employees: [emp({ rows: [row('01/12/2026', '10:00 AM')] })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems[0].problem).toMatch(/2026-12-01.*outside/)
  })

  it('refuses a pull with no range', () => {
    const plan = planPull({ employees: [emp({ from: '', to: '2026-11-30' })] }, { teachers })
    expect(plan.problems[0].problem).toMatch(/range/)
  })

  it('refuses two EIS employees resolving to one teacher in a branch', () => {
    const plan = planPull({ employees: [emp(), emp({ empCode: 'EMP99', email: '', name: 'Vishal Bangar' })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems.map(p => p.empCode).sort()).toEqual(['EMP34', 'EMP99'])
  })

  it('uses a manual link and saves it', () => {
    const plan = planPull(
      { employees: [emp({ empCode: 'EMP7', name: 'Mr. Om Prakash', email: '' })] },
      { teachers, manualLinks: [{ branch: 'LWS Pune', empCode: 'EMP7', teacherId: 't2' }] },
    )
    expect(plan.save[0]).toMatchObject({ teacherId: 't2', via: 'link', newLink: true })
  })

  it('does not re-save a link that is already stored', () => {
    const plan = planPull({ employees: [emp()] }, { teachers, links: [{ branch: 'LWS Pune', empCode: 'EMP34', teacherId: 't1' }] })
    expect(plan.save[0]).toMatchObject({ via: 'link', newLink: false })
  })

  it('saves a teacher with no swipes in the range, so the range reads "no punch"', () => {
    const plan = planPull({ employees: [emp({ rows: [] })] }, { teachers })
    expect(plan.save[0].days).toEqual([])
  })
})

describe('parseLinkArg', () => {
  it('reads BRANCH:EMPCODE=teacherId', () => {
    expect(parseLinkArg('LWS Pune:EMP7=t2')).toEqual({ branch: 'LWS Pune', empCode: 'EMP7', teacherId: 't2' })
  })
  it('refuses anything else', () => {
    expect(parseLinkArg('EMP7=t2')).toBeNull()
    expect(parseLinkArg('LWS Pune:EMP7=')).toBeNull()
  })
})
