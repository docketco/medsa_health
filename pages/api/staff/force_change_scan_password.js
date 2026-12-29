// pages/api/staff/force_change_scan_password.js
// ─────────────────────────────────────────────────────────────────────────────
// Same shape as force_change_password.js, but for the separate medical-
// scan password (scan_pin_hash/must_change_scan_password) - per your call,
// ClinicOps and medical-scan no longer share one password, so each needs
// its own forced-change-on-first-login leg. Re-verifies the OLD/temp scan
// password server-side before allowing the change (never trust the
// client's word that the check already passed) AND requires
// must_change_scan_password to currently be true - this route can only
// ever be used for the one-time forced-change case, never a general
// "reset anyone's scan password" bypass.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { medsaId, oldPassword, newPassword } = req.body || {}
  if (!medsaId || !oldPassword || !newPassword) return res.status(400).json({ status: 'ERROR', message: 'medsaId, oldPassword, and newPassword are all required.' })
  if (newPassword.length < 8 || !/[0-9]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/[^A-Za-z0-9]/.test(newPassword)) {
    return res.status(400).json({ status: 'ERROR', message: 'Password must be at least 8 characters, with a number, a capital letter, and a special character.' })
  }

  const { data: staff } = await supabase.from('staff_credentials').select('medsa_id, must_change_scan_password').eq('medsa_id', medsaId).maybeSingle()
  if (!staff) return res.status(404).json({ status: 'ERROR', message: 'Account not found.' })
  if (!staff.must_change_scan_password) return res.status(403).json({ status: 'ERROR', message: 'This account is not pending a forced password change.' })

  const { data: oldOk } = await supabase.rpc('verify_staff_scan_password', { p_medsa_id: medsaId, p_password: oldPassword })
  if (!oldOk) return res.status(401).json({ status: 'ERROR', message: 'Your current password is incorrect.' })

  const { error: pwErr } = await supabase.rpc('admin_reset_staff_scan_password', { p_medsa_id: medsaId, p_new_password: newPassword })
  if (pwErr) return res.status(500).json({ status: 'ERROR', message: pwErr.message })

  await supabase.from('staff_credentials').update({ must_change_scan_password: false }).eq('medsa_id', medsaId)
  return res.status(200).json({ status: 'OK' })
}
