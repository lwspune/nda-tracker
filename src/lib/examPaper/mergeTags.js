// Merge the tags PYQ Vault sends back after reading an attached question paper
// into the exam's questions. PURE; api/_examPaper.js (kind 'qp-tags') calls it.
//
// The same posture as ReuploadTagsModal and "Refresh from bank": the stored
// exam is the record of what the students sat, so
//   - question numbers must match the exam EXACTLY, or nothing is written
//     (students bubbled Q1..QN against the printed paper);
//   - the ANSWER is never replaced. It is Evalbee's key, which graded the
//     students. A different answer from the vault is a second opinion and is
//     reported as a mismatch, the way KeyMismatchPanel reports one;
//   - on the FIRST send, chapter/subtopic/subject are replaced: an exam
//     uploaded without a tags file holds placeholders there (Step3Tags'
//     buildTags: the subject's first chapter, subtopic "General");
//   - every other field, and everything on a later send, is filled only when
//     empty. A value that differs is reported, never applied.

const TAG_FIELDS = ['subject', 'chapter', 'subtopic']

const FILL_FIELDS = [
  'question', 'optionA', 'optionB', 'optionC', 'optionD', 'solution', 'context',
  'difficulty', 'questionId', 'subtopicSlug', 'conceptSlug', 'imageUrl',
  'solutionImageUrl', 'optionImages', 'format', 'numericAnswer',
]

function isAbsent(v) {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  if (typeof v === 'object' && !Array.isArray(v)) return Object.values(v).every(isAbsent)
  return false
}

function same(a, b) {
  if (typeof a === 'object' || typeof b === 'object') return JSON.stringify(a) === JSON.stringify(b)
  return String(a).trim() === String(b).trim()
}

const qNums = rows => rows.map(r => Number(r?.q))

/**
 * @param {object[]} existing  exam.questions, each with `q`
 * @param {object[]} incoming  the vault's rows, each with `q`
 * @param {{ firstSend: boolean }} opts
 * @returns {{ ok: true, questions, mismatches, differences } | { ok: false, code, error }}
 */
export function mergePaperTags(existing, incoming, { firstSend }) {
  if (!Array.isArray(existing) || existing.length === 0) {
    return { ok: false, code: 'not_mcq', error: 'This exam has no questions (a written exam), so it cannot take tags.' }
  }
  if (!Array.isArray(incoming) || incoming.length === 0) {
    return { ok: false, code: 'count_mismatch', error: 'No questions were sent.' }
  }

  const have = qNums(existing)
  const sent = qNums(incoming)
  const sentSet = new Set(sent)
  const lineUp = sent.every(Number.isInteger)
    && sentSet.size === sent.length
    && sent.length === have.length
    && have.every(q => sentSet.has(q))
  if (!lineUp) {
    return {
      ok: false,
      code: 'count_mismatch',
      error: `The exam has ${have.length} questions but ${sent.length} were sent, or their numbers do not line up. Nothing was changed.`,
    }
  }

  const byQ = new Map(incoming.map(r => [Number(r.q), r]))
  const mismatches = []
  const differences = []

  const questions = existing.map(row => {
    const q = Number(row.q)
    const tag = byQ.get(q)
    const out = { ...row }

    for (const field of [...TAG_FIELDS, ...FILL_FIELDS]) {
      const next = tag[field]
      if (isAbsent(next)) continue
      if (isAbsent(row[field]) || (firstSend && TAG_FIELDS.includes(field))) {
        out[field] = next
      } else if (!same(row[field], next)) {
        differences.push({ q, field })
      }
    }

    if (!isAbsent(tag.answer)) {
      if (isAbsent(row.answer)) out.answer = tag.answer
      else if (!same(row.answer, tag.answer)) mismatches.push({ q, tracker: row.answer, vault: tag.answer })
    }
    return out
  })

  return { ok: true, questions, mismatches, differences }
}
