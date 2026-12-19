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

// A staff member: a role other than Faculty, and nothing that ties them to a
// teacher record (no email, a name no teacher has).
const staffEmp = over => emp({ name: 'Ms. Asha Rao', email: '', ...over })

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

  it('plans everyone who is not Faculty as staff, by EIS employee code, matching no teacher', () => {
    const plan = planPull({ employees: [emp({ role: 'Marketing', empCode: 'EMP40', name: 'Ms. Asha Rao', email: '' })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems).toEqual([])
    expect(plan.staff).toEqual([{
      branch: 'LWS Pune', empCode: 'EMP40', name: 'Ms. Asha Rao', role: 'Marketing',
      from: '2026-11-01', to: '2026-11-30',
      days: [
        { date: '2026-11-30', punches: ['10:37', '17:25'], eisStatus: 'P' },
        { date: '2026-11-25', punches: ['10:41'], eisStatus: 'P' },
      ],
      inOnly: 1,
    }])
  })

  it('plans a staff member with no swipes, so the range reads "no punch"', () => {
    const plan = planPull({ employees: [staffEmp({ role: 'Manager', empCode: 'EMP41', rows: [] })] }, { teachers })
    expect(plan.staff).toMatchObject([{ empCode: 'EMP41', days: [], inOnly: 0 }])
  })

  it('reports an unreadable staff row, or a day outside the range, and saves nothing for them', () => {
    const bad = planPull({ employees: [staffEmp({ role: 'Admin', rows: [row('31/11/2026', '10:00 AM')] })] }, { teachers })
    expect(bad.staff).toEqual([])
    expect(bad.problems[0]).toMatchObject({ empCode: 'EMP34', problem: expect.stringMatching(/31\/11\/2026/) })
    const outside = planPull({ employees: [staffEmp({ role: 'Admin', rows: [row('01/12/2026', '10:00 AM')] })] }, { teachers })
    expect(outside.staff).toEqual([])
    expect(outside.problems[0].problem).toMatch(/outside/)
  })

  it('refuses a staff member with no employee code or no name', () => {
    const plan = planPull({ employees: [staffEmp({ role: 'Admin', empCode: '' }), staffEmp({ role: 'Admin', empCode: 'EMP42', name: ' ' })] }, { teachers })
    expect(plan.staff).toEqual([])
    expect(plan.problems).toHaveLength(2)
    expect(plan.problems[0].problem).toMatch(/employee code/i)
    expect(plan.problems[1].problem).toMatch(/name/i)
  })

  it('refuses the same staff code twice in one branch (the second would replace the first)', () => {
    const plan = planPull({ employees: [staffEmp({ role: 'Admin', empCode: 'EMP43' }), staffEmp({ role: 'Operator', empCode: 'EMP43', name: 'Someone Else' })] }, { teachers })
    expect(plan.staff).toEqual([])
    expect(plan.problems).toHaveLength(2)
    expect(plan.problems[0].problem).toMatch(/EMP43.*twice/)
  })

  it('keeps the same code apart on the two branches (codes are per institute)', () => {
    const plan = planPull({ employees: [staffEmp({ role: 'Admin', empCode: 'EMP44' }), staffEmp({ role: 'Admin', empCode: 'EMP44', branch: 'APJ' })] }, { teachers })
    expect(plan.staff.map(s => s.branch)).toEqual(['LWS Pune', 'APJ'])
  })

  // Owner, 2026-12-19: Vilas Shinde is "Admin" in EIS and "Vilas Sir" in
  // Settings → Teachers. A role other than Faculty does not make someone staff
  // when they ARE a teacher; it only stops a guess by name.
  it('saves a non-Faculty member to their teacher record when a saved link names it', () => {
    const plan = planPull(
      { employees: [staffEmp({ role: 'Admin', empCode: 'EMP1', name: 'Mr. Vilas Shinde' })] },
      { teachers, links: [{ branch: 'LWS Pune', empCode: 'EMP1', teacherId: 't2' }] },
    )
    expect(plan.staff).toEqual([])
    expect(plan.problems).toEqual([])
    expect(plan.save).toMatchObject([{ teacherId: 't2', via: 'link', empCode: 'EMP1', eisName: 'Mr. Vilas Shinde', newLink: false }])
  })

  it('saves a non-Faculty member to their teacher record when their EIS email is the teacher\'s', () => {
    const plan = planPull({ employees: [emp({ role: 'Manager', name: 'Mr. Someone', email: 'Pranjali@x.com' })] }, { teachers })
    expect(plan.staff).toEqual([])
    expect(plan.save).toMatchObject([{ teacherId: 't2', via: 'email', newLink: true }])
  })

  it('uses a manual link for a non-Faculty member and saves it', () => {
    const plan = planPull(
      { employees: [staffEmp({ role: 'Operator', empCode: 'EMP12' })] },
      { teachers, manualLinks: [{ branch: 'LWS Pune', empCode: 'EMP12', teacherId: 't1' }] },
    )
    expect(plan.staff).toEqual([])
    expect(plan.save).toMatchObject([{ teacherId: 't1', via: 'link', newLink: true }])
  })

  it('never puts a non-Faculty member on a teacher by name alone: they stay staff', () => {
    const plan = planPull({ employees: [emp({ role: 'Admin', email: '' })] }, { teachers })
    expect(plan.save).toEqual([])
    expect(plan.problems).toEqual([])
    expect(plan.staff).toMatchObject([{ empCode: 'EMP34', name: 'Mr. Vishal Bangar' }])
  })

  it('reports a non-Faculty member whose saved link points at a deleted teacher', () => {
    const plan = planPull(
      { employees: [staffEmp({ role: 'Admin', empCode: 'EMP1' })] },
      { teachers, links: [{ branch: 'LWS Pune', empCode: 'EMP1', teacherId: 'gone' }] },
    )
    expect(plan.save).toEqual([])
    expect(plan.staff).toEqual([])
    expect(plan.problems[0]).toMatchObject({ empCode: 'EMP1', problem: expect.stringMatching(/no longer exists/) })
  })

  it('reports a non-Faculty member whose email two teachers share', () => {
    const twins = [...teachers, { id: 't3', name: 'Other', email: 'PRANJALI@x.com' }]
    const plan = planPull({ employees: [staffEmp({ role: 'Admin', email: 'pranjali@x.com' })] }, { teachers: twins })
    expect(plan.save).toEqual([])
    expect(plan.staff).toEqual([])
    expect(plan.problems[0].problem).toMatch(/more than one teacher/)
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
