import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const mockStore = { exams: [], replaceExam: vi.fn(), attachExamPaper: vi.fn() }
vi.mock('../../../store/useStore', () => ({ default: (selector) => selector(mockStore) }))

import Step4Confirm from '../Step4Confirm'

const pdf = new File(['%PDF'], 'qp.pdf', { type: 'application/pdf' })
const baseState = {
  examName: 'Maths Test 4', examDate: '2026-12-20', markCorrect: 4, markWrong: -1,
  students: [{ name: 'A', totalMarks: 8 }], subject: 'Maths',
  tags: [{ q: 1, chapter: 'Logarithms', subtopic: 'General', answer: 'A' }],
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore.attachExamPaper.mockResolvedValue({ ok: true })
  vi.spyOn(window, 'alert').mockImplementation(() => {})
})

describe('Step4Confirm with a question paper', () => {
  it('uploads the paper under the new exam id, then saves the exam', async () => {
    const onSave = vi.fn()
    render(<Step4Confirm state={{ ...baseState, paperFiles: [pdf], bankExam: 'nda' }} onSave={onSave} onBack={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /save exam/i }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    const [examId, files, bankExam] = mockStore.attachExamPaper.mock.calls[0]
    expect(onSave.mock.calls[0][0].id).toBe(examId)
    expect(files).toEqual([pdf])
    expect(bankExam).toBe('nda')
  })

  it('still saves the exam when the upload fails, and says how to retry', async () => {
    mockStore.attachExamPaper.mockResolvedValue({ ok: false, error: 'boom' })
    const onSave = vi.fn()
    render(<Step4Confirm state={{ ...baseState, paperFiles: [pdf], bankExam: 'nda' }} onSave={onSave} onBack={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /save exam/i }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(window.alert.mock.calls[0][0]).toMatch(/Attach it again from the Exams page/)
  })

  it('saves straight away when no paper is attached', async () => {
    const onSave = vi.fn()
    render(<Step4Confirm state={baseState} onSave={onSave} onBack={() => {}} />)
    await userEvent.click(screen.getByRole('button', { name: /save exam/i }))
    expect(onSave).toHaveBeenCalled()
    expect(mockStore.attachExamPaper).not.toHaveBeenCalled()
  })
})
