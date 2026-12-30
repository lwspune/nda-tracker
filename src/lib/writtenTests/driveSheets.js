// Sorted Drive photos -> students' answer sheets (2026-12-30). PURE.
//
// A teacher shares one Drive folder of photos; PYQ Vault sorts them into one
// folder per student (LWS ID), and scripts/written-tests/drive-sheets.js files
// them as if the teacher had uploaded each sheet and pressed Send. From there
// the test is an ordinary one: pulled, graded, reviewed, published. This plans
// that filing and refuses anything that would overwrite the teacher's work.
import { MAX_FILES, MAX_FILE_BYTES, PAPER_TYPES, sheetPath } from './upload.js'

const EXTS = ['jpg', 'png', 'webp', 'pdf']
// ./batches testBatches' rule, repeated: that file cannot be loaded by plain Node.
const batchNames = batch => String(batch ?? '').split(',').map(b => b.trim()).filter(Boolean)
const extOf = name => {
  const e = (String(name).match(/\.(\w+)$/)?.[1] ?? '').toLowerCase()
  return e === 'jpeg' ? 'jpg' : e
}
const samePages = (a, b) => a.length === b.length && a.every((f, i) => f.path === b[i].path && f.name === b[i].name && f.size === b[i].size)

// test, saved (written_test_sheets) and rounds are database rows; students
// [{ lws_id, canonical_name, batches }]; books [{ lwsId, files: [{ name, size }] }].
// → { ok, errors, add: [{ lwsId, name, files: [{ from, path, name, type, size }] }], round: { round, isNew } }
export function planDriveSheets({ test, students, saved, rounds, books }) {
  const errors = []
  if (!books?.length) errors.push('No student folders to file.')
  if (!test.paper_files?.length) errors.push('The test has no question paper yet.')
  if ((rounds ?? []).some(r => r.status !== 'graded' && r.regrade_reason)) {
    errors.push('The whole test is being graded again; file these once it is back.')
  }
  const wanted = new Set(batchNames(test.batch))
  const byId = new Map((students ?? []).map(s => [s.lws_id, s]))
  const savedById = new Map((saved ?? []).map(s => [s.lws_id, s]))

  const add = []
  for (const b of books ?? []) {
    const st = byId.get(b.lwsId)
    if (!st || !(st.batches ?? []).some(x => wanted.has(x))) { errors.push(`${b.lwsId} is not in this test's batches.`); continue }
    const sorted = [...b.files].sort((x, y) => x.name.localeCompare(y.name, 'en', { numeric: true }))
    if (!sorted.length || sorted.length > MAX_FILES.sheet) { errors.push(`${b.lwsId}: a sheet takes 1 to ${MAX_FILES.sheet} pages, this has ${sorted.length}.`); continue }
    const bad = sorted.find(f => !EXTS.includes(extOf(f.name)) || !(f.size > 0) || f.size > MAX_FILE_BYTES)
    if (bad) { errors.push(`${b.lwsId}: ${bad.name} is empty, over 20 MB, or not a photo or PDF.`); continue }
    const files = sorted.map((f, i) => ({
      from: f.name, path: sheetPath(test.id, b.lwsId, i, extOf(f.name)), name: f.name, type: PAPER_TYPES[extOf(f.name)], size: f.size,
    }))
    const have = savedById.get(b.lwsId)
    if (have?.absent) { errors.push(`${b.lwsId} is marked absent; untick that first.`); continue }
    // The same pages, not sent: this script stopped before it could send them.
    if (have && (have.round != null || !samePages(have.files ?? [], files))) {
      errors.push(`${b.lwsId} already has a sheet (${have.round != null ? `sent in round ${have.round}` : 'uploaded, not sent'}).`)
      continue
    }
    add.push({ lwsId: b.lwsId, name: st.canonical_name, files })
  }

  const waiting = (rounds ?? []).find(r => r.status === 'waiting')
  const round = waiting
    ? { round: waiting.round, isNew: false }
    : { round: Math.max(0, ...(rounds ?? []).map(r => r.round)) + 1, isNew: true }
  return { ok: errors.length === 0, errors, add, round }
}
