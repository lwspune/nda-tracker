// The tags PYQ Vault sends back after reading a question paper a teacher
// attached. The rules that matter:
//   - question numbers must match the exam exactly, or nothing is written;
//   - the stored ANSWER is never replaced (it is Evalbee's key, which graded
//     the students); a different answer from the vault is REPORTED;
//   - the first send replaces the placeholder chapter/subtopic the upload
//     wizard filled in; a later send only fills what is empty.
import { describe, it, expect } from 'vitest'
import { mergePaperTags } from '../mergeTags'

// What an exam uploaded WITHOUT a tags file holds (Step3Tags.buildTags).
const placeholder = (q, answer) => ({
  q, subject: null, chapter: 'Logarithms', subtopic: 'General',
  question: null, optionA: null, optionB: null, optionC: null, optionD: null,
  answer, solution: null,
})

const vaultRow = (q, answer, over = {}) => ({
  q, questionId: `id-${q}`, subject: 'Maths', chapter: 'Matrices & Determinants',
  subtopic: 'Determinants', question: `stem ${q}`, optionA: 'a', optionB: 'b',
  optionC: 'c', optionD: 'd', answer, solution: `sol ${q}`, difficulty: 'Easy',
  context: null, imageUrl: null, ...over,
})

describe('mergePaperTags', () => {
  it('first send: replaces the placeholder chapter and fills every empty field', () => {
    const r = mergePaperTags([placeholder(1, 'A'), placeholder(2, 'C')],
      [vaultRow(1, 'A'), vaultRow(2, 'C')], { firstSend: true })
    expect(r.ok).toBe(true)
    expect(r.questions[0]).toMatchObject({
      q: 1, chapter: 'Matrices & Determinants', subtopic: 'Determinants',
      question: 'stem 1', optionB: 'b', solution: 'sol 1', questionId: 'id-1', answer: 'A',
    })
    expect(r.mismatches).toEqual([])
  })

  it('never replaces the stored answer: a different one is reported', () => {
    const r = mergePaperTags([placeholder(1, 'A'), placeholder(2, 'C')],
      [vaultRow(1, 'B'), vaultRow(2, 'C')], { firstSend: true })
    expect(r.questions[0].answer).toBe('A')
    expect(r.mismatches).toEqual([{ q: 1, tracker: 'A', vault: 'B' }])
  })

  it('fills an answer only when the exam has none', () => {
    const r = mergePaperTags([placeholder(1, null)], [vaultRow(1, 'D')], { firstSend: true })
    expect(r.questions[0].answer).toBe('D')
    expect(r.mismatches).toEqual([])
  })

  it('later send: fills only what is empty and reports what differs', () => {
    const tagged = { ...placeholder(1, 'A'), chapter: 'Functions', subtopic: 'Domain', question: 'edited stem' }
    const r = mergePaperTags([tagged], [vaultRow(1, 'A')], { firstSend: false })
    expect(r.questions[0]).toMatchObject({
      chapter: 'Functions', subtopic: 'Domain', question: 'edited stem', solution: 'sol 1',
    })
    expect(r.differences.map(d => d.field).sort()).toEqual(['chapter', 'question', 'subtopic'])
  })

  it('does not report a field the vault leaves empty', () => {
    const r = mergePaperTags([{ ...placeholder(1, 'A'), solution: 'teacher note' }],
      [vaultRow(1, 'A', { solution: null })], { firstSend: false })
    expect(r.questions[0].solution).toBe('teacher note')
    expect(r.differences.find(d => d.field === 'solution')).toBeUndefined()
  })

  it('keeps every field it does not own (the exam row is spread first)', () => {
    const r = mergePaperTags([{ ...placeholder(1, 'A'), custom: 42 }], [vaultRow(1, 'A')], { firstSend: true })
    expect(r.questions[0].custom).toBe(42)
  })

  it('refuses a different number of questions, writing nothing', () => {
    const r = mergePaperTags([placeholder(1, 'A'), placeholder(2, 'B')], [vaultRow(1, 'A')], { firstSend: true })
    expect(r).toMatchObject({ ok: false, code: 'count_mismatch' })
  })

  it('refuses question numbers that do not line up, even when the count does', () => {
    const r = mergePaperTags([placeholder(1, 'A'), placeholder(2, 'B')],
      [vaultRow(1, 'A'), vaultRow(3, 'B')], { firstSend: true })
    expect(r).toMatchObject({ ok: false, code: 'count_mismatch' })
  })

  it('refuses a repeated question number', () => {
    const r = mergePaperTags([placeholder(1, 'A'), placeholder(2, 'B')],
      [vaultRow(1, 'A'), vaultRow(1, 'B')], { firstSend: true })
    expect(r.ok).toBe(false)
  })

  it('refuses an exam with no questions (a written exam)', () => {
    const r = mergePaperTags([], [vaultRow(1, 'A')], { firstSend: true })
    expect(r).toMatchObject({ ok: false, code: 'not_mcq' })
  })

  it('returns the questions in the exam\'s own order', () => {
    const r = mergePaperTags([placeholder(2, 'B'), placeholder(1, 'A')],
      [vaultRow(1, 'A'), vaultRow(2, 'B')], { firstSend: true })
    expect(r.questions.map(q => q.q)).toEqual([2, 1])
  })
})
