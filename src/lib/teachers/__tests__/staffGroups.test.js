import { describe, it, expect } from 'vitest'
import { groupStaff } from '../staffGroups.js'

const m = (branch, empCode, name, role = 'Admin') => ({ branch, empCode, name, role })

describe('groupStaff', () => {
  it('shows someone on EIS at both branches once, with both codes', () => {
    const groups = groupStaff([
      m('LWS Pune', 'EMP32', 'Mr. Rohit Mahajan'),
      m('APJ', 'EMP16', 'Mr. Rohit Mahajan'),
    ])
    expect(groups).toEqual([{
      key: 'APJ|EMP16,LWS Pune|EMP32',
      name: 'Mr. Rohit Mahajan',
      roles: ['Admin'],
      members: [
        { branch: 'APJ', empCode: 'EMP16', name: 'Mr. Rohit Mahajan', role: 'Admin' },
        { branch: 'LWS Pune', empCode: 'EMP32', name: 'Mr. Rohit Mahajan', role: 'Admin' },
      ],
    }])
  })

  it('matches the name with titles, dots and case ignored, and keeps the fuller spelling', () => {
    const [g] = groupStaff([m('APJ', 'EMP1', 'vilas shinde'), m('LWS Pune', 'EMP1', 'Mr. Vilas Shinde')])
    expect(g.name).toBe('Mr. Vilas Shinde')
    expect(g.members.map(x => x.branch)).toEqual(['APJ', 'LWS Pune'])
  })

  it('lists each role once, in branch order', () => {
    const [g] = groupStaff([m('LWS Pune', 'EMP3', 'Sumit Kumar', 'Manager'), m('APJ', 'EMP3', 'Sumit Kumar', 'Admin'), m('Other', 'EMP3', 'Sumit Kumar', 'Manager')])
    expect(g.roles).toEqual(['Admin', 'Manager'])
  })

  it('never merges two people who share a name in one branch', () => {
    const groups = groupStaff([
      m('LWS Pune', 'EMP50', 'Rahul Patil'),
      m('LWS Pune', 'EMP51', 'Rahul Patil'),
      m('APJ', 'EMP9', 'Rahul Patil'),
    ])
    expect(groups.map(g => g.key)).toEqual(['APJ|EMP9', 'LWS Pune|EMP50', 'LWS Pune|EMP51'])
  })

  it('keeps different names apart, sorted by name', () => {
    const groups = groupStaff([m('LWS Pune', 'EMP39', 'Ms. Poonam Salve'), m('APJ', 'EMP5', 'Mr. Dhananjay Kadam')])
    expect(groups.map(g => g.name)).toEqual(['Mr. Dhananjay Kadam', 'Ms. Poonam Salve'])
    expect(groups.map(g => g.members.length)).toEqual([1, 1])
  })

  it('returns nothing for no staff', () => {
    expect(groupStaff([])).toEqual([])
    expect(groupStaff(undefined)).toEqual([])
  })
})
