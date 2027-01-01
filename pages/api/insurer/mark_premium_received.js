// pages/api/insurer/mark_premium_received.js
// ─────────────────────────────────────────────────────────────────────────────
// The real fourth step in quote → underwriter → active, moved here per your
// call: an agent marking their OWN commission-earning policy "paid" was a
// real conflict of interest - this is now the insurer's own back-office
// confirming the money actually landed on their side, the only side that
// can really know that. Not the underwriter - underwriting is a risk
// decision, this is a finance/operations one, so it stays a separate action
// even when the same person happens to do both.
// A policy sits status='quote' with underwriter_status='approved'
// ("approved, awaiting payment") until this runs - this is the ONLY place
// status ever becomes 'active'. Requires a real name (who at the insurer
// confirmed it, for the audit trail) - never anonymous, same posture as
// every other decision this app logs.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { pushPolicyToInsurer } from '../../../lib/pushPolicyToInsurer'
import { verifyInsurerSession } from '../../../lib/portalSession'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { policyId, institutionId, confirmedByName, paymentReference, proofPath, sessionToken } = req.body || {}
  if (!policyId || !institutionId) return res.status(400).json({ status: 'ERROR', message: 'policyId and institutionId are required.' })
  if (!confirmedByName?.trim()) return res.status(400).json({ status: 'ERROR', message: "Enter who at your company confirmed this - it's kept on the audit record." })
  // Real fix from the security review: institutionId alone isn't a secret
  // - this used to let anyone mark any insurer's policy premium as
  // received (the only gate to a policy going active), not just their own.
  const session = await verifyInsurerSession(supabase, { institutionId, sessionToken })
  if (!session.ok) return res.status(401).json({ status: 'ERROR', message: session.error })

  const { data: policy } = await supabase.from('agent_policies')
    .select('id, institution_id, underwriter_status, status, plan_name, inquiry_id').eq('id', policyId).maybeSingle()
  if (!policy) return res.status(404).json({ status: 'ERROR', message: 'Policy not found.' })
  if (policy.institution_id !== institutionId) return res.status(403).json({ status: 'ERROR', message: "This isn't one of your company's policies." })
  if (policy.underwriter_status !== 'approved') return res.status(400).json({ status: 'ERROR', message: 'This policy needs underwriter approval before premium can be confirmed.' })
  if (policy.status === 'active') return res.status(400).json({ status: 'ERROR', message: 'Already active.' })

  const nowIso = new Date().toISOString()
  // Atomic conditional update, same guard every decision in this app uses -
  // two people confirming the same policy within the same second can't
  // both "win".
  const { data: updated } = await supabase.from('agent_policies').update({
    status: 'active', premium_paid_at: nowIso,
    premium_confirmed_by: confirmedByName.trim(), premium_payment_reference: paymentReference?.trim() || null,
    premium_proof_path: proofPath || null,
  }).eq('id', policyId).eq('status', 'quote').select('id')
  if (!updated || updated.length === 0) return res.status(409).json({ status: 'ERROR', message: 'Someone else already confirmed this.' })

  await supabase.from('underwriting_audit_log').insert({
    policy_id: policyId, actor_type: 'insurer_staff', actor_name: confirmedByName.trim(), action: 'premium_confirmed',
    detail: paymentReference?.trim() ? `Payment reference: ${paymentReference.trim()}` : null,
  })

  if (policy.inquiry_id) {
    await supabase.from('inquiry_messages').insert({
      inquiry_id: policy.inquiry_id, sender_type: 'underwriter', sender_name: 'System',
      body: `✓ Premium received - your policy for ${policy.plan_name} is now active.`,
      read_by_patient: false, read_by_agent: false,
    })
  }
  await pushPolicyToInsurer(supabase, policyId, 'payment_confirmed').catch(()=>{})

  return res.status(200).json({ status: 'OK' })
}
