// Same shape as send_onboarding_email.js/send_device_otp.js - the
// self-serve institution signup request (pages/institution-signup.jsx)
// only ever creates a PENDING row; a Medsa admin has to actually
// Approve it in ScanDomainsTab before any login exists at all. This is
// the email leg of that approval - the admin-side insert/RPC calls
// can't reach lib/email.js themselves (RESEND_API_KEY is server-only).

import { sendEmail } from '../../../lib/email'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { email, institutionName, loginIdentifier, tempPassword } = req.body || {}
  if (!email || !loginIdentifier || !tempPassword) return res.status(400).json({ status: 'ERROR', message: 'email, loginIdentifier and tempPassword are required.' })

  const result = await sendEmail({
    to: email,
    subject: `${institutionName||'Your institution'} is approved on Medsa`,
    html: `<p>Your institution's scan-access request has been approved.</p><p>Login: <b>${loginIdentifier}</b><br/>Temporary password: <b>${tempPassword}</b></p><p>Sign in at /institution-portal - you'll be asked to set your own password first, then you can onboard your own staff by CSV.</p><p>Before you do, gather the <b>full name, email, and license/registration number</b> for each staff member you want to onboard - you'll import them all at once as a CSV, and each one gets their own one-time temporary password to sign into /medical-scan with.</p>`,
  })
  return res.status(200).json({ status: result.sent ? 'SENT' : 'NOT_SENT', reason: result.sent ? null : result.reason })
}
