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
// Contract signing moved here Dec 30, per your call: admin approval no
// longer requires a pre-signed file upload - it just creates the login,
// and the institution signs the actual contract itself on first login
// (sign_contract below), same screen reused for every later renewal.
// contract_signed_text snapshots scan_contract_template at the moment of
// signing, so a later template edit never rewrites what an institution
// already agreed to.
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
function daysUntil(dateStr) {
  if (!dateStr) return null
  return Math.ceil((new Date(dateStr) - new Date()) / (1000 * 60 * 60 * 24))
}

async function contractFields(domain) {
  // Template text is sent every time, signed or not - the renewal screen
  // for an already-signed, soon-to-expire contract needs the CURRENT
  // template to show before re-signing, same as the first-signature screen.
  const { data: template } = await supabase.from('scan_contract_template').select('body_text, duration_months').order('updated_at', { ascending: false }).limit(1).maybeSingle()
  return {
    contractSigned: !!domain?.contract_signed_at,
    contractExpiryDate: domain?.contract_expiry_date || null,
    contractDaysUntilExpiry: daysUntil(domain?.contract_expiry_date),
    contractTemplateText: template?.body_text || null,
    contractDurationMonths: template?.duration_months || 12,
  }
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

    const { data: domain } = await supabase.from('contracted_scan_domains').select('*').eq('id', account.contracted_scan_domain_id).maybeSingle()
    return res.status(200).json({ status: 'OK', sessionToken: token, loginIdentifier: account.login_identifier, mustResetPassword: !!account.must_reset_password, institutionName: domain?.institution_name || null, domain: domain?.domain || null, ...(await contractFields(domain)) })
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
    const { data: domain } = await supabase.from('contracted_scan_domains').select('*').eq('id', account.contracted_scan_domain_id).maybeSingle()
    return res.status(200).json({ status: 'OK', mustResetPassword: !!account.must_reset_password, institutionName: domain?.institution_name || null, domain: domain?.domain || null, ...(await contractFields(domain)) })
  }

  // Replaces the old admin-uploads-the-signed-file gate for BOTH the very
  // first signature and every later renewal - same action either way.
  // Renewing extends from whichever is later, the current expiry or today,
  // so signing early never wastes remaining time and signing late never
  // backdates the new term.
  if (action === 'sign_contract') {
    const { loginIdentifier, sessionToken, signerName } = req.body
    if (!loginIdentifier?.trim() || !sessionToken || !signerName?.trim()) return res.status(400).json({ status: 'ERROR', message: 'Your name is required to sign.' })
    const { data: account } = await supabase.from('institution_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account || account.status !== 'active' || !account.current_session_token || account.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { data: domain } = await supabase.from('contracted_scan_domains').select('contract_expiry_date').eq('id', account.contracted_scan_domain_id).maybeSingle()
    const { data: template } = await supabase.from('scan_contract_template').select('body_text, duration_months').order('updated_at', { ascending: false }).limit(1).maybeSingle()
    if (!template) return res.status(500).json({ status: 'ERROR', message: 'No contract template is configured - contact Medsa.' })
    const now = new Date()
    const currentExpiry = domain?.contract_expiry_date ? new Date(domain.contract_expiry_date) : null
    const extendFrom = currentExpiry && currentExpiry > now ? currentExpiry : now
    const newExpiry = new Date(extendFrom)
    newExpiry.setMonth(newExpiry.getMonth() + template.duration_months)
    const { error: updErr } = await supabase.from('contracted_scan_domains').update({
      contract_signed_at: now.toISOString(), contract_signed_by_name: signerName.trim(), contract_signed_text: template.body_text,
      contract_start_date: now.toISOString().slice(0, 10), contract_expiry_date: newExpiry.toISOString().slice(0, 10),
      last_renewal_reminder_sent_at: null,
    }).eq('id', account.contracted_scan_domain_id)
    if (updErr) return res.status(500).json({ status: 'ERROR', message: updErr.message })
    return res.status(200).json({ status: 'OK', contractExpiryDate: newExpiry.toISOString().slice(0, 10) })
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
