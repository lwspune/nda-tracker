// ── Storage backend ────────────────────────────────────────────
// Dev mode  (npm run dev):  reads/writes data/faculty-data.json via the Vite
//                           dev plugin. No size limit. Survives browser clears.
// Prod mode (Vercel):       reads/writes Supabase faculty_state table when a
//                           faculty session is active (student skipped; teachers
//                           only via save_timetable, and only with the permission).
// ──────────────────────────────────────────────────────────────

import { supabase } from '../lib/supabase'
import { isTeacherSession } from '../lib/authRole'
import { TIMETABLE_EDIT_KEYS } from '../lib/staffPermissions'
import { IS_READ_ONLY } from '../config'

// `IS_READ_ONLY` is a runtime hostname check — `true` on Vercel/GitHub Pages, `false` on localhost.
// We deliberately avoid `import.meta.env.DEV` here because Vite 8.0.3 + Rolldown on Vercel was
// observed to substitute it with `true` in production builds (DCE inverted the dev/prod branches),
// causing the prod app to fetch the dev-only `/api/data` endpoint and 404. The runtime check is
// evaluated each load and can't be miscompiled.
const IS_DEV = !IS_READ_ONLY
const API = '/api/data'

// ── Supabase helpers (prod admin mode) ───────────────────────

// ── Optimistic concurrency on the faculty_state blob ─────────
// `faculty_state.data` is ONE whole-document row written last-write-wins, and
// saveToStorage below serialises *every* allow-listed key at once. So a client
// holding a stale copy silently reverts anyone who wrote after it loaded — any
// mutation, from any page, in any tab (incident 2026-07-25: a direct SQL syllabus
// rewrite was reverted ~2 min later by one idle admin tab).
//
// The guard predicates each update on the `updated_at` this client last saw.
// Losing the race means our copy is stale, so we stop saving entirely rather than
// clobber — a reload (which re-reads Supabase) is the only recovery.
//
// Module-level, not store state: one tab = one module instance, which is exactly
// the scope of "the version this client last read". Keeping it out of the store
// also avoids the set({...DEFAULTS}) clobber footgun that bites non-persisted
// session flags (see isSuperadmin in useStore.initStore).
let knownVersion = null
let staleLock = false
const conflictListeners = new Set()

/** Subscribe to "this client is stale, saves are stopped". Returns an unsubscribe fn. */
export function onSaveConflict(cb) {
  conflictListeners.add(cb)
  return () => conflictListeners.delete(cb)
}

export async function loadFromSupabase() {
  if (!supabase) return null
  const { data, error } = await supabase
    .from('faculty_state').select('data, updated_at').eq('id', 1).single()
  if (error) return null
  // A fresh read makes this client current again — clear any prior stale lock.
  knownVersion = data?.updated_at ?? null
  staleLock = false
  return data?.data ?? null
}

// Fetches all rows from a table, paginating past Supabase's default 1000-row limit.
async function fetchAllRows(table) {
  const PAGE = 1000
  const rows = []
  let from = 0
  while (true) {
    const { data, error } = await supabase.from(table).select('*').range(from, from + PAGE - 1)
    if (error) return { data: null, error }
    rows.push(...data)
    if (data.length < PAGE) break
    from += PAGE
  }
  return { data: rows, error: null }
}

// Loads class_reports + student_plans, collapses to "latest per scope" — matches the existing
// in-memory shape: { classReport: { text, generatedAt } | null, studentPlans: { [name]: { text, generatedAt } } }.
// History rows stay in the DB for future surfaces (timeline, audit, etc.) but the store only holds the latest.
export async function loadInsightsFromSupabase() {
  if (!supabase) return null

  const { data: reportRows, error: reportsErr } = await supabase
    .from('class_reports').select('text, generated_at').order('generated_at', { ascending: false }).limit(1)
  if (reportsErr) return null

  const { data: planRows, error: plansErr } = await supabase
    .from('student_plans').select('student_name, text, generated_at').order('generated_at', { ascending: false })
  if (plansErr) return null

  const classReport = reportRows?.[0]
    ? { text: reportRows[0].text, generatedAt: reportRows[0].generated_at }
    : null

  const studentPlans = {}
  for (const p of planRows ?? []) {
    if (!studentPlans[p.student_name]) {
      studentPlans[p.student_name] = { text: p.text, generatedAt: p.generated_at }
    }
  }

  return { classReport, studentPlans }
}

export async function loadExamsFromSupabase() {
  if (!supabase) return null

  const { data: examRows, error: examsErr } = await fetchAllRows('exams')
  if (examsErr) return null
  const { data: resultRows, error: resultsErr } = await fetchAllRows('exam_results')
  if (resultsErr) return null

  const resultsByExam = {}
  for (const r of resultRows) {
    if (!resultsByExam[r.exam_id]) resultsByExam[r.exam_id] = []
    resultsByExam[r.exam_id].push({
      name:         r.student_name,
      rollNo:       r.roll_no       ?? '',
      totalMarks:   r.total_marks   ?? 0,
      correct:      r.correct       ?? 0,
      incorrect:    r.incorrect     ?? 0,
      notAttempted: r.not_attempted ?? 0,
      responses:    r.responses     ?? {},
      choices:      r.choices       ?? {},
    })
  }

  return examRows.map(row => ({
    id:        row.id,
    name:      row.name,
    date:      row.date,
    subject:   row.subject,
    batch:     row.batch,
    branch:    row.branch,
    marking:   row.marking   ?? { correct: 4, wrong: -1 },
    questions: row.questions ?? [],
    maxMarks:  row.max_marks ?? null,
    createdBy: row.created_by ?? null,
    source:    row.source ?? 'admin',
    gradedBy:  row.graded_by ?? 'evalbee',
    createdAt: row.created_at,
    students:  resultsByExam[row.id] ?? [],
  }))
}

// Loads all quiz rows from the normalised `quizzes` table → camelCase, matching
// the in-store shape (mirrors loadExamsFromSupabase). Attempts are NOT loaded here
// (per-quiz fetch in the response dashboard, Phase 3).
export async function loadQuizzesFromSupabase() {
  if (!supabase) return null
  const { data, error } = await fetchAllRows('quizzes')
  if (error) return null
  return data.map(row => ({
    id:        row.id,
    title:     row.title,
    subject:   row.subject,
    batch:     row.batch,
    branch:    row.branch,
    exam:      row.exam,
    chapter:   row.chapter,
    theme:     row.theme,
    marking:   row.marking   ?? { correct: 1, wrong: 0 },
    questions: row.questions ?? [],
    opensAt:   row.opens_at,
    closesAt:  row.closes_at,
    status:    row.status,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }))
}

// Saves are serialised through this chain. `_save()` is fire-and-forget on every
// mutation, so rapid edits overlap; without ordering, save #2 would still hold
// #1's pre-write version and be rejected as a false conflict mid-typing.
let saveChain = Promise.resolve()

// What the signed-in staff member may do (my_staff_access), handed over by
// loadStaffAccess. Module-level, like knownVersion: it describes this tab's
// session, never the data, so it is not in the store's persisted keys.
let staffGrants = []
export function setStaffGrants(grants) {
  staffGrants = Array.isArray(grants) ? [...grants] : []
}

// Resolves once every save queued so far has finished (failed ones included).
export function whenSaved() {
  return saveChain
}

export function saveToSupabase(data) {
  if (!supabase) return Promise.resolve()
  saveChain = saveChain.then(() => doSave(data)).catch(err => {
    console.error('[persist] Supabase save failed:', err)
  })
  return saveChain
}

async function doSave(data) {
  if (staleLock) return                    // already lost the race — never clobber
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return
  // Teacher sessions never write the blob. RLS is the real boundary (faculty_state
  // write policies exclude role='teacher'), but stopping here matters for UX: an
  // RLS-blocked UPDATE matches zero rows, which the version guard below would
  // read as a lost race and show a teacher the "your data is out of date" banner.
  // The one exception is staff the database says hold 'timetable': they save
  // the timetable keys only, through save_timetable, which checks it again.
  if (isTeacherSession(session)) {
    if (!staffGrants.includes('timetable')) return
    return saveTimetableKeys(data)
  }
  // exams + quizzes + savedInsights live in normalised tables — exclude from the JSONB blob
  const { exams: _exams, quizzes: _quizzes, savedInsights: _insights, ...rest } = data

  const nextVersion = new Date().toISOString()
  let q = supabase.from('faculty_state')
    .update({ data: rest, updated_at: nextVersion })
    .eq('id', 1)
  // Unguarded only when we never read a version (first-run dev migration, or a
  // save racing hydration) — predicating on null would match nothing and brick saves.
  if (knownVersion) q = q.eq('updated_at', knownVersion)
  const { data: rows, error } = await q.select('updated_at')

  // Transport failure: leave knownVersion alone so a retry is still guarded.
  if (error) { console.error('[persist] Supabase save failed:', error); return }

  if (knownVersion && (!rows || rows.length === 0)) {
    markStale('Save rejected — faculty_state changed in another session.')
    return
  }
  knownVersion = nextVersion
}

function markStale(reason) {
  staleLock = true
  console.error(`[persist] ${reason} Reload required.`)
  for (const cb of conflictListeners) {
    try { cb() } catch (e) { console.error('[persist] onSaveConflict listener threw:', e) }
  }
}

// A teacher with the timetable permission. The database function is the
// boundary — it re-checks the permission against the live row, accepts only
// TIMETABLE_EDIT_KEYS, refuses retiming/deleting an existing slot, and applies
// the same version guard as the admin path. This only chooses what to send.
async function saveTimetableKeys(data) {
  const patch = {}
  for (const key of TIMETABLE_EDIT_KEYS) {
    if (data[key] !== undefined) patch[key] = data[key]
  }
  const { data: version, error } = await supabase.rpc('save_timetable', {
    p_patch: patch,
    p_known_version: knownVersion,
  })

  if (error) {
    // No Postgres code means the request never reached the database: leave the
    // version alone so a retry is still guarded.
    if (!error.code) { console.error('[persist] Timetable save failed:', error); return }
    // The database refused (permission switched off, or a change it does not
    // allow). This tab now holds edits that will never save; only a reload
    // shows what is actually stored.
    markStale(`Timetable save refused (${error.code}: ${error.message}).`)
    return
  }
  if (!version) {
    markStale('Timetable save rejected — faculty_state changed in another session.')
    return
  }
  knownVersion = version
}

// ── Sync load (unused in prod — kept for legacy LS migration guard) ──────────
export function loadFromStorage() {
  if (IS_DEV) return null
  try {
    const raw = localStorage.getItem('nda_tracker_v2')
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

// ── Async load (dev: file plugin, prod: Supabase) ─────────────
export async function loadFromDisk() {
  if (IS_DEV) {
    try {
      const r = await fetch(API)
      if (!r.ok) return null
      const text = await r.text()
      return text && text !== 'null' ? JSON.parse(text) : null
    } catch {
      return null
    }
  }
  return loadFromSupabase()
}

// ── Save ──────────────────────────────────────────────────────
// apiKey is intentionally excluded — kept in memory only.
export function saveToStorage(state) {
  const {
    exams, quizzes, studentProfiles, savedInsights, ndaFreqBySubject, ndaMarksBySubject, lastDeployedAt,
    syllabusPrograms, syllabusBatches, archivedBatches, syllabusBatchBranches, batchProgramAssignments, batchSyllabusProgress,
    batchChapterTimelines,
    timetableTeachers, timetableMappings, timetables, examSchedules,
    whatsappSendHistory, lateSendHistory, lectureMissSendHistory, examAbsenceSendHistory, homeworkSendHistory, branches,
    monitorMobiles, hostelAlertMobiles, whatsappFlows,
  } = state
  const data = {
    exams, quizzes, studentProfiles, savedInsights, ndaFreqBySubject, ndaMarksBySubject, lastDeployedAt,
    syllabusPrograms, syllabusBatches, archivedBatches, syllabusBatchBranches, batchProgramAssignments, batchSyllabusProgress,
    batchChapterTimelines,
    timetableTeachers, timetableMappings, timetables, examSchedules,
    whatsappSendHistory, lateSendHistory, lectureMissSendHistory, examAbsenceSendHistory, homeworkSendHistory, branches,
    monitorMobiles, hostelAlertMobiles, whatsappFlows,
  }

  if (IS_DEV) {
    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }).catch(e => console.error('[persist] Save to disk failed:', e))
    return
  }

  saveToSupabase(data)
}

// ── Clear ─────────────────────────────────────────────────────
export function clearStorage() {
  if (IS_DEV) {
    fetch(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'null',
    }).catch(() => {})
    return
  }
  if (supabase) {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return
      supabase.from('faculty_state').update({ data: null }).eq('id', 1)
    })
  }
}
