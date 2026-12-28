import { useState } from 'react'

// The student's answer to one question, cut from their marked page (2026-12-28),
// for the teacher's review. Strips come from lib/writtenTests/answerStrips.js;
// each is a link to the full page. A long answer is cut short until opened, so
// the marks box stays near on a phone. Final scores are laid over the strip.

const PAGE_ASPECT = 0.72   // width / height of a phone photo of a page, until the image says
const CAPPED_PX = 200

function Strip({ s, label }) {
  const [aspect, setAspect] = useState(PAGE_ASPECT)
  const w = s.right - s.left, h = s.bottom - s.top
  return (
    <a href={s.url} target="_blank" rel="noopener noreferrer"
       aria-label={`Q.${label}: the student's answer on page ${s.page}. Open the page full size`}
       className="relative block overflow-hidden rounded-lg border border-border focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
       style={{ aspectRatio: `${(aspect * w) / h}` }}>
      {/* Full size from the start and loaded at once: on an iPhone a lazy image
          that sat zero-high above the strip, clipped, was never loaded
          (2026-12-28). Every strip of a page shares its one link, so the page
          downloads once. */}
      <img src={s.url} alt="" className="absolute max-w-none"
           onLoad={e => { const i = e.currentTarget; if (i.naturalWidth && i.naturalHeight) setAspect(i.naturalWidth / i.naturalHeight) }}
           style={{ width: `${10000 / w}%`, height: `${10000 / h}%`, left: `${(-s.left * 100) / w}%`, top: `${(-s.top * 100) / h}%` }} />
      {s.scores.map((x, j) => (
        <span key={j} className="absolute -translate-x-1/2 -translate-y-1/2 rounded border-2 border-red-700 bg-white/90 px-1.5 font-mono text-[12px] font-bold text-red-700"
              style={{ left: `${Math.min(90, Math.max(10, x.x))}%`, top: `${Math.min(80, Math.max(20, x.y))}%` }}>{x.text}</span>
      ))}
      <span className="absolute bottom-1 left-1 rounded bg-white/90 px-1.5 text-[10.5px] text-ink-2">page {s.page}</span>
    </a>
  )
}

export default function AnswerStrip({ strips, label }) {
  const [open, setOpen] = useState(false)
  if (!strips) return null
  if (strips.length === 0) return <div className="text-ink-3">No answer on the pages</div>
  const long = strips.some(s => !s.short)
  const pages = new Set(strips.map(s => s.page)).size
  return (
    <div className="flex flex-col gap-1">
      <div className="text-[11px] font-bold uppercase tracking-wide text-ink-2">
        Student&apos;s answer{pages > 1 ? ` · ${pages} pages` : ''}
      </div>
      <div className={`relative flex flex-col gap-1.5 ${long && !open ? 'overflow-hidden' : ''}`}
           style={long && !open ? { maxHeight: CAPPED_PX } : undefined}>
        {strips.map(s => <Strip key={s.page} s={s} label={label} />)}
        {long && !open && <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-b from-transparent to-white" />}
      </div>
      {long && (
        <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
                className="self-start min-h-[32px] font-semibold text-accent hover:underline rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40">
          {open ? 'Show less' : 'Show whole answer'} <span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
      )}
    </div>
  )
}
