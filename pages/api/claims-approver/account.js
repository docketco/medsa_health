// pages/api/claims-approver/account.js
// ─────────────────────────────────────────────────────────────────────────────
// Real login for a claims approver's own account - same hashed-
// session-token, single-device, forced-password-change pattern as
// pages/api/institution/account.js, pages/api/insurer/account.js and
// pages/api/underwriter/account.js. Before this, the Claims Portal login
// just held the logged-in approver in React state - a page refresh
// logged them out, and nothing enforced a password change.
// An insurance_claims_approvers row comes from their insurer onboarding
// them (see /api/insurer/onboard_claims_approver.js) - this endpoint
// only covers signing in and managing the session once that account
// exists.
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
    const { data: approver } = await supabase.from('insurance_claims_approvers')
      .select('id, full_name, email, institution_id, medsa_id, active, must_reset_password, institutions(name)').ilike('email', email.trim()).maybeSingle()
    if (!approver || !approver.active) return res.status(401).json({ status: 'ERROR', message: 'No active claims approver account matches that email.' })
    const { data: ok } = await supabase.rpc('verify_claims_approver_password', { p_approver_id: approver.id, p_password: password })
    if (!ok) return res.status(401).json({ status: 'ERROR', message: 'Incorrect password.' })

    const token = newSessionToken()
    await supabase.from('insurance_claims_approvers').update({
      current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req),
    }).eq('id', approver.id)

    return res.status(200).json({
      status: 'OK', sessionToken: token, mustResetPassword: !!approver.must_reset_password,
      approver: { id: approver.id, full_name: approver.full_name, email: approver.email, institution_id: approver.institution_id, medsa_id: approver.medsa_id, institutions: approver.institutions },
    })
  }

  if (action === 'session_check') {
    const { approverId, sessionToken } = req.body
    if (!approverId || !sessionToken) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    const { data: approver } = await supabase.from('insurance_claims_approvers')
      .select('id, full_name, email, institution_id, medsa_id, active, must_reset_password, current_session_token, institutions(name)').eq('id', approverId).maybeSingle()
    if (!approver || !approver.active) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    if (!approver.current_session_token || approver.current_session_token !== hashToken(sessionToken)) {
      return res.status(200).json({ status: 'SESSION_INVALID', reason: 'logged_in_elsewhere' })
    }
    return res.status(200).json({
      status: 'OK', mustResetPassword: !!approver.must_reset_password,
      approver: { id: approver.id, full_name: approver.full_name, email: approver.email, institution_id: approver.institution_id, medsa_id: approver.medsa_id, institutions: approver.institutions },
    })
  }

  if (action === 'reset_password') {
    const { approverId, sessionToken, newPassword } = req.body
    if (!approverId || !sessionToken || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'Missing fields.' })
    const { data: approver } = await supabase.from('insurance_claims_approvers').select('id, current_session_token').eq('id', approverId).maybeSingle()
    if (!approver || !approver.current_session_token || approver.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { error: pwErr } = await supabase.rpc('set_claims_approver_password', { p_approver_id: approver.id, p_new_password: newPassword })
    if (pwErr) return res.status(400).json({ status: 'ERROR', message: pwErr.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'logout') {
    const { approverId, sessionToken } = req.body
    if (!approverId || !sessionToken) return res.status(200).json({ status: 'OK' })
    const { data: approver } = await supabase.from('insurance_claims_approvers').select('id, current_session_token').eq('id', approverId).maybeSingle()
    if (approver && approver.current_session_token === hashToken(sessionToken)) {
      await supabase.from('insurance_claims_approvers').update({ current_session_token: null }).eq('id', approver.id)
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
