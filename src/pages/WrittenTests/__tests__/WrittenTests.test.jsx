import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'

let mockStore
vi.mock('../../../store/useStore', () => ({ default: selector => selector(mockStore) }))

import WrittenTestsCard from '../WrittenTestsCard'
import UploadWrittenTestModal from '../UploadWrittenTestModal'
import ReviewWrittenTestModal from '../ReviewWrittenTestModal'

const test = (over = {}) => ({
  id: 'wt_1', name: 'Unit test 3', date: '2026-12-20', subject: 'Physics', batch: 'NDA A', maxMarks: 5,
  status: 'open', createdBy: 't@x.in', scheme: { questions: [], choices: [] }, paperFiles: [],
  rounds: [{ round: 1, status: 'graded', regradeReason: null, gradedAt: '2026-12-28T09:00:00Z' }], ...over,
})

beforeEach(() => {
  mockStore = {
    writtenTests: [], exams: [], studentProfiles: {}, writtenTestDetail: {},
    loadWrittenTests: vi.fn(), deleteWrittenTest: vi.fn(async () => ({ ok: true })),
    publishWrittenTest: vi.fn(async () => ({ ok: true })), startWrittenTest: vi.fn(async () => ({ ok: true, id: 'wt_9' })),
    addWrittenTestPages: vi.fn(async (testId, s, files, old) => {
      const had = old?.files ?? []
      return { ok: true, sheet: { lwsId: s.lwsId, name: s.name, absent: false, files: [...had, ...files.map((f, i) => ({ path: `${testId}/sheets/${s.lwsId}/0${had.length + i + 1}.pdf`, name: f.name, type: 'application/pdf' }))] } }
    }),
    removeWrittenTestPage: vi.fn(async (testId, s, old, path) => {
      const files = old.files.filter(f => f.path !== path)
      return { ok: true, sheet: files.length ? { ...old, files } : null }
    }),
    signWrittenTestFiles: vi.fn(async paths => Object.fromEntries(paths.map(p => [p, `https://signed/${p}`]))),
    setWrittenTestAbsent: vi.fn(async (testId, s, absent) => ({ ok: true, sheet: absent ? { lwsId: s.lwsId, name: s.name, absent: true, files: [] } : null })),
    removeWrittenTestSheet: vi.fn(async () => ({ ok: true })), sendWrittenTest: vi.fn(async () => ({ ok: true, round: 1, sheets: 1 })),
    loadWrittenTestDetail: vi.fn(), decideQuestion: vi.fn(async () => ({ ok: true })),
    setSheetTotal: vi.fn(async () => ({ ok: true })), sendBackWrittenTest: vi.fn(async () => ({ ok: true })),
  }
})

describe('WrittenTestsCard', () => {
  it('shows a teacher only their own tests, with the action each stage allows', () => {
    mockStore.writtenTests = [
      test(),
      test({ id: 'wt_2', name: 'Away one', rounds: [{ round: 1, status: 'waiting', regradeReason: null, gradedAt: null }] }),
      test({ id: 'wt_3', name: 'Published one', status: 'approved', publishedAt: '2026-12-28T10:00:00Z' }),
      test({ id: 'wt_4', name: 'Someone else', createdBy: 'o@x.in' }),
    ]
    render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[{ key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' }]} />)
    expect(screen.queryByText('Someone else')).toBeNull()
    expect(screen.getByRole('button', { name: 'Review marks for Unit test 3' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Review marks for Away one' })).toBeNull()
    expect(screen.getByText('With PYQ Vault')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add sheets to Away one' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add sheets to Published one' })).toBeTruthy()
    // Sent work is never deleted from here.
    expect(screen.queryByRole('button', { name: /^Delete/ })).toBeNull()
    expect(screen.getByText('Published: results not recorded yet')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Record results' }))
    expect(mockStore.publishWrittenTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'wt_3' }), { mode: 'teacher', email: 't@x.in', rerecord: true })
  })

  it('offers to continue an unfinished upload', async () => {
    mockStore.writtenTests = [test({ status: 'uploading', name: 'Half done' })]
    mockStore.loadWrittenTestDetail = vi.fn(async () => ({ sheets: [], grades: {}, scores: {}, pageUrls: {} }))
    render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[]} />)
    expect(screen.getByText('Upload not finished')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Delete Half done' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continue uploading Half done' }))
    await waitFor(() => expect(mockStore.loadWrittenTestDetail).toHaveBeenCalledWith('wt_1'))
  })

  it('shows an admin every test', () => {
    mockStore.writtenTests = [test({ createdBy: 'o@x.in' })]
    render(<WrittenTestsCard mode="admin" email="a@x.in" targets={[]} />)
    expect(screen.getByText('Unit test 3')).toBeTruthy()
  })

  // A new test starts from "+ Add a test" (2026-12-29), not from the card.
  it('has no button of its own to start a test', () => {
    mockStore.writtenTests = [test()]
    render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[{ key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' }]} />)
    expect(screen.queryByRole('button', { name: /grade a written test/i })).toBeNull()
  })

  it('shows nothing until the person has a test', () => {
    mockStore.writtenTests = [test({ createdBy: 'o@x.in' })]
    render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[{ key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' }]} />)
    expect(screen.queryByTestId('written-tests')).toBeNull()
  })

  it("shows a teacher a test assigned to them whatever the email's case", () => {
    mockStore.writtenTests = [test({ createdBy: 'T@X.in' })]
    render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[]} />)
    expect(screen.getByText('Unit test 3')).toBeTruthy()
  })
})

describe('Assigning a written test to a teacher', () => {
  beforeEach(() => {
    mockStore.timetableTeachers = [
      { id: 't1', name: 'Akash Rathod Sir', email: 'akash@x.in' },
      { id: 't2', name: 'Bina Madam', email: 'bina@x.in' },
    ]
    mockStore.timetableMappings = [{ id: 'm1', teacherId: 't2', subject: 'Physics' }]
    mockStore.timetables = [{ batchName: 'NDA A', grid: { mon: { p1: { type: 'class', mappingId: 'm1' } } } }]
    mockStore.assignWrittenTest = vi.fn(async () => ({ ok: true }))
  })

  it("shows the admin each test's teacher and lets them change it", async () => {
    mockStore.writtenTests = [test({ createdBy: 'akash@x.in' })]
    render(<WrittenTestsCard mode="admin" email="a@x.in" targets={[]} />)
    expect(screen.getByText('Teacher: Akash Rathod Sir')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Change the teacher for Unit test 3' }))
    const pick = screen.getByRole('combobox', { name: 'Teacher for Unit test 3' })
    // Who teaches Physics to NDA A comes first.
    expect(within(pick).getByRole('group', { name: 'Teaches Physics to NDA A' })).toBeTruthy()
    expect(within(pick).getByRole('group', { name: 'Other teachers' })).toBeTruthy()
    fireEvent.change(pick, { target: { value: 'bina@x.in' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save teacher' }))
    await waitFor(() => expect(mockStore.assignWrittenTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'wt_1' }), 'bina@x.in'))
    expect(await screen.findByText('Unit test 3 is now with Bina Madam.')).toBeTruthy()
  })

  it("shows the database's refusal and keeps the picker open", async () => {
    mockStore.assignWrittenTest = vi.fn(async () => ({ ok: false, error: 'only an admin can assign a written test' }))
    mockStore.writtenTests = [test({ createdBy: 'akash@x.in' })]
    render(<WrittenTestsCard mode="admin" email="a@x.in" targets={[]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Change the teacher for Unit test 3' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Teacher for Unit test 3' }), { target: { value: 'bina@x.in' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save teacher' }))
    expect(await screen.findByText('only an admin can assign a written test')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Teacher for Unit test 3' })).toBeTruthy()
  })

  it('gives a teacher no Change button, and a published test none either', () => {
    mockStore.writtenTests = [test({ createdBy: 't@x.in' })]
    const { unmount } = render(<WrittenTestsCard mode="teacher" email="t@x.in" targets={[]} />)
    expect(screen.queryByRole('button', { name: /Change the teacher/ })).toBeNull()
    unmount()
    mockStore.writtenTests = [test({ status: 'approved', publishedAt: '2026-12-28T10:00:00Z', createdBy: 'akash@x.in' })]
    render(<WrittenTestsCard mode="admin" email="a@x.in" targets={[]} />)
    expect(screen.getByText('Teacher: Akash Rathod Sir')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Change the teacher/ })).toBeNull()
  })
})

describe('UploadWrittenTestModal', () => {
  const targets = [{ key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' }]
  beforeEach(() => {
    mockStore.studentProfiles = {
      Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] },
      Ravi: { name: 'Ravi', lwsId: 'L2', batches: ['NDA A'] },
      Neel: { name: 'Neel', lwsId: '', batches: ['NDA A'] },
    }
  })
  const pdf = name => new File(['x'], name, { type: 'application/pdf' })

  it('picks the batch as a chip, then the subject from that batch only', () => {
    const many = [
      { key: 'Maths|NDA A', subject: 'Maths', batchName: 'NDA A' },
      { key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' },
      { key: 'Maths|NDA B', subject: 'Maths', batchName: 'NDA B' },
    ]
    render(<UploadWrittenTestModal targets={many} mode="admin" email="a@x.in" onClose={() => {}} onSent={() => {}} />)
    expect(screen.queryByLabelText('Class')).toBeNull()
    const subject = screen.getByLabelText('Subject')
    expect(subject.disabled).toBe(true)
    expect(screen.queryByLabelText('Answer sheet for Asha')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'NDA B' }))
    expect(screen.getByRole('button', { name: 'NDA B' }).getAttribute('aria-pressed')).toBe('true')
    // NDA B has one subject, so it is chosen for you.
    expect(subject.value).toBe('Maths')
    fireEvent.click(screen.getByRole('button', { name: 'NDA B' }))
    fireEvent.click(screen.getByRole('button', { name: 'NDA A' }))
    expect(subject.value).toBe('')
    expect([...subject.querySelectorAll('option')].map(o => o.value).filter(Boolean)).toEqual(['Maths', 'Physics'])
    fireEvent.change(subject, { target: { value: 'Physics' } })
    expect(subject.value).toBe('Physics')
  })

  // 2026-12-30: batches that wrote the same paper are one test.
  describe('several batches', () => {
    const many = [
      { key: 'Maths|NDA A', subject: 'Maths', batchName: 'NDA A' },
      { key: 'Physics|NDA A', subject: 'Physics', batchName: 'NDA A' },
      { key: 'Maths|NDA B', subject: 'Maths', batchName: 'NDA B' },
      { key: 'English|NDA C', subject: 'English', batchName: 'NDA C' },
    ]
    const chip = name => screen.getByRole('button', { name })
    beforeEach(() => {
      mockStore.studentProfiles = {
        Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] },
        Meena: { name: 'Meena', lwsId: 'L3', batches: ['NDA B'] },
      }
      render(<UploadWrittenTestModal targets={many} mode="admin" email="a@x.in" onClose={() => {}} onSent={() => {}} />)
    })

    it('takes more than one, keeps a subject they share, and drops one they do not', () => {
      const subject = screen.getByLabelText('Subject')
      fireEvent.click(chip('NDA A'))
      fireEvent.change(subject, { target: { value: 'Maths' } })
      fireEvent.click(chip('NDA B'))
      expect(chip('NDA A').getAttribute('aria-pressed')).toBe('true')
      expect(chip('NDA B').getAttribute('aria-pressed')).toBe('true')
      expect(subject.value).toBe('Maths')
      fireEvent.click(chip('NDA B'))
      expect(chip('NDA B').getAttribute('aria-pressed')).toBe('false')
      fireEvent.change(subject, { target: { value: 'Physics' } })
      fireEvent.click(chip('NDA B'))
      expect(subject.value).toBe('Maths')   // the only one both have
    })

    it('says so when the batches share no subject', () => {
      fireEvent.click(chip('NDA A'))
      fireEvent.click(chip('NDA C'))
      expect(screen.getByLabelText('Subject').disabled).toBe(true)
      expect(screen.getByText(/no subject in common/i)).toBeTruthy()
    })

    it('saves one test for all of them and lists every student with their batch', async () => {
      fireEvent.click(chip('NDA B'))
      fireEvent.click(chip('NDA A'))
      await saveDetails()
      expect(mockStore.startWrittenTest.mock.calls[0][0].form).toMatchObject({ subject: 'Maths', batch: 'NDA A, NDA B' })
      const rowOf = name => screen.getByLabelText(`Answer sheet for ${name}`).closest('li')
      expect(within(rowOf('Asha')).getByText('NDA A')).toBeTruthy()
      expect(within(rowOf('Meena')).getByText('NDA B')).toBeTruthy()
    })
  })

  it('fills in the batch and subject when there is only one class', () => {
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    expect(screen.getByRole('button', { name: 'NDA A' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByLabelText('Subject').value).toBe('Physics')
  })

  async function saveDetails() {
    fireEvent.change(screen.getByLabelText('Test name'), { target: { value: 'Unit test 3' } })
    fireEvent.change(screen.getByLabelText('Max marks'), { target: { value: '20' } })
    fireEvent.change(screen.getByLabelText(/Question paper/), { target: { files: [pdf('qp.pdf')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and add sheets' }))
    await screen.findByLabelText('Answer sheet for Asha')
  }

  it('saves the details and paper as a draft first, then lists the students', async () => {
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    expect(screen.queryByLabelText('Answer sheet for Asha')).toBeNull()
    await saveDetails()
    const arg = mockStore.startWrittenTest.mock.calls[0][0]
    expect(arg.form).toMatchObject({ name: 'Unit test 3', subject: 'Physics', batch: 'NDA A', maxMarks: '20' })
    expect(arg.paperFiles).toHaveLength(1)
    expect(screen.getByText(/Neel/).textContent).toMatch(/no LWS ID/i)
    expect(screen.queryByLabelText('Answer sheet for Neel')).toBeNull()
    expect(screen.getByText('0 ready to send · 2 to add')).toBeTruthy()
  })

  it('keeps Save clickable and says what is missing, such as the question paper', async () => {
    mockStore.startWrittenTest = vi.fn(async () => ({ ok: false, error: 'Add at least one file for the question paper.' }))
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    fireEvent.change(screen.getByLabelText('Test name'), { target: { value: 'Unit test 3' } })
    const save = screen.getByRole('button', { name: 'Save and add sheets' })
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    expect(await screen.findByText('Add at least one file for the question paper.')).toBeTruthy()
    expect(mockStore.startWrittenTest.mock.calls[0][0].paperFiles).toEqual([])
  })

  it('saves each sheet as it is picked and sends what is ready, without waiting for every student', async () => {
    const onSent = vi.fn()
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={onSent} />)
    await saveDetails()
    const send = screen.getByRole('button', { name: 'Send to PYQ Vault' })
    // Clickable with nothing ready: it says why, instead of doing nothing.
    fireEvent.click(send)
    expect(await screen.findByText('No sheets uploaded yet. For a Google Drive folder, use "Send link to PYQ Vault" above.')).toBeTruthy()
    expect(mockStore.sendWrittenTest).not.toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Answer sheet for Asha'), { target: { files: [pdf('a.pdf')] } })
    await screen.findByText('Uploaded · 1 file')
    expect(mockStore.addWrittenTestPages).toHaveBeenCalledWith('wt_9', expect.objectContaining({ lwsId: 'L1' }), [expect.any(File)], null)
    expect(screen.getByText('1 ready to send · 1 to add')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 sheet to PYQ Vault' }))
    await waitFor(() => expect(onSent).toHaveBeenCalled())
    expect(mockStore.sendWrittenTest).toHaveBeenCalledWith('wt_9')
  })

  it('saves an absence at once', async () => {
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    await saveDetails()
    fireEvent.click(screen.getByLabelText('Ravi was absent'))
    await screen.findByText('0 ready to send · 1 absent · 1 to add')
    expect(mockStore.setWrittenTestAbsent).toHaveBeenCalledWith('wt_9', expect.objectContaining({ lwsId: 'L2' }), true, null)
  })

  it('locks a sheet once sent, and says where it is', async () => {
    mockStore.loadWrittenTestDetail = vi.fn(async () => ({
      sheets: [
        { lwsId: 'L1', name: 'Asha', absent: false, round: 1, publishedAt: null, files: [{ path: 'wt_1/sheets/L1/01.jpg' }] },
        { lwsId: 'L2', name: 'Ravi', absent: false, round: 2, publishedAt: null, files: [{ path: 'wt_1/sheets/L2/01.jpg' }] },
      ],
      rounds: { 1: 'graded', 2: 'waiting' }, grades: {}, scores: {}, pageUrls: {},
    }))
    const open = test({ batch: 'NDA A', paperFiles: [{ path: 'wt_1/paper/01.pdf' }] })
    render(<UploadWrittenTestModal test={open} targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    expect(await screen.findByText('Graded, to review')).toBeTruthy()
    expect(screen.getByText('With PYQ Vault')).toBeTruthy()
    expect(screen.queryByLabelText('Answer sheet for Asha')).toBeNull()
    expect(screen.queryByLabelText('Asha was absent')).toBeNull()
    expect(screen.getByText('0 ready to send · 2 sent')).toBeTruthy()
  })

  it('shows a failed upload on that student only', async () => {
    mockStore.addWrittenTestPages = vi.fn(async () => ({ ok: false, error: 'Could not upload a.pdf: timeout' }))
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    await saveDetails()
    fireEvent.change(screen.getByLabelText('Answer sheet for Asha'), { target: { files: [pdf('a.pdf')] } })
    expect((await screen.findByText(/timeout/)).textContent).toMatch(/a\.pdf/)
    expect(screen.getByText('0 ready to send · 2 to add')).toBeTruthy()
  })

  it('adds more pages after the ones already uploaded', async () => {
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    await saveDetails()
    fireEvent.change(screen.getByLabelText('Answer sheet for Asha'), { target: { files: [pdf('p1.pdf'), pdf('p2.pdf')] } })
    await screen.findByText('Uploaded · 2 files')
    fireEvent.change(screen.getByLabelText('Answer sheet for Asha'), { target: { files: [pdf('p3.pdf')] } })
    await screen.findByText('Uploaded · 3 files')
    expect(mockStore.addWrittenTestPages.mock.calls[1][3].files).toHaveLength(2)
  })

  it('shows the pages in order, removes one, and removes all', async () => {
    window.confirm = vi.fn(() => true)
    render(<UploadWrittenTestModal targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    await saveDetails()
    fireEvent.change(screen.getByLabelText('Answer sheet for Asha'), { target: { files: [pdf('p1.pdf'), pdf('p2.pdf'), pdf('p3.pdf')] } })
    await screen.findByText('Uploaded · 3 files')
    const show = screen.getByRole('button', { name: 'Show the pages for Asha' })
    expect(show.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(show)
    expect(show.getAttribute('aria-expanded')).toBe('true')
    await waitFor(() => expect(mockStore.signWrittenTestFiles).toHaveBeenCalledWith(['wt_9/sheets/L1/01.pdf', 'wt_9/sheets/L1/02.pdf', 'wt_9/sheets/L1/03.pdf']))
    expect(screen.getByText('Page 1')).toBeTruthy()
    expect(screen.getByText('Page 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove page 2 for Asha' }))
    await screen.findByText('Uploaded · 2 files')
    expect(mockStore.removeWrittenTestPage).toHaveBeenCalledWith('wt_9', expect.objectContaining({ lwsId: 'L1' }), expect.objectContaining({ lwsId: 'L1' }), 'wt_9/sheets/L1/02.pdf')
    expect(screen.queryByText('Page 3')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove all pages for Asha' }))
    await waitFor(() => expect(mockStore.removeWrittenTestSheet).toHaveBeenCalledWith('wt_9', expect.objectContaining({ lwsId: 'L1' })))
    await waitFor(() => expect(screen.queryByText(/Uploaded ·/)).toBeNull())
    expect(screen.getByText('0 ready to send · 2 to add')).toBeTruthy()
  })

  it('continues a draft with what was saved, including a student who has left the batch', async () => {
    mockStore.loadWrittenTestDetail = vi.fn(async () => ({
      sheets: [
        { lwsId: 'L1', name: 'Asha', absent: false, files: [{ path: 'wt_1/sheets/L1/01.jpg' }, { path: 'wt_1/sheets/L1/02.jpg' }] },
        { lwsId: 'L7', name: 'Zara', absent: false, files: [{ path: 'wt_1/sheets/L7/01.jpg' }] },
      ],
      grades: {}, scores: {}, pageUrls: {},
    }))
    const draft = test({ status: 'uploading', batch: 'NDA A', paperFiles: [{ path: 'wt_1/paper/01.pdf' }] })
    render(<UploadWrittenTestModal test={draft} targets={targets} mode="teacher" email="t@x.in" onClose={() => {}} onSent={() => {}} />)
    await screen.findByText('Uploaded · 2 files')
    expect(screen.queryByLabelText('Test name')).toBeNull()
    expect(screen.getByText('2 ready to send · 1 to add')).toBeTruthy()
    expect(screen.getByText(/Zara/).textContent).toMatch(/no longer in NDA A/)
    fireEvent.click(screen.getByRole('button', { name: 'Remove the sheet for Zara' }))
    await waitFor(() => expect(mockStore.removeWrittenTestSheet).toHaveBeenCalledWith('wt_1', expect.objectContaining({ lwsId: 'L7' })))
    await waitFor(() => expect(screen.queryByText(/Zara/)).toBeNull())
  })
})

describe('ReviewWrittenTestModal', () => {
  const grade = over => ({
    lwsId: 'L1', position: 1, label: '1', maxMarks: 3, aiOutcome: 'scored', aiAwarded: 2, outcome: 'scored', awarded: 2,
    earned: 'Correct formula', missing: 'Unit missing', checkThis: null, decision: null, teacherComment: null, studentNote: null, ...over,
  })
  const detail = (grades, sheet = {}) => ({
    sheets: [{ lwsId: 'L1', name: 'Asha', absent: false, graded: true, markedPages: 0, manualTotal: null, unreadableReason: null, pagesDeletedAt: null,
      round: 1, publishedAt: null, files: [{}], ...sheet }],
    grades: { L1: grades }, rounds: { 1: 'graded' }, scores: {}, pageUrls: {},
  })
  beforeEach(() => {
    mockStore.studentProfiles = { Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] }, Ravi: { name: 'Ravi', lwsId: 'L2', batches: ['NDA A'] } }
  })

  it('opens full screen, so a phone has room to review', () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade()]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByRole('dialog').className).toContain('h-[100dvh]')
  })

  it('accepts PYQ Vault\'s marks as they are', async () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade()]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText('Correct formula')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(mockStore.decideQuestion).toHaveBeenCalledWith('wt_1', expect.objectContaining({ label: '1' }), { awarded: 2, comment: '', note: '' }))
  })

  it('asks why when the marks change, and says what is left when Publish is pressed too early', async () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade()]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.queryByLabelText('Why you changed Q.1')).toBeNull()
    fireEvent.change(screen.getByLabelText('Marks for Q.1'), { target: { value: '3' } })
    expect(screen.getByLabelText('Why you changed Q.1')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Save change' })).toBeTruthy()
    const publish = screen.getByRole('button', { name: 'Publish results' })
    expect(publish.disabled).toBe(false)
    fireEvent.click(publish)
    expect(await screen.findByText(/still to review/)).toBeTruthy()
    expect(mockStore.publishWrittenTest).not.toHaveBeenCalled()
  })

  it('folds away full-marks questions PYQ Vault was sure about, and keeps the unsure one in view', () => {
    mockStore.writtenTestDetail = { wt_1: detail([
      grade(),
      grade({ label: '2', position: 2, maxMarks: 2, aiAwarded: 2, awarded: 2, earned: 'Full answer', missing: null }),
      grade({ label: '3', position: 3, maxMarks: 2, aiAwarded: 2, awarded: 2, earned: 'Faint answer', missing: null, checkThis: 'Faint ink' }),
    ]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText('To review · 2 questions')).toBeTruthy()
    expect(screen.getByText('Full marks · check')).toBeTruthy()
    expect(screen.queryByText('Full answer')).toBeNull()
    const fold = screen.getByRole('button', { name: /1 question got full marks/ })
    expect(fold).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(fold)
    expect(fold).toHaveAttribute('aria-expanded', 'true')
    expect(screen.queryByText('Full answer')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Check Q.2' }))
    expect(screen.getByText('Full answer')).toBeTruthy()
    expect(screen.getAllByRole('button', { name: 'Accept' })).toHaveLength(3)
  })

  it('publishes with full marks unopened, and the confirm says they are not checked', () => {
    mockStore.writtenTestDetail = { wt_1: detail([
      grade({ decision: 'accepted' }),
      grade({ label: '2', position: 2, maxMarks: 2, aiAwarded: 2, awarded: 2 }),
    ]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText('Nothing left to review.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Publish results' }))
    expect(screen.getByText(/1 full-mark question you did not check keeps PYQ Vault’s marks, saved as not checked by you/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Yes, publish' })).toBeTruthy()
  })

  it('publishes after a confirm that names the students with no sheet', async () => {
    const onClose = vi.fn()
    mockStore.writtenTestDetail = { wt_1: detail([grade({ decision: 'accepted' })]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish results' }))
    expect(screen.getByText(/Ravi/).textContent).toMatch(/absent/)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, publish' }))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(mockStore.publishWrittenTest).toHaveBeenCalledWith(expect.objectContaining({ id: 'wt_1' }),
      { mode: 'teacher', email: 't@x.in', missing: [{ lwsId: 'L2', name: 'Ravi' }] })
  })

  it('splits the absent by batch when several wrote the test, and warns when a whole batch has no sheet', async () => {
    mockStore.studentProfiles.Meena = { name: 'Meena', lwsId: 'L3', batches: ['NDA B'] }
    mockStore.writtenTestDetail = { wt_1: detail([grade({ decision: 'accepted' })]) }
    render(<ReviewWrittenTestModal test={test({ batch: 'NDA A, NDA B' })} mode="teacher" email="t@x.in" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Publish results' }))
    expect(screen.getByText('Absent by batch: NDA A 1 of 2, NDA B 1 of 1.')).toBeTruthy()
    expect(screen.getByText(/No sheet from anyone in NDA B/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, publish' }))
    await waitFor(() => expect(mockStore.publishWrittenTest.mock.calls[0][1].missing).toEqual([{ lwsId: 'L3', name: 'Meena' }, { lwsId: 'L2', name: 'Ravi' }]))
  })

  it('after publishing: shows published sheets read-only, offers Publish again, and no send-back', () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade({ decision: 'accepted' })], { publishedAt: '2026-12-28T10:00:00Z' }) }
    render(<ReviewWrittenTestModal test={test({ status: 'approved', publishedAt: '2026-12-28T10:00:00Z' })} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText('Published. Marks can no longer change.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Accept' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Publish again' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send back…' })).toBeNull()
  })

  it('sends the test back only with a reason', async () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade()]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send back…' }))
    const send = screen.getByRole('button', { name: 'Send back to PYQ Vault' })
    expect(send.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Why send it back'), { target: { value: 'Q.4 scheme is wrong' } })
    fireEvent.click(send)
    await waitFor(() => expect(mockStore.sendBackWrittenTest).toHaveBeenCalledWith('wt_1', 'Q.4 scheme is wrong'))
  })

  it("shows the student's chapter bars from the current marks, and the class's pooled bars on request", () => {
    const tagged = test({ maxMarks: 6, scheme: { questions: [{ label: '1', maxMarks: 3, chapter: 'Optics' }, { label: '2', maxMarks: 3, chapter: 'Waves' }], choices: [] } })
    const d = detail([grade(), grade({ position: 2, label: '2', awarded: 1, aiAwarded: 1 })])
    d.sheets.push({ ...d.sheets[0], lwsId: 'L2', name: 'Ravi' })
    d.grades.L2 = [grade({ lwsId: 'L2', awarded: 3, aiAwarded: 3 }), grade({ lwsId: 'L2', position: 2, label: '2', awarded: 3, aiAwarded: 3 })]
    mockStore.writtenTestDetail = { wt_1: d }
    render(<ReviewWrittenTestModal test={tagged} mode="teacher" email="t@x.in" onClose={() => {}} />)
    const mine = within(screen.getByRole('list', { name: 'Chapter-wise strength' })).getAllByRole('listitem').map(li => li.textContent)
    expect(mine).toEqual([expect.stringMatching(/Waves.*1 \/ 3.*33%/), expect.stringMatching(/Optics.*2 \/ 3.*67%/)])
    expect(screen.queryByRole('list', { name: 'The class, chapter by chapter' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /the class, chapter by chapter/i }))
    const cls = within(screen.getByRole('list', { name: 'The class, chapter by chapter' })).getAllByRole('listitem').map(li => li.textContent)
    expect(cls).toEqual([expect.stringMatching(/Waves.*4 \/ 6.*67%.*2 students/), expect.stringMatching(/Optics.*5 \/ 6.*83%.*2 students/)])
  })

  // The student's answer under each question, cut from the marked page by
  // where PYQ Vault put that question's marks (2026-12-28).
  it("shows the student's answer cut from the marked page, and says when a question has none", () => {
    const d = detail([grade(), grade({ position: 2, label: '2', aiOutcome: 'not_attempted', aiAwarded: null, outcome: 'not_attempted', awarded: null, earned: '', missing: '' })], { markedPages: 1 })
    d.pageUrls = { 'wt_1/marked/L1/01.jpg': 'https://signed/p1' }
    d.marks = { L1: [{ label: '1', page: 1, kind: 'tick', x: 30, y: 40, w: null, h: null, toX: null, toY: null }, { label: '1', page: 1, kind: 'score', x: 60, y: 40, w: null, h: null, toX: null, toY: null }] }
    mockStore.writtenTestDetail = { wt_1: d }
    render(<ReviewWrittenTestModal test={test({ maxMarks: 6, scheme: { questions: [], choices: [] } })} mode="teacher" email="t@x.in" onClose={() => {}} />)
    const link = screen.getByRole('link', { name: "Q.1: the student's answer on page 1. Open the page full size" })
    expect(link.getAttribute('href')).toBe('https://signed/p1')
    const img = link.querySelector('img')
    expect(img.getAttribute('src')).toBe('https://signed/p1')
    // Safari never loaded a lazy image that sat, zero-high, outside the strip
    // (2026-12-28, iPhone): the image loads at once and has its full size.
    expect(img.getAttribute('loading')).not.toBe('lazy')
    expect(img.style.height).toMatch(/%$/)
    expect(within(link).getByText('2/3')).toBeTruthy()
    expect(screen.getByText('No answer on the pages')).toBeTruthy()
  })

  it('cuts a long answer short until the teacher opens it', () => {
    const d = detail([grade()], { markedPages: 2 })
    d.pageUrls = { 'wt_1/marked/L1/01.jpg': 'https://signed/p1', 'wt_1/marked/L1/02.jpg': 'https://signed/p2' }
    const mk = (page, kind, y) => ({ label: '1', page, kind, x: 50, y, w: null, h: null, toX: null, toY: null })
    d.marks = { L1: [mk(1, 'tick', 30), mk(1, 'tick', 80), mk(2, 'score', 20)] }
    mockStore.writtenTestDetail = { wt_1: d }
    render(<ReviewWrittenTestModal test={test({ maxMarks: 3, scheme: { questions: [], choices: [] } })} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText(/2 pages/)).toBeTruthy()
    const more = screen.getByRole('button', { name: 'Show whole answer' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(more)
    expect(screen.getByRole('button', { name: 'Show less' }).getAttribute('aria-expanded')).toBe('true')
    expect(screen.getAllByRole('link', { name: /the student's answer on page/ })).toHaveLength(2)
  })

  it('shows no chapter bars for a test with no chapters', () => {
    mockStore.writtenTestDetail = { wt_1: detail([grade()]) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.queryByRole('list', { name: 'Chapter-wise strength' })).toBeNull()
    expect(screen.queryByRole('button', { name: /the class, chapter by chapter/i })).toBeNull()
  })

  it('asks for a typed total when the sheet could not be read', async () => {
    mockStore.writtenTestDetail = { wt_1: detail([], { graded: false, unreadableReason: 'pages too dark' }) }
    render(<ReviewWrittenTestModal test={test()} mode="teacher" email="t@x.in" onClose={() => {}} />)
    expect(screen.getByText(/pages too dark/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Total marks'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save total' }))
    await waitFor(() => expect(mockStore.setSheetTotal).toHaveBeenCalledWith('wt_1', 'L1', 4, ''))
  })
})

describe('Google Drive link for the whole class', () => {
  const link = 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp'
  const draft = over => test({ status: 'uploading', rounds: [], paperFiles: [{ path: 'p' }], driveLink: null, drivePulledAt: null, ...over })
  beforeEach(() => {
    mockStore.studentProfiles = { Asha: { name: 'Asha', lwsId: 'L1', batches: ['NDA A'] } }
    mockStore.loadWrittenTestDetail = vi.fn(async () => ({ sheets: [], rounds: {} }))
    mockStore.setWrittenTestDriveLink = vi.fn(async (id, l) => ({ ok: true, link: l }))
  })
  const open = t => render(<UploadWrittenTestModal targets={[]} mode="teacher" email="t@x.in" test={t} onClose={() => {}} onSent={() => {}} />)

  it('sends the link and then shows it as sent, with a way to change it', async () => {
    open(draft())
    fireEvent.change(await screen.findByLabelText('Google Drive folder link'), { target: { value: link } })
    fireEvent.click(screen.getByRole('button', { name: 'Send link to PYQ Vault' }))
    await waitFor(() => expect(mockStore.setWrittenTestDriveLink).toHaveBeenCalledWith('wt_1', link))
    expect(await screen.findByText(/Link sent/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Open the folder/ }).getAttribute('href')).toBe(link)
    fireEvent.click(screen.getByRole('button', { name: 'Change link' }))
    expect(screen.getByLabelText('Google Drive folder link').value).toBe(link)
  })

  it('shows why a link was refused and keeps what was typed', async () => {
    mockStore.setWrittenTestDriveLink = vi.fn(async () => ({ ok: false, error: 'That is a link to one file.' }))
    open(draft())
    fireEvent.change(await screen.findByLabelText('Google Drive folder link'), { target: { value: 'x' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send link to PYQ Vault' }))
    expect(await screen.findByText('That is a link to one file.')).toBeTruthy()
    expect(screen.getByLabelText('Google Drive folder link').value).toBe('x')
  })

  it('asks PYQ Vault to look again when more photos were added, picked up or not', async () => {
    const { unmount } = open(draft({ driveLink: link, drivePulledAt: '2026-12-30T10:00:00Z' }))
    fireEvent.click(await screen.findByRole('button', { name: "I've added more photos" }))
    await waitFor(() => expect(mockStore.setWrittenTestDriveLink).toHaveBeenCalledWith('wt_1', link))
    expect(await screen.findByText(/PYQ Vault will check the folder for new photos/)).toBeTruthy()
    expect(screen.queryByText(/is sorting the photos/)).toBeNull()
    unmount()
    open(draft({ driveLink: link }))
    expect(await screen.findByRole('button', { name: "I've added more photos" })).toBeTruthy()
  })

  // "No sheets uploaded yet" under a link that was already sent read as if the
  // link had failed (2026-12-30).
  it('says the link is already with PYQ Vault when Send is tapped with no sheets', async () => {
    open(draft({ driveLink: link }))
    fireEvent.click(await screen.findByRole('button', { name: 'Send to PYQ Vault' }))
    expect(await screen.findByText('Your Drive link is already with PYQ Vault. You can close this.')).toBeTruthy()
    expect(screen.queryByText(/No sheets uploaded yet/)).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('knows a link sent or removed in the same sitting', async () => {
    open(draft())
    const send = await screen.findByRole('button', { name: 'Send to PYQ Vault' })
    fireEvent.click(send)
    expect(await screen.findByText(/No sheets uploaded yet/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Google Drive folder link'), { target: { value: link } })
    fireEvent.click(screen.getByRole('button', { name: 'Send link to PYQ Vault' }))
    await screen.findByText('Link sent to PYQ Vault.')
    expect(screen.queryByText(/No sheets uploaded yet/)).toBeNull()
    fireEvent.click(send)
    expect(await screen.findByText(/already with PYQ Vault/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove link' }))
    await screen.findByLabelText('Google Drive folder link')
    expect(screen.queryByText(/already with PYQ Vault/)).toBeNull()
    fireEvent.click(send)
    expect(await screen.findByText(/No sheets uploaded yet/)).toBeTruthy()
  })

  it('says so when PYQ Vault could not be told about the new photos', async () => {
    mockStore.setWrittenTestDriveLink = vi.fn(async () => ({ ok: false, error: 'not your written test' }))
    open(draft({ driveLink: link, drivePulledAt: '2026-12-30T10:00:00Z' }))
    fireEvent.click(await screen.findByRole('button', { name: "I've added more photos" }))
    expect(await screen.findByText('not your written test')).toBeTruthy()
    expect(screen.queryByText(/will check the folder/)).toBeNull()
  })

  it('can take back a link not picked up yet, but not one being sorted', async () => {
    const { unmount } = open(draft({ driveLink: link }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove link' }))
    await waitFor(() => expect(mockStore.setWrittenTestDriveLink).toHaveBeenCalledWith('wt_1', null))
    expect(await screen.findByLabelText('Google Drive folder link')).toBeTruthy()
    unmount()
    open(draft({ driveLink: link, drivePulledAt: '2026-12-30T10:00:00Z' }))
    expect(await screen.findByText(/sorting the photos/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove link' })).toBeNull()
  })
})
