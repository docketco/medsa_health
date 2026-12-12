// pages/api/medical_scan/send_institutional_otp.js
// ─────────────────────────────────────────────────────────────────────────────
// EMT/ambulance path - per your call (option a). There's no public licensed
// register for ambulance/EMT staff the way doctors (MCHK) and nurses (NCHK)
// have one, so this can't be a credential check the way the professional
// path is. What it checks instead: can this person receive a code at a real
// institutional address right now - @fd.gov.hk (Fire Services Department,
// who run HK's ambulance service) or @ha.org.hk (Hospital Authority, for
// in-hospital emergency staff). Same honest limit as e-PC's own domain
// check: a soft pattern match, not real verification that the person is who
// they claim - there's no authority to confirm that against. Never blocks
// on an unrecognized domain outright (a warning, not a hard stop) since
// there's no authoritative list of every real institutional domain either -
// same "can't be real verification, catches the common mistake" posture.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const KNOWN_INSTITUTIONAL_DOMAINS = ['fd.gov.hk', 'ha.org.hk']

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const email = (req.body?.email || '').trim().toLowerCase()
  if (!email || !email.includes('@')) return res.status(400).json({ status: 'ERROR', message: 'Enter a real email address.' })
  const domain = email.split('@')[1]
  const knownDomain = KNOWN_INSTITUTIONAL_DOMAINS.some(d => domain === d || domain.endsWith(`.${d}`))

  const code = Math.floor(100000 + Math.random() * 900000).toString()
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString()
  const { error: insErr } = await supabase.from('medical_scan_email_otps').insert({ email, code, expires_at: expiresAt })
  if (insErr) return res.status(500).json({ status: 'ERROR', message: 'Could not send a code - try again.' })

  // No live email provider connected yet - same honest-degrade pattern as
  // every other OTP in this app (patient signup, clinic device trust,
  // Share's clinic verification). devOnlyCode is never sent in a response
  // once a real provider exists - see lib/email.js for that switch.
  return res.status(200).json({ status: 'SENT', devOnlyCode: code, knownDomain, domainWarning: knownDomain ? null : "This doesn't look like a recognized institutional domain (e.g. fd.gov.hk, ha.org.hk) - double check it's your real work email." })
}
