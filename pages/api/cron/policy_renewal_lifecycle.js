// pages/api/cron/policy_renewal_lifecycle.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily. The renewal flow itself (agent starts prep → uploads contract →
// patient signs → agent locks in terms → insurer confirms the premium, see
// RenewPolicyModal in AgentApp.jsx and pages/api/insurer/confirm_renewal.js)
// only ever moves forward when a human taps something. Nothing else in this
// app was watching renewal_date itself, so a policy nobody touched would
// just sit there past its own renewal date forever, still "active" - a
// patient with coverage that quietly expired and nobody told. Two jobs:
//
// 1. Nudge the agent once a renewal is within 30 days and nobody has
//    started it yet (reuses the same inquiry_messages thread the patient
//    and agent already read each other's notices in, so this shows up in
//    the same place everything else does - no new notification surface).
// 2. Lapse a policy that blew straight through its renewal_date without
//    ever finishing - either nobody started the renewal at all, or it
//    started but never reached "insurer confirmed" in time. A 30-day grace
//    period after renewal_date before this fires, so a renewal that's
//    mid-flight (contract out, waiting on a signature) isn't cut off for
//    being a few days later than the calendar date - only one that's
//    genuinely gone stale.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const REMINDER_WINDOW_DAYS = 30
const LAPSE_GRACE_DAYS = 30

function daysBetween(fromISODate, toISODate) {
  return Math.ceil((new Date(toISODate) - new Date(fromISODate)) / (1000*60*60*24))
}

export default async function handler(req, res) {
  if (req.headers['authorization'] !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  const today = new Date().toISOString().slice(0,10)

  const { data: policies } = await supabase.from('agent_policies')
    .select('id, status, renewal_date, inquiry_id, renewal_reminder_sent_at, patient_name, plan_name')
    .in('status', ['active', 'renewal_in_progress']).not('renewal_date', 'is', null)
  if (!policies) return res.status(200).json({ status: 'OK', checked: 0 })

  let remindersSent = 0, lapsed = 0

  for (const p of policies) {
    const daysUntil = daysBetween(today, p.renewal_date)

    if (p.status === 'active' && daysUntil <= REMINDER_WINDOW_DAYS && daysUntil >= 0 && !p.renewal_reminder_sent_at) {
      if (p.inquiry_id) {
        await supabase.from('inquiry_messages').insert({
          inquiry_id: p.inquiry_id, sender_type: 'underwriter', sender_name: 'System',
          body: `⏰ ${p.patient_name}'s ${p.plan_name} renews in ${daysUntil} day${daysUntil===1?'':'s'} - start the renewal when ready.`,
          read_by_patient: true, read_by_agent: false,
        })
      }
      await supabase.from('agent_policies').update({ renewal_reminder_sent_at: new Date().toISOString() }).eq('id', p.id)
      remindersSent++
      continue
    }

    // Past renewal_date by more than the grace period and still not
    // sitting on a confirmed renewal - whatever stage it's stuck at
    // (never started, or started but stalled), it's lapsed now.
    if (daysUntil < -LAPSE_GRACE_DAYS) {
      const { data: updated } = await supabase.from('agent_policies').update({
        status: 'lapsed', lapsed_at: new Date().toISOString(),
      }).eq('id', p.id).in('status', ['active', 'renewal_in_progress']).select('id')
      if (updated && updated.length > 0) {
        if (p.inquiry_id) {
          await supabase.from('inquiry_messages').insert({
            inquiry_id: p.inquiry_id, sender_type: 'underwriter', sender_name: 'System',
            body: `${p.patient_name}'s ${p.plan_name} has lapsed - its renewal date passed ${LAPSE_GRACE_DAYS}+ days ago without being completed.`,
            read_by_patient: false, read_by_agent: false,
          })
        }
        lapsed++
      }
    }
  }

  return res.status(200).json({ status: 'OK', checked: policies.length, remindersSent, lapsed })
}
