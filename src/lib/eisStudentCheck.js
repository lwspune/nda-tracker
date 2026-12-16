// Compare EIS's student lists with the tracker's students table.
//
// EIS (eisdigital.com → Student Search → Export Data → All Data) is the office's record of who has
// left. The tracker's account_status is what the fee reminders, WhatsApp sends and student login
// read. This module finds where the two disagree so the daily "update data" run can report it.
// Pure: no I/O. The script in scripts/eis/checkStudents.js does the reading and the one write.

import { isBlockedStatus } from './accountStatus.js'

export const TRACKER_BRANCH_FOR_EIS = { APJSCH: 'APJ', LWS: 'LWS Pune' }

const NOT_A_STUDENT_LIST =
  'This file is not an EIS Student List export (Student Search → Export Data → All Data).'

const cell = (v) => (v == null ? '' : String(v).trim())
const regKey = (v) => cell(v).toLowerCase()

/**
 * Rows of an EIS Student List sheet (array of arrays, as xlsx's sheet_to_json({header:1}) gives)
 * → [{ regNo, left, signals[] }]. Only rows numbered in the first column are students.
 */
export function parseEisStudentList(rows) {
  const headerAt = (rows || []).slice(0, 10).findIndex(
    (r) => Array.isArray(r) && r.some((c) => cell(c) === 'RegistrationNo.'),
  )
  if (headerAt < 0) throw new Error(NOT_A_STUDENT_LIST)
  const header = rows[headerAt].map(cell)
  const col = (name) => header.indexOf(name)
  const at = {
    sr: col('Sr. No.'), reg: col('RegistrationNo.'), fees: col('Fees Status'),
    coming: col('Coming Status'), acct: col('Account Status'),
    archived: col('Archived Status'), quit: col('Quit Date'),
  }
  if (Object.values(at).some((i) => i < 0)) throw new Error(NOT_A_STUDENT_LIST)

  const out = []
  for (const r of rows.slice(headerAt + 1)) {
    if (!Array.isArray(r) || !/^\d+$/.test(cell(r[at.sr]))) continue
    const regNo = cell(r[at.reg])
    if (!regNo) continue
    const signals = []
    if (cell(r[at.fees]).toLowerCase() === 'quit') signals.push('fees status Quit')
    const acct = cell(r[at.acct])
    if (acct && acct.toLowerCase() !== 'active') signals.push(`account ${acct}`)
    if (cell(r[at.archived])) signals.push('archived')
    if (cell(r[at.coming]).toLowerCase() === 'not coming') signals.push('not coming')
    const quit = cell(r[at.quit])
    if (quit) signals.push(`quit date ${quit}`)
    out.push({ regNo, left: signals.length > 0, signals })
  }
  return out
}

/**
 * lists:   { APJSCH: parsed[], LWS: parsed[] }
 * tracker: [{ lws_id, eis_reg_no, branch, account_status }]
 */
export function compareEisStudents({ lists, tracker }) {
  const byReg = new Map()
  for (const s of tracker || []) {
    const k = regKey(s.eis_reg_no)
    if (k) byReg.set(k, s)
  }

  const leftButActive = []
  const activeButBlocked = []
  const branchDiffers = []
  const notInTracker = {}
  const missingFromFile = {}

  // A student in either file is not "missing": one in the other branch's file is a branch difference.
  const seen = new Set()
  for (const [eisBranch, list] of Object.entries(lists || {})) {
    notInTracker[eisBranch] = { active: 0, left: 0 }
    for (const e of list || []) {
      const k = regKey(e.regNo)
      seen.add(k)
      const t = byReg.get(k)
      if (!t) {
        notInTracker[eisBranch][e.left ? 'left' : 'active'] += 1
        continue
      }
      const status = cell(t.account_status)
      const blocked = isBlockedStatus(status)
      if (e.left && !blocked) {
        leftButActive.push({ lwsId: t.lws_id, regNo: e.regNo, eisBranch, status: status || 'Active', signals: e.signals })
      }
      if (!e.left && blocked) {
        activeButBlocked.push({ lwsId: t.lws_id, regNo: e.regNo, eisBranch, status })
      }
      const want = TRACKER_BRANCH_FOR_EIS[eisBranch]
      if (want && cell(t.branch) !== want) {
        branchDiffers.push({ lwsId: t.lws_id, regNo: e.regNo, eisBranch, trackerBranch: cell(t.branch) })
      }
    }
  }
  for (const eisBranch of Object.keys(lists || {})) {
    const branch = TRACKER_BRANCH_FOR_EIS[eisBranch]
    missingFromFile[eisBranch] = (tracker || []).filter(
      (t) => cell(t.branch) === branch && regKey(t.eis_reg_no) && !seen.has(regKey(t.eis_reg_no)),
    ).length
  }

  return { leftButActive, activeButBlocked, branchDiffers, notInTracker, missingFromFile }
}
