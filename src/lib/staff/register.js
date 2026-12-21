// The staff register as a tree (Settings → Staff, owner 2026-12-21). Pure; the
// rules that matter live in the database (staff_people_guard): these helpers
// only shape what is shown and which managers a picker offers.
//
// A person is { id, name, designation, teacherId, reportsTo, status }. Relative
// imports carry extensions.

import { groupStaff } from '../teachers/staffGroups.js'

const byName = (a, b) => String(a.displayName ?? a.name).localeCompare(String(b.displayName ?? b.name))

/**
 * Adds displayName, kind ('teacher' | 'staff' | 'other') and a one-line detail.
 * A teacher is named from the live teacher record, so a rename in
 * Settings → Teachers shows here at once; the stored name is the fallback.
 */
export function describePeople(people, { teachers = [], staff = [] } = {}) {
  const teacherById = new Map((teachers ?? []).map(t => [t.id, t]))
  const staffByPerson = new Map()
  for (const s of staff ?? []) {
    if (!s.personId) continue
    staffByPerson.set(s.personId, [...(staffByPerson.get(s.personId) ?? []), s])
  }
  return (people ?? []).map(p => {
    if (p.teacherId) {
      const t = teacherById.get(p.teacherId)
      return { ...p, displayName: t?.name || p.name, kind: 'teacher', detail: t ? 'Teacher' : 'Teacher record removed' }
    }
    const rows = staffByPerson.get(p.id)
    if (rows?.length) {
      const roles = [...new Set(rows.map(r => r.role).filter(Boolean))].join(' / ')
      const branches = [...new Set(rows.map(r => r.branch))].sort().join(', ')
      return { ...p, displayName: p.name, kind: 'staff', detail: [roles, branches].filter(Boolean).join(' · ') }
    }
    return { ...p, displayName: p.name, kind: 'other', detail: 'Not in EIS or the timetable' }
  })
}

/**
 * [{ person, children[] }], top level = people with no manager in the list.
 * People who have left are left out unless includeLeft. Each person appears
 * once: a loop (which the database refuses) is broken rather than followed.
 */
export function buildOrgTree(people, { includeLeft = false } = {}) {
  const shown = (people ?? []).filter(p => includeLeft || p.status !== 'left')
  const ids = new Set(shown.map(p => p.id))
  const kids = new Map()
  for (const p of shown) {
    if (!p.reportsTo || !ids.has(p.reportsTo)) continue
    kids.set(p.reportsTo, [...(kids.get(p.reportsTo) ?? []), p])
  }
  const placed = new Set()
  const grow = p => {
    placed.add(p.id)
    const children = (kids.get(p.id) ?? []).filter(c => !placed.has(c.id)).sort(byName)
    return { person: p, children: children.map(grow) }
  }
  const tops = shown.filter(p => !p.reportsTo || !ids.has(p.reportsTo)).sort(byName).map(grow)
  // Anyone not reached from a top sits in a loop: show them at the top.
  const stranded = shown.filter(p => !placed.has(p.id)).sort(byName)
  for (const p of stranded) if (!placed.has(p.id)) tops.push(grow(p))
  return tops
}

/** Ids of everyone below `id`, at every level. */
export function reportsBelow(people, id) {
  const below = new Set()
  const queue = [id]
  while (queue.length) {
    const cur = queue.shift()
    for (const p of people ?? []) {
      if (p.reportsTo === cur && !below.has(p.id) && p.id !== id) {
        below.add(p.id)
        queue.push(p.id)
      }
    }
  }
  return below
}

/** Who `id` may report to: active people, never themselves or anyone below them. */
export function managerOptions(people, id) {
  const below = reportsBelow(people, id)
  return (people ?? []).filter(p => p.status === 'active' && p.id !== id && !below.has(p.id)).sort(byName)
}

/** Map of person id → how many active people report to them directly. */
export function directReportCounts(people) {
  const counts = new Map()
  for (const p of people ?? []) {
    if (p.status !== 'active' || !p.reportsTo) continue
    counts.set(p.reportsTo, (counts.get(p.reportsTo) ?? 0) + 1)
  }
  return counts
}

/**
 * Teacher records and EIS staff with no register row yet: a teacher added in
 * Settings → Teachers, or someone a new EIS pull found. EIS rows are grouped
 * into people the way the Teachers page groups them (groupStaff).
 */
export function missingFromRegister({ teachers = [], staff = [], people = [] }) {
  const registered = new Set((people ?? []).map(p => p.teacherId).filter(Boolean))
  return {
    teachers: (teachers ?? [])
      .filter(t => t?.id && !registered.has(t.id))
      .map(t => ({ teacherId: t.id, name: t.name || t.id })),
    staff: groupStaff((staff ?? []).filter(s => !s.personId)),
  }
}
