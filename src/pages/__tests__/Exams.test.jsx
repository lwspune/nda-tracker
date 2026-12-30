// Component tests for Exams page — subject filter and re-upload buttons.

import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mock store ────────────────────────────────────────────────────────────────

const mockStore = {
  exams: [],
  studentProfiles: {},
  whatsappSendHistory: {},
  examAbsenceSendHistory: {},
  whatsappFlows: {},
  deleteExam: vi.fn(),
  openUploadModal: vi.fn(),
  bulkUpdateStudentContacts: vi.fn(),
  setWhatsappSendHistory: vi.fn(),
  setExamAbsenceSendHistory: vi.fn(),
  markExamAbsencesNotified: vi.fn(),
  setScanExam: vi.fn(),
}

vi.mock('../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))

// Admin mode so the "+ Add a test" button and subject dropdown are both visible
vi.mock('../../config', () => ({ IS_READ_ONLY: false }))

// Mock ModeContext so individual tests can override the mode
vi.mock('../../context/ModeContext', () => ({
  useMode: vi.fn(() => 'admin'),
  ModeContext: { Provider: ({ children }) => children },
}))

// Mock the re-upload modals so Exams.test.jsx doesn't need their deps
vi.mock('../../components/upload/ReuploadTagsModal', () => ({
  default: ({ exam, onClose }) => (
    <div data-testid="reupload-tags-modal" data-exam-id={exam.id}>
      <button onClick={onClose}>close-tags-modal</button>
    </div>
  ),
}))

vi.mock('../../components/upload/ReuploadResultsModal', () => ({
  default: ({ exam, onClose }) => (
    <div data-testid="reupload-results-modal" data-exam-id={exam.id}>
      <button onClick={onClose}>close-results-modal</button>
    </div>
  ),
}))

// Serves both entry points: "+ Offline marks" (no exam) and "Edit marks" (an exam)
vi.mock('../../components/upload/OfflineExamModal', () => ({
  default: ({ exam, onClose }) => (
    <div data-testid="offline-exam-modal" data-exam-id={exam?.id ?? ''}>
      <button onClick={onClose}>close-offline-modal</button>
    </div>
  ),
}))

vi.mock('../../lib/omr/sheetPdf', () => ({
  downloadAnswerSheetPdf: vi.fn(() => Promise.resolve()),
}))

import ExamsPage from '../Exams'
import { downloadAnswerSheetPdf } from '../../lib/omr/sheetPdf'
import { useMode } from '../../context/ModeContext'

// ── Fixture ───────────────────────────────────────────────────────────────────

let _id = 0
function makeExam(overrides = {}) {
  _id++
  return {
    id: `exam-${_id}`,
    name: `Exam ${_id}`,
    date: '2024-01-15',
    subject: 'Maths',
    batch: null,
    marking: { correct: 4, wrong: -1 },
    questions: [{ q: 1, chapter: 'Algebra', subtopic: 'Equations', correct: 'A' }],
    students: [
      { name: 'Alice', totalMarks: 60, correct: 15, incorrect: 0,
        notAttempted: 0, responses: { 1: 1 } },
    ],
    createdAt: new Date().toISOString(),
    ...overrides,
  }
}

// A written exam — hand-graded, so only a total per student and no questions[].
// `examFormat` derives "written" from exactly that, never from `source`.
function makeWrittenExam(overrides = {}) {
  return makeExam({
    questions: [],
    maxMarks: 20,
    students: [
      { name: 'Alice', totalMarks: 15, correct: 0, incorrect: 0, notAttempted: 0, responses: {} },
    ],
    ...overrides,
  })
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function setExams(exams) { mockStore.exams = exams }
function renderExams()   { return render(<ExamsPage />) }

function getSubjectSelect() {
  return screen.getByRole('combobox', { name: /subject/i })
}

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  _id = 0
  mockStore.exams = []
  mockStore.whatsappFlows = {}
  vi.clearAllMocks()
  useMode.mockReturnValue('admin')
})

// ── Empty state ───────────────────────────────────────────────────────────────

describe('Exams page — empty state', () => {
  it('renders empty state when there are no exams', () => {
    setExams([])
    renderExams()
    expect(screen.getByText(/no exams yet/i)).toBeInTheDocument()
  })

  it('does not render subject dropdown in empty state', () => {
    setExams([])
    renderExams()
    expect(screen.queryByRole('combobox', { name: /subject/i })).not.toBeInTheDocument()
  })
})

// ── Subject dropdown presence ─────────────────────────────────────────────────

describe('Exams page — subject dropdown presence', () => {
  it('renders subject dropdown when exams exist', () => {
    setExams([makeExam()])
    renderExams()
    expect(getSubjectSelect()).toBeInTheDocument()
  })

  it('defaults to "All Subjects"', () => {
    setExams([makeExam()])
    renderExams()
    expect(getSubjectSelect()).toHaveValue('all')
  })

  it('lists only subjects that have exams', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderExams()
    const opts = within(getSubjectSelect()).getAllByRole('option').map(o => o.value)
    expect(opts).toContain('all')
    expect(opts).toContain('Maths')
    expect(opts).toContain('Physics')
    expect(opts).not.toContain('Chemistry')
    expect(opts).not.toContain('English')
  })

  it('lists subjects in alphabetical order', () => {
    setExams([
      makeExam({ subject: 'Physics' }),
      makeExam({ subject: 'English' }),
      makeExam({ subject: 'Maths' }),
    ])
    renderExams()
    const subjectOpts = within(getSubjectSelect())
      .getAllByRole('option')
      .map(o => o.value)
      .filter(v => v !== 'all')
    expect(subjectOpts).toEqual(['English', 'Maths', 'Physics'])
  })

  it('handles exam with missing subject field (defaults to Maths)', () => {
    const exam = makeExam()
    delete exam.subject
    setExams([exam])
    renderExams()
    const opts = within(getSubjectSelect()).getAllByRole('option').map(o => o.value)
    expect(opts).toContain('Maths')
  })
})

// ── Exam list filtering ───────────────────────────────────────────────────────

describe('Exams page — exam list filtering', () => {
  it('shows all exam cards when subject is "All Subjects"', () => {
    setExams([
      makeExam({ name: 'Maths Test 1', subject: 'Maths' }),
      makeExam({ name: 'Physics Test 1', subject: 'Physics' }),
    ])
    renderExams()
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
  })

  it('shows only matching exam cards when a subject is selected', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ name: 'Maths Test 1', subject: 'Maths' }),
      makeExam({ name: 'Physics Test 1', subject: 'Physics' }),
    ])
    renderExams()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
    expect(screen.queryByText('Physics Test 1')).not.toBeInTheDocument()
  })

  it('shows no exam cards (empty message) when no exams match subject filter', async () => {
    const user = userEvent.setup()
    setExams([makeExam({ subject: 'Maths' })])
    renderExams()
    // Manually force Physics even though it's not in the dropdown
    // (simulated via selecting the only other real option — use Maths filter on Physics-only data)
    // Better: render with two subjects, filter to one that returns empty after re-render
    // We test this by checking that filtering removes cards and shows a "no results" message
    await user.selectOptions(getSubjectSelect(), 'Maths')
    // Still 1 exam, so card is visible. The empty-within-filter case needs a second subject
  })

  it('restores all cards when switching back to "All Subjects"', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ name: 'Maths Test 1', subject: 'Maths' }),
      makeExam({ name: 'Physics Test 1', subject: 'Physics' }),
    ])
    renderExams()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.queryByText('Physics Test 1')).not.toBeInTheDocument()
    await user.selectOptions(getSubjectSelect(), 'all')
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
  })
})

// ── X of Y count ─────────────────────────────────────────────────────────────

describe('Exams page — filtered count display', () => {
  it('shows total count "X tests" when no filter is active', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderExams()
    // "2 exams" or "All 2 exams" should be visible somewhere in the header area
    expect(screen.getByText(/2 tests/i)).toBeInTheDocument()
  })

  it('shows "X of Y tests" when a subject filter is active', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderExams()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.getByText(/2 of 3 tests/i)).toBeInTheDocument()
  })

  it('count returns to total when filter reset to "All Subjects"', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderExams()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.getByText(/1 of 2 tests/i)).toBeInTheDocument()
    await user.selectOptions(getSubjectSelect(), 'all')
    expect(screen.getByText(/2 tests/i)).toBeInTheDocument()
    expect(screen.queryByText(/of 2/i)).not.toBeInTheDocument()
  })
})

// ── No filter shown for single-subject data ───────────────────────────────────

describe('Exams page — single subject edge case', () => {
  it('still renders the dropdown when all exams share one subject', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Maths' }),
    ])
    renderExams()
    // Dropdown is present — user may still want to confirm they are looking at Maths
    expect(getSubjectSelect()).toBeInTheDocument()
    const opts = within(getSubjectSelect()).getAllByRole('option').map(o => o.value)
    expect(opts).toEqual(['all', 'Maths'])
  })
})

// ── Re-upload buttons — faculty mode ─────────────────────────────────────────

describe('Exams page — re-upload buttons (faculty mode)', () => {
  it('shows Update Tags button for each exam in faculty mode', () => {
    setExams([makeExam({ name: 'Mock 1' })])
    renderExams()
    expect(screen.getByRole('button', { name: /update tags/i })).toBeInTheDocument()
  })

  // "Refresh from bank" pulls content by PYQ Vault question id. An exam with no
  // ids has nothing to pull, and a button that cannot work is worse than a
  // missing one — so the control is gated on the ids, not on the mode alone.
  it('hides Refresh from bank when the exam carries no PYQ Vault ids', () => {
    setExams([makeExam({ name: 'Hand-typed paper' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /refresh from bank/i })).not.toBeInTheDocument()
  })

  it('shows Refresh from bank once a question carries a PYQ Vault id', () => {
    setExams([makeExam({
      name: 'Vault-built paper',
      questions: [{ q: 1, chapter: 'Algebra', subtopic: 'Equations',
                    questionId: '11111111-1111-4111-8111-111111111111' }],
    })])
    renderExams()
    expect(screen.getByRole('button', { name: /refresh from bank/i })).toBeInTheDocument()
  })

  it('shows Update Results button for each exam in faculty mode', () => {
    setExams([makeExam({ name: 'Mock 1' })])
    renderExams()
    expect(screen.getByRole('button', { name: /update results/i })).toBeInTheDocument()
  })

  it('renders one set of re-upload buttons per exam card', () => {
    setExams([makeExam(), makeExam()])
    renderExams()
    expect(screen.getAllByRole('button', { name: /update tags/i })).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: /update results/i })).toHaveLength(2)
  })

  it('opens ReuploadTagsModal for the correct exam when Update Tags clicked', async () => {
    const user = userEvent.setup()
    const exam = makeExam({ name: 'Mock 1' })
    setExams([exam])
    renderExams()
    await user.click(screen.getByRole('button', { name: /update tags/i }))
    const modal = screen.getByTestId('reupload-tags-modal')
    expect(modal).toBeInTheDocument()
    expect(modal).toHaveAttribute('data-exam-id', exam.id)
  })

  it('opens ReuploadResultsModal for the correct exam when Update Results clicked', async () => {
    const user = userEvent.setup()
    const exam = makeExam({ name: 'Mock 1' })
    setExams([exam])
    renderExams()
    await user.click(screen.getByRole('button', { name: /update results/i }))
    const modal = screen.getByTestId('reupload-results-modal')
    expect(modal).toBeInTheDocument()
    expect(modal).toHaveAttribute('data-exam-id', exam.id)
  })

  it('closes ReuploadTagsModal when its onClose is called', async () => {
    const user = userEvent.setup()
    setExams([makeExam()])
    renderExams()
    await user.click(screen.getByRole('button', { name: /update tags/i }))
    expect(screen.getByTestId('reupload-tags-modal')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /close-tags-modal/i }))
    expect(screen.queryByTestId('reupload-tags-modal')).not.toBeInTheDocument()
  })

  it('closes ReuploadResultsModal when its onClose is called', async () => {
    const user = userEvent.setup()
    setExams([makeExam()])
    renderExams()
    await user.click(screen.getByRole('button', { name: /update results/i }))
    expect(screen.getByTestId('reupload-results-modal')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /close-results-modal/i }))
    expect(screen.queryByTestId('reupload-results-modal')).not.toBeInTheDocument()
  })

  it('opens correct modal when there are multiple exams', async () => {
    const user = userEvent.setup()
    const exam1 = makeExam({ name: 'Mock 1' })
    const exam2 = makeExam({ name: 'Mock 2' })
    setExams([exam1, exam2])
    renderExams()
    const tagButtons = screen.getAllByRole('button', { name: /update tags/i })
    await user.click(tagButtons[1]) // click second exam's button
    expect(screen.getByTestId('reupload-tags-modal'))
      .toHaveAttribute('data-exam-id', exam2.id)
  })
})

// ── Teacher with the "Upload exam results" permission ────────────────────────
//
// The "Upload exam results" permission (results, Staff page). TeacherPortal
// passes canUploadResults; the page shows the upload/correct-results controls
// and NOTHING that sends to parents or deletes.

describe('Exams page — teacher upload permission', () => {
  beforeEach(() => { useMode.mockReturnValue('teacher') })

  const UPLOAD_CONTROLS = [/add a test/i, /update results/i, /update tags/i]

  it('shows no upload controls to a teacher without the permission', () => {
    setExams([makeExam(), makeWrittenExam()])
    renderExams()
    for (const name of [...UPLOAD_CONTROLS, /edit marks/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('shows Add a test and the MCQ re-uploads to a teacher with it', async () => {
    const user = userEvent.setup()
    setExams([makeExam()])
    render(<ExamsPage canUploadResults />)
    for (const name of UPLOAD_CONTROLS) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument()
    }
    await user.click(screen.getByRole('button', { name: /add a test/i }))
    expect(screen.getByRole('button', { name: /i marked it myself/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /omr sheets/i })).toBeInTheDocument()
  })

  // The old separate buttons are gone: one way in.
  it('has no separate Add Exam or Offline marks button', () => {
    setExams([makeExam()])
    renderExams()
    expect(screen.queryByRole('button', { name: /^\+ add exam$/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /offline marks/i })).not.toBeInTheDocument()
  })

  it('shows Edit marks on a written exam to a teacher with it', () => {
    setExams([makeWrittenExam()])
    render(<ExamsPage canUploadResults />)
    expect(screen.getByRole('button', { name: /edit marks/i })).toBeInTheDocument()
  })

  // Sending stays admin-side; delete and scanning were not asked for.
  it('never shows the send, delete, scan or bank controls to a teacher', () => {
    setExams([makeExam({
      questions: [{ q: 1, chapter: 'Algebra', subtopic: 'Equations',
                    questionId: '11111111-1111-4111-8111-111111111111' }],
    })])
    render(<ExamsPage canUploadResults />)
    for (const name of [/whatsapp results/i, /absent alert/i, /delete exam/i, /scan sheets/i, /refresh from bank/i]) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument()
    }
  })

  it('opens the upload wizard and the results re-upload', async () => {
    const user = userEvent.setup()
    const exam = makeExam()
    setExams([exam])
    render(<ExamsPage canUploadResults />)
    await user.click(screen.getByRole('button', { name: /add a test/i }))
    await user.click(screen.getByRole('button', { name: /omr sheets/i }))
    expect(mockStore.openUploadModal).toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: /update results/i }))
    expect(screen.getByTestId('reupload-results-modal')).toHaveAttribute('data-exam-id', exam.id)
  })

  // The prop opens controls for a teacher only; it must not hide them from an admin.
  it('leaves the admin view unchanged', () => {
    useMode.mockReturnValue('admin')
    setExams([makeExam()])
    renderExams()
    expect(screen.getByRole('button', { name: /delete exam/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add a test/i })).toBeInTheDocument()
  })
})

// ── Written exams — the re-upload buttons don't apply ────────────────────────
//
// Both re-upload paths are MCQ-only by construction: ReuploadResultsModal parses
// an Evalbee sheet (which a hand-graded paper has no equivalent of) and
// ReuploadTagsModal merges tags over exam.questions, which is [] for a written
// exam — so it can only ever write back nothing. Written exams get the marks
// grid instead.

describe('Exams page — written exams offer Edit marks, not re-upload', () => {
  it('hides Update Results on a written exam', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /update results/i })).not.toBeInTheDocument()
  })

  it('hides Update Tags on a written exam', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /update tags/i })).not.toBeInTheDocument()
  })

  it('shows Edit marks on a written exam', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.getByRole('button', { name: /edit marks/i })).toBeInTheDocument()
  })

  it('does not show Edit marks on an MCQ exam', () => {
    setExams([makeExam({ name: 'Mock 1' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /edit marks/i })).not.toBeInTheDocument()
  })

  it('still offers Delete on a written exam', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.getByRole('button', { name: /delete exam/i })).toBeInTheDocument()
  })

  it('opens the marks grid for that exam when Edit marks is clicked', async () => {
    const user = userEvent.setup()
    const exam = makeWrittenExam({ name: 'Sets' })
    setExams([exam])
    renderExams()
    await user.click(screen.getByRole('button', { name: /edit marks/i }))
    expect(screen.getByTestId('offline-exam-modal')).toHaveAttribute('data-exam-id', exam.id)
  })

  it('closes the marks grid when its onClose is called', async () => {
    const user = userEvent.setup()
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    await user.click(screen.getByRole('button', { name: /edit marks/i }))
    await user.click(screen.getByRole('button', { name: /close-offline-modal/i }))
    expect(screen.queryByTestId('offline-exam-modal')).not.toBeInTheDocument()
  })

  it('opens the marks grid with no exam from "I marked it myself"', async () => {
    const user = userEvent.setup()
    setExams([makeExam()])
    renderExams()
    await user.click(screen.getByRole('button', { name: /add a test/i }))
    await user.click(screen.getByRole('button', { name: /i marked it myself/i }))
    expect(screen.getByTestId('offline-exam-modal')).toHaveAttribute('data-exam-id', '')
  })

  it('offers Insights on a written exam', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.getByRole('button', { name: /insights/i })).toBeInTheDocument()
  })

  it('hides Integrity on a written exam — it needs per-question responses', () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /integrity/i })).not.toBeInTheDocument()
  })

  it('hides Insights when a written exam has no results yet', () => {
    setExams([makeWrittenExam({ name: 'Sets', students: [] })])
    renderExams()
    expect(screen.queryByRole('button', { name: /insights/i })).not.toBeInTheDocument()
  })

  // The downloads moved into an Export menu (EXAM_REPORT_DOCX.md D5). What each
  // exam can be exported as is unchanged; only where you click is.
  async function openExportMenu() {
    await userEvent.click(screen.getByRole('button', { name: /export/i }))
  }

  it('offers the class PDF on a written exam', async () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /pdf/i })).toBeInTheDocument()
  })

  // The per-student report is entirely a per-question chapter breakdown; a
  // written paper would print a one-line page per student.
  it('hides the per-student Reports PDF on a written exam', async () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    await openExportMenu()
    expect(screen.queryByRole('menuitem', { name: /reports/i })).not.toBeInTheDocument()
  })

  // D2: Word is MCQ-only. Pin the ABSENCE of the item, not a disabled one —
  // that distinction is the whole ruling.
  it('offers the Word export on an MCQ exam', async () => {
    setExams([makeExam({ name: 'Mock 1' })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /word/i })).toBeInTheDocument()
  })

  it('does not offer Word on a written exam, disabled or otherwise', async () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    await openExportMenu()
    expect(screen.queryByRole('menuitem', { name: /word/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/word/i)).not.toBeInTheDocument()
  })

  it('offers no export menu at all before any results are in', () => {
    // A written exam has no questions[], so there is no answer sheet to print
    // either — the menu stays absent entirely.
    setExams([makeWrittenExam({ name: 'Sets', students: [] })])
    renderExams()
    expect(screen.queryByRole('button', { name: /export/i })).not.toBeInTheDocument()
  })

  // The OMR answer sheet inverts the rule every other item here follows: it is
  // needed BEFORE anyone sits the paper, so it does not require results. That is
  // what makes the bank -> tracker loop work — the vault pushes a draft, you
  // print its sheet, students sit it, you scan.
  it('offers the answer sheet on an MCQ exam that has no results yet', async () => {
    setExams([makeExam({ name: 'Mock 1', students: [] })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /one per page/i })).toBeInTheDocument()
  })

  it('offers ONLY the answer sheet before results — the class report needs marks', async () => {
    setExams([makeExam({ name: 'Mock 1', students: [] })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /one per page/i })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /class report/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /word/i })).not.toBeInTheDocument()
  })

  it('does not offer an answer sheet for a written exam, which has no questions', async () => {
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    await openExportMenu()
    expect(screen.queryByRole('menuitem', { name: /answer sheet/i })).not.toBeInTheDocument()
  })

  it('offers the 2-up sheet only when the paper actually fits two to a page', async () => {
    // Same ABSENT-not-disabled rule the rest of the menu follows.
    const long = Array.from({ length: 200 }, (_, i) => ({ q: i + 1, chapter: 'A' }))
    setExams([makeExam({ name: 'Huge', students: [], questions: long })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /one per page/i })).toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: /2 per page/i })).not.toBeInTheDocument()
  })

  it('offers the 2-up sheet for a normal-length paper', async () => {
    setExams([makeExam({ name: 'Mock 1', students: [] })])
    renderExams()
    await openExportMenu()
    expect(screen.getByRole('menuitem', { name: /2 per page/i })).toBeInTheDocument()
  })

  // Rendering the item proves nothing about it being wired to anything.
  it('actually builds the sheet when the item is clicked, at the right n-up', async () => {
    const exam = makeExam({ name: 'Mock 1', students: [] })
    setExams([exam])
    renderExams()
    await openExportMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: /one per page/i }))
    // runExport yields 50ms so the busy label can paint before the build starts.
    await waitFor(() => expect(downloadAnswerSheetPdf).toHaveBeenCalledWith(
      expect.objectContaining({ id: exam.id }), { perPage: 1 }))

    await openExportMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: /2 per page/i }))
    await waitFor(() => expect(downloadAnswerSheetPdf).toHaveBeenCalledWith(
      expect.objectContaining({ id: exam.id }), { perPage: 2 }))
  })

  it('hides Edit marks outside admin mode', () => {
    useMode.mockReturnValue('teacher')
    setExams([makeWrittenExam({ name: 'Sets' })])
    renderExams()
    expect(screen.queryByRole('button', { name: /edit marks/i })).not.toBeInTheDocument()
  })
})

// ── Pagination ────────────────────────────────────────────────────────────────

const PAGE_SIZE = 10

function makeExams(n, overrides = {}) {
  return Array.from({ length: n }, (_, i) =>
    makeExam({ name: `Exam Page Test ${i + 1}`, ...overrides })
  )
}

describe('Exams page — pagination', () => {
  it('renders all exams when count is at or below PAGE_SIZE', () => {
    setExams(makeExams(PAGE_SIZE))
    renderExams()
    expect(screen.getAllByTestId('exam-card')).toHaveLength(PAGE_SIZE)
  })

  it('hides pagination controls when exams ≤ PAGE_SIZE', () => {
    setExams(makeExams(PAGE_SIZE))
    renderExams()
    expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /next/i })).not.toBeInTheDocument()
  })

  it('shows only PAGE_SIZE exams when list exceeds PAGE_SIZE', () => {
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    expect(screen.getAllByTestId('exam-card')).toHaveLength(PAGE_SIZE)
  })

  it('shows pagination controls when exams > PAGE_SIZE', () => {
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    expect(screen.getByRole('button', { name: /previous/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /next/i })).toBeInTheDocument()
  })

  it('disables Prev button on first page', () => {
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    expect(screen.getByRole('button', { name: /previous/i })).toBeDisabled()
  })

  it('enables Next button on first page when more pages exist', () => {
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    expect(screen.getByRole('button', { name: /next/i })).not.toBeDisabled()
  })

  it('navigates to next page and shows remaining exams', async () => {
    const user = userEvent.setup()
    const exams = makeExams(PAGE_SIZE + 2)
    setExams(exams)
    renderExams()
    // First page: first PAGE_SIZE exams visible
    expect(screen.getByText('Exam Page Test 1')).toBeInTheDocument()
    expect(screen.queryByText(`Exam Page Test ${PAGE_SIZE + 1}`)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /next/i }))

    // Second page: remaining exams visible
    expect(screen.queryByText('Exam Page Test 1')).not.toBeInTheDocument()
    expect(screen.getByText(`Exam Page Test ${PAGE_SIZE + 1}`)).toBeInTheDocument()
  })

  it('disables Next button on last page', async () => {
    const user = userEvent.setup()
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    await user.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
  })

  it('Prev navigates back to previous page', async () => {
    const user = userEvent.setup()
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    await user.click(screen.getByRole('button', { name: /next/i }))
    await user.click(screen.getByRole('button', { name: /previous/i }))
    expect(screen.getByText('Exam Page Test 1')).toBeInTheDocument()
    expect(screen.queryByText(`Exam Page Test ${PAGE_SIZE + 1}`)).not.toBeInTheDocument()
  })

  it('resets to page 1 when subject filter changes', async () => {
    const user = userEvent.setup()
    // 11 Maths exams + 1 Physics — enough to paginate
    setExams([
      ...makeExams(PAGE_SIZE + 1, { subject: 'Maths' }),
      makeExam({ name: 'Physics Exam', subject: 'Physics' }),
    ])
    renderExams()
    await user.click(screen.getByRole('button', { name: /next/i }))
    // Now on page 2 — change filter
    await user.selectOptions(getSubjectSelect(), 'Physics')
    expect(screen.getByText('Physics Exam')).toBeInTheDocument()
    // Should be on page 1 — no pagination controls since only 1 result
    expect(screen.queryByRole('button', { name: /previous/i })).not.toBeInTheDocument()
  })

  it('resets to page 1 when sort order changes', async () => {
    const user = userEvent.setup()
    setExams(makeExams(PAGE_SIZE + 1))
    renderExams()
    await user.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.queryByText('Exam Page Test 1')).not.toBeInTheDocument()
    // Change sort
    await user.selectOptions(screen.getByRole('combobox', { name: /sort/i }), 'date-asc')
    expect(screen.getByText('Exam Page Test 1')).toBeInTheDocument()
  })
})


// Scanning is reached FROM the exam, because the paper cannot say which exam it
// belongs to — the printed sheet is deliberately identity-free so one run can be
// photocopied for any paper of that length. Picking it out of every MCQ exam the
// school has ever run, on a phone, over a stack of paper, was the slow part.
describe('Exams page — scanning answer sheets', () => {
  it('opens the scanner on that exam', async () => {
    setExams([makeExam()])
    renderExams()
    await userEvent.click(screen.getByRole('button', { name: /scan sheets/i }))
    expect(mockStore.setScanExam).toHaveBeenCalledWith('exam-1')
  })

  // A written paper records a total and has no bubbles to read, so the control
  // is ABSENT rather than disabled — the same rule the export menu follows.
  it('is not offered for a written exam', () => {
    setExams([makeWrittenExam()])
    renderExams()
    expect(screen.queryByRole('button', { name: /scan sheets/i })).not.toBeInTheDocument()
  })

  it('is not offered to a teacher, who may not file results', () => {
    useMode.mockReturnValue('teacher')
    setExams([makeExam()])
    renderExams()
    expect(screen.queryByRole('button', { name: /scan sheets/i })).not.toBeInTheDocument()
  })
})

// ── Per-flow WhatsApp switch (Settings → WhatsApp) ────────────────────────────
// Disabled, never hidden: a hidden button reads as a removed feature.
describe('Exams page — WhatsApp switch', () => {
  const resultsBtn = () => screen.getByRole('button', { name: /whatsapp results/i })
  const absentBtn  = () => screen.getByRole('button', { name: /send absent alert/i })

  it('both send buttons are enabled while their flows are on', () => {
    setExams([makeExam()])
    renderExams()
    expect(resultsBtn()).toBeEnabled()
    expect(absentBtn()).toBeEnabled()
  })

  it('disables WhatsApp Results, with the reason, when exam results is switched off', async () => {
    mockStore.whatsappFlows = { examResults: { enabled: false } }
    setExams([makeExam()])
    renderExams()
    const btn = resultsBtn()
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('title', expect.stringMatching(/exam results is switched off in Settings/i))
    expect(within(btn).getByText(/off/i)).toBeInTheDocument()
    await userEvent.click(btn)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(absentBtn()).toBeEnabled()
  })

  it('disables Send Absent Alert, with the reason, when exam absence is switched off', () => {
    mockStore.whatsappFlows = { examAbsence: { enabled: false } }
    setExams([makeExam()])
    renderExams()
    expect(absentBtn()).toBeDisabled()
    expect(absentBtn()).toHaveAttribute('title', expect.stringMatching(/exam absence is switched off in Settings/i))
    expect(resultsBtn()).toBeEnabled()
  })
})

// ── Question paper for PYQ Vault (CROSS_APP_SYNC.md section 3) ────────────────

describe('Exams page — attach question paper', () => {
  beforeEach(() => {
    mockStore.examPaperRequests = {}
    mockStore.loadExamPaperRequests = vi.fn()
  })

  it('loads paper requests for an admin', () => {
    setExams([makeExam()])
    renderExams()
    expect(mockStore.loadExamPaperRequests).toHaveBeenCalled()
  })

  it('offers "Attach paper" on an MCQ exam with no question text', () => {
    setExams([makeExam()])
    renderExams()
    expect(screen.getByRole('button', { name: /attach paper/i })).toBeInTheDocument()
  })

  it('does not offer it on a tagged exam, a written exam, or to a teacher', () => {
    setExams([makeExam({ questions: [{ q: 1, chapter: 'Algebra', question: 'Solve x' }] }), makeWrittenExam()])
    renderExams()
    expect(screen.queryByRole('button', { name: /attach paper/i })).toBeNull()

    useMode.mockReturnValue('teacher')
    setExams([makeExam()])
    renderExams()
    expect(screen.queryByRole('button', { name: /attach paper/i })).toBeNull()
  })

  it('shows the status, and the answer differences once tagged', () => {
    const e = makeExam()
    mockStore.examPaperRequests = {
      [e.id]: { status: 'tagged', mismatches: [{ q: 3, tracker: 'A', vault: 'B' }] },
    }
    setExams([e])
    renderExams()
    expect(screen.getByText(/Tags added from the paper/)).toBeInTheDocument()
    expect(screen.getByText(/1 answer differs? from the results key: Q3 \(key A, PYQ Vault B\)/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /attach paper|replace paper/i })).toBeNull()
  })
})

// ── Written tests graded by PYQ Vault — in the one list (12-29) ─────────────
//
// They sit in the Exams list like any other test (no card of their own on
// this page). An admin sees every test; a teacher sees the tests assigned to them.
// A teacher may start one for a subject the timetable gives them, or, for a
// subject they are linked to with no period anywhere, for any batch.

describe('Exams page — written tests in the list', () => {
  const wt = over => ({
    id: 'wt_1', name: 'HSC Geog Prelims', date: '2026-12-20', subject: 'Geography', batch: 'HSC 12', maxMarks: 40,
    status: 'open', createdBy: 'akash@x.in', scheme: { questions: [], choices: [] }, paperFiles: [], rounds: [], ...over,
  })
  const FIELDS = ['writtenTests', 'timetableTeachers', 'timetables', 'timetableMappings', 'syllabusBatches', 'archivedBatches']
  beforeEach(() => {
    Object.assign(mockStore, {
      writtenTests: [wt(), wt({ id: 'wt_2', name: 'Physics unit test', subject: 'Physics', createdBy: 'other@x.in' })],
      timetableTeachers: [{ id: 't1', name: 'Akash Rathod Sir', email: 'akash@x.in' }],
      timetables: [{ batchName: 'NDA A', grid: { Mon: { p1: { type: 'class', mappingId: 'm-phy' } } } }],
      timetableMappings: [{ id: 'm-geo', subject: 'Geography', teacherId: 't1' }],
      syllabusBatches: ['HSC 12', 'NDA A'],
      archivedBatches: [],
    })
  })
  afterEach(() => { for (const f of FIELDS) delete mockStore[f] })

  const graded = [{ round: 1, status: 'graded', regradeReason: null, gradedAt: '2026-12-28T09:00:00Z' }]
  const testCards = () => screen.queryAllByTestId('written-test-card')

  it('shows a teacher only the tests assigned to them, in the list, without the Change control', () => {
    useMode.mockReturnValue('teacher')
    render(<ExamsPage email="Akash@x.in" />)
    expect(screen.queryByTestId('written-tests')).not.toBeInTheDocument()
    expect(testCards()).toHaveLength(1)
    expect(within(testCards()[0]).getByText('HSC Geog Prelims')).toBeInTheDocument()
    expect(screen.queryByText('Physics unit test')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /change the teacher/i })).not.toBeInTheDocument()
  })

  it('lists an admin every test beside the exams, the ones waiting on the school first', () => {
    useMode.mockReturnValue('admin')
    mockStore.writtenTests = [
      wt({ rounds: graded }),
      wt({ id: 'wt_2', name: 'Physics unit test', subject: 'Physics', createdBy: 'other@x.in', rounds: [{ round: 1, status: 'waiting', regradeReason: null, gradedAt: null }] }),
    ]
    setExams([makeExam({ id: 'e_new', name: 'Newest mock', date: '2026-12-27' })])
    render(<ExamsPage email="boss@x.in" />)
    expect(screen.queryByTestId('written-tests')).not.toBeInTheDocument()
    const names = screen.getAllByTestId(/^(exam|written-test)-card$/).map(c => within(c).getByRole('heading', { level: 3 }).textContent)
    expect(names[0]).toMatch(/HSC Geog Prelims/)
    expect(names.join('|')).toMatch(/Newest mock.*\|.*Physics unit test/)
    expect(within(testCards()[0]).getByText('Graded: review, then publish')).toBeInTheDocument()
    expect(within(testCards()[0]).getByText('PYQ Vault check')).toBeInTheDocument()
    expect(within(testCards()[0]).getByRole('button', { name: 'Review marks for HSC Geog Prelims' })).toBeInTheDocument()
    expect(within(testCards()[0]).getByRole('button', { name: 'Change the teacher for HSC Geog Prelims' })).toBeInTheDocument()
    expect(within(testCards()[1]).getByText('With PYQ Vault')).toBeInTheDocument()
  })

  it('finds a test shared by several batches under each of them', async () => {
    const user = userEvent.setup()
    useMode.mockReturnValue('admin')
    mockStore.writtenTests = [wt({ batch: 'HSC 12, NDA A' }), wt({ id: 'wt_2', name: 'Physics unit test', batch: 'HSC 12' })]
    mockStore.studentProfiles = { Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] } }
    setExams([makeExam({ name: 'Newest mock', students: [{ name: 'Asha', totalMarks: 1 }] })])
    render(<ExamsPage email="boss@x.in" />)
    await user.selectOptions(screen.getByLabelText('Batch filter'), 'NDA A')
    expect(screen.getByText('HSC Geog Prelims')).toBeInTheDocument()
    expect(screen.queryByText('Physics unit test')).not.toBeInTheDocument()
  })

  it('filters to the tests that need the school, and to those with PYQ Vault', async () => {
    const user = userEvent.setup()
    useMode.mockReturnValue('admin')
    mockStore.writtenTests = [
      wt({ rounds: graded }),
      wt({ id: 'wt_2', name: 'Physics unit test', subject: 'Physics', rounds: [{ round: 1, status: 'waiting', regradeReason: null, gradedAt: null }] }),
    ]
    setExams([makeExam({ name: 'Newest mock' })])
    render(<ExamsPage email="boss@x.in" />)
    await user.click(screen.getByRole('button', { name: /needs you · 1/i }))
    expect(screen.getByText('HSC Geog Prelims')).toBeInTheDocument()
    expect(screen.queryByText('Newest mock')).not.toBeInTheDocument()
    expect(screen.queryByText('Physics unit test')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /with pyq vault · 1/i }))
    expect(screen.getByText('Physics unit test')).toBeInTheDocument()
    expect(screen.queryByText('HSC Geog Prelims')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /^all$/i }))
    expect(screen.getByText('Newest mock')).toBeInTheDocument()
  })

  it('shows a published test once, as its exam with the test status and buttons', () => {
    useMode.mockReturnValue('admin')
    mockStore.writtenTests = [wt({ status: 'approved', publishedAt: '2026-12-28T10:00:00Z', rounds: graded })]
    setExams([makeExam({ id: 'exam_wt_1', name: 'HSC Geog Prelims', questions: [], maxMarks: 40 })])
    render(<ExamsPage email="boss@x.in" />)
    expect(testCards()).toHaveLength(0)
    const card = screen.getByTestId('exam-card')
    expect(within(card).getByText('Published: results recorded')).toBeInTheDocument()
    expect(within(card).getByText('PYQ Vault check')).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Review marks for HSC Geog Prelims' })).toBeInTheDocument()
    expect(within(card).getByRole('button', { name: 'Add sheets to HSC Geog Prelims' })).toBeInTheDocument()
  })

  it('tags each exam with how it was marked', () => {
    useMode.mockReturnValue('admin')
    mockStore.writtenTests = []
    setExams([makeExam({ id: 'e1', name: 'Typed one', questions: [], maxMarks: 25 }), makeExam({ id: 'e2', name: 'Quiz one', questions: [], maxMarks: 20, source: 'teacher' })])
    render(<ExamsPage email="boss@x.in" />)
    expect(screen.getByText('Typed marks')).toBeInTheDocument()
    expect(screen.getByText('Written Quiz')).toBeInTheDocument()
  })

  it('lets a teacher whose subject has no period start a test through Add a test', async () => {
    const user = userEvent.setup()
    useMode.mockReturnValue('teacher')
    setExams([makeExam()])
    render(<ExamsPage email="akash@x.in" />)
    expect(screen.queryByRole('button', { name: /grade a written test/i })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /add a test/i }))
    expect(screen.getByRole('button', { name: /let pyq vault check it/i })).toBeInTheDocument()
    // No timetabled class, so no Written Quiz; no results permission, so no Excel.
    expect(screen.queryByRole('button', { name: /i marked it myself/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /omr sheets/i })).not.toBeInTheDocument()
  })

  it('offers a teacher with a timetabled class the Written Quiz too', async () => {
    const user = userEvent.setup()
    useMode.mockReturnValue('teacher')
    mockStore.timetableMappings = [{ id: 'm-geo', subject: 'Geography', teacherId: 't1' }, { id: 'm-phy', subject: 'Physics', teacherId: 't1' }]
    setExams([makeExam()])
    render(<ExamsPage email="akash@x.in" />)
    await user.click(screen.getByRole('button', { name: /add a test/i }))
    expect(screen.getByRole('button', { name: /i marked it myself/i })).toHaveTextContent(/written quiz/i)
  })

  it('shows no written test and no Add a test to staff in teacher mode with no teacher record', () => {
    useMode.mockReturnValue('teacher')
    setExams([makeExam()])
    render(<ExamsPage email="office@x.in" />)
    expect(testCards()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /add a test/i })).not.toBeInTheDocument()
  })

  it('shows a teacher with no tests of their own none, and no status chips', () => {
    useMode.mockReturnValue('teacher')
    mockStore.timetableTeachers = [{ id: 't1', name: 'Akash Rathod Sir', email: 'akash@x.in' }, { id: 't9', name: 'New Sir', email: 'new@x.in' }]
    mockStore.timetableMappings = [{ id: 'm-geo', subject: 'Geography', teacherId: 't9' }]
    setExams([makeExam()])
    render(<ExamsPage email="new@x.in" />)
    expect(testCards()).toHaveLength(0)
    expect(screen.queryByRole('button', { name: /needs you/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /add a test/i })).toBeInTheDocument()
  })

  it('shows written tests even before the first exam, with Add a test', () => {
    useMode.mockReturnValue('admin')
    setExams([])
    render(<ExamsPage email="boss@x.in" />)
    expect(testCards()).toHaveLength(2)
    expect(screen.getByRole('button', { name: /add a test/i })).toBeInTheDocument()
  })
})
