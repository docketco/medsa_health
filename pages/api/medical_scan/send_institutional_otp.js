// pages/api/medical_scan/send_institutional_otp.js
// ─────────────────────────────────────────────────────────────────────────────
// Contract-based institution onboarding for the medical scanner, per your
// call: hospitals and other institutions that can't/won't run ClinicOps
// still need a door in for their own staff, without Medsa individually
// verifying every person's government credential (no public register for
// EMT/ambulance staff the way doctors/nurses have one, and you don't want
// to build/maintain per-institution staff rosters right now either).
// The real gate used to be a hardcoded 2-domain list (@fd.gov.hk, @ha.org.hk)
// that only ever WARNED on an unrecognized domain - it never actually
// blocked one, so any email on the internet could get a scan session.
// Real security gap, found live-testing - now a real HARD gate:
// contracted_scan_domains is the actual contract record (which institution,
// who at Medsa verified the signed contract, when it expires) and only a
// domain listed there, active and not expired, can request a code at all.
// Onboarding a whole institution's staff is then just one row - no account
// to create per person, and offboarding is automatic the moment that
// person's institutional email stops working, which Medsa never has to
// manage. The institution's contract is what's actually vouching for
// "anyone emailing from this domain is really their staff" - same posture
// as e-PC for doctors/nurses, just a different authority behind it.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const email = (req.body?.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) return res.status(400).json({ status: 'ERROR', message: 'Enter a real email address.' })
  const domain = email.split('@')[1]

  const { data: contracts } = await supabase.from('contracted_scan_domains').select('domain, contract_expiry_date').eq('active', true)
  const today = new Date().toISOString().slice(0,10)
  const matched = (contracts||[]).find(c => (domain === c.domain || domain.endsWith(`.${c.domain}`)) && (!c.contract_expiry_date || c.contract_expiry_date >= today))
  if (!matched) {
    return res.status(403).json({ status: 'ERROR', message: "This email domain isn't on a contracted institution's list yet. Ask your institution to contact Medsa to get set up for medical-scan access." })
  }

  const code = Math.floor(100000 + Math.random() * 900000).toString()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  const { error: insErr } = await supabase.from('medical_scan_email_otps').insert({ email, code, expires_at: expiresAt })
  if (insErr) return res.status(500).json({ status: 'ERROR', message: 'Could not send a code - try again.' })

  // Real gap found live-testing: this used to always return devOnlyCode in
  // the response, unconditionally - it never actually called sendEmail(),
  // so even once a real RESEND_API_KEY is configured, this specific route
  // would keep leaking the code straight to the browser instead of
  // actually emailing it to the claimed address. Same honest-degrade
  // pattern as send_clinic_otp.js now: attempt a real send, and only fall
  // back to devOnlyCode in the response when that genuinely didn't happen.
  const delivery = await sendEmail({ to: email, subject: 'Your Medsa medical-scan code', html: `<p>Your Medsa medical-scan verification code is <strong>${code}</strong>. It expires in 10 minutes.</p><p>If you didn't request this, you can ignore this email.</p>` })
  return res.status(200).json({ status: 'SENT', ...(delivery.sent ? {} : { devOnlyCode: code }) })
}
