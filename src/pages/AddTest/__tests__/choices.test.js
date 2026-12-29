import { describe, it, expect } from 'vitest'
import { addTestChoices } from '../choices'

// "Add a test" (2026-12-29): one button asks how the test was marked and opens
// the form that already exists for that way. Who gets which choice:
//   typed   - the office grid (Offline marks) for anyone who may upload results,
//             else a teacher's Written Quiz when the timetable gives them a class
//   evalbee - the results Excel, for anyone who may upload results
//   vault   - PYQ Vault checks it, for anyone with a subject and batch to send

describe('addTestChoices', () => {
  it('gives an uploader the office grid, the Excel and PYQ Vault', () => {
    expect(addTestChoices({ canUpload: true, canQuiz: false, canVault: true }))
      .toEqual([{ id: 'typed', via: 'offline' }, { id: 'evalbee' }, { id: 'vault' }])
  })

  it('gives a teacher the Written Quiz and PYQ Vault', () => {
    expect(addTestChoices({ canUpload: false, canQuiz: true, canVault: true }))
      .toEqual([{ id: 'typed', via: 'quiz' }, { id: 'vault' }])
  })

  it('prefers the office grid when a teacher may also upload results', () => {
    expect(addTestChoices({ canUpload: true, canQuiz: true, canVault: false }))
      .toEqual([{ id: 'typed', via: 'offline' }, { id: 'evalbee' }])
  })

  it('leaves out what the person cannot do', () => {
    expect(addTestChoices({ canUpload: false, canQuiz: false, canVault: true })).toEqual([{ id: 'vault' }])
    expect(addTestChoices({ canUpload: false, canQuiz: true, canVault: false })).toEqual([{ id: 'typed', via: 'quiz' }])
  })

  it('is empty for someone who can do none of them', () => {
    expect(addTestChoices({ canUpload: false, canQuiz: false, canVault: false })).toEqual([])
    expect(addTestChoices({})).toEqual([])
  })
})
