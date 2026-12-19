// Other staff as people, not EIS rows (owner, 2026-12-19). EIS keeps one
// employee per branch, sometimes under a different code in each (Rohit
// Mahajan is EMP16 at APJ and EMP32 at LWS Pune), so the same person arrived
// twice. Rows with the same name, titles ignored, are one person, but never
// two rows in one branch: that is two people who share a name.
//
// Display only: staff_members keeps one row per branch + code, which is what
// the pull writes against. Pure; relative imports carry extensions.

import { normalizePersonName } from './eisPunches.js'

const byBranch = (a, b) => String(a.branch).localeCompare(String(b.branch)) || String(a.empCode).localeCompare(String(b.empCode))

function toGroup(members) {
  const sorted = [...members].sort(byBranch)
  const name = sorted.reduce((best, x) => (String(x.name).length > String(best).length ? x.name : best), sorted[0].name)
  return {
    key: sorted.map(x => `${x.branch}|${x.empCode}`).join(','),
    name,
    roles: [...new Set(sorted.map(x => x.role).filter(Boolean))],
    members: sorted,
  }
}

/** [{ branch, empCode, name, role }] → [{ key, name, roles[], members[] }], by name. */
export function groupStaff(staff) {
  const byName = new Map()
  for (const s of staff ?? []) {
    const k = normalizePersonName(s.name) || `${s.branch}|${s.empCode}`
    byName.set(k, [...(byName.get(k) ?? []), s])
  }
  const groups = []
  for (const members of byName.values()) {
    const branches = members.map(x => x.branch)
    if (new Set(branches).size === branches.length) groups.push(toGroup(members))
    else for (const x of members) groups.push(toGroup([x]))
  }
  return groups.sort((a, b) =>
    normalizePersonName(a.name).localeCompare(normalizePersonName(b.name)) || a.key.localeCompare(b.key))
}
