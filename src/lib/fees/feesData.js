// Reads and writes for the Fees page. Fee data never enters the store (the
// store is persisted into faculty_state, which teachers can read), so the page
// holds what this returns in its own state and drops it on unmount.
//
// Every read throws on error: a page that showed an empty list for a failed
// read would say "nobody owes anything".

const PAGE = 1000 // PostgREST hands back at most this many rows per request

async function readAll(makeQuery) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await makeQuery().range(from, from + PAGE - 1)
    if (error) throw new Error(error.message)
    rows.push(...data)
    if (data.length < PAGE) return rows
  }
}

function isoMinusDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10)
}

/**
 * Everything the page shows, for `today` (YYYY-MM-DD, IST).
 * The reminder log is read back 120 days by due date: far enough to cover
 * every before-step (15 days ahead) and overdue step (90 days late), which is
 * all the planner needs to avoid repeating one.
 */
export async function loadFeesData(client, today) {
  const { data: imports, error: iErr } = await client
    .from('fee_imports')
    .select('report_date, imported_at, student_count, instalment_count, total_amount, unmatched, problems')
    .order('imported_at', { ascending: false })
    .limit(1)
  if (iErr) throw new Error(iErr.message)

  const [dues, students, reminders, notes] = await Promise.all([
    readAll(() => client.from('fee_dues').select('lws_id, due_date, amount').order('id')),
    readAll(() => client.from('students')
      .select('lws_id, canonical_name, branch, account_status, mobile, parent_mobiles, added_by').order('lws_id')),
    readAll(() => client.from('fee_reminders')
      .select('id, lws_id, due_date, step, kind, amount, recipient_role, mobile, sent_on, status, detail, created_at')
      .gte('due_date', isoMinusDays(today, 120))
      .order('created_at', { ascending: false })),
    readAll(() => client.from('fee_call_notes')
      .select('id, lws_id, note, created_by, created_at')
      .order('created_at', { ascending: false })),
  ])

  return { lastImport: imports?.[0] ?? null, dues, students, reminders, notes }
}

export async function addCallNote(client, lwsId, note, createdBy) {
  const text = String(note ?? '').trim()
  if (!text) throw new Error('Write the note first.')
  if (text.length > 2000) throw new Error('Keep the note under 2000 characters.')
  const { data, error } = await client
    .from('fee_call_notes')
    .insert({ lws_id: lwsId, note: text, created_by: createdBy ?? null })
    .select('id, lws_id, note, created_by, created_at')
    .single()
  if (error) throw new Error(error.message)
  return data
}

// One group of at most FEE_SEND_GROUP ids. The server re-plans from the
// database and sends only what is really due; see handleFeeReminders.
export async function sendFeeGroup(client, { which, lwsIds, redirectTo }) {
  const { data: { session } } = await client.auth.getSession()
  if (!session) throw new Error('Sign in as the superadmin to send.')
  const r = await fetch('/api/send-attendance-alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ kind: 'fee-reminders', which, lwsIds, ...(redirectTo ? { redirectTo } : {}) }),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok || !data.ok) throw new Error(data.error || `Send failed (${r.status})`)
  return data
}

// Which fee templates are set in Vercel (booleans only; the IDs are secrets).
export async function loadTemplateStatus(client) {
  const { data: { session } } = await client.auth.getSession()
  if (!session) return null
  const r = await fetch('/api/send-attendance-alerts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
    body: JSON.stringify({ kind: 'whatsapp-status' }),
  })
  const data = await r.json().catch(() => ({}))
  if (!r.ok || !data.ok) throw new Error(data.error || `Could not read the WhatsApp setup (${r.status})`)
  return { shared: data.shared, configured: data.configured }
}

export function istToday(now = Date.now()) {
  return new Date(now + 5.5 * 3600 * 1000).toISOString().slice(0, 10)
}
