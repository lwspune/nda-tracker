import { strengthBand } from '../../lib/writtenTests/chapters'

// Chapter-wise strength of a written test (2026-12-28): one bar per chapter,
// weakest first, its length the share of the chapter's counted marks won. The
// marks, the percent and a word for the band are written beside each bar, so
// the colour never carries the meaning alone. Rows come from
// lib/writtenTests/chapters.js. `students`: the class view, which also says how
// many students' sheets reached each chapter.

const BAND = {
  strong: { bar: 'bg-success', word: 'Strong' },
  ok: { bar: 'bg-warning', word: 'Getting there' },
  weak: { bar: 'bg-danger', word: 'Work on this' },
}
const fmt = n => String(Number(n))

export default function ChapterStrength({ chapters, title = 'Chapter-wise strength', students = false }) {
  if (!chapters?.length) return null
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-bold uppercase tracking-wide text-ink-2">{title}</div>
      <ul aria-label={title} className="flex flex-col gap-2">
        {chapters.map(c => {
          const band = BAND[strengthBand(c.pct)]
          return (
            <li key={c.chapter} className="flex flex-col gap-0.5">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 font-semibold text-ink">{c.chapter}</span>
                <span className="ml-auto shrink-0 font-mono text-ink">{fmt(c.awarded)} / {fmt(c.max)}</span>
                <span className="w-11 shrink-0 text-right font-mono font-bold text-ink">{c.pct}%</span>
              </div>
              <div className="h-2 rounded-full bg-surface-3" aria-hidden="true">
                <div className={`h-2 rounded-full ${band.bar}`} style={{ width: `${Math.max(2, c.pct)}%` }} />
              </div>
              <span className="text-[11.5px] text-ink-2">
                {band.word}{students ? ` · ${c.students} ${c.students === 1 ? 'student' : 'students'}` : ''}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
