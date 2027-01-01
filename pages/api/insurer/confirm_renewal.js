// pages/api/insurer/confirm_renewal.js
// ─────────────────────────────────────────────────────────────────────────────
// Renewal's equivalent of mark_premium_received.js: the agent drafts the new
// contract, the patient signs it, the agent locks in the proposed renewal_date
// /premium (renewal_terms_confirmed_at) - and then, same as first issuance,
// it sits there until the insurer's own back-office confirms the renewal
// premium actually landed. That confirmation is the ONLY thing that flips a
// renewing policy's status from 'renewal_in_progress' back to 'active' -
// an agent clicking a button on their own renewal is exactly the conflict of
// interest the original policy-activation flow had, so it never reappears here.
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
  // - this used to let anyone confirm a renewal premium on any insurer's
  // policy, not just their own.
  const session = await verifyInsurerSession(supabase, { institutionId, sessionToken })
  if (!session.ok) return res.status(401).json({ status: 'ERROR', message: session.error })

  const { data: policy } = await supabase.from('agent_policies')
    .select('id, institution_id, status, plan_name, inquiry_id, contract_ready_at, patient_signed_at, renewal_terms_confirmed_at, renewal_underwriter_status, insurance_plans(renewal_requires_underwriter_review)')
    .eq('id', policyId).maybeSingle()
  if (!policy) return res.status(404).json({ status: 'ERROR', message: 'Policy not found.' })
  if (policy.institution_id !== institutionId) return res.status(403).json({ status: 'ERROR', message: "This isn't one of your company's policies." })
  if (policy.status !== 'renewal_in_progress') return res.status(400).json({ status: 'ERROR', message: 'This policy is not mid-renewal.' })
  if (!policy.patient_signed_at) return res.status(400).json({ status: 'ERROR', message: 'The patient has not signed the new contract yet.' })
  if (!policy.renewal_terms_confirmed_at) return res.status(400).json({ status: 'ERROR', message: "The agent hasn't sent the final renewal terms yet." })
  // Item 5, per your call: a plan that requires underwriter review on
  // renewal can't be confirmed until that review is actually approved -
  // same "can't skip a real step" reasoning as the partnership
  // checkpoints gating approve_insurer.js.
  if (policy.insurance_plans?.renewal_requires_underwriter_review && policy.renewal_underwriter_status !== 'approved') {
    return res.status(400).json({ status: 'ERROR', message: 'This plan requires underwriter review on renewal - not approved yet.' })
  }

  const nowIso = new Date().toISOString()
  // Same atomic conditional-update guard as every other decision in this app.
  const { data: updated } = await supabase.from('agent_policies').update({
    status: 'active', premium_paid_at: nowIso,
    premium_confirmed_by: confirmedByName.trim(), premium_payment_reference: paymentReference?.trim() || null,
    premium_proof_path: proofPath || null,
    patient_requested_renewal_at: null, contract_ready_at: null, patient_signed_at: null, renewal_terms_confirmed_at: null,
    renewal_reminder_sent_at: null, renewal_hard_warning_sent_at: null, // next cycle's reminders are for the NEW renewal_date, not stale flags from this one
  }).eq('id', policyId).eq('status', 'renewal_in_progress').select('id')
  if (!updated || updated.length === 0) return res.status(409).json({ status: 'ERROR', message: 'Someone else already confirmed this.' })

  await supabase.from('underwriting_audit_log').insert({
    policy_id: policyId, actor_type: 'insurer_staff', actor_name: confirmedByName.trim(), action: 'renewal_premium_confirmed',
    detail: paymentReference?.trim() ? `Payment reference: ${paymentReference.trim()}` : null,
  })

  if (policy.inquiry_id) {
    await supabase.from('inquiry_messages').insert({
      inquiry_id: policy.inquiry_id, sender_type: 'underwriter', sender_name: 'System',
      body: `✓ Renewal premium received - ${policy.plan_name} is active again.`,
      read_by_patient: false, read_by_agent: false,
    })
  }
  await pushPolicyToInsurer(supabase, policyId, 'renewal_confirmed').catch(()=>{})

  return res.status(200).json({ status: 'OK' })
}
