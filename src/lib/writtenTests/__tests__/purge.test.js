import { describe, it, expect } from 'vitest'
import { sheetPagePaths } from '../purge.js'

describe('sheetPagePaths', () => {
  it('lists the scans and every marked page of a sheet, never the question paper', () => {
    const paths = sheetPagePaths('wt_1', {
      lws_id: 'L1', marked_pages: 2, files: [{ path: 'wt_1/sheets/L1/01.pdf' }],
    })
    expect(paths).toEqual(['wt_1/sheets/L1/01.pdf', 'wt_1/marked/L1/01.jpg', 'wt_1/marked/L1/02.jpg'])
  })

  it('lists nothing for an absent student', () => {
    expect(sheetPagePaths('wt_1', { lws_id: 'L2', absent: true, files: [], marked_pages: 0 })).toEqual([])
  })
})
