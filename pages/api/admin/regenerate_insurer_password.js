// pages/api/admin/regenerate_insurer_password.js
// ─────────────────────────────────────────────────────────────────────────────
// Real fix for "there's no temp password to hand an insurer a second time":
// rather than persisting the plaintext anywhere (a genuine credential-leak
// risk on tables anon can read from, per the security review that flagged
// it), this issues a FRESH one on demand, the same way approve_insurer.js
// issues the first one - shown once in the response, never stored. Works
// any time the account is still unclaimed (must_reset_password still
// true), so it's always recoverable right up until the insurer actually
// signs in and picks their own password - after that this refuses, since
// silently resetting a claimed account's password is a different,
// disruptive support action, not a backup for a missed first showing.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { generateTempPassword } from '../../../lib/tempPassword'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { companyId } = req.body || {}
  if (!companyId) return res.status(400).json({ status: 'ERROR', message: 'companyId is required.' })

  const { data: company } = await supabase.from('insurance_companies').select('id, name, contact_email, must_reset_password').eq('id', companyId).maybeSingle()
  if (!company) return res.status(404).json({ status: 'ERROR', message: 'Company not found.' })
  if (!company.must_reset_password) return res.status(400).json({ status: 'ERROR', message: 'Already claimed - they set their own password, so there is no temp password to show any more.' })

  const tempPassword = generateTempPassword()
  const { error: pwErr } = await supabase.rpc('set_insurance_company_password', { p_company_id: company.id, p_new_password: tempPassword })
  if (pwErr) return res.status(500).json({ status: 'ERROR', message: pwErr.message })
  await supabase.from('insurance_companies').update({ must_reset_password: true }).eq('id', company.id)

  return res.status(200).json({ status: 'OK', tempPassword })
}
