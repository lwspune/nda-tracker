// The dry-run / save report for an EIS staff-attendance pull, as lines of text.
// scripts/staff-attendance/save.js prints it; the decisions themselves are in
// pullPlan.js. Every employee is pulled (owner 2026-12-19): Faculty are saved
// to their teacher record, everyone else as staff, so nobody is "skipped".
//
// Pure; relative imports carry extensions (runs under plain Node).

const range = p => `${p.from}…${p.to}`
const days = p => `${String(p.days.length).padStart(2)} days, ${p.inOnly} not punched out`

/**
 * @param {{ save: object[], staff: object[], problems: object[] }} plan  from planPull
 * @param {{ apply: boolean, teachers: Array<{id, name}> }} opts
 * @returns {string[]}
 */
export function describePlan(plan, { apply, teachers = [] }) {
  const { save = [], staff = [], problems = [] } = plan
  const lines = [
    `${apply ? 'SAVING' : 'DRY RUN'} — ${save.length} teacher(s), ${staff.length} staff, ${problems.length} problem(s)`,
  ]

  if (save.length) {
    lines.push('', 'Teachers:')
    for (const s of save) {
      lines.push(`  ✓ ${s.teacherName.padEnd(24)} ${s.branch} ${s.empCode.padEnd(6)} ${range(s)}  ${days(s)}  (by ${s.via}${s.newLink ? ', new link' : ''})`)
    }
  }

  if (staff.length) {
    lines.push('', 'Staff:')
    for (const s of staff) {
      lines.push(`  ✓ ${s.name.padEnd(24)} ${(s.role || '—').padEnd(11)} ${s.branch} ${s.empCode.padEnd(6)} ${range(s)}  ${days(s)}`)
    }
  }

  if (problems.length) {
    lines.push('', 'Problems (saved not at all):')
    for (const p of problems) lines.push(`  ✗ ${p.name} (${p.branch} ${p.empCode}): ${p.problem}`)
    lines.push('', '  To resolve a teacher by hand: --link="<branch>:<emp code>=<teacher id>". Teacher ids:')
    for (const t of teachers) lines.push(`    ${t.id}  ${t.name}`)
  }

  return lines
}
