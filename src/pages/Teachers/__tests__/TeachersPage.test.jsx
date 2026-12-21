import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
  loadStaffList: vi.fn(),
  loadStaffMonth: vi.fn(),
  loadPendingTeacherLeaves: vi.fn(),
  applyTeacherLeave: vi.fn(),
  cancelTeacherLeave: vi.fn(),
  decideTeacherLeave: vi.fn(),
  getSubmissionsForDate: vi.fn(),
  // The superadmin's list comes from the staff register (2026-12-21).
  loadStaffRegister: vi.fn(),
  loadStaffRoles: vi.fn(),
  // What the database says the sign-in is (my_staff_access). Set per test.
  staffAccess: null,
}

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))
vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'tok' } } })) } },
}))
vi.mock('../../TeacherFeedback', () => ({ default: () => null }))

// One register row per teacher; the 'other staff' tests add their own.
const person = (id, name, extra = {}) => ({
  id, name, designation: null, teacherId: null, reportsTo: null, status: 'active',
  roleId: null, extraPermissions: [], loginEmail: null, ...extra,
})
const TEACHER_PEOPLE = [person('pv', 'Vishal Bangar', { teacherId: 't1' }), person('pp', 'Pranjali Kate', { teacherId: 't2' })]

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
  mockStore.staffAccess = null
  mockStore.timetables = TIMETABLES
  mockStore.timetableMappings = MAPPINGS
  mockStore.timetableTeachers = TEACHERS
  mockStore.loadTeacherMonth.mockResolvedValue(MONTH)
  mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [] })
  mockStore.applyTeacherLeave.mockResolvedValue({ ok: true, id: 'new' })
  mockStore.cancelTeacherLeave.mockResolvedValue({ ok: true })
  mockStore.decideTeacherLeave.mockResolvedValue({ ok: true })
  mockStore.getSubmissionsForDate.mockResolvedValue([])
  mockStore.holidays = []
  mockStore.loadStaffList.mockResolvedValue({ ok: true, staff: [] })
  mockStore.loadStaffMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [] })
  mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: TEACHER_PEOPLE, staff: [] })
  mockStore.loadStaffRoles.mockResolvedValue({ ok: true, roles: [] })
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: true, emails: [] }) })))
})
afterEach(() => vi.unstubAllGlobals())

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
    fireEvent.click(screen.getByRole('button', { name: /All staff/ }))
    expect(await screen.findByRole('button', { name: /Vishal Bangar/ })).toBeInTheDocument()
  })

  it('shows a plain admin nothing', () => {
    renderAs('admin')
    expect(screen.getByText(/only for superadmin/i)).toBeInTheDocument()
    expect(screen.queryByText('Vishal Bangar')).not.toBeInTheDocument()
    expect(mockStore.loadPendingTeacherLeaves).not.toHaveBeenCalled()
    expect(mockStore.loadStaffRegister).not.toHaveBeenCalled()
  })

  it('shows a teacher only their own page', async () => {
    renderAs('teacher', { email: ' VISHAL@lws.in ' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })).toBeInTheDocument()
    expect(screen.queryByText('Pranjali Kate')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /All staff/ })).not.toBeInTheDocument()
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

describe('other staff', () => {
  const STAFF = [
    { branch: 'APJ', empCode: 'EMP9', name: 'Ravi Kumar', role: 'Operator' },
    { branch: 'LWS Pune', empCode: 'EMP40', name: 'Asha Rao', role: 'Marketing' },
    { branch: 'APJ', empCode: 'EMP17', name: 'Ms. Monika Negi', role: 'Marketing' },
    { branch: 'LWS Pune', empCode: 'EMP36', name: 'Ms. Monika Negi', role: 'Marketing' },
  ]
  const STAFF_MONTH = {
    ok: true,
    attendance: [{ date: '2026-11-30', branch: 'LWS Pune', inTime: '09:58', outTime: '18:02', punches: ['09:58', '18:02'] }],
    pulls: [{ branch: 'LWS Pune', fromDate: '2026-11-01', toDate: '2026-11-30', pulledAt: '2026-11-30T13:00:00Z' }],
    leaves: [],
  }
  // In the register: Monika is one person on both branches.
  const IN_REGISTER = STAFF.map(s => ({ ...s, personId: { 'Ravi Kumar': 'pr', 'Asha Rao': 'pa', 'Ms. Monika Negi': 'pm' }[s.name] }))
  const STAFF_PEOPLE = [person('pr', 'Ravi Kumar'), person('pa', 'Asha Rao'), person('pm', 'Ms. Monika Negi')]
  beforeEach(() => {
    mockStore.isSuperadmin = true
    mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: [...TEACHER_PEOPLE, ...STAFF_PEOPLE], staff: IN_REGISTER })
    mockStore.loadStaffMonth.mockResolvedValue(STAFF_MONTH)
  })

  it('lists staff who are not teachers under the teachers, with role and branch', async () => {
    renderAs('admin')
    const section = await screen.findByRole('region', { name: /other staff/i })
    const asha = within(section).getByRole('button', { name: /Asha Rao/ })
    expect(asha).toHaveTextContent(/Marketing · LWS Pune/)
    expect(within(section).getByRole('button', { name: /Ravi Kumar/ })).toHaveTextContent(/Operator · APJ/)
    expect(screen.getByRole('button', { name: /Vishal Bangar/ })).toBeInTheDocument()
  })

  // Owner, 2026-12-19: someone on EIS at both branches is one person.
  it('lists someone on both branches once, naming both branches', async () => {
    renderAs('admin')
    const section = await screen.findByRole('region', { name: /other staff/i })
    const monika = within(section).getAllByRole('button', { name: /Monika Negi/ })
    expect(monika).toHaveLength(1)
    expect(monika[0]).toHaveTextContent(/Marketing · APJ, LWS Pune/)
    expect(await screen.findByText(/3 other staff/)).toBeInTheDocument()
  })

  it("opens one month for someone on both branches, read under each branch's code", async () => {
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Monika Negi/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Ms. Monika Negi' })).toBeInTheDocument()
    expect(screen.getByText(/Marketing · APJ EMP17 · LWS Pune EMP36/)).toBeInTheDocument()
    expect(mockStore.loadStaffMonth).toHaveBeenCalledWith({
      members: [{ branch: 'APJ', empCode: 'EMP17' }, { branch: 'LWS Pune', empCode: 'EMP36' }],
      personId: 'pm', from: '2026-11-01', to: '2026-11-30',
    })
  })

  it("opens a staff member's daily attendance, with no leave or lectures, and goes back", async () => {
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Asha Rao/ }))
    expect(await screen.findByRole('heading', { level: 1, name: 'Asha Rao' })).toBeInTheDocument()
    expect(screen.getByText(/Marketing · LWS Pune EMP40/)).toBeInTheDocument()
    expect(mockStore.loadStaffMonth).toHaveBeenCalledWith({ members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], personId: 'pa', from: '2026-11-01', to: '2026-11-30' })
    const day = within(await screen.findByTestId('day-2026-11-30'))
    expect(day.getByText('9:58 AM')).toBeInTheDocument()
    expect(day.getByText('6:02 PM')).toBeInTheDocument()
    expect(within(screen.getByTestId('day-2026-11-26')).getByText(/No punch/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /apply for leave/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/daily lectures/i)).not.toBeInTheDocument()
    expect(mockStore.loadTeacherMonth).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /All staff/ }))
    expect(await screen.findByRole('button', { name: /Asha Rao/ })).toBeInTheDocument()
  })

  it("counts a branch-wide holiday as the staff member's day off, not a batch's holiday", async () => {
    mockStore.holidays = [
      { id: 'h1', name: 'Branch closed', branch: 'LWS Pune', fromDate: '2026-11-26', toDate: '2026-11-26', batchNames: [] },
      { id: 'h2', name: '12th exam leave', branch: 'LWS Pune', fromDate: '2026-11-27', toDate: '2026-11-27', batchNames: ['12th_A'] },
    ]
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Asha Rao/ }))
    expect(within(await screen.findByTestId('day-2026-11-26')).getByText('Branch closed')).toBeInTheDocument()
    expect(within(screen.getByTestId('day-2026-11-27')).getByText(/No punch/)).toBeInTheDocument()
  })

  it('shows no Other staff section when the register holds only teachers', async () => {
    mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: TEACHER_PEOPLE, staff: [] })
    renderAs('admin')
    await screen.findByRole('button', { name: /Vishal Bangar/ })
    expect(screen.queryByRole('region', { name: /other staff/i })).not.toBeInTheDocument()
  })

  it('never loads staff for a teacher', async () => {
    mockStore.isSuperadmin = false
    renderAs('teacher', { email: 'vishal@lws.in' })
    await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })
    expect(mockStore.loadStaffRegister).not.toHaveBeenCalled()
  })
})

// The link superadmin copies and shares with teachers.
describe('teacher link', () => {
  it('shows superadmin the /my-page link to copy', async () => {
    mockStore.isSuperadmin = true
    renderAs('admin')
    await screen.findByRole('button', { name: /Vishal Bangar/ })
    expect(screen.getByText(`${window.location.origin}/my-page`)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /copy/i })).toBeInTheDocument()
  })

  it('does not show it to a teacher', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })
    expect(screen.queryByText(/\/my-page/)).not.toBeInTheDocument()
  })

  it('does not show it on a teacher opened from the list', async () => {
    mockStore.isSuperadmin = true
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Pranjali Kate/ }))
    await screen.findByRole('heading', { level: 1, name: 'Pranjali Kate' })
    expect(screen.queryByText(/\/my-page/)).not.toBeInTheDocument()
  })
})

// Owner, 2026-12-21: the day's lectures first, then the month's attendance; and
// Apply for leave beside the name rather than inside the attendance box.
describe('page layout', () => {
  it('puts Daily lectures above Daily attendance', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const lectures = await screen.findByRole('region', { name: /Daily lectures/ })
    const attendance = screen.getByRole('region', { name: /Daily attendance/ })
    expect(lectures.compareDocumentPosition(attendance) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('puts Apply for leave in the heading beside the name, not in the attendance box', async () => {
    renderAs('teacher', { email: 'vishal@lws.in' })
    const heading = await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })
    const apply = screen.getByRole('button', { name: /Apply for leave/ })
    const attendance = screen.getByRole('region', { name: /Daily attendance/ })
    expect(within(attendance).queryByRole('button', { name: /Apply for leave/ })).not.toBeInTheDocument()
    expect(heading.parentElement.parentElement).toContainElement(apply)
  })

  it("shows superadmin the back button and no Apply on a teacher's page", async () => {
    mockStore.isSuperadmin = true
    renderAs('admin')
    fireEvent.click(await screen.findByRole('button', { name: /Vishal Bangar/ }))
    await screen.findByRole('heading', { level: 1, name: 'Vishal Bangar' })
    expect(screen.getByRole('button', { name: /All staff/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Apply for leave/ })).not.toBeInTheDocument()
  })
})

// Staff who do not teach have My Page too (2026-12-21): their own EIS in/out
// times and their leave, with Apply for leave. No lectures.
describe('My Page for staff who do not teach', () => {
  const ASHA = { personId: 'pa', teacherId: null, name: 'Asha Rao', status: 'active', permissions: [],
    directReports: 0, teamSize: 0, members: [{ branch: 'LWS Pune', empCode: 'EMP40' }] }

  it('shows their own month under their EIS code, with their leave', async () => {
    mockStore.staffAccess = ASHA
    renderAs('teacher', { email: 'asha@lws.in' })
    expect(await screen.findByRole('heading', { level: 1, name: 'Asha Rao' })).toBeInTheDocument()
    await waitFor(() => expect(mockStore.loadStaffMonth).toHaveBeenCalledWith({
      members: [{ branch: 'LWS Pune', empCode: 'EMP40' }], personId: 'pa', from: '2026-11-01', to: '2026-11-30',
    }))
    expect(screen.queryByText(/not linked to a teacher record/i)).not.toBeInTheDocument()
    expect(mockStore.loadTeacherMonth).not.toHaveBeenCalled()
  })

  it('lets them apply for leave and reads the month again', async () => {
    mockStore.staffAccess = ASHA
    renderAs('teacher', { email: 'asha@lws.in' })
    fireEvent.click(await screen.findByRole('button', { name: /Apply for leave/ }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.change(within(dialog).getByLabelText(/First day/), { target: { value: '2026-12-07' } })
    fireEvent.change(within(dialog).getByLabelText(/Last day/), { target: { value: '2026-12-07' } })
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: 'Bank work' } })
    fireEvent.click(within(dialog).getByRole('button', { name: /Send request/ }))
    await waitFor(() => expect(mockStore.applyTeacherLeave)
      .toHaveBeenCalledWith({ fromDate: '2026-12-07', toDate: '2026-12-07', reason: 'Bank work' }))
    await waitFor(() => expect(mockStore.loadStaffMonth).toHaveBeenCalledTimes(2))
  })

  it('still shows their leave when they have no EIS code', async () => {
    mockStore.staffAccess = { ...ASHA, members: [] }
    renderAs('teacher', { email: 'asha@lws.in' })
    await waitFor(() => expect(mockStore.loadStaffMonth).toHaveBeenCalledWith(expect.objectContaining({ members: [], personId: 'pa' })))
  })
})
