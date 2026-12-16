import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ModeContext } from '../../../context/ModeContext'

const mockStore = {
  isSuperadmin: false,
  timetables: [],
  timetableMappings: [],
  timetableTeachers: [],
  holidays: [],
  holidaysLoaded: true,
  loadHolidays: vi.fn(),
  loadTeacherMonth: vi.fn(),
  loadPendingTeacherLeaves: vi.fn(),
  applyTeacherLeave: vi.fn(),
  cancelTeacherLeave: vi.fn(),
  decideTeacherLeave: vi.fn(),
  getSubmissionsForDate: vi.fn(),
}

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))

import TeachersPage from '../index'

const TODAY = '2026-11-30' // a Monday

const TEACHERS = [
  { id: 't1', name: 'Vishal Bangar', email: 'vishal@lws.in' },
  { id: 't2', name: 'Pranjali Kate', email: 'pranjali@lws.in' },
]
const MAPPINGS = [
  { id: 'm1', subject: 'Maths', teacherId: 't1' },
  { id: 'm2', subject: 'Physics', teacherId: 't2' },
]
const TIMETABLES = [{
  id: 'tt1', branch: 'LWS Pune', batchName: '12th_A',
  timeSlots: [
    { id: 's1', startTime: '9:00 AM', endTime: '10:00 AM' },
    { id: 's2', startTime: '10:00 AM', endTime: '11:00 AM' },
  ],
  grid: {
    s1: { Monday: { type: 'class', mappingId: 'm1' } },
    s2: { Monday: { type: 'class', mappingId: 'm2' } },
  },
}]

const MONTH = {
  ok: true,
  attendance: [
    { date: '2026-11-30', branch: 'LWS Pune', inTime: '10:37', outTime: '17:25', punches: ['10:37', '17:25'] },
    { date: '2026-11-25', branch: 'LWS Pune', inTime: '10:41', outTime: null, punches: ['10:41'] },
  ],
  pulls: [{ branch: 'LWS Pune', fromDate: '2026-11-01', toDate: '2026-11-27', pulledAt: '2026-11-28T04:00:00Z' },
          { branch: 'LWS Pune', fromDate: '2026-11-30', toDate: '2026-11-30', pulledAt: '2026-11-30T13:00:00Z' }],
  leaves: [
    { id: 'l1', teacherId: 't1', fromDate: '2026-11-10', toDate: '2026-11-10', reason: 'Fever', status: 'approved' },
    { id: 'l2', teacherId: 't1', fromDate: '2026-12-01', toDate: '2026-12-02', reason: 'Family function', status: 'pending' },
  ],
}

function renderAs(mode, props = {}) {
  return render(
    <ModeContext.Provider value={mode}>
      <TeachersPage today={TODAY} {...props} />
    </ModeContext.Provider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.isSuperadmin = false
  mockStore.timetables = TIMETABLES
  mockStore.timetableMappings = MAPPINGS
  mockStore.timetableTeachers = TEACHERS
  mockStore.loadTeacherMonth.mockResolvedValue(MONTH)
  mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [] })
  mockStore.applyTeacherLeave.mockResolvedValue({ ok: true, id: 'new' })
  mockStore.cancelTeacherLeave.mockResolvedValue({ ok: true })
  mockStore.decideTeacherLeave.mockResolvedValue({ ok: true })
  mockStore.getSubmissionsForDate.mockResolvedValue([])
})

describe('who sees what', () => {
  it('lists every teacher for superadmin, with their pending leave', async () => {
    mockStore.isSuperadmin = true
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [{ id: 'l2', teacherId: 't1', status: 'pending' }] })
    renderAs('admin')
    const vishal = await screen.findByRole('button', { name: /Vishal Bangar/ })
    expect(screen.getByRole('button', { name: /Pranjali Kate/ })).toBeInTheDocument()
    await waitFor(() => expect(within(vishal).getByText(/1 leave request/)).toBeInTheDocument())
  })

  it('opens a teacher and goes back to the list', async () => {
    mockStore.isSuperadmin = true
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Pranjali Kate/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Pranjali Kate' })).toBeInTheDocument()
    expect(mockStore.loadTeacherMonth).toHaveBeenCalledWith({ teacherId: 't2', from: '2026-11-01', to: '2026-11-30' })
    fireEvent.click(screen.getByRole('button', { name: /All teachers/ }))
    expect(await screen.findByRole('button', { name: /Vishal Bangar/ })).toBeInTheDocument()
  })

  it('shows a plain admin nothing', () => {
    renderAs('admin')
    expect(screen.getByText(/only for superadmin/i)).toBeInTheDocument()
    expect(screen.queryByText('Vishal Bangar')).not.toBeInTheDocument()
    expect(mockStore.loadPendingTeacherLeaves).not.toHaveBeenCalled()
  })

  it('shows a teacher only their own page', async () => {
    renderAs('teacher', { email: ' VISHAL@lws.in ' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })).toBeInTheDocument()
    expect(screen.queryByText('Pranjali Kate')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /All teachers/ })).not.toBeInTheDocument()
    expect(mockStore.loadTeacherMonth).toHaveBeenCalledWith({ teacherId: 't1', from: '2026-11-01', to: '2026-11-30' })
    expect(mockStore.loadPendingTeacherLeaves).not.toHaveBeenCalled()
  })

  it('tells a teacher whose sign-in matches no record, and loads nothing', () => {
    renderAs('teacher', { email: 'stranger@lws.in' })
    expect(screen.getByText(/not linked to a teacher record/i)).toBeInTheDocument()
    expect(mockStore.loadTeacherMonth).not.toHaveBeenCalled()
  })
})

describe('daily attendance', () => {
  it('shows in and out, in-only, leave, no punch and not pulled', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const row = async date => within(await screen.findByTestId(`day-${date}`))

    expect((await row('2026-11-30')).getByText('10:37 AM')).toBeInTheDocument()
    expect((await row('2026-11-30')).getByText('5:25 PM')).toBeInTheDocument()
    expect((await row('2026-11-25')).getByText(/Not punched out/)).toBeInTheDocument()
    expect((await row('2026-11-10')).getByText(/On leave/)).toBeInTheDocument()
    expect((await row('2026-11-26')).getByText(/No punch/)).toBeInTheDocument()
    expect((await row('2026-11-28')).getByText(/Not pulled yet/)).toBeInTheDocument()
    expect((await row('2026-11-29')).getByText(/Sunday/)).toBeInTheDocument()
    expect(screen.getByText(/Last pulled from EIS/)).toBeInTheDocument()
  })

  it('shows the hours between in and out, and the month total', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const row = async date => within(await screen.findByTestId(`day-${date}`))

    expect(await screen.findByRole('columnheader', { name: 'Hours' })).toBeInTheDocument()
    expect((await row('2026-11-30')).getByText('6h 48m')).toBeInTheDocument()
    expect((await row('2026-11-25')).getByLabelText('No hours: not punched out')).toBeInTheDocument()
    expect(screen.getByText(/6h 48m worked/)).toBeInTheDocument()
  })

  it('moves between months', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    fireEvent.click(await screen.findByRole('button', { name: /Previous month/ }))
    await waitFor(() => expect(mockStore.loadTeacherMonth)
      .toHaveBeenLastCalledWith({ teacherId: 't1', from: '2026-10-01', to: '2026-10-31' }))
    expect(screen.getByRole('button', { name: /Next month/ })).toBeEnabled()
  })

  it('does not go past the current month', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    expect(await screen.findByRole('button', { name: /Next month/ })).toBeDisabled()
  })

  it('reports a failed read instead of showing an empty month', async () => {
    mockStore.loadTeacherMonth.mockResolvedValue({ ok: false, error: 'Could not load attendance: boom' })
    renderAs('teacher', { email: 'vishal@lws.in' })
    expect(await screen.findByText(/Could not load attendance: boom/)).toBeInTheDocument()
    expect(screen.queryByText(/No punch/)).not.toBeInTheDocument()
  })
})

describe('leave', () => {
  it('lets a teacher apply', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/First day/), { target: { value: '2026-12-07' } })
    fireEvent.change(within(dialog).getByLabelText(/Last day/), { target: { value: '2026-12-08' } })
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Wedding in family' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Send request/ }))
    await waitFor(() => expect(mockStore.applyTeacherLeave)
      .toHaveBeenCalledWith({ fromDate: '2026-12-07', toDate: '2026-12-08', reason: 'Wedding in family' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(mockStore.loadTeacherMonth).toHaveBeenCalledTimes(2)
  })

  it('checks the form before sending', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/First day/), { target: { value: '2026-12-07' } })
    fireEvent.change(within(dialog).getByLabelText(/Last day/), { target: { value: '2026-12-07' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Send request/ }))
    expect(await within(dialog).findByText(/Give a reason/)).toBeInTheDocument()
    expect(mockStore.applyTeacherLeave).not.toHaveBeenCalled()
  })

  it('shows what the database refused', async () => {
    mockStore.applyTeacherLeave.mockResolvedValue({ ok: false, error: 'This overlaps leave you have already applied for.' })
    renderAs('teacher', { email: 'vishal@lws.in' })
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/First day/), { target: { value: '2026-12-01' } })
    fireEvent.change(within(dialog).getByLabelText(/Last day/), { target: { value: '2026-12-01' } })
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Again' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Send request/ }))
    expect(await within(dialog).findByText(/overlaps leave/)).toBeInTheDocument()
  })

  it('lets a teacher withdraw a pending request, not decide it', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const pending = await screen.findByTestId('leave-l2')
    expect(within(pending).queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument()
    fireEvent.click(within(pending).getByRole('button', { name: /Withdraw/ }))
    await waitFor(() => expect(mockStore.cancelTeacherLeave).toHaveBeenCalledWith('l2'))
    expect(within(await screen.findByTestId('leave-l1')).queryByRole('button', { name: /Withdraw/ })).not.toBeInTheDocument()
  })

  it('lets superadmin approve or reject, not apply', async () => {
    mockStore.isSuperadmin = true
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Vishal Bangar/ }))
    const pending = await screen.findByTestId('leave-l2')
    expect(screen.queryByRole('button', { name: /Apply for leave/ })).not.toBeInTheDocument()
    fireEvent.click(within(pending).getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(mockStore.decideTeacherLeave).toHaveBeenCalledWith('l2', true))
    fireEvent.click(within(pending).getByRole('button', { name: /Reject/ }))
    await waitFor(() => expect(mockStore.decideTeacherLeave).toHaveBeenCalledWith('l2', false))
  })
})

describe('daily lectures', () => {
  it("lists the teacher's own periods for the day with whether each was filed", async () => {
    mockStore.getSubmissionsForDate.mockResolvedValue([
      { slot_id: 's1', batch_name: '12th_A', teacher_id: 't1', subject: 'Maths', absent_count: 2 },
      { slot_id: 'adhoc_1', batch_name: '12th_A', teacher_id: 't1', subject: 'Maths', absent_count: 0 },
      { slot_id: 'adhoc_2', batch_name: '12th_A', teacher_id: 't2', subject: 'Physics', absent_count: 0 },
    ])
    renderAs('teacher', { email: 'vishal@lws.in' })
    const section = within(await screen.findByRole('region', { name: /Daily lectures/ }))
    await waitFor(() => expect(mockStore.getSubmissionsForDate).toHaveBeenCalledWith(TODAY))
    const items = await section.findAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(within(items[0]).getByText(/9:00 AM – 10:00 AM/)).toBeInTheDocument()
    expect(within(items[0]).getByText(/Filed · 2 absent/)).toBeInTheDocument()
    expect(within(items[1]).getByText(/Extra class/)).toBeInTheDocument()
    expect(section.queryByText(/Physics/)).not.toBeInTheDocument()
  })

  it('says when there are no periods that day', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const section = within(await screen.findByRole('region', { name: /Daily lectures/ }))
    fireEvent.change(section.getByLabelText(/Day/), { target: { value: '2026-11-29' } })
    expect(await section.findByText(/No periods/)).toBeInTheDocument()
  })

  it('marks an unfiled period', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const section = within(await screen.findByRole('region', { name: /Daily lectures/ }))
    expect(await section.findByText(/Not filed/)).toBeInTheDocument()
  })
})
