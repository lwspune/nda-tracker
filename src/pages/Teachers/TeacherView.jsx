import { PageHeader } from '../../components/ui'
import AttendanceSection from './AttendanceSection'
import LecturesSection from './LecturesSection'

// One teacher's page: name, daily attendance (EIS swipes + leave), daily
// lectures. canApply = the teacher themselves; canDecide = superadmin.
export default function TeacherView({ teacher, today, canApply = false, canDecide = false, onBack = null }) {
  return (
    <div>
      <PageHeader
        title={teacher.name}
        sub={teacher.email || null}
        actions={onBack && (
          <button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={onBack}>
            ← All teachers and staff
          </button>
        )}
      />
      <div className="space-y-6">
        <AttendanceSection teacher={teacher} today={today} canApply={canApply} canDecide={canDecide} />
        <LecturesSection teacher={teacher} today={today} />
      </div>
    </div>
  )
}
