import { describe, it, expect } from 'vitest'
import { answerStrips, stripImages } from '../answerStrips'

// Mark positions from a real sheet (HSC Geography, 2026-12-28), in page percent.
const m = (label, page, kind, x, y, extra = {}) => ({ label, page, kind, x, y, w: null, h: null, toX: null, toY: null, ...extra })
const marks = [
  m('1 (C)(1)', 3, 'cross', 36.9, 28.6), m('1 (C)(1)', 3, 'score', 44.1, 28.6),
  m('1 (C)(2)', 3, 'cross', 36.9, 31.6), m('1 (C)(2)', 3, 'score', 52.7, 31.6),
  m('2 (3)', 5, 'score', 80, 50),
  m('2 (4)', 5, 'circle', 69.6, 66, { w: 28.2, h: 3.5 }), m('2 (4)', 5, 'tick', 86.7, 83.5),
  m('2 (4)', 5, 'note', 18.1, 92.5), m('2 (4)', 5, 'score', 76.6, 89.5),
  m('7 (1)', 11, 'tick', 60, 28), m('7 (1)', 11, 'tick', 70, 85),
  m('7 (1)', 12, 'tick', 55, 25), m('7 (1)', 12, 'note', 30, 36, { toX: 40, toY: 33 }), m('7 (1)', 12, 'score', 80, 41),
]

describe('answerStrips', () => {
  it('cuts a one-line answer to its own line and the width its marks need, so it shows larger', () => {
    const [s, ...rest] = answerStrips(marks, '1 (C)(2)')
    expect(rest).toEqual([])
    expect(s).toMatchObject({ page: 3, short: true })
    expect(s.top).toBeGreaterThan(28.6)   // not the line above
    expect(s.top).toBeLessThan(31.6 - 2)
    expect(s.bottom).toBeGreaterThan(31.6 + 2)
    expect(s.bottom).toBeLessThan(37)
    expect(s.left).toBe(0)
    expect(s.right).toBeGreaterThan(52.7 + 4)
    expect(s.right).toBeLessThan(70)
  })

  it('runs a long answer from below the previous question\'s marks to its own last mark, full width', () => {
    const [s] = answerStrips(marks, '2 (4)')
    expect(s).toMatchObject({ page: 5, short: false, left: 0, right: 100 })
    expect(s.top).toBeGreaterThan(50)
    expect(s.top).toBeLessThan(60)
    expect(s.bottom).toBeGreaterThan(92.5)
    expect(s.bottom).toBeLessThanOrEqual(100)
  })

  it('follows an answer onto the next page: to the bottom of the first, from the top of the next', () => {
    const strips = answerStrips(marks, '7 (1)')
    expect(strips.map(s => s.page)).toEqual([11, 12])
    expect(strips[0]).toMatchObject({ top: 0, bottom: 100, short: false })
    expect(strips[1].top).toBe(0)
    expect(strips[1].bottom).toBeGreaterThan(41)
    expect(strips[1].bottom).toBeLessThan(50)
  })

  it('gives nothing for a question with no marks on the pages', () => {
    expect(answerStrips(marks, '3 (1)')).toEqual([])
    expect(answerStrips([], '1 (C)(2)')).toEqual([])
  })
})

describe('stripImages', () => {
  const urls = { 'wt_1/marked/L1/03.jpg': 'https://signed/3', 'wt_1/marked/L1/05.jpg': 'https://signed/5' }
  const counted = [
    { label: '1 (C)(1)', outcome: 'scored', awarded: 0, maxMarks: 1 },
    { label: '1 (C)(2)', outcome: 'scored', awarded: 1, maxMarks: 1 },   // the teacher changed it to 1
  ]
  it('links each strip to its signed page and lays the final scores inside it over the strip', () => {
    const [s] = stripImages({ testId: 'wt_1', lwsId: 'L1', strips: answerStrips(marks, '1 (C)(2)'), urls, counted, marks })
    expect(s.url).toBe('https://signed/3')
    expect(s.page).toBe(3)
    // Its own score shows the final 1/1; the line above's score sits outside the band.
    expect(s.scores.map(x => x.text)).toEqual(['1/1'])
    expect(s.scores[0].x).toBeGreaterThan(0)
    expect(s.scores[0].x).toBeLessThan(100)
    expect(s.scores[0].y).toBeGreaterThan(0)
    expect(s.scores[0].y).toBeLessThan(100)
  })
  it('drops a strip whose page has no link (pages removed)', () => {
    expect(stripImages({ testId: 'wt_1', lwsId: 'L1', strips: answerStrips(marks, '7 (1)'), urls, counted, marks })).toEqual([])
  })
})
