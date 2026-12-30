// pages/api/medical_scan/start_institution_staff_session.js
// ─────────────────────────────────────────────────────────────────────────────
// Second half of institutional-staff login on /medical-scan, per your call:
// replaces the old email+OTP path with a real named profile, CSV-onboarded
// by the institution's own self-serve login (see
// pages/api/institution/staff.js) - same posture as
// start_professional_session.js (client already called
// supabase.rpc('verify_staff_password_by_email') directly, the same
// unified login both tracks share post-login-unification - checks
// scan_pin_hash either way; this re-checks eligibility server-side with
// the service role and mints the session token that actually gates
// lookup_patient.js). Eligible here just means institution_source is
// 'contracted_institution' and status is active - no e-PC/HKID, since
// the institution's signed contract is what's vouching for this person,
// not an individual government credential.
//
// Real bug this track had until it was caught: institution/staff.js's
// import action used to set pin_hash (set_staff_password), which nothing
// here or in verify_staff_password_by_email has ever checked - medical-
// scan is this track's ONLY login surface, and that one checks
// scan_pin_hash. Every account this track ever created was unable to
// actually sign in. Fixed in institution/staff.js; see that file.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const REMEMBER_DAYS = 30

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { medsaId } = req.body || {}
  if (!medsaId) return res.status(400).json({ status: 'ERROR', message: 'medsaId is required.' })

  const { data: staff } = await supabase.from('staff_credentials')
    .select('medsa_id, full_name, role, status, institution_source')
    .eq('medsa_id', medsaId).maybeSingle()
  if (!staff || staff.status !== 'active' || staff.institution_source !== 'contracted_institution') {
    return res.status(403).json({ status: 'ERROR', message: 'This account is not active.' })
  }

  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const expiresAt = new Date(Date.now() + REMEMBER_DAYS * 24 * 60 * 60 * 1000).toISOString()
  // Per your call: everyone imported functions the same (same scan
  // access), but who exactly looked at a record and in what capacity
  // should always be visible - name AND position, not name alone - both
  // on the "Verified as..." screen and in medical_scan_access_log.
  const verifiedLabel = staff.role ? `${staff.full_name} - ${staff.role}` : staff.full_name

  await supabase.from('medical_scan_sessions').delete().eq('medsa_id', staff.medsa_id).eq('kind', 'institution_staff')
  const { error: insErr } = await supabase.from('medical_scan_sessions').insert({
    token, kind: 'institution_staff', verified_label: verifiedLabel, medsa_id: staff.medsa_id, expires_at: expiresAt,
  })
  if (insErr) return res.status(500).json({ status: 'ERROR', message: 'Could not start a session - try again.' })

  return res.status(200).json({ status: 'OK', token, verifiedLabel, medsaId: staff.medsa_id, expiresAt })
}
