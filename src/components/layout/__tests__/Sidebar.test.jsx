import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import Sidebar from '../Sidebar'
import { ModeContext } from '../../../context/ModeContext'

const state = {
  activePage: 'dashboard',
  setActivePage: vi.fn(),
  exams: [],
  studentProfiles: {},
  isSuperadmin: false,
}
vi.mock('../../../store/useStore', () => ({
  default: selector => selector(state),
}))

function renderAs(mode = 'admin', props = {}) {
  return render(
    <ModeContext.Provider value={mode}>
      <Sidebar {...props} />
    </ModeContext.Provider>,
  )
}

const quickLinks = () => screen.getByRole('navigation', { name: 'Quick links' })

describe('Sidebar — mobile bottom bar', () => {
  beforeEach(() => {
    state.activePage = 'dashboard'
    state.isSuperadmin = false
    state.setActivePage.mockClear()
  })

  // Every page used to sit in one row: 14 buttons on a 390px phone pushed the
  // page sideways and the bar off-screen. Four links + More fit.
  it('shows four main links and a More button for an admin', () => {
    renderAs('admin')
    const labels = within(quickLinks()).getAllByRole('button').map(b => b.textContent)
    expect(labels).toEqual([
      expect.stringContaining('Dashboard'),
      expect.stringContaining('Exams'),
      expect.stringContaining('Students'),
      expect.stringContaining('Attendance'),
      expect.stringContaining('More'),
    ])
  })

  it("leads with a teacher's own lectures", () => {
    renderAs('teacher')
    const labels = within(quickLinks()).getAllByRole('button').map(b => b.textContent)
    expect(labels).toHaveLength(5)
    expect(labels[0]).toContain('My Lectures')
    expect(labels[4]).toContain('More')
  })

  it('More opens the full menu, which reaches every page', () => {
    renderAs('admin')
    expect(screen.queryByRole('dialog', { name: 'Menu' })).not.toBeInTheDocument()

    const more = within(quickLinks()).getByRole('button', { name: /more/i })
    expect(more).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(more)

    expect(more).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('dialog', { name: 'Menu' })
    fireEvent.click(within(menu).getByRole('button', { name: /settings/i }))
    expect(state.setActivePage).toHaveBeenCalledWith('settings')
  })

  it('marks More as current when the open page is not one of the four', () => {
    state.activePage = 'settings'
    renderAs('admin')
    const more = within(quickLinks()).getByRole('button', { name: /more/i })
    expect(more).toHaveAttribute('aria-current', 'page')
    expect(within(quickLinks()).getByRole('button', { name: /dashboard/i }))
      .not.toHaveAttribute('aria-current')
  })

  it('marks the main link as current when its page is open', () => {
    state.activePage = 'students'
    renderAs('admin')
    expect(within(quickLinks()).getByRole('button', { name: /students/i }))
      .toHaveAttribute('aria-current', 'page')
    expect(within(quickLinks()).getByRole('button', { name: /more/i }))
      .not.toHaveAttribute('aria-current')
  })
})

// Monthly Reports is admin-only unless the teacher holds the "reports" switch
// from Settings → Teachers. Read + local download only, so it sends nothing.
describe('Sidebar — Monthly Reports', () => {
  beforeEach(() => {
    state.activePage = 'dashboard'
    state.isSuperadmin = false
  })

  const reportsLinks = () => screen.queryAllByRole('button', { name: /Monthly Reports/ })

  it('shows it to an admin', () => {
    renderAs('admin')
    expect(reportsLinks().length).toBeGreaterThan(0)
  })

  it('hides it from a teacher without the reports permission', () => {
    renderAs('teacher', { grants: ['timetable'] })
    expect(reportsLinks()).toHaveLength(0)
  })

  it('shows it to a teacher who holds the reports permission', () => {
    renderAs('teacher', { grants: ['reports'] })
    expect(reportsLinks().length).toBeGreaterThan(0)
  })

  it('still hides admin-only pages the permission does not cover', () => {
    renderAs('teacher', { grants: ['reports'] })
    expect(screen.queryAllByRole('button', { name: /Settings/ })).toHaveLength(0)
  })
})

describe('Sidebar — Fees', () => {
  beforeEach(() => { state.activePage = 'dashboard' })

  it('shows Fees to the superadmin', () => {
    state.isSuperadmin = true
    renderAs('admin')
    expect(screen.getAllByRole('button', { name: /fees/i }).length).toBeGreaterThan(0)
  })

  it('hides Fees from the shared admin login and from teachers', () => {
    state.isSuperadmin = false
    renderAs('admin')
    expect(screen.queryByRole('button', { name: /fees/i })).toBeNull()
    renderAs('teacher')
    expect(screen.queryByRole('button', { name: /fees/i })).toBeNull()
  })

  it('shows Fees to a teacher who holds the fee collection permission', () => {
    state.isSuperadmin = false
    renderAs('teacher', { grants: ['fees'] })
    expect(screen.getAllByRole('button', { name: /fees/i }).length).toBeGreaterThan(0)
  })

  it('the permission does not open Fees to the shared admin login', () => {
    state.isSuperadmin = false
    renderAs('admin', { grants: ['fees'] })
    expect(screen.queryByRole('button', { name: /fees/i })).toBeNull()
  })
})

// Staff is superadmin's page of everyone who works here (it was Teachers until
// 2026-12-21); My Page is a teacher's own
// copy of the same page. A plain admin gets neither (owner, 2026-12-08).
describe('Sidebar — Staff / My Page', () => {
  beforeEach(() => {
    state.activePage = 'dashboard'
    state.isSuperadmin = false
  })

  const links = name => screen.queryAllByRole('button', { name })

  it('shows Staff to superadmin', () => {
    state.isSuperadmin = true
    renderAs('admin')
    expect(links(/^🧑‍🏫\s*Staff$/).length).toBeGreaterThan(0)
    expect(links(/My Page/)).toHaveLength(0)
  })

  it('hides Staff from a plain admin', () => {
    renderAs('admin')
    expect(links(/^🧑‍🏫\s*Staff$/)).toHaveLength(0)
  })

  it('shows a teacher My Page, never Staff', () => {
    renderAs('teacher')
    expect(links(/My Page/).length).toBeGreaterThan(0)
    expect(links(/^🧑‍🏫\s*Staff$/)).toHaveLength(0)
  })

  it('opens the page', () => {
    renderAs('teacher')
    fireEvent.click(links(/My Page/)[0])
    expect(state.setActivePage).toHaveBeenCalledWith('myPage')
  })
})

// Homework moved into Attendance → Homework (2026-12-20): set & graded and
// not done sit together there, so the sidebar no longer has its own page.
describe('Sidebar — no Homework page', () => {
  beforeEach(() => {
    state.activePage = 'dashboard'
    state.isSuperadmin = false
  })

  it.each(['admin', 'teacher'])('shows %s no Homework link', mode => {
    renderAs(mode)
    expect(screen.queryAllByRole('button', { name: /homework/i })).toHaveLength(0)
  })
})

// Staff who do not teach (an accountant, a manager, a warden) sign in on the
// teacher side with no teacher record. Their menu is the pages their
// permissions open and nothing else: no analytics, no My Lectures.
describe('Sidebar — staff who do not teach', () => {
  beforeEach(() => {
    state.activePage = 'fees'
    state.isSuperadmin = false
  })

  const allLabels = () => [...new Set(screen.getAllByRole('button').map(b => b.textContent))].join('|')

  it('shows an accountant only Fees', () => {
    renderAs('teacher', { grants: ['fees'], isTeacher: false })
    expect(screen.getAllByRole('button', { name: /fees/i }).length).toBeGreaterThan(0)
    for (const page of [/Dashboard/, /Exams/, /Students/, /My Lectures/, /Timetable/]) {
      expect(screen.queryAllByRole('button', { name: page })).toHaveLength(0)
    }
  })

  // Their own in/out times and leave (2026-12-21), whatever they hold.
  it('shows them their own My Page', () => {
    renderAs('teacher', { grants: [], isTeacher: false })
    expect(screen.getAllByRole('button', { name: /My Page/ }).length).toBeGreaterThan(0)
  })

  it('shows a warden Hostel & Mess', () => {
    renderAs('teacher', { grants: ['hostel'], isTeacher: false })
    expect(screen.getAllByRole('button', { name: /Hostel & Mess/ }).length).toBeGreaterThan(0)
    expect(allLabels()).not.toMatch(/Dashboard/)
  })

  it('opens each permission\'s page and only those', () => {
    renderAs('teacher', { grants: ['reports', 'attendanceLogs'], isTeacher: false })
    expect(screen.getAllByRole('button', { name: /Monthly Reports/ }).length).toBeGreaterThan(0)
    expect(screen.getAllByRole('button', { name: /Attendance/ }).length).toBeGreaterThan(0)
    expect(screen.queryAllByRole('button', { name: /Toppers/ })).toHaveLength(0)
  })
})

describe('Sidebar — Hostel & Mess', () => {
  beforeEach(() => { state.activePage = 'dashboard'; state.isSuperadmin = false })

  it('shows it to a teacher holding the hostel permission', () => {
    renderAs('teacher', { grants: ['hostel'] })
    expect(screen.getAllByRole('button', { name: /Hostel & Mess/ }).length).toBeGreaterThan(0)
  })

  it('hides it from a teacher without', () => {
    renderAs('teacher', { grants: ['fees'] })
    expect(screen.queryAllByRole('button', { name: /Hostel & Mess/ })).toHaveLength(0)
  })
})

// Feedback is a tab of the Staff page now, not a page of its own.
describe('Sidebar — no separate Feedback entry', () => {
  it('does not list Feedback for superadmin', () => {
    state.isSuperadmin = true
    state.activePage = 'dashboard'
    renderAs('admin')
    expect(screen.queryAllByRole('button', { name: /Feedback/ })).toHaveLength(0)
  })
})

// My Team: anyone with at least one person reporting to them (2026-12-21),
// teacher or not. Never on the admin side: superadmin has the Staff page.
describe('Sidebar — My Team', () => {
  beforeEach(() => { state.activePage = 'dashboard'; state.isSuperadmin = false })

  it('shows it to a teacher with a team', () => {
    renderAs('teacher', { hasTeam: true })
    expect(screen.getAllByRole('button', { name: /My Team/ }).length).toBeGreaterThan(0)
  })

  it('shows it to a manager who does not teach', () => {
    renderAs('teacher', { grants: [], isTeacher: false, hasTeam: true })
    expect(screen.getAllByRole('button', { name: /My Team/ }).length).toBeGreaterThan(0)
  })

  it('hides it from someone with nobody reporting to them', () => {
    renderAs('teacher', { hasTeam: false })
    expect(screen.queryAllByRole('button', { name: /My Team/ })).toHaveLength(0)
  })

  it('never shows it on the admin side', () => {
    state.isSuperadmin = true
    renderAs('admin', { hasTeam: true })
    expect(screen.queryAllByRole('button', { name: /My Team/ })).toHaveLength(0)
  })
})
