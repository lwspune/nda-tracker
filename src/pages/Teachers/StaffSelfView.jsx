import { useState } from 'react'
import { PageHeader } from '../../components/ui'
import AttendanceSection from './AttendanceSection'
import ApplyLeaveModal from './ApplyLeaveModal'

// My Page for staff who do not teach (an accountant, a manager, 2026-12-21):
// their own EIS in/out times under every code they hold, and their leave, with
// Apply for leave. access = my_staff_access (personId, name, members). RLS
// returns only their own rows whatever is asked.
export default function StaffSelfView({ access, today }) {
  const [applyOpen, setApplyOpen] = useState(false)
  const [leaveVersion, setLeaveVersion] = useState(0)
  const staff = { members: access.members ?? [], personId: access.personId }

  return (
    <div>
      <PageHeader
        title={access.name}
        sub="Your in and out times from EIS, and your leave."
        actions={(
          <button type="button" className="btn btn-primary min-h-[44px] text-[13px]" onClick={() => setApplyOpen(true)}>
            Apply for leave
          </button>
        )}
      />
      <AttendanceSection staff={staff} today={today} canApply reloadSignal={leaveVersion} />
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
