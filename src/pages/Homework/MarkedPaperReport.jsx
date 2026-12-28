import { useId, useMemo, useState } from 'react'
import { buildPaperReport } from '../../lib/assignments/paperReport'
import { pagesRemovedNote } from '../../lib/assignments/retention'
import ChapterStrength from '../WrittenTests/ChapterStrength'

// A graded homework, as the student reads it (2026-10-16): the score, where
// the marks went, what to work on first, every question's comment, and their
// own pages with the grader's marks on them. Every number comes from
// buildPaperReport, the same builder the downloadable PDF is laid out from.
//
// The marked pages are the exact images the grader approved in
// grading:preview, so the page can never disagree with what was checked.

const fmt = n => String(Number(n))
const LINK_FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent'

function SectionTitle({ children }) {
  return <div className="text-[11px] font-bold uppercase tracking-wide text-ink-2">{children}</div>
}

function Summary({ r }) {
  const c = r.counts
  return (
    <div className="flex flex-col gap-1">
      <div className="text-ink-2">
        {r.pct}% · Full marks {c.full} · Part marks {c.partial} · No marks {c.zero} · Not attempted {c.notAttempted}
      </div>
      {r.potential.avoidable > 0 && (
        <p className="text-ink">
          Fix the calculation errors in {r.potential.questions.join(', ')} and this is{' '}
          <span className="font-bold font-mono">{fmt(r.potential.marks)} / {fmt(r.max)}</span> ({r.potential.pct}%).
        </p>
      )}
    </div>
  )
}

// One series of magnitudes: a single hue, one bar per cause, the marks and
// questions written beside it, so no legend and no colour-only meaning.
function WhereMarksWent({ lost }) {
  const widest = Math.max(...lost.map(l => l.marks))
  return (
    <div className="flex flex-col gap-1.5">
      <SectionTitle>Where your marks went</SectionTitle>
      <ul aria-label="Where your marks went" className="flex flex-col gap-2">
        {lost.map(l => (
          <li key={l.key} className="flex flex-col gap-0.5" title={`${l.label}: ${fmt(l.marks)} mark${l.marks === 1 ? '' : 's'} (${l.questions.join(', ')})`}>
            <div className="flex items-baseline gap-2">
              <span className="font-semibold text-ink">{l.label}</span>
              <span className="ml-auto font-mono text-ink">−{fmt(l.marks)}</span>
            </div>
            <div className="h-1.5 rounded-full bg-accent-soft" aria-hidden="true">
              <div className="h-1.5 rounded-full bg-accent" style={{ width: `${Math.max(3, (100 * l.marks) / widest)}%` }} />
            </div>
            <span className="text-[11.5px] text-ink-2">{l.questions.join(', ')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Focus({ focus }) {
  return (
    <div className="flex flex-col gap-1.5">
      <SectionTitle>What to focus on</SectionTitle>
      <ul aria-label="What to focus on" className="flex flex-col gap-2">
        {focus.map(f => (
          <li key={f.label} className="rounded-lg border-l-[3px] border-accent bg-accent-soft px-3 py-2">
            <div className="flex items-baseline gap-2">
              <span className="font-semibold text-ink">{f.heading}</span>
              <span className="ml-auto shrink-0 font-mono text-ink-2">{f.label} · −{fmt(f.lost)}</span>
            </div>
            {f.missing && <div className="text-ink-2">{f.missing}</div>}
          </li>
        ))}
      </ul>
    </div>
  )
}

// The written feedback — smaller fixes, what went well / what to work on, and
// every question's comment — behind one closed toggle (owner decision,
// 2026-11-05). Kept rather than removed: the marked pages are purged
// GRADED_KEEP_DAYS after grading, and this is then the only place the comments remain on screen.
function Comments({ smallerFixes, wentWell, nextSteps, grades }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-controls={id}
        className={`self-start text-[12.5px] font-semibold text-accent hover:underline min-h-[32px] rounded ${LINK_FOCUS}`}
      >
        Comments on each question <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div id={id} className="flex flex-col gap-3">
          {smallerFixes.length > 0 && <SmallerFixes smallerFixes={smallerFixes} />}
          {(wentWell || nextSteps) && (
            <div className="flex flex-col gap-1">
              {wentWell && <div><span className="font-semibold text-ink-2">What went well: </span>{wentWell}</div>}
              {nextSteps && <div><span className="font-semibold text-ink-2">What to work on: </span>{nextSteps}</div>}
            </div>
          )}
          <Questions grades={grades} />
        </div>
      )}
    </div>
  )
}

function SmallerFixes({ smallerFixes }) {
  return (
    <div className="flex flex-col gap-1.5">
      {smallerFixes.length > 0 && (
        <ul aria-label="Smaller fixes" className="flex flex-col divide-y divide-border">
          {smallerFixes.map(f => (
            <li key={f.cause} className="flex items-baseline gap-2 py-1.5">
              <span className="min-w-0">
                <span className="font-semibold text-ink">{f.heading}: </span>
                <span className="text-ink-2">{f.advice} {f.questions.join(', ')}</span>
              </span>
              <span className="ml-auto shrink-0 font-mono text-ink-2">−{fmt(f.marks)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Questions({ grades }) {
  return (
    <ul className="flex flex-col divide-y divide-border border border-border rounded-lg">
      {grades.map(g => (
        <li key={g.position} className="px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="font-semibold">{g.label}</span>
            <span className="font-mono text-ink-2 ml-auto">
              {g.outcome === 'scored' ? `${g.awarded} / ${g.maxMarks}` : `— / ${g.maxMarks}`}
            </span>
          </div>
          {g.outcome !== 'scored' && <div className="text-ink-3">Not attempted</div>}
          {g.changedByTeacher && <div className="text-ink-2 font-semibold">Marks changed by your teacher</div>}
          {g.studentNote && <div className="text-ink-2"><span className="font-semibold">Your teacher: </span>{g.studentNote}</div>}
          {g.earned && (
            <div className="text-green-800">
              <span aria-hidden="true">✓ </span><span className="sr-only">Earned: </span><span>{g.earned}</span>
            </div>
          )}
          {g.missing && (
            <div className="text-red-800">
              <span aria-hidden="true">✗ </span><span className="sr-only">Missing: </span><span>{g.missing}</span>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

// The PDF leads the report (2026-11-05): it is the copy students keep, and it
// sat below every comment and page. Absent once the pages are purged.
function DownloadReport({ url }) {
  return (
    <a href={url} target="_blank" rel="noopener noreferrer"
       className={`btn btn-secondary min-h-[44px] self-start text-[13px] ${LINK_FOCUS}`}>
      <span aria-hidden="true">⬇ </span>Download marked paper (PDF)
    </a>
  )
}

// A page is a link (homework: the scores are drawn into the image) or
// { url, scores } (written tests graded by PYQ Vault, 2026-12-27): the scores
// are placed over the page from the final grade, so a mark the teacher changed
// shows its new value on the page too.
export function MarkedPages({ pages, title = 'Your marked pages' }) {
  return (
    <div className="flex flex-col gap-2">
      <SectionTitle>{title}</SectionTitle>
      <div className="flex flex-col gap-3">
        {pages.map((page, i) => {
          const url = typeof page === 'string' ? page : page.url
          const scores = typeof page === 'string' ? [] : page.scores ?? []
          return (
            <a key={url} href={url} target="_blank" rel="noopener noreferrer" className={`relative block rounded-lg ${LINK_FOCUS}`}>
              <img src={url} alt={`Marked page ${i + 1} of ${pages.length}`} loading="lazy"
                   className="w-full rounded-lg border border-border" />
              {scores.map((s, j) => (
                <span key={j} data-testid="page-score"
                      className="absolute -translate-x-1/2 -translate-y-1/2 rounded border-2 border-red-700 bg-white/90 px-1.5 font-mono text-[13px] font-bold text-red-700"
                      style={{ left: `${s.x}%`, top: `${s.y}%` }}>
                  {s.text}
                </span>
              ))}
            </a>
          )
        })}
      </div>
      <p className="text-[11.5px] text-ink-3">Tap a page to open it full size.</p>
    </div>
  )
}

export default function MarkedPaperReport({ sub }) {
  const r = useMemo(() => buildPaperReport(sub.grades), [sub.grades])
  const pages = sub.markedPages ?? []
  return (
    <div className="flex flex-col gap-4 text-[12.5px]">
      {sub.reportUrl && <DownloadReport url={sub.reportUrl} />}
      <Summary r={r} />
      <ChapterStrength chapters={sub.chapters} />
      {r.lost.length > 0 && <WhereMarksWent lost={r.lost} />}
      {r.focus.length > 0 && <Focus focus={r.focus} />}
      <Comments smallerFixes={r.smallerFixes} wentWell={sub.wentWell} nextSteps={sub.nextSteps} grades={sub.grades} />
      {pages.length > 0 && <MarkedPages pages={pages} />}
      {sub.pagesRemoved && (
        <p className="text-ink-3">
          {pagesRemovedNote()}
        </p>
      )}
    </div>
  )
}
