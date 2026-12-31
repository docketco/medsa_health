// pages/api/institution/account.js
// ─────────────────────────────────────────────────────────────────────────────
// Self-serve login for a contracted institution (fd.gov.hk/ha.org.hk type),
// per your call: one login per institution, created by Medsa admin once
// the scan-access contract is signed (see ScanDomainsTab's "Create
// institution login"), handed to the institution's own HR/ops contact.
// That one login then onboards and offboards their own staff - see
// staff.js for the actual roster actions. No OTP step-up here (unlike
// clinic_accounts) - there's no public self-serve signup risk to guard
// against, since only Medsa admin can ever create one of these; password
// alone, with a forced reset on first use, is the right level for an
// internal ops login, the same way ClinicOps's own StaffLogin is just
// name+PIN, no OTP.
//
// A same-day self-serve e-sign experiment (type your name on screen) was
// reverted here per your call - too weak a proof of a real, binding
// contract for something gating access to patients' health data, and it
// doesn't verify the signer actually has authority to bind the
// institution. Back to Medsa admin reviewing a real signed contract file
// before approving (see ScanDomainsTab's handleApproveRequest).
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
    const { loginIdentifier, password } = req.body
    if (!loginIdentifier?.trim() || !password) return res.status(400).json({ status: 'ERROR', message: 'Login and password are required.' })
    const { data: account } = await supabase.from('institution_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account || account.status !== 'active') return res.status(401).json({ status: 'ERROR', message: 'No active institution login found for that identifier.' })
    const { data: ok } = await supabase.rpc('verify_institution_account_password', { p_account_id: account.id, p_password: password })
    if (!ok) return res.status(401).json({ status: 'ERROR', message: 'Incorrect password.' })

    const token = newSessionToken()
    await supabase.from('institution_accounts').update({
      current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req),
    }).eq('id', account.id)

    const { data: domain } = await supabase.from('contracted_scan_domains').select('domain, institution_name').eq('id', account.contracted_scan_domain_id).maybeSingle()
    return res.status(200).json({ status: 'OK', sessionToken: token, loginIdentifier: account.login_identifier, mustResetPassword: !!account.must_reset_password, institutionName: domain?.institution_name || null, domain: domain?.domain || null })
  }

  // Checked on page load (to restore a session) and before any staff
  // onboard/offboard action - never trust a locally-stored token without
  // re-checking it's still the live one, same single-device pattern as
  // every other custom login in this app.
  if (action === 'session_check') {
    const { loginIdentifier, sessionToken } = req.body
    if (!loginIdentifier?.trim() || !sessionToken) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    const { data: account } = await supabase.from('institution_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account || account.status !== 'active') return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    if (!account.current_session_token || account.current_session_token !== hashToken(sessionToken)) {
      return res.status(200).json({ status: 'SESSION_INVALID', reason: 'logged_in_elsewhere' })
    }
    const { data: domain } = await supabase.from('contracted_scan_domains').select('domain, institution_name').eq('id', account.contracted_scan_domain_id).maybeSingle()
    return res.status(200).json({ status: 'OK', mustResetPassword: !!account.must_reset_password, institutionName: domain?.institution_name || null, domain: domain?.domain || null })
  }

  if (action === 'reset_password') {
    const { loginIdentifier, sessionToken, newPassword } = req.body
    if (!loginIdentifier?.trim() || !sessionToken || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'Missing fields.' })
    const { data: account } = await supabase.from('institution_accounts').select('id, current_session_token').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account || !account.current_session_token || account.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { error: pwErr } = await supabase.rpc('set_institution_account_password', { p_account_id: account.id, p_password: newPassword })
    if (pwErr) return res.status(400).json({ status: 'ERROR', message: pwErr.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'logout') {
    const { loginIdentifier, sessionToken } = req.body
    if (!loginIdentifier?.trim() || !sessionToken) return res.status(200).json({ status: 'OK' })
    const { data: account } = await supabase.from('institution_accounts').select('id, current_session_token').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (account && account.current_session_token === hashToken(sessionToken)) {
      await supabase.from('institution_accounts').update({ current_session_token: null }).eq('id', account.id)
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
