import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { ModeContext } from '../../../context/ModeContext'

// The Staff page (superadmin, 2026-12-21): People · Org chart · Roles · Leave ·
// Feedback, and a page per person with their access, login and records. It
// replaces Settings → Teachers and Settings → Staff.

const mockStore = {
  isSuperadmin: true,
  timetables: [],
  timetableMappings: [],
  examSchedules: [],
  timetableTeachers: [],
  holidays: [],
  holidaysLoaded: true,
  loadHolidays: vi.fn(),
  loadTeacherMonth: vi.fn(),
  loadStaffMonth: vi.fn(),
  loadPendingTeacherLeaves: vi.fn(),
  decideTeacherLeave: vi.fn(),
  getSubmissionsForDate: vi.fn(),
  loadStaffRegister: vi.fn(),
  loadStaffRoles: vi.fn(),
  addStaffPerson: vi.fn(),
  addTeacher: vi.fn(),
  updateStaffPerson: vi.fn(),
  setStaffPersonAccess: vi.fn(),
  saveStaffRole: vi.fn(),
  deleteStaffRole: vi.fn(),
  updateTimetableTeacher: vi.fn(),
  deleteTimetableTeacher: vi.fn(),
}
vi.mock('../../../store/useStore', () => ({ default: selector => selector(mockStore) }))
vi.mock('../../../lib/supabase', () => ({
  supabase: { auth: { getSession: vi.fn(async () => ({ data: { session: { access_token: 'tok' } } })) } },
}))
vi.mock('../../TeacherFeedback', () => ({ default: () => <div data-testid="feedback-page" /> }))

import TeachersPage from '../index'

const TODAY = '2026-11-30'
const P = (id, name, extra = {}) => ({
  id, name, designation: null, teacherId: null, reportsTo: null, status: 'active',
  roleId: null, extraPermissions: [], loginEmail: null, ...extra,
})
const TEACHERS = [
  { id: 't1', name: 'Vishal Bangar', email: 'vishal@lws.in', mobile: '' },
  { id: 't2', name: 'Pranjali Kate', email: 'pranjali@lws.in', mobile: '' },
]
const PEOPLE = [
  P('boss', 'Sumit Kumar', { designation: 'Branch manager', roleId: 'office' }),
  P('pv', 'Old Vishal', { teacherId: 't1', reportsTo: 'boss', roleId: 'teacher', extraPermissions: ['hostel'] }),
  P('pk', 'Pranjali', { teacherId: 't2', reportsTo: 'pv', roleId: 'teacher' }),
  P('acct', 'Shreepad Kulkarni', { roleId: 'accountant' }),
  P('gone', 'Former Clerk', { status: 'left' }),
]
const STAFF = [
  { branch: 'LWS Pune', empCode: 'EMP2', name: 'Mr. Sumit Kumar', role: 'Manager', personId: 'boss' },
  { branch: 'APJ', empCode: 'EMP9', name: 'Shreepad Kulkarni', role: 'Accountant', personId: 'acct' },
]
const ROLES = [
  { id: 'accountant', name: 'Accountant', permissions: ['fees'] },
  { id: 'office', name: 'Office', permissions: ['reports', 'attendanceLogs'] },
  { id: 'teacher', name: 'Teacher', permissions: [] },
]

let fetchMock
function apiAnswer(map) {
  fetchMock.mockImplementation(async (_url, init) => {
    const body = JSON.parse(init.body)
    const out = typeof map === 'function' ? map(body) : (map[body.action] ?? { ok: true })
    return { json: async () => out }
  })
}
const apiCalls = () => fetchMock.mock.calls.map(c => JSON.parse(c[1].body))

function renderPage() {
  return render(
    <ModeContext.Provider value="admin">
      <TeachersPage today={TODAY} />
    </ModeContext.Provider>,
  )
}
const tab = name => screen.getByRole('tab', { name })
async function openPerson(name) {
  renderPage()
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(name) }))
  return screen.findByRole('heading', { level: 1, name })
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.isSuperadmin = true
  mockStore.timetableTeachers = TEACHERS
  mockStore.timetableMappings = [{ id: 'm1', teacherId: 't1' }]
  mockStore.examSchedules = []
  mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: PEOPLE, staff: STAFF })
  mockStore.loadStaffRoles.mockResolvedValue({ ok: true, roles: ROLES })
  mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [] })
  mockStore.loadTeacherMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [] })
  mockStore.loadStaffMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [] })
  mockStore.getSubmissionsForDate.mockResolvedValue([])
  mockStore.updateStaffPerson.mockResolvedValue({ ok: true })
  mockStore.setStaffPersonAccess.mockResolvedValue({ ok: true })
  mockStore.saveStaffRole.mockResolvedValue({ ok: true })
  mockStore.deleteStaffRole.mockResolvedValue({ ok: true })
  mockStore.addStaffPerson.mockResolvedValue({ ok: true, id: 'new' })
  mockStore.addTeacher.mockResolvedValue({ ok: true, teacherId: 't9', personId: 'p9' })
  mockStore.decideTeacherLeave.mockResolvedValue({ ok: true })
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
  apiAnswer({ list: { ok: true, emails: ['vishal@lws.in'] } })
})
afterEach(() => vi.unstubAllGlobals())

describe('Staff page — layout', () => {
  it('has five tabs and opens on People', async () => {
    renderPage()
    expect(screen.getByRole('heading', { level: 1, name: 'Staff' })).toBeInTheDocument()
    for (const name of ['People', 'Org chart', 'Roles', 'Leave', 'Feedback']) expect(tab(name)).toBeInTheDocument()
    expect(tab('People')).toHaveAttribute('aria-selected', 'true')
  })

  it('lists teachers and other staff from the register, with role and pending leave', async () => {
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [{ id: 'l1', teacherId: 't2', fromDate: '2026-12-01', toDate: '2026-12-01', reason: 'x', status: 'pending' }] })
    renderPage()
    const teachers = await screen.findByRole('region', { name: 'Teachers' })
    const pk = within(teachers).getByRole('button', { name: /Pranjali Kate/ })
    await waitFor(() => expect(within(pk).getByText(/1 leave request/)).toBeInTheDocument())
    const others = screen.getByRole('region', { name: 'Other staff' })
    expect(within(others).getByRole('button', { name: /Shreepad Kulkarni/ })).toHaveTextContent('Accountant')
    expect(screen.queryByText('Former Clerk')).not.toBeInTheDocument()
  })

  it('mounts the feedback page on its tab', async () => {
    renderPage()
    fireEvent.click(tab('Feedback'))
    expect(await screen.findByTestId('feedback-page')).toBeInTheDocument()
  })

  it('shows a plain admin nothing and reads nothing', () => {
    mockStore.isSuperadmin = false
    renderPage()
    expect(screen.getByText(/only for superadmin/i)).toBeInTheDocument()
    expect(mockStore.loadStaffRegister).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('says the register could not load instead of showing it empty', async () => {
    mockStore.loadStaffRegister.mockResolvedValue({ ok: false, error: 'Could not load the staff register: boom' })
    renderPage()
    expect(await screen.findByText(/boom/)).toBeInTheDocument()
  })
})

describe('Staff page — People: adding', () => {
  it('adds a teacher (record + register) with no login', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'Teachers' })
    fireEvent.change(screen.getByLabelText('New teacher name'), { target: { value: 'Neha Joshi' } })
    fireEvent.change(screen.getByLabelText('New teacher email'), { target: { value: 'neha@lws.in' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add teacher' }))
    await waitFor(() => expect(mockStore.addTeacher).toHaveBeenCalledWith({ name: 'Neha Joshi', email: 'neha@lws.in' }))
    expect(apiCalls().some(c => c.action === 'create')).toBe(false)
  })

  it('adds a teacher and their login when asked', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'Teachers' })
    fireEvent.change(screen.getByLabelText('New teacher name'), { target: { value: 'Neha Joshi' } })
    fireEvent.change(screen.getByLabelText('New teacher email'), { target: { value: 'neha@lws.in' } })
    fireEvent.click(screen.getByLabelText(/also create a login/i))
    fireEvent.change(screen.getByLabelText('Password for the new login'), { target: { value: 'pw12345678' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add teacher' }))
    await waitFor(() => expect(apiCalls()).toContainEqual({ action: 'create', email: 'neha@lws.in', password: 'pw12345678', name: 'Neha Joshi' }))
  })

  it('says what went wrong when the register refused the new teacher', async () => {
    mockStore.addTeacher.mockResolvedValue({ ok: false, teacherId: 't9', error: 'Neha is saved as a teacher but is Not in the register yet.' })
    renderPage()
    await screen.findByRole('region', { name: 'Teachers' })
    fireEvent.change(screen.getByLabelText('New teacher name'), { target: { value: 'Neha' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add teacher' }))
    expect(await screen.findByText(/Not in the register yet/)).toBeInTheDocument()
  })

  it('adds everyone missing from the register in one go', async () => {
    mockStore.timetableTeachers = [...TEACHERS, { id: 't3', name: 'New Teacher' }]
    mockStore.loadStaffRegister.mockResolvedValue({
      ok: true, people: PEOPLE,
      staff: [...STAFF, { branch: 'APJ', empCode: 'EMP17', name: 'Monika Negi', role: 'Marketing', personId: null }],
    })
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: 'Add all 2' }))
    await waitFor(() => expect(mockStore.addStaffPerson).toHaveBeenCalledTimes(2))
    expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'New Teacher', teacherId: 't3' })
    expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'Monika Negi', eis: [{ branch: 'APJ', empCode: 'EMP17' }] })
  })

  it('adds a person who is in no system, by name', async () => {
    renderPage()
    await screen.findByRole('region', { name: 'Teachers' })
    fireEvent.change(screen.getByLabelText('Name of the person to add'), { target: { value: 'The Director' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add person' }))
    await waitFor(() => expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'The Director' }))
  })
})

describe('Staff page — Org chart', () => {
  function rowFor(name) {
    return screen.getByText(name, { selector: '[data-person-name]' }).closest('li')
  }

  it('shows people under their manager and saves a new manager at once', async () => {
    renderPage()
    fireEvent.click(tab('Org chart'))
    const boss = await waitFor(() => rowFor('Sumit Kumar'))
    const vishal = within(boss).getByText('Vishal Bangar', { selector: '[data-person-name]' }).closest('li')
    expect(within(vishal).getByText('Pranjali Kate', { selector: '[data-person-name]' })).toBeInTheDocument()
    fireEvent.change(within(rowFor('Pranjali Kate')).getByLabelText('Who Pranjali Kate reports to'), { target: { value: 'boss' } })
    await waitFor(() => expect(mockStore.updateStaffPerson).toHaveBeenCalledWith({
      id: 'pk', name: 'Pranjali', designation: null, reportsTo: 'boss', status: 'active',
    }))
  })

  it('never offers the person themselves or anyone below them', async () => {
    renderPage()
    fireEvent.click(tab('Org chart'))
    const select = within(await waitFor(() => rowFor('Vishal Bangar'))).getByLabelText('Who Vishal Bangar reports to')
    const offered = [...select.options].map(o => o.textContent)
    expect(offered).toContain('Sumit Kumar')
    expect(offered).not.toContain('Vishal Bangar')
    expect(offered).not.toContain('Pranjali Kate')
    expect(offered).not.toContain('Former Clerk')
  })

  it('shows the database refusal beside the person', async () => {
    mockStore.updateStaffPerson.mockResolvedValue({ ok: false, error: 'That would make a loop.' })
    renderPage()
    fireEvent.click(tab('Org chart'))
    const pk = await waitFor(() => rowFor('Pranjali Kate'))
    fireEvent.change(within(pk).getByLabelText('Who Pranjali Kate reports to'), { target: { value: '' } })
    expect(await within(pk).findByText('That would make a loop.')).toBeInTheDocument()
  })

  it('hides people who have left until asked', async () => {
    renderPage()
    fireEvent.click(tab('Org chart'))
    await waitFor(() => rowFor('Sumit Kumar'))
    expect(screen.queryByText('Former Clerk')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/show people who have left \(1\)/i))
    expect(within(rowFor('Former Clerk')).getByText('Left')).toBeInTheDocument()
  })
})

describe('Staff page — Roles', () => {
  it('lists each role with its permissions and how many hold it', async () => {
    renderPage()
    fireEvent.click(tab('Roles'))
    const acct = await screen.findByRole('group', { name: 'Accountant' })
    expect(within(acct).getByLabelText('Fee collection')).toBeChecked()
    expect(within(acct).getByLabelText('Monthly reports')).not.toBeChecked()
    expect(within(acct).getByText(/1 person/)).toBeInTheDocument()
  })

  it('saves a changed role', async () => {
    renderPage()
    fireEvent.click(tab('Roles'))
    const office = await screen.findByRole('group', { name: 'Office' })
    fireEvent.click(within(office).getByLabelText('Upload exam results'))
    fireEvent.click(within(office).getByRole('button', { name: 'Save Office' }))
    await waitFor(() => expect(mockStore.saveStaffRole).toHaveBeenCalledWith({
      id: 'office', name: 'Office', permissions: ['reports', 'results', 'attendanceLogs'],
    }))
  })

  it('adds a role, its id made from the name', async () => {
    renderPage()
    fireEvent.click(tab('Roles'))
    fireEvent.change(await screen.findByLabelText('New role name'), { target: { value: 'Lab assistant' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add role' }))
    await waitFor(() => expect(mockStore.saveStaffRole).toHaveBeenCalledWith({ id: 'lab_assistant', name: 'Lab assistant', permissions: [] }))
  })

  it('shows why a role could not be deleted', async () => {
    mockStore.deleteStaffRole.mockResolvedValue({ ok: false, error: '1 person still holds this role.' })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderPage()
    fireEvent.click(tab('Roles'))
    const acct = await screen.findByRole('group', { name: 'Accountant' })
    fireEvent.click(within(acct).getByRole('button', { name: 'Delete Accountant' }))
    expect(await within(acct).findByText('1 person still holds this role.')).toBeInTheDocument()
    expect(mockStore.deleteStaffRole).toHaveBeenCalledWith('accountant')
  })
})

describe('Staff page — Leave', () => {
  it('lists every waiting request by teacher and decides one', async () => {
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [
      { id: 'l1', teacherId: 't2', fromDate: '2026-12-01', toDate: '2026-12-02', reason: 'Family function', status: 'pending' },
    ] })
    renderPage()
    fireEvent.click(tab('Leave'))
    const item = (await screen.findByText('Family function')).closest('li')
    expect(within(item).getByText('Pranjali Kate')).toBeInTheDocument()
    fireEvent.click(within(item).getByRole('button', { name: /Approve/ }))
    await waitFor(() => expect(mockStore.decideTeacherLeave).toHaveBeenCalledWith('l1', true))
  })

  it("names a non-teacher's request from the register", async () => {
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [
      { id: 'l2', personId: 'acct', teacherId: null, fromDate: '2026-12-01', toDate: '2026-12-01', reason: 'Bank work', status: 'pending', appliedAt: new Date().toISOString() },
    ] })
    renderPage()
    fireEvent.click(tab('Leave'))
    const item = (await screen.findByText('Bank work')).closest('li')
    expect(within(item).getByText('Shreepad Kulkarni')).toBeInTheDocument()
    expect(within(item).getByText(/Reports to nobody: yours to decide/)).toBeInTheDocument()
  })

  // Pranjali reports to Vishal: his to decide, and superadmin can still override.
  it('says whose decision it waits on, and flags one waiting too long', async () => {
    mockStore.loadPendingTeacherLeaves.mockResolvedValue({ ok: true, leaves: [
      { id: 'l3', personId: 'pk', teacherId: 't2', fromDate: '2026-12-05', toDate: '2026-12-05', reason: 'Exam duty', status: 'pending',
        appliedAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toISOString() },
    ] })
    renderPage()
    fireEvent.click(tab('Leave'))
    const item = (await screen.findByText('Exam duty')).closest('li')
    expect(within(item).getByText(/Waiting on Vishal Bangar · 4 days/)).toBeInTheDocument()
    expect(within(item).getByText(/Waiting too long/)).toBeInTheDocument()
    expect(within(item).getByRole('button', { name: /Approve/ })).toBeInTheDocument()
  })

  it('says when nothing is waiting', async () => {
    renderPage()
    fireEvent.click(tab('Leave'))
    expect(await screen.findByText(/No leave requests waiting/)).toBeInTheDocument()
  })
})

describe('Staff page — a person', () => {
  it('opens a teacher with their manager, and goes back', async () => {
    await openPerson('Pranjali Kate')
    expect(screen.getByText(/Reports to Vishal Bangar/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /All staff/ }))
    expect(await screen.findByRole('region', { name: 'Teachers' })).toBeInTheDocument()
  })

  it("sets a person's role and extras", async () => {
    await openPerson('Pranjali Kate')
    const access = screen.getByRole('region', { name: 'Access' })
    fireEvent.change(within(access).getByLabelText('Role'), { target: { value: 'office' } })
    // What the role gives is shown ticked and fixed; extras are on top.
    expect(within(access).getByLabelText('Monthly reports')).toBeChecked()
    expect(within(access).getByLabelText('Monthly reports')).toBeDisabled()
    fireEvent.click(within(access).getByLabelText('Fee collection'))
    fireEvent.click(within(access).getByRole('button', { name: 'Save access' }))
    await waitFor(() => expect(mockStore.setStaffPersonAccess).toHaveBeenCalledWith({ id: 'pk', roleId: 'office', extras: ['fees'] }))
  })

  it("keeps a teacher's login on their teacher-record email", async () => {
    await openPerson('Vishal Bangar')
    const access = screen.getByRole('region', { name: 'Access' })
    expect(await within(access).findByText(/Signs in as vishal@lws.in/)).toBeInTheDocument()
    fireEvent.click(within(access).getByRole('button', { name: 'Reset password' }))
    fireEvent.change(within(access).getByLabelText('New password'), { target: { value: 'newpw98765' } })
    fireEvent.click(within(access).getByRole('button', { name: 'Set password' }))
    await waitFor(() => expect(apiCalls()).toContainEqual({ action: 'reset', email: 'vishal@lws.in', newPassword: 'newpw98765' }))
  })

  it('gives staff who do not teach a login tied to their register row', async () => {
    await openPerson('Shreepad Kulkarni')
    const access = screen.getByRole('region', { name: 'Access' })
    fireEvent.change(await within(access).findByLabelText('Login email'), { target: { value: 'accounts@lws.in' } })
    fireEvent.change(within(access).getByLabelText('New password'), { target: { value: 'pw12345678' } })
    fireEvent.click(within(access).getByRole('button', { name: 'Create login' }))
    await waitFor(() => expect(apiCalls()).toContainEqual({
      action: 'create', email: 'accounts@lws.in', password: 'pw12345678', name: 'Shreepad Kulkarni', personId: 'acct',
    }))
  })

  it('refuses a short password before calling anyone', async () => {
    await openPerson('Shreepad Kulkarni')
    const access = screen.getByRole('region', { name: 'Access' })
    fireEvent.change(await within(access).findByLabelText('Login email'), { target: { value: 'a@lws.in' } })
    fireEvent.change(within(access).getByLabelText('New password'), { target: { value: 'short' } })
    expect(within(access).getByRole('button', { name: 'Create login' })).toBeDisabled()
  })

  it('deletes a login after asking', async () => {
    mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: PEOPLE.map(p => p.id === 'acct' ? { ...p, loginEmail: 'accounts@lws.in' } : p), staff: STAFF })
    apiAnswer({ list: { ok: true, emails: ['accounts@lws.in'] } })
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    await openPerson('Shreepad Kulkarni')
    const access = screen.getByRole('region', { name: 'Access' })
    fireEvent.click(await within(access).findByRole('button', { name: 'Delete login' }))
    await waitFor(() => expect(apiCalls()).toContainEqual({ action: 'delete', email: 'accounts@lws.in' }))
  })

  it('edits designation and status, and a non-teacher name', async () => {
    await openPerson('Shreepad Kulkarni')
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
    const form = screen.getByRole('form', { name: 'Details' })
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Shreepad K.' } })
    fireEvent.change(within(form).getByLabelText('Designation'), { target: { value: 'Accounts head' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockStore.updateStaffPerson).toHaveBeenCalledWith({
      id: 'acct', name: 'Shreepad K.', designation: 'Accounts head', reportsTo: null, status: 'active',
    }))
  })

  it('edits the teacher record of a teacher, and their name only there', async () => {
    await openPerson('Pranjali Kate')
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
    expect(within(screen.getByRole('form', { name: 'Details' })).queryByLabelText('Name')).not.toBeInTheDocument()
    const record = screen.getByRole('region', { name: 'Teacher record' })
    fireEvent.click(within(record).getByRole('button', { name: 'Edit teacher record' }))
    fireEvent.change(within(record).getByLabelText('Mobile'), { target: { value: '9876543210' } })
    fireEvent.click(within(record).getByRole('button', { name: 'Save' }))
    expect(mockStore.updateTimetableTeacher).toHaveBeenCalledWith('t2', { name: 'Pranjali Kate', email: 'pranjali@lws.in', mobile: '9876543210' })
  })

  it('warns what a teacher record is used by before deleting it', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await openPerson('Vishal Bangar')
    const record = screen.getByRole('region', { name: 'Teacher record' })
    fireEvent.click(within(record).getByRole('button', { name: 'Delete teacher record' }))
    expect(confirm.mock.calls[0][0]).toMatch(/1 timetable mapping/)
    expect(mockStore.deleteTimetableTeacher).toHaveBeenCalledWith('t1')
  })

  it("shows a non-teacher's EIS attendance under each of their codes", async () => {
    await openPerson('Shreepad Kulkarni')
    await waitFor(() => expect(mockStore.loadStaffMonth).toHaveBeenCalled())
    expect(mockStore.loadStaffMonth.mock.calls[0][0].members).toEqual([{ branch: 'APJ', empCode: 'EMP9' }])
    expect(mockStore.loadStaffMonth.mock.calls[0][0].personId).toBe('acct')
  })

  // Any staff member can apply since 2026-12-21; superadmin decides from their page too.
  it("decides a non-teacher's leave from their page", async () => {
    mockStore.loadStaffMonth.mockResolvedValue({ ok: true, attendance: [], pulls: [], leaves: [
      { id: 'l7', personId: 'acct', teacherId: null, fromDate: '2026-12-03', toDate: '2026-12-03', reason: 'Bank work', status: 'pending' },
    ] })
    mockStore.decideTeacherLeave.mockResolvedValue({ ok: true })
    await openPerson('Shreepad Kulkarni')
    const item = await screen.findByTestId('leave-l7')
    fireEvent.click(within(item).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mockStore.decideTeacherLeave).toHaveBeenCalledWith('l7', true))
  })
})
