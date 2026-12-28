import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import StudentTestReports from '../StudentTestReports'
import { STUDENT_GRADE_COLUMNS } from '../../../../api/_studentWrittenTests.js'

const REPORT = {
  id: 'wt_1', name: 'Unit test 2', date: '2026-12-20', subject: 'Maths', maxMarks: 5, total: 4.5,
  wentWell: 'Neat working.', nextSteps: 'Check units.', pagesRemoved: false,
  grades: [
    { position: 1, label: '1', maxMarks: 2, outcome: 'scored', awarded: 2, earned: 'Right.', missing: '', cause: null, topic: null, changedByTeacher: false, studentNote: null },
    { position: 2, label: '2', maxMarks: 3, outcome: 'scored', awarded: 2.5, earned: 'Formula.', missing: 'Slip.', cause: 'careless', topic: null, changedByTeacher: true, studentNote: 'Good method.' },
  ],
  pages: [{ url: 'https://signed/1', scores: [{ x: 80, y: 30, text: '2.5/3' }] }],
}
let reports
beforeEach(() => {
  reports = [REPORT]
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ reports }) })))
})
afterEach(() => vi.unstubAllGlobals())

describe('StudentTestReports', () => {
  it('asks for the written tests of this student', async () => {
    render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    await screen.findByRole('button', { name: /test reports/i })
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ kind: 'written-tests', mobile: '9876543210', lwsId: 'A' })
  })

  it('shows each test with its total, and the full report on opening it', async () => {
    render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    fireEvent.click(await screen.findByRole('button', { name: /test reports/i }))
    expect(screen.getByText('4.5 / 5')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /see marks/i }))
    expect(screen.getByAltText('Marked page 1 of 1')).toBeInTheDocument()
    expect(screen.getByTestId('page-score')).toHaveTextContent('2.5/3')
    fireEvent.click(screen.getByRole('button', { name: /comments on each question/i }))
    expect(screen.getByText('Marks changed by your teacher')).toBeInTheDocument()
    expect(screen.getByText('Good method.')).toBeInTheDocument()
  })

  it('shows chapter-wise strength as bars, weakest first, each with its marks and a word for its band', async () => {
    reports = [{ ...REPORT, chapters: [
      { chapter: 'Tertiary Economic Activities', awarded: 2, max: 13, pct: 15 },
      { chapter: 'Population: Part 2', awarded: 8.5, max: 12, pct: 71 },
      { chapter: 'Geography: Nature and Scope', awarded: 2, max: 2, pct: 100 },
    ] }]
    render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    fireEvent.click(await screen.findByRole('button', { name: /test reports/i }))
    fireEvent.click(screen.getByRole('button', { name: /see marks/i }))
    const list = screen.getByRole('list', { name: 'Chapter-wise strength' })
    const items = within(list).getAllByRole('listitem')
    expect(items.map(li => li.textContent)).toEqual([
      expect.stringMatching(/Tertiary Economic Activities.*2 \/ 13.*15%.*Work on this/),
      expect.stringMatching(/Population: Part 2.*8\.5 \/ 12.*71%.*Getting there/),
      expect.stringMatching(/Geography: Nature and Scope.*2 \/ 2.*100%.*Strong/),
    ])
  })

  it('shows no chapter section for a test with no chapters', async () => {
    render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    fireEvent.click(await screen.findByRole('button', { name: /test reports/i }))
    fireEvent.click(screen.getByRole('button', { name: /see marks/i }))
    expect(screen.queryByRole('list', { name: 'Chapter-wise strength' })).toBeNull()
  })

  it('shows a typed total alone when the sheet was marked by hand', async () => {
    reports = [{ ...REPORT, grades: [], pages: [], total: 3 }]
    render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    fireEvent.click(await screen.findByRole('button', { name: /test reports/i }))
    fireEvent.click(screen.getByRole('button', { name: /see marks/i }))
    expect(screen.getByText(/marked by your teacher/i)).toBeInTheDocument()
  })

  it('shows nothing when there is no approved test', async () => {
    reports = []
    const { container } = render(<StudentTestReports mobile="9876543210" lwsId="A" />)
    await waitFor(() => expect(fetch).toHaveBeenCalled())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it("never asks the database for the teacher's comment or PYQ Vault's original marks", () => {
    expect(STUDENT_GRADE_COLUMNS).not.toMatch(/teacher_comment|ai_awarded|ai_outcome|check_this|decided_by/)
  })
})
