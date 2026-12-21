import { describe, it, expect } from 'vitest'
import {
  describePeople, buildOrgTree, reportsBelow, managerOptions, missingFromRegister, directReportCounts,
} from '../register.js'

const P = (id, name, extra = {}) => ({ id, name, designation: null, teacherId: null, reportsTo: null, status: 'active', ...extra })

describe('describePeople', () => {
  const teachers = [{ id: 't1', name: 'Vishal Bangar' }]
  const staff = [
    { branch: 'APJ', empCode: 'EMP16', name: 'Mr. Rohit Mahajan', role: 'Admin', personId: 'p2' },
    { branch: 'LWS Pune', empCode: 'EMP32', name: 'Mr. Rohit Mahajan', role: 'Admin', personId: 'p2' },
  ]

  it('names a teacher from the live teacher record, not the stored copy', () => {
    const [p] = describePeople([P('p1', 'Old Name', { teacherId: 't1' })], { teachers, staff })
    expect(p.displayName).toBe('Vishal Bangar')
    expect(p.kind).toBe('teacher')
    expect(p.detail).toBe('Teacher')
  })

  it('flags a person whose teacher record was deleted, keeping the stored name', () => {
    const [p] = describePeople([P('p1', 'Gone Teacher', { teacherId: 'tX' })], { teachers, staff })
    expect(p.displayName).toBe('Gone Teacher')
    expect(p.detail).toBe('Teacher record removed')
  })

  it('describes EIS staff by role and every branch they are listed at', () => {
    const [p] = describePeople([P('p2', 'Mr. Rohit Mahajan')], { teachers, staff })
    expect(p.kind).toBe('staff')
    expect(p.detail).toBe('Admin · APJ, LWS Pune')
  })

  it('describes a person in no system plainly', () => {
    const [p] = describePeople([P('p3', 'Director')], { teachers, staff })
    expect(p.kind).toBe('other')
    expect(p.detail).toBe('Not in EIS or the timetable')
  })
})

describe('buildOrgTree', () => {
  const people = [
    P('boss', 'Zara Boss'),
    P('a', 'Amit', { reportsTo: 'boss' }),
    P('b', 'Bela', { reportsTo: 'boss' }),
    P('c', 'Chetan', { reportsTo: 'a' }),
    P('solo', 'Mira'),
    P('gone', 'Gita', { status: 'left', reportsTo: 'boss' }),
  ].map(p => ({ ...p, displayName: p.name }))

  it('nests people under their manager, each level sorted by name', () => {
    const tree = buildOrgTree(people)
    expect(tree.map(n => n.person.id)).toEqual(['solo', 'boss'])
    const boss = tree[1]
    expect(boss.children.map(n => n.person.id)).toEqual(['a', 'b'])
    expect(boss.children[0].children.map(n => n.person.id)).toEqual(['c'])
  })

  it('leaves out people who have left unless asked', () => {
    expect(buildOrgTree(people)[1].children.map(n => n.person.id)).not.toContain('gone')
    const all = buildOrgTree(people, { includeLeft: true })
    expect(all[1].children.map(n => n.person.id)).toContain('gone')
  })

  it('puts someone whose manager is not in the list at the top, never drops them', () => {
    const tree = buildOrgTree([{ ...P('x', 'Xavier', { reportsTo: 'missing' }), displayName: 'Xavier' }])
    expect(tree.map(n => n.person.id)).toEqual(['x'])
  })

  it('cannot spin forever on a loop the database should never hold', () => {
    const loop = [P('a', 'A', { reportsTo: 'b' }), P('b', 'B', { reportsTo: 'a' })].map(p => ({ ...p, displayName: p.name }))
    const flat = []
    const walk = nodes => nodes.forEach(n => { flat.push(n.person.id); walk(n.children) })
    walk(buildOrgTree(loop))
    expect(flat.sort()).toEqual(['a', 'b'])
  })
})

describe('reportsBelow / managerOptions', () => {
  const people = [
    P('boss', 'Boss'), P('a', 'Amit', { reportsTo: 'boss' }), P('c', 'Chetan', { reportsTo: 'a' }),
    P('x', 'Xena'), P('gone', 'Gita', { status: 'left' }),
  ].map(p => ({ ...p, displayName: p.name }))

  it('finds everyone below a person at every level', () => {
    expect([...reportsBelow(people, 'boss')].sort()).toEqual(['a', 'c'])
    expect([...reportsBelow(people, 'c')]).toEqual([])
  })

  it('offers active people only, never the person or anyone below them', () => {
    expect(managerOptions(people, 'a').map(p => p.id)).toEqual(['boss', 'x'])
    expect(managerOptions(people, 'boss').map(p => p.id)).toEqual(['x'])
  })

  it('counts direct reports among active people', () => {
    const counts = directReportCounts(people)
    expect(counts.get('boss')).toBe(1)
    expect(counts.get('a')).toBe(1)
    expect(counts.get('x')).toBeUndefined()
  })
})

describe('missingFromRegister', () => {
  it('lists teacher records and EIS people that have no register row', () => {
    const teachers = [{ id: 't1', name: 'In Register' }, { id: 't2', name: 'New Teacher' }]
    const people = [P('p1', 'In Register', { teacherId: 't1' })]
    const staff = [
      { branch: 'APJ', empCode: 'EMP7', name: 'Mr. Om Prakash', role: 'Manager', personId: 'p9' },
      { branch: 'APJ', empCode: 'EMP17', name: 'Ms. Monika Negi', role: 'Marketing', personId: null },
      { branch: 'LWS Pune', empCode: 'EMP36', name: 'Monika Negi', role: 'Marketing', personId: null },
    ]
    const missing = missingFromRegister({ teachers, staff, people })
    expect(missing.teachers).toEqual([{ teacherId: 't2', name: 'New Teacher' }])
    expect(missing.staff).toHaveLength(1)
    expect(missing.staff[0].name).toBe('Ms. Monika Negi')
    expect(missing.staff[0].members.map(m => m.empCode)).toEqual(['EMP17', 'EMP36'])
  })

  it('skips a teacher record with no id', () => {
    expect(missingFromRegister({ teachers: [{ name: 'No id' }], staff: [], people: [] }).teachers).toEqual([])
  })
})
