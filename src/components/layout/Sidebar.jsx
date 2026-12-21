import { useState } from 'react'
import useStore from '../../store/useStore'
import { APP_NAME, APP_SUB } from '../../config'
import { useMode } from '../../context/ModeContext'
import { pagesOpenedBy } from '../../lib/staffPermissions'

const NAV = [
  // Teachers land here (see TeacherPortal); the /school-attendance link is the
  // other way in. Hidden from admins — an admin's email doesn't resolve to a
  // teacher record, so the page would be empty for them. Their view of the same
  // data is the filing board on Attendance → Lecture log.
  // `mobile` marks the candidates for the phone's bottom bar, in order; the bar
  // keeps the first MOBILE_LINKS that are visible and puts the rest behind More.
  { id: 'schoolAttendance', icon: '✍', label: 'My Lectures', teacherOnly: true, mobile: true },
  // Only for staff holding the 'hostel' permission (a role or extra on the Staff page).
  { id: 'hostelAttendance', icon: '🏠', label: 'Hostel & Mess', hostelOnly: true, mobile: true },
  { id: 'dashboard', icon: '📊', label: 'Dashboard', mobile: true },
  { id: 'exams',     icon: '📝', label: 'Exams', mobile: true },
  // No 'scan' entry, deliberately. The scanner is still a page (`/scan`, and the
  // `?exam=` link an exam card hands out), but a NAV item is the one way in that
  // arrives with no exam chosen — and it cannot read a sheet without one, so it
  // would only drop you onto a picker listing every MCQ exam the school has run.
  // The exam card's own Scan sheets button lands you there with the paper set,
  // next to the Export menu that printed the sheet in the first place.
  { id: 'quizzes',   icon: '❓', label: 'Daily Quiz' },
  // No Homework page: homework is set and graded under Attendance → Homework
  // (2026-12-20), beside the not-done log.
  { id: 'students',   icon: '👤', label: 'Students', mobile: true },
  { id: 'attendance', icon: '📋', label: 'Attendance', mobile: true },
  { id: 'toppers',    icon: '🏆', label: 'Toppers' },
  { id: 'syllabus',   icon: '📚', label: 'Syllabus' },
  { id: 'timetable', icon: '🗓', label: 'Timetable' },
  // Not adminOnly: a teacher handing their own class its mistakes is the point.
  // Read-only + a local download, so it grants nothing a teacher can't already see.
  { id: 'errorSets', icon: '📕', label: 'Error Sets' },
  // Faculty + content-team instrumentation: what the answer sheets say about
  // each bank question. Admin-only — a student can act on none of it.
  { id: 'itemStats',      icon: '🔬', label: 'Question Stats', adminOnly: true },
  // Admin-only, unless the staff member holds the "reports" permission (Staff
  // page). TeacherPortal mounts the page on the same permission.
  { id: 'monthlyReports', icon: '📨', label: 'Monthly Reports', adminOnly: true, permission: 'reports' },
  { id: 'settings',       icon: '⚙', label: 'Settings', adminOnly: true },
  // Fee reminders and the call list. Superadmin, plus staff who hold the
  // "Fee collection" permission; RLS on every fee table is the real boundary.
  { id: 'fees',            icon: '₹', label: 'Fees', superadminOnly: true, permission: 'fees' },
  // Staff: everyone who works here, their roles, logins, attendance, leave and
  // feedback (the Feedback page is a tab of it since 2026-12-21). Superadmin
  // only: the tables are private by RLS, so a plain admin would see an empty page.
  { id: 'teachers', icon: '🧑‍🏫', label: 'Staff', superadminOnly: true },
  // The same page for any staff sign-in, showing only themselves: their
  // attendance, their leave requests (they apply here) and, for a teacher,
  // their own periods. Staff who do not teach have it too (2026-12-21).
  { id: 'myPage', icon: '🧑‍🏫', label: 'My Page', staffOnly: true },
  // Anyone with people reporting to them: decide direct reports' leave, see
  // the whole team (2026-12-21).
  { id: 'myTeam', icon: '👥', label: 'My Team', teamOnly: true },
]

// Four links + More is what fits a 390px phone. Every page in one row (14 of
// them) pushed the whole page sideways and the bar off-screen.
const MOBILE_LINKS = 4

const BAR_BUTTON = `flex-1 min-w-0 flex flex-col items-center gap-0.5 px-1 py-2 rounded-lg transition-all
  min-h-[44px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-300`

// grants — the STAFF_PERMISSIONS keys the signed-in staff member holds (from
// my_staff_access). An adminOnly page that names one of them in `permission`
// shows for them too.
// isTeacher — false for staff who do not teach (an accountant, a manager): they
// sign in on the teacher side with no teacher record and see ONLY the pages
// their permissions open (PERMISSION_PAGES), plus My Page and My Team.
// hasTeam — someone reports to them (my_staff_access teamSize > 0).
export default function Sidebar({ onLogout, grants = [], isTeacher = true, hasTeam = false }) {
  const activePage    = useStore(s => s.activePage)
  const setActivePage = useStore(s => s.setActivePage)
  const exams         = useStore(s => s.exams)
  const studentProfiles = useStore(s => s.studentProfiles)
  const isSuperadmin    = useStore(s => s.isSuperadmin)
  const [mobileOpen, setMobileOpen] = useState(false)
  const mode = useMode()

  const studentCount = new Set(
    exams.flatMap(e => e.students.map(s => s.name))
  ).size
  const profileCount = Object.values(studentProfiles)
    .filter((v, i, arr) => arr.findIndex(x => x.lwsId === v.lwsId) === i && v.lwsId)
    .length

  const staffOnlyPages = mode === 'teacher' && !isTeacher
    ? new Set([...pagesOpenedBy(grants), 'myPage', 'myTeam'])
    : null
  const visibleNav = NAV.filter(n =>
    !(staffOnlyPages && !staffOnlyPages.has(n.id)) &&
    !(mode !== 'admin' && n.adminOnly && !(n.permission && grants.includes(n.permission))) &&
    // A permission opens a superadmin page to a TEACHER only: the shared admin
    // login carries no teacher record, and so no permission.
    !(n.superadminOnly && !isSuperadmin
      && !(mode === 'teacher' && n.permission && grants.includes(n.permission))) &&
    !(n.teacherOnly && !(mode === 'teacher' && isTeacher)) &&
    !(n.staffOnly && mode !== 'teacher') &&
    !(n.teamOnly && !(mode === 'teacher' && hasTeam)) &&
    !(n.hostelOnly && !(mode === 'teacher' && grants.includes('hostel')))
  )
  const quickNav = visibleNav.filter(n => n.mobile).slice(0, MOBILE_LINKS)
  const onMorePage = !quickNav.some(n => n.id === activePage)

  function navigate(id) {
    setActivePage(id)
    setMobileOpen(false)
  }

  return (
    <>
      {/* ── Desktop sidebar ─────────────────────────────── */}
      <aside className="hidden md:flex fixed top-0 left-0 bottom-0 w-[228px] bg-sidebar flex-col py-7 z-50">
        <SidebarContent
          activePage={activePage}
          visibleNav={visibleNav}
          navigate={navigate}
          exams={exams}
          studentCount={studentCount}
          profileCount={profileCount}

          mode={mode}
          onLogout={onLogout}
        />
      </aside>

      {/* ── Mobile top bar ──────────────────────────────── */}
      <div className="md:hidden fixed top-0 left-0 right-0 z-50 bg-sidebar border-b border-white/[0.07]
                      flex items-center justify-between px-4 py-3">
        <div>
          <div className="text-[15px] font-extrabold text-indigo-300 tracking-tight">{APP_NAME}</div>
          <div className="text-[9px] font-mono text-indigo-300/30 tracking-[1.5px] uppercase">{APP_SUB}</div>
        </div>
        <button
          onClick={() => setMobileOpen(o => !o)}
          className="text-indigo-300/70 hover:text-indigo-300 p-1.5 rounded-lg
                     hover:bg-white/10 transition-colors"
          aria-label="Menu"
        >
          {mobileOpen ? (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          ) : (
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          )}
        </button>
      </div>

      {/* ── Mobile drawer ───────────────────────────────── */}
      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-40" onClick={() => setMobileOpen(false)}>
          <div className="absolute inset-0 bg-black/50" />
          {/* pb-24 clears the bottom bar, which sits above this layer */}
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute top-0 left-0 bottom-0 w-[min(85vw,260px)] bg-sidebar flex flex-col pt-16 pb-24"
            onClick={e => e.stopPropagation()}
          >
            <SidebarContent
              activePage={activePage}
              visibleNav={visibleNav}
              navigate={navigate}
              exams={exams}
              studentCount={studentCount}
              profileCount={profileCount}
    
              mode={mode}
              onLogout={onLogout}
            />
          </aside>
        </div>
      )}

      {/* ── Mobile bottom nav ───────────────────────────── */}
      <nav
        aria-label="Quick links"
        className="md:hidden fixed bottom-0 left-0 right-0 z-50 bg-sidebar border-t border-white/[0.07]
                   flex items-center px-2 py-1 safe-area-bottom"
      >
        {quickNav.map(item => (
          <button
            key={item.id}
            onClick={() => navigate(item.id)}
            aria-current={activePage === item.id ? 'page' : undefined}
            className={`${BAR_BUTTON}
              ${activePage === item.id
                ? 'text-indigo-300'
                : 'text-white/35 hover:text-white/60'
              }`}
          >
            <span className="text-[18px] leading-none">{item.icon}</span>
            <span className="max-w-full truncate text-[10px] font-semibold tracking-wide">{item.label}</span>
          </button>
        ))}
        <button
          onClick={() => setMobileOpen(o => !o)}
          aria-expanded={mobileOpen}
          aria-haspopup="dialog"
          aria-current={onMorePage ? 'page' : undefined}
          className={`${BAR_BUTTON}
            ${onMorePage || mobileOpen
              ? 'text-indigo-300'
              : 'text-white/35 hover:text-white/60'
            }`}
        >
          <span className="text-[18px] leading-none" aria-hidden="true">☰</span>
          <span className="text-[10px] font-semibold tracking-wide">More</span>
        </button>
      </nav>
    </>
  )
}

function SidebarContent({ activePage, visibleNav, navigate, exams, studentCount, profileCount, mode, onLogout }) {
  return (
    <>
      {/* Logo */}
      <div className="shrink-0 px-5 pb-6 border-b border-white/[0.07] mb-5">
        <div className="text-[17px] font-extrabold text-indigo-300 tracking-tight leading-snug">
          {APP_NAME}
        </div>
        <div className="text-[10px] font-mono text-indigo-300/30 tracking-[1.5px] uppercase mt-1">
          {APP_SUB}
        </div>
        {mode !== 'admin' && (
          <span className="inline-block mt-2 text-[9px] font-mono font-bold uppercase
                           tracking-widest text-indigo-300/50 border border-indigo-300/20
                           px-2 py-0.5 rounded-full">
            {mode === 'teacher' ? 'Teacher View' : 'View Only'}
          </span>
        )}
      </div>

      {/* Nav — the only part that scrolls. The sidebar is fixed to the window's
          height, so without this a short window cuts off the last links and the
          footer, and scrolling the page can't reach them. */}
      <nav className="flex-1 min-h-0 overflow-y-auto px-2
                      [scrollbar-width:thin] [scrollbar-color:rgb(165_180_252/0.2)_transparent]">
        <div className="text-[9.5px] font-mono uppercase tracking-[1.8px] text-indigo-300/25 px-3 mb-2">
          Navigation
        </div>
        {visibleNav.map(item => (
          <button
            key={item.id}
            onClick={() => navigate(item.id)}
            className={`
              w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg mb-0.5
              text-[13px] font-medium transition-all duration-150 border-l-2 text-left
              ${activePage === item.id
                ? 'text-indigo-300 bg-indigo-300/10 border-indigo-300'
                : 'text-white/40 border-transparent hover:text-white/75 hover:bg-white/5'
              }
            `}
          >
            <span className="text-[15px]">{item.icon}</span>
            {item.label}
          </button>
        ))}
      </nav>


      {/* Footer stats + teacher logout */}
      <div className="shrink-0 px-5 pt-4 border-t border-white/[0.07]">
        <div className="text-[11px] font-mono text-indigo-300/30 leading-relaxed">
          <div>{exams.length} exam{exams.length !== 1 ? 's' : ''}</div>
          <div>{studentCount} student{studentCount !== 1 ? 's' : ''}</div>
          {profileCount > 0 && <div>{profileCount} profiles</div>}
        </div>
        {onLogout && (
          <button
            onClick={onLogout}
            className="mt-3 w-full text-left text-[11px] font-semibold text-indigo-300/40
                       hover:text-indigo-300 transition-colors"
          >
            ← Logout
          </button>
        )}
      </div>
    </>
  )
}
