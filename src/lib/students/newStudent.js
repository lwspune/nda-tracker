// Adding ONE student by hand (Students → ➕ Add Student).
//
// Pure: turns the form into the `students` row the `add_student` database
// function inserts, and says what is wrong with it. The Excel import stays the
// bulk path; this is for a walk-in who is not on an EIS export yet.
//
// Two kinds of finding, deliberately different:
//   - errors   block saving. A missing or malformed field, or an EIS number that
//              already belongs to someone (the database refuses it too — a
//              partial unique index — so this is the friendly copy of that rule).
//   - warnings need an explicit "this is a different student" tick. The same own
//              mobile (siblings would then share a login) or a name that looks
//              like an existing student's. Never auto-resolved: an ambiguous
//              match is the admin's call ([[feedback_conservative_auto_merge]]).
//              Blocked students are included on purpose — a returning student
//              should be unblocked, not added a second time.
//
// EIS is OPTIONAL. Mobile is required instead, because it is what lets the
// Excel import find this student later (mergeStudents step 2) and fill the EIS
// number in, rather than inserting a duplicate.

import { nameMatchReasons } from '../merge/deduplication'

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

// Strict: a 10-digit Indian mobile, or null. Accepts the usual ways it is typed
// (+91, a leading 0, spaces, dashes). Never returns a partial number — unlike
// attendanceSlice's matcher, which passes odd lengths through for fuzzy lookup.
export function normalizeIndianMobile(raw) {
  let d = String(raw ?? '').replace(/\D/g, '')
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2)
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1)
  return /^[6-9]\d{9}$/.test(d) ? d : null
}

function isRealIsoDate(s) {
  const m = ISO_DATE.exec(s || '')
  if (!m) return false
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

function tidyName(s) {
  return String(s ?? '').trim().replace(/\s+/g, ' ')
}

export function blankNewStudent({ today, branch = '' }) {
  return {
    name: '',
    mobile: '',
    parentMobiles: '',
    branch,
    batches: [],
    registrationDate: today,
    eisRegNo: '',
    dob: '',
    gender: '',
    residential: true,
  }
}

function summary(s) {
  return {
    lws_id: s.lws_id,
    canonical_name: s.canonical_name || s.name || '',
    branch: s.branch || '',
    mobile: s.mobile || '',
    account_status: s.account_status || '',
  }
}

/**
 * @param {object} form       the AddStudentModal draft (see blankNewStudent)
 * @param {Array}  existing   snake_case students (studentList)
 * @param {object} opts
 * @param {string[]} opts.branches       the central branch list (Settings)
 * @param {object}   opts.batchBranches  batch name → branch (syllabusBatchBranches)
 * @param {string}   [opts.today]        YYYY-MM-DD, for the date-of-birth check
 * @returns {{ errors: object, warnings: Array, record: object|null }}
 */
export function checkNewStudent(form, existing = [], opts = {}) {
  const { branches = [], batchBranches = {}, today = form.registrationDate } = opts
  const errors = {}

  const name = tidyName(form.name)
  if (!name) errors.name = 'Enter the student’s name.'

  const mobile = normalizeIndianMobile(form.mobile)
  if (!String(form.mobile ?? '').trim()) errors.mobile = 'Enter the student’s mobile number.'
  else if (!mobile) errors.mobile = 'Enter a 10-digit mobile number.'

  const parentRaw = String(form.parentMobiles ?? '').split(/[\s,;]+/).filter(Boolean)
  // Spaces split numbers, so "98220 11111" arrives as two pieces — rejoin runs of
  // digit groups that only make sense together before validating.
  const parentPieces = []
  for (const piece of parentRaw) {
    const last = parentPieces[parentPieces.length - 1]
    if (last !== undefined && !normalizeIndianMobile(last) && normalizeIndianMobile(last + piece)) {
      parentPieces[parentPieces.length - 1] = last + piece
    } else {
      parentPieces.push(piece)
    }
  }
  const badParents = parentPieces.filter(p => !normalizeIndianMobile(p))
  if (badParents.length) errors.parentMobiles = `Not a 10-digit mobile: ${badParents.join(', ')}`
  const parentMobiles = [...new Set(parentPieces.map(normalizeIndianMobile).filter(Boolean))]

  const branch = String(form.branch ?? '').trim()
  if (!branch) errors.branch = 'Choose a branch.'
  else if (!branches.includes(branch)) errors.branch = `“${branch}” is not a branch in Settings.`

  const batches = [...new Set(form.batches ?? [])]
  const foreign = batches.filter(b => batchBranches[b] && batchBranches[b] !== branch)
  if (foreign.length) errors.batches = `Not a ${branch || 'this branch'} batch: ${foreign.join(', ')}`

  const registrationDate = String(form.registrationDate ?? '').trim()
  if (!registrationDate) errors.registrationDate = 'Enter the registration date.'
  else if (!isRealIsoDate(registrationDate)) errors.registrationDate = 'Enter a real date.'

  const dob = String(form.dob ?? '').trim()
  if (dob && (!isRealIsoDate(dob) || dob >= today)) errors.dob = 'Enter a real date of birth, before today.'

  const eis = String(form.eisRegNo ?? '').trim()
  if (eis) {
    const holder = existing.find(s => String(s.eis_reg_no ?? '').trim() === eis)
    if (holder) {
      errors.eisRegNo = `EIS ${eis} already belongs to ${holder.canonical_name} (${holder.lws_id}).`
    }
  }

  // Warnings — one per existing student, however many ways they match.
  const warnings = []
  if (name || mobile) {
    for (const s of existing) {
      const kinds = []
      if (mobile && normalizeIndianMobile(s.mobile) === mobile) kinds.push('same_mobile')
      if (name) {
        const names = [s.canonical_name, ...(s.name_variants || [])].filter(Boolean)
        if (names.some(n => nameMatchReasons(name, n).reasons.length > 0)) kinds.push('similar_name')
      }
      if (kinds.length) warnings.push({ kind: kinds[0], kinds, student: summary(s) })
    }
  }

  const ok = Object.keys(errors).length === 0
  return {
    errors,
    warnings,
    record: ok ? {
      canonical_name: name,
      mobile,
      parent_mobiles: parentMobiles,
      branch,
      batches,
      registration_date: registrationDate,
      eis_reg_no: eis,
      dob,
      gender: String(form.gender ?? '').trim(),
      residential: form.residential !== false,
      account_status: 'Active',
      coming_status: 'Coming',
      name_variants: [name],
      match_signatures: [name.toLowerCase(), mobile, eis].filter(Boolean),
    } : null,
  }
}
