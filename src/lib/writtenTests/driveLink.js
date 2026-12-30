// A Google Drive folder holding every student's answer-sheet photos
// (2026-12-30). PURE.
//
// Instead of uploading each student's sheet, a teacher pastes one folder link;
// PYQ Vault opens it, works out which photos are whose and carries on from
// there. Drive hands out the same folder under many addresses, so one clean
// form is stored, and the database accepts only that form
// (supabase/migrations/*_written_test_drive_link.sql; a test pins the two).

const FOLDER_URL = 'https://drive.google.com/drive/folders/'
export const DRIVE_LINK_PATTERN = '^https://drive\\.google\\.com/drive/folders/[A-Za-z0-9_-]{10,100}(\\?resourcekey=[A-Za-z0-9_-]{1,100})?$'
const CLEAN = new RegExp(DRIVE_LINK_PATTERN)

const NOT_A_FOLDER = 'That is not a Google Drive folder link. Open the folder in Drive, tap Share, then Copy link.'
const ONE_FILE = 'That link opens one file. Share the folder that holds all the photos and paste its link.'

// raw: what the teacher pasted. → { ok: true, link } | { ok: false, error }
export function checkDriveLink(raw) {
  const text = String(raw ?? '').trim()
  if (!text) return { ok: false, error: 'Paste the Google Drive folder link.' }
  let url
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { ok: false, error: NOT_A_FOLDER }
  }
  if (url.hostname === 'docs.google.com' || (url.hostname === 'drive.google.com' && url.pathname.startsWith('/file/'))) {
    return { ok: false, error: ONE_FILE }
  }
  if (url.hostname !== 'drive.google.com') return { ok: false, error: NOT_A_FOLDER }
  const id = url.pathname.match(/\/folders\/([^/]+)/)?.[1]
    ?? (/^\/(open|folderview)$/.test(url.pathname) ? url.searchParams.get('id') : null)
  // An older folder opens only with its resource key.
  const key = url.searchParams.get('resourcekey')
  const link = `${FOLDER_URL}${id ?? ''}${key ? `?resourcekey=${key}` : ''}`
  return CLEAN.test(link) ? { ok: true, link } : { ok: false, error: NOT_A_FOLDER }
}
