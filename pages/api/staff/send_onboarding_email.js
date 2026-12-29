// pages/api/staff/send_onboarding_email.js
// ─────────────────────────────────────────────────────────────────────────────
// Real gap found live-testing: bulk CSV import (ClinicOpsApp's handleBulkImport)
// generates a real one-time temp password per hire, but only ever shows it
// once to whoever ran the import ("write these down") - nothing actually
// emails the new hire themselves. Import itself runs entirely client-side
// (direct supabase inserts from the browser), so there was nowhere this
// COULD call lib/email.js from - sendEmail is server-side only (it holds
// RESEND_API_KEY, never exposed to the browser). This route is that missing
// server leg: the import flow calls it once per new hire, best-effort
// (never blocks the import itself if it fails), same honest-degrade
// pattern as every other email in this app - no RESEND_API_KEY configured
// means this safely no-ops and the practice manager's on-screen "write
// these down" list is still the real fallback, not a broken promise.
//
// Per your call: ClinicOps and medical-scan no longer share one password -
// each surface gets its own one-time temp password now, so scanAccess
// callers also pass scanTempPassword and get a second, separately-labeled
// password block with its own forced-change-on-first-login (medical-scan
// is phone-in-hand, "one password gone astray at the front desk" risk the
// web portal doesn't have, hence the stronger-password nudge below).
// includeCsvTemplate is only ever true for the two admin/practice-manager
// onboarding call sites (medsa-admin.jsx's handleApproveSignup and
// ClinicsTab.handleSubmit) - that's the one role who can actually use it
// (bulk-importing their own staff), never a regular staff member's own
// onboarding email.
// ─────────────────────────────────────────────────────────────────────────────

import { sendEmail } from '../../../lib/email'
import { clinicOpsStaffCsvTemplateBase64 } from '../../../lib/clinicOpsStaffCsvTemplate'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { email, fullName, medsaId, tempPassword, scanAccess, scanTempPassword, includeCsvTemplate } = req.body || {}
  if (!email || !tempPassword) return res.status(400).json({ status: 'ERROR', message: 'email and tempPassword are required.' })

  // medical-scan's own staff list only ever surfaces credentialed doctors/
  // nurses with a real e-PC link (or contracted-institution staff), never
  // a clinic_ops practice manager/admin - so the scan password block is
  // only ever included when the caller's own row is actually eligible.
  const scanBlock = scanAccess && scanTempPassword
    ? `<p>You've also been given access to the <b>medical-scan</b> portal (medsa.health/medical-scan) - a separate login from ClinicOps, on purpose, since this one's meant to be used on a phone.</p><p>Your one-time temporary medical-scan password is: <b>${scanTempPassword}</b></p><p>You'll be asked to set your own password the first time you sign in there too - since it's for mobile use, consider something you can type quickly but nobody could guess, not the same password you use for ClinicOps.</p>`
    : ''
  const html = `<p>Hi ${fullName || ''},</p><p>A Medsa ClinicOps account has been created for you (ID: ${medsaId}) at medsa.health/clinic-ops.</p><p>Your one-time temporary ClinicOps password is: <b>${tempPassword}</b></p><p>You'll be asked to set your own password the first time you sign in.</p>${scanBlock}${includeCsvTemplate ? `<p>Once you're signed in, you can bulk-import your own staff from ClinicOps's Staff tab - we've attached a blank CSV template with the exact columns it expects, one row per staff member.</p>` : ''}`

  const result = await sendEmail({
    to: email, subject: 'Your Medsa staff account', html,
    ...(includeCsvTemplate ? { attachments: [{ filename: 'medsa_clinic_ops_staff_import_template.csv', content: clinicOpsStaffCsvTemplateBase64() }] } : {}),
  })
  return res.status(200).json({ status: result.sent ? 'SENT' : 'NOT_SENT', reason: result.sent ? null : result.reason })
}
