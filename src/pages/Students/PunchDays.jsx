import { useState } from 'react'
import { recentPunchDays } from '../../lib/punchReport'
import { fmtClock, fmtDateShort } from '../../lib/dates'

// The last 14 days' in and out times from the nightly punch file (2026-11-23),
// under the Attendance rings on the faculty student page. In is the day's
// first punch and out its last (src/lib/punchReport.js punchTimes). Renders
// nothing until at least one of those days carries a time.
const DAYS = 14

const STATUS = {
  P: { label: 'Present', cls: 'text-ink' },
  A: { label: 'Absent',  cls: 'text-danger' },
  L: { label: 'Late',    cls: 'text-warning' },
}

export default function PunchDays({ attendance }) {
  // Collapsed until opened (owner, 2026-11-23): fourteen rows made the
  // Attendance card long on a phone.
  const [open, setOpen] = useState(false)
  const days = recentPunchDays(attendance, DAYS)
  if (!days.length) return null

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        aria-controls="punch-days"
        className="min-h-[44px] px-1 -mx-1 text-[10px] font-mono uppercase tracking-widest text-ink-3 hover:text-ink rounded
                   focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        In and out · last {DAYS} days{' '}
        <span aria-hidden="true" className="text-[13px] leading-none align-middle">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <table id="punch-days" className="w-full text-[12.5px]">
          <thead>
            <tr className="text-left text-[10px] font-mono uppercase tracking-widest text-ink-3">
              <th scope="col" className="py-1 pr-3 font-normal">Date</th>
              <th scope="col" className="py-1 pr-3 font-normal">Status</th>
              <th scope="col" className="py-1 pr-3 font-normal">In</th>
              <th scope="col" className="py-1 font-normal">Out</th>
            </tr>
          </thead>
          <tbody>
            {days.map(d => {
              const s = STATUS[d.status] ?? { label: d.status || '—', cls: 'text-ink-2' }
              const inText = fmtClock(d.in_time)
              const outText = fmtClock(d.out_time) || (inText ? 'Not punched out' : '')
              return (
                <tr key={d.date} className="border-t border-border">
                  <td className="py-1.5 pr-3 font-mono text-ink-2">{fmtDateShort(d.date)}</td>
                  <td className={`py-1.5 pr-3 font-semibold ${s.cls}`}>{s.label}</td>
                  <td className={`py-1.5 pr-3 ${inText ? 'text-ink' : 'text-ink-3'}`}>{inText || '—'}</td>
                  <td className={`py-1.5 ${fmtClock(d.out_time) ? 'text-ink' : 'text-ink-3'}`}>{outText || '—'}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
    </div>
  )
}
