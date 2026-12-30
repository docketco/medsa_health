// pages/api/cron/contract_renewal_reminders.js
// ─────────────────────────────────────────────────────────────────────────────
// Daily. Per your call Dec 30: medical-scan institutions renew their own
// contract self-serve on /institution-portal (institution/account.js's
// sign_contract action), so unlike ClinicOps/insurers - which stay
// human-handled in person, just flagged via medsa-admin's nav badges -
// this one actually emails the institution, same external-recipient
// pattern as guardian_expiry_reminders.js. Re-sends at most once a week
// while still within 30 days of (or past) expiry, rather than once ever,
// so a missed email doesn't mean no second chance; sign_contract resets
// last_renewal_reminder_sent_at to null on every (re)signature, so a
// renewed contract always starts this cycle clean.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const WINDOW_DAYS = 30
const RESEND_AFTER_DAYS = 7

export default async function handler(req, res) {
  if (req.headers['authorization'] !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: 'Unauthorized' })
  }

  const cutoff = new Date(Date.now() + WINDOW_DAYS*24*60*60*1000).toISOString().slice(0,10)
  const { data: domains } = await supabase.from('contracted_scan_domains')
    .select('id, institution_name, contract_expiry_date, last_renewal_reminder_sent_at')
    .eq('active', true).eq('request_status', 'approved').not('contract_expiry_date', 'is', null).lte('contract_expiry_date', cutoff)
  if (!domains) return res.status(200).json({ status: 'OK', checked: 0, remindersSent: 0 })

  let remindersSent = 0
  for (const d of domains) {
    if (d.last_renewal_reminder_sent_at) {
      const daysSinceLast = Math.floor((Date.now() - new Date(d.last_renewal_reminder_sent_at)) / (1000*60*60*24))
      if (daysSinceLast < RESEND_AFTER_DAYS) continue
    }
    const { data: account } = await supabase.from('institution_accounts').select('login_identifier').eq('contracted_scan_domain_id', d.id).maybeSingle()
    if (!account?.login_identifier) continue

    const daysUntil = Math.ceil((new Date(d.contract_expiry_date) - new Date()) / (1000*60*60*24))
    const expiredAlready = daysUntil < 0
    await sendEmail({
      to: account.login_identifier,
      subject: expiredAlready ? `${d.institution_name}'s Medsa scan-access contract has expired` : `${d.institution_name}'s Medsa scan-access contract expires soon`,
      html: expiredAlready
        ? `<p>Your institution's scan-access contract with Medsa expired on ${d.contract_expiry_date}. Log in at the institution portal and re-sign to restore full use.</p>`
        : `<p>Your institution's scan-access contract with Medsa expires on ${d.contract_expiry_date} (in ${daysUntil} day${daysUntil===1?'':'s'}). Log in at the institution portal any time before or after that date to re-sign and extend it - no need to contact Medsa.</p>`,
    })
    await supabase.from('contracted_scan_domains').update({ last_renewal_reminder_sent_at: new Date().toISOString() }).eq('id', d.id)
    remindersSent++
  }

  return res.status(200).json({ status: 'OK', checked: domains.length, remindersSent })
}
