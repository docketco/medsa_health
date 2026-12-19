// pages/api/patient/create_bump_partner_invite.js
// ─────────────────────────────────────────────────────────────────────────────
// The real gap versus Flo/Ovia, found live-testing: Bump had no way for a
// partner to follow along at all. Deliberately light-touch - a partner's
// link only ever shows the due-date countdown and weekly size comparison
// (see pages/api/public/bump_partner_feed.js), never the clinical data
// (BP/glucose/EPDS/OBGYN notes/documents) the patient herself sees. That's
// the patient's own sensitive health data; "follow along" doesn't need it
// to deliver the actual engagement hook these apps are known for.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { bumpSubscriptionId, patientId } = req.body || {}
  if (!bumpSubscriptionId || !patientId) return res.status(400).json({ status: 'ERROR', message: 'Missing bumpSubscriptionId or patientId.' })

  const { data: sub } = await supabase.from('bump_subscriptions').select('id, patient_id').eq('id', bumpSubscriptionId).maybeSingle()
  if (!sub || sub.patient_id !== patientId) return res.status(403).json({ status: 'ERROR', message: "This isn't your Bump subscription." })

  const inviteCode = crypto.randomBytes(4).toString('hex').toUpperCase()
  const { data: link, error: insErr } = await supabase.from('bump_partner_links').insert({
    bump_subscription_id: bumpSubscriptionId, patient_id: patientId, invite_code: inviteCode, status: 'pending',
  }).select('id, invite_code').maybeSingle()
  if (insErr) return res.status(500).json({ status: 'ERROR', message: 'Could not create an invite - try again.' })

  return res.status(200).json({ status: 'OK', linkId: link.id, inviteCode: link.invite_code })
}
