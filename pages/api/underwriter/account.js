// pages/api/underwriter/account.js
// ─────────────────────────────────────────────────────────────────────────────
// Real login for an underwriter's own account - same hashed-session-
// token, single-device, forced-password-change pattern as
// pages/api/institution/account.js and pages/api/insurer/account.js.
// Before this, UnderwriterLogin just held the logged-in underwriter in
// React state - a page refresh logged them out, and the onboarding
// email's "please change this once you're in" was never enforced.
// An insurance_underwriters row comes from their insurer onboarding
// them (see /api/insurer/onboard_underwriter.js) - this endpoint only
// covers signing in and managing the session once that account exists.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}
function newSessionToken() {
  return crypto.randomBytes(32).toString('hex')
}
function deviceLabel(req) {
  return (req.headers['user-agent'] || 'unknown device').slice(0, 120)
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { action } = req.body || {}

  if (action === 'login') {
    const { email, password } = req.body
    if (!email?.trim() || !password) return res.status(400).json({ status: 'ERROR', message: 'Email and password are required.' })
    const { data: underwriter } = await supabase.from('insurance_underwriters')
      .select('id, full_name, email, institution_id, medsa_id, active, must_reset_password, institutions(name)').ilike('email', email.trim()).maybeSingle()
    if (!underwriter || !underwriter.active) return res.status(401).json({ status: 'ERROR', message: 'No active underwriter account matches that email.' })
    const { data: ok } = await supabase.rpc('verify_underwriter_password', { p_underwriter_id: underwriter.id, p_password: password })
    if (!ok) return res.status(401).json({ status: 'ERROR', message: 'Incorrect password.' })

    const token = newSessionToken()
    await supabase.from('insurance_underwriters').update({
      current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req),
    }).eq('id', underwriter.id)

    return res.status(200).json({
      status: 'OK', sessionToken: token, mustResetPassword: !!underwriter.must_reset_password,
      underwriter: { id: underwriter.id, full_name: underwriter.full_name, email: underwriter.email, institution_id: underwriter.institution_id, medsa_id: underwriter.medsa_id, institutions: underwriter.institutions },
    })
  }

  if (action === 'session_check') {
    const { underwriterId, sessionToken } = req.body
    if (!underwriterId || !sessionToken) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    const { data: underwriter } = await supabase.from('insurance_underwriters')
      .select('id, full_name, email, institution_id, medsa_id, active, must_reset_password, current_session_token, institutions(name)').eq('id', underwriterId).maybeSingle()
    if (!underwriter || !underwriter.active) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    if (!underwriter.current_session_token || underwriter.current_session_token !== hashToken(sessionToken)) {
      return res.status(200).json({ status: 'SESSION_INVALID', reason: 'logged_in_elsewhere' })
    }
    return res.status(200).json({
      status: 'OK', mustResetPassword: !!underwriter.must_reset_password,
      underwriter: { id: underwriter.id, full_name: underwriter.full_name, email: underwriter.email, institution_id: underwriter.institution_id, medsa_id: underwriter.medsa_id, institutions: underwriter.institutions },
    })
  }

  if (action === 'reset_password') {
    const { underwriterId, sessionToken, newPassword } = req.body
    if (!underwriterId || !sessionToken || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'Missing fields.' })
    const { data: underwriter } = await supabase.from('insurance_underwriters').select('id, current_session_token').eq('id', underwriterId).maybeSingle()
    if (!underwriter || !underwriter.current_session_token || underwriter.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { error: pwErr } = await supabase.rpc('set_underwriter_password', { p_underwriter_id: underwriter.id, p_new_password: newPassword })
    if (pwErr) return res.status(400).json({ status: 'ERROR', message: pwErr.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'logout') {
    const { underwriterId, sessionToken } = req.body
    if (!underwriterId || !sessionToken) return res.status(200).json({ status: 'OK' })
    const { data: underwriter } = await supabase.from('insurance_underwriters').select('id, current_session_token').eq('id', underwriterId).maybeSingle()
    if (underwriter && underwriter.current_session_token === hashToken(sessionToken)) {
      await supabase.from('insurance_underwriters').update({ current_session_token: null }).eq('id', underwriter.id)
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
