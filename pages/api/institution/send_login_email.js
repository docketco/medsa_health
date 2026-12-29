// Same shape as send_onboarding_email.js/send_device_otp.js - the
// self-serve institution signup request (pages/institution-signup.jsx)
// only ever creates a PENDING row; a Medsa admin has to actually
// Approve it in ScanDomainsTab before any login exists at all. This is
// the email leg of that approval - the admin-side insert/RPC calls
// can't reach lib/email.js themselves (RESEND_API_KEY is server-only).

import { sendEmail } from '../../../lib/email'
import { STAFF_CSV_TEMPLATE, staffCsvTemplateBase64 } from '../../../lib/staffCsvTemplate'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { email, institutionName, loginIdentifier, tempPassword } = req.body || {}
  if (!email || !loginIdentifier || !tempPassword) return res.status(400).json({ status: 'ERROR', message: 'email, loginIdentifier and tempPassword are required.' })

  const result = await sendEmail({
    to: email,
    subject: `${institutionName||'Your institution'} is approved on Medsa`,
    html: `<p>Your institution's scan-access request has been approved.</p><p>Login: <b>${loginIdentifier}</b><br/>Temporary password: <b>${tempPassword}</b></p><p>Sign in at /institution-portal - you'll be asked to set your own password first, then you can onboard your own staff by CSV.</p><p>We've attached a CSV template with the exact columns to fill in - one row per staff member:</p><table style="border-collapse:collapse;font-size:13px"><tr>${['full_name','role','email','license_number'].map(h=>`<th style="border:1px solid #ccc;padding:4px 8px;text-align:left">${h}</th>`).join('')}</tr><tr>${['Dr. Jane Doe','Doctor','jane.doe@example.com','MCHK-12345'].map(v=>`<td style="border:1px solid #ccc;padding:4px 8px">${v}</td>`).join('')}</tr></table><p><b>full_name</b> and <b>license_number</b> (their real license/registration number - this is what makes them a credentialed person on file, not just a name) are required per row; <b>email</b> is optional; <b>role</b> is a free-text label for their position (e.g. "Nurse", "Paramedic", "Security") shown alongside their name whenever they access a record, but it doesn't change what they can see - everyone imported functions the same way. Each person gets their own one-time temporary password to sign into /medical-scan with, forced to change on first login.</p>`,
    attachments: [{ filename: 'medsa_staff_import_template.csv', content: staffCsvTemplateBase64() }],
  })
  return res.status(200).json({ status: result.sent ? 'SENT' : 'NOT_SENT', reason: result.sent ? null : result.reason })
}
