// Tests for StudentView — self-contained subject filter.
// The component owns its own subjectFilter state; no prop is passed in.

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mock store ────────────────────────────────────────────────────────────────

const mockStore = {
  exams: [],
  studentProfiles: {},
  savedInsights: { classReport: null, studentPlans: {} },
  ndaFreqBySubject: {},
  // Stat tiles + Projected card are superadmin-only; default the tests to the
  // superadmin view so the existing performance assertions still exercise them.
  isSuperadmin: true,
  // RecentIncidents + MissedExams read these; in tests they just resolve to no data.
  getLectureAbsencesForStudent: vi.fn().mockResolvedValue([]),
  getExamAbsencesForStudent:    vi.fn().mockResolvedValue([]),
  getHomeworkForStudent:        vi.fn().mockResolvedValue([]),
}

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))

vi.mock('../../../config', () => ({ IS_READ_ONLY: true }))

vi.mock('../ChapterAccordion', () => ({
  default: ({ chapterSummary }) => (
    <div data-testid="chapter-accordion"
         data-chapters={chapterSummary.map(c => c.ch).join(',')} />
  ),
}))

vi.mock('../ProjectedScoreCard', () => ({
  default: ({ primarySubject, showScore }) => (
    <div data-testid="projected-score" data-subject={primarySubject}
         data-show-score={String(showScore)} />
  ),
}))

vi.mock('../WrongAnswerAudit', () => ({
  default: () => <div data-testid="wrong-audit" />,
}))

vi.mock('../UnattemptedAudit', () => ({
  default: () => <div data-testid="unattempted-audit" />,
}))

// Settable so the projected-card visibility tests can switch `hasFreqData` on;
// everything else runs with an empty table, as before.
const mockFreqRows = { current: [] }

vi.mock('../../../lib/ndaFreq', () => ({
  NDA_FREQ_BY_SUBJECT: {},
  getFreqForSubject: () => mockFreqRows.current,
}))

import StudentView from '../StudentView'
import { ModeContext } from '../../../context/ModeContext'

// ── Fixtures ──────────────────────────────────────────────────────────────────

let _id = 0
function makeExam({ subject = 'Maths', studentScore = 60, studentName = 'Alice',
                    chapter = 'Algebra', examName } = {}) {
  _id++
  return {
    id: `exam-${_id}`,
    name: examName ?? `Exam ${_id}`,
    date: `2024-0${_id}-01`,
    subject,
    batch: null,
    marking: { correct: 4, wrong: -1 },
    questions: [{ q: 1, chapter, subtopic: 'Sub', correct: 'A' }],
    students: [{
      name: studentName, totalMarks: studentScore,
      correct: 15, incorrect: 2, notAttempted: 3, responses: { 1: 1 },
    }],
    createdAt: new Date().toISOString(),
  }
}

function setExams(exams) { mockStore.exams = exams }
function renderView(name = 'Alice') { return render(<StudentView name={name} />) }
function getSubjectSelect() { return screen.queryByRole('combobox', { name: /subject/i }) }

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  _id = 0
  mockStore.exams = []
  mockStore.studentProfiles = {}
  mockStore.savedInsights = { classReport: null, studentPlans: {} }
  mockStore.ndaFreqBySubject = {}
  mockStore.isSuperadmin = true
  mockFreqRows.current = []
})

// ── Empty state ───────────────────────────────────────────────────────────────

describe('StudentView — empty state', () => {
  it('shows empty state when student has no exams', () => {
    setExams([])
    renderView()
    expect(screen.getByText(/no exam records/i)).toBeInTheDocument()
  })

  it('does not render subject dropdown in empty state', () => {
    setExams([])
    renderView()
    expect(getSubjectSelect()).not.toBeInTheDocument()
  })
})

// ── Auto-redirect when default 'Maths' filter has no matches ──────────────────
// Without this, the <select value="Maths"> falls back to displaying its first
// option ("All Subjects") visually while the state remains 'Maths' — confusing
// users into thinking they're seeing "All Subjects" with no data.

describe('StudentView — auto-redirect away from default Maths filter when no match', () => {
  it('renders exam content directly when student has only GAT exams (no dead-end empty state)', () => {
    setExams([makeExam({ subject: 'GAT', examName: 'GAT Mock 1' })])
    renderView()
    expect(screen.getByText('GAT Mock 1')).toBeInTheDocument()
    expect(screen.queryByText(/no data/i)).not.toBeInTheDocument()
  })

  it('renders all exams when student has only Physics + English (no Maths to default to)', () => {
    setExams([
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
      makeExam({ subject: 'English', examName: 'English Test 1' }),
    ])
    renderView()
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
    expect(screen.getByText('English Test 1')).toBeInTheDocument()
    expect(screen.queryByText(/no data/i)).not.toBeInTheDocument()
  })

  it('dropdown displays "all" (not stale "Maths") when student has no Maths exams', () => {
    setExams([
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
      makeExam({ subject: 'English', examName: 'English Test 1' }),
    ])
    renderView()
    expect(getSubjectSelect()).toHaveValue('all')
  })
})

// ── Subject dropdown — single subject ─────────────────────────────────────────

describe('StudentView — single subject (no multi-subject filtering needed)', () => {
  it('does not render subject dropdown when student has only one subject', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Maths' }),
    ])
    renderView()
    expect(getSubjectSelect()).not.toBeInTheDocument()
  })
})

// ── Subject dropdown — multiple subjects ──────────────────────────────────────

describe('StudentView — subject dropdown with multiple subjects', () => {
  it('renders subject dropdown when student has exams in 2+ subjects', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderView()
    expect(getSubjectSelect()).toBeInTheDocument()
  })

  it('defaults to "Maths"', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderView()
    expect(getSubjectSelect()).toHaveValue('Maths')
  })

  it('lists only subjects the student has actually taken', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderView()
    const opts = within(getSubjectSelect()).getAllByRole('option').map(o => o.value)
    expect(opts).toContain('all')
    expect(opts).toContain('Maths')
    expect(opts).toContain('Physics')
    expect(opts).not.toContain('Chemistry')
  })

  it('lists subjects in alphabetical order', () => {
    setExams([
      makeExam({ subject: 'Physics' }),
      makeExam({ subject: 'English' }),
      makeExam({ subject: 'Maths' }),
    ])
    renderView()
    const subjectOpts = within(getSubjectSelect())
      .getAllByRole('option')
      .map(o => o.value)
      .filter(v => v !== 'all')
    expect(subjectOpts).toEqual(['English', 'Maths', 'Physics'])
  })

  it('dropdown sits above the stat cards in the DOM', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderView()
    const select   = getSubjectSelect()
    const statCard = screen.getByText('Exams Taken').closest('.stat-card')
    expect(select.compareDocumentPosition(statCard) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
})

// ── Exam history — all subjects ───────────────────────────────────────────────

describe('StudentView — exam history with no filter', () => {
  it('shows all exams when "all" is explicitly selected', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   examName: 'Maths Test 1' }),
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'all')
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
  })

  it('Exams Taken stat shows count for default Maths filter', () => {
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Maths' }),
    ])
    renderView()
    const card = screen.getByText('Exams Taken').closest('.stat-card')
    expect(within(card).getByText('2')).toBeInTheDocument()
  })
})

// ── Exam history — filtered by subject ───────────────────────────────────────

describe('StudentView — exam history after selecting a subject', () => {
  it('shows only matching exams after selecting a subject', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   examName: 'Maths Test 1' }),
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
    expect(screen.queryByText('Physics Test 1')).not.toBeInTheDocument()
  })

  it('Exams Taken stat reflects filtered count', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Maths' }),
      makeExam({ subject: 'Physics' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    const card = screen.getByText('Exams Taken').closest('.stat-card')
    expect(within(card).getByText('2')).toBeInTheDocument()
  })

  it('Latest Score reflects most recent filtered exam', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   studentScore: 80, examName: 'Maths Test 1' }),
      makeExam({ subject: 'Physics', studentScore: 40, examName: 'Physics Test 1' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    const card = screen.getByText('Latest Score').closest('.stat-card')
    expect(within(card).getByText('80')).toBeInTheDocument()
  })

  it('hides the other subject exam after filtering', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   examName: 'Maths Test 1' }),
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Physics')
    expect(screen.queryByText('Maths Test 1')).not.toBeInTheDocument()
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
  })

  it('restores all exams when switching back to "All Subjects"', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   examName: 'Maths Test 1' }),
      makeExam({ subject: 'Physics', examName: 'Physics Test 1' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Maths')
    expect(screen.queryByText('Physics Test 1')).not.toBeInTheDocument()
    await user.selectOptions(getSubjectSelect(), 'all')
    expect(screen.getByText('Physics Test 1')).toBeInTheDocument()
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
  })
})

// ── Chapter accordion scoped to selected subject ──────────────────────────────

describe('StudentView — chapter accordion scoped to subject filter', () => {
  it('shows chapters from all subjects when filter is "all"', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   chapter: 'Algebra' }),
      makeExam({ subject: 'Physics', chapter: 'Optics' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'all')
    const accordion = screen.getByTestId('chapter-accordion')
    expect(accordion.dataset.chapters).toContain('Algebra')
    expect(accordion.dataset.chapters).toContain('Optics')
  })

  it('restricts accordion to selected subject chapters', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   chapter: 'Algebra' }),
      makeExam({ subject: 'Physics', chapter: 'Optics' }),
    ])
    renderView()
    await user.selectOptions(getSubjectSelect(), 'Physics')
    const accordion = screen.getByTestId('chapter-accordion')
    expect(accordion.dataset.chapters).toContain('Optics')
    expect(accordion.dataset.chapters).not.toContain('Algebra')
  })
})

// ── Name variant normalization ────────────────────────────────────────────────

describe('StudentView — name variant normalization', () => {
  it('shows exam records stored under a variant name when the canonical name is passed', () => {
    const profile = {
      name: 'Swarup Yuvraj Karle', nameVariants: ['Swarup karle'],
      lwsId: 'L001', branch: '', batches: [], mobile: '',
      parentMobiles: [], regDate: '', accountStatus: '', comingStatus: '',
    }
    mockStore.studentProfiles = {
      'Swarup Yuvraj Karle': profile,
      'Swarup karle': profile,
    }
    setExams([makeExam({ studentName: 'Swarup karle', examName: 'Mock 1' })])
    renderView('Swarup Yuvraj Karle')
    expect(screen.queryByText(/no exam records/i)).not.toBeInTheDocument()
    expect(screen.getByText('Mock 1')).toBeInTheDocument()
  })

  it('combines exams across multiple variant names', () => {
    const profile = {
      name: 'Swarup Yuvraj Karle', nameVariants: ['Swarup karle', 'S Karle'],
      lwsId: 'L001', branch: '', batches: [], mobile: '',
      parentMobiles: [], regDate: '', accountStatus: '', comingStatus: '',
    }
    mockStore.studentProfiles = {
      'Swarup Yuvraj Karle': profile,
      'Swarup karle': profile,
      'S Karle': profile,
    }
    setExams([
      makeExam({ studentName: 'Swarup karle', examName: 'Mock 1' }),
      makeExam({ studentName: 'S Karle',      examName: 'Mock 2' }),
    ])
    renderView('Swarup Yuvraj Karle')
    expect(screen.getByText('Mock 1')).toBeInTheDocument()
    expect(screen.getByText('Mock 2')).toBeInTheDocument()
    const card = screen.getByText('Exams Taken').closest('.stat-card')
    expect(within(card).getByText('2')).toBeInTheDocument()
  })
})

// ── Superadmin-only performance block (stat tiles + Projected card) ───────────
// The Latest Score / Exams Taken / Attempt Quality / Consistency tiles and the
// Projected NDA Score card are gated on isSuperadmin. Every non-superadmin
// (regular admin, teacher, student portal) sees neither.

describe('StudentView — performance block gated to superadmin', () => {
  it('renders the stat tiles for a superadmin', () => {
    mockStore.isSuperadmin = true
    setExams([makeExam({ subject: 'Maths' })])
    renderView()
    expect(screen.getByText('Latest Score')).toBeInTheDocument()
    expect(screen.getByText('Exams Taken')).toBeInTheDocument()
    expect(screen.getByText('Attempt Quality')).toBeInTheDocument()
    expect(screen.getByText('Consistency')).toBeInTheDocument()
  })

  it('hides the stat tiles from a non-superadmin', () => {
    mockStore.isSuperadmin = false
    setExams([makeExam({ subject: 'Maths' })])
    renderView()
    expect(screen.queryByText('Latest Score')).not.toBeInTheDocument()
    expect(screen.queryByText('Exams Taken')).not.toBeInTheDocument()
    expect(screen.queryByText('Attempt Quality')).not.toBeInTheDocument()
    expect(screen.queryByText('Consistency')).not.toBeInTheDocument()
  })

  it('still renders exam content (history) for a non-superadmin', () => {
    mockStore.isSuperadmin = false
    setExams([makeExam({ subject: 'Maths', examName: 'Maths Test 1' })])
    renderView()
    expect(screen.getByText('Maths Test 1')).toBeInTheDocument()
  })

  it('hides the Projected NDA Score card from a non-superadmin', () => {
    mockStore.isSuperadmin = false
    mockStore.ndaFreqBySubject = { Maths: [{ chapter: 'Algebra', freq: 10 }] }
    setExams([makeExam({ subject: 'Maths' })])
    renderView()
    expect(screen.queryByTestId('projected-score')).not.toBeInTheDocument()
  })
})

// ── State resets on remount (simulates switching students) ────────────────────

describe('StudentView — state resets when name prop changes', () => {
  it('resets subject filter to "Maths" when component remounts with a new student', async () => {
    const user = userEvent.setup()
    setExams([
      makeExam({ subject: 'Maths',   studentName: 'Alice', examName: 'Maths Test' }),
      makeExam({ subject: 'Physics', studentName: 'Alice', examName: 'Physics Test' }),
      makeExam({ subject: 'Maths',   studentName: 'Bob',   examName: 'Bob Maths' }),
      makeExam({ subject: 'Physics', studentName: 'Bob',   examName: 'Bob Physics' }),
    ])

    const { rerender } = render(<StudentView name="Alice" />)
    await user.selectOptions(getSubjectSelect(), 'Physics')
    expect(getSubjectSelect()).toHaveValue('Physics')

    // Remount with Bob — filter must reset to default
    rerender(<StudentView key="Bob" name="Bob" />)
    expect(getSubjectSelect()).toHaveValue('Maths')
  })
})

// ── Latest Score tile — %-of-max, not raw marks ───────────────────────────────
// The delta compared raw totalMarks across papers with different maxima, so a
// student who went 5.5/10 (55%) → 5/5 (100%) was shown "▼ 0.5 from prev" in red.
// A raw-marks comparison across paper sizes doesn't just add noise, it inverts
// the sign. Same rule the Dashboard already follows (GUARDRAILS: %-of-max only).

function makeOfflineExam({ studentScore, maxMarks, examName, date }) {
  _id++
  return {
    id: `exam-${_id}`,
    name: examName,
    date,
    subject: 'Maths',
    batch: null,
    marking: { correct: 1, wrong: 0 },
    questions: [],
    maxMarks,
    students: [{
      name: 'Alice', totalMarks: studentScore,
      correct: 0, incorrect: 0, notAttempted: 0, responses: {},
    }],
    createdAt: new Date().toISOString(),
  }
}

describe('StudentView — Latest Score delta', () => {
  // Scoped to the tile: the exam-history table now prints "N / max" too, so an
  // unscoped getByText('/ 5') matches both. That collision is the point — the
  // tile and the table state the same fact the same way.
  const latestScoreTile = () => screen.getByText('Latest Score').closest('.stat-card')

  it('reports an improvement when the percentage rose, even though raw marks fell', () => {
    setExams([
      makeOfflineExam({ examName: 'Basics', studentScore: 5.5, maxMarks: 10, date: '2026-07-16' }),
      makeOfflineExam({ examName: 'Sets',   studentScore: 5,   maxMarks: 5,  date: '2026-07-27' }),
    ])
    renderView()
    // 55% → 100% is +45 percentage points, NOT "▼ 0.5".
    // Exactly one arrow: StatCard prepends it, the string must not repeat it.
    expect(within(latestScoreTile()).getByText('▲ 45 pts from prev')).toBeInTheDocument()
    expect(screen.queryByText(/0\.5 from prev/)).not.toBeInTheDocument()
  })

  it('reports a decline in percentage points when the percentage fell', () => {
    setExams([
      makeOfflineExam({ examName: 'Sets',   studentScore: 5, maxMarks: 5,  date: '2026-07-16' }),
      makeOfflineExam({ examName: 'Basics', studentScore: 5, maxMarks: 10, date: '2026-07-27' }),
    ])
    renderView()
    expect(within(latestScoreTile()).getByText('▼ 50 pts from prev')).toBeInTheDocument()
  })

  it('shows the latest score out of its paper max', () => {
    setExams([
      makeOfflineExam({ examName: 'Sets', studentScore: 4, maxMarks: 5, date: '2026-07-27' }),
    ])
    renderView()
    expect(within(latestScoreTile()).getByText('/ 5')).toBeInTheDocument()
  })

  it('shows no delta for a single exam', () => {
    setExams([
      makeOfflineExam({ examName: 'Sets', studentScore: 4, maxMarks: 5, date: '2026-07-27' }),
    ])
    renderView()
    expect(screen.queryByText(/from prev/)).not.toBeInTheDocument()
  })
})

// ── Projected card visibility ────────────────────────────────────────────────
// The card is superadmin-only for faculty, and now ALSO renders in the student
// portal — Maths only, and with the headline score withheld (showScore=false).
// `isSuperadmin` is false in student mode, so the two paths cannot overlap.

describe('StudentView — projected card visibility', () => {
  const withMode = (mode, ui) =>
    render(<ModeContext.Provider value={mode}>{ui}</ModeContext.Provider>)

  beforeEach(() => {
    // `hasFreqData` reads getFreqForSubject, which is mocked file-wide; the
    // chapter must match makeExam's so projected.total > 0 and the gate opens.
    mockFreqRows.current = [{ chapter: 'Algebra', pct: 100 }]
  })

  it('shows the card WITH the score for a superadmin', () => {
    setExams([makeExam({ subject: 'Maths' })])
    mockStore.isSuperadmin = true
    withMode('admin', <StudentView name="Alice" />)
    expect(screen.getByTestId('projected-score')).toHaveAttribute('data-show-score', 'true')
  })

  it('shows the card WITHOUT the score in the student portal', () => {
    setExams([makeExam({ subject: 'Maths' })])
    mockStore.isSuperadmin = false          // never true in student mode
    withMode('student', <StudentView name="Alice" />)
    expect(screen.getByTestId('projected-score')).toHaveAttribute('data-show-score', 'false')
  })

  it('hides the card from students on a non-Maths subject', () => {
    // Only Maths has a subtopic taxonomy and a curated weightage table.
    setExams([makeExam({ subject: 'Physics' })])
    mockStore.isSuperadmin = false
    withMode('student', <StudentView name="Alice" />)
    expect(screen.queryByTestId('projected-score')).not.toBeInTheDocument()
  })

  it('keeps the card for faculty on a non-Maths subject — no capability removed', () => {
    setExams([makeExam({ subject: 'Physics' })])
    mockStore.isSuperadmin = true
    withMode('admin', <StudentView name="Alice" />)
    expect(screen.getByTestId('projected-score')).toBeInTheDocument()
  })

  it('withholds the score in student mode even when isSuperadmin is true', () => {
    // useStore.initStore sets isSuperadmin=true unconditionally on localhost, so
    // a student logging in against the dev server has BOTH flags set. Keying the
    // score on isSuperadmin would leak it there; it is keyed on mode instead.
    setExams([makeExam({ subject: 'Maths' })])
    mockStore.isSuperadmin = true
    withMode('student', <StudentView name="Alice" />)
    expect(screen.getByTestId('projected-score')).toHaveAttribute('data-show-score', 'false')
  })

  it('hides the card from a teacher, as before', () => {
    setExams([makeExam({ subject: 'Maths' })])
    mockStore.isSuperadmin = false
    withMode('teacher', <StudentView name="Alice" />)
    expect(screen.queryByTestId('projected-score')).not.toBeInTheDocument()
  })
})

// ── Improvement Plan card removed (2026-09-12) ────────────────────────────────
// The export→Claude→import flow that wrote these plans has no caller left, so
// the card was a permanent "No plan saved yet" placeholder on 325 of 326 student
// pages — and on every student-portal login, where loadStudentData resets
// savedInsights to empty regardless. Removed with the Insights page.

describe('StudentView — no Improvement Plan card', () => {
  it('renders no plan card even when a saved plan exists in the store', () => {
    setExams([makeExam({ subject: 'Maths' })])
    mockStore.savedInsights = {
      classReport: null,
      studentPlans: { Alice: { text: 'Alice — your Maths game plan', generatedAt: '2026-05-20T05:27:45Z' } },
    }
    renderView()
    expect(screen.queryByText(/improvement plan/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/your Maths game plan/i)).not.toBeInTheDocument()
  })
})

describe('StudentView — attendance rings skip days off', () => {
  afterEach(() => { mockStore.holidays = [] })

  it("leaves Sundays and the student's holidays out of the month's %", () => {
    mockStore.studentProfiles = {
      Alice: { name: 'Alice', lwsId: 'S1', branch: 'APJ', batches: ['APJ_12th'], nameVariants: [] },
    }
    mockStore.holidays = [
      { id: 'h', name: 'Diwali', fromDate: '2026-11-09', toDate: '2026-11-09', branch: 'APJ', batchNames: [] },
    ]
    setExams([makeExam()])
    render(<StudentView name="Alice" attendance={[
      { date: '2026-11-08', status: 'A' }, // Sunday
      { date: '2026-11-09', status: 'A' }, // Diwali
      { date: '2026-11-10', status: 'P' },
      { date: '2026-11-12', status: 'A' },
    ]} />)
    expect(screen.getByTestId('ring-2026-11')).toHaveTextContent('50%')
  })
})

// ── Student portal layout (2026-11-05) ───────────────────────────────────────
// The student view was the faculty page with admin parts hidden. For students
// it now leads with their latest result, folds the two audits into the chapter
// card as tabs, drops the profile card (the top bar already names them; DOB and
// phone numbers are not something to read on every visit) and puts attendance
// last. Faculty keep their layout.

describe('StudentView — student portal layout', () => {
  const withMode = (mode, ui) =>
    render(<ModeContext.Provider value={mode}>{ui}</ModeContext.Provider>)

  function profileAlice() {
    mockStore.studentProfiles = {
      Alice: { name: 'Alice', lwsId: 'S1', mobile: '9800000010', parentMobiles: ['9800000011'],
               branch: 'LWS', batches: ['B1'], nameVariants: [] },
    }
  }
  function wrongExam(name) {
    const e = makeExam({ examName: name })
    e.students[0] = { ...e.students[0], correct: 0, incorrect: 1, notAttempted: 0, responses: { 1: -1 } }
    return e
  }

  it('shows no profile card to a student', () => {
    profileAlice()
    setExams([makeExam()])
    withMode('student', <StudentView name="Alice" />)
    expect(screen.queryByText('9800000010')).toBeNull()
    expect(screen.queryByText(/parent mobiles/i)).toBeNull()
  })

  it('keeps the profile card for faculty', () => {
    profileAlice()
    setExams([makeExam()])
    withMode('admin', <StudentView name="Alice" />)
    expect(screen.getByText('9800000010')).toBeInTheDocument()
  })

  it('leads with the latest test, and opens its full result', async () => {
    setExams([makeExam({ examName: 'Older Test' }), makeExam({ examName: 'Newest Test' })])
    withMode('student', <StudentView name="Alice" />)
    const card = screen.getByText('Your latest test').closest('.card')
    expect(within(card).getByText('Newest Test')).toBeInTheDocument()
    expect(within(card).queryByText(/your result/i)).toBeNull()
    await userEvent.click(within(card).getByRole('button', { name: /see full result/i }))
    expect(within(card).getByText(/your result/i)).toBeInTheDocument()
  })

  it('has no latest-test card for faculty', () => {
    setExams([makeExam()])
    withMode('admin', <StudentView name="Alice" />)
    expect(screen.queryByText('Your latest test')).toBeNull()
  })

  it('folds the audits into the chapter card as tabs', async () => {
    setExams([wrongExam('Paper 1')])
    withMode('student', <StudentView name="Alice" />)
    expect(screen.getByText(/your chapters/i)).toBeInTheDocument()
    expect(screen.getByTestId('chapter-accordion')).toBeInTheDocument()
    expect(screen.queryByTestId('wrong-audit')).toBeNull()
    await userEvent.click(screen.getByRole('tab', { name: /most wrong/i }))
    expect(screen.getByTestId('wrong-audit')).toBeInTheDocument()
    expect(screen.queryByTestId('chapter-accordion')).toBeNull()
  })

  it('keeps the audits as their own cards for faculty', () => {
    setExams([wrongExam('Paper 1')])
    withMode('admin', <StudentView name="Alice" />)
    expect(screen.getByTestId('wrong-audit')).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /most wrong/i })).toBeNull()
  })

  it('puts attendance after the results for a student', () => {
    setExams([makeExam()])
    withMode('student', <StudentView name="Alice" attendance={[{ date: '2026-11-10', status: 'P' }]} />)
    const history = screen.getByText('Exam History')
    const attendance = screen.getByText(/^attendance$/i)
    expect(history.compareDocumentPosition(attendance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('labels the subject picker in words', () => {
    setExams([makeExam({ subject: 'Maths' }), makeExam({ subject: 'Physics' })])
    withMode('student', <StudentView name="Alice" />)
    expect(screen.getByText('Subject')).toBeInTheDocument()
    expect(getSubjectSelect()).toBeInTheDocument()
  })
})

describe('StudentView — added by', () => {
  const profile = (over) => ({
    name: 'Aarav Sharma', nameVariants: [], lwsId: 'L001', branch: '', batches: [], mobile: '',
    parentMobiles: [], regDate: '', accountStatus: '', comingStatus: '', ...over,
  })

  it('names who added the student on the profile', () => {
    mockStore.studentProfiles = { 'Aarav Sharma': profile({ addedBy: 'Staff One' }) }
    setExams([makeExam({ studentName: 'Aarav Sharma', examName: 'Mock 1' })])
    renderView('Aarav Sharma')
    expect(screen.getByText('Added by Staff One')).toBeInTheDocument()
  })

  it('says nothing when it is not recorded', () => {
    mockStore.studentProfiles = { 'Aarav Sharma': profile({ addedBy: '' }) }
    setExams([makeExam({ studentName: 'Aarav Sharma', examName: 'Mock 1' })])
    renderView('Aarav Sharma')
    expect(screen.queryByText(/Added by/)).toBeNull()
  })
})
