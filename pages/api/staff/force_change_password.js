// pages/api/staff/force_change_password.js
// ─────────────────────────────────────────────────────────────────────────────
// Real bug found live-testing: both StaffLogin's and medical-scan's forced-
// password-change step called supabase.rpc('set_staff_password', ...)
// directly from the client - that RPC only ever writes a password when
// pin_hash is still null (see its own definition), a one-time-onboarding
// guard. It silently updates zero rows (no error, `found` just comes back
// false) for an account that already has a temp password set - which is
// every bulk-imported account, the exact case this screen exists for. The
// real reset path is admin_reset_staff_password, same one reset_password.js
// already uses, locked to service_role so it can't be called from a
// browser at all. This route is that missing server leg for the forced-
// first-login case specifically.
// Re-verifies the OLD/temp password server-side before allowing the
// change (never trust the client's word that the PIN check already
// passed) AND requires must_change_password to currently be true - this
// route can only ever be used for the one-time forced-change case, never
// as a general "reset anyone's password" bypass for an account that's
// already past it.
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

  const { data: staff } = await supabase.from('staff_credentials').select('medsa_id, must_change_password').eq('medsa_id', medsaId).maybeSingle()
  if (!staff) return res.status(404).json({ status: 'ERROR', message: 'Account not found.' })
  if (!staff.must_change_password) return res.status(403).json({ status: 'ERROR', message: 'This account is not pending a forced password change.' })

  const { data: oldOk } = await supabase.rpc('verify_staff_password', { p_medsa_id: medsaId, p_password: oldPassword })
  if (!oldOk) return res.status(401).json({ status: 'ERROR', message: 'Your current password is incorrect.' })

  const { error: pwErr } = await supabase.rpc('admin_reset_staff_password', { p_medsa_id: medsaId, p_new_password: newPassword })
  if (pwErr) return res.status(500).json({ status: 'ERROR', message: pwErr.message })

  await supabase.from('staff_credentials').update({ must_change_password: false }).eq('medsa_id', medsaId)
  return res.status(200).json({ status: 'OK' })
}
