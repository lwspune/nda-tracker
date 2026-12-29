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
  // What the database says this sign-in holds (my_staff_access). Set per test.
  staffAccess: null,
  loadStaffAccess: vi.fn(async () => state.staffAccess),
}
vi.mock('../store/useStore', () => ({
  default: selector => selector(state),
}))
vi.mock('../store/persist', () => ({ loadFromSupabase: vi.fn(() => Promise.resolve(persistBlob.data)) }))
// What loadFromSupabase returns.
const persistBlob = { data: null }

// A teacher (t1) holding `permissions`.
const asTeacher = (...permissions) => {
  state.timetableTeachers = [{ id: 't1', name: 'Asha Bade Mam', email: 'asha@lwspune.com' }]
  state.staffAccess = { personId: 'p1', teacherId: 't1', name: 'Asha Bade Mam', status: 'active', permissions }
}

// Stub the pages and chrome: this suite is about which page a teacher may reach.
vi.mock('../pages/MonthlyReports', () => ({ default: () => <div data-testid="monthly-reports" /> }))
vi.mock('../pages/Dashboard', () => ({ default: () => <div data-testid="dashboard" /> }))
vi.mock('../components/layout/Sidebar', () => ({
  default: ({ grants = [], isTeacher, hasTeam }) => (
    <div data-testid="sidebar" data-teacher={String(!!isTeacher)} data-team={String(!!hasTeam)}>{grants.join(',')}</div>
  ),
}))
vi.mock('../components/layout/StaleDataBanner', () => ({ default: () => null }))
vi.mock('../pages/Exams', () => ({
  default: ({ canUploadResults, email }) => <div data-testid="exams" data-can-upload={String(!!canUploadResults)} data-email={email ?? ''} />,
}))
vi.mock('../components/upload/UploadModal', () => ({ default: () => <div data-testid="upload-modal" /> }))
vi.mock('../pages/Fees', () => ({
  default: ({ staff }) => <div data-testid="fees" data-staff={staff?.name ?? ''} />,
}))
vi.mock('../pages/Teachers/MyTeamPage', () => ({ default: () => <div data-testid="my-team" /> }))
vi.mock('../pages/Teachers', () => ({
  default: ({ email }) => <div data-testid="teachers-page" data-email={email ?? ''} />,
}))

import { TeacherPortal, OnlineAdminPortal } from '../App'

const SESSION = { user: { email: 'asha@lwspune.com' } }

beforeEach(() => {
  state.activePage = 'monthlyReports'
  persistBlob.data = null
  state.staffAccess = null
  state.timetableTeachers = []
  vi.clearAllMocks()
  state.loadStaffAccess.mockImplementation(async () => state.staffAccess)
})

describe('TeacherPortal — Monthly Reports permission', () => {
  it('opens Monthly Reports for a teacher with the reports switch', async () => {
    asTeacher('reports')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('monthly-reports')).toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toHaveTextContent('reports')
  })

  // Without the switch the page is not in the teacher's map at all, so even a
  // stale activePage lands on the Dashboard rather than the reports.
  it('falls back to the Dashboard for a teacher without it', async () => {
    asTeacher('timetable')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('monthly-reports')).not.toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).not.toHaveTextContent('reports')
  })
})

describe('TeacherPortal — Upload exam results permission', () => {
  // The written-tests card on the Exams page lists the tests assigned to this email.
  it('passes the sign-in email to the Exams page', async () => {
    state.activePage = 'exams'
    asTeacher()
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('exams')).toHaveAttribute('data-email', 'asha@lwspune.com')
  })

  it('lets a teacher with the results switch upload on the Exams page', async () => {
    state.activePage = 'exams'
    asTeacher('results')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('exams')).toHaveAttribute('data-can-upload', 'true')
    expect(screen.getByTestId('upload-modal')).toBeInTheDocument()
  })

  // The blob's studentProfiles is a cache; an upload matches names, stamps
  // batches and flags absentees against it, so it needs the live roster.
  it('loads the live student roster for a teacher with the results switch', async () => {
    asTeacher('results')
    state.activePage = 'exams'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('exams')
    expect(state.loadStudentsFromSupabase).toHaveBeenCalledTimes(1)
  })

  it('does not load the roster for a teacher without it', async () => {
    asTeacher('reports')
    state.activePage = 'exams'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('exams')
    expect(state.loadStudentsFromSupabase).not.toHaveBeenCalled()
  })

  it('keeps the Exams page read-only and the wizard unmounted without it', async () => {
    state.activePage = 'exams'
    asTeacher('reports')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('exams')).toHaveAttribute('data-can-upload', 'false')
    expect(screen.queryByTestId('upload-modal')).not.toBeInTheDocument()
  })
})

describe('TeacherPortal — My Page', () => {
  it("opens the teacher's own page with their sign-in email", async () => {
    asTeacher()
    state.activePage = 'myPage'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('teachers-page')).toHaveAttribute('data-email', 'asha@lwspune.com')
  })

  // Superadmin's list of every teacher is not in a teacher's map at all.
  it('never mounts the all-teachers page for a teacher', async () => {
    asTeacher()
    state.activePage = 'teachers'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('teachers-page')).not.toBeInTheDocument()
  })
})

// "Fee collection" (a role or extra on the Staff page) opens the superadmin's Fees page to the
// people who collect fees. The database is the boundary (is_fee_staff()); this
// is whether the page is in their map at all.
describe('TeacherPortal — Fee collection permission', () => {
  const ravi = (...permissions) => {
    state.timetableTeachers = [{ id: 't9', name: 'Ravi Nagpurkar', email: 'asha@lwspune.com' }]
    state.staffAccess = { personId: 'p9', teacherId: 't9', name: 'Ravi Nagpurkar', status: 'active', permissions }
  }

  afterEach(() => window.history.replaceState(null, '', '/'))

  it('opens Fees, with their own name, for a teacher with the switch', async () => {
    state.activePage = 'fees'
    ravi('fees')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('fees')).toHaveAttribute('data-staff', 'Ravi Nagpurkar')
    expect(screen.getByTestId('sidebar')).toHaveTextContent('fees')
  })

  it('keeps Fees out of the map without it', async () => {
    state.activePage = 'fees'
    ravi()
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('fees')).not.toBeInTheDocument()
  })

  it('lands on Fees when opened from the /fees link', async () => {
    window.history.replaceState(null, '', '/fees')
    ravi('fees')
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('fees')
    expect(state.setActivePage).not.toHaveBeenCalledWith('schoolAttendance')
  })

  it('lands on the usual page from the /fees link without the switch', async () => {
    window.history.replaceState(null, '', '/fees')
    ravi()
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
    asTeacher()
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('myPage')
    expect(state.setActivePage).not.toHaveBeenCalledWith('schoolAttendance')
  })

  it('still lands on School attendance from the plain link', async () => {
    asTeacher()
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('schoolAttendance')
    expect(state.setActivePage).not.toHaveBeenCalledWith('myPage')
  })
})

// Staff who do not teach (an accountant, a manager) sign in like a teacher but
// have no teacher record: they see only the pages their permissions open.
describe('TeacherPortal — a staff sign-in with no teacher record', () => {
  const accountant = (...permissions) => {
    state.timetableTeachers = [{ id: 't1', name: 'Asha Bade Mam', email: 'asha@lwspune.com' }]
    state.staffAccess = { personId: 'p5', teacherId: null, name: 'Shreepad Kulkarni', status: 'active', permissions }
  }
  const ACCT = { user: { email: 'accounts@lwspune.com' } }

  it('opens only what their permissions open, under their own name', async () => {
    accountant('fees')
    state.activePage = 'dashboard'
    render(<TeacherPortal session={ACCT} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('fees')).toHaveAttribute('data-staff', 'Shreepad Kulkarni')
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-teacher', 'false')
    expect(state.setActivePage).toHaveBeenCalledWith('fees')
  })

  // Their own in/out times and leave are always theirs (2026-12-21).
  it('lands on their own My Page when they hold nothing yet', async () => {
    accountant()
    state.activePage = 'dashboard'
    render(<TeacherPortal session={ACCT} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('teachers-page')).toHaveAttribute('data-email', 'accounts@lwspune.com')
    expect(screen.queryByTestId('dashboard')).not.toBeInTheDocument()
    expect(state.setActivePage).toHaveBeenCalledWith('myPage')
  })

  it('lands a manager with a team on My Team', async () => {
    accountant()
    state.staffAccess = { ...state.staffAccess, directReports: 1, teamSize: 3 }
    render(<TeacherPortal session={ACCT} onLogout={vi.fn()} />)
    await screen.findByTestId('sidebar')
    expect(state.setActivePage).toHaveBeenCalledWith('myTeam')
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-team', 'true')
  })

  // The database could not answer: a teacher still sees their teacher pages,
  // with no permission, rather than an empty app.
  it('falls back to no permissions, keeping a teacher a teacher, when access cannot be read', async () => {
    state.timetableTeachers = [{ id: 't1', name: 'Asha Bade Mam', email: 'asha@lwspune.com' }]
    state.staffAccess = null
    state.activePage = 'fees'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-teacher', 'true')
    expect(screen.getByTestId('sidebar').textContent).toBe('')
  })
})

// Superadmin opening the same link lands on the Staff page (where it is copied).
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

describe('TeacherPortal — My Team', () => {
  it('opens My Team for a teacher with people reporting to them', async () => {
    asTeacher()
    state.staffAccess = { ...state.staffAccess, directReports: 2, teamSize: 2 }
    state.activePage = 'myTeam'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('my-team')).toBeInTheDocument()
  })

  // Not in the map without a team, so a stale activePage falls back.
  it('never mounts it for someone with no team', async () => {
    asTeacher()
    state.activePage = 'myTeam'
    render(<TeacherPortal session={SESSION} onLogout={vi.fn()} />)
    expect(await screen.findByTestId('dashboard')).toBeInTheDocument()
    expect(screen.queryByTestId('my-team')).not.toBeInTheDocument()
    expect(screen.getByTestId('sidebar')).toHaveAttribute('data-team', 'false')
  })
})
