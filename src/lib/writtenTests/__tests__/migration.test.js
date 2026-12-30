import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { WRITTEN_TESTS_BUCKET, ALL_TYPES, MAX_FILE_BYTES, TEST_STATUSES, ROUND_STATUSES, MAX_FILES } from '../upload'
import { OUTCOMES } from '../report'
import { MAX_COMMENT_CHARS, MAX_NOTE_CHARS } from '../review'
import { MAX_BATCH_CHARS } from '../upload'
import { DRIVE_LINK_PATTERN } from '../driveLink'
import { CAUSES } from '../../assignments/grade.js'

// The database repeats the rules the JS checks, and is the actual boundary.
const dir = join(process.cwd(), 'supabase', 'migrations')
const file = readdirSync(dir).find(f => f.endsWith('_written_tests.sql'))
const flat = (file ? readFileSync(join(dir, file), 'utf8') : '').replace(/\s+/g, ' ')
const list = xs => xs.map(x => `'${x}'`).join(', ')

describe('written tests migration', () => {
  it('exists, with its behaviour check', () => {
    expect(file).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_tests.sql')
  })

  it('creates the bucket private, with the JS size and type limits', () => {
    expect(flat).toContain(`('${WRITTEN_TESTS_BUCKET}', '${WRITTEN_TESTS_BUCKET}', false, ${MAX_FILE_BYTES}, ARRAY[${list(ALL_TYPES)}])`)
  })

  it('allows exactly the JS outcomes and causes', () => {
    expect(flat).toContain(`ai_outcome IN (${list(OUTCOMES)})`)
    expect(flat).toContain(`cause IN (${list(CAUSES)})`)
  })

  it('caps the files, the comment and the note as the JS does', () => {
    expect(flat).toContain(`jsonb_array_length(paper_files) <= ${MAX_FILES.paper}`)
    expect(flat).toContain(`jsonb_array_length(files) <= ${MAX_FILES.sheet}`)
    expect(flat).toContain(`length(btrim(teacher_comment)) BETWEEN 1 AND ${MAX_COMMENT_CHARS}`)
    expect(flat).toContain(`length(btrim(student_note)) BETWEEN 1 AND ${MAX_NOTE_CHARS}`)
  })

  it('turns RLS on for every table and lets only the service role save a report', () => {
    for (const t of ['written_tests', 'written_test_sheets', 'written_test_grades', 'written_test_page_marks']) {
      expect(flat).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`)
    }
    expect(flat).toContain('REVOKE ALL ON FUNCTION public.written_test_save_report(text, jsonb, jsonb) FROM public, anon, authenticated')
    expect(flat).not.toMatch(/ON public\.written_test_grades FOR (INSERT|UPDATE|DELETE|ALL)/)
  })
})

// 2026-12-28: inside `EXISTS (SELECT 1 FROM public.written_tests t ...)` a bare
// `name` binds to the test's name, not the file path, so every staff upload was
// refused. The storage policies must name `objects.name`.
describe('written tests storage fix', () => {
  const fix = readdirSync(dir).find(f => f.endsWith('_written_tests_storage_fix.sql'))
  const sql = (fix ? readFileSync(join(dir, fix), 'utf8') : '').replace(/\s+/g, ' ')

  it('exists, with its behaviour check', () => {
    expect(fix).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_tests_storage.sql')
  })

  it('recreates insert, update and delete reading the file path as objects.name only', () => {
    for (const p of ['insert', 'update', 'delete']) {
      expect(sql).toContain(`DROP POLICY IF EXISTS written_tests_files_${p} ON storage.objects`)
      expect(sql).toContain(`CREATE POLICY written_tests_files_${p} ON storage.objects`)
    }
    const policies = sql.slice(sql.indexOf('CREATE POLICY'))
    expect(policies.match(/storage\.foldername\(objects\.name\)/g)).toHaveLength(6)
    expect(policies).not.toMatch(/storage\.foldername\(name\)/)
  })
})

// 2026-12-28: graded in parts. Test statuses and round statuses live here now.
describe('written test rounds migration', () => {
  const f = readdirSync(dir).find(x => x.endsWith('_written_test_rounds.sql'))
  const sql = (f ? readFileSync(join(dir, f), 'utf8') : '').replace(/\s+/g, ' ')

  it('exists, with its behaviour check', () => {
    expect(f).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_test_rounds.sql')
  })

  it('allows exactly the JS test and round statuses', () => {
    expect(sql).toContain(`CHECK (status IN (${list(TEST_STATUSES)}))`)
    expect(sql).toContain(`CHECK (status IN (${list(ROUND_STATUSES)}))`)
  })

  it('turns RLS on for rounds and gives them no write policy', () => {
    expect(sql).toContain('ALTER TABLE public.written_test_rounds ENABLE ROW LEVEL SECURITY')
    expect(sql).not.toMatch(/ON public\.written_test_rounds FOR (INSERT|UPDATE|DELETE|ALL)/)
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.written_test_save_report(text, int, jsonb, jsonb) FROM public, anon, authenticated')
  })

  it('reads storage paths as objects.name only', () => {
    expect(sql).toContain('written_test_file_writable(objects.name)')
    expect(sql).not.toMatch(/foldername\(name\)/)
  })
})

// 2026-12-29: an admin moves a written test to another teacher.
describe('written test assign migration', () => {
  const f = readdirSync(dir).find(x => x.endsWith('_written_test_assign.sql'))
  const sql = (f ? readFileSync(join(dir, f), 'utf8') : '').replace(/\s+/g, ' ')

  it('exists, with its behaviour check', () => {
    expect(f).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_test_assign.sql')
  })

  it('lets only a signed-in admin call it, never anon, and records who moved the test', () => {
    expect(sql).toContain('SECURITY DEFINER SET search_path = public, pg_temp')
    expect(sql).toContain("((auth.jwt() -> 'app_metadata') ->> 'role') IS NOT DISTINCT FROM 'teacher'")
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.written_test_assign(text, text) FROM public, anon')
    expect(sql).toContain("assigned_by = auth.jwt() ->> 'email'")
  })

  it('refuses a published test and stores the email lowercased', () => {
    expect(sql).toContain("t.status = 'approved'")
    expect(sql).toContain("lower(btrim(coalesce(p_email, '')))")
  })
})

// 2026-12-29: full-mark questions the teacher never opened are saved on
// publish as 'unchecked', the same rule as isFullMarks.
describe('written test unchecked migration', () => {
  const f = readdirSync(dir).find(x => x.endsWith('_written_test_unchecked.sql'))
  const sql = (f ? readFileSync(join(dir, f), 'utf8') : '').replace(/\s+/g, ' ')
  const fullMarks = "g.ai_outcome = 'scored' AND g.ai_awarded = g.max_marks AND g.check_this IS NULL"

  it('exists, with its behaviour check', () => {
    expect(f).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_test_unchecked.sql')
  })

  it('allows unchecked only on a full-marks question PYQ Vault was sure about', () => {
    expect(sql).toContain("decision IN ('accepted', 'edited', 'unchecked')")
    expect(sql).toContain("decision IS DISTINCT FROM 'unchecked' OR (ai_outcome = 'scored' AND ai_awarded = max_marks AND check_this IS NULL AND outcome = 'scored' AND awarded = ai_awarded AND teacher_comment IS NULL)")
  })

  it('publish skips those questions in its review check, then saves them unchecked', () => {
    expect(sql).toContain(`g.decision IS NULL AND NOT (${fullMarks})`)
    expect(sql).toContain("SET decision = 'unchecked', decided_at = now()")
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.written_test_publish(text, jsonb) FROM public, anon')
  })
})

// 2026-12-30: one Google Drive folder with every student's photos.
describe('written test drive link migration', () => {
  const f = readdirSync(dir).find(x => x.endsWith('_written_test_drive_link.sql'))
  const sql = (f ? readFileSync(join(dir, f), 'utf8') : '').replace(/\s+/g, ' ')

  it('exists, with its behaviour check', () => {
    expect(f).toBeTruthy()
    expect(readdirSync(join(process.cwd(), 'supabase', 'tests'))).toContain('written_test_drive_link.sql')
  })

  it('stores only the clean folder link the JS makes', () => {
    expect(sql).toContain(`drive_link ~ '${DRIVE_LINK_PATTERN}'`)
  })

  it('lets only those who may edit the test save a link, never anon', () => {
    expect(sql).toContain('SECURITY DEFINER SET search_path = public, pg_temp')
    expect(sql).toContain('NOT written_test_can_edit(t.created_by)')
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.written_test_set_drive_link(text, text) FROM public, anon')
  })
})

// 2026-12-30: one test for several batches, stored comma-joined like an exam's.
describe('written test batches migration', () => {
  const f = readdirSync(dir).find(x => x.endsWith('_written_test_batches.sql'))
  const sql = (f ? readFileSync(join(dir, f), 'utf8') : '').replace(/\s+/g, ' ')

  it('allows as many characters as the form does', () => {
    expect(sql).toContain(`CHECK (length(btrim(batch)) BETWEEN 1 AND ${MAX_BATCH_CHARS})`)
  })
})
