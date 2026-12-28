// Where a student's answer to one question sits on their marked pages, for
// the teacher's review (2026-12-28). PURE.
//
// PYQ Vault places every mark beside the answer it judges (ticks and crosses
// at the working, a circled score at the end), and an answer book runs down the
// page in question order. So a question's answer is the band between the
// previous question's marks and its own last mark, carried onto the next page
// when its marks continue there. A one-line answer is cut to its own line and
// the width its marks need, so it shows larger. Boxes are in page percent.
//
// The box follows the grader's marks: a mark in the wrong place gives the
// wrong band, which is why the teacher can always open the full page.
import { markedPath } from './upload.js'
import { scoreText } from '../assignments/pageMarks.js'

const SHORT_SPAN = 6        // marks within this height on one page: a one-line answer
const LINE_ABOVE = 2.4      // a one-line answer's band above its marks' line ...
const LINE_BELOW = 4        // ... and below it, where a wrapped second line goes
const SHORT_LEFT = 45       // a one-line answer is written up to this far left of its first mark
const PAD = 3

const clamp = v => Math.min(100, Math.max(0, v))

// The area a mark covers, as the PYQ Vault drawing sizes it.
function extent(m) {
  const x = Number(m.x), y = Number(m.y)
  const box = (l, r, t, b) => ({ l, r, t, b, cy: y })
  let e
  if (m.kind === 'circle') e = box(x - Number(m.w) / 2, x + Number(m.w) / 2, y - Number(m.h) / 2, y + Number(m.h) / 2)
  else if (m.kind === 'score') e = box(x - 4, x + 4, y - 2, y + 2)
  else if (m.kind === 'note') e = box(x, x + 30, y - 2, y + 2)
  else e = box(x - 2, x + 2, y - 2, y + 2)
  if (m.kind === 'note' && m.toX !== null && m.toX !== undefined) {
    const tx = Number(m.toX), ty = Number(m.toY)
    e = { ...e, l: Math.min(e.l, tx), r: Math.max(e.r, tx), t: Math.min(e.t, ty), b: Math.max(e.b, ty) }
  }
  return e
}

// marks: every mark on one sheet ({ label, page, kind, x, y, w, h, toX, toY }).
// → [{ page, top, bottom, left, right, short }], in page order; [] when the
// question has no mark on the pages.
export function answerStrips(marks, label) {
  const byLabel = new Map()
  for (const m of marks ?? []) {
    const list = byLabel.get(m.label) ?? []
    list.push({ page: m.page, ...extent(m) })
    byLabel.set(m.label, list)
  }
  const mine = byLabel.get(label)
  if (!mine?.length) return []

  const firstAt = list => {
    const page = Math.min(...list.map(e => e.page))
    return [page, Math.min(...list.filter(e => e.page === page).map(e => e.t))]
  }
  const order = [...byLabel.keys()].sort((a, b) => {
    const [pa, ta] = firstAt(byLabel.get(a)), [pb, tb] = firstAt(byLabel.get(b))
    return pa - pb || ta - tb
  })
  const prev = byLabel.get(order[order.indexOf(label) - 1]) ?? []
  const pages = [...new Set(mine.map(e => e.page))].sort((a, b) => a - b)

  const on = page => mine.filter(e => e.page === page)
  if (pages.length === 1) {
    const es = on(pages[0])
    const t = Math.min(...es.map(e => e.t)), b = Math.max(...es.map(e => e.b))
    if (b - t <= SHORT_SPAN) {
      const cy = es.map(e => e.cy)
      return [{
        page: pages[0], short: true,
        top: clamp(Math.min(...cy) - LINE_ABOVE), bottom: clamp(Math.max(...cy) + LINE_BELOW),
        left: clamp(Math.min(...es.map(e => e.l)) - SHORT_LEFT), right: clamp(Math.max(...es.map(e => e.r)) + 6),
      }]
    }
  }
  return pages.map((page, i) => {
    const es = on(page)
    const t = Math.min(...es.map(e => e.t))
    let top = 0
    if (i === 0) {
      const above = prev.filter(e => e.page === page && e.b <= t + 1)
      if (above.length) top = Math.min(Math.max(...above.map(e => e.b)) + 0.5, t - PAD)
    }
    const last = i === pages.length - 1
    return { page, short: false, top: clamp(top), bottom: last ? clamp(Math.max(...es.map(e => e.b)) + PAD) : 100, left: 0, right: 100 }
  })
}

// Each strip with its signed page link and the FINAL scores that fall inside
// it, placed in strip percent: the stored pages carry no scores (pages.js), so
// a mark the teacher changed shows its new value here too. A strip whose page
// has no link (pages removed after the keep period) is dropped.
export function stripImages({ testId, lwsId, strips, urls, counted, marks }) {
  const byLabel = new Map((counted ?? []).map(r => [r.label, r]))
  const out = []
  for (const s of strips ?? []) {
    const url = urls?.[markedPath(testId, lwsId, s.page - 1)]
    if (!url) continue
    const w = s.right - s.left, h = s.bottom - s.top
    const scores = (marks ?? [])
      .filter(m => m.kind === 'score' && m.page === s.page && byLabel.get(m.label)?.outcome === 'scored')
      .filter(m => m.x >= s.left && m.x <= s.right && m.y >= s.top && m.y <= s.bottom)
      .map(m => ({ x: ((m.x - s.left) / w) * 100, y: ((m.y - s.top) / h) * 100, text: scoreText(byLabel.get(m.label)) }))
    out.push({ ...s, url, scores })
  }
  return out
}
