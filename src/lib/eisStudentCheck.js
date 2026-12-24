// Compare EIS's student lists with the tracker's students table.
//
// EIS (eisdigital.com → Student Search → Export Data → All Data) is the office's record of who has
// left. The tracker's account_status is what the fee reminders, WhatsApp sends and student login
// read. This module finds where the two disagree so the daily "update data" run can report it,
// and plans the changes it makes. Pure: no I/O. The script in scripts/eis/checkStudents.js reads and writes.

import { isBlockedStatus } from './accountStatus.js'

export const TRACKER_BRANCH_FOR_EIS = { APJSCH: 'APJ', LWS: 'LWS Pune' }

// Who the tracker shows as having added a student (owner's rule, 16 Dec 2026): Om Prakash's
// students belong to Chaitanya Takale, and every other name EIS records, including names it
// adds later, to Ravi Nagpurkar. A blank stays blank. Applied on every copy from EIS, so a
// one-off edit cannot be undone by the next day's run. Both spellings of Chaitanya are kept:
// EIS had "Chaitnya" until the owner corrected it that day.
const TO_CHAITANYA = new Set(['Om Prakash', 'Chaitanya Takale', 'Chaitnya Takale'])
export function addedByName(eisName) {
  if (!eisName) return ''
  return TO_CHAITANYA.has(eisName) ? 'Chaitanya Takale' : 'Ravi Nagpurkar'
}

// Students who left in EIS are blocked here on every run (owner's standing OK, 16 Dec 2026).
// More than this many at once is what a misread file looks like (a shifted CSV flagged 41),
// so then nobody is blocked and they are listed for the owner instead.
export const MAX_AUTO_BLOCK = 10

// Students the owner keeps active whatever EIS says (24 Dec 2026): never blocked by the daily
// run, never counted towards the cap, listed as kept so they stay visible. Only the owner adds
// or removes someone here; the Students page's Block control still works on them.
export const KEEP_ACTIVE_DESPITE_EIS = {
  'LWS-482': 'owner\'s exception, 24 Dec 2026 (left in EIS on 22 Dec 2026)',
  'LWS-384': 'owner\'s exception, 24 Dec 2026 (left in EIS on 25 Sep 2026)',
}

export function planBlocks(leftButActive, { allowMany = false } = {}) {
  const all = leftButActive.map((s) => s.lwsId)
  const kept = all.filter((id) => Object.hasOwn(KEEP_ACTIVE_DESPITE_EIS, id))
  const ids = all.filter((id) => !Object.hasOwn(KEEP_ACTIVE_DESPITE_EIS, id))
  if (ids.length > MAX_AUTO_BLOCK && !allowMany) return { block: [], held: ids, kept }
  return { block: ids, held: [], kept }
}

const NOT_A_STUDENT_LIST =
  'This file is not an EIS Student List export (Student Search → Export Data → All Data).'

// The only values these columns take in a correct export (measured over both branches,
// archived students included, 16 Dec 2026). Anything else means the columns are out of place: EIS's CSV export does not
// quote fields, so a comma in an address shifts every later column. A misread file once
// copied address fragments into added_by, so the whole file is refused, not the row.
const EXPECTED = {
  fees: new Set(['Full Paid', 'Unpaid', 'Quit']),
  coming: new Set(['Coming', 'Not Coming']),
  acct: new Set(['Active', 'Block', 'Old']),   // Old: seen on archived students in the full export
  archived: new Set(['', 'Archived']),
}

const cell = (v) => (v == null ? '' : String(v).trim())
const personName = (v) => cell(v).replace(/\s+/g, ' ')
const regKey = (v) => cell(v).toLowerCase()

/**
 * Rows of an EIS Student List sheet (array of arrays, as xlsx's sheet_to_json({header:1}) gives)
 * → [{ regNo, left, signals[], addedBy, batch }]. batch is EIS's Batch cell as written ('' when absent). Only rows numbered in the first column are students.
 * addedBy is EIS's "Added By" (the staff member who registered them); '' when blank or absent.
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
  const addedByAt = col('Added By')   // optional: an older export without it reads as blank
  const batchAt = col('Batch')         // optional too: without it nobody is moved

  const out = []
  for (const r of rows.slice(headerAt + 1)) {
    if (!Array.isArray(r) || !/^\d+$/.test(cell(r[at.sr]))) continue
    const regNo = cell(r[at.reg])
    if (!regNo) continue
    for (const [key, allowed] of Object.entries(EXPECTED)) {
      if (!allowed.has(cell(r[at[key]]))) {
        throw new Error(`Row ${cell(r[at.sr])} of the EIS export has its columns out of place. Export it again as Excel (.xls), not CSV.`)
      }
    }
    const signals = []
    if (cell(r[at.fees]).toLowerCase() === 'quit') signals.push('fees status Quit')
    const acct = cell(r[at.acct])
    if (acct && acct.toLowerCase() !== 'active') signals.push(`account ${acct}`)
    if (cell(r[at.archived])) signals.push('archived')
    if (cell(r[at.coming]).toLowerCase() === 'not coming') signals.push('not coming')
    const quit = cell(r[at.quit])
    if (quit) signals.push(`quit date ${quit}`)
    // Left = an EIS account that is not Active (Block / Old), or archived. Measured 16 Dec 2026:
    // every one of 103 left students carries one of these; Not Coming, a quit date or a Quit fees
    // status never appear alone, and alone they must not block a student (blocking stops login
    // and every WhatsApp message). They stay in `signals` as detail.
    const left = (acct && acct.toLowerCase() !== 'active') || Boolean(cell(r[at.archived]))
    out.push({
      regNo, left, signals,
      addedBy: addedByAt < 0 ? '' : personName(r[addedByAt]),
      batch: batchAt < 0 ? '' : personName(r[batchAt]),
    })
  }
  return out
}

/**
 * lists:   { APJSCH: parsed[], LWS: parsed[] }
 * tracker: [{ lws_id, eis_reg_no, branch, account_status, added_by }]
 *
 * addedByUpdates lists students whose added_by should change: EIS's Added By through addedByName.
 * A blank in EIS never clears a stored name: blank there means "not recorded", not "nobody".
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
  const addedByUpdates = []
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
      const shown = addedByName(e.addedBy)
      if (shown && shown !== personName(t.added_by)) {
        addedByUpdates.push({ lwsId: t.lws_id, addedBy: shown })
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

  return { leftButActive, activeButBlocked, branchDiffers, addedByUpdates, notInTracker, missingFromFile }
}

// ── Moves between branches (2026-12-20) ─────────────────────────────────────
//
// A student EIS lists under the other branch, or whose tracker batch belongs to the
// other branch, is moved here on every run (owner's OK, 2026-12-20): branch set to
// EIS's, the other-branch batches swapped for the tracker batch EIS names. Only through
// this list of EIS batches measured one-to-one with ours (19 Dec 2026 exports, every
// active student). EIS batches are coarser than ours: APJ's "11th + 12th NDA - 2026 -
// 2028" is our 11th A and 11th B (38/46), and EIS's LWS (25-27) A/B do not match our A/B
// (EIS B = 15 of our A + 15 of our B), so a section is never read off EIS. Anything not
// here is listed for the owner and left alone. Add a pair only after measuring it.
export const TRACKER_BATCH_FOR_EIS = {
  APJSCH: {
    '9th NDA 26-27': 'APJ_NDA_9th_(26-27)',
    '10th NDA - 2026-27': 'APJ_NDA_10th_(26-27)',
    '12th NDA - 2026-27': 'APJ_NDA_12th_(26-27)',
  },
  LWS: {
    '11th & 12th Integrated - 2 Year (26-28) A': 'LWS_NDA_2Y_(26-28)_A',
    'CDS-AFCAT - APR 2027': 'LWS_NDA_CDS_Apr27',
  },
}

// More moves than this at once is what a misread file looks like: then nobody is
// moved and they are listed (--allow-many-moves on the owner's word).
export const MAX_AUTO_MOVE = 5

/** EIS's Batch cell (may name several, comma-joined) → the one tracker batch, or null. */
export function trackerBatchForEis(eisBranch, eisBatch) {
  const list = TRACKER_BATCH_FOR_EIS[eisBranch] || {}
  const targets = new Set(
    String(eisBatch || '').split(',').map(personName).filter(Boolean)
      .map((name) => list[name]).filter(Boolean),
  )
  return targets.size === 1 ? [...targets][0] : null
}

/**
 * lists:       { APJSCH: parsed[], LWS: parsed[] }
 * tracker:     [{ lws_id, eis_reg_no, branch, account_status, batches[] }]
 * batchBranch: faculty_state.syllabusBatchBranches — { [tracker batch]: branch }
 *
 * Only students active in EIS and not blocked here. A batch whose branch is unknown is
 * never counted as wrong. → { move, needsBatch, held }:
 *   move:       [{ lwsId, regNo, eisBranch, eisBatch, fromBranch, toBranch, leave[], join }]
 *               join is null when the student already holds the batch
 *   needsBatch: [{ lwsId, regNo, eisBranch, eisBatch, trackerBranch, trackerBatches[] }]
 *   held:       the moves, when more than MAX_AUTO_MOVE and not allowMany
 */
export function planMoves({ lists, tracker, batchBranch = {}, allowMany = false }) {
  const byReg = new Map()
  for (const s of tracker || []) {
    const k = regKey(s.eis_reg_no)
    if (k) byReg.set(k, s)
  }
  const move = []
  const needsBatch = []
  for (const [eisBranch, list] of Object.entries(lists || {})) {
    const want = TRACKER_BRANCH_FOR_EIS[eisBranch]
    if (!want) continue
    for (const e of list || []) {
      const t = byReg.get(regKey(e.regNo))
      if (!t || e.left || isBlockedStatus(cell(t.account_status))) continue
      const batches = t.batches || []
      const leave = batches.filter((b) => batchBranch[b] && batchBranch[b] !== want)
      if (cell(t.branch) === want && !leave.length) continue
      const target = trackerBatchForEis(eisBranch, e.batch)
      if (!target || batchBranch[target] !== want) {
        needsBatch.push({
          lwsId: t.lws_id, regNo: e.regNo, eisBranch, eisBatch: e.batch || '',
          trackerBranch: cell(t.branch), trackerBatches: batches,
        })
        continue
      }
      move.push({
        lwsId: t.lws_id, regNo: e.regNo, eisBranch, eisBatch: e.batch || '',
        fromBranch: cell(t.branch), toBranch: want, leave,
        join: batches.includes(target) ? null : target,
      })
    }
  }
  if (move.length > MAX_AUTO_MOVE && !allowMany) return { move: [], needsBatch, held: move }
  return { move, needsBatch, held: [] }
}
