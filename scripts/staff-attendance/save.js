// Save an EIS staff-attendance pull. Usage:
//
//   npm run staff:save -- <pull.json>                       dry run: print the plan, write nothing
//   npm run staff:save -- <pull.json> --apply               write it
//   npm run staff:save -- <pull.json> --link="LWS Pune:EMP7=<teacher id>" [--link=…]
//
// <pull.json> is what the staff-attendance skill reads off EIS (one entry per
// employee: branch, empCode, name, email, role, from, to, headers, rows) — see
// .claude/skills/staff-attendance/SKILL.md. Keep it in the session scratchpad,
// never in the repo: it holds staff names and emails.
//
// Every decision is in src/lib/teachers/pullPlan.js (tested). This file only
// loads, prints and writes. Writes go through teacher_attendance_replace, which
// replaces each teacher's days for the pulled range in one transaction and
// records the range, so a re-run is harmless.
import { readFileSync } from 'node:fs'
import { serviceClient, fail } from '../grading/_client.js'
import { planPull, parseLinkArg } from '../../src/lib/teachers/pullPlan.js'

const PULLED_BY = 'eis-pull'

async function main() {
  const file = process.argv.slice(2).find(a => !a.startsWith('--'))
  if (!file) throw new Error('Give the pull file: npm run staff:save -- <pull.json> [--apply]')
  const apply = process.argv.includes('--apply')
  const manualLinks = process.argv
    .filter(a => a.startsWith('--link='))
    .map(a => {
      const link = parseLinkArg(a.slice('--link='.length))
      if (!link) throw new Error(`Cannot read ${a}: use --link="<branch>:<emp code>=<teacher id>"`)
      return link
    })

  const pull = JSON.parse(readFileSync(file, 'utf8'))
  const db = serviceClient()

  const [{ data: state, error: e1 }, { data: linkRows, error: e2 }] = await Promise.all([
    db.from('faculty_state').select('data').eq('id', 1).single(),
    db.from('teacher_eis_links').select('branch, emp_code, teacher_id'),
  ])
  if (e1) throw new Error(`Could not read the teacher list: ${e1.message}`)
  if (e2) throw new Error(`Could not read the EIS links: ${e2.message}`)
  const teachers = state?.data?.timetableTeachers ?? []
  const links = (linkRows ?? []).map(l => ({ branch: l.branch, empCode: l.emp_code, teacherId: l.teacher_id }))
  const known = new Set(teachers.map(t => t.id))
  for (const l of manualLinks) {
    if (!known.has(l.teacherId)) throw new Error(`--link: no teacher record has id "${l.teacherId}"`)
  }

  const plan = planPull(pull, { teachers, links, manualLinks })

  console.log(`\n${apply ? 'SAVING' : 'DRY RUN'} — ${plan.save.length} to save, ${plan.problems.length} problem(s), ${plan.skipped.length} not Faculty\n`)
  for (const s of plan.save) {
    console.log(`  ✓ ${s.teacherName.padEnd(24)} ${s.branch} ${s.empCode.padEnd(6)} ${s.from}…${s.to}  ${String(s.days.length).padStart(2)} days, ${s.inOnly} not punched out  (by ${s.via}${s.newLink ? ', new link' : ''})`)
  }
  for (const p of plan.problems) console.log(`  ✗ ${p.name} (${p.branch} ${p.empCode}): ${p.problem}`)
  if (plan.problems.length) {
    console.log('\n  To resolve one by hand: --link="<branch>:<emp code>=<teacher id>". Teacher ids:')
    for (const t of teachers) console.log(`    ${t.id}  ${t.name}`)
  }

  if (!apply) { console.log('\nNothing written. Re-run with --apply to save.'); return }

  let written = 0
  for (const s of plan.save) {
    const { error } = await db.rpc('teacher_attendance_replace', {
      p_teacher_id: s.teacherId, p_branch: s.branch, p_from: s.from, p_to: s.to,
      p_days: s.days, p_emp_code: s.empCode, p_pulled_by: PULLED_BY,
    })
    if (error) { console.error(`  ✗ ${s.teacherName}: ${error.message}`); continue }
    written++
    if (s.newLink) {
      const { error: le } = await db.from('teacher_eis_links').upsert(
        { branch: s.branch, emp_code: s.empCode, teacher_id: s.teacherId, eis_name: s.eisName },
        { onConflict: 'branch,emp_code' },
      )
      if (le) console.error(`  ! ${s.teacherName}: saved, but the EIS link was not: ${le.message}`)
    }
  }
  console.log(`\nSaved ${written} of ${plan.save.length}.`)
  if (written < plan.save.length) process.exitCode = 1
}

main().catch(fail)
