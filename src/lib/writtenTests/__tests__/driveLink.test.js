import { describe, it, expect } from 'vitest'
import { checkDriveLink } from '../driveLink'

const ID = '1AbC_dEfGh-IjKlMnOpQrStUvWxYz012'
const CLEAN = `https://drive.google.com/drive/folders/${ID}`

describe('checkDriveLink', () => {
  it.each([
    CLEAN,
    `  ${CLEAN}?usp=sharing `,
    `https://drive.google.com/drive/u/2/folders/${ID}?usp=drive_link`,
    `drive.google.com/drive/folders/${ID}`,
    `https://drive.google.com/open?id=${ID}`,
    `https://drive.google.com/folderview?id=${ID}&usp=sharing`,
    `https://drive.google.com/drive/mobile/folders/${ID}?usp=sharing`,
  ])('keeps one clean folder link from %s', raw => {
    expect(checkDriveLink(raw)).toEqual({ ok: true, link: CLEAN })
  })

  it('keeps the resource key an old folder needs to open', () => {
    expect(checkDriveLink(`${CLEAN}?resourcekey=0-abc_D&usp=sharing`)).toEqual({ ok: true, link: `${CLEAN}?resourcekey=0-abc_D` })
  })

  it('asks for the folder when given one file or a Google document', () => {
    expect(checkDriveLink(`https://drive.google.com/file/d/${ID}/view`).error).toMatch(/one file.*folder/i)
    expect(checkDriveLink(`https://docs.google.com/document/d/${ID}/edit`).error).toMatch(/one file.*folder/i)
  })

  it.each(['', '   ', null, undefined])('asks for a link when it is empty (%s)', raw => {
    expect(checkDriveLink(raw).error).toMatch(/paste/i)
  })

  it.each([
    'hello', 'https://photos.app.goo.gl/abc', 'javascript:alert(1)', 'https://drive.google.com/drive/my-drive',
    `https://drive.google.com.evil.in/drive/folders/${ID}`, `https://evil.in/drive.google.com/drive/folders/${ID}`,
    'https://drive.google.com/drive/folders/abc',
  ])('refuses %s', raw => {
    expect(checkDriveLink(raw).ok).toBe(false)
  })
})
