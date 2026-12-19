import { describe, it, expect } from 'vitest'
import { describePlan } from '../pullReport.js'

const teacher = {
  teacherId: 't1', teacherName: 'Vishal Bangar', via: 'email', branch: 'LWS Pune', empCode: 'EMP34',
  eisName: 'Mr. Vishal Bangar', from: '2026-12-01', to: '2026-12-19',
  days: [{ date: '2026-12-02', punches: ['10:37', '17:25'] }, { date: '2026-12-03', punches: ['10:41'] }],
  inOnly: 1, newLink: false,
}
const staffer = {
  branch: 'APJ', empCode: 'EMP40', name: 'Ms. Asha Rao', role: 'Marketing',
  from: '2026-12-01', to: '2026-12-19',
  days: [{ date: '2026-12-02', punches: ['09:58', '18:02'] }], inOnly: 0,
}
const teachers = [{ id: 't1', name: 'Vishal Bangar' }]
const empty = { save: [], staff: [], problems: [] }

describe('describePlan', () => {
  it('heads the report with teachers, staff and problems counted', () => {
    const lines = describePlan({ save: [teacher], staff: [staffer], problems: [] }, { apply: false, teachers })
    expect(lines[0]).toBe('DRY RUN — 1 teacher(s), 1 staff, 0 problem(s)')
    expect(describePlan(empty, { apply: true, teachers })[0]).toBe('SAVING — 0 teacher(s), 0 staff, 0 problem(s)')
  })

  it('never mentions people skipped as not Faculty: everyone is pulled now', () => {
    const text = describePlan({ save: [teacher], staff: [staffer], problems: [] }, { apply: false, teachers }).join('\n')
    expect(text).not.toMatch(/not Faculty|undefined/)
  })

  it('lists each teacher with how they matched', () => {
    const text = describePlan({ ...empty, save: [{ ...teacher, newLink: true }] }, { apply: false, teachers }).join('\n')
    expect(text).toContain('Vishal Bangar')
    expect(text).toContain('LWS Pune EMP34')
    expect(text).toContain('2026-12-01…2026-12-19')
    expect(text).toContain(' 2 days, 1 not punched out')
    expect(text).toContain('(by email, new link)')
  })

  it('lists each staff member under Staff with their role, branch, code, range and days', () => {
    const lines = describePlan({ ...empty, staff: [staffer] }, { apply: false, teachers })
    const at = lines.indexOf('Staff:')
    expect(at).toBeGreaterThan(0)
    const line = lines[at + 1]
    expect(line).toContain('Ms. Asha Rao')
    expect(line).toContain('Marketing')
    expect(line).toContain('APJ EMP40')
    expect(line).toContain('2026-12-01…2026-12-19')
    expect(line).toContain(' 1 days, 0 not punched out')
  })

  it('says when a staff member had no swipes in the range rather than hiding them', () => {
    const lines = describePlan({ ...empty, staff: [{ ...staffer, days: [] }] }, { apply: false, teachers })
    expect(lines.join('\n')).toContain(' 0 days, 0 not punched out')
  })

  it('leaves out the Staff and Teachers headings when there are none', () => {
    const lines = describePlan(empty, { apply: false, teachers })
    expect(lines).not.toContain('Staff:')
    expect(lines).not.toContain('Teachers:')
  })

  it('names every problem and, only then, how to link one by hand with the teacher ids', () => {
    const quiet = describePlan({ ...empty, save: [teacher] }, { apply: false, teachers }).join('\n')
    expect(quiet).not.toContain('--link')

    const problems = [{ name: 'Mr. X', branch: 'LWS Pune', empCode: 'EMP9', problem: 'Matches no teacher (by saved link, email or name).' }]
    const text = describePlan({ ...empty, problems }, { apply: false, teachers }).join('\n')
    expect(text).toContain('✗ Mr. X (LWS Pune EMP9): Matches no teacher')
    expect(text).toContain('--link="<branch>:<emp code>=<teacher id>"')
    expect(text).toContain('t1  Vishal Bangar')
  })
})
