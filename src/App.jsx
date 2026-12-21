import { useEffect, useState } from 'react'
import useStore from './store/useStore'
import { IS_READ_ONLY } from './config'
import { supabase } from './lib/supabase'
import { isTeacherSession, isSuperadminSession } from './lib/authRole'
import { ModeContext } from './context/ModeContext'
import { loadFromSupabase } from './store/persist'
import Sidebar from './components/layout/Sidebar'
import StaleDataBanner from './components/layout/StaleDataBanner'
import UploadModal from './components/upload/UploadModal'
import ExamsPage from './pages/Exams'
import QuizzesPage from './pages/Quizzes'
import DashboardPage from './pages/Dashboard'
import StudentsPage from './pages/Students'
import ToppersPage from './pages/Toppers'
import SyllabusPage from './pages/Syllabus/SyllabusPage'
import TimetablePage from './pages/Timetable/TimetablePage'
import SettingsPage from './pages/Settings/SettingsPage'
import MonthlyReportsPage from './pages/MonthlyReports'
import ErrorSetsPage from './pages/ErrorSets'
import ItemStatsPage    from './pages/ItemStats'
import TeacherFeedbackPage from './pages/TeacherFeedback'
import FeesPage from './pages/Fees'
import TeachersPage from './pages/Teachers'
import LoginPage, { clearStudentSession } from './components/auth/LoginPage'
import StudentView from './pages/Students/StudentView'
import FocusedExamResult from './pages/Students/FocusedExamResult'
import StudentQuizzes from './pages/Quizzes/StudentQuizzes'
import StudentHomework from './pages/Homework/StudentHomework'
import QuizLinkPage from './pages/Quizzes/QuizLinkPage'
import AttendancePage from './pages/Attendance'
import SchoolAttendancePage from './pages/SchoolAttendance'
import ScanSheetsPage from './pages/ScanSheets'
import HostelAttendancePage from './pages/HostelAttendance'
import { isSchoolAttendancePath, isHostelAttendancePath, isScanPath, scanExamIdFromSearch, isFeesPath, isMyPagePath } from './lib/routing'
import { hasHostelAccess, findTeacherByEmail } from './lib/teacherDay'
import { hasPermission, STAFF_PERMISSIONS } from './lib/staffPermissions'

export default function App() {
  const activePage = useStore(s => s.activePage)
  const hydrated   = useStore(s => s.hydrated)
  const initStore        = useStore(s => s.initStore)

  // GitHub Pages / Vercel: track which mode authenticated
  const [studentData, setStudentData]         = useState(null)
  const [supabaseSession, setSupabaseSession] = useState(null)
  const [sessionChecked, setSessionChecked]   = useState(!IS_READ_ONLY) // dev = already known

  // Supabase auth listener — online staff (admin or teacher) mode
  useEffect(() => {
    if (!supabase) { setSessionChecked(true); return }
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSupabaseSession(session)
      setSessionChecked(true)
      // Recompute the superadmin flag on EVERY auth change (login / logout /
      // initial restore), not just once in initStore — otherwise logging in
      // after the page loaded logged-out never reveals the superadmin surfaces.
      if (IS_READ_ONLY) {
        useStore.setState({ isSuperadmin: isSuperadminSession(session) })
      }
    })
    return () => subscription.unsubscribe()
  }, [])

  // Load data: dev = from disk, prod admin = from Supabase, prod teacher/student = no-op
  useEffect(() => { initStore() }, [])

  // /scan (and /scan?exam=<id>) in DEV. Production handles it inside
  // OnlineAdminPortal, which is the only place a session exists; on localhost
  // there is no portal component to hang it off, and without this the route the
  // sidebar registers cannot be reached by URL at all — so the link an exam card
  // hands out could not be opened on the machine it was built on.
  useEffect(() => {
    if (IS_READ_ONLY) return
    if (!isScanPath(window.location.pathname, import.meta.env.BASE_URL)) return
    const examId = scanExamIdFromSearch(window.location.search)
    const state = useStore.getState()
    if (examId) state.setScanExam(examId)
    else state.setActivePage('scan')
  }, [])

  // Shareable quiz link (?quiz=<id>): focused, self-contained student quiz page.
  // Independent of the store + auth — handles its own one-time mobile identity.
  const quizLinkId = new URLSearchParams(window.location.search).get('quiz')
  if (quizLinkId) {
    return (
      <ModeContext.Provider value="student">
        <QuizLinkPage quizId={quizLinkId} />
      </ModeContext.Provider>
    )
  }

  // Block render until data is loaded AND (for IS_READ_ONLY) auth state is known
  if (!hydrated || (IS_READ_ONLY && !sessionChecked)) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center">
        <div className="text-center">
          <div className="text-[28px] mb-3">📊</div>
          <div className="text-[14px] font-semibold text-ink-2">Loading data…</div>
          <div className="text-[11px] text-ink-3 mt-1 font-mono">
            {!IS_READ_ONLY ? 'reading faculty-data.json' : 'connecting…'}
          </div>
        </div>
      </div>
    )
  }

  // ── Read-only (Vercel / GitHub Pages) mode ─────────────────
  if (IS_READ_ONLY) {
    // /school-attendance — the link teachers get. Same URL for everyone; what
    // it shows is decided by whoever is signed in on that device. Signed out,
    // this falls through to the login page and lands back here afterwards
    // (the path isn't rewritten away).
    if (supabaseSession && isSchoolAttendancePath(window.location.pathname, import.meta.env.BASE_URL)) {
      return (
        <StaffCaptureRoute
          surface="school"
          session={supabaseSession}
          onLogout={() => supabase.auth.signOut()}
        />
      )
    }

    // /hostel-mess-attendance — warden + mess staff. Access is the hostelAccess
    // flag on the teacher record (Settings → Teachers), checked inside the page.
    if (supabaseSession && isHostelAttendancePath(window.location.pathname, import.meta.env.BASE_URL)) {
      return (
        <StaffCaptureRoute
          surface="hostel"
          session={supabaseSession}
          onLogout={() => supabase.auth.signOut()}
        />
      )
    }

    // Teacher role — individual Supabase account with role='teacher'
    if (isTeacherSession(supabaseSession)) {
      return <TeacherPortal session={supabaseSession} onLogout={() => supabase.auth.signOut()} />
    }

    // Online admin — Supabase session without teacher role metadata
    if (supabaseSession) {
      return <OnlineAdminPortal session={supabaseSession} onLogout={() => supabase.auth.signOut()} />
    }

    // Student portal
    if (studentData) {
      return (
        <StudentPortal
          data={studentData}
          onLogout={() => { clearStudentSession(); setStudentData(null) }}
        />
      )
    }

    // No session → unified login
    return <LoginPage onStudentLogin={setStudentData} />
  }

  // ── Dev admin mode (localhost) ──────────────────────────────
  const pages = {
    // No Supabase session on localhost, so there's no email to resolve to a
    // teacher — the page renders its "not linked to a teacher record" state.
    // Kept registered so the route exists in dev.
    schoolAttendance: <SchoolAttendancePage />,
    dashboard:  <DashboardPage />,
    exams:      <ExamsPage />,
    scan:       <ScanSheetsPage />,
    quizzes:    <QuizzesPage />,
    students:   <StudentsPage />,
    attendance: <AttendancePage />,
    toppers:    <ToppersPage />,
    syllabus:   <SyllabusPage />,
    timetable:  <TimetablePage />,
    errorSets:  <ErrorSetsPage />,
    itemStats:       <ItemStatsPage />,
    monthlyReports:  <MonthlyReportsPage />,
    settings:        <SettingsPage />,
    teacherFeedback: <TeacherFeedbackPage />,
    fees:            <FeesPage />,
    teachers:        <TeachersPage />,
  }

  return (
    <ModeContext.Provider value="admin">
      <div className="flex min-h-screen bg-bg">
        <Sidebar />
        {/* min-w-0 on the page column (all three portals): without it the column
            can't shrink below its widest child, so one wide toolbar or table
            stretches the whole page past a phone's width. */}
        <div className="flex-1 min-w-0 flex flex-col min-h-screen md:ml-[228px] pt-[56px] md:pt-0 pb-[60px] md:pb-0">
          <main className="flex-1 p-4 md:p-8 md:pt-7">
            {pages[activePage] ?? <DashboardPage />}
          </main>
        </div>
        <UploadModal />
      </div>
    </ModeContext.Provider>
  )
}

// ── Standalone staff capture surfaces ──────────────────────────
// Chrome-free and mobile-first: open the link, capture, done.
//   surface="school" → /school-attendance      (teachers, own lectures)
//   surface="hostel" → /hostel-mess-attendance (warden + mess staff)
// Both are rendered for any staff session; each page decides for itself what
// the signed-in person may see (own timetabled periods / the hostelAccess flag).
//
// Teacher sessions load nothing on their own (initStore is a no-op for them),
// so this route pulls the faculty_state blob (timetables, mappings, teacher
// records) and the student roster itself rather than depending on TeacherPortal.
function StaffCaptureRoute({ surface, session, onLogout }) {
  const isTeacher = isTeacherSession(session)
  const loadRemoteData = useStore(s => s.loadRemoteData)
  const loadStudents   = useStore(s => s.loadStudentsFromSupabase)
  const [ready, setReady] = useState(!isTeacher)

  useEffect(() => {
    if (!isTeacher) return
    let cancelled = false
    async function load() {
      const data = await loadFromSupabase()
      if (cancelled) return
      if (data) loadRemoteData(data)
      // The blob's studentProfiles is a cache; the students table is current.
      // Roster accuracy matters here — a stale roster means a real student
      // can't be marked absent.
      await loadStudents()
      if (!cancelled) setReady(true)
    }
    load()
    return () => { cancelled = true }
  }, [isTeacher])

  if (!ready) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center">
        <div className="text-[14px] font-semibold text-ink-2">Loading…</div>
      </div>
    )
  }

  const Page = surface === 'hostel' ? HostelAttendancePage : SchoolAttendancePage
  return (
    <ModeContext.Provider value={isTeacher ? 'teacher' : 'admin'}>
      <Page email={session?.user?.email} onLogout={onLogout} />
    </ModeContext.Provider>
  )
}

// ── Online Admin Portal ────────────────────────────────────────
// Vercel + Supabase auth session, no teacher role metadata. Same layout as dev admin mode.
export function OnlineAdminPortal({ session, onLogout }) {
  const activePage = useStore(s => s.activePage)
  const setActivePage = useStore(s => s.setActivePage)
  const setScanExam = useStore(s => s.setScanExam)

  // /scan is a convenience entry point, not a separate surface: it is the same
  // admin app, opened straight onto the scanner because that is done on a phone
  // standing over a stack of paper. Set once on mount so later navigation
  // sticks, matching how TeacherPortal lands on its capture page.
  //
  // ?exam=<id> carries WHICH paper, which the sheet itself cannot say — it is
  // printed identity-free on purpose. That is what makes the link worth sending
  // to the phone rather than just telling someone to open /scan.
  useEffect(() => {
    // /fees: the link the superadmin hands the fee collection staff, opened here
    // by the superadmin themself. The page gates itself for anyone else.
    if (isFeesPath(window.location.pathname, import.meta.env.BASE_URL)) { setActivePage('fees'); return }
    // /my-page: the link the superadmin hands teachers, opened here by the
    // superadmin themself, lands on Teachers, where the link is copied from.
    if (isMyPagePath(window.location.pathname, import.meta.env.BASE_URL)) { setActivePage('teachers'); return }
    if (!isScanPath(window.location.pathname, import.meta.env.BASE_URL)) return
    const examId = scanExamIdFromSearch(window.location.search)
    if (examId) setScanExam(examId)
    else setActivePage('scan')
    // Both are stable zustand actions; listing them keeps the rule quiet
    // without changing the mount-once behaviour.
  }, [setActivePage, setScanExam])

  const pages = {
    schoolAttendance: <SchoolAttendancePage email={session?.user?.email} onLogout={onLogout} />,
    dashboard:  <DashboardPage />,
    exams:      <ExamsPage />,
    scan:       <ScanSheetsPage />,
    quizzes:    <QuizzesPage />,
    students:   <StudentsPage />,
    attendance: <AttendancePage />,
    toppers:    <ToppersPage />,
    syllabus:   <SyllabusPage />,
    timetable:  <TimetablePage />,
    errorSets:  <ErrorSetsPage />,
    itemStats:       <ItemStatsPage />,
    monthlyReports:  <MonthlyReportsPage />,
    settings:        <SettingsPage />,
    teacherFeedback: <TeacherFeedbackPage />,
    fees:            <FeesPage />,
    teachers:        <TeachersPage />,
  }

  return (
    <ModeContext.Provider value="admin">
      <div className="flex min-h-screen bg-bg">
        <StaleDataBanner />
        <Sidebar onLogout={onLogout} />
        <div className="flex-1 min-w-0 flex flex-col min-h-screen md:ml-[228px] pt-[56px] md:pt-0 pb-[60px] md:pb-0">
          <main className="flex-1 p-4 md:p-8 md:pt-7">
            {pages[activePage] ?? <DashboardPage />}
          </main>
        </div>
        <UploadModal />
      </div>
    </ModeContext.Provider>
  )
}

// ── Teacher Portal ─────────────────────────────────────────────
// Loads read-only data from Supabase faculty_state on mount.
// Syllabus/timetable/settings come from faculty_state JSONB;
// exams come from normalised tables via loadExamsFromSupabase.
export function TeacherPortal({ session, onLogout }) {
  const loadRemoteData          = useStore(s => s.loadRemoteData)
  const loadExamsFromSupabase   = useStore(s => s.loadExamsFromSupabase)
  const loadQuizzesFromSupabase = useStore(s => s.loadQuizzesFromSupabase)
  const loadStudents            = useStore(s => s.loadStudentsFromSupabase)
  const setActivePage           = useStore(s => s.setActivePage)
  const activePage              = useStore(s => s.activePage)
  const teachers                = useStore(s => s.timetableTeachers)
  const [loaded, setLoaded]     = useState(false)
  // Nav entry only for staff the office has flagged in Settings → Teachers.
  const hostelAccess = hasHostelAccess(teachers, session?.user?.email)
  // Settings → Teachers → "Edit timetable". Saves go through save_timetable,
  // which re-checks this against the live row — this only shows the controls.
  const timetableAccess = hasPermission(teachers, session?.user?.email, 'timetable')
  // Every permission this teacher holds, for the nav. Monthly Reports is the
  // one adminOnly page a permission opens; it is mounted below on the same key.
  const grants = STAFF_PERMISSIONS
    .filter(p => hasPermission(teachers, session?.user?.email, p.key))
    .map(p => p.key)
  const reportsAccess = grants.includes('reports')
  // "Upload exam results": the Exams page shows its upload controls, and the
  // wizard they open is mounted. Without it the wizard is not in the tree at all.
  const resultsAccess = grants.includes('results')
  // "Lecture log & homework": Attendance shows those two tabs, capture only.
  const attendanceLogsAccess = grants.includes('attendanceLogs')
  // "Fee collection": the superadmin's Fees page, opened on their own students
  // (by the name on their teacher record). RLS (is_fee_staff) is the boundary.
  const feesAccess = grants.includes('fees')
  const teacherName = findTeacherByEmail(teachers, session?.user?.email)?.name ?? null

  useEffect(() => {
    async function loadAll() {
      const data = await loadFromSupabase()
      if (data) loadRemoteData(data)
      // An upload matches names, stamps batches and flags absentees against the
      // roster, and the blob's studentProfiles is only a cache (same reason as
      // StaffCaptureRoute). Read from the blob just loaded — the store's teacher
      // list is the pre-load render's.
      // The lecture log and homework tabs build their rosters from it too.
      if (hasPermission(data?.timetableTeachers, session?.user?.email, 'results')
        || hasPermission(data?.timetableTeachers, session?.user?.email, 'attendanceLogs')) {
        await loadStudents()
      }
      await loadExamsFromSupabase()
      await loadQuizzesFromSupabase()
      // Filing today's periods is the job a teacher opens this for — land there,
      // not on the Dashboard. Set once on mount so later navigation sticks.
      // The /fees link lands fee collection staff on Fees instead, and the
      // /my-page link lands a teacher on their own page.
      const feesLink = isFeesPath(window.location.pathname, import.meta.env.BASE_URL)
        && hasPermission(data?.timetableTeachers, session?.user?.email, 'fees')
      const myPageLink = isMyPagePath(window.location.pathname, import.meta.env.BASE_URL)
      setActivePage(feesLink ? 'fees' : myPageLink ? 'myPage' : 'schoolAttendance')
      setLoaded(true)
    }
    loadAll()
  }, [])

  const pages = {
    schoolAttendance: <SchoolAttendancePage email={session?.user?.email} onLogout={onLogout} />,
    hostelAttendance: <HostelAttendancePage email={session?.user?.email} onLogout={onLogout} />,
    dashboard:  <DashboardPage />,
    exams:      <ExamsPage canUploadResults={resultsAccess} />,
    scan:       <ScanSheetsPage />,
    quizzes:    <QuizzesPage />,
    // Their own attendance, leave and periods. Only themselves: the page resolves
    // the sign-in email, and RLS returns no other teacher's rows.
    myPage:     <TeachersPage email={session?.user?.email} />,
    students:   <StudentsPage />,
    attendance: <AttendancePage canFileLogs={attendanceLogsAccess} email={session?.user?.email} />,
    toppers:    <ToppersPage />,
    syllabus:   <SyllabusPage />,
    timetable:  <TimetablePage canEdit={timetableAccess} />,
    errorSets:  <ErrorSetsPage />,
    // Absent from the map without the permission, so a stale activePage falls
    // back to the Dashboard instead of reaching the page.
    ...(reportsAccess && { monthlyReports: <MonthlyReportsPage /> }),
    ...(feesAccess && { fees: <FeesPage staff={{ name: teacherName }} /> }),
  }

  if (!loaded) {
    return (
      <div className="min-h-screen bg-bg flex items-center justify-center">
        <div className="text-[14px] font-semibold text-ink-2">Loading data…</div>
      </div>
    )
  }

  return (
    <ModeContext.Provider value="teacher">
      <div className="flex min-h-screen bg-bg">
        {/* Only a teacher with timetable access ever saves, so only they can go stale. */}
        {timetableAccess && <StaleDataBanner />}
        <Sidebar onLogout={onLogout} hostelAccess={hostelAccess} grants={grants} />
        <div className="flex-1 min-w-0 flex flex-col min-h-screen md:ml-[228px] pt-[56px] md:pt-0 pb-[60px] md:pb-0">
          <main className="flex-1 p-4 md:p-8 md:pt-7">
            {pages[activePage] ?? <DashboardPage />}
          </main>
        </div>
        {resultsAccess && <UploadModal />}
      </div>
    </ModeContext.Provider>
  )
}

// ── Student Portal ─────────────────────────────────────────────
// Wraps StudentView with student-specific data loaded from their JSON file
export function StudentPortal({ data, onLogout }) {
  const loadStudentData = useStore(s => s.loadStudentData)

  // Deep-link from the WhatsApp result message: `?exam=<id>` focuses that exam's
  // result at the top so parents don't have to hunt for it on the dashboard.
  const [focusedExamId] = useState(() =>
    new URLSearchParams(window.location.search).get('exam') || null
  )
  // On a deep-link arrival we show ONLY the focused result + a reveal button, so
  // the parent isn't overwhelmed by the full dashboard. Revealed on click.
  const [showFull, setShowFull] = useState(false)
  const focusedExam = focusedExamId ? (data.exams || []).find(e => e.id === focusedExamId) : null
  const focusedMode = Boolean(focusedExam) && !showFull

  useEffect(() => {
    loadStudentData(data)
  }, [data])

  // Strip `?exam=` after first read so a restored/bookmarked session doesn't stay
  // pinned to one exam on later visits.
  useEffect(() => {
    if (!focusedExamId) return
    const url = new URL(window.location.href)
    url.searchParams.delete('exam')
    window.history.replaceState({}, '', url)
  }, [focusedExamId])

  return (
    <ModeContext.Provider value="student">
      <div className="min-h-screen bg-bg">
        {/* Simple top bar */}
        <div className="fixed top-0 left-0 right-0 z-50 bg-sidebar border-b border-white/[0.07]
                        flex items-center justify-between px-4 py-3">
          <div>
            <div className="text-[15px] font-extrabold text-indigo-300 tracking-tight">
              🎯 NDA Tracker
            </div>
            {/* Readable at a glance: this line is now the only place the portal
                names the student (the profile card is faculty-only). */}
            <div className="text-[12px] text-indigo-200/80">
              {data.name}{data.profile?.batches?.[0] ? ` · ${data.profile.batches[0]}` : ''}
            </div>
          </div>
          <button
            onClick={onLogout}
            className="text-[12px] font-semibold text-indigo-200/90 hover:text-indigo-100
                       focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300/60
                       transition-colors px-3 py-2.5 rounded-lg hover:bg-white/10 min-h-[44px] flex items-center"
          >
            Logout
          </button>
        </div>

        <div className="pt-[72px] pb-8 px-4 md:px-8 max-w-4xl mx-auto">
          {/* Parent view banner — names the child so a parent is sure whose data this is */}
          {data.viaParent && (
            <div className="flex items-center gap-2 mb-4 px-4 py-3 rounded-xl bg-indigo-50
                            border border-indigo-200 text-[13px] text-indigo-900">
              <span className="text-[15px] flex-shrink-0">👨‍👩‍👦</span>
              <span>Parent view — showing <strong>{data.name}</strong>'s results.</span>
            </div>
          )}
          <FocusedExamResult examId={focusedExamId} exams={data.exams || []} />
          {focusedMode ? (
            <button
              onClick={() => setShowFull(true)}
              className="w-full py-3 rounded-xl font-bold text-[14px] border border-border
                         bg-surface text-ink-2 hover:bg-accent-soft hover:text-accent
                         hover:border-accent/30 transition-all"
            >
              View full performance ↓
            </button>
          ) : (
            <>
              <StudentQuizzes mobile={data.profile?.mobile} />
              <StudentHomework mobile={data.profile?.mobile} lwsId={data.lwsId} />
              <StudentView name={data.name} attendance={data.attendance || []} lectureAbsencesProp={data.lectureAbsences || []} examAbsencesProp={data.examAbsences || []} homeworkPendingProp={data.homeworkPending || []} integrityIncidentsProp={data.integrityIncidents || []} />
            </>
          )}
        </div>
      </div>
    </ModeContext.Provider>
  )
}
