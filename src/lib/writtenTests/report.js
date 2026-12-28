// Check the report PYQ Vault sends for a written test (kind 'wt-report'). PURE.
//
// The vault's own checker has already passed it; this is the tracker's
// boundary, so it re-checks everything a page or a total is built from. The
// grade rules repeat src/lib/assignments/grade.js (homework), plus
// `not_counted`: an answer the paper's "attempt any N" leaves out.
import { CAUSES, TOPIC_CAUSES, MAX_LABEL_CHARS, MAX_FEEDBACK_CHARS, MAX_SUMMARY_CHARS, MAX_TOPIC_CHARS } from '../assignments/grade.js'
import { MARK_KINDS, MAX_NOTE_CHARS, MAX_MARKS } from '../assignments/pageMarks.js'
import { MAX_CHAPTER_CHARS } from './chapters.js'

export const OUTCOMES = ['scored', 'not_attempted', 'not_counted']
export const MAX_PAGES = 60
export const MAX_QUESTIONS = 200
const MAX_CHECK_CHARS = 300
const MAX_REASON_CHARS = 300

const isObj = v => typeof v === 'object' && v !== null && !Array.isArray(v)
const txt = v => (typeof v === 'string' ? v.trim() : '')
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : NaN)
const halves = n => Number.isFinite(n) && Math.round(n * 2) === n * 2
const onPage = v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100
const tidy = n => Math.round(n * 10) / 10

// The scheme's counted total: each choice group counts its `attempt` biggest
// questions (they are equal in practice), every other question counts once.
export function schemeTotal(scheme) {
  const max = new Map(scheme.questions.map(q => [q.label, q.maxMarks]))
  const inChoice = new Set()
  let total = 0
  for (const c of scheme.choices) {
    c.numbers.forEach(n => inChoice.add(n))
    total += c.numbers.map(n => max.get(n) ?? 0).sort((a, b) => b - a).slice(0, c.attempt).reduce((s, m) => s + m, 0)
  }
  for (const q of scheme.questions) if (!inChoice.has(q.label)) total += q.maxMarks
  return tidy(total)
}

function checkScheme(raw, errors) {
  if (!isObj(raw) || !Array.isArray(raw.questions) || raw.questions.length === 0) {
    errors.push('scheme needs a list of questions.')
    return null
  }
  if (raw.questions.length > MAX_QUESTIONS) errors.push(`scheme: at most ${MAX_QUESTIONS} questions.`)
  const questions = []
  const seen = new Set()
  raw.questions.forEach((q, i) => {
    const label = txt(q?.label)
    const maxMarks = num(q?.maxMarks)
    if (!label || label.length > MAX_LABEL_CHARS) { errors.push(`scheme question ${i + 1}: label must be 1-${MAX_LABEL_CHARS} characters.`); return }
    if (seen.has(label)) { errors.push(`scheme: question ${label} is listed twice.`); return }
    seen.add(label)
    if (!(maxMarks > 0) || !halves(maxMarks)) { errors.push(`scheme question ${label}: max marks must be above 0, in halves.`); return }
    // The bank chapter PYQ Vault matched the question to (2026-12-28), for the
    // chapter bars; absent on a test it could not match.
    const chapter = txt(q?.chapter)
    if (chapter.length > MAX_CHAPTER_CHARS) errors.push(`scheme question ${label}: chapter is over ${MAX_CHAPTER_CHARS} characters.`)
    questions.push({ label, maxMarks, answer: txt(q?.answer).slice(0, 2000), ...(chapter ? { chapter } : {}) })
  })
  const choices = []
  for (const [i, c] of (Array.isArray(raw.choices) ? raw.choices : []).entries()) {
    const numbers = Array.isArray(c?.numbers) ? c.numbers.map(txt) : []
    const attempt = c?.attempt
    if (numbers.length < 2 || numbers.some(n => !seen.has(n)) || !Number.isInteger(attempt) || attempt < 1 || attempt >= numbers.length) {
      errors.push(`scheme choice ${i + 1}: needs 2+ questions from the scheme and an attempt count below that.`)
      continue
    }
    choices.push({ numbers, attempt })
  }
  return { questions, choices }
}

function checkGrades(sheet, scheme, at, errors) {
  const byLabel = new Map((Array.isArray(sheet.grades) ? sheet.grades : []).map(g => [txt(g?.label), g]))
  if (!Array.isArray(sheet.grades) || sheet.grades.length !== scheme.questions.length || byLabel.size !== scheme.questions.length) {
    errors.push(`${at}: needs exactly one grade for each of the ${scheme.questions.length} questions.`)
  }
  const out = []
  scheme.questions.forEach((q, i) => {
    const g = byLabel.get(q.label)
    const here = `${at} Q.${q.label}`
    if (!isObj(g)) { errors.push(`${here}: no grade.`); return }
    const outcome = g.outcome
    if (!OUTCOMES.includes(outcome)) { errors.push(`${here}: outcome must be one of ${OUTCOMES.join(', ')}.`); return }
    const scored = outcome === 'scored'
    const awarded = g.awarded === null || g.awarded === undefined ? null : num(g.awarded)
    if (!scored && awarded !== null) errors.push(`${here}: only a scored question has marks.`)
    if (scored) {
      if (!halves(awarded)) errors.push(`${here}: marks must be in halves.`)
      else if (awarded < 0 || awarded > q.maxMarks) errors.push(`${here}: marks must be 0 to ${q.maxMarks}.`)
    }
    const earned = txt(g.earned), missing = txt(g.missing), cause = txt(g.cause), topic = txt(g.topic), checkThis = txt(g.checkThis)
    for (const [k, v, max] of [['earned', earned, MAX_FEEDBACK_CHARS], ['missing', missing, MAX_FEEDBACK_CHARS], ['topic', topic, MAX_TOPIC_CHARS], ['checkThis', checkThis, MAX_CHECK_CHARS]]) {
      if (v.length > max) errors.push(`${here}: ${k} is over ${max} characters.`)
    }
    const lost = scored && halves(awarded) && awarded < q.maxMarks
    if (lost && !CAUSES.includes(cause)) errors.push(`${here}: marks were lost, so it needs a cause (${CAUSES.join(', ')}).`)
    if (scored && awarded === q.maxMarks && (cause || topic || missing)) errors.push(`${here}: full marks, so missing, cause and topic stay empty.`)
    if (!scored && (cause || topic)) errors.push(`${here}: only a scored question has a cause.`)
    if (lost && TOPIC_CAUSES.includes(cause) && !topic) errors.push(`${here}: a ${cause} cause needs a topic.`)
    if (topic && !TOPIC_CAUSES.includes(cause)) errors.push(`${here}: a topic goes only with ${TOPIC_CAUSES.join(' or ')}.`)
    out.push({ position: i + 1, label: q.label, maxMarks: q.maxMarks, outcome, awarded: scored ? awarded : null,
      earned, missing, cause: cause || null, topic: topic || null, checkThis: checkThis || null })
  })
  return out
}

function checkMarks(sheet, labels, at, errors) {
  const marks = Array.isArray(sheet.marks) ? sheet.marks : null
  if (!marks) { errors.push(`${at}: needs a marks list (it may be empty).`); return [] }
  if (marks.length > MAX_MARKS) errors.push(`${at}: at most ${MAX_MARKS} marks.`)
  const out = []
  marks.forEach((m, i) => {
    const here = `${at} mark ${i + 1}`
    if (!isObj(m)) { errors.push(`${here}: not an object.`); return }
    const label = txt(m.label)
    if (!labels.has(label)) { errors.push(`${here}: there is no question "${label}".`); return }
    if (!MARK_KINDS.includes(m.kind)) { errors.push(`${here}: kind must be one of ${MARK_KINDS.join(', ')}.`); return }
    if (!Number.isInteger(m.page) || m.page < 1 || m.page > sheet.markedPages) errors.push(`${here}: page must be 1 to ${sheet.markedPages}.`)
    if (!onPage(m.x) || !onPage(m.y)) errors.push(`${here}: x and y must be 0 to 100.`)
    const text = txt(m.text)
    if (m.kind === 'note' && (!text || text.length > MAX_NOTE_CHARS)) errors.push(`${here}: a note needs text of 1-${MAX_NOTE_CHARS} characters.`)
    if (m.kind !== 'note' && text) errors.push(`${here}: only a note has text${m.kind === 'score' ? ' (a score prints the grade)' : ''}.`)
    const circle = m.kind === 'circle'
    if (circle && !(onPage(m.w) && onPage(m.h) && m.w > 0 && m.h > 0)) errors.push(`${here}: a circle needs a width and height.`)
    const to = isObj(m.to) ? m.to : null
    if (to && (m.kind !== 'note' || !onPage(to.x) || !onPage(to.y))) errors.push(`${here}: only a note has a line, inside the page.`)
    out.push({ page: m.page, label, kind: m.kind, x: m.x, y: m.y, w: circle ? m.w : null, h: circle ? m.h : null,
      text: m.kind === 'note' ? text : null, toX: to ? to.x : null, toY: to ? to.y : null })
  })
  return out
}

// test: { maxMarks }. expected: the LWS IDs of every sheet handed in (not
// absent). payload: { scheme, sheets: [...] }.
// → { ok: true, scheme, sheets } | { ok: false, errors }
export function validateWrittenReport({ test, expected, payload }) {
  const errors = []
  if (!isObj(payload)) return { ok: false, errors: ['The report is not an object.'] }
  const scheme = checkScheme(payload.scheme, errors)
  if (!scheme) return { ok: false, errors }
  const total = schemeTotal(scheme)
  if (total !== Number(test.maxMarks)) errors.push(`The scheme adds up to ${total} but the test is out of ${Number(test.maxMarks)}.`)

  const want = new Set(expected ?? [])
  const got = new Set()
  const labels = new Set(scheme.questions.map(q => q.label))
  const sheets = []
  for (const [i, raw] of (Array.isArray(payload.sheets) ? payload.sheets : []).entries()) {
    const lwsId = txt(raw?.lwsId)
    const at = `Sheet ${lwsId || i + 1}`
    if (!want.has(lwsId)) { errors.push(`${at}: ${lwsId || 'this'} did not hand in a sheet for this test.`); continue }
    if (got.has(lwsId)) { errors.push(`${at}: sent twice.`); continue }
    got.add(lwsId)
    if (raw.status === 'unreadable') {
      const reason = txt(raw.reason)
      if (!reason || reason.length > MAX_REASON_CHARS) errors.push(`${at}: an unreadable sheet needs a reason of 1-${MAX_REASON_CHARS} characters.`)
      sheets.push({ lwsId, status: 'unreadable', reason })
      continue
    }
    if (raw.status !== 'graded') { errors.push(`${at}: status must be graded or unreadable.`); continue }
    const markedPages = raw.markedPages
    if (!Number.isInteger(markedPages) || markedPages < 1 || markedPages > MAX_PAGES) errors.push(`${at}: markedPages must be 1 to ${MAX_PAGES}.`)
    const wentWell = txt(raw.wentWell), nextSteps = txt(raw.nextSteps)
    if (wentWell.length > MAX_SUMMARY_CHARS || nextSteps.length > MAX_SUMMARY_CHARS) errors.push(`${at}: wentWell and nextSteps are at most ${MAX_SUMMARY_CHARS} characters.`)
    const grades = checkGrades(raw, scheme, at, errors)
    const marks = checkMarks({ ...raw, markedPages }, labels, at, errors)
    sheets.push({ lwsId, status: 'graded', wentWell, nextSteps, markedPages, grades, marks })
  }
  for (const id of want) if (!got.has(id)) errors.push(`Sheet ${id}: missing from the report.`)
  return errors.length ? { ok: false, errors } : { ok: true, scheme, sheets }
}
