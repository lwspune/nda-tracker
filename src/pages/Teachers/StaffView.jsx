import { PageHeader } from '../../components/ui'
import AttendanceSection from './AttendanceSection'

// One staff member who is not a teacher: their EIS in and out times by day,
// across every branch they are on (a group from staffGroups.js).
// Superadmin only; staff have no sign-in, leave or lectures in the app.
export default function StaffView({ member, today, onBack }) {
  return (
    <div>
      <PageHeader
        title={member.name}
        sub={[member.roles.join(' / '), ...member.members.map(x => `${x.branch} ${x.empCode}`)].filter(Boolean).join(' · ')}
        actions={(
          <button type="button" className="btn btn-secondary text-[13px] min-h-[44px]" onClick={onBack}>
            ← All teachers and staff
          </button>
        )}
      />
      <AttendanceSection staff={member} today={today} />
    </div>
  )
}
