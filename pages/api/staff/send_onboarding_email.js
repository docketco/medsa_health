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
// ─────────────────────────────────────────────────────────────────────────────

import { sendEmail } from '../../../lib/email'

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { email, fullName, medsaId, tempPassword } = req.body || {}
  if (!email || !tempPassword) return res.status(400).json({ status: 'ERROR', message: 'email and tempPassword are required.' })

  const result = await sendEmail({
    to: email,
    subject: 'Your Medsa staff account',
    html: `<p>Hi ${fullName || ''},</p><p>A Medsa staff account has been created for you (ID: ${medsaId}).</p><p>Your one-time temporary password is: <b>${tempPassword}</b></p><p>You'll be asked to set your own password the first time you sign in.</p>`,
  })
  return res.status(200).json({ status: result.sent ? 'SENT' : 'NOT_SENT', reason: result.sent ? null : result.reason })
}
