// Leave requests waiting on a decision: whose, waiting on whom, for how long
// (owner, 2026-12-21). Pure. The superadmin's Leave tab and a manager's My Team
// page both read their queues through here, so "overdue" means one thing.
//
// Who may decide is the database's rule (teacher_leave_decide: the person's
// direct manager, or superadmin); this only shapes what is shown.

/** A request waiting longer than this many whole days is flagged. */
export const ESCALATE_AFTER_DAYS = 2

const DAY_MS = 24 * 60 * 60 * 1000

/** Whole days since appliedAt; 0 for an unknown or future time. */
export function daysWaiting(appliedAt, now = new Date()) {
  const t = Date.parse(appliedAt ?? '')
  if (Number.isNaN(t)) return 0
  return Math.max(0, Math.floor((now.getTime() - t) / DAY_MS))
}

const GONE = 'Someone no longer on the Staff page'

/**
 * Each pending request plus personName, managerName (null when they report to
 * nobody), days and overdue. people = the register ({ id, name, teacherId,
 * reportsTo }); a teacher is named from the live teacher record.
 */
export function describeLeaveQueue(pending, { people = [], teachers = [], now = new Date() } = {}) {
  const byId = new Map(people.map(p => [p.id, p]))
  const byTeacher = new Map(people.filter(p => p.teacherId).map(p => [p.teacherId, p]))
  const teacherName = new Map(teachers.map(t => [t.id, t.name]))
  const nameOf = p => (p?.teacherId && teacherName.get(p.teacherId)) || p?.name || null
  return (pending ?? []).map(l => {
    const person = (l.personId && byId.get(l.personId)) || (l.teacherId && byTeacher.get(l.teacherId)) || null
    const days = daysWaiting(l.appliedAt, now)
    return {
      ...l,
      personName: nameOf(person) ?? (l.teacherId && teacherName.get(l.teacherId)) ?? GONE,
      managerName: person?.reportsTo ? nameOf(byId.get(person.reportsTo)) : null,
      days,
      overdue: days > ESCALATE_AFTER_DAYS,
    }
  })
}

/**
 * A manager's view of the pending requests their RLS returns: forYou = their
 * direct reports' (they decide these), others = the rest of their team (view
 * only, with who it waits on). Their own request is in neither.
 */
export function splitTeamLeave(pending, { team = [], teachers = [], myId, now = new Date() } = {}) {
  const inTeam = new Map(team.map(p => [p.id, p]))
  const described = describeLeaveQueue(
    (pending ?? []).filter(l => l.personId && l.personId !== myId && inTeam.has(l.personId)),
    { people: team, teachers, now },
  )
  return {
    forYou: described.filter(l => inTeam.get(l.personId).direct),
    others: described.filter(l => !inTeam.get(l.personId).direct),
  }
}
