import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Self-serve accounts for a clinic that's passed the real registry+OTP
// gate, per your call: once they can prove they're real, a free,
// persistent login is a strictly bigger convenience than redoing that
// gate every single visit - and it stays low-risk only because it's
// capped at exactly what the old anonymous one-off flow already let
// through (upload for a patient who's there, or a patient-approved
// download), nothing more, until a human upgrades them to a real
// partner. That upgrade path, and the "can't pass the check at all"
// manual/in-person account-creation path, are both deferred.
//
// Security point worth being explicit about: a password alone can NEVER
// establish a brand new session - every fresh login re-proves control
// of the registry's own contact info via a step-up OTP (reused from
// send_clinic_otp.js/verify_clinic_otp.js, same mechanism as signup).
// That's what "redo the process on another device" means, and it's
// exactly the thing a stolen password alone can't fake. Only an
// already-held, still-valid session token skips this.

const REVERIFY_MONTHS = 6
const FRESH_OTP_WINDOW_MINUTES = 15

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}
function newSessionToken() {
  return crypto.randomBytes(32).toString('hex')
}
function deviceLabel(req) {
  return (req.headers['user-agent'] || 'unknown device').slice(0, 120)
}
function recentlyVerified(clinic) {
  return !!(clinic?.contact_verified && clinic?.contact_verified_at && (Date.now() - new Date(clinic.contact_verified_at).getTime()) < FRESH_OTP_WINDOW_MINUTES * 60 * 1000)
}
const CLINIC_FIELDS = 'business_registration_number, orphf_registration_code, clinic_name_matched_br, clinic_name_matched_orphf'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { action } = req.body || {}

  if (action === 'signup') {
    const { verifiedClinicId, loginIdentifier, loginChannel, password } = req.body
    if (!verifiedClinicId || !loginIdentifier?.trim() || !loginChannel || !password) {
      return res.status(400).json({ status: 'ERROR', message: 'All fields are required.' })
    }
    const { data: clinic } = await supabase.from('verified_clinics').select(`*, ${CLINIC_FIELDS}`).eq('id', verifiedClinicId).maybeSingle()
    if (!clinic || !recentlyVerified(clinic)) {
      return res.status(403).json({ status: 'ERROR', message: 'Your verification has expired - please verify again before creating an account.' })
    }
    const { data: existing } = await supabase.from('clinic_accounts').select('id').eq('verified_clinic_id', verifiedClinicId).maybeSingle()
    if (existing) return res.status(409).json({ status: 'ERROR', message: 'This clinic already has an account - please log in instead.' })

    const cleanIdentifier = loginIdentifier.trim().toLowerCase()
    const { data: accountId, error: createErr } = await supabase.rpc('create_clinic_account', {
      p_verified_clinic_id: verifiedClinicId, p_login_identifier: cleanIdentifier,
      p_login_channel: loginChannel, p_password: password,
    })
    if (createErr) {
      const msg = createErr.message?.includes('duplicate') ? 'That email/phone is already used by a different clinic account.' : createErr.message
      return res.status(400).json({ status: 'ERROR', message: msg })
    }

    const token = newSessionToken()
    await supabase.from('clinic_accounts').update({
      current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req),
    }).eq('id', accountId)
    return res.status(200).json({ status: 'CREATED', sessionToken: token, loginIdentifier: cleanIdentifier, clinic })
  }

  if (action === 'login_password') {
    const { loginIdentifier, password } = req.body
    if (!loginIdentifier?.trim() || !password) return res.status(400).json({ status: 'ERROR', message: 'Email/phone and password are required.' })
    const { data: account } = await supabase.from('clinic_accounts').select('id, verified_clinic_id').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account) return res.status(401).json({ status: 'ERROR', message: 'No account found for that email/phone.' })
    const { data: ok } = await supabase.rpc('verify_clinic_account_password', { p_account_id: account.id, p_password: password })
    if (!ok) return res.status(401).json({ status: 'ERROR', message: 'Incorrect password.' })
    const { data: clinic } = await supabase.from('verified_clinics').select(CLINIC_FIELDS).eq('id', account.verified_clinic_id).maybeSingle()
    return res.status(200).json({ status: 'PASSWORD_OK', verifiedClinicId: account.verified_clinic_id, clinic })
  }

  if (action === 'login_finalize' || action === 'reverify_finalize') {
    const { loginIdentifier, verifiedClinicId } = req.body
    if (!loginIdentifier?.trim() || !verifiedClinicId) return res.status(400).json({ status: 'ERROR', message: 'Missing login identifier or clinic id.' })
    const { data: clinic } = await supabase.from('verified_clinics').select(`*, ${CLINIC_FIELDS}`).eq('id', verifiedClinicId).maybeSingle()
    if (!clinic || !recentlyVerified(clinic)) return res.status(403).json({ status: 'ERROR', message: 'Your verification code check has expired - please try again.' })
    const { data: account } = await supabase.from('clinic_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).eq('verified_clinic_id', verifiedClinicId).maybeSingle()
    if (!account) return res.status(404).json({ status: 'ERROR', message: 'Account not found.' })

    const token = newSessionToken()
    const patch = { current_session_token: hashToken(token), current_session_created_at: new Date().toISOString(), current_session_device_label: deviceLabel(req) }
    if (action === 'reverify_finalize') {
      patch.last_reverified_at = new Date().toISOString()
      patch.reverify_due_at = new Date(Date.now() + REVERIFY_MONTHS * 30 * 24 * 60 * 60 * 1000).toISOString()
    }
    await supabase.from('clinic_accounts').update(patch).eq('id', account.id)
    return res.status(200).json({ status: 'LOGGED_IN', sessionToken: token, clinic, mustResetPassword: !!account.must_reset_password })
  }

  // Checked on page load (to restore a session) and again right before
  // any upload/download action - never trust a locally-stored token
  // without re-checking it's still the live one, since a login
  // elsewhere overwrites it (see login_finalize above).
  if (action === 'session_check') {
    const { loginIdentifier, sessionToken } = req.body
    if (!loginIdentifier?.trim() || !sessionToken) return res.status(400).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    const { data: account } = await supabase.from('clinic_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account) return res.status(200).json({ status: 'SESSION_INVALID', reason: 'not_found' })
    if (!account.current_session_token || account.current_session_token !== hashToken(sessionToken)) {
      return res.status(200).json({ status: 'SESSION_INVALID', reason: 'logged_in_elsewhere' })
    }
    if (account.reverify_due_at && new Date(account.reverify_due_at) < new Date()) {
      return res.status(200).json({ status: 'REVERIFY_REQUIRED', verifiedClinicId: account.verified_clinic_id })
    }
    const { data: clinic } = await supabase.from('verified_clinics').select(CLINIC_FIELDS).eq('id', account.verified_clinic_id).maybeSingle()
    return res.status(200).json({ status: 'OK', verifiedClinicId: account.verified_clinic_id, reverifyDueAt: account.reverify_due_at, clinic, mustResetPassword: !!account.must_reset_password })
  }

  // Only reachable with a currently-valid session token (just-finished
  // login/reverify OTP, or an already-restored session) - never re-asks
  // for the OLD password, since proving the registry contact via OTP is
  // already strictly stronger than that. Used to clear an admin-issued
  // temp password on first use (must_reset_password, set by
  // review_clinic_verification_request.js's approve action) - a
  // self-serve signup password is never flagged, so this never fires
  // for one.
  if (action === 'reset_password') {
    const { loginIdentifier, sessionToken, newPassword } = req.body
    if (!loginIdentifier?.trim() || !sessionToken || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'Missing fields.' })
    const { data: account } = await supabase.from('clinic_accounts').select('id, current_session_token').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (!account || !account.current_session_token || account.current_session_token !== hashToken(sessionToken)) {
      return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })
    }
    const { error: pwErr } = await supabase.rpc('set_clinic_account_password', { p_account_id: account.id, p_password: newPassword })
    if (pwErr) return res.status(400).json({ status: 'ERROR', message: pwErr.message })
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'logout') {
    const { loginIdentifier, sessionToken } = req.body
    if (!loginIdentifier?.trim() || !sessionToken) return res.status(200).json({ status: 'OK' })
    const { data: account } = await supabase.from('clinic_accounts').select('id, current_session_token').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
    if (account && account.current_session_token === hashToken(sessionToken)) {
      await supabase.from('clinic_accounts').update({ current_session_token: null }).eq('id', account.id)
    }
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
