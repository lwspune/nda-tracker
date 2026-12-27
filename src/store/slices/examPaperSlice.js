import { supabase } from '../../lib/supabase'
import { getSession } from './session'
import { EXAM_PAPERS_BUCKET, validatePaperFiles, paperFilePath } from '../../lib/examPaper/upload'
import { mapRequestRow, buildRequestRow } from '../../lib/examPaper/requests'
import { isBankExam } from '../../lib/examPaper/bankExams'

// Question papers attached to MCQ exams for PYQ Vault to read (CROSS_APP_SYNC.md
// section 3). Supabase only: there is no local-dev file fallback, because the
// vault reads the files from Storage.
export const createExamPaperSlice = (set, get) => ({
  examPaperRequests: {},

  async loadExamPaperRequests() {
    if (!(await getSession())) return
    const { data, error } = await supabase.from('exam_paper_requests').select('*')
    if (error) { console.error('[exam paper] load failed:', error); return }
    const byExam = {}
    for (const r of data || []) byExam[r.exam_id] = mapRequestRow(r)
    set({ examPaperRequests: byExam })
  },

  // files: File objects in page order. Returns { ok, request } | { ok: false, error }.
  async attachExamPaper(examId, files, bankExam) {
    const checked = validatePaperFiles(files)
    if (!checked.ok) return checked
    if (!isBankExam(bankExam)) return { ok: false, error: 'Pick which exam this paper belongs to.' }

    const session = await getSession()
    if (!session) return { ok: false, error: 'Sign in again to attach a paper.' }

    const prior = get().examPaperRequests[examId]
    if (prior && prior.status !== 'waiting') {
      return { ok: false, error: 'PYQ Vault is already reading this paper, so it cannot be replaced.' }
    }

    try {
      const meta = checked.files.map((f, i) => ({
        path: paperFilePath(examId, i, f.ext), name: f.name, type: f.type, size: f.size,
      }))
      for (let i = 0; i < meta.length; i++) {
        const { error } = await supabase.storage
          .from(EXAM_PAPERS_BUCKET)
          .upload(meta[i].path, files[i], { contentType: meta[i].type, upsert: true })
        if (error) throw new Error(`Could not upload ${meta[i].name}: ${error.message}`)
      }

      const { data, error } = await supabase
        .from('exam_paper_requests')
        .upsert(buildRequestRow({ examId, bankExam, files: meta, uploadedBy: session.user?.email }), { onConflict: 'exam_id' })
        .select()
        .single()
      if (error) throw new Error(error.message)
      const request = mapRequestRow(data)
      set(s => ({ examPaperRequests: { ...s.examPaperRequests, [examId]: request } }))

      // A replacement with fewer pages leaves the old extra files behind.
      const keep = new Set(meta.map(m => m.path))
      const stale = (prior?.files || []).map(f => f.path).filter(p => !keep.has(p))
      if (stale.length > 0) {
        const { error: rmErr } = await supabase.storage.from(EXAM_PAPERS_BUCKET).remove(stale)
        if (rmErr) console.error('[exam paper] could not remove replaced files:', rmErr)
      }
      return { ok: true, request }
    } catch (e) {
      console.error('[exam paper] attach failed:', e)
      return { ok: false, error: e.message }
    }
  },
})
