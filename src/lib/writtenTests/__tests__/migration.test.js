import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { WRITTEN_TESTS_BUCKET, ALL_TYPES, MAX_FILE_BYTES, TEST_STATUSES, MAX_FILES } from '../upload'
import { OUTCOMES } from '../report'
import { MAX_COMMENT_CHARS, MAX_NOTE_CHARS } from '../review'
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

  it('allows exactly the JS statuses, outcomes and causes', () => {
    expect(flat).toContain(`status IN (${list(TEST_STATUSES)})`)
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
