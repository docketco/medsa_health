// pages/api/institution/staff.js
// ─────────────────────────────────────────────────────────────────────────────
// The actual onboard/offboard actions for an institution_accounts login -
// per your call: bulk CSV import (temp password + forced change, same
// mechanism as doctor/nurse onboarding in ClinicOps), and remove, which
// has to actually revoke a live medical-scan session immediately, not
// just stop future logins - see lookup_patient.js's re-validation, added
// alongside this, for the other half of that.
// Reuses staff_credentials (institution_source: 'contracted_institution',
// institution_id: the institution_accounts row's own id - no FK on that
// column, confirmed before reusing it this way) rather than a brand new
// table, so the already-built-and-verified set_staff_password/
// admin_reset_staff_password/verify_staff_password/force_change_password.js
// pipeline just works unchanged. No e-PC/HKID here on purpose - these
// are institutional staff the contract vouches for, not individually
// government-registered doctors/nurses.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

function generateTempPassword() {
  const words = ['Coral', 'Willow', 'Amber', 'Cedar', 'Harbor', 'Lotus', 'Maple', 'Ridge', 'Delta', 'Ember']
  const word = words[Math.floor(Math.random() * words.length)]
  const digits = Math.floor(1000 + Math.random() * 9000)
  const symbols = ['!', '#', '$', '%', '*']
  const symbol = symbols[Math.floor(Math.random() * symbols.length)]
  return `${word}${digits}${symbol}`
}

async function requireAccount(loginIdentifier, sessionToken) {
  if (!loginIdentifier?.trim() || !sessionToken) return null
  const { data: account } = await supabase.from('institution_accounts').select('*').eq('login_identifier', loginIdentifier.trim().toLowerCase()).maybeSingle()
  if (!account || account.status !== 'active') return null
  if (!account.current_session_token || account.current_session_token !== hashToken(sessionToken)) return null
  return account
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { action, loginIdentifier, sessionToken } = req.body || {}
  const account = await requireAccount(loginIdentifier, sessionToken)
  if (!account) return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })

  if (action === 'list') {
    const { data } = await supabase.from('staff_credentials')
      .select('medsa_id, full_name, role, status, must_change_password, created_at')
      .eq('institution_source', 'contracted_institution').eq('institution_id', account.id).eq('status', 'active')
      .order('full_name')
    return res.status(200).json({ status: 'OK', staff: data || [] })
  }

  if (action === 'import') {
    const { rows } = req.body
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ status: 'ERROR', message: 'No rows to import.' })
    let imported = 0
    const skippedRows = []
    const newLogins = []
    for (const row of rows) {
      if (!row.full_name?.trim()) { skippedRows.push('(no name) - full_name required'); continue }
      const role = row.role?.trim() || 'staff'
      const medsaId = `INST-${Date.now().toString(36).toUpperCase()}-${imported}`
      const { error: insErr } = await supabase.from('staff_credentials').insert({
        institution_source: 'contracted_institution', institution_id: account.id, medsa_id: medsaId,
        full_name: row.full_name.trim(), role, department: null,
        email: row.email?.trim() || null,
        has_epc: false, is_nurse: false, epc_link: null, hkid: null,
        mchk_declaration_agreed: false, disciplinary_status: 'none',
        onboarded_by: account.login_identifier, status: 'active', verification_status: 'verified',
        must_change_password: true,
      })
      if (insErr) { skippedRows.push(`${row.full_name} - ${insErr.message}`); continue }
      const tempPassword = generateTempPassword()
      await supabase.rpc('set_staff_password', { p_medsa_id: medsaId, p_new_password: tempPassword })
      if (row.email?.trim()) {
        sendEmail({
          to: row.email.trim(), subject: 'Your Medsa staff account',
          html: `<p>Hi ${row.full_name},</p><p>A Medsa medical-scan account has been created for you (ID: ${medsaId}).</p><p>Your one-time temporary password is: <b>${tempPassword}</b></p><p>You'll be asked to set your own password the first time you sign in.</p>`,
        }).catch(() => {})
      }
      newLogins.push({ name: row.full_name, medsaId, tempPassword })
      imported++
    }
    return res.status(200).json({ status: 'OK', imported, skipped: skippedRows.length, skippedRows, total: rows.length, newLogins })
  }

  // Offboarding - per your call, this has to actually revoke access, not
  // just stop future logins. Flips status (never a hard delete, so the
  // access-log history stays intact) AND deletes any live
  // medical_scan_sessions row for this medsa_id outright, so a device
  // that's already signed in loses access on its very next lookup, not
  // just whenever its 30-day session happens to expire.
  if (action === 'remove') {
    const { medsaId } = req.body
    if (!medsaId) return res.status(400).json({ status: 'ERROR', message: 'medsaId is required.' })
    const { data: staff } = await supabase.from('staff_credentials').select('id').eq('medsa_id', medsaId).eq('institution_source', 'contracted_institution').eq('institution_id', account.id).maybeSingle()
    if (!staff) return res.status(404).json({ status: 'ERROR', message: 'Not found on your roster.' })
    await supabase.from('staff_credentials').update({ status: 'removed' }).eq('id', staff.id)
    await supabase.from('medical_scan_sessions').delete().eq('medsa_id', medsaId).eq('kind', 'institution_staff')
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
