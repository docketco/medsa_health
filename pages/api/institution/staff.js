// pages/api/institution/staff.js
// ─────────────────────────────────────────────────────────────────────────────
// The actual onboard/offboard actions for an institution_accounts login -
// per your call: bulk CSV import (temp password + forced change, same
// mechanism as doctor/nurse onboarding in ClinicOps), and remove, which
// has to actually revoke a live medical-scan session immediately, not
// just stop future logins - see lookup_patient.js's re-validation, added
// alongside this, for the other half of that.
// Reuses staff_credentials (institution_source: 'contracted_institution')
// rather than a brand new table, so the already-built-and-verified
// set_staff_password/admin_reset_staff_password/verify_staff_password/
// force_change_password.js pipeline just works unchanged. No e-PC/HKID
// here on purpose - these are institutional staff the contract vouches
// for, not individually government-registered doctors/nurses.
//
// Real bug found live-testing: staff_credentials.institution_id DOES
// carry a real FK to institutions(id) (ClinicOps's own clinic/insurer
// entity table) - an earlier check that found no such constraint was
// simply wrong. institution_accounts.id itself was never a valid
// institutions.id, so every import silently failed the FK. Fixed by
// lazily creating one institutions row per institution_accounts login
// (named from its contracted_scan_domains.institution_name) the first
// time staff.js needs it, and caching that id on institution_accounts.
// institution_id so it's only ever created once.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

// Real access-control gap caught live-testing: role was free text with
// no check at all - a CSV row with role "security" or "admin" got the
// exact same medical-scan access as "doctor" or "nurse" (lookup_patient.js's
// institution_staff eligibility check only ever looked at
// institution_source, never role). This import grants a login that can
// see a patient's conditions/allergies/medications/emergency contact on
// scan - that has to stay limited to people with an actual clinical/
// first-responder reason to see it, not everyone an institution happens
// to onboard. Normalizes a handful of obvious synonyms, otherwise an
// unrecognized role is skipped outright rather than let through.
const ALLOWED_INSTITUTION_STAFF_ROLES = new Set(['doctor', 'nurse', 'paramedic', 'emt', 'physician assistant', 'responder', 'medic'])
const ROLE_SYNONYMS = {
  'first responder': 'responder', 'first-responder': 'responder', 'ambulance officer': 'responder',
  'rn': 'nurse', 'registered nurse': 'nurse', 'physician': 'doctor', 'md': 'doctor', 'pa': 'physician assistant',
}
function normalizeStaffRole(raw) {
  const r = (raw || '').trim().toLowerCase()
  if (!r) return null
  return ROLE_SYNONYMS[r] || r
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

async function resolveInstitutionId(account) {
  if (account.institution_id) return account.institution_id
  const { data: domain } = await supabase.from('contracted_scan_domains').select('institution_name').eq('id', account.contracted_scan_domain_id).maybeSingle()
  const { data: created } = await supabase.from('institutions')
    .insert({ name: domain?.institution_name || account.login_identifier, institution_type: 'contracted_institution' })
    .select('id').single()
  await supabase.from('institution_accounts').update({ institution_id: created.id }).eq('id', account.id)
  return created.id
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { action, loginIdentifier, sessionToken } = req.body || {}
  const account = await requireAccount(loginIdentifier, sessionToken)
  if (!account) return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - please log in again.' })

  if (action === 'list') {
    const institutionId = await resolveInstitutionId(account)
    const { data } = await supabase.from('staff_credentials')
      .select('medsa_id, full_name, role, status, must_change_password, created_at')
      .eq('institution_source', 'contracted_institution').eq('institution_id', institutionId).eq('status', 'active')
      .order('full_name')
    return res.status(200).json({ status: 'OK', staff: data || [] })
  }

  if (action === 'import') {
    const { rows } = req.body
    if (!Array.isArray(rows) || rows.length === 0) return res.status(400).json({ status: 'ERROR', message: 'No rows to import.' })
    const institutionId = await resolveInstitutionId(account)
    let imported = 0
    const skippedRows = []
    const newLogins = []
    for (const row of rows) {
      if (!row.full_name?.trim()) { skippedRows.push('(no name) - full_name required'); continue }
      const role = normalizeStaffRole(row.role)
      if (!role || !ALLOWED_INSTITUTION_STAFF_ROLES.has(role)) {
        skippedRows.push(`${row.full_name} - role "${row.role || '(blank)'}" isn't a recognized medical/scan role (doctor, nurse, paramedic, EMT, physician assistant, responder/medic) - this import is for people who need to see patient medical data on scan, not general institution staff`)
        continue
      }
      const medsaId = `INST-${Date.now().toString(36).toUpperCase()}-${imported}`
      const { error: insErr } = await supabase.from('staff_credentials').insert({
        institution_source: 'contracted_institution', institution_id: institutionId, medsa_id: medsaId,
        full_name: row.full_name.trim(), role, department: null,
        email: row.email?.trim() || null,
        registration_number: row.license_number?.trim() || row.registration_number?.trim() || null,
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
    const institutionId = await resolveInstitutionId(account)
    const { data: staff } = await supabase.from('staff_credentials').select('id').eq('medsa_id', medsaId).eq('institution_source', 'contracted_institution').eq('institution_id', institutionId).maybeSingle()
    if (!staff) return res.status(404).json({ status: 'ERROR', message: 'Not found on your roster.' })
    await supabase.from('staff_credentials').update({ status: 'removed' }).eq('id', staff.id)
    await supabase.from('medical_scan_sessions').delete().eq('medsa_id', medsaId).eq('kind', 'institution_staff')
    return res.status(200).json({ status: 'OK' })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
