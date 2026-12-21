import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { STAFF_PERMISSIONS, hasPermission, TIMETABLE_EDIT_KEYS, PERMISSION_PAGES, pagesOpenedBy } from '../staffPermissions'

const KEYS = ['hostel', 'timetable', 'reports', 'results', 'attendanceLogs', 'fees']
const MIGRATIONS = join(__dirname, '../../../supabase/migrations')

// The newest migration that (re)defines a function is the one in force.
function latestDefinition(fn) {
  const files = readdirSync(MIGRATIONS).filter(f => f.endsWith('.sql')).sort()
  for (const f of files.reverse()) {
    const sql = readFileSync(join(MIGRATIONS, f), 'utf8')
    const at = sql.search(new RegExp(`create or replace function public\\.${fn}\\(`, 'i'))
    if (at >= 0) return { file: f, sql: sql.slice(at, sql.indexOf('$$;', sql.indexOf('$$', at) + 2) + 3) }
  }
  return { file: null, sql: '' }
}

describe('STAFF_PERMISSIONS registry', () => {
  it('lists hostel, timetable, reports, results, attendance logs and fees, each with a label', () => {
    expect(STAFF_PERMISSIONS.map(p => p.key)).toEqual(KEYS)
    for (const p of STAFF_PERMISSIONS) {
      expect(p.label).toBeTruthy()
      expect(p.description).toBeTruthy()
    }
  })

  it('names the page each permission opens for staff who do not teach', () => {
    expect(Object.keys(PERMISSION_PAGES).sort()).toEqual([...KEYS].sort())
    expect(pagesOpenedBy(['fees', 'hostel'])).toEqual(new Set(['fees', 'hostelAttendance']))
    expect(pagesOpenedBy(null)).toEqual(new Set())
  })
})

describe('hasPermission', () => {
  const access = { personId: 'p1', teacherId: 't1', permissions: ['timetable', 'fees'] }

  it('grants exactly what the signed-in person holds', () => {
    expect(hasPermission(access, 'timetable')).toBe(true)
    expect(hasPermission(access, 'fees')).toBe(true)
    expect(hasPermission(access, 'hostel')).toBe(false)
  })

  it('falls closed when there is no access, or it is malformed', () => {
    expect(hasPermission(null, 'fees')).toBe(false)
    expect(hasPermission(undefined, 'fees')).toBe(false)
    expect(hasPermission({}, 'fees')).toBe(false)
    expect(hasPermission({ permissions: 'fees' }, 'fees')).toBe(false)
  })

  // A typo'd key would otherwise deny forever with nothing to say why.
  it('throws on an unknown permission key', () => {
    expect(() => hasPermission(access, 'timetables')).toThrow(/unknown permission/i)
  })
})

describe('staff_roles migration agrees with the client', () => {
  const file = readdirSync(MIGRATIONS).find(f => f.endsWith('_staff_roles.sql'))
  const sql = file ? readFileSync(join(MIGRATIONS, file), 'utf8') : ''

  it('allows exactly the client\'s permission keys, everywhere it lists them', () => {
    const lists = [...sql.matchAll(/<@ array\[([^\]]*)\]::text\[\]/g)].map(m =>
      m[1].split(',').map(s => s.trim().replace(/^'|'$/g, '')))
    expect(lists.length).toBeGreaterThanOrEqual(4)
    for (const l of lists) expect(l).toEqual(KEYS)
  })

  // The one-time copy from the teacher-record switches. A wrong pair would
  // silently move someone's grant to another permission.
  it('copies each old teacher-record switch to its own key', () => {
    for (const [field, key] of [['hostelAccess', 'hostel'], ['timetableAccess', 'timetable'], ['reportsAccess', 'reports'],
      ['resultsAccess', 'results'], ['attendanceLogsAccess', 'attendanceLogs'], ['feesAccess', 'fees']]) {
      expect(sql).toContain(`('${field}','${key}')`)
    }
  })

  it('reads the role from app_metadata, never user_metadata', () => {
    const code = sql.replace(/--.*$/gm, '')
    expect(code).toContain("'app_metadata'")
    expect(code).not.toContain('user_metadata')
  })
})

describe('the permission checks in force ask staff_has_permission', () => {
  it('save_timetable checks the timetable permission and accepts exactly the client\'s keys', () => {
    const { file, sql } = latestDefinition('save_timetable')
    expect(file).toMatch(/_staff_roles\.sql$/)
    expect(sql).toContain("public.staff_has_permission('timetable')")
    expect(sql).not.toContain('timetableAccess')
    const m = sql.match(/v_allowed\s+constant\s+text\[\]\s*:=\s*array\[([^\]]*)\]/i)
    const allowed = m[1].split(',').map(s => s.trim().replace(/^'|'$/g, ''))
    // Exact equality: the teacher list must never be writable from a teacher account.
    expect(TIMETABLE_EDIT_KEYS).toEqual(['timetables', 'timetableMappings', 'examSchedules'])
    expect(allowed).toEqual(TIMETABLE_EDIT_KEYS)
  })

  it('is_fee_staff checks the fees permission', () => {
    const { file, sql } = latestDefinition('is_fee_staff')
    expect(file).toMatch(/_staff_roles\.sql$/)
    expect(sql).toContain("public.staff_has_permission('fees')")
    expect(sql).not.toContain('feesAccess')
  })
})

// Fee tables are superadmin-only by RLS. Their staff policies (still the ones
// this migration created) open them through is_fee_staff(), which now asks
// staff_has_permission('fees') — pinned above.
describe('fee staff migration agrees with the client', () => {
  const dir = join(__dirname, '../../../supabase/migrations')
  const file = readdirSync(dir).find(f => f.endsWith('_fee_staff_access.sql'))
  const sql = file ? readFileSync(join(dir, file), 'utf8') : ''

  it('exists', () => {
    expect(file).toBeTruthy()
  })

  it('reads the role from app_metadata, never user_metadata', () => {
    expect(sql).toContain("auth.jwt() -> 'app_metadata' ->> 'role'")
    expect(sql).not.toMatch(/user_metadata/)
  })

  it('lets fee staff read every fee table but write only call notes, in their own name', () => {
    for (const t of ['fee_imports', 'fee_dues', 'fee_reminders', 'fee_call_notes']) {
      expect(sql).toMatch(new RegExp(`on public\\.${t}\\s+for select to authenticated\\s+using \\(\\(select public\\.is_fee_staff\\(\\)\\)\\)`))
    }
    expect(sql).toMatch(/on public\.fee_call_notes\s+for insert to authenticated/)
    expect(sql).toContain("created_by = (auth.jwt() ->> 'email')")
    expect(sql).not.toMatch(/for (update|delete|all)/)
  })
})
