// pages/api/admin/confirm_annual_payment.js
// ─────────────────────────────────────────────────────────────────────────────
// Real invoice after payment is confirmed, per your call - "Mark bank
// transfer received"/"Advance another year" used to be a single client-side
// supabase.from(...).update() with no document, no email, and no history
// of any of it. Now requires the uploaded invoice/receipt (same
// partner-contracts bucket every other partner doc already uses), emails
// it as an attachment (downloadable right there) to the insurer's contact,
// and logs every confirmation in insurer_payment_history - the log this
// round's other one-time "payment terms confirmed" checkpoint also writes
// to, so both kinds of payment event show up in one real history.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ status: 'ERROR', message: 'POST only' })
  const { companyId, docPath, note } = req.body || {}
  if (!companyId) return res.status(400).json({ status: 'ERROR', message: 'companyId is required.' })
  if (!docPath) return res.status(400).json({ status: 'ERROR', message: 'Upload the invoice/receipt before confirming.' })

  const { data: company } = await supabase.from('insurance_companies')
    .select('id, name, contact_name, contact_email, platform_fee_hkd_annual').eq('id', companyId).maybeSingle()
  if (!company) return res.status(404).json({ status: 'ERROR', message: 'Company not found.' })

  // Same "now + 1 year" logic the old client-side write used - kept
  // unchanged, just moved server-side so it can sit in the same
  // request as the email/history below.
  const until = new Date(); until.setFullYear(until.getFullYear() + 1)
  const { error } = await supabase.from('insurance_companies').update({
    platform_fee_status: 'active', subscription_payment_method: 'bank', platform_fee_paid_through: until.toISOString(),
  }).eq('id', companyId)
  if (error) return res.status(500).json({ status: 'ERROR', message: error.message })

  let emailResult = { sent: false, reason: 'No contact email on file.' }
  if (company.contact_email) {
    const { data: fileData } = await supabase.storage.from('partner-contracts').download(docPath)
    const attachments = fileData ? [{ filename: docPath.split('/').pop(), content: Buffer.from(await fileData.arrayBuffer()).toString('base64') }] : []
    emailResult = await sendEmail({
      to: company.contact_email,
      subject: `Medsa Health - payment confirmed for ${company.name}`,
      html: `<p>Hi ${company.contact_name || 'there'},</p><p>This confirms Medsa has received this year's platform fee payment for ${company.name}, paid through ${until.toLocaleDateString('en-HK')}. The invoice/receipt is attached.</p>${note ? `<p>Note: ${note}</p>` : ''}`,
      attachments,
    })
  }

  await supabase.from('insurer_payment_history').insert({
    company_id: companyId, payment_type: 'annual_platform_fee', amount_hkd: company.platform_fee_hkd_annual,
    note: note || null, invoice_doc_url: docPath, period_paid_through: until.toISOString(),
    confirmed_by: 'Medsa admin', emailed: !!emailResult.sent,
  })

  return res.status(200).json({ status: 'OK', emailSent: emailResult.sent, emailReason: emailResult.reason })
}
