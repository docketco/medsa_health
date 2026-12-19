// pages/api/patient/revoke_bump_partner.js
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { linkId, patientId } = req.body || {}
  if (!linkId || !patientId) return res.status(400).json({ status: 'ERROR', message: 'Missing linkId or patientId.' })

  const { data: link } = await supabase.from('bump_partner_links').select('id, patient_id').eq('id', linkId).maybeSingle()
  if (!link || link.patient_id !== patientId) return res.status(403).json({ status: 'ERROR', message: "This isn't your partner link." })

  // Clearing session_token kills any session already in progress on the
  // partner's device the next time their feed poll hits - revoking isn't
  // just hiding the row from the patient's own list.
  await supabase.from('bump_partner_links').update({ status: 'revoked', revoked_at: new Date().toISOString(), session_token: null }).eq('id', linkId)
  return res.status(200).json({ status: 'OK' })
}
