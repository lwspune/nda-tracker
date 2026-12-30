// Written tests graded by PYQ Vault (2026-12-27): the files. PURE.
//
// A teacher uploads the question paper (Word, PDF or photos) and each student's
// answer sheet (PDF or photos); PYQ Vault pulls them, grades every sheet and
// sends a report the teacher reviews. CROSS_APP_SYNC.md section 4. The database
// repeats these limits (supabase/migrations/*_written_tests.sql); a test keeps
// the two copies the same.

export const WRITTEN_TESTS_BUCKET = 'written-tests'
// 2026-12-28, graded in parts: a test is uploading (nothing sent), open (sent,
// reviewed as rounds come back) or approved (published at least once). Each
// send is a round, and the round carries PYQ Vault's progress.
export const TEST_STATUSES = ['uploading', 'open', 'approved']
export const ROUND_STATUSES = ['waiting', 'pulled', 'graded']
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_FILES = { paper: 30, sheet: 40 }

export const PAPER_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
}
const EXT_BY_TYPE = Object.fromEntries(Object.entries(PAPER_TYPES).map(([ext, type]) => [type, ext]))
export const ALL_TYPES = Object.values(PAPER_TYPES)
export const SHEET_TYPES = ALL_TYPES.filter(t => t !== PAPER_TYPES.docx)
const TYPES = { paper: ALL_TYPES, sheet: SHEET_TYPES }
export const ACCEPT = { paper: ALL_TYPES.join(','), sheet: SHEET_TYPES.join(',') }

const SAFE = /^[A-Za-z0-9_-]{1,80}$/
const two = i => String(i + 1).padStart(2, '0')

function safe(id, what) {
  if (!SAFE.test(String(id ?? ''))) throw new Error(`unsafe ${what} for a storage path: ${id}`)
  return id
}

export const newTestId = (now = Date.now(), rand = Math.random().toString(36).slice(2, 6)) => `wt_${now}_${rand}`
export const writtenTestExamId = testId => `exam_${testId}`

export const paperPath = (testId, i, ext) => `${safe(testId, 'test id')}/paper/${two(i)}.${ext}`
export const sheetPath = (testId, lwsId, i, ext) => `${safe(testId, 'test id')}/sheets/${safe(lwsId, 'LWS ID')}/${two(i)}.${ext}`
export const markedPath = (testId, lwsId, i) => `${safe(testId, 'test id')}/marked/${safe(lwsId, 'LWS ID')}/${two(i)}.jpg`

// files: File-like { name, type, size }. kind: 'paper' | 'sheet'.
// → { ok: true, files: [{ name, type, size, ext }] } | { ok: false, error }
export function checkFiles(files, kind) {
  const list = Array.from(files ?? [])
  const what = kind === 'paper' ? 'question paper' : 'answer sheet'
  if (list.length === 0) return { ok: false, error: `Add at least one file for the ${what}.` }
  if (list.length > MAX_FILES[kind]) return { ok: false, error: `Use at most ${MAX_FILES[kind]} files for the ${what}.` }
  const out = []
  for (const f of list) {
    if (!TYPES[kind].includes(f.type)) {
      return { ok: false, error: `${f.name}: use ${kind === 'paper' ? 'a PDF, a Word file or photos' : 'a PDF or photos'}.` }
    }
    if (!(f.size > 0)) return { ok: false, error: `${f.name} is empty.` }
    if (f.size > MAX_FILE_BYTES) return { ok: false, error: `${f.name} is over 20 MB.` }
    out.push({ name: f.name, type: f.type, size: f.size, ext: EXT_BY_TYPE[f.type] })
  }
  return { ok: true, files: out }
}

// Several batches are stored comma-joined (./batches). The DB check repeats this.
export const MAX_BATCH_CHARS = 400

const halves = n => Number.isFinite(n) && Math.round(n * 2) === n * 2

export function validateTestForm({ name, date, subject, batch, maxMarks }) {
  const t = v => String(v ?? '').trim()
  if (!t(name) || t(name).length > 120) return { ok: false, error: 'Give the test a name (up to 120 characters).' }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t(date))) return { ok: false, error: 'Pick the date the test was written.' }
  if (!t(subject)) return { ok: false, error: 'Pick the subject.' }
  if (!t(batch)) return { ok: false, error: 'Pick at least one batch.' }
  if (t(batch).length > MAX_BATCH_CHARS) return { ok: false, error: 'Pick fewer batches for one test.' }
  const max = Number(t(maxMarks))
  if (!(max > 0 && max <= 1000 && halves(max))) return { ok: false, error: 'Enter the max marks (up to 1000, whole or half marks).' }
  return { ok: true, test: { name: t(name), date: t(date), subject: t(subject), batch: t(batch), maxMarks: max } }
}

// Where each student's sheet stands (2026-12-28: sheets are saved one by one
// and sent to PYQ Vault in rounds). saved: the test's sheet rows
// [{ lwsId, name, absent, files, round, publishedAt }]; rounds: { [round]: status }.
// States: todo (nothing yet) · uploaded (saved, not sent) · absent ·
// with_vault (sent, not back) · graded (back, not published) · published.
// A saved sheet for a student who has since left the batch stays (`extra`).
export function sheetState(s, rounds) {
  if (!s) return 'todo'
  if (s.absent) return 'absent'
  if (s.publishedAt) return 'published'
  if (s.round !== null && s.round !== undefined) return rounds?.[s.round] === 'graded' ? 'graded' : 'with_vault'
  return (s.files ?? []).length > 0 ? 'uploaded' : 'todo'
}

export function sheetProgress({ roster, saved, rounds }) {
  const byId = new Map((saved ?? []).map(s => [s.lwsId, s]))
  const counts = { todo: 0, uploaded: 0, absent: 0, with_vault: 0, graded: 0, published: 0 }
  const states = {}
  const todo = []
  for (const st of roster ?? []) {
    const state = sheetState(byId.get(st.lwsId), rounds)
    states[st.lwsId] = state
    counts[state]++
    if (state === 'todo') todo.push(st.name)
  }
  const onRoster = new Set((roster ?? []).map(st => st.lwsId))
  const extra = (saved ?? []).filter(s => !onRoster.has(s.lwsId) && !['todo', 'absent'].includes(sheetState(s, rounds)))
  const toSend = counts.uploaded + extra.filter(s => sheetState(s, rounds) === 'uploaded').length
  return { states, counts, extra, todo, toSend, total: (roster ?? []).length }
}

// The progress line above the students. → '2 ready to send · 3 sent · 1 absent · 4 to add'
export function progressText(p) {
  const sent = p.counts.with_vault + p.counts.graded + p.counts.published
  return [
    `${p.toSend} ready to send`,
    sent ? `${sent} sent` : null,
    p.counts.absent ? `${p.counts.absent} absent` : null,
    p.todo.length ? `${p.todo.length} to add` : null,
  ].filter(Boolean).join(' · ')
}
