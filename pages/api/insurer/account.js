// pages/api/insurer/account.js
// ─────────────────────────────────────────────────────────────────────────────
// Real login for an insurer's own Insurance Partner Portal account -
// per your call, the same hashed-session-token, single-device, forced-
// password-change pattern institution_accounts already uses (see
// pages/api/institution/account.js, copied closely here). Before this,
// InsurerLogin just held the logged-in company in React state - a page
// refresh logged them out, and nothing ever enforced the "please change
// your password" text in the onboarding email.
// An insurance_companies row still comes from Medsa admin approving a
// request (see /api/admin/approve_insurer.js) - this endpoint only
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
    const { data: company } = await supabase.from('insurance_companies')
      .select('id, name, status, relationship_type, medsa_id, institution_ref_id, must_reset_password').ilike('contact_email', email.trim()).maybeSingle()
    if (!company || company.status !== 'active') return res.status(401).json({ status: 'ERROR', message: 'No active insurer account matches that email.' })
    const { data: ok } = await supabase.rpc('verify_insurance_company_password', { p_company_id: company.id, p_password: password })
    if (!ok) return res.status(401).json({ status: 'ERROR', message: 'Incorrect password.' })

    const token = newSessionToken()
    await supabase.from('insurance_companies').update({
      current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req),
    }).eq('id', company.id)

    return res.status(200).json({
      status: 'OK', sessionToken: token, mustResetPassword: !!company.must_reset_password,
      company: { id: company.id, name: company.name, relationshipType: company.relationship_type, medsaId: company.medsa_id, institutionRefId: company.institution_ref_id },
    })
  }

  // Checked on page load (to restore a session) - never trust a
  // locally-stored token without re-checking it's still the live one,
  // same single-device pattern every other custom login in this app
  // uses.
  if (action === 'session_check') {
    const { companyId, sessionToken } = req.body
    if (!companyId || !sessionToken) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    const { data: company } = await supabase.from('insurance_companies')
      .select('id, name, status, relationship_type, medsa_id, institution_ref_id, must_reset_password, current_session_token').eq('id', companyId).maybeSingle()
    if (!company || company.status !== 'active') return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    if (!company.current_session_token || company.current_session_token !== hashToken(sessionToken)) {
      return res.status(200).json({ status: 'SESSION_INVALID', reason: 'logged_in_elsewhere' })
    }
    return res.status(200).json({
      status: 'OK', mustResetPassword: !!company.must_reset_password,
      company: { id: company.id, name: company.name, relationshipType: company.relationship_type, medsaId: company.medsa_id, institutionRefId: company.institution_ref_id },
    })
  }

  if (action === 'reset_password') {
    const { companyId, sessionToken, newPassword } = req.body
    if (!companyId || !sessionToken || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'Missing fields.' })
    const { data: company } = await supabase.from('insurance_companies').select('id, current_session_token').eq('id', companyId).maybeSingle()
    if (!company || !company.current_session_token || company.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { error: pwErr } = await supabase.rpc('set_insurance_company_password', { p_company_id: company.id, p_new_password: newPassword })
    if (pwErr) return res.status(400).json({ status: 'ERROR', message: pwErr.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'logout') {
    const { companyId, sessionToken } = req.body
    if (!companyId || !sessionToken) return res.status(200).json({ status: 'OK' })
    const { data: company } = await supabase.from('insurance_companies').select('id, current_session_token').eq('id', companyId).maybeSingle()
    if (company && company.current_session_token === hashToken(sessionToken)) {
      await supabase.from('insurance_companies').update({ current_session_token: null }).eq('id', company.id)
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
