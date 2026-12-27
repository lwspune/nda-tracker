// exam_paper_requests rows ↔ the store, and what the Exams page shows. PURE.

export function mapRequestRow(r) {
  return {
    examId: r.exam_id,
    bankExam: r.bank_exam,
    files: Array.isArray(r.files) ? r.files : [],
    status: r.status,
    uploadedBy: r.uploaded_by ?? null,
    vaultPaperId: r.vault_paper_id ?? null,
    mismatches: Array.isArray(r.mismatches) ? r.mismatches : [],
    differences: r.differences ?? 0,
    createdAt: r.created_at ?? null,
    updatedAt: r.updated_at ?? null,
    pulledAt: r.pulled_at ?? null,
    taggedAt: r.tagged_at ?? null,
  }
}

// The browser only ever writes a WAITING request (the RLS policies refuse
// anything else); the vault moves it on through the service role.
export function buildRequestRow({ examId, bankExam, files, uploadedBy }) {
  return {
    exam_id: examId,
    bank_exam: bankExam,
    files,
    status: 'waiting',
    uploaded_by: uploadedBy ?? null,
    updated_at: new Date().toISOString(),
  }
}

// { label, note?, tone } for the chip on an exam card, or null with no request.
export function paperStatus(request) {
  if (!request) return null
  if (request.status === 'waiting') {
    return { label: 'Paper waiting to be read', tone: 'neutral' }
  }
  if (request.status === 'pulled') {
    return { label: 'Paper being read by PYQ Vault', tone: 'neutral' }
  }
  const n = (request.mismatches || []).length
  return {
    label: 'Tags added from the paper',
    tone: n > 0 ? 'warning' : 'success',
    note: n > 0
      ? `${n} ${n === 1 ? 'answer differs' : 'answers differ'} from the results key: ${request.mismatches.map(m => `Q${m.q} (key ${m.tracker}, PYQ Vault ${m.vault})`).join(', ')}. Grades still use the results key.`
      : undefined,
  }
}

// An MCQ exam that has no question text yet (no tags file was given) can take a
// paper, and so can one whose paper is still waiting (to replace it). Once PYQ
// Vault has pulled the paper it cannot be swapped.
export function canAttachPaper(exam, request) {
  const qs = exam?.questions
  if (!Array.isArray(qs) || qs.length === 0) return false
  if (request) return request.status === 'waiting'
  return !qs.some(q => typeof q?.question === 'string' && q.question.trim() !== '')
}
