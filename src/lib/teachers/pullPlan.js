// What an EIS pull would save, decided before anything is written. The pull
// (.claude/skills/staff-attendance) reads each Faculty member's Punch Detail
// table into a JSON file; scripts/staff-attendance/save.js loads the teachers
// and saved links, calls this, prints the plan, and writes only with --apply.
//
// An employee with any problem — no teacher, two teachers, an unreadable row,
// a day outside the range the page was set to — is saved NOT AT ALL, and named
// in `problems`. Half of a teacher's month would read as "no punch" on the
// missing days, which is worse than "not pulled yet".
//
// Pure; relative imports carry extensions (runs under plain Node).

import { parsePunchDetail, matchEisEmployee } from './eisPunches.js'

const ISO = /^\d{4}-\d{2}-\d{2}$/
const FACULTY = 'faculty'

/** "LWS Pune:EMP7=t2" → { branch, empCode, teacherId }; null if malformed. */
export function parseLinkArg(arg) {
  const m = /^([^:=]+):([^:=]+)=(.+)$/.exec(String(arg ?? '').trim())
  if (!m) return null
  const [branch, empCode, teacherId] = m.slice(1).map(s => s.trim())
  return branch && empCode && teacherId ? { branch, empCode, teacherId } : null
}

/**
 * @param {{ employees: Array<{branch, empCode, name, email, role, from, to, headers, rows}> }} pull
 * @param {{ teachers, links?, manualLinks? }} ctx
 * @returns {{ save: object[], skipped: object[], problems: object[] }}
 */
export function planPull(pull, { teachers = [], links = [], manualLinks = [] } = {}) {
  const save = []
  const skipped = []
  const problems = []
  const byId = new Map(teachers.map(t => [t.id, t]))
  const known = new Set(links.map(l => `${l.branch}|${l.empCode}`))
  const allLinks = [...manualLinks, ...links.filter(l => !manualLinks.some(m => m.branch === l.branch && m.empCode === l.empCode))]

  for (const emp of pull?.employees ?? []) {
    const who = { empCode: emp.empCode, name: emp.name, branch: emp.branch }
    if (String(emp.role ?? '').trim().toLowerCase() !== FACULTY) {
      skipped.push({ ...who, role: emp.role ?? '' })
      continue
    }
    const fail = problem => problems.push({ ...who, problem })

    if (!ISO.test(emp.from ?? '') || !ISO.test(emp.to ?? '') || emp.to < emp.from) {
      fail('No date range: the page\'s Date From / Date To were not captured.')
      continue
    }

    let parsed
    try {
      parsed = parsePunchDetail({ headers: emp.headers, rows: emp.rows })
    } catch (e) {
      fail(e.message)
      continue
    }
    if (parsed.errors.length) { fail(parsed.errors.join('; ')); continue }
    const outside = parsed.days.find(d => d.date < emp.from || d.date > emp.to)
    if (outside) { fail(`${outside.date} is outside the range ${emp.from} – ${emp.to}.`); continue }

    const match = matchEisEmployee(emp, { teachers, links: allLinks })
    if (!match.teacherId) {
      const names = (match.candidates ?? []).map(id => byId.get(id)?.name ?? id).join(', ')
      fail({
        none: 'Matches no teacher (by saved link, email or name).',
        ambiguous: `Matches more than one teacher: ${names}.`,
        'stale-link': 'Its saved link points at a teacher record that no longer exists.',
      }[match.reason])
      continue
    }

    save.push({
      teacherId: match.teacherId,
      teacherName: byId.get(match.teacherId)?.name ?? match.teacherId,
      via: match.via,
      branch: emp.branch,
      empCode: emp.empCode,
      eisName: emp.name,
      from: emp.from,
      to: emp.to,
      days: parsed.days.map(d => ({ date: d.date, punches: d.punches, eisStatus: d.eisStatus })),
      inOnly: parsed.days.filter(d => !d.outTime).length,
      newLink: !known.has(`${emp.branch}|${emp.empCode}`),
    })
  }

  // One teacher per branch per pull: two EIS employees landing on the same
  // record means one of the matches is wrong, and the second save would
  // replace the first's days.
  const seen = new Map()
  for (const s of save) {
    const key = `${s.branch}|${s.teacherId}`
    seen.set(key, [...(seen.get(key) ?? []), s])
  }
  const clash = new Set()
  for (const group of seen.values()) {
    if (group.length < 2) continue
    for (const s of group) {
      clash.add(s)
      problems.push({
        empCode: s.empCode, name: s.eisName, branch: s.branch,
        problem: `${group.map(g => g.empCode).join(' and ')} both match ${s.teacherName}.`,
      })
    }
  }

  return { save: save.filter(s => !clash.has(s)), skipped, problems }
}
