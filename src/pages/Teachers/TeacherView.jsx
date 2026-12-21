import { useState } from 'react'
import { PageHeader } from '../../components/ui'
import AttendanceSection from './AttendanceSection'
import LecturesSection from './LecturesSection'
import ApplyLeaveModal from './ApplyLeaveModal'

// One teacher's page: name (with Apply for leave beside it), daily lectures,
// daily attendance (EIS swipes + leave). canApply = the teacher themselves;
// canDecide = superadmin. Lectures first and Apply in the heading: owner,
// 2026-12-21.
export default function TeacherView({ teacher, today, canApply = false, canDecide = false, onBack = null }) {
  const [applyOpen, setApplyOpen] = useState(false)
  const [leaveVersion, setLeaveVersion] = useState(0)

  const actions = (canApply || onBack) && (
    <>
      {canApply && (
        <button type="button" className="btn btn-primary min-h-[44px] text-[13px]" onClick={() => setApplyOpen(true)}>
          Apply for leave
        </button>
      )}
      {onBack && (
        <button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={onBack}>
          ← All teachers and staff
        </button>
      )}
    </>
  )

  return (
    <div>
      <PageHeader title={teacher.name} sub={teacher.email || null} actions={actions} />
      <div className="space-y-6">
        <LecturesSection teacher={teacher} today={today} />
        <AttendanceSection teacher={teacher} today={today} canApply={canApply} canDecide={canDecide}
                           reloadSignal={leaveVersion} />
      </div>
      {applyOpen && (
        <ApplyLeaveModal
          today={today}
          onClose={() => setApplyOpen(false)}
          onApplied={() => { setApplyOpen(false); setLeaveVersion(v => v + 1) }}
        />
      )}
    </div>
  )
}
