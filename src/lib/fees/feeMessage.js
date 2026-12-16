// The pieces the Fees page and the send endpoint must agree on, so the preview
// shows exactly what gets sent (the preview calls the producer's functions; it
// never re-derives them):
//   * toPlannerStudents: database rows -> planReminders() input
//   * sentLogFromRows:   fee_reminders rows -> planReminders() `sent`
//   * feeMessageVariables: the WhatsApp template variables
//
// Pure. Imported by api/send-attendance-alerts.js, so relative imports carry
// their .js extension.

// The page sends in groups of this many students so no request outlives the
// serverless function (60 s); the endpoint refuses a bigger group.
export const FEE_SEND_GROUP = 25

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/**
 * @param {object[]} studentRows  students rows: lws_id, canonical_name, branch,
 *   account_status, mobile, parent_mobiles
 * @param {object[]} dueRows      fee_dues rows: lws_id, due_date, amount
 */
export function toPlannerStudents(studentRows, dueRows) {
  const byId = new Map(studentRows.map(s => [s.lws_id, s]))
  const dues = new Map()
  for (const d of dueRows) {
    if (!byId.has(d.lws_id)) continue
    if (!dues.has(d.lws_id)) dues.set(d.lws_id, [])
    dues.get(d.lws_id).push({ dueDate: d.due_date, amount: Number(d.amount) })
  }
  const out = []
  for (const [lwsId, instalments] of dues) {
    const s = byId.get(lwsId)
    out.push({
      lwsId,
      name: s.canonical_name ?? '',
      branch: s.branch ?? '',
      accountStatus: s.account_status ?? '',
      mobile: s.mobile ?? '',
      parentMobiles: s.parent_mobiles ?? [],
      instalments: instalments.sort((a, b) => a.dueDate.localeCompare(b.dueDate)),
    })
  }
  return out.sort((a, b) => a.lwsId.localeCompare(b.lwsId))
}

// A 'failed' row does not count as sent: the next send may claim it again.
export function sentLogFromRows(rows) {
  return rows
    .filter(r => r.status === 'sent' || r.status === 'sending')
    .map(r => ({ lwsId: r.lws_id, dueDate: r.due_date, step: r.step }))
}

// Indian digit grouping by hand: toLocaleString depends on the runtime's ICU
// data, and this string goes on the wire.
export function formatRupees(n) {
  const digits = String(Math.round(Number(n) || 0))
  const last3 = digits.slice(-3)
  const rest = digits.slice(0, -3)
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+$)/g, ',')},${last3}` : last3
  return `Rs ${grouped}`
}

export function formatLongDate(iso) {
  const [y, m, d] = String(iso).split('-').map(Number)
  if (!y || !m || !d) return String(iso ?? '')
  return `${d} ${MONTHS[m - 1]} ${y}`
}

// Meta drops a message whose variables carry unicode dashes, newlines or long
// space runs (see feedback_whatsapp_template_param_rules).
function asciiClean(s) {
  return String(s ?? '')
    .replace(/[‐-―−]/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Positional variables for the two templates.
 *   before:  {{1}} name, {{2}} amount, {{3}} due date
 *   overdue: {{1}} name, {{2}} amount overdue, {{3}} oldest unpaid due date, {{4}} days late
 */
export function feeMessageVariables(reminder, name) {
  const vars = [asciiClean(name), formatRupees(reminder.amount), formatLongDate(reminder.dueDate)]
  if (reminder.kind === 'overdue') vars.push(String(reminder.days))
  return vars
}
