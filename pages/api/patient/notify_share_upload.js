import { createClient } from '@supabase/supabase-js'
import { sendPushToSubscriptions } from '../../../lib/webpush'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Fired (best-effort, not awaited by the clinic's own upload flow) right
// after /share's completeUpload() writes the external_share_requests row -
// VAPID_PRIVATE_KEY has to stay server-side, so the browser that did the
// upload can't send the push itself. Never a reason to fail the upload:
// no subscriptions, or push not configured yet, is a silent no-op.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { patientId, clinicName } = req.body
  if (!patientId) return res.status(400).json({ status: 'ERROR', message: 'patientId is required.' })

  const { data: subs } = await supabase.from('push_subscriptions').select('*').eq('patient_id', patientId)
  const { sent, gone } = await sendPushToSubscriptions(subs || [], {
    title: clinicName ? `${clinicName} sent a new file` : 'A clinic sent a new file',
    body: 'Now under Uploads in your records.',
    url: '/patient',
  })
  if (gone.length) await supabase.from('push_subscriptions').delete().in('id', gone)
  return res.status(200).json({ status: 'OK', sent })
}
