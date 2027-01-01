import { Card } from '../../components/ui'
import { writtenTestStatus } from './statusLabel'
import WrittenTestActions from './WrittenTestActions'

// A written test in the Exams list before its results are recorded
// (2026-12-29). Once published it is the exam's own card, which shows the
// same status line and buttons, so a test never shows twice.

const STATUS_TONE = {
  amber:   'bg-amber-50 text-amber-800 border-amber-200',
  green:   'bg-green-50 text-green-800 border-green-200',
  neutral: 'bg-surface-2 text-ink-2 border-border',
}

export function WrittenTestStatusChip({ status }) {
  return (
    <span className={`self-start text-[11px] font-semibold border rounded-full px-2 py-0.5 ${STATUS_TONE[status.tone]}`}>
      {status.label}
    </span>
  )
}

export default function WrittenTestRow({ test: t, mode, email, targets, authorName }) {
  const st = writtenTestStatus(t)
  return (
    <Card data-testid="written-test-card"
          className={`!p-0 overflow-hidden ${st.stage === 'needs' ? 'border-l-4 !border-l-amber-400' : ''}`}>
      <div className="flex flex-col xl:flex-row xl:flex-wrap xl:items-center gap-3 px-4 py-3">
        <div className="flex-1 min-w-0 xl:min-w-[240px] flex flex-col">
          <h3 className="font-bold text-[14px] text-ink flex flex-wrap items-center gap-2">
            {t.name}
            <span className="text-[9px] font-bold uppercase tracking-wide bg-surface-2 text-ink-3 border border-border rounded-full px-2 py-0.5">
              PYQ Vault check
            </span>
          </h3>
          <div className="flex items-center flex-wrap gap-x-3 mt-1 text-[11px] font-mono text-ink-3">
            <span>{t.date}</span>
            {t.subject && <><span aria-hidden="true" className="hidden sm:inline">·</span><span>{t.subject}</span></>}
            {t.batch && <><span aria-hidden="true" className="hidden sm:inline">·</span><span className="text-accent">{t.batch}</span></>}
            {t.createdBy && <><span aria-hidden="true" className="hidden sm:inline">·</span><span title={t.createdBy}>by {authorName(t.createdBy)}</span></>}
          </div>
          <div className="mt-1.5"><WrittenTestStatusChip status={st} /></div>
        </div>
        <WrittenTestActions test={t} mode={mode} email={email} targets={targets} hasExam={false} />
      </div>
    </Card>
  )
}
