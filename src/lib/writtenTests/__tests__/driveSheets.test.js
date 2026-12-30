import { describe, it, expect } from 'vitest'
import { planDriveSheets } from '../driveSheets'
import { testBatches } from '../batches'

const test = { id: 'wt_1_abcd', batch: 'NDA A, NDA B', status: 'uploading', paper_files: [{ path: 'p' }] }
const students = [
  { lws_id: 'LWS-001', canonical_name: 'Asha Rao', batches: ['NDA A'] },
  { lws_id: 'LWS-002', canonical_name: 'Ravi Kale', batches: ['NDA B'] },
  { lws_id: 'LWS-009', canonical_name: 'Other Batch', batches: ['CET'] },
]
const book = (lwsId, names = ['01.jpg', '02.jpg']) => ({ lwsId, files: names.map(name => ({ name, size: 10 })) })
const plan = over => planDriveSheets({ test, students, saved: [], rounds: [], books: [book('LWS-001')], ...over })

describe('planDriveSheets', () => {
  it('makes one sheet per student, pages in number order, under the paths a teacher upload uses', () => {
    const p = plan({ books: [book('LWS-002', ['10.jpg', '02.png'])] })
    expect(p.ok).toBe(true)
    expect(p.add).toEqual([{
      lwsId: 'LWS-002', name: 'Ravi Kale',
      files: [
        { from: '02.png', path: 'wt_1_abcd/sheets/LWS-002/01.png', name: '02.png', type: 'image/png', size: 10 },
        { from: '10.jpg', path: 'wt_1_abcd/sheets/LWS-002/02.jpg', name: '10.jpg', type: 'image/jpeg', size: 10 },
      ],
    }])
    expect(p.round).toEqual({ round: 1, isNew: true })
  })

  it('refuses a student who is not in the test\'s batches, or not known', () => {
    expect(plan({ books: [book('LWS-009')] }).errors[0]).toMatch(/LWS-009.*not in/)
    expect(plan({ books: [book('LWS-777')] }).errors[0]).toMatch(/LWS-777.*not in/)
  })

  it('never touches a sheet already sent, marked absent or uploaded by the teacher', () => {
    const saved = [
      { lws_id: 'LWS-001', absent: false, round: 1, files: [{ path: 'x' }] },
      { lws_id: 'LWS-002', absent: false, round: null, files: [{ path: 'wt_1_abcd/sheets/LWS-002/01.pdf', name: 'a.pdf' }] },
    ]
    const p = plan({ saved, books: [book('LWS-001'), book('LWS-002')] })
    expect(p.ok).toBe(false)
    expect(p.errors).toHaveLength(2)
    expect(plan({ saved: [{ lws_id: 'LWS-001', absent: true, round: null, files: [] }] }).errors[0]).toMatch(/absent/)
  })

  it('a run that stopped half way can be repeated: the same pages, not sent yet, are taken again', () => {
    const first = plan({}).add[0]
    const saved = [{ lws_id: 'LWS-001', absent: false, round: null, files: first.files.map(({ from: _from, ...f }) => f) }]
    expect(plan({ saved }).ok).toBe(true)
  })

  it('leaves a sheet the teacher uploaded and has not sent: only the books given go', () => {
    const saved = [{ lws_id: 'LWS-002', absent: false, round: null, files: [{ path: 'x', name: 'x.jpg' }] }]
    const p = plan({ saved })
    expect(p.ok).toBe(true)
    expect(p.add.map(s => s.lwsId)).toEqual(['LWS-001'])
  })

  it('joins a round not picked up yet, else starts the next; waits for a whole-test regrade', () => {
    expect(plan({ rounds: [{ round: 1, status: 'graded' }, { round: 2, status: 'waiting' }] }).round).toEqual({ round: 2, isNew: false })
    expect(plan({ rounds: [{ round: 1, status: 'graded' }] }).round).toEqual({ round: 2, isNew: true })
    expect(plan({ rounds: [{ round: 1, status: 'pulled', regrade_reason: 'too strict' }] }).ok).toBe(false)
  })

  it('refuses no books, no paper, an empty or unknown file, and more pages than a sheet takes', () => {
    expect(plan({ books: [] }).ok).toBe(false)
    expect(plan({ test: { ...test, paper_files: [] } }).errors[0]).toMatch(/question paper/)
    expect(plan({ books: [book('LWS-001', ['01.heic'])] }).ok).toBe(false)
    expect(plan({ books: [{ lwsId: 'LWS-001', files: [{ name: '01.jpg', size: 0 }] }] }).ok).toBe(false)
    expect(plan({ books: [book('LWS-001', Array.from({ length: 41 }, (_, i) => `${i + 1}.jpg`))] }).ok).toBe(false)
  })

  it('reads a test\'s batches the way the app does', () => {
    const batch = ' NDA A ,NDA B,, CET '
    for (const b of testBatches(batch)) {
      const p = plan({ test: { ...test, batch }, students: [{ lws_id: 'LWS-001', canonical_name: 'A', batches: [b] }] })
      expect(p.ok).toBe(true)
    }
  })
})
