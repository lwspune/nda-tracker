// Superadmin-only endpoint to manage staff logins (Supabase auth accounts with
// app_metadata.role='teacher'). Every staff login is role='teacher', teachers
// and staff who do not teach alike: every gate in the app is a deny-list on that
// role, so any other value would inherit admin rights.
//
// Single POST endpoint, action-routed:
//   list   → { emails }                 lowercase emails of every staff login
//   create → { email, password, name?, personId? }
//            creates an instant-active login. With personId (staff who do not
//            teach) it also writes staff_people.login_email, which is how the
//            database knows who they are; if that write fails the login is
//            removed again, so no login exists that nobody can be resolved from.
//   delete → { email }                  removes a staff login, and clears it from the register
//   reset  → { email, newPassword }     sets a new password on a staff login
//
// delete/reset only ever reach role='teacher' accounts: never the superadmin's
// or the shared admin login (they used to be reachable, until 2026-12-21).
//
// Two clients are constructed: an anon client (verifies the caller's JWT) and a
// service-role client (auth.admin.* and the staff_people write).
// SUPABASE_SERVICE_ROLE_KEY must be set in Vercel env — never ships to the browser bundle.

import { createClient } from '@supabase/supabase-js'
import { isTeacherUser, isSuperadminUser } from './_authRole.js'
import { bearerFrom, getUserOrNull } from './_auth.js'
import { readEnvLocal } from './_env.js'

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method Not Allowed' })
    return
  }

  const env = readEnvLocal()
  const supabaseUrl  = env.VITE_SUPABASE_URL          || process.env.VITE_SUPABASE_URL          || ''
  const supabaseAnon = env.VITE_SUPABASE_ANON_KEY     || process.env.VITE_SUPABASE_ANON_KEY     || ''
  const serviceKey   = env.SUPABASE_SERVICE_ROLE_KEY  || process.env.SUPABASE_SERVICE_ROLE_KEY  || ''

  if (!serviceKey) {
    res.status(500).json({ ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY not configured. Set it in Vercel env (Project → Settings → Environment Variables).' })
    return
  }

  // Caller verification — anon client + JWT from Authorization header.
  const jwt = bearerFrom(req)
  if (!jwt) { res.status(401).json({ ok: false, error: 'Unauthorized — no session token' }); return }

  const anonClient = createClient(supabaseUrl, supabaseAnon)
  const user = await getUserOrNull(anonClient, jwt)
  if (!user) { res.status(401).json({ ok: false, error: 'Unauthorized — invalid session' }); return }
  if (isTeacherUser(user)) {
    res.status(403).json({ ok: false, error: 'Forbidden — teacher accounts cannot manage auth accounts' })
    return
  }
  if (!isSuperadminUser(user)) {
    res.status(403).json({ ok: false, error: 'Forbidden — only superadmin manages staff logins' })
    return
  }

  // Admin operations — service-role client.
  const admin = createClient(supabaseUrl, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })

  const { action, email, password, newPassword, name, personId } = req.body || {}
  // listUsers pages at 50 by default; one page this size holds every account.
  const listAll = () => admin.auth.admin.listUsers({ page: 1, perPage: 1000 })

  if (action === 'list') {
    const { data, error } = await listAll()
    if (error) { res.status(500).json({ ok: false, error: error.message }); return }
    const emails = (data?.users || [])
      .filter(u => isTeacherUser(u) && u.email)
      .map(u => u.email.toLowerCase())
    res.status(200).json({ ok: true, emails })
    return
  }

  if (action === 'create') {
    if (!email || !password) { res.status(400).json({ ok: false, error: 'email and password are required' }); return }
    // The role is authorization data, so it goes in app_metadata (Admin-API-only).
    // full_name is display data and stays in the self-editable user_metadata —
    // a teacher correcting their own name must not be able to touch their role.
    const user_metadata = name ? { full_name: name } : {}
    const { data, error } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      app_metadata: { role: 'teacher' },
      user_metadata,
    })
    if (error) { res.status(400).json({ ok: false, error: error.message }); return }
    const newId = data?.user?.id
    if (personId) {
      // Only a row with no teacher record: a teacher signs in through theirs.
      // The staff_people trigger also refuses an email that is a teacher's.
      const { data: rows, error: regErr } = await admin.from('staff_people')
        .update({ login_email: String(email).trim().toLowerCase() })
        .eq('id', personId)
        .is('teacher_id', null)
        .select('id')
      if (regErr || !rows?.length) {
        if (regErr) console.error('[teacher-account] login_email write failed:', regErr)
        const { error: undoErr } = await admin.auth.admin.deleteUser(newId)
        if (undoErr) console.error('[teacher-account] could not remove the new login:', undoErr)
        res.status(400).json({ ok: false, error: regErr?.message || 'That person is not in the register, or is a teacher (a teacher signs in through their teacher record).' })
        return
      }
    }
    res.status(200).json({ ok: true, id: newId })
    return
  }

  if (action === 'delete' || action === 'reset') {
    if (!email) { res.status(400).json({ ok: false, error: 'email is required' }); return }
    if (action === 'reset' && !newPassword) {
      res.status(400).json({ ok: false, error: 'newPassword is required' }); return
    }
    const { data: listData, error: listErr } = await listAll()
    if (listErr) { res.status(500).json({ ok: false, error: listErr.message }); return }
    const target = (listData?.users || [])
      .find(u => isTeacherUser(u) && u.email?.toLowerCase() === email.toLowerCase())
    if (!target) { res.status(404).json({ ok: false, error: 'No staff login found for this email' }); return }

    if (action === 'delete') {
      const { error } = await admin.auth.admin.deleteUser(target.id)
      if (error) { res.status(400).json({ ok: false, error: error.message }); return }
      // A register row still naming the email would let a future account with
      // that email sign in as this person.
      const { error: regErr } = await admin.from('staff_people')
        .update({ login_email: null })
        .eq('login_email', email.toLowerCase())
      if (regErr) {
        console.error('[teacher-account] could not clear login_email:', regErr)
        res.status(500).json({ ok: false, error: `Login deleted, but it is still named in the staff register: ${regErr.message}` })
        return
      }
      res.status(200).json({ ok: true })
      return
    }

    // reset
    const { error } = await admin.auth.admin.updateUserById(target.id, { password: newPassword })
    if (error) { res.status(400).json({ ok: false, error: error.message }); return }
    res.status(200).json({ ok: true })
    return
  }

  res.status(400).json({ ok: false, error: `Unknown action: ${action}` })
}
