import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const state = {
  activePage: 'monthlyReports',
  setActivePage: vi.fn(),
  setScanExam: vi.fn(),
  loadRemoteData: vi.fn(),
  loadExamsFromSupabase: vi.fn().mockResolvedValue(),
  loadQuizzesFromSupabase: vi.fn().mockResolvedValue(),
  loadStudentsFromSupabase: vi.fn().mockResolvedValue(),
  timetableTeachers: [],
}
vi.mock('../store/useStore', () => ({
  default: selector => selector(state),
}))
vi.mock('../store/persist', () => ({ loadFromSupabase: vi.fn(() => Promise.resolve(persistBlob.data)) }))
// What loadFromSupabase returns; the permission is read from ITS teacher list,
// since the store's is not set until loadRemoteData runs.
const persistBlob = { data: null }

// Stub the pages and chrome: this suite is about which page a teacher may reach.
vi.mock('../pages/MonthlyReports', () => ({ default: () => <div data-testid="monthly-reports" /> }))
vi.mock('../pages/Dashboard', () => ({ default: () => <div data-testid="dashboard" /> }))
vi.mock('../components/layout/Sidebar', () => ({
  default: ({ grants = [] }) => <div data-testid="sidebar">{grants.join(',')}</div>,
}))
vi.mock('../components/layout/StaleDataBanner', () => ({ default: () => null }))
vi.mock('../pages/Exams', () => ({
  default: ({ canUploadResults }) => <div data-testid="exams" data-can-upload={String(!!canUploadResults)} />,
}))
vi.mock('../components/upload/UploadModal', () => ({ default: () => <div data-testid="upload-modal" /> }))
vi.mock('../pages/Fees', () => ({
  default: ({ staff }) => <div data-testid="fees" data-staff={staff?.name ?? ''} />,
}))
vi.mock('../pages/Teachers', () => ({
  default: ({ email }) => <div data-testid="teachers-page" data-email={email ?? ''} />,
}))

import { TeacherPortal, OnlineAdminPortal } from '../App'

const SESSION = { user: { email: 'asha@lwspune.com' } }

beforeEach(() => {
  state.activePage = 'monthlyReports'
  persistBlob.data = null
  vi.clearAllMocks()
})

describe('TeacherPortal — Monthly Reports permission', () => {
  it('opens Monthly Reports for a teacher with the reports switch', async () => {
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com', reportsAccess: true }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('monthly-reports')).toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toHaveTextContent('reports')
  })

  // Without the switch the page is not in the teacher's map at all, so even a
  // stale activePage lands on the Dashboard rather than the reports.
  it('falls back to the Dashboard for a teacher without it', async () => {
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com', timetableAccess: true }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('monthly-reports')).not.toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).not.toHaveTextContent('reports')
  })
})

describe('TeacherPortal — Upload exam results permission', () => {
  it('lets a teacher with the results switch upload on the Exams page', async () => {
    state.activePage = 'exams'
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com', resultsAccess: true }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('exams')).toHaveAttribute('data-can-upload', 'true')
    expect(screen.getByTestId('upload-modal')).toBeInTheDocument()
  })

  // The blob's studentProfiles is a cache; an upload matches names, stamps
  // batches and flags absentees against it, so it needs the live roster.
  it('loads the live student roster for a teacher with the results switch', async () => {
    const teachers = [{ id: 't1', email: 'asha@lwspune.com', resultsAccess: true }]
    persistBlob.data = { timetableTeachers: teachers }
    state.timetableTeachers = teachers
    state.activePage = 'exams'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('exams')
    expect(state.loadStudentsFromSupabase).toHaveBeenCalledTimes(1)
  })

  it('does not load the roster for a teacher without it', async () => {
    const teachers = [{ id: 't1', email: 'asha@lwspune.com', reportsAccess: true }]
    persistBlob.data = { timetableTeachers: teachers }
    state.timetableTeachers = teachers
    state.activePage = 'exams'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('exams')
    expect(state.loadStudentsFromSupabase).not.toHaveBeenCalled()
  })

  it('keeps the Exams page read-only and the wizard unmounted without it', async () => {
    state.activePage = 'exams'
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com', reportsAccess: true }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('exams')).toHaveAttribute('data-can-upload', 'false')
    expect(screen.queryByTestId('upload-modal')).not.toBeInTheDocument()
  })
})

describe('TeacherPortal — My Page', () => {
  it("opens the teacher's own page with their sign-in email", async () => {
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com' }]
    state.activePage = 'myPage'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('teachers-page')).toHaveAttribute('data-email', 'asha@lwspune.com')
  })

  // Superadmin's list of every teacher is not in a teacher's map at all.
  it('never mounts the all-teachers page for a teacher', async () => {
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com' }]
    state.activePage = 'teachers'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('teachers-page')).not.toBeInTheDocument()
  })
})

// "Fee collection" (Settings → Teachers) opens the superadmin's Fees page to the
// people who collect fees. The database is the boundary (is_fee_staff()); this
// is whether the page is in their map at all.
describe('TeacherPortal — Fee collection permission', () => {
  const RAVI = { id: 't9', name: 'Ravi Nagpurkar', email: 'asha@lwspune.com', feesAccess: true }

  afterEach(() => window.history.replaceState(null, '', '/'))

  it('opens Fees, with their own name, for a teacher with the switch', async () => {
    state.activePage = 'fees'
    state.timetableTeachers = [RAVI]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('fees')).toHaveAttribute('data-staff', 'Ravi Nagpurkar')
    expect(screen.getByTestId('sidebar')).toHaveTextContent('fees')
  })

  it('keeps Fees out of the map without it', async () => {
    state.activePage = 'fees'
    state.timetableTeachers = [{ ...RAVI, feesAccess: false }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('fees')).not.toBeInTheDocument()
  })

  it('lands on Fees when opened from the /fees link', async () => {
    window.history.replaceState(null, '', '/fees')
    state.timetableTeachers = [RAVI]
    persistBlob.data = { timetableTeachers: [RAVI] }
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('fees')
    expect(state.setActivePage).not.toHaveBeenCalledWith('schoolAttendance')
  })

  it('lands on the usual page from the /fees link without the switch', async () => {
    window.history.replaceState(null, '', '/fees')
    state.timetableTeachers = [{ ...RAVI, feesAccess: false }]
    persistBlob.data = { timetableTeachers: [{ ...RAVI, feesAccess: false }] }
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('schoolAttendance')
    expect(state.setActivePage).not.toHaveBeenCalledWith('fees')
  })
})

// The link the owner shares with teachers (copied from the Teachers page). It
// only picks the starting page; the sidebar and every other page stay as usual.
describe('TeacherPortal — the /my-page link', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('lands on My Page when opened from the /my-page link', async () => {
    window.history.replaceState(null, '', '/my-page')
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com' }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('myPage')
    expect(state.setActivePage).not.toHaveBeenCalledWith('schoolAttendance')
  })

  it('still lands on School attendance from the plain link', async () => {
    state.timetableTeachers = [{ id: 't1', email: 'asha@lwspune.com' }]
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('schoolAttendance')
    expect(state.setActivePage).not.toHaveBeenCalledWith('myPage')
  })
})

// Superadmin opening the same link lands on the Teachers page (where it is copied).
describe('OnlineAdminPortal — the /my-page link', () => {
  afterEach(() => window.history.replaceState(null, '', '/'))

  it('lands on Teachers when opened from the /my-page link', () => {
    window.history.replaceState(null, '', '/my-page')
    render(<OnlineAdminPortal session={SESSION} onLogout={vi.fn()} />)
    expect(state.setActivePage).toHaveBeenCalledWith('teachers')
  })

  it('leaves the page alone from the plain link', () => {
    render(<OnlineAdminPortal session={SESSION} onLogout={vi.fn()} />)
    expect(state.setActivePage).not.toHaveBeenCalled()
  })
})
