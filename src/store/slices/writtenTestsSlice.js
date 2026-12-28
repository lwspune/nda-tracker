import { supabase } from '../../lib/supabase'
import { getSession } from './session'
import {
  WRITTEN_TESTS_BUCKET, MAX_FILES, checkFiles, validateTestForm, draftProgress, newTestId, paperPath, sheetPath, markedPath,
} from '../../lib/writtenTests/upload'
import { checkDecision, planApproval, buildWrittenTestExam } from '../../lib/writtenTests/review'

// Written tests graded by PYQ Vault (2026-12-27; CROSS_APP_SYNC.md section 4).
// Supabase only: PYQ Vault reads the files from Storage. Review, send-back and
// approval go through the database functions, which re-check everything.

const LINK_TTL_SECONDS = 3600
const n = v => (v === null || v === undefined ? null : Number(v))

export const mapTest = r => ({
  id: r.id, name: r.name, date: r.test_date, subject: r.subject, batch: r.batch, maxMarks: n(r.max_marks),
  paperFiles: r.paper_files ?? [], status: r.status, source: r.source, createdBy: r.created_by ?? null,
  scheme: r.scheme ?? null, sentBackReason: r.sent_back_reason ?? null, examId: r.exam_id ?? null,
  gradedAt: r.graded_at ?? null, approvedAt: r.approved_at ?? null, createdAt: r.created_at,
})
export const mapSheet = r => ({
  lwsId: r.lws_id, name: r.name, absent: r.absent, files: r.files ?? [], graded: r.graded,
  unreadableReason: r.unreadable_reason ?? null, wentWell: r.went_well ?? '', nextSteps: r.next_steps ?? '',
  markedPages: r.marked_pages ?? 0, manualTotal: n(r.manual_total), manualComment: r.manual_comment ?? null,
  pagesDeletedAt: r.pages_deleted_at ?? null,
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
  writtenTestDetail: {},   // testId -> { sheets, grades: { lwsId: rows }, scores: { lwsId: marks }, pageUrls: { path: url } }

  async loadWrittenTests() {
    if (!supabase || !(await getSession())) return
    const { data, error } = await supabase.from('written_tests').select('*').order('created_at', { ascending: false }).limit(300)
    if (error) { console.error('[written tests] load failed:', error.message); return }
    set({ writtenTests: (data ?? []).map(mapTest) })
  },

  // Uploading is saved as it goes (2026-12-28), so a teacher can add the sheets
  // over several sittings: startWrittenTest saves the details and paper as a
  // draft (`uploading`), each sheet and each absence is saved on its own, and
  // sendWrittenTest moves a complete draft to `waiting` for PYQ Vault.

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

  // Send a draft to PYQ Vault. Re-reads what is saved rather than trusting the
  // screen, so a sheet that failed in another tab cannot slip through.
  async sendWrittenTest(testId, roster) {
    const [sh, ts] = await Promise.all([
      supabase.from('written_test_sheets').select('lws_id, name, absent, files').eq('test_id', testId),
      supabase.from('written_tests').select('status, paper_files').eq('id', testId),
    ])
    const err = sh.error ?? ts.error
    if (err) return { ok: false, error: `Could not check the upload: ${err.message}` }
    const test = (ts.data ?? [])[0]
    if (!test || test.status !== 'uploading') return { ok: false, error: 'This test was already sent or deleted.' }
    if ((test.paper_files ?? []).length === 0) return { ok: false, error: 'Add the question paper first.' }
    const saved = (sh.data ?? []).map(r => ({ lwsId: r.lws_id, name: r.name, absent: r.absent, files: r.files ?? [] }))
    const p = draftProgress({ roster, saved })
    if (!p.complete) {
      return { ok: false, error: p.withSheets === 0 ? 'Add at least one answer sheet.' : `Add a sheet or tick absent for: ${p.missing.join(', ')}.` }
    }
    const { data, error } = await supabase.from('written_tests').update({ status: 'waiting', updated_at: new Date().toISOString() })
      .eq('id', testId).eq('status', 'uploading').select('id')
    if (error) return { ok: false, error: `Could not send the test to PYQ Vault: ${error.message}` }
    if (!(data ?? []).length) return { ok: false, error: 'This test was already sent or deleted.' }
    await get().loadWrittenTests()
    return { ok: true }
  },

  async deleteWrittenTest(test) {
    if (!supabase) return { ok: false, error: 'Not connected.' }
    const paths = [...(test.paperFiles ?? []).map(f => f.path)]
    const { data: sh } = await supabase.from('written_test_sheets').select('files').eq('test_id', test.id)
    for (const s of sh ?? []) for (const f of s.files ?? []) paths.push(f.path)
    const { error } = await supabase.from('written_tests').delete().eq('id', test.id).in('status', ['uploading', 'waiting'])
    if (error) return { ok: false, error: error.message }
    if (paths.length) await supabase.storage.from(WRITTEN_TESTS_BUCKET).remove(paths)
    await get().loadWrittenTests()
    return { ok: true }
  },

  async loadWrittenTestDetail(testId) {
    if (!supabase || !(await getSession())) return null
    const [sh, gr, mk] = await Promise.all([
      supabase.from('written_test_sheets').select('*').eq('test_id', testId),
      supabase.from('written_test_grades').select('*').eq('test_id', testId),
      supabase.from('written_test_page_marks').select('lws_id, page, label, kind, x, y').eq('test_id', testId).eq('kind', 'score'),
    ])
    const err = sh.error ?? gr.error ?? mk.error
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
    for (const m of mk.data ?? []) (scores[m.lws_id] = scores[m.lws_id] || []).push({ kind: m.kind, page: m.page, label: m.label, x: Number(m.x), y: Number(m.y) })
    const detail = { sheets, grades: byLws((gr.data ?? []).map(mapGrade)), scores, pageUrls }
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

  async sendBackWrittenTest(testId, reason) {
    const { error } = await supabase.rpc('written_test_send_back', { p_test: testId, p_reason: reason })
    if (error) return { ok: false, error: error.message }
    await get().loadWrittenTests()
    return { ok: true }
  },

  // Approve, then write the result. Writing it again (`rerecord`) is safe: the
  // exam id comes from the test id. Parents are not messaged (syncAbsences:
  // false), the same as Written Quiz.
  async approveWrittenTest(test, { mode, email, rerecord = false }) {
    const det = get().writtenTestDetail[test.id] ?? await get().loadWrittenTestDetail(test.id)
    if (!det) return { ok: false, error: 'Could not load the grades.' }
    const plan = planApproval(test, det.sheets, det.grades)
    if (plan.blockers.length) return { ok: false, error: plan.blockers.join(' ') }
    if (!rerecord) {
      const { error } = await supabase.rpc('written_test_approve', { p_test: test.id })
      if (error) return { ok: false, error: error.message }
    }
    const existing = get().exams.find(e => e.id === `exam_${test.id}`) ?? null
    const exam = buildWrittenTestExam(test, plan.students, { mode, email, createdBy: test.createdBy, existing })
    if (existing) get().replaceExam(existing.id, exam, { syncAbsences: false })
    else get().addExam(exam, { syncAbsences: false })
    await get().loadWrittenTests()
    return { ok: true, examId: exam.id, absent: plan.absent }
  },
})
