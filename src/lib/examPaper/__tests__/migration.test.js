import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ALLOWED_TYPES, MAX_FILE_BYTES, EXAM_PAPERS_BUCKET, REQUEST_STATUSES } from '../upload'

// The database repeats the rules the JS checks, and is the actual boundary.
// This keeps the two copies from drifting apart.
const dir = join(process.cwd(), 'supabase', 'migrations')
const file = readdirSync(dir).find(f => f.endsWith('_exam_paper_requests.sql'))
const sql = file ? readFileSync(join(dir, file), 'utf8') : ''
const flat = sql.replace(/\s+/g, ' ')

describe('exam paper requests migration', () => {
  it('exists, with its behaviour check', () => {
    expect(file).toBeTruthy()
    const tests = readdirSync(join(process.cwd(), 'supabase', 'tests'))
    expect(tests).toContain('exam_paper_requests.sql')
  })

  it('creates the bucket private, with the JS size and type limits', () => {
    const types = Object.keys(ALLOWED_TYPES).map(t => `'${t}'`).join(', ')
    expect(flat).toContain(`('${EXAM_PAPERS_BUCKET}', '${EXAM_PAPERS_BUCKET}', false, ${MAX_FILE_BYTES}, ARRAY[${types}])`)
  })

  it('allows exactly the JS statuses', () => {
    expect(flat).toContain(`status IN (${REQUEST_STATUSES.map(s => `'${s}'`).join(', ')})`)
  })

  it('turns RLS on and keeps teachers out of every write', () => {
    expect(flat).toContain('ALTER TABLE public.exam_paper_requests ENABLE ROW LEVEL SECURITY')
    const writes = flat.match(/CREATE POLICY \S+ ON (public\.exam_paper_requests|storage\.objects) FOR (INSERT|UPDATE|DELETE)[^;]*;/g) || []
    expect(writes.length).toBe(6)
    for (const w of writes) expect(w).toContain("IS DISTINCT FROM 'teacher'")
  })
})
