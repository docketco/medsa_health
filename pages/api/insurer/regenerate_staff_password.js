// pages/api/insurer/regenerate_staff_password.js
// ─────────────────────────────────────────────────────────────────────────────
// Real fix for "there's no temp password to hand an underwriter/claims
// approver a second time" - same reasoning as
// /api/admin/regenerate_insurer_password.js: rather than persisting the
// plaintext anywhere (a real credential-leak risk on tables anon can
// read from), this issues a fresh one on demand, shown once, the same
// way onboard_underwriter.js / onboard_claims_approver.js issue the
// first one. Works any time the account is still unclaimed
// (must_reset_password still true) - once they've signed in and picked
// their own password, this refuses, since resetting a claimed account's
// password is a different, disruptive action, not a backup for a missed
// first showing.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { generateTempPassword } from '../../../lib/tempPassword'
import { verifyInsurerSession } from '../../../lib/portalSession'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const ROLES = {
  underwriter: { table: 'insurance_underwriters', rpc: 'set_underwriter_password', idParam: 'p_underwriter_id' },
  claims_approver: { table: 'insurance_claims_approvers', rpc: 'set_claims_approver_password', idParam: 'p_approver_id' },
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { role, targetId, institutionId, sessionToken } = req.body || {}
  const roleDef = ROLES[role]
  if (!roleDef || !targetId || !institutionId) return res.status(400).json({ status: 'ERROR', message: 'role, targetId and institutionId are required.' })

  // Real fix from the security review: institutionId alone isn't a secret
  // (anon can read it straight off insurance_companies) - this used to let
  // anyone take over any not-yet-claimed underwriter/claims-approver login
  // system-wide, not just their own company's.
  const session = await verifyInsurerSession(supabase, { institutionId, sessionToken })
  if (!session.ok) return res.status(401).json({ status: 'ERROR', message: session.error })

  const { data: target } = await supabase.from(roleDef.table).select('id, institution_id, must_reset_password').eq('id', targetId).maybeSingle()
  if (!target) return res.status(404).json({ status: 'ERROR', message: 'Account not found.' })
  if (target.institution_id !== institutionId) return res.status(403).json({ status: 'ERROR', message: "This isn't one of your company's accounts." })
  if (!target.must_reset_password) return res.status(400).json({ status: 'ERROR', message: 'Already claimed - they set their own password, so there is no temp password to show any more.' })

  const tempPassword = generateTempPassword()
  const { error: pwErr } = await supabase.rpc(roleDef.rpc, { [roleDef.idParam]: target.id, p_new_password: tempPassword })
  if (pwErr) return res.status(500).json({ status: 'ERROR', message: pwErr.message })
  await supabase.from(roleDef.table).update({ must_reset_password: true }).eq('id', target.id)

  return res.status(200).json({ status: 'OK', tempPassword })
}
