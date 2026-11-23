// Adding one student by hand (Students → ➕ Add Student). The rules live in
// src/lib/students/newStudent.js (own tests); these pin what the admin sees and
// what reaches the store.

import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { istDateString } from '../../../lib/mentorNudge'

const addStudent = vi.fn()

let mockStoreState
vi.mock('../../../store/useStore', () => ({
  default: (selector) => selector(mockStoreState),
}))

// The modal re-reads the roster when it opens (fresher than the store's copy).
const loadExistingStudents = vi.fn()
vi.mock('../../../lib/students/loadExistingStudents', () => ({
  loadExistingStudents: (...a) => loadExistingStudents(...a),
}))

import AddStudentModal from '../AddStudentModal'

const EXISTING = [
  { lws_id: 'LWS-100', canonical_name: 'Rohan Deshmukh', mobile: '9822000001', eis_reg_no: '261001001',
    branch: 'LWS Pune', account_status: 'Active', name_variants: [] },
  { lws_id: 'LWS-101', canonical_name: 'Isha Pawar', mobile: '9822000002', eis_reg_no: '261001002',
    branch: 'LWS Pune', account_status: 'Active', name_variants: [] },
]

function renderModal(overrides = {}) {
  mockStoreState = {
    addStudent,
    studentList: EXISTING,
    branches: ['APJ', 'LWS Pune'],
    syllabusBatches: ['12th_A', '6M', 'Old_Batch', 'APJ 10th A'],
    archivedBatches: ['Old_Batch'],
    syllabusBatchBranches: { '12th_A': 'LWS Pune', '6M': 'LWS Pune', Old_Batch: 'LWS Pune', 'APJ 10th A': 'APJ' },
    ...overrides,
  }
  const onClose = vi.fn()
  render(<AddStudentModal onClose={onClose} />)
  return { onClose, user: userEvent.setup() }
}

const save = () => screen.getByRole('button', { name: /^add student$/i })

beforeEach(() => {
  vi.clearAllMocks()
  addStudent.mockResolvedValue({ ok: true, lwsId: 'LWS-578' })
  loadExistingStudents.mockResolvedValue([])
})

describe('AddStudentModal — the roster it checks against', () => {
  it('re-reads the roster on open, so a student the store does not hold is still caught', async () => {
    loadExistingStudents.mockResolvedValue(EXISTING)
    const { user } = renderModal({ studentList: [] })
    await user.type(screen.getByLabelText(/^name/i), 'Rohan Deshmuk')
    expect(await screen.findByRole('alert')).toHaveTextContent(/Rohan Deshmukh/)
  })

  it('keeps checking against the store’s list if the fresh read returns nothing', async () => {
    loadExistingStudents.mockResolvedValue([])
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Rohan Deshmuk')
    expect(screen.getByRole('alert')).toHaveTextContent(/Rohan Deshmukh/)
  })
})

describe('AddStudentModal — defaults', () => {
  it('opens as a labelled dialog with the registration date set to today (IST)', () => {
    renderModal()
    expect(screen.getByRole('dialog', { name: /add student/i })).toBeInTheDocument()
    expect(screen.getByLabelText(/registration date/i)).toHaveValue(istDateString(new Date()))
  })

  it('pre-selects the branch most of the roster is in', () => {
    renderModal()
    expect(screen.getByLabelText(/^branch/i)).toHaveValue('LWS Pune')
  })
})

describe('AddStudentModal — batches follow the branch', () => {
  it('offers only the chosen branch’s live batches (no archived ones)', () => {
    renderModal()
    const group = screen.getByRole('group', { name: /batches/i })
    expect(within(group).getByLabelText('12th_A')).toBeInTheDocument()
    expect(within(group).getByLabelText('6M')).toBeInTheDocument()
    expect(within(group).queryByLabelText('Old_Batch')).not.toBeInTheDocument()
    expect(within(group).queryByLabelText('APJ 10th A')).not.toBeInTheDocument()
  })

  it('switching branch drops batches from the old branch', async () => {
    const { user } = renderModal()
    await user.click(screen.getByLabelText('12th_A'))
    await user.selectOptions(screen.getByLabelText(/^branch/i), 'APJ')
    await user.selectOptions(screen.getByLabelText(/^branch/i), 'LWS Pune')
    expect(screen.getByLabelText('12th_A')).not.toBeChecked()
  })

  it('the day-scholar choice appears only for a hostel branch', async () => {
    const { user } = renderModal()
    expect(screen.queryByLabelText(/day scholar/i)).not.toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText(/^branch/i), 'APJ')
    expect(screen.getByLabelText(/day scholar/i)).not.toBeChecked()
  })
})

describe('AddStudentModal — saving', () => {
  it('an empty form is not saved, and says what is missing', async () => {
    const { user } = renderModal()
    await user.click(save())
    expect(addStudent).not.toHaveBeenCalled()
    expect(screen.getByText(/enter the student’s name/i)).toBeInTheDocument()
    expect(screen.getByText(/enter the student’s mobile/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^name/i)).toHaveAttribute('aria-invalid', 'true')
  })

  it('a complete form is saved and the new LWS id is shown', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Aarav Kulkarni')
    await user.type(screen.getByLabelText(/^mobile/i), '+91 98765 43210')
    await user.type(screen.getByLabelText(/parent mobile/i), '9822011111')
    await user.click(screen.getByLabelText('6M'))
    await user.click(save())

    expect(addStudent).toHaveBeenCalledTimes(1)
    expect(addStudent.mock.calls[0][0]).toMatchObject({
      canonical_name: 'Aarav Kulkarni',
      mobile: '9876543210',
      parent_mobiles: ['9822011111'],
      branch: 'LWS Pune',
      batches: ['6M'],
    })
    expect(await screen.findByText(/LWS-578/)).toBeInTheDocument()
  })

  it('“Add another” starts a fresh form on the same branch', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Aarav Kulkarni')
    await user.type(screen.getByLabelText(/^mobile/i), '9876543210')
    await user.click(save())
    await user.click(await screen.findByRole('button', { name: /add another/i }))
    expect(screen.getByLabelText(/^name/i)).toHaveValue('')
    expect(screen.getByLabelText(/^branch/i)).toHaveValue('LWS Pune')
  })

  it('a refusal from the database is shown and the form is kept', async () => {
    addStudent.mockResolvedValue({ ok: false, error: 'EIS 261009999 already belongs to Someone (LWS-300).' })
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Aarav Kulkarni')
    await user.type(screen.getByLabelText(/^mobile/i), '9876543210')
    await user.click(save())
    expect(await screen.findByText(/already belongs to Someone/)).toBeInTheDocument()
    expect(screen.getByLabelText(/^name/i)).toHaveValue('Aarav Kulkarni')
  })

  it('an EIS number already on record blocks saving and names the holder', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Aarav Kulkarni')
    await user.type(screen.getByLabelText(/^mobile/i), '9876543210')
    await user.type(screen.getByLabelText(/eis/i), '261001001')
    await user.click(save())
    expect(addStudent).not.toHaveBeenCalled()
    expect(screen.getByText(/already belongs to Rohan Deshmukh/)).toBeInTheDocument()
  })
})

describe('AddStudentModal — possible duplicates', () => {
  it('a look-alike name must be confirmed as a different student before saving', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Rohan Deshmuk')
    await user.type(screen.getByLabelText(/^mobile/i), '9876543210')

    const warning = screen.getByRole('alert')
    expect(within(warning).getByText(/Rohan Deshmukh/)).toBeInTheDocument()
    expect(within(warning).getByText(/LWS-100/)).toBeInTheDocument()

    await user.click(save())
    expect(addStudent).not.toHaveBeenCalled()

    await user.click(screen.getByLabelText(/different student/i))
    await user.click(save())
    expect(addStudent).toHaveBeenCalledTimes(1)
  })

  it('changing the name after confirming asks again', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Rohan Deshmuk')
    await user.type(screen.getByLabelText(/^mobile/i), '9876543210')
    await user.click(screen.getByLabelText(/different student/i))
    await user.type(screen.getByLabelText(/^name/i), 'h')
    expect(screen.getByLabelText(/different student/i)).not.toBeChecked()
  })

  it('a shared mobile is flagged too', async () => {
    const { user } = renderModal()
    await user.type(screen.getByLabelText(/^name/i), 'Aarav Kulkarni')
    await user.type(screen.getByLabelText(/^mobile/i), '9822000002')
    expect(within(screen.getByRole('alert')).getByText(/Isha Pawar/)).toBeInTheDocument()
  })
})
