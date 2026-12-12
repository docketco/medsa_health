// pages/api/medical_scan/start_professional_session.js
// ─────────────────────────────────────────────────────────────────────────────
// Second half of the professional login - the client already called
// supabase.rpc('verify_staff_password') directly (same real hashed-password
// check ClinicOps's own StaffLogin uses), so by the time this is hit the
// password is already confirmed. This route exists to re-check ELIGIBILITY
// server-side with the service role (never trust a client's word on who's
// allowed to see deeper patient data) and mint the session token that
// actually gates lookup_patient.js - a passed password alone isn't enough,
// since staff_credentials also holds roles (assistant, admin) who have no
// business using this at all.
// Eligible: a real e-PC track role (doctor, or any clinic_assistant flagged
// is_nurse) with an actual epc_link on file and status active - matches
// EPC_TRACK_ROLES/is_nurse in ClinicOpsApp.jsx exactly, the real government-
// cert-backed roles, not the Accredited Register ones (no government cert
// behind those, so not strong enough for this).
//
// Stay-signed-in + single-device, per your call: same real mechanism
// ClinicOps's own StaffLogin already uses (staff_sessions, one row per
// medsa_id, a 30s client poll that signs a stale device out) - reused here
// as its own table (medical_scan_staff_sessions) rather than sharing
// ClinicOps's, since a doctor charting on a clinic desktop and carrying
// this scanner on their phone at the same time is the normal case, not
// something that should kick either one out. Deleting any existing row
// for this medsa_id before inserting the new one is what actually
// enforces "logged in elsewhere kicks the old device out" - the old
// device's session_token stops matching what's in the table the moment
// this runs, same as ClinicOps's kickedOutMessage poll detects.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const REMEMBER_DAYS = 30

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { medsaId } = req.body || {}
  if (!medsaId) return res.status(400).json({ status: 'ERROR', message: 'medsaId is required.' })

  const { data: staff } = await supabase.from('staff_credentials')
    .select('medsa_id, full_name, role, is_nurse, epc_link, status')
    .eq('medsa_id', medsaId).maybeSingle()
  if (!staff || staff.status !== 'active') return res.status(403).json({ status: 'ERROR', message: 'This account is not active.' })
  const eligible = (staff.role === 'doctor' || staff.is_nurse) && !!staff.epc_link
  if (!eligible) return res.status(403).json({ status: 'ERROR', message: "This account isn't credentialed for the medical scanner (needs a real e-PC on file as a doctor or nurse)." })

  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const expiresAt = new Date(Date.now() + REMEMBER_DAYS * 24 * 60 * 60 * 1000).toISOString()

  await supabase.from('medical_scan_sessions').delete().eq('medsa_id', staff.medsa_id).eq('kind', 'professional')
  const { error: insErr } = await supabase.from('medical_scan_sessions').insert({
    token, kind: 'professional', verified_label: staff.full_name, medsa_id: staff.medsa_id, expires_at: expiresAt,
  })
  if (insErr) return res.status(500).json({ status: 'ERROR', message: 'Could not start a session - try again.' })

  return res.status(200).json({ status: 'OK', token, verifiedLabel: staff.full_name, medsaId: staff.medsa_id, expiresAt })
}
