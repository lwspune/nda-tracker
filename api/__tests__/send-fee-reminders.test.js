// @vitest-environment node
//
// kind:'fee-reminders' on api/send-attendance-alerts.js — the daily fee
// reminders (before and after a due date), superadmin only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import { newFlowState, facultyStateTable } from './_flowState.js'

vi.mock('@supabase/supabase-js', () => ({ createClient: vi.fn() }))
vi.mock('fs', () => ({ readFileSync: vi.fn(() => { throw new Error('no .env.local') }) }))

const ORIGINAL_ENV = { ...process.env }
const TODAY = '2026-12-16'

let db
let flowState
beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-16T03:30:00Z')) // 09:00 IST
  flowState = newFlowState()
  db = {
    imports: [{ report_date: TODAY }],
    importsError: null,
    dues: [],
    duesError: null,
    students: [],
    studentsError: null,
    reminders: [],      // the fee_reminders table
    remindersError: null,
    insertError: null,  // forced error on claim
  }
})
afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
  vi.useRealTimers()
})

function makeRes() {
  return {
    statusCode: 0, body: null,
    status(c) { this.statusCode = c; return this },
    json(p) { this.body = p; return this },
  }
}

function setEnv() {
  process.env.VITE_SUPABASE_URL = 'https://x.supabase.co'
  process.env.VITE_SUPABASE_ANON_KEY = 'anon'
  process.env.WABRIDGE_APP_KEY = 'app'
  process.env.WABRIDGE_AUTH_KEY = 'auth'
  process.env.WABRIDGE_DEVICE_ID = 'device'
  process.env.WABRIDGE_FEE_BEFORE_TEMPLATE_ID = 'before-template'
  process.env.WABRIDGE_FEE_OVERDUE_TEMPLATE_ID = 'overdue-template'
}

// A read: any chain of filters, resolving to the given rows (filtered by `.in`).
function readTable(rows, error) {
  let ids = null
  const b = {
    select: () => b, order: () => b, limit: () => b, eq: () => b, gte: () => b,
    in: (_c, v) => { ids = v; return b },
    then: (ok, ko) => Promise.resolve(error
      ? { data: null, error }
      : { data: rows().filter(r => !ids || ids.includes(r.lws_id)), error: null }).then(ok, ko),
  }
  return b
}

function remindersTable() {
  const t = readTable(() => db.reminders, db.remindersError)
  t.insert = (row) => ({
    select: () => ({
      single: async () => {
        if (db.insertError) return { data: null, error: db.insertError }
        const clash = db.reminders.find(r => r.lws_id === row.lws_id && r.due_date === row.due_date && r.step === row.step)
        if (clash) return { data: null, error: { code: '23505', message: 'duplicate key' } }
        const saved = { id: `r${db.reminders.length + 1}`, ...row }
        db.reminders.push(saved)
        return { data: { id: saved.id }, error: null }
      },
    }),
  })
  t.update = (patch) => {
    const filters = {}
    const u = {
      eq: (c, v) => { filters[c] = v; return u },
      select: async () => {
        const hit = db.reminders.filter(r => Object.entries(filters).every(([k, v]) => r[k] === v))
        hit.forEach(r => Object.assign(r, patch))
        return { data: hit.map(r => ({ id: r.id })), error: null }
      },
      then: (ok, ko) => u.select().then(() => ({ error: null })).then(ok, ko),
    }
    return u
  }
  return t
}

function setAuth({ role = 'superadmin' } = {}) {
  createClient.mockImplementation(() => ({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: 'uid', email: 'owner@example.com', app_metadata: role ? { role } : {} } },
      }),
    },
    from: vi.fn(t => {
      if (t === 'faculty_state') return facultyStateTable(flowState)
      if (t === 'fee_imports') return readTable(() => db.imports, db.importsError)
      if (t === 'fee_dues') return readTable(() => db.dues, db.duesError)
      if (t === 'students') return readTable(() => db.students, db.studentsError)
      if (t === 'fee_reminders') return remindersTable()
      throw new Error(`unexpected table ${t}`)
    }),
  }))
}

function mockWabridge(okFor = () => true) {
  vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
    const ok = okFor(JSON.parse(init.body).destination_number)
    return { json: async () => (ok ? { status: 1, data: { messageid: 'm' } } : { status: 0, message: 'send failed' }) }
  }))
}
const sentPayloads = () => fetch.mock.calls.map(([, init]) => JSON.parse(init.body))

async function call(body, { jwt = 'valid-jwt', method = 'POST' } = {}) {
  const { default: handler } = await import('../send-attendance-alerts.js')
  const res = makeRes()
  await handler({ method, headers: jwt ? { authorization: `Bearer ${jwt}` } : {}, body: { kind: 'fee-reminders', ...body } }, res)
  return res
}

// Asha (APJ): 25,000 due on 21 Dec, 5 days away -> before-5, to her parent.
// Ravi (LWS Pune): 12,000 due on 6 Dec, 10 days late -> overdue-2, to his parent.
const asha = { lws_id: 'LWS-1', canonical_name: 'Asha Patil', branch: 'APJ', account_status: 'Active', mobile: '9876543210', parent_mobiles: ['9876543211'] }
const ravi = { lws_id: 'LWS-2', canonical_name: 'Ravi Kumar', branch: 'LWS Pune', account_status: 'Active', mobile: '9876543220', parent_mobiles: ['9876543221'] }
const DUES = [
  { lws_id: 'LWS-1', due_date: '2026-12-21', amount: 25000 },
  { lws_id: 'LWS-2', due_date: '2026-12-06', amount: 12000 },
]

describe('fee reminders — doors', () => {
  it('405 for a non-POST', async () => {
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] }, { method: 'GET' })
    expect(res.statusCode).toBe(405)
  })

  it('400 for an unknown reminder kind', async () => {
    setEnv(); setAuth()
    const res = await call({ which: 'sometime', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(400)
  })

  it('500 naming the env var while the template is not set', async () => {
    setEnv(); delete process.env.WABRIDGE_FEE_OVERDUE_TEMPLATE_ID; setAuth()
    const res = await call({ which: 'overdue', lwsIds: ['LWS-2'] })
    expect(res.statusCode).toBe(500)
    expect(res.body.error).toMatch(/WABRIDGE_FEE_OVERDUE_TEMPLATE_ID/)
  })

  it('401 with no session', async () => {
    setEnv()
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] }, { jwt: '' })
    expect(res.statusCode).toBe(401)
  })

  it.each([['teacher'], [null]])('403 for a %s session: fees are superadmin-only', async (role) => {
    setEnv(); setAuth({ role }); mockWabridge()
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(403)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('fee reminders — input', () => {
  beforeEach(() => { setEnv(); setAuth(); mockWabridge() })

  it.each([
    ['no ids', {}],
    ['an empty list', { lwsIds: [] }],
    ['a non-string id', { lwsIds: [5] }],
    ['more than one group', { lwsIds: Array.from({ length: 26 }, (_, i) => `LWS-${i}`) }],
  ])('400 for %s', async (_l, body) => {
    const res = await call({ which: 'before', ...body })
    expect(res.statusCode).toBe(400)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('fee reminders — fresh data only', () => {
  beforeEach(() => { setEnv(); setAuth(); mockWabridge(); db.students = [asha]; db.dues = DUES })

  it('409 when no fee data was ever imported', async () => {
    db.imports = []
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(409)
    expect(fetch).not.toHaveBeenCalled()
  })

  // A parent who paid yesterday must not be chased off a week-old report.
  it('409 when the last import is older than yesterday', async () => {
    db.imports = [{ report_date: '2026-12-14' }]
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(409)
    expect(res.body.error).toMatch(/14 December 2026/)
    expect(fetch).not.toHaveBeenCalled()
  })

  it("accepts yesterday's reports", async () => {
    db.imports = [{ report_date: '2026-12-15' }]
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(200)
  })

  it.each([['imports'], ['dues'], ['students'], ['reminders']])('500 and nothing sent when %s cannot be read', async (t) => {
    db[`${t}Error`] = { message: 'boom' }
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(500)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('fee reminders — what is sent', () => {
  beforeEach(() => { setEnv(); setAuth(); db.students = [asha, ravi]; db.dues = DUES })

  it('sends the before-due reminder to the parent with name, amount and due date', async () => {
    mockWabridge()
    const res = await call({ which: 'before', lwsIds: ['LWS-1', 'LWS-2'] })
    expect(res.body).toMatchObject({ ok: true, sent: 1 })
    expect(sentPayloads()).toEqual([expect.objectContaining({
      template_id: 'before-template',
      destination_number: '919876543211',
      variables: ['Asha Patil', 'Rs 25,000', '21 December 2026'],
    })])
  })

  it('sends the overdue reminder with the days late', async () => {
    mockWabridge()
    await call({ which: 'overdue', lwsIds: ['LWS-1', 'LWS-2'] })
    expect(sentPayloads()).toEqual([expect.objectContaining({
      template_id: 'overdue-template',
      destination_number: '919876543221',
      variables: ['Ravi Kumar', 'Rs 12,000', '6 December 2026', '10'],
    })])
  })

  // The browser sends ids only; what is owed and who is told come from the database.
  it('ignores any amount, name or number the request carries', async () => {
    mockWabridge()
    await call({ which: 'before', lwsIds: ['LWS-1'], amount: 1, mobile: '9000000000', students: [{ lwsId: 'LWS-1', name: 'X' }] })
    expect(sentPayloads()[0]).toMatchObject({ destination_number: '919876543211', variables: ['Asha Patil', 'Rs 25,000', '21 December 2026'] })
  })

  it('does not message a blocked student', async () => {
    mockWabridge()
    db.students = [{ ...asha, account_status: 'Block' }]
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.body.lines.join('\n')).toMatch(/LWS-1.*blocked/)
  })

  it('names why an id was given nothing to send', async () => {
    mockWabridge()
    const res = await call({ which: 'before', lwsIds: ['LWS-2', 'LWS-GHOST'] })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.body.lines.join('\n')).toMatch(/Ravi Kumar.*no before-due reminder today/)
    expect(res.body.lines.join('\n')).toMatch(/LWS-GHOST.*no before-due reminder today/)
  })
})

describe('fee reminders — never twice', () => {
  beforeEach(() => { setEnv(); setAuth(); db.students = [asha]; db.dues = DUES })

  it('logs the reminder before sending and marks it sent', async () => {
    mockWabridge()
    await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(db.reminders).toEqual([expect.objectContaining({
      lws_id: 'LWS-1', due_date: '2026-12-21', step: 'before-5', kind: 'before', amount: 25000,
      recipient_role: 'parent', mobile: '919876543211', sent_on: TODAY, status: 'sent', created_by: 'owner@example.com',
    })])
  })

  it('sends nothing on a second identical request', async () => {
    mockWabridge()
    await call({ which: 'before', lwsIds: ['LWS-1'] })
    fetch.mockClear()
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.body.sent).toBe(0)
  })

  it('records a failed send so the next run can try again', async () => {
    mockWabridge(() => false)
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.body.failed).toBe(1)
    expect(db.reminders[0]).toMatchObject({ status: 'failed', detail: 'send failed' })

    mockWabridge()
    const again = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(again.body.sent).toBe(1)
    expect(db.reminders).toHaveLength(1)
    expect(db.reminders[0].status).toBe('sent')
  })

  // Another tab claimed the same reminder between our read and our insert.
  it('skips a reminder someone else claimed first', async () => {
    mockWabridge()
    db.reminders.push({ id: 'x', lws_id: 'LWS-1', due_date: '2026-12-21', step: 'before-5', status: 'sending' })
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(fetch).not.toHaveBeenCalled()
    expect(res.body.sent).toBe(0)
  })

  it('stops and sends nothing more when the log cannot be written', async () => {
    mockWabridge()
    db.insertError = { code: '42501', message: 'permission denied' }
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(500)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('a redirected test send goes only to the test number and logs nothing', async () => {
    mockWabridge()
    const res = await call({ which: 'before', lwsIds: ['LWS-1'], redirectTo: '9000000001' })
    expect(res.body.sent).toBe(1)
    expect(sentPayloads().map(p => p.destination_number)).toEqual(['919000000001'])
    expect(db.reminders).toEqual([])
  })
})

describe('fee reminders — flow switch', () => {
  beforeEach(() => { setEnv(); setAuth(); mockWabridge(); db.students = [asha]; db.dues = DUES })

  it('409 and nothing sent while the flow is off', async () => {
    flowState.flows = { feeBefore: { enabled: false } }
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(409)
    expect(res.body).toMatchObject({ disabled: true, flow: 'feeBefore' })
    expect(fetch).not.toHaveBeenCalled()
    expect(db.reminders).toEqual([])
  })

  it('switches the two kinds separately', async () => {
    flowState.flows = { feeOverdue: { enabled: false } }
    const res = await call({ which: 'before', lwsIds: ['LWS-1'] })
    expect(res.statusCode).toBe(200)
  })

  it('lets a redirected test send through while off', async () => {
    flowState.flows = { feeBefore: { enabled: false } }
    const res = await call({ which: 'before', lwsIds: ['LWS-1'], redirectTo: '9000000001' })
    expect(res.statusCode).toBe(200)
  })
})
