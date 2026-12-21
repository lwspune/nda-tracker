import { supabase } from '../../lib/supabase'

export const MIN_PASSWORD = 8

// /api/teacher-account, superadmin only: list | create | reset | delete staff
// logins. Answers { ok, error?, ... } the way the endpoint does, never throws.
export async function callStaffLogin(body) {
  if (!supabase) return { ok: false, error: 'Supabase not configured locally — deploy to Vercel.' }
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { ok: false, error: 'Sign in as superadmin to manage logins.' }
  try {
    const r = await fetch('/api/teacher-account', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify(body),
    })
    return await r.json()
  } catch (e) {
    console.error('[staffLogin] request failed:', e)
    return { ok: false, error: String(e.message || e) }
  }
}

// A plain shape check, so an obvious typo is caught here; the auth service is the real check.
export const looksLikeEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v ?? '').trim())
