import { render, screen, fireEvent, waitFor, within } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

let mockStore
vi.mock('../../../store/useStore', () => ({ default: (selector) => selector(mockStore) }))

let mockClient
vi.mock('../../../lib/supabase', () => ({ get supabase() { return mockClient } }))

const mockLoad = vi.fn()
const mockAddNote = vi.fn()
const mockSend = vi.fn()
const mockStatus = vi.fn()
vi.mock('../../../lib/fees/feesData', () => ({
  loadFeesData: (...a) => mockLoad(...a),
  addCallNote: (...a) => mockAddNote(...a),
  sendFeeGroup: (...a) => mockSend(...a),
  loadTemplateStatus: (...a) => mockStatus(...a),
  istToday: () => '2026-12-16',
}))

import FeesPage from '../index'

const student = (n, over = {}) => ({
  lws_id: `LWS-${n}`, canonical_name: `Student ${n}`, branch: 'APJ', account_status: 'Active',
  mobile: `98765432${String(n).padStart(2, '0')}`, parent_mobiles: [`91234567${String(n).padStart(2, '0')}`], ...over,
})

// 1: due in 5 days (before-5). 2: 10 days late (overdue-2). 3: 137 days late (call list).
function data(over = {}) {
  return {
    lastImport: { report_date: '2026-12-16', imported_at: '2026-12-16T04:00:00Z', unmatched: [{ reg_no: '999', eis_branch: 'LWS', amount: 4000, oldest_due: '2026-01-01' }], problems: [] },
    students: [
      student(1, { added_by: 'Ravi Nagpurkar' }),
      student(2, { branch: 'LWS Pune', added_by: 'Chaitanya Takale' }),
      student(3, { added_by: 'Ravi Nagpurkar' }),
    ],
    dues: [
      { lws_id: 'LWS-1', due_date: '2026-12-21', amount: 25000 },
      { lws_id: 'LWS-2', due_date: '2026-12-06', amount: 12000 },
      { lws_id: 'LWS-3', due_date: '2026-08-01', amount: 30000 },
    ],
    reminders: [],
    notes: [],
    ...over,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mockStore = { isSuperadmin: true, whatsappFlows: {} }
  mockClient = { auth: { getSession: () => Promise.resolve({ data: { session: { user: { email: 'owner@example.com' } } } }) } }
  mockLoad.mockResolvedValue(data())
  mockStatus.mockResolvedValue({ shared: true, configured: { feeBefore: true, feeOverdue: true } })
  mockSend.mockResolvedValue({ ok: true, sent: 1, failed: 0, skipped: 0, alreadySent: 0, lines: [] })
})

async function renderLoaded() {
  render(<FeesPage />)
  await screen.findByRole('tab', { name: /reminders today/i })
}

describe('FeesPage — who may see it', () => {
  it('shows nothing of the fees to anyone but the superadmin or fee staff', () => {
    mockStore.isSuperadmin = false
    render(<FeesPage />)
    expect(screen.getByText(/only the superadmin/i)).toBeInTheDocument()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('asks for the live site when signed out (local admin has no session)', async () => {
    mockClient = { auth: { getSession: () => Promise.resolve({ data: { session: null } }) } }
    render(<FeesPage />)
    expect(await screen.findByText(/sign in on the live site/i)).toBeInTheDocument()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('asks for the live site when there is no database connection (local admin)', () => {
    mockClient = null
    render(<FeesPage />)
    expect(screen.getByText(/sign in on the live site/i)).toBeInTheDocument()
    expect(mockLoad).not.toHaveBeenCalled()
  })

  it('says so when the data cannot be read, rather than showing nobody owing', async () => {
    mockLoad.mockRejectedValue(new Error('permission denied'))
    render(<FeesPage />)
    expect(await screen.findByText(/could not load fees: permission denied/i)).toBeInTheDocument()
  })
})

describe('FeesPage — overview', () => {
  it('shows when the EIS data was taken', async () => {
    await renderLoaded()
    expect(screen.getByText(/EIS reports of 16 Dec 2026/)).toBeInTheDocument()
  })

  it('warns, and stops sending, when the data is older than yesterday', async () => {
    mockLoad.mockResolvedValue(data({ lastImport: { ...data().lastImport, report_date: '2026-12-13' } }))
    await renderLoaded()
    expect(screen.getByText(/3 days old/i)).toBeInTheDocument()
    for (const b of screen.getAllByRole('button', { name: /^send \d+/i })) expect(b).toBeDisabled()
  })

  it('names the EIS students the tracker does not hold', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByText(/1 EIS student not in the tracker/i))
    expect(screen.getByText('999')).toBeInTheDocument()
  })
})

describe('FeesPage — reminders today', () => {
  it('lists each reminder with its step, amount and masked number', async () => {
    await renderLoaded()
    const before = screen.getByRole('region', { name: /before the due date/i })
    expect(within(before).getByText('Student 1')).toBeInTheDocument()
    expect(within(before).getByText('5 days before')).toBeInTheDocument()
    expect(within(before).getByText('₹25,000')).toBeInTheDocument()
    expect(within(before).getByText(/Parent ••••6701/)).toBeInTheDocument()

    const overdue = screen.getByRole('region', { name: /overdue/i })
    expect(within(overdue).getByText('Student 2')).toBeInTheDocument()
    expect(within(overdue).getByText('Overdue, reminder 2 of 4')).toBeInTheDocument()
    // Student 3 is past 90 days: call list, no WhatsApp.
    expect(screen.queryByRole('region', { name: /overdue/i }).textContent).not.toMatch(/Student 3/)
  })

  it('asks once before sending, then sends the section and reloads', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 before-due reminder' }))
    expect(mockSend).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /yes, send/i }))
    await waitFor(() => expect(mockSend).toHaveBeenCalledWith(mockClient, { which: 'before', lwsIds: ['LWS-1'] }))
    expect(await screen.findByText(/sent 1/i)).toBeInTheDocument()
    await waitFor(() => expect(mockLoad).toHaveBeenCalledTimes(2))
  })

  it('sends a test of the first reminder to a number you give, logging nothing', async () => {
    await renderLoaded()
    const before = screen.getByRole('region', { name: /before the due date/i })
    fireEvent.change(within(before).getByLabelText(/test number/i), { target: { value: '9000000001' } })
    fireEvent.click(within(before).getByRole('button', { name: /send test/i }))
    await waitFor(() => expect(mockSend).toHaveBeenCalledWith(mockClient, { which: 'before', lwsIds: ['LWS-1'], redirectTo: '9000000001' }))
  })

  it('keeps the button, disabled, while a template is not set', async () => {
    mockStatus.mockResolvedValue({ shared: true, configured: { feeBefore: false, feeOverdue: true } })
    await renderLoaded()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send 1 before-due reminder' })).toBeDisabled())
    expect(screen.getByText(/WABRIDGE_FEE_BEFORE_TEMPLATE_ID/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Send 1 overdue reminder' })).toBeEnabled()
  })

  it('keeps the button, disabled, while the flow is switched off', async () => {
    mockStore.whatsappFlows = { feeOverdue: { enabled: false } }
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'Send 1 overdue reminder' })).toBeDisabled()
    expect(screen.getByText(/Fee overdue is switched off/i)).toBeInTheDocument()
  })

  it('does not offer a reminder already sent', async () => {
    mockLoad.mockResolvedValue(data({ reminders: [{ id: 'r1', lws_id: 'LWS-1', due_date: '2026-12-21', step: 'before-5', kind: 'before', amount: 25000, recipient_role: 'parent', mobile: '919123456701', sent_on: '2026-12-16', status: 'sent', created_at: '2026-12-16T04:00:00Z' }] }))
    await renderLoaded()
    expect(screen.queryByRole('button', { name: /before-due reminder/ })).toBeNull()
  })
})

describe('FeesPage — call list', () => {
  it('lists students over 90 days late and saves a call note', async () => {
    mockAddNote.mockResolvedValue({ id: 'n1', lws_id: 'LWS-3', note: 'Father pays on 20 Dec', created_by: 'owner@example.com', created_at: '2026-12-16T05:00:00Z' })
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /call list/i }))
    const row = screen.getByText('Student 3').closest('tr')
    expect(within(row).getByText('137')).toBeInTheDocument()
    fireEvent.click(within(row).getByRole('button', { name: /add call note for student 3/i }))
    fireEvent.change(screen.getByLabelText(/call note for student 3/i), { target: { value: 'Father pays on 20 Dec' } })
    fireEvent.click(screen.getByRole('button', { name: /save note/i }))
    await waitFor(() => expect(mockAddNote).toHaveBeenCalledWith(mockClient, 'LWS-3', 'Father pays on 20 Dec', 'owner@example.com'))
    expect(await screen.findByText('Father pays on 20 Dec')).toBeInTheDocument()
  })
})

describe('FeesPage — other tabs', () => {
  it('shows overdue ageing by branch', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /^overdue/i }))
    const row = screen.getByText('91–180').closest('tr')
    expect(within(row).getAllByRole('cell').map(c => c.textContent)).toEqual(['0', '1', '₹30,000', 'Call list'])
  })

  it('shows the next 30 days of instalments', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /upcoming/i }))
    expect(screen.getByText('21 Dec 2026')).toBeInTheDocument()
  })

  it('shows the reminder log', async () => {
    mockLoad.mockResolvedValue(data({ reminders: [{ id: 'r1', lws_id: 'LWS-2', due_date: '2026-12-06', step: 'overdue-1', kind: 'overdue', amount: 12000, recipient_role: 'parent', mobile: '919123456702', sent_on: '2026-12-09', status: 'failed', detail: 'invalid number', created_at: '2026-12-09T04:00:00Z' }] }))
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /reminder log/i }))
    expect(screen.getByText(/invalid number/)).toBeInTheDocument()
  })
})

describe('FeesPage — branch filter', () => {
  const pick = (branch) => fireEvent.change(screen.getByLabelText('Branch'), { target: { value: branch } })
  const tileSub = (label) => screen.getByText(label).parentElement.textContent

  it('offers every branch that has fees, and all of them by default', async () => {
    await renderLoaded()
    const options = within(screen.getByLabelText('Branch')).getAllByRole('option').map(o => o.textContent)
    expect(options).toEqual(['All branches', 'APJ', 'LWS Pune'])
    expect(screen.getByLabelText('Branch')).toHaveValue('all')
  })

  it("shows only the chosen branch's reminders, and sends only those", async () => {
    mockLoad.mockResolvedValue(data({
      students: [...data().students, student(4)],
      dues: [...data().dues, { lws_id: 'LWS-4', due_date: '2026-12-06', amount: 8000 }],
    }))
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'Send 2 overdue reminders' })).toBeInTheDocument()
    pick('APJ')
    expect(screen.getByRole('tab', { name: /reminders today \(2\)/i })).toBeInTheDocument()
    expect(screen.queryByText('Student 2')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Send 1 overdue reminder' }))
    fireEvent.click(screen.getByRole('button', { name: /yes, send/i }))
    await waitFor(() => expect(mockSend).toHaveBeenCalledWith(mockClient, { which: 'overdue', lwsIds: ['LWS-4'] }))
  })

  it('totals the tiles for the chosen branch', async () => {
    await renderLoaded()
    expect(tileSub('Due in next 15 days')).toMatch(/1 students?/)
    pick('LWS Pune')
    expect(tileSub('Due in next 15 days')).toMatch(/0 students/)
    expect(tileSub('Overdue up to 90 days')).toMatch(/1 students?/)
  })

  it('filters the call list and the reminder log', async () => {
    mockLoad.mockResolvedValue(data({ reminders: [{ id: 'r1', lws_id: 'LWS-2', due_date: '2026-12-06', step: 'overdue-1', kind: 'overdue', amount: 12000, recipient_role: 'parent', mobile: '919123456702', sent_on: '2026-12-09', status: 'failed', detail: 'invalid number', created_at: '2026-12-09T04:00:00Z' }] }))
    await renderLoaded()
    pick('LWS Pune')
    fireEvent.click(screen.getByRole('tab', { name: /call list/i }))
    expect(screen.queryByText('Student 3')).toBeNull()
    pick('APJ')
    fireEvent.click(screen.getByRole('tab', { name: /reminder log/i }))
    expect(screen.queryByText(/invalid number/)).toBeNull()
  })

  it('filters the EIS students the tracker does not hold by their EIS branch', async () => {
    await renderLoaded()
    pick('APJ')
    expect(screen.queryByText(/EIS student not in the tracker/i)).toBeNull()
    pick('LWS Pune')
    expect(screen.getByText(/1 EIS student not in the tracker/i)).toBeInTheDocument()
  })
})

describe('FeesPage — Added by', () => {
  const pickAddedBy = (v) => fireEvent.change(screen.getByLabelText('Added by'), { target: { value: v } })

  it('shows who added each student on every list', async () => {
    mockLoad.mockResolvedValue(data({ reminders: [{ id: 'r1', lws_id: 'LWS-2', due_date: '2026-12-06', step: 'overdue-1', kind: 'overdue', amount: 12000, recipient_role: 'parent', mobile: '919123456702', sent_on: '2026-12-09', status: 'sent', created_at: '2026-12-09T04:00:00Z' }] }))
    await renderLoaded()
    const before = screen.getByRole('region', { name: /before the due date/i })
    expect(within(before).getByRole('columnheader', { name: 'Added by' })).toBeInTheDocument()
    expect(within(screen.getByText('Student 1').closest('tr')).getByText('Ravi Nagpurkar')).toBeInTheDocument()
    for (const [tabName, who, added] of [
      [/upcoming/i, 'Student 1', 'Ravi Nagpurkar'],
      [/^overdue/i, 'Student 2', 'Chaitanya Takale'],
      [/call list/i, 'Student 3', 'Ravi Nagpurkar'],
      [/reminder log/i, 'Student 2', 'Chaitanya Takale'],
    ]) {
      fireEvent.click(screen.getByRole('tab', { name: tabName }))
      expect(within(screen.getByText(who).closest('tr')).getByText(added)).toBeInTheDocument()
    }
  })

  it('offers each name, everyone by default for the superadmin', async () => {
    await renderLoaded()
    const options = within(screen.getByLabelText('Added by')).getAllByRole('option').map(o => o.textContent)
    expect(options).toEqual(['Added by: anyone', 'Chaitanya Takale', 'Ravi Nagpurkar'])
    expect(screen.getByLabelText('Added by')).toHaveValue('all')
  })

  it("filters reminders, tiles and lists to one person's students", async () => {
    await renderLoaded()
    pickAddedBy('Chaitanya Takale')
    expect(screen.queryByText('Student 1')).toBeNull()
    expect(screen.getByText('Student 2')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('tab', { name: /call list/i }))
    expect(screen.queryByText('Student 3')).toBeNull()
  })

  it('hides the EIS students not in the tracker unless everyone is shown (nobody added them here)', async () => {
    await renderLoaded()
    pickAddedBy('Ravi Nagpurkar')
    expect(screen.queryByText(/EIS student not in the tracker/i)).toBeNull()
  })
})

describe('FeesPage — fee collection staff', () => {
  const STAFF = { name: 'Ravi Nagpurkar' }
  beforeEach(() => {
    mockStore.isSuperadmin = false
    mockClient = { auth: { getSession: () => Promise.resolve({ data: { session: { user: { email: 'ravi@example.com' } } } }) } }
  })

  async function renderStaff() {
    render(<FeesPage staff={STAFF} />)
    await screen.findByRole('tab', { name: /reminders today/i })
  }

  it('opens for a teacher with the fee collection permission', async () => {
    await renderStaff()
    expect(mockLoad).toHaveBeenCalled()
    expect(screen.queryByText(/only the superadmin/i)).toBeNull()
  })

  it('opens on their own students, and can show everyone', async () => {
    await renderStaff()
    expect(screen.getByLabelText('Added by')).toHaveValue('Ravi Nagpurkar')
    expect(screen.getByText('Student 1')).toBeInTheDocument()
    expect(screen.queryByText('Student 2')).toBeNull()
    fireEvent.change(screen.getByLabelText('Added by'), { target: { value: 'all' } })
    expect(screen.getByText('Student 2')).toBeInTheDocument()
  })

  it('cannot send reminders, not even a test, and never asks for the WhatsApp setup', async () => {
    await renderStaff()
    fireEvent.change(screen.getByLabelText('Added by'), { target: { value: 'all' } })
    expect(screen.queryByRole('button', { name: /^send/i })).toBeNull()
    expect(screen.queryByLabelText(/test number/i)).toBeNull()
    expect(mockStatus).not.toHaveBeenCalled()
    expect(screen.getByText('5 days before')).toBeInTheDocument()
  })

  it('can add a call note, in their own name', async () => {
    mockAddNote.mockResolvedValue({ id: 'n1', lws_id: 'LWS-3', note: 'Pays Friday', created_by: 'ravi@example.com', created_at: '2026-12-16T05:00:00Z' })
    await renderStaff()
    fireEvent.click(screen.getByRole('tab', { name: /call list/i }))
    fireEvent.click(screen.getByRole('button', { name: /add call note for student 3/i }))
    fireEvent.change(screen.getByLabelText(/call note for student 3/i), { target: { value: 'Pays Friday' } })
    fireEvent.click(screen.getByRole('button', { name: /save note/i }))
    await waitFor(() => expect(mockAddNote).toHaveBeenCalledWith(mockClient, 'LWS-3', 'Pays Friday', 'ravi@example.com'))
  })

  it('does not show the link to share; the superadmin does', async () => {
    await renderStaff()
    expect(screen.queryByText(/nda-tracker|\/fees$/)).toBeNull()
    expect(screen.queryByRole('button', { name: /copy/i })).toBeNull()
  })
})

describe('FeesPage — link for the fee collection staff', () => {
  it('shows the superadmin a copyable /fees link', async () => {
    await renderLoaded()
    expect(screen.getByText(/\/fees$/)).toBeInTheDocument()
  })
})

describe('FeesPage — students who have left', () => {
  // 5: blocked, 137 days late (LWS Pune). 6: quit, due in 5 days (APJ).
  const withLeft = (over = {}) => data({
    students: [
      ...data().students,
      student(5, { branch: 'LWS Pune', account_status: 'Block' }),
      student(6, { account_status: 'Quit' }),
    ],
    dues: [
      ...data().dues,
      { lws_id: 'LWS-5', due_date: '2026-08-01', amount: 40000 },
      { lws_id: 'LWS-6', due_date: '2026-12-21', amount: 9000 },
    ],
    ...over,
  })
  const toggle = () => screen.getByRole('checkbox', { name: /show students who have left/i })
  const tileSub = (label) => screen.getByText(label).parentElement.textContent

  beforeEach(() => { mockLoad.mockResolvedValue(withLeft()) })

  it('leaves them off the tiles and every list by default, and says how many', async () => {
    await renderLoaded()
    expect(toggle()).not.toBeChecked()
    expect(toggle().closest('label').textContent).toMatch(/\(2\)/)
    expect(tileSub('Overdue over 90 days')).toMatch(/1 students?/)
    expect(tileSub('Due in next 15 days')).toMatch(/1 students?/)
    fireEvent.click(screen.getByRole('tab', { name: /^overdue/i }))
    const list = screen.getByRole('region', { name: /every overdue student/i })
    expect(within(list).getByText(/every overdue student \(2\)/i)).toBeInTheDocument()
    expect(within(list).queryByText('Student 5')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: /upcoming/i }))
    expect(screen.queryByText('Student 6')).toBeNull()
  })

  it('shows them, marked Left, when asked', async () => {
    await renderLoaded()
    fireEvent.click(toggle())
    expect(tileSub('Overdue over 90 days')).toMatch(/2 students/)
    fireEvent.click(screen.getByRole('tab', { name: /^overdue/i }))
    const row = within(screen.getByRole('region', { name: /every overdue student/i })).getByText('Student 5').closest('tr')
    expect(within(row).getByText('Left')).toBeInTheDocument()
    const current = screen.getByText('Student 3').closest('tr')
    expect(within(current).queryByText('Left')).toBeNull()
  })

  it('uses the one page switch on the call list too, with no switch of its own', async () => {
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /call list/i }))
    expect(screen.queryByRole('checkbox', { name: /hide blocked/i })).toBeNull()
    expect(screen.getByRole('tab', { name: /call list \(1\)/i })).toBeInTheDocument()
    expect(screen.queryByText('Student 5')).toBeNull()
    fireEvent.click(toggle())
    expect(screen.getByRole('tab', { name: /call list \(2\)/i })).toBeInTheDocument()
    const row = screen.getByText('Student 5').closest('tr')
    expect(within(row).getByText('Left')).toBeInTheDocument()
  })

  it('never offers them a WhatsApp reminder, even when shown', async () => {
    await renderLoaded()
    fireEvent.click(toggle())
    const before = screen.getByRole('region', { name: /before the due date/i })
    expect(within(before).queryByText('Student 6')).toBeNull()
  })

  it('counts only the left students in the chosen branch', async () => {
    await renderLoaded()
    fireEvent.change(screen.getByLabelText('Branch'), { target: { value: 'APJ' } })
    expect(toggle().closest('label').textContent).toMatch(/\(1\)/)
  })

  it('keeps their past reminders in the log', async () => {
    mockLoad.mockResolvedValue(withLeft({ reminders: [{ id: 'r9', lws_id: 'LWS-5', due_date: '2026-08-01', step: 'overdue-4', kind: 'overdue', amount: 40000, recipient_role: 'parent', mobile: '919123456705', sent_on: '2026-08-25', status: 'sent', created_at: '2026-08-25T04:00:00Z' }] }))
    await renderLoaded()
    fireEvent.click(screen.getByRole('tab', { name: /reminder log/i }))
    expect(screen.getByText('Student 5')).toBeInTheDocument()
  })
})
