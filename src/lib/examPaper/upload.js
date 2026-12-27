// Attaching a QUESTION PAPER to an MCQ exam, instead of a tags Excel. PURE.
//
// The admin's browser uploads straight to private Supabase Storage (an admin
// session can write the bucket directly; no signed link is needed, unlike a
// student's homework photos). PYQ Vault later pulls the files, reads the paper
// into its bank and sends the tags back (api/_examPaper.js, CROSS_APP_SYNC.md
// section 3). The bucket repeats the type and per-file size limits
// (supabase/migrations/*_exam_paper_requests.sql; a test pins the two together).

export const EXAM_PAPERS_BUCKET = 'exam-papers'

export const MAX_FILES = 30
export const MAX_FILE_BYTES = 20 * 1024 * 1024
export const MAX_TOTAL_BYTES = 50 * 1024 * 1024

export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

// What PYQ Vault can read. HEIC it cannot; the browser's file picker converts an
// iPhone photo to JPEG on upload, so refusing it costs nothing. Old .doc files
// cannot be read either: save them as .docx or PDF first.
export const ALLOWED_TYPES = {
  'application/pdf': 'pdf',
  [DOCX_TYPE]: 'docx',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

export const ACCEPT = Object.keys(ALLOWED_TYPES).join(',')

// waiting: uploaded, not yet read · pulled: PYQ Vault has a copy and is reading
// it · tagged: the tags are back on the exam.
export const REQUEST_STATUSES = ['waiting', 'pulled', 'tagged']

// [{ type, size, name }] → { ok: true, files: [{ type, size, name, ext }] } | { ok: false, error }
// The order the files were picked in is kept: for photos it is the page order.
export function validatePaperFiles(files) {
  if (!Array.isArray(files) || files.length === 0) {
    return { ok: false, error: 'Add the question paper: a PDF, a Word file or photos of the pages.' }
  }
  if (files.length > MAX_FILES) return { ok: false, error: `Upload at most ${MAX_FILES} files.` }

  const out = []
  let total = 0
  for (const f of files) {
    const ext = typeof f?.type === 'string' ? ALLOWED_TYPES[f.type] : undefined
    if (!ext) return { ok: false, error: 'Each file must be a PDF, a Word (.docx) file or a JPG, PNG or WEBP photo.' }
    if (typeof f.size !== 'number' || !Number.isInteger(f.size) || f.size <= 0) {
      return { ok: false, error: 'One of the files is empty.' }
    }
    if (f.size > MAX_FILE_BYTES) return { ok: false, error: 'Each file must be under 20 MB.' }
    total += f.size
    out.push({ type: f.type, size: f.size, name: String(f.name || `page.${ext}`), ext })
  }
  if (total > MAX_TOTAL_BYTES) return { ok: false, error: 'The files add up to more than 50 MB. Use smaller photos.' }
  return { ok: true, files: out }
}

const SAFE_EXAM_ID = /^[A-Za-z0-9_-]+$/

// `<examId>/01.pdf`, `<examId>/02.jpg` … The folder is the exam id, which the
// storage policies read to refuse a write once PYQ Vault has pulled the paper.
export function paperFilePath(examId, index, ext) {
  if (typeof examId !== 'string' || !SAFE_EXAM_ID.test(examId)) {
    throw new Error(`Not a safe exam id for a storage path: ${examId}`)
  }
  return `${examId}/${String(index + 1).padStart(2, '0')}.${ext}`
}
