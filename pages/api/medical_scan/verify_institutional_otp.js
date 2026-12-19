// pages/api/medical_scan/verify_institutional_otp.js
// Re-checks the sending domain is still contracted and unexpired at verify
// time too, not just when the code was sent (belt-and-braces: a contract
// could be revoked in the few minutes between send and verify) - see
// send_institutional_otp.js for the real gate this backs up.
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const SESSION_MINUTES = 60

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const email = (req.body?.email || '').trim().toLowerCase()
  const code = (req.body?.code || '').trim()
  if (!email || !code) return res.status(400).json({ status: 'ERROR', message: 'Missing email or code.' })

  const domain = email.split('@')[1] || ''
  const { data: contracts } = await supabase.from('contracted_scan_domains').select('domain, contract_expiry_date').eq('active', true)
  const today = new Date().toISOString().slice(0,10)
  const stillContracted = (contracts||[]).some(c => (domain === c.domain || domain.endsWith(`.${c.domain}`)) && (!c.contract_expiry_date || c.contract_expiry_date >= today))
  if (!stillContracted) return res.status(403).json({ status: 'ERROR', message: 'This domain is no longer contracted for scan access.' })

  const { data: otp } = await supabase.from('medical_scan_email_otps').select('*')
    .eq('email', email).eq('code', code).is('verified_at', null)
    .order('created_at', { ascending: false }).limit(1).maybeSingle()
  if (!otp) return res.status(200).json({ status: 'ERROR', message: "That code doesn't match. Check it and try again." })
  if (new Date(otp.expires_at) < new Date()) return res.status(200).json({ status: 'ERROR', message: 'This code has expired - request a new one.' })
  await supabase.from('medical_scan_email_otps').update({ verified_at: new Date().toISOString() }).eq('id', otp.id)

  const token = crypto.randomUUID().replace(/-/g, '') + crypto.randomUUID().replace(/-/g, '')
  const expiresAt = new Date(Date.now() + SESSION_MINUTES * 60 * 1000).toISOString()
  await supabase.from('medical_scan_sessions').insert({ token, kind: 'institutional_email', verified_label: email, expires_at: expiresAt })

  return res.status(200).json({ status: 'OK', token, verifiedLabel: email, expiresAt })
}
