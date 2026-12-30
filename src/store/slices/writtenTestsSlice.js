import { supabase } from '../../lib/supabase'
import { getSession } from './session'
import {
  WRITTEN_TESTS_BUCKET, MAX_FILES, checkFiles, validateTestForm, newTestId, paperPath, sheetPath, markedPath,
} from '../../lib/writtenTests/upload'
import { checkDecision, planPublish, buildWrittenTestExam } from '../../lib/writtenTests/review'
import { checkDriveLink } from '../../lib/writtenTests/driveLink'
import { checkAssign, normEmail } from '../../lib/writtenTests/assign'

// Written tests graded by PYQ Vault (2026-12-27; CROSS_APP_SYNC.md section 4).
// Supabase only: PYQ Vault reads the files from Storage. Sending, review,
// send-back and publishing go through the database functions, which re-check
// everything. Graded in parts (2026-12-28): each send is a round, and results
// reach students only when the teacher publishes.

const LINK_TTL_SECONDS = 3600
const n = v => (v === null || v === undefined ? null : Number(v))

export const mapTest = r => ({
  id: r.id, name: r.name, date: r.test_date, subject: r.subject, batch: r.batch, maxMarks: n(r.max_marks),
  paperFiles: r.paper_files ?? [], status: r.status, source: r.source, createdBy: r.created_by ?? null,
  scheme: r.scheme ?? null, examId: r.exam_id ?? null,
  gradedAt: r.graded_at ?? null, approvedAt: r.approved_at ?? null, publishedAt: r.published_at ?? null, createdAt: r.created_at,
  driveLink: r.drive_link ?? null, drivePulledAt: r.drive_pulled_at ?? null,
})
export const mapRound = r => ({
  round: r.round, status: r.status, regradeReason: r.regrade_reason ?? null, sentAt: r.sent_at ?? null, gradedAt: r.graded_at ?? null,
})
export const mapSheet = r => ({
  lwsId: r.lws_id, name: r.name, absent: r.absent, files: r.files ?? [], graded: r.graded,
  unreadableReason: r.unreadable_reason ?? null, wentWell: r.went_well ?? '', nextSteps: r.next_steps ?? '',
  markedPages: r.marked_pages ?? 0, manualTotal: n(r.manual_total), manualComment: r.manual_comment ?? null,
  pagesDeletedAt: r.pages_deleted_at ?? null, round: r.round ?? null, publishedAt: r.published_at ?? null,
})
export const mapGrade = r => ({
  lwsId: r.lws_id, position: r.position, label: r.label, maxMarks: n(r.max_marks),
  aiOutcome: r.ai_outcome, aiAwarded: n(r.ai_awarded), outcome: r.outcome, awarded: n(r.awarded),
  earned: r.earned ?? '', missing: r.missing ?? '', cause: r.cause ?? null, topic: r.topic ?? null,
  checkThis: r.check_this ?? null, decision: r.decision ?? null, teacherComment: r.teacher_comment ?? null,
  studentNote: r.student_note ?? null,
})

const byLws = rows => {
  const out = {}
  for (const r of rows) (out[r.lwsId] = out[r.lwsId] || []).push(r)
  for (const k of Object.keys(out)) out[k].sort((a, b) => a.position - b.position)
  return out
}

export const createWrittenTestsSlice = (set, get) => ({
  writtenTests: [],
  // testId -> { sheets, grades: { lwsId: rows }, rounds: { round: status }, scores: { lwsId: marks }, pageUrls: { path: url } }
  writtenTestDetail: {},

  // Each test carries its rounds ([{ round, status, regradeReason, gradedAt }]).
  async loadWrittenTests() {
    if (!supabase || !(await getSession())) return
    const { data, error } = await supabase.from('written_tests').select('*').order('created_at', { ascending: false }).limit(300)
    if (error) { console.error('[written tests] load failed:', error.message); return }
    const ids = (data ?? []).map(r => r.id)
    const rounds = {}
    if (ids.length) {
      const { data: rs, error: rErr } = await supabase.from('written_test_rounds').select('*').in('test_id', ids)
      if (rErr) console.error('[written tests] rounds load failed:', rErr.message)
      for (const r of rs ?? []) (rounds[r.test_id] = rounds[r.test_id] || []).push(mapRound(r))
    }
    set({ writtenTests: (data ?? []).map(r => ({ ...mapTest(r), rounds: (rounds[r.id] ?? []).sort((a, b) => a.round - b.round) })) })
  },

  // Uploading is saved as it goes (2026-12-28), so a teacher can add the sheets
  // over several sittings: startWrittenTest saves the details and paper as a
  // draft (`uploading`), each sheet and each absence is saved on its own, and
  // sendWrittenTest sends what is uploaded so far as a round (graded in parts,
  // 2026-12-28); the rest can follow in later rounds.

  // form: { name, date, subject, batch, maxMarks }. → { ok, id } | { ok: false, error }
  async startWrittenTest({ form, paperFiles, mode, email }) {
    const checked = validateTestForm(form)
    if (!checked.ok) return checked
    const paper = checkFiles(paperFiles, 'paper')
    if (!paper.ok) return paper
    const session = supabase ? await getSession() : null
    if (!session) return { ok: false, error: 'Sign in again to upload the test.' }

    const id = newTestId()
    const t = checked.test
    const { error: insErr } = await supabase.from('written_tests').insert({
      id, name: t.name, test_date: t.date, subject: t.subject, batch: t.batch, max_marks: t.maxMarks,
      status: 'uploading', source: mode === 'teacher' ? 'teacher' : 'admin', created_by: session.user?.email ?? email ?? null,
    })
    if (insErr) return { ok: false, error: `Could not start the upload: ${insErr.message}` }

    const uploaded = []
    try {
      const paperRows = []
      for (let i = 0; i < paper.files.length; i++) {
        const f = paper.files[i]
        const path = paperPath(id, i, f.ext)
        const { error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).upload(path, paperFiles[i], { contentType: f.type, upsert: true })
        if (error) throw new Error(`Could not upload ${f.name}: ${error.message}`)
        uploaded.push(path)
        paperRows.push({ path, name: f.name, type: f.type, size: f.size })
      }
      const { error: upErr } = await supabase.from('written_tests').update({ paper_files: paperRows, updated_at: new Date().toISOString() }).eq('id', id)
      if (upErr) throw new Error(`Could not save the paper: ${upErr.message}`)
    } catch (e) {
      // No draft without its paper: the files and the row go.
      if (uploaded.length) await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(uploaded)
      await supabase.from('written_tests').delete().eq('id', id)
      return { ok: false, error: e.message }
    }
    await get().loadWrittenTests()
    return { ok: true, id }
  },

  // Add pages to a student's sheet (2026-12-28: a teacher adds photos in
  // several goes and removes a wrong one). New pages go after the saved ones,
  // numbered past the highest, so they never overwrite a saved page; if an
  // upload fails only the new pages go and the saved sheet is untouched.
  // old: their saved row, if any. → { ok, sheet } | { ok: false, error }
  async addWrittenTestPages(testId, student, files, old = null) {
    const c = checkFiles(files, 'sheet')
    if (!c.ok) return c
    const had = old?.absent ? [] : (old?.files ?? [])
    if (had.length + c.files.length > MAX_FILES.sheet) {
      return { ok: false, error: `An answer sheet can have at most ${MAX_FILES.sheet} pages; ${had.length} are already in.` }
    }
    const highest = Math.max(0, ...had.map(f => Number((f.path.match(/\/(\d+)\.\w+$/) ?? [])[1]) || 0))
    const rows = c.files.map((f, i) => ({ path: sheetPath(testId, student.lwsId, highest + i, f.ext), name: f.name, type: f.type, size: f.size }))
    const uploaded = []
    try {
      for (let i = 0; i < rows.length; i++) {
        uploaded.push(rows[i].path)
        const { error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).upload(rows[i].path, files[i], { contentType: rows[i].type, upsert: true })
        if (error) throw new Error(`Could not upload ${rows[i].name}: ${error.message}`)
      }
      const { error } = await supabase.from('written_test_sheets').upsert(
        { test_id: testId, lws_id: student.lwsId, name: student.name, absent: false, files: [...had, ...rows] }, { onConflict: 'test_id,lws_id' })
      if (error) throw new Error(`Could not save the sheet: ${error.message}`)
    } catch (e) {
      await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(uploaded)
      return { ok: false, error: `${e.message}. The pages already saved are kept; add the new ones again.` }
    }
    return { ok: true, sheet: { lwsId: student.lwsId, name: student.name, absent: false, files: [...had, ...rows] } }
  },

  // Remove one page. The row is saved first, then the file goes, so the sheet
  // never points at a missing page. The last page: the row goes (to do again).
  async removeWrittenTestPage(testId, student, old, path) {
    const files = (old?.files ?? []).filter(f => f.path !== path)
    const { error } = files.length
      ? await supabase.from('written_test_sheets').upsert(
        { test_id: testId, lws_id: student.lwsId, name: student.name, absent: false, files }, { onConflict: 'test_id,lws_id' })
      : await supabase.from('written_test_sheets').delete().eq('test_id', testId).eq('lws_id', student.lwsId)
    if (error) return { ok: false, error: `Could not remove the page: ${error.message}` }
    await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove([path])
    return { ok: true, sheet: files.length ? { lwsId: student.lwsId, name: student.name, absent: false, files } : null }
  },

  // Short-lived links to show uploaded pages. → { path: url }
  async signWrittenTestFiles(paths) {
    if (!paths?.length) return {}
    const { data, error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUrls(paths, LINK_TTL_SECONDS)
    if (error) { console.error('[written tests] page signing failed:', error.message); return {} }
    const out = {}
    for (const d of data ?? []) if (d?.signedUrl) out[d.path] = d.signedUrl
    return out
  },

  // Tick: saved absent (any pages already uploaded go). Untick: the row goes,
  // so the student is to do again. → { ok, sheet: row | null } | { ok: false, error }
  async setWrittenTestAbsent(testId, student, absent, old = null) {
    const oldPaths = (old?.files ?? []).map(f => f.path)
    if (absent) {
      const { error } = await supabase.from('written_test_sheets').upsert(
        { test_id: testId, lws_id: student.lwsId, name: student.name, absent: true, files: [] }, { onConflict: 'test_id,lws_id' })
      if (error) return { ok: false, error: `Could not save: ${error.message}` }
    } else {
      const { error } = await supabase.from('written_test_sheets').delete().eq('test_id', testId).eq('lws_id', student.lwsId)
      if (error) return { ok: false, error: `Could not save: ${error.message}` }
    }
    if (oldPaths.length) await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(oldPaths)
    return { ok: true, sheet: absent ? { lwsId: student.lwsId, name: student.name, absent: true, files: [] } : null }
  },

  async removeWrittenTestSheet(testId, sheet) {
    const { error } = await supabase.from('written_test_sheets').delete().eq('test_id', testId).eq('lws_id', sheet.lwsId)
    if (error) return { ok: false, error: `Could not remove: ${error.message}` }
    const paths = (sheet.files ?? []).map(f => f.path)
    if (paths.length) await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(paths)
    return { ok: true }
  },

  // Send every uploaded sheet not sent yet to PYQ Vault, as a round. The
  // database decides what goes (it re-reads the saved sheets), so a sheet
  // still uploading in another tab cannot slip through half done.
  // → { ok, round, sheets } | { ok: false, error }
  async sendWrittenTest(testId) {
    const { data, error } = await supabase.rpc('written_test_send', { p_test: testId })
    if (error) return { ok: false, error: `Could not send to PYQ Vault: ${error.message}` }
    await get().loadWrittenTests()
    return { ok: true, round: data?.round ?? null, sheets: data?.sheets ?? 0 }
  },

  // One Google Drive folder with every student's photos (2026-12-30), for PYQ
  // Vault to sort. null takes it back. The list is not reloaded here: the
  // upload window is still open, and its close reloads it.
  // → { ok, link } | { ok: false, error }
  async setWrittenTestDriveLink(testId, raw) {
    const c = raw === null ? { ok: true, link: null } : checkDriveLink(raw)
    if (!c.ok) return c
    const { error } = await supabase.rpc('written_test_set_drive_link', { p_test: testId, p_link: c.link })
    if (error) return { ok: false, error: error.message }
    return { ok: true, link: c.link }
  },

  async deleteWrittenTest(test) {
    if (!supabase) return { ok: false, error: 'Not connected.' }
    const paths = [...(test.paperFiles ?? []).map(f => f.path)]
    const { data: sh } = await supabase.from('written_test_sheets').select('files').eq('test_id', test.id)
    for (const s of sh ?? []) for (const f of s.files ?? []) paths.push(f.path)
    const { error } = await supabase.from('written_tests').delete().eq('id', test.id).eq('status', 'uploading')
    if (error) return { ok: false, error: error.message }
    if (paths.length) await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(paths)
    await get().loadWrittenTests()
    return { ok: true }
  },

  async loadWrittenTestDetail(testId) {
    if (!supabase || !(await getSession())) return null
    const [sh, gr, mk, rd] = await Promise.all([
      supabase.from('written_test_sheets').select('*').eq('test_id', testId),
      supabase.from('written_test_grades').select('*').eq('test_id', testId),
      // Every mark, not just scores: the review cuts each answer from the page by its marks.
      supabase.from('written_test_page_marks').select('lws_id, page, label, kind, x, y, w, h, to_x, to_y').eq('test_id', testId),
      supabase.from('written_test_rounds').select('*').eq('test_id', testId),
    ])
    const err = sh.error ?? gr.error ?? mk.error ?? rd.error
    if (err) { console.error('[written tests] detail failed:', err.message); return null }
    const sheets = (sh.data ?? []).map(mapSheet).sort((a, b) => a.name.localeCompare(b.name))
    const paths = sheets.flatMap(s => (s.pagesDeletedAt ? [] : Array.from({ length: s.markedPages }, (_, i) => markedPath(testId, s.lwsId, i))))
    const pageUrls = {}
    if (paths.length) {
      const { data, error } = await supabase.storage.from(WRITTEN_TESTS_BUCKET).createSignedUrls(paths, LINK_TTL_SECONDS)
      if (error) console.error('[written tests] page signing failed:', error.message)
      for (const d of data ?? []) if (d?.signedUrl) pageUrls[d.path] = d.signedUrl
    }
    const scores = {}
    const marks = {}
    const num = v => (v === null || v === undefined ? null : Number(v))
    for (const m of mk.data ?? []) {
      const mark = { kind: m.kind, page: m.page, label: m.label, x: Number(m.x), y: Number(m.y), w: num(m.w), h: num(m.h), toX: num(m.to_x), toY: num(m.to_y) }
      ;(marks[m.lws_id] = marks[m.lws_id] || []).push(mark)
      if (m.kind === 'score') (scores[m.lws_id] = scores[m.lws_id] || []).push(mark)
    }
    const rounds = Object.fromEntries((rd.data ?? []).map(r => [r.round, r.status]))
    const detail = { sheets, grades: byLws((gr.data ?? []).map(mapGrade)), rounds, scores, marks, pageUrls }
    set(s => ({ writtenTestDetail: { ...s.writtenTestDetail, [testId]: detail } }))
    return detail
  },

  async decideQuestion(testId, row, { awarded, comment, note }) {
    const d = checkDecision({ row, awarded, comment, note })
    if (!d.ok) return d
    const { error } = await supabase.rpc('written_test_decide', {
      p_test: testId, p_lws: row.lwsId, p_label: row.label, p_awarded: d.awarded, p_comment: d.comment, p_note: d.note,
    })
    if (error) return { ok: false, error: error.message }
    set(s => {
      const det = s.writtenTestDetail[testId]
      if (!det) return {}
      const rows = (det.grades[row.lwsId] ?? []).map(g => (g.label === row.label
        ? { ...g, outcome: d.outcome, awarded: d.awarded, decision: d.decision, teacherComment: d.comment, studentNote: d.note }
        : g))
      return { writtenTestDetail: { ...s.writtenTestDetail, [testId]: { ...det, grades: { ...det.grades, [row.lwsId]: rows } } } }
    })
    return { ok: true, decision: d.decision }
  },

  async setSheetTotal(testId, lwsId, total, comment) {
    const { error } = await supabase.rpc('written_test_set_total', { p_test: testId, p_lws: lwsId, p_total: total, p_comment: comment || null })
    if (error) return { ok: false, error: error.message }
    set(s => {
      const det = s.writtenTestDetail[testId]
      if (!det) return {}
      const sheets = det.sheets.map(x => (x.lwsId === lwsId ? { ...x, manualTotal: Number(total), manualComment: comment || null } : x))
      return { writtenTestDetail: { ...s.writtenTestDetail, [testId]: { ...det, sheets } } }
    })
    return { ok: true }
  },

  // An admin moves the test to another teacher (2026-12-29).
  async assignWrittenTest(test, email) {
    const why = checkAssign(test, email)
    if (why) return { ok: false, error: why }
    const { error } = await supabase.rpc('written_test_assign', { p_test: test.id, p_email: normEmail(email) })
    if (error) return { ok: false, error: error.message }
    await get().loadWrittenTests()
    return { ok: true }
  },

  async sendBackWrittenTest(testId, reason) {
    const { data, error } = await supabase.rpc('written_test_send_back', { p_test: testId, p_reason: reason })
    if (error) return { ok: false, error: error.message }
    await get().loadWrittenTests()
    return { ok: true, round: data ?? null }
  },

  // Publish, then write the result (2026-12-28). The exam holds every
  // published sheet, so publishing again after late sheets replaces it whole.
  // missing: students of the batch with no sheet row, recorded absent.
  // Writing it again (`rerecord`, when the exam write failed after a publish)
  // uses the published sheets only and calls no database function. The exam
  // id comes from the test id. Parents are not messaged (syncAbsences: false),
  // the same as Written Quiz.
  async publishWrittenTest(test, { mode, email, missing = [], rerecord = false }) {
    const det = get().writtenTestDetail[test.id] ?? await get().loadWrittenTestDetail(test.id)
    if (!det) return { ok: false, error: 'Could not load the grades.' }
    const sheets = rerecord ? det.sheets.filter(s => s.publishedAt) : det.sheets
    const plan = planPublish(test, sheets, det.grades, det.rounds, rerecord ? [] : missing)
    if (plan.blockers.length) return { ok: false, error: plan.blockers.join(' ') }
    if (!rerecord) {
      const { error } = await supabase.rpc('written_test_publish', {
        p_test: test.id, p_absent: (missing ?? []).map(m => ({ lwsId: m.lwsId, name: m.name })),
      })
      if (error) return { ok: false, error: error.message }
    }
    const existing = get().exams.find(e => e.id === `exam_${test.id}`) ?? null
    const exam = buildWrittenTestExam(test, plan.students, { mode, email, createdBy: test.createdBy, existing })
    if (existing) get().replaceExam(existing.id, exam, { syncAbsences: false })
    else get().addExam(exam, { syncAbsences: false })
    await Promise.all([get().loadWrittenTests(), get().loadWrittenTestDetail(test.id)])
    return { ok: true, examId: exam.id, absent: plan.absent }
  },
})
