// pages/api/public/bump_partner_feed.js
// Deliberately narrow: due-date countdown, how many weeks along, and
// whether the baby has arrived - the "follow along" experience, never the
// patient's clinical data (BP/glucose/EPDS/OBGYN notes/documents). See
// create_bump_partner_invite.js for why.
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { token } = req.body || {}
  if (!token) return res.status(400).json({ status: 'ERROR', message: 'Missing token.' })

  const { data: link } = await supabase.from('bump_partner_links')
    .select('id, status, partner_name, bump_subscription_id, patients(full_name)')
    .eq('session_token', token).maybeSingle()
  if (!link || link.status !== 'active') return res.status(401).json({ status: 'ERROR', message: 'This link has been revoked or is no longer valid.' })

  const { data: sub } = await supabase.from('bump_subscriptions')
    .select('predicted_due_date, started_at, child_dob, child_full_name, is_twin_pregnancy, gestational_weeks_at_signup')
    .eq('id', link.bump_subscription_id).maybeSingle()
  if (!sub) return res.status(404).json({ status: 'ERROR', message: 'Could not find this pregnancy.' })

  const { count: kickSessionCount } = await supabase.from('bump_kick_logs').select('id', { count: 'exact', head: true }).eq('bump_subscription_id', link.bump_subscription_id)

  const weeksUntilDue = sub.predicted_due_date ? Math.ceil((new Date(sub.predicted_due_date) - new Date()) / (7*24*60*60*1000)) : null
  const gestationalWeek = weeksUntilDue != null ? Math.max(0, 40 - weeksUntilDue) : null

  return res.status(200).json({
    status: 'OK',
    patientFirstName: (link.patients?.full_name || '').split(' ')[0] || 'Your partner',
    predictedDueDate: sub.predicted_due_date, gestationalWeek,
    isTwinPregnancy: sub.is_twin_pregnancy, born: !!sub.child_dob,
    childDob: sub.child_dob, childFullName: sub.child_full_name,
    kickSessionCount: kickSessionCount || 0,
  })
}
