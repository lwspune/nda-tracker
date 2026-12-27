import { describe, it, expect } from 'vitest'
import {
  validatePaperFiles, paperFilePath, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, DOCX_TYPE,
} from '../upload'

const pdf = (size = 1000) => ({ type: 'application/pdf', size, name: 'paper.pdf' })
const jpg = (size = 1000, name = 'p.jpg') => ({ type: 'image/jpeg', size, name })

describe('validatePaperFiles', () => {
  it('accepts one PDF, one Word file, or several photos', () => {
    expect(validatePaperFiles([pdf()]).ok).toBe(true)
    expect(validatePaperFiles([{ type: DOCX_TYPE, size: 500, name: 'qp.docx' }]).ok).toBe(true)
    const r = validatePaperFiles([jpg(1, '1.jpg'), jpg(2, '2.jpg'), jpg(3, '3.jpg')])
    expect(r.ok).toBe(true)
    expect(r.files.map(f => f.ext)).toEqual(['jpg', 'jpg', 'jpg'])
  })

  it('keeps the order the files were picked in (it is the page order)', () => {
    const r = validatePaperFiles([jpg(1, 'b.jpg'), jpg(1, 'a.jpg')])
    expect(r.files.map(f => f.name)).toEqual(['b.jpg', 'a.jpg'])
  })

  it('refuses nothing, an unknown type, an empty file and an oversized file', () => {
    expect(validatePaperFiles([]).ok).toBe(false)
    expect(validatePaperFiles([{ type: 'text/plain', size: 10, name: 'x.txt' }]).ok).toBe(false)
    expect(validatePaperFiles([pdf(0)]).ok).toBe(false)
    expect(validatePaperFiles([pdf(MAX_FILE_BYTES + 1)]).ok).toBe(false)
  })

  it('refuses too many files and too many bytes in total', () => {
    expect(validatePaperFiles(Array.from({ length: MAX_FILES + 1 }, () => jpg())).ok).toBe(false)
    const big = Math.floor(MAX_TOTAL_BYTES / 3) + 1
    expect(validatePaperFiles([pdf(big), pdf(big), pdf(big)]).ok).toBe(false)
  })
})

describe('paperFilePath', () => {
  it('files each page under the exam id, numbered from 01', () => {
    expect(paperFilePath('exam_1700000000000', 0, 'pdf')).toBe('exam_1700000000000/01.pdf')
    expect(paperFilePath('exam_1700000000000', 11, 'jpg')).toBe('exam_1700000000000/12.jpg')
  })

  it('refuses an exam id that could escape its folder', () => {
    expect(() => paperFilePath('../x', 0, 'pdf')).toThrow()
    expect(() => paperFilePath('a/b', 0, 'pdf')).toThrow()
    expect(() => paperFilePath('', 0, 'pdf')).toThrow()
  })
})
