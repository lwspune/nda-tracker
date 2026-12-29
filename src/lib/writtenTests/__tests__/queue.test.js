import { describe, it, expect } from 'vitest'
import { queueEntries, feedbackEntries, missingMarkedPages } from '../queue'

const test = { id: 'wt_1', name: 'Unit test 2', test_date: '2026-12-20', subject: 'Maths', batch: 'NDA A', max_marks: 5, status: 'open',
  created_by: 't@x', created_at: '2026-12-27T08:00:00Z', scheme: null,
  paper_files: [{ path: 'wt_1/paper/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 9 }] }
const sheets = [
  { test_id: 'wt_1', lws_id: 'A', name: 'Asha', absent: false, round: 1, files: [{ path: 'wt_1/sheets/A/01.jpg', name: 'a.jpg', type: 'image/jpeg', size: 5 }] },
  { test_id: 'wt_1', lws_id: 'B', name: 'Bilal', absent: false, round: null, files: [{ path: 'wt_1/sheets/B/01.jpg', name: 'b.jpg', type: 'image/jpeg', size: 5 }] },
  { test_id: 'wt_1', lws_id: 'C', name: 'Chetan', absent: true, round: null, files: [] },
]
const urls = { 'wt_1/paper/01.pdf': 'https://s/p', 'wt_1/sheets/A/01.jpg': 'https://s/a' }
const round1 = { test_id: 'wt_1', round: 1, status: 'waiting', regrade_reason: null }

describe('queueEntries', () => {
  it('gives PYQ Vault one entry per waiting round: the paper and that round\'s sheets by LWS ID, never a name', () => {
    const { tests, skipped } = queueEntries([test], [round1], sheets, urls)
    expect(skipped).toEqual([])
    expect(tests[0]).toEqual({
      testId: 'wt_1', round: 1, name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', batch: 'NDA A', maxMarks: 5,
      status: 'waiting', sentBackReason: null, createdBy: 't@x', scheme: null,
      paper: [{ path: 'wt_1/paper/01.pdf', name: 'qp.pdf', type: 'application/pdf', size: 9, url: 'https://s/p' }],
      sheets: [{ lwsId: 'A', files: [{ path: 'wt_1/sheets/A/01.jpg', name: 'a.jpg', type: 'image/jpeg', size: 5, url: 'https://s/a' }] }],
      absent: ['C'],
    })
    expect(JSON.stringify(tests)).not.toContain('Asha')
  })

  it('gives a later round the scheme the test was graded with, and a send-back round its reason and no scheme', () => {
    const graded = { ...test, scheme: { questions: [{ label: '1', maxMarks: 5 }], choices: [] } }
    const late = queueEntries([graded], [{ ...round1, round: 2 }], [{ ...sheets[0], round: 2 }], urls).tests[0]
    expect(late).toMatchObject({ round: 2, status: 'waiting', scheme: graded.scheme })
    const back = queueEntries([graded], [{ ...round1, round: 3, regrade_reason: 'Q4 scheme' }], [{ ...sheets[0], round: 3 }], urls).tests[0]
    expect(back).toMatchObject({ round: 3, status: 'returned', sentBackReason: 'Q4 scheme', scheme: null })
  })

  it('holds back a test with a file that could not be linked, saying why', () => {
    const { tests, skipped } = queueEntries([test], [round1], sheets, { 'wt_1/paper/01.pdf': 'https://s/p' })
    expect(tests).toEqual([])
    expect(skipped[0]).toMatchObject({ testId: 'wt_1', round: 1 })
    expect(skipped[0].reason).toMatch(/wt_1\/sheets\/A\/01\.jpg/)
  })
})

describe('missingMarkedPages', () => {
  it('names each page PYQ Vault said it uploaded but storage does not have', () => {
    const listed = { A: ['01.jpg'] }
    expect(missingMarkedPages('wt_1', [{ lwsId: 'A', status: 'graded', markedPages: 2 }, { lwsId: 'B', status: 'unreadable' }], listed))
      .toEqual(['wt_1/marked/A/02.jpg'])
  })
})

describe('feedbackEntries', () => {
  it('does not count full marks nobody opened as reviewed', () => {
    const t = { ...test, status: 'approved', approved_at: '2026-12-28T00:00:00Z', approved_by: 't@x', scheme: { questions: [] } }
    const grades = [
      { test_id: 'wt_1', lws_id: 'A', label: '1', max_marks: 2, ai_outcome: 'scored', ai_awarded: 2, outcome: 'scored', awarded: 2, decision: 'unchecked', check_this: null, teacher_comment: null },
      { test_id: 'wt_1', lws_id: 'A', label: '2', max_marks: 2, ai_outcome: 'scored', ai_awarded: 2, outcome: 'scored', awarded: 2, decision: 'accepted', check_this: null, teacher_comment: null },
    ]
    const [f] = feedbackEntries([t], [], grades)
    expect(f).toMatchObject({ reviewed: 1, notChecked: 1 })
  })

  it('sends every change with its private comment, flagged answers that were accepted, and typed totals', () => {
    const t = { ...test, status: 'approved', approved_at: '2026-12-28T00:00:00Z', approved_by: 't@x', scheme: { questions: [] } }
    const grades = [
      { test_id: 'wt_1', lws_id: 'A', label: '1', max_marks: 2, ai_outcome: 'scored', ai_awarded: 2, outcome: 'scored', awarded: 2, decision: 'accepted', check_this: null, teacher_comment: null },
      { test_id: 'wt_1', lws_id: 'A', label: '2', max_marks: 3, ai_outcome: 'scored', ai_awarded: 1.5, outcome: 'scored', awarded: 2.5, decision: 'edited', check_this: null, teacher_comment: 'Method marks', student_note: 'Good.', earned: 'F', missing: 'S', cause: 'careless', topic: null },
      { test_id: 'wt_1', lws_id: 'A', label: '3', max_marks: 3, ai_outcome: 'scored', ai_awarded: 1, outcome: 'scored', awarded: 1, decision: 'accepted', check_this: 'Faint', teacher_comment: null },
    ]
    const sh = [{ test_id: 'wt_1', lws_id: 'B', absent: false, graded: false, unreadable_reason: 'Dark', manual_total: 4, manual_comment: 'By hand' }]
    const [f] = feedbackEntries([t], sh, grades)
    expect(f).toMatchObject({ testId: 'wt_1', reviewed: 3, approvedBy: 't@x' })
    expect(f.changes).toEqual([{ lwsId: 'A', label: '2', maxMarks: 3, aiOutcome: 'scored', aiAwarded: 1.5, outcome: 'scored', awarded: 2.5,
      earned: 'F', missing: 'S', cause: 'careless', topic: null, checkThis: null, comment: 'Method marks', studentNote: 'Good.' }])
    expect(f.flaggedAccepted).toEqual([{ lwsId: 'A', label: '3', awarded: 1, checkThis: 'Faint', comment: null }])
    expect(f.typedTotals).toEqual([{ lwsId: 'B', reason: 'Dark', total: 4, comment: 'By hand' }])
  })
})
