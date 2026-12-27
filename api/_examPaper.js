// Question papers attached to MCQ exams, read by PYQ Vault (owner, 2026-12-27).
// Contract: CROSS_APP_SYNC.md section 3. Dispatched from api/quiz-import.js
// (12/12 Hobby functions; this `_` file is a helper and does not count).
//
// All three kinds authenticate on VAULT_SYNC_SECRET, the per-institute secret
// the paper push already uses, so provisioning an institute stays one value.
//
//   qp-queue  — waiting papers, each with the exam's facts, its stored answer
//               key (Evalbee's) and 10-minute download links
//   qp-pulled — the vault has stored its own copy; the paper can no longer be
//               swapped from the browser (the RLS policies read the status)
//   qp-tags   — the vault's tags, merged onto exams.questions by
//               mergePaperTags. NEVER writes exam_results: grading stays with
//               Evalbee, and a different answer is reported, not applied.
import { createClient } from '@supabase/supabase-js'
import { createHash, timingSafeEqual } from 'crypto'
import { bearerFrom } from './_auth.js'
import { mergePaperTags } from '../src/lib/examPaper/mergeTags.js'
import { EXAM_PAPERS_BUCKET } from '../src/lib/examPaper/upload.js'

const LINK_TTL_SECONDS = 600

function sameSecret(token, secret) {
  const h = (s) => createHash('sha256').update(String(s)).digest()
  return Boolean(token) && timingSafeEqual(h(token), h(secret))
}

// Auth + a service-role client, or null after answering the request. Shared
// with the written-test kinds (api/_writtenTests.js): one secret per institute.
export function openVaultSync(req, res, env) {
  const secret = env.VAULT_SYNC_SECRET || process.env.VAULT_SYNC_SECRET || ''
  if (!secret) {
    res.status(500).json({ ok: false, error: 'Question-paper sync is not configured: set VAULT_SYNC_SECRET.' })
    return null
  }
  if (!sameSecret(bearerFrom(req), secret)) {
    res.status(401).json({ ok: false, error: 'Unauthorized' })
    return null
  }
  const url = env.VITE_SUPABASE_URL || process.env.VITE_SUPABASE_URL
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    res.status(500).json({ ok: false, error: 'Supabase is not configured on the server' })
    return null
  }
  return createClient(url, serviceKey)
}

const examIdOf = (body) => String(body?.examId || '').trim()

export async function handleQpQueue(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return

  const { data: requests, error } = await supabase
    .from('exam_paper_requests')
    .select('*')
    .eq('status', 'waiting')
    .order('created_at')
  if (error) {
    res.status(500).json({ ok: false, error: 'Could not read waiting papers', detail: error.message })
    return
  }
  if (!requests || requests.length === 0) {
    res.status(200).json({ ok: true, papers: [], skipped: [] })
    return
  }

  const { data: exams, error: examErr } = await supabase
    .from('exams')
    .select('id, name, date, subject, marking, questions')
    .in('id', requests.map(r => r.exam_id))
  if (examErr) {
    res.status(500).json({ ok: false, error: 'Could not read the exams', detail: examErr.message })
    return
  }
  const examById = new Map((exams || []).map(e => [e.id, e]))

  const skipped = []
  const ready = []
  for (const r of requests) {
    const exam = examById.get(r.exam_id)
    if (!exam) { skipped.push({ examId: r.exam_id, reason: 'exam not found (deleted, or not saved yet)' }); continue }
    if (!Array.isArray(exam.questions) || exam.questions.length === 0) {
      skipped.push({ examId: r.exam_id, reason: 'exam has no questions (written exam)' })
      continue
    }
    ready.push({ r, exam })
  }

  const paths = ready.flatMap(({ r }) => (r.files || []).map(f => f.path))
  let urlByPath = new Map()
  if (paths.length > 0) {
    const { data: signed, error: signErr } = await supabase.storage
      .from(EXAM_PAPERS_BUCKET)
      .createSignedUrls(paths, LINK_TTL_SECONDS)
    if (signErr) {
      res.status(500).json({ ok: false, error: 'Could not make download links', detail: signErr.message })
      return
    }
    urlByPath = new Map((signed || []).filter(s => !s.error).map(s => [s.path, s.signedUrl]))
  }

  const papers = []
  for (const { r, exam } of ready) {
    const files = (r.files || []).map(f => ({
      path: f.path, name: f.name, type: f.type, size: f.size, url: urlByPath.get(f.path) || null,
    }))
    if (files.some(f => !f.url)) {
      skipped.push({ examId: r.exam_id, reason: 'a file is missing from storage' })
      continue
    }
    const answerKey = {}
    for (const q of exam.questions) if (q?.answer) answerKey[q.q] = q.answer
    papers.push({
      examId: r.exam_id,
      name: exam.name,
      date: exam.date,
      subject: exam.subject,
      marking: exam.marking,
      bankExam: r.bank_exam,
      questionCount: exam.questions.length,
      answerKey,
      files,
      uploadedBy: r.uploaded_by,
      uploadedAt: r.created_at,
    })
  }

  res.status(200).json({ ok: true, papers, skipped })
}

export async function handleQpPulled(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const examId = examIdOf(req.body)
  if (!examId) { res.status(400).json({ ok: false, error: 'examId is required' }); return }

  const now = new Date().toISOString()
  const { data, error } = await supabase
    .from('exam_paper_requests')
    .update({
      status: 'pulled',
      pulled_at: now,
      updated_at: now,
      vault_paper_id: req.body?.vaultPaperId ? String(req.body.vaultPaperId) : null,
    })
    .eq('exam_id', examId)
    .eq('status', 'waiting')
    .select('exam_id')
  if (error) {
    res.status(500).json({ ok: false, error: 'Could not mark the paper pulled', detail: error.message })
    return
  }
  if (!data || data.length === 0) {
    res.status(404).json({ ok: false, error: `No waiting paper for exam ${examId}` })
    return
  }
  res.status(200).json({ ok: true, examId })
}

export async function handleQpTags(req, res, env) {
  const supabase = openVaultSync(req, res, env)
  if (!supabase) return
  const body = req.body || {}
  const examId = examIdOf(body)
  const questions = Array.isArray(body.questions) ? body.questions : []
  if (!examId) { res.status(400).json({ ok: false, error: 'examId is required' }); return }
  if (questions.length === 0) { res.status(400).json({ ok: false, error: 'questions[] is empty' }); return }

  const { data: request, error: reqErr } = await supabase
    .from('exam_paper_requests')
    .select('*')
    .eq('exam_id', examId)
    .maybeSingle()
  if (reqErr) {
    res.status(500).json({ ok: false, error: 'Could not read the paper request', detail: reqErr.message })
    return
  }
  // Only an exam whose admin attached a paper takes tags this way. Anything else
  // goes through the tags Excel, which shows the admin a review step first.
  if (!request) {
    res.status(404).json({ ok: false, error: `Exam ${examId} has no attached question paper` })
    return
  }

  const { data: exam, error: examErr } = await supabase
    .from('exams')
    .select('id, questions')
    .eq('id', examId)
    .maybeSingle()
  if (examErr) {
    res.status(500).json({ ok: false, error: 'Could not read the exam', detail: examErr.message })
    return
  }
  if (!exam) { res.status(404).json({ ok: false, error: `Exam ${examId} not found` }); return }

  const firstSend = request.status !== 'tagged'
  const merged = mergePaperTags(exam.questions, questions, { firstSend })
  if (!merged.ok) {
    res.status(409).json({ ok: false, code: merged.code, error: merged.error, examId })
    return
  }

  const now = new Date().toISOString()
  const { error: writeErr } = await supabase
    .from('exams')
    .update({ questions: merged.questions, updated_at: now })
    .eq('id', examId)
  if (writeErr) {
    res.status(500).json({ ok: false, error: 'Could not save the tags', detail: writeErr.message })
    return
  }

  const { error: markErr } = await supabase
    .from('exam_paper_requests')
    .update({
      status: 'tagged',
      tagged_at: now,
      updated_at: now,
      vault_paper_id: body.vaultPaperId ? String(body.vaultPaperId) : request.vault_paper_id ?? null,
      mismatches: merged.mismatches,
      differences: merged.differences.length,
    })
    .eq('exam_id', examId)
  if (markErr) {
    // The tags ARE saved; only the status lags. A re-send is safe (it fills only
    // what is empty), so say so rather than failing the whole call.
    res.status(200).json({
      ok: true, examId, firstSend, questionCount: merged.questions.length,
      mismatches: merged.mismatches, differences: merged.differences,
      warning: `Tags saved, but the paper status was not updated: ${markErr.message}`,
    })
    return
  }

  res.status(200).json({
    ok: true, examId, firstSend, questionCount: merged.questions.length,
    mismatches: merged.mismatches, differences: merged.differences,
  })
}
