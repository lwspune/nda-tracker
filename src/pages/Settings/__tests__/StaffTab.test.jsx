import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = {
  isSuperadmin: true,
  timetableTeachers: [],
  loadStaffRegister: vi.fn(),
  addStaffPerson: vi.fn(),
  updateStaffPerson: vi.fn(),
}

vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStore),
}))

import StaffTab from '../StaffTab'

const P = (id, name, extra = {}) => ({ id, name, designation: null, teacherId: null, reportsTo: null, status: 'active', ...extra })

const PEOPLE = [
  P('boss', 'Sumit Kumar', { designation: 'Branch manager' }),
  P('pt', 'Old Vishal', { teacherId: 't1', reportsTo: 'boss' }),
  P('pk', 'Pranjali', { teacherId: 't2', reportsTo: 'pt' }),
  P('gone', 'Former Clerk', { status: 'left' }),
]
const STAFF = [{ branch: 'LWS Pune', empCode: 'EMP2', name: 'Mr. Sumit Kumar', role: 'Manager', personId: 'boss' }]

function rowFor(name) {
  return screen.getByText(name, { selector: '[data-person-name]' }).closest('li')
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.isSuperadmin = true
  mockStore.timetableTeachers = [{ id: 't1', name: 'Vishal Bangar' }, { id: 't2', name: 'Pranjali Kate' }]
  mockStore.loadStaffRegister.mockResolvedValue({ ok: true, people: PEOPLE, staff: STAFF })
  mockStore.updateStaffPerson.mockResolvedValue({ ok: true })
  mockStore.addStaffPerson.mockResolvedValue({ ok: true, id: 'new' })
})

describe('StaffTab', () => {
  it('is superadmin only and reads nothing otherwise', () => {
    mockStore.isSuperadmin = false
    render(<StaffTab />)
    expect(screen.getByText(/only for superadmin/i)).toBeInTheDocument()
    expect(mockStore.loadStaffRegister).not.toHaveBeenCalled()
  })

  it('shows people under their manager, teachers named from the live record', async () => {
    render(<StaffTab />)
    const boss = await waitFor(() => rowFor('Sumit Kumar'))
    expect(within(boss).getByText('Branch manager')).toBeInTheDocument()
    expect(within(boss).getByText('Manager · LWS Pune')).toBeInTheDocument()
    // Vishal sits inside Sumit's list item; Pranjali inside Vishal's.
    const vishal = within(boss).getByText('Vishal Bangar', { selector: '[data-person-name]' }).closest('li')
    expect(within(vishal).getByText('Pranjali Kate', { selector: '[data-person-name]' })).toBeInTheDocument()
    expect(within(boss.firstElementChild).getByText('1 reports to them')).toBeInTheDocument()
    expect(screen.queryByText('Old Vishal')).not.toBeInTheDocument()
  })

  it('saves a new manager at once, keeping every other field, then re-reads', async () => {
    render(<StaffTab />)
    const pk = await waitFor(() => rowFor('Pranjali Kate'))
    fireEvent.change(within(pk).getByLabelText('Who Pranjali Kate reports to'), { target: { value: 'boss' } })
    await waitFor(() => expect(mockStore.updateStaffPerson).toHaveBeenCalledWith({
      id: 'pk', name: 'Pranjali', designation: null, reportsTo: 'boss', status: 'active',
    }))
    await waitFor(() => expect(mockStore.loadStaffRegister).toHaveBeenCalledTimes(2))
  })

  it('never offers the person themselves or anyone below them as manager', async () => {
    render(<StaffTab />)
    const vishal = await waitFor(() => rowFor('Vishal Bangar'))
    const select = within(vishal).getByLabelText('Who Vishal Bangar reports to')
    const offered = [...select.options].map(o => o.textContent)
    expect(offered).toContain('Sumit Kumar')
    expect(offered).not.toContain('Vishal Bangar')
    expect(offered).not.toContain('Pranjali Kate')
    expect(offered).not.toContain('Former Clerk')
  })

  it('shows the database refusal beside the person', async () => {
    mockStore.updateStaffPerson.mockResolvedValue({ ok: false, error: 'That would make a loop.' })
    render(<StaffTab />)
    const pk = await waitFor(() => rowFor('Pranjali Kate'))
    fireEvent.change(within(pk).getByLabelText('Who Pranjali Kate reports to'), { target: { value: '' } })
    expect(await within(pk).findByText('That would make a loop.')).toBeInTheDocument()
  })

  it('hides people who have left until asked', async () => {
    render(<StaffTab />)
    await waitFor(() => rowFor('Sumit Kumar'))
    expect(screen.queryByText('Former Clerk')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText(/show people who have left \(1\)/i))
    expect(within(rowFor('Former Clerk')).getByText('Left')).toBeInTheDocument()
  })

  it('edits designation and status', async () => {
    render(<StaffTab />)
    const pk = await waitFor(() => rowFor('Pranjali Kate'))
    fireEvent.click(within(pk).getByRole('button', { name: 'Edit Pranjali Kate' }))
    fireEvent.change(within(pk).getByLabelText('Designation'), { target: { value: 'Maths coordinator' } })
    fireEvent.click(within(pk).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(mockStore.updateStaffPerson).toHaveBeenCalledWith({
      id: 'pk', name: 'Pranjali', designation: 'Maths coordinator', reportsTo: 'pt', status: 'active',
    }))
  })

  it('does not let a teacher be renamed here: their name is the teacher record', async () => {
    render(<StaffTab />)
    const pk = await waitFor(() => rowFor('Pranjali Kate'))
    fireEvent.click(within(pk).getByRole('button', { name: 'Edit Pranjali Kate' }))
    expect(within(pk).queryByLabelText('Name')).not.toBeInTheDocument()
    const boss = rowFor('Sumit Kumar')
    fireEvent.click(within(boss).getByRole('button', { name: 'Edit Sumit Kumar' }))
    expect(within(boss).getByLabelText('Name')).toBeInTheDocument()
  })

  it('adds everyone missing from the register in one go', async () => {
    mockStore.timetableTeachers = [...mockStore.timetableTeachers, { id: 't3', name: 'New Teacher' }]
    mockStore.loadStaffRegister.mockResolvedValue({
      ok: true, people: PEOPLE,
      staff: [...STAFF, { branch: 'APJ', empCode: 'EMP17', name: 'Ms. Monika Negi', role: 'Marketing', personId: null }],
    })
    render(<StaffTab />)
    fireEvent.click(await screen.findByRole('button', { name: 'Add all 2' }))
    await waitFor(() => expect(mockStore.addStaffPerson).toHaveBeenCalledTimes(2))
    expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'New Teacher', teacherId: 't3' })
    expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'Ms. Monika Negi', eis: [{ branch: 'APJ', empCode: 'EMP17' }] })
  })

  it('adds a person who is in no system, by name', async () => {
    render(<StaffTab />)
    await waitFor(() => rowFor('Sumit Kumar'))
    fireEvent.change(screen.getByLabelText('Name of the person to add'), { target: { value: 'Director' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add person' }))
    await waitFor(() => expect(mockStore.addStaffPerson).toHaveBeenCalledWith({ name: 'Director' }))
  })

  it('says the register could not load instead of showing it empty', async () => {
    mockStore.loadStaffRegister.mockResolvedValue({ ok: false, error: 'Could not load the staff register: boom' })
    render(<StaffTab />)
    expect(await screen.findByText(/could not load the staff register: boom/i)).toBeInTheDocument()
    expect(screen.queryByText(/add all/i)).not.toBeInTheDocument()
  })
})
