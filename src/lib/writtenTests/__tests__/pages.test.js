import { describe, it, expect } from 'vitest'
import { markedPageOverlays } from '../pages.js'

const counted = [
  { label: '1', outcome: 'scored', awarded: 2, maxMarks: 3 },
  { label: '2', outcome: 'not_attempted', awarded: null, maxMarks: 2 },
]
const urls = { 'wt_1/marked/L1/01.jpg': 'u0', 'wt_1/marked/L1/02.jpg': 'u1' }

describe('markedPageOverlays', () => {
  it('puts each scored question\'s final marks on its page', () => {
    const marks = [
      { kind: 'score', page: 1, label: '1', x: 80, y: 10 },
      { kind: 'score', page: 2, label: '2', x: 80, y: 50 },
      { kind: 'tick', page: 1, label: '1', x: 10, y: 10 },
    ]
    const pages = markedPageOverlays({ testId: 'wt_1', lwsId: 'L1', markedPages: 2, counted, marks, urls })
    expect(pages).toHaveLength(2)
    expect(pages[0]).toEqual({ url: 'u0', scores: [{ x: 80, y: 10, text: '2/3' }] })
    expect(pages[1].scores).toEqual([])  // unanswered: no score box
  })

  it('skips a page with no signed link and returns none once pages are removed', () => {
    expect(markedPageOverlays({ testId: 'wt_1', lwsId: 'L1', markedPages: 3, counted, marks: [], urls })).toHaveLength(2)
    expect(markedPageOverlays({ testId: 'wt_1', lwsId: 'L1', markedPages: 2, counted, marks: [], urls, pagesRemoved: true })).toEqual([])
  })
})
