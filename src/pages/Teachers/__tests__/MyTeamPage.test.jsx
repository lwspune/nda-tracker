import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ModeContext } from '../../../context/ModeContext'

// My Team (2026-12-21): a manager — teacher or not — sees everyone below them,
// decides their DIRECT reports' leave, and sees the rest of the team's leave
// read-only. teacher_leave_decide is the boundary; this page only shows.

const mockStore = {
  staffAccess: { personId: 'm', teacherId: null, name: 'Sumit Kumar', status: 'active', permissions: [], directReports: 1, teamSize: 2, members: [] },
  timetableTeachers: [{ id: 't1', name: 'Navneet Sir', email: 'navneet@lws.in' }],
  timetables: [],
  timetableMappings: [],
  holidays: [],
  loadMyTeam: vi.fn(),
  loadPendingTeacherLeaves: vi.fn(),
  decideTeacherLeave: vi.fn(),
  cancelTeacherLeave: vi.fn(),
  loadTeacherMonth: vi.fn(),
  loadStaffMonth: vi.fn(),
  getSubmissionsForDate: vi.fn(),
}
vi.mock('../../../store/useStore', () => ({ default: selector => selector(mockStore) }))

import MyTeamPage from '../MyTeamPage'

const TODAY = '2026-11-30'
const TEAM = [
  { id: 'pt', name: 'Navneet (register)', designation: 'Maths coordinator', teacherId: 't1', reportsTo: 'm', direct: true, members: [] },
  { id: 'pc', name: 'Probe Clerk', designation: null, teacherId: null, reportsTo: 'pt', direct: false, members: [{ branch: 'APJ', empCode: 'EMP9' }] },
]
const ago = days => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()
const PENDING = [
  { id: 'l1', personId: 'pt', teacherId: 't1', fromDate: '2026-12-01', toDate: '2026-12-02', reason: 'Conference', status: 'pending', appliedAt: ago(1) },
  { id: 'l2', personId: 'pc', teacherId: null, fromDate: '2026-12-03', toDate: '2026-12-03', reason: 'Bank work', status: 'pending', appliedAt: ago(4) },
  { id: 'l3', personId: 'm', teacherId: null, fromDate: '2026-12-04', toDate: '2026-12-04', reason: 'My own', status: 'pending', appliedAt: ago(0) },
]

function renderPage() {
  return render(
    <ModeContext.Provider value="teacher">
      <MyTeamPage today={TODAY} />
    </ModeContext.Provider>,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.loadMyTeam.mockResolvedValue({ ok: true, people: TEAM })
  mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: PENDING })
  mockStore.decideTeacherLeave.mockResolvedValue({ ok: true })
  mockStore.loadTeacherMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [] })
  mockStore.loadStaffMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [] })
  mockStore.getSubmissionsForDate.mockResolvedValue([])
})

describe('My Team', () => {
  it('lists the team, naming a teacher from their teacher record', async () => {
    renderPage()
    const team = await screen.findByRole('region', { name: 'Your team' })
    expect(within(team).getByRole('button', { name: /Navneet Sir/ })).toBeInTheDocument()
    expect(within(team).getByRole('button', { name: /Probe Clerk/ })).toBeInTheDocument()
    expect(screen.getByText(/2 people · 1 reports to you directly/)).toBeInTheDocument()
  })

  it("decides a direct report's leave, then reads the queue again", async () => {
    renderPage()
    const forYou = await screen.findByRole('region', { name: 'Waiting for you' })
    const item = within(forYou).getByText('Conference').closest('li')
    expect(within(item).getByText('Navneet Sir')).toBeInTheDocument()
    fireEvent.click(within(item).getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(mockStore.decideTeacherLeave).toHaveBeenCalledWith('l1', true))
    await waitFor(() => expect(mockStore.loadPendingTeacherLeaves).toHaveBeenCalledTimes(2))
  })

  it("shows the rest of the team's leave read-only, with who it waits on", async () => {
    renderPage()
    const others = await screen.findByRole('region', { name: 'Waiting on others in your team' })
    const item = within(others).getByText('Bank work').closest('li')
    expect(within(item).getByText(/Waiting on Navneet Sir · 4 days/)).toBeInTheDocument()
    expect(within(item).queryByRole('button')).not.toBeInTheDocument()
  })

  it("leaves out the manager's own request", async () => {
    renderPage()
    await screen.findByRole('region', { name: 'Waiting for you' })
    expect(screen.queryByText('My own')).not.toBeInTheDocument()
  })

  it('says when nothing waits for them', async () => {
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [] })
    renderPage()
    expect(await screen.findByText(/Nothing is waiting for you/)).toBeInTheDocument()
  })

  it('reports a failed read', async () => {
    mockStore.loadMyTeam.mockResolvedValue({ ok: false, error: 'Could not load your team: boom' })
    renderPage()
    expect(await screen.findByText(/Could not load your team: boom/)).toBeInTheDocument()
  })
})

describe('My Team — one person', () => {
  it('opens a direct report who teaches, with their lectures and leave to decide', async () => {
    mockStore.loadTeacherMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [PENDING[0]] })
    renderPage()
    const team = await screen.findByRole('region', { name: 'Your team' })
    fireEvent.click(within(team).getByRole('button', { name: /Navneet Sir/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Navneet Sir' })).toBeInTheDocument()
    expect(screen.getByText(/Reports to you/)).toBeInTheDocument()
    await waitFor(() => expect(mockStore.loadTeacherMonth).toHaveBeenCalledWith({ teacherId: 't1', from: '2026-11-01', to: '2026-11-30' }))
    const leave = await screen.findByTestId('leave-l1')
    expect(within(leave).getByRole('button', { name: 'Approve' })).toBeInTheDocument()
  })

  it('opens someone further down read-only, and goes back', async () => {
    mockStore.loadStaffMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [PENDING[1]] })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: /Probe Clerk/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Probe Clerk' })).toBeInTheDocument()
    expect(screen.getByText(/Reports to Navneet Sir/)).toBeInTheDocument()
    await waitFor(() => expect(mockStore.loadStaffMonth).toHaveBeenCalledWith({
      members: [{ branch: 'APJ', empCode: 'EMP9' }], personId: 'pc', from: '2026-11-01', to: '2026-11-30',
    }))
    const leave = await screen.findByTestId('leave-l2')
    expect(within(leave).queryByRole('button')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /My team/ }))
    expect(await screen.findByRole('region', { name: 'Your team' })).toBeInTheDocument()
  })
})
