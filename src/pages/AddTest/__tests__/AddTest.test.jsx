import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = {
  exams: [],
  studentProfiles: {},
  addExam: vi.fn(),
  loadWrittenTests: vi.fn(),
}
vi.mock('../../../store/useStore', () => ({ default: selector => selector(mockStore) }))

vi.mock('../../SchoolAttendance/WrittenQuizModal', () => ({
  default: ({ open, target, date, onSave, onClose }) => (open ? (
    <div data-testid="quiz-modal" data-target={target?.key} data-date={date}>
      <button onClick={() => onSave({ id: 'q-new', name: 'Trig', source: 'teacher' })}>save-quiz</button>
      <button onClick={onClose}>close-quiz</button>
    </div>
  ) : null),
}))

vi.mock('../../WrittenTests/UploadWrittenTestModal', () => ({
  default: ({ targets, mode, email, test, onClose }) => (
    <div data-testid="vault-modal" data-targets={targets.map(t => t.key).join(',')} data-mode={mode} data-email={email} data-test={test ? test.id : ''}>
      <button onClick={onClose}>close-vault</button>
    </div>
  ),
}))

import AddTest from '../AddTest'

const MATHS = { key: 'Maths|12th_A', subject: 'Maths', batchName: '12th_A' }
const PHY = { key: 'Physics|12th_B', subject: 'Physics', batchName: '12th_B' }

function renderAddTest(props = {}) {
  const onOffline = vi.fn()
  const onEvalbee = vi.fn()
  render(<AddTest choices={[]} mode="teacher" email="akash@x.in" date="2026-12-29"
                  quizTargets={[]} writtenTargets={[]} onOffline={onOffline} onEvalbee={onEvalbee} {...props} />)
  return { onOffline, onEvalbee }
}

beforeEach(() => { vi.clearAllMocks() })

describe('AddTest', () => {
  it('is one "+ Add a test" button, off when there is nothing to choose', () => {
    renderAddTest()
    expect(screen.getByRole('button', { name: '+ Add a test' })).toBeDisabled()
  })

  it('asks how the test was marked and lists only the given choices', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'typed', via: 'offline' }, { id: 'evalbee' }, { id: 'vault' }] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    const dialog = screen.getByRole('dialog', { name: 'Add a test' })
    expect(within(dialog).getByText('How was it marked?')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /i marked it myself/i })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /omr sheets \(evalbee\)/i })).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /let pyq vault check it/i })).toBeInTheDocument()
  })

  it('leaves out a choice it was not given', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'vault' }], writtenTargets: [MATHS] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    expect(screen.queryByRole('button', { name: /i marked it myself/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /omr sheets/i })).not.toBeInTheDocument()
  })

  it('opens the office grid and the Excel upload through the page', async () => {
    const user = userEvent.setup()
    const { onOffline, onEvalbee } = renderAddTest({ choices: [{ id: 'typed', via: 'offline' }, { id: 'evalbee' }] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /i marked it myself/i }))
    expect(onOffline).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog', { name: 'Add a test' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /omr sheets/i }))
    expect(onEvalbee).toHaveBeenCalledTimes(1)
  })

  it('starts a new PYQ Vault test for the given targets and reloads the list on close', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'vault' }], writtenTargets: [MATHS, PHY], mode: 'admin', email: 'boss@x.in' })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /let pyq vault check it/i }))
    const modal = screen.getByTestId('vault-modal')
    expect(modal).toHaveAttribute('data-targets', 'Maths|12th_A,Physics|12th_B')
    expect(modal).toHaveAttribute('data-mode', 'admin')
    expect(modal).toHaveAttribute('data-email', 'boss@x.in')
    expect(modal).toHaveAttribute('data-test', '')
    await user.click(screen.getByText('close-vault'))
    expect(screen.queryByTestId('vault-modal')).not.toBeInTheDocument()
    expect(mockStore.loadWrittenTests).toHaveBeenCalled()
  })

  it('opens the Written Quiz straight away for a teacher with one class', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'typed', via: 'quiz' }], quizTargets: [MATHS] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /i marked it myself/i }))
    const modal = screen.getByTestId('quiz-modal')
    expect(modal).toHaveAttribute('data-target', 'Maths|12th_A')
    expect(modal).toHaveAttribute('data-date', '2026-12-29')
  })

  it('asks which class first when the teacher has several', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'typed', via: 'quiz' }], quizTargets: [MATHS, PHY] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /i marked it myself/i }))
    expect(screen.queryByTestId('quiz-modal')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /physics/i }))
    expect(screen.getByTestId('quiz-modal')).toHaveAttribute('data-target', 'Physics|12th_B')
  })

  it('saves the quiz as the teacher, never messaging parents', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'typed', via: 'quiz' }], quizTargets: [MATHS] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    await user.click(screen.getByRole('button', { name: /i marked it myself/i }))
    await user.click(screen.getByText('save-quiz'))
    expect(mockStore.addExam).toHaveBeenCalledWith(
      { id: 'q-new', name: 'Trig', source: 'teacher', createdBy: 'akash@x.in' },
      { syncAbsences: false },
    )
    expect(screen.queryByTestId('quiz-modal')).not.toBeInTheDocument()
  })

  it('tells parents it shows as a Written Quiz when a teacher types the marks', async () => {
    const user = userEvent.setup()
    renderAddTest({ choices: [{ id: 'typed', via: 'quiz' }], quizTargets: [MATHS] })
    await user.click(screen.getByRole('button', { name: '+ Add a test' }))
    expect(screen.getByRole('button', { name: /i marked it myself/i })).toHaveTextContent(/parents see it as a written quiz/i)
  })
})
