import { describe, it, expect } from 'vitest'
import { checkNewStudent, normalizeIndianMobile, blankNewStudent } from '../newStudent'

const BRANCHES = ['LWS Pune', 'APJ']
const BATCH_BRANCHES = { '12th_A': 'LWS Pune', '6M': 'LWS Pune', 'APJ 10th A': 'APJ' }

function existing(overrides = {}) {
  return {
    lws_id: 'LWS-100',
    canonical_name: 'Rohan Deshmukh',
    name_variants: [],
    mobile: '9822000001',
    eis_reg_no: '261001001',
    branch: 'LWS Pune',
    account_status: 'Active',
    ...overrides,
  }
}

function form(overrides = {}) {
  return {
    ...blankNewStudent({ today: '2026-11-23', branch: 'LWS Pune' }),
    name: 'Aarav Kulkarni',
    mobile: '9876543210',
    ...overrides,
  }
}

const opts = { branches: BRANCHES, batchBranches: BATCH_BRANCHES }

describe('normalizeIndianMobile', () => {
  it.each([
    ['9876543210', '9876543210'],
    ['98765 43210', '9876543210'],
    ['+91 98765-43210', '9876543210'],
    ['919876543210', '9876543210'],
    ['09876543210', '9876543210'],
  ])('%s → %s', (raw, want) => {
    expect(normalizeIndianMobile(raw)).toBe(want)
  })

  it.each(['', '12345', '98765432101234', 'abcdefghij', '1234567890'])(
    'rejects %s (never returns a partial number)', raw => {
      expect(normalizeIndianMobile(raw)).toBeNull()
    })
})

describe('blankNewStudent', () => {
  it('defaults the registration date to the given day and the student to a boarder', () => {
    const f = blankNewStudent({ today: '2026-11-23', branch: 'APJ' })
    expect(f.registrationDate).toBe('2026-11-23')
    expect(f.branch).toBe('APJ')
    expect(f.residential).toBe(true)
    expect(f.batches).toEqual([])
  })
})

describe('checkNewStudent — required fields', () => {
  it('a complete form yields a record and no errors', () => {
    const r = checkNewStudent(form({ batches: ['12th_A'] }), [existing()], opts)
    expect(r.errors).toEqual({})
    expect(r.record).toMatchObject({
      canonical_name: 'Aarav Kulkarni',
      mobile: '9876543210',
      branch: 'LWS Pune',
      batches: ['12th_A'],
      registration_date: '2026-11-23',
      account_status: 'Active',
      coming_status: 'Coming',
      residential: true,
      name_variants: ['Aarav Kulkarni'],
    })
  })

  it('tidies the name (trims, collapses inner spaces)', () => {
    const r = checkNewStudent(form({ name: '  Aarav   Kulkarni ' }), [], opts)
    expect(r.record.canonical_name).toBe('Aarav Kulkarni')
  })

  it.each([
    ['name', { name: '   ' }],
    ['mobile', { mobile: '' }],
    ['mobile', { mobile: '12345' }],
    ['branch', { branch: '' }],
    ['branch', { branch: 'Nowhere' }],
    ['registrationDate', { registrationDate: '' }],
    ['registrationDate', { registrationDate: '2026-02-30' }],
  ])('flags %s and returns no record', (field, patch) => {
    const r = checkNewStudent(form(patch), [], opts)
    expect(r.errors[field]).toBeTruthy()
    expect(r.record).toBeNull()
  })

  it('stores the mobile as 10 digits, whatever was typed', () => {
    const r = checkNewStudent(form({ mobile: '+91 98765 43210' }), [], opts)
    expect(r.record.mobile).toBe('9876543210')
  })
})

describe('checkNewStudent — optional fields', () => {
  it('EIS number is optional', () => {
    const r = checkNewStudent(form({ eisRegNo: '' }), [], opts)
    expect(r.errors).toEqual({})
    expect(r.record.eis_reg_no).toBe('')
  })

  it('parent mobiles split on commas/spaces/newlines, normalised and de-duplicated', () => {
    const r = checkNewStudent(form({ parentMobiles: '98220 11111, +91 9822011111\n9822022222' }), [], opts)
    expect(r.record.parent_mobiles).toEqual(['9822011111', '9822022222'])
  })

  it('a bad parent mobile is an error, not silently dropped', () => {
    const r = checkNewStudent(form({ parentMobiles: '9822011111, 12345' }), [], opts)
    expect(r.errors.parentMobiles).toMatch(/12345/)
  })

  it('a date of birth must be a real past date', () => {
    expect(checkNewStudent(form({ dob: '2026-13-01' }), [], opts).errors.dob).toBeTruthy()
    expect(checkNewStudent(form({ dob: '2027-01-01' }), [], opts).errors.dob).toBeTruthy()
    expect(checkNewStudent(form({ dob: '2009-05-10' }), [], opts).errors.dob).toBeUndefined()
  })

  it('a batch from another branch is refused', () => {
    const r = checkNewStudent(form({ batches: ['APJ 10th A'] }), [], opts)
    expect(r.errors.batches).toMatch(/APJ 10th A/)
  })

  it('day-scholar is carried through', () => {
    const r = checkNewStudent(form({ branch: 'APJ', residential: false }), [], opts)
    expect(r.record.residential).toBe(false)
  })

  it('match signatures carry the lower-cased name, mobile and EIS like an imported row', () => {
    const r = checkNewStudent(form({ eisRegNo: '261123001' }), [], opts)
    expect(r.record.match_signatures).toEqual(['aarav kulkarni', '9876543210', '261123001'])
  })
})

describe('checkNewStudent — clashes with existing students', () => {
  it('an EIS number already on record blocks saving and names the holder', () => {
    const r = checkNewStudent(form({ eisRegNo: ' 261001001 ' }), [existing()], opts)
    expect(r.errors.eisRegNo).toMatch(/Rohan Deshmukh/)
    expect(r.errors.eisRegNo).toMatch(/LWS-100/)
    expect(r.record).toBeNull()
  })

  it('a mobile already used by another student is a warning, not an error', () => {
    const r = checkNewStudent(form({ mobile: '9822000001' }), [existing()], opts)
    expect(r.errors).toEqual({})
    expect(r.record).not.toBeNull()
    expect(r.warnings).toEqual([
      expect.objectContaining({ kind: 'same_mobile', student: expect.objectContaining({ lws_id: 'LWS-100' }) }),
    ])
  })

  it('a near-identical name is a warning (one-letter typo)', () => {
    const r = checkNewStudent(form({ name: 'Rohan Deshmuk' }), [existing()], opts)
    expect(r.warnings.map(w => w.kind)).toContain('similar_name')
  })

  it('an existing name variant counts as a similar name', () => {
    const r = checkNewStudent(
      form({ name: 'Rohu D Deshmukh' }),
      [existing({ name_variants: ['Rohu D Deshmukh'] })],
      opts,
    )
    expect(r.warnings.map(w => w.kind)).toContain('similar_name')
  })

  it('a blocked student who matches is still reported, so they can be unblocked instead', () => {
    const r = checkNewStudent(form({ name: 'Rohan Deshmukh' }), [existing({ account_status: 'Block' })], opts)
    expect(r.warnings[0].student.account_status).toBe('Block')
  })

  it('one existing student matching on both name and mobile is reported once', () => {
    const r = checkNewStudent(form({ name: 'Rohan Deshmukh', mobile: '9822000001' }), [existing()], opts)
    expect(r.warnings).toHaveLength(1)
    expect(r.warnings[0].kinds).toEqual(['same_mobile', 'similar_name'])
  })

  it('an unrelated name is not flagged', () => {
    const r = checkNewStudent(form({ name: 'Aarav Kulkarni' }), [existing()], opts)
    expect(r.warnings).toEqual([])
  })
})
