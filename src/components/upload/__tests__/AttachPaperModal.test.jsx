import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = { attachExamPaper: vi.fn(), examPaperRequests: {} }
vi.mock('../../../store/useStore', () => ({ default: (selector) => selector(mockStore) }))

import AttachPaperModal from '../AttachPaperModal'

const exam = { id: 'exam_1', name: 'Maths Test 4', questions: [{ q: 1 }, { q: 2 }] }
const pdf = new File(['%PDF'], 'qp.pdf', { type: 'application/pdf' })
const p1 = new File(['a'], 'page1.jpg', { type: 'image/jpeg' })
const p2 = new File(['b'], 'page2.jpg', { type: 'image/jpeg' })

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.examPaperRequests = {}
  mockStore.attachExamPaper.mockResolvedValue({ ok: true })
})

describe('AttachPaperModal', () => {
  it('cannot be saved until a file is picked', () => {
    render(<AttachPaperModal exam={exam} onClose={() => {}} />)
    expect(screen.getByRole('button', { name: 'Attach paper' })).toBeDisabled()
  })

  it('uploads the files with the chosen exam, then closes', async () => {
    const onClose = vi.fn()
    render(<AttachPaperModal exam={exam} onClose={onClose} />)
    await userEvent.upload(screen.getByLabelText('Question paper'), pdf)
    await userEvent.selectOptions(screen.getByLabelText(/which exam/i), 'cbse-10')
    await userEvent.click(screen.getByRole('button', { name: 'Attach paper' }))
    expect(mockStore.attachExamPaper).toHaveBeenCalledWith('exam_1', [pdf], 'cbse-10')
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('keeps photos in the order listed, and the arrows reorder them', async () => {
    render(<AttachPaperModal exam={exam} onClose={() => {}} />)
    await userEvent.upload(screen.getByLabelText('Question paper'), [p1, p2])
    await userEvent.click(screen.getByRole('button', { name: 'Move page2.jpg up' }))
    await userEvent.click(screen.getByRole('button', { name: 'Attach paper' }))
    expect(mockStore.attachExamPaper.mock.calls[0][1].map(f => f.name)).toEqual(['page2.jpg', 'page1.jpg'])
  })

  it('shows the error and stays open when the upload fails', async () => {
    mockStore.attachExamPaper.mockResolvedValue({ ok: false, error: 'Could not upload qp.pdf: boom' })
    const onClose = vi.fn()
    render(<AttachPaperModal exam={exam} onClose={onClose} />)
    await userEvent.upload(screen.getByLabelText('Question paper'), pdf)
    await userEvent.click(screen.getByRole('button', { name: 'Attach paper' }))
    expect(await screen.findByText(/Could not upload qp.pdf/)).toBeInTheDocument()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('offers a replace while the earlier paper still waits, keeping its exam', () => {
    mockStore.examPaperRequests = { exam_1: { status: 'waiting', bankExam: 'cds' } }
    render(<AttachPaperModal exam={exam} onClose={() => {}} />)
    expect(screen.getByRole('heading', { name: 'Replace question paper' })).toBeInTheDocument()
    expect(screen.getByLabelText(/which exam/i)).toHaveValue('cds')
  })
})
