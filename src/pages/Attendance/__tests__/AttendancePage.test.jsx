// Tests for AttendancePage — student row click navigation.
// The page is faculty/teacher only; both modes should send users to the
// Students page when a profile-backed name is clicked.

import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ── Mocks ────────────────────────────────────────────────────────

vi.mock('../../../lib/supabase', () => ({
  supabase: { from: vi.fn() },
}))

const mockStore = {
  studentProfiles: {},
  importAttendance: vi.fn(),
  setActiveStudent: vi.fn(),
  // Late-marking widget deps (admin only, rendered on Class metrics tab)
  markLate: vi.fn().mockResolvedValue(true),
  unmarkLate: vi.fn().mockResolvedValue(true),
  getLateStudentsForDate: vi.fn().mockResolvedValue([]),
  lateSendHistory: {},
  setLateSendHistory: vi.fn(),
  lectureMissSendHistory: {},
  setLectureMissSendHistory: vi.fn(),
  // LectureLogTab deps (rendered only when that tab is active)
  timetables: [],
  timetableMappings: [],
  setLectureAbsenteesForPeriod: vi.fn().mockResolvedValue(true),
  getLectureAbsencesForDate: vi.fn().mockResolvedValue([]),
  // Leave-awareness deps — needed now that a test actually opens the tab
  getActiveLeaves: vi.fn().mockResolvedValue([]),
  endLeave: vi.fn().mockResolvedValue(true),
  // FilingBoard, via the Lecture log tab
  timetableTeachers: [],
  submitLecture: vi.fn().mockResolvedValue(true),
  getSubmissionsForDate: vi.fn().mockResolvedValue([]),
  // HomeworkLogTab deps (rendered only when that tab is active)
  homeworkSendHistory: {},
  setHomeworkSendHistory: vi.fn(),
  markHomeworkNotified: vi.fn(),
  getHomeworkForDate: vi.fn().mockResolvedValue([]),
  getOpenHomeworkForBatch: vi.fn().mockResolvedValue([]),
  resolveHomeworkItem: vi.fn().mockResolvedValue(true),
  setHomeworkDefaultersForItem: vi.fn().mockResolvedValue(true),
  // Holidays — read by class metrics; the Holidays tab adds/deletes
  holidays: [],
  holidaysLoaded: true,
  loadHolidays: vi.fn(),
  addHolidays: vi.fn().mockResolvedValue({ ok: true }),
  deleteHoliday: vi.fn().mockResolvedValue(true),
  branches: ['LWS Pune', 'APJ'],
  syllabusBatches: [],
  archivedBatches: [],
  syllabusBatchBranches: {},
}

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))

const mockMode = { value: 'admin' }
vi.mock('../../../context/ModeContext', () => ({
  useMode: () => mockMode.value,
}))

import { supabase } from '../../../lib/supabase'
import AttendancePage from '../index'

// ── Supabase paginated fetch helper ──────────────────────────────
// First .range() call returns the records, subsequent calls return [] so
// the while-loop in fetchAll() exits.
function mockAttendanceRecords(records) {
  let called = false
  const range = vi.fn().mockImplementation(() => {
    if (called) return Promise.resolve({ data: [], error: null })
    called = true
    return Promise.resolve({ data: records, error: null })
  })
  const select = vi.fn().mockReturnValue({ range })
  supabase.from.mockReturnValue({ select })
}

// ── Fixtures ─────────────────────────────────────────────────────

const PROFILE_ARJUN = {
  name: 'Arjun Sharma', lwsId: 'LWS-001', nameVariants: [],
  branch: '', batches: [], mobile: '', parentMobiles: [],
  regDate: '', accountStatus: '', comingStatus: '',
}

const RECORDS = [
  { lws_id: 'LWS-001', date: '2026-05-01', status: 'P' },
  { lws_id: 'LWS-001', date: '2026-05-02', status: 'A' },
  // Orphan record — no matching profile, name falls back to the lws_id
  { lws_id: 'LWS-999', date: '2026-05-01', status: 'P' },
]

beforeEach(() => {
  vi.clearAllMocks()
  mockMode.value = 'admin'
  mockStore.studentProfiles = { 'Arjun Sharma': PROFILE_ARJUN }
})

// ── Tests ────────────────────────────────────────────────────────

describe('AttendancePage — student row navigation', () => {
  it('renders the student name as a button when a matching profile exists', async () => {
    mockAttendanceRecords(RECORDS)
    render(<AttendancePage />)

    const button = await screen.findByRole('button', { name: 'Arjun Sharma' })
    expect(button).toBeInTheDocument()
  })

  it('clicking the student name calls setActiveStudent with the canonical name', async () => {
    mockAttendanceRecords(RECORDS)
    render(<AttendancePage />)

    const button = await screen.findByRole('button', { name: 'Arjun Sharma' })
    fireEvent.click(button)
    expect(mockStore.setActiveStudent).toHaveBeenCalledWith('Arjun Sharma')
  })

  it('renders orphan lwsId rows as plain text (no profile match → no button)', async () => {
    mockAttendanceRecords(RECORDS)
    render(<AttendancePage />)

    await screen.findByRole('button', { name: 'Arjun Sharma' })
    expect(screen.queryByRole('button', { name: 'LWS-999' })).not.toBeInTheDocument()
    expect(screen.getByText('LWS-999')).toBeInTheDocument()
  })
})

// ── Tab state survives switching ─────────────────────────────────
// Tabs used to be rendered with a conditional, so switching UNMOUNTED the tab
// and destroyed its local state. On the Hostel tab that silently discarded
// unsaved marks; on Lecture log it reset the date/batch selection. Tabs now
// stay mounted once visited and are hidden with the `hidden` attribute.
describe('AttendancePage — tab state is preserved across switches', () => {
  beforeEach(() => {
    mockStore.studentProfiles = {}
    mockAttendanceRecords([])
  })

  function panel(name) {
    return document.querySelector(`[data-testid="tabpanel-${name}"]`)
  }

  it('does not mount a tab until it is first opened', async () => {
    render(<AttendancePage />)
    expect(panel('class-metrics')).toBeInTheDocument()
    expect(panel('lecture-log')).not.toBeInTheDocument()
  })

  it('keeps the tab mounted (hidden) after switching away, preserving its state', async () => {
    render(<AttendancePage />)

    fireEvent.click(screen.getByRole('tab', { name: 'Lecture log' }))
    const lecture = panel('lecture-log')
    expect(lecture).toBeInTheDocument()
    expect(lecture.hasAttribute('hidden')).toBe(false)

    // Change the tab's own date — this is the state that used to vanish.
    const dateInput = lecture.querySelector('input[type="date"]')
    fireEvent.change(dateInput, { target: { value: '2026-05-21' } })
    expect(dateInput.value).toBe('2026-05-21')

    // Leave and come back.
    fireEvent.click(screen.getByRole('tab', { name: 'Class metrics' }))
    expect(panel('lecture-log')).toBeInTheDocument()          // still mounted
    expect(panel('lecture-log').hasAttribute('hidden')).toBe(true)

    fireEvent.click(screen.getByRole('tab', { name: 'Lecture log' }))
    expect(panel('lecture-log').querySelector('input[type="date"]').value).toBe('2026-05-21')
  })

  it('hides the inactive panel via the hidden attribute, not by unmounting', async () => {
    render(<AttendancePage />)
    fireEvent.click(screen.getByRole('tab', { name: 'Lecture log' }))

    expect(panel('class-metrics').hasAttribute('hidden')).toBe(true)
    expect(panel('lecture-log').hasAttribute('hidden')).toBe(false)
  })
})

describe('AttendancePage — Holidays tab', () => {
  beforeEach(() => mockAttendanceRecords([]))

  it('opens the holidays panel from its own tab', () => {
    render(<AttendancePage />)
    expect(document.querySelector('[data-testid="tabpanel-holidays"]')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: 'Holidays' }))
    const panel = document.querySelector('[data-testid="tabpanel-holidays"]')
    expect(panel).toBeInTheDocument()
    expect(panel.hasAttribute('hidden')).toBe(false)
    expect(screen.getByRole('button', { name: /add holiday/i })).toBeInTheDocument()
  })
})

describe('AttendancePage — class metrics skip days off', () => {
  afterEach(() => { mockStore.holidays = [] })

  it("leaves Sundays and the student's branch holidays out of present/absent/%", async () => {
    mockStore.studentProfiles = { 'Arjun Sharma': { ...PROFILE_ARJUN, branch: 'LWS Pune' } }
    mockStore.holidays = [
      { id: 'h', name: 'Maharashtra Day', fromDate: '2026-05-01', toDate: '2026-05-01', branch: 'LWS Pune', batchNames: [] },
      { id: 'o', name: 'APJ only', fromDate: '2026-05-04', toDate: '2026-05-04', branch: 'APJ', batchNames: [] },
    ]
    mockAttendanceRecords([
      { lws_id: 'LWS-001', date: '2026-05-01', status: 'A' }, // holiday → skipped
      { lws_id: 'LWS-001', date: '2026-05-02', status: 'P' },
      { lws_id: 'LWS-001', date: '2026-05-03', status: 'A' }, // Sunday → skipped
      { lws_id: 'LWS-001', date: '2026-05-04', status: 'A' }, // other branch's holiday → counts
    ])
    render(<AttendancePage />)
    const row = (await screen.findByRole('button', { name: 'Arjun Sharma' })).closest('tr')
    const cells = [...row.querySelectorAll('td')].map(td => td.textContent)
    expect(cells.slice(1)).toEqual(['1', '1', '2', '50%'])
  })

  it('says the streak skips holidays as well as Sundays', async () => {
    mockAttendanceRecords([{ lws_id: 'LWS-001', date: '2026-05-02', status: 'P' }])
    render(<AttendancePage />)
    expect(await screen.findByText(/excl\. Sundays & holidays/)).toBeInTheDocument()
  })
})

// Settings → Teachers → "Lecture log & homework" (attendanceLogsAccess). The
// teacher portal passes it in as canFileLogs. Capture only: every send endpoint
// 403s a teacher, so the parent-message buttons are not shown at all.
describe('AttendancePage — teacher with the lecture log & homework permission', () => {
  beforeEach(() => {
    mockStore.studentProfiles = {}
    mockAttendanceRecords([])
    mockMode.value = 'teacher'
  })

  it('shows a teacher without the permission neither log tab', () => {
    render(<AttendancePage />)
    expect(screen.queryByRole('tab', { name: 'Lecture log' })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Homework / Notes' })).not.toBeInTheDocument()
  })

  it('shows both log tabs with the permission, and still no admin-only tab or import', () => {
    render(<AttendancePage canFileLogs />)
    expect(screen.getByRole('tab', { name: 'Lecture log' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Homework / Notes' })).toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: /hostel/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('tab', { name: 'Holidays' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /import xls/i })).not.toBeInTheDocument()
  })

  it('opens the lecture log without its send button', () => {
    render(<AttendancePage canFileLogs />)
    fireEvent.click(screen.getByRole('tab', { name: 'Lecture log' }))
    expect(document.querySelector('[data-testid="tabpanel-lecture-log"]')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /send lecture-miss/i })).not.toBeInTheDocument()
  })

  it('opens homework / notes without its send button', () => {
    render(<AttendancePage canFileLogs />)
    fireEvent.click(screen.getByRole('tab', { name: 'Homework / Notes' }))
    expect(document.querySelector('[data-testid="tabpanel-homework-log"]')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /send homework/i })).not.toBeInTheDocument()
  })

  it('still shows an admin the send buttons', () => {
    mockMode.value = 'admin'
    render(<AttendancePage />)
    fireEvent.click(screen.getByRole('tab', { name: 'Lecture log' }))
    expect(screen.getByRole('button', { name: /send lecture-miss/i })).toBeInTheDocument()
  })
})
