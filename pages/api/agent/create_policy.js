// pages/api/agent/create_policy.js
// ─────────────────────────────────────────────────────────────────────────────
// team_plan_authorizations enforcement REMOVED, per your call - the
// sales-team/branch feature it belongs to (TeamsAndAgents on the
// insurer-portal side, TeamLeadScreen on the agent side) is already fully
// shelved from both UIs, which left this as an orphaned restriction: old
// test rows (from before the shelve) could still block a real policy
// save with a confusing "your team isn't authorized" error, with no
// screen left anywhere for anyone to see, manage, or lift that
// restriction. Enforcing a gate nobody can administer any more isn't
// safer, it's just stuck. team_plan_authorizations itself stays real
// (frozen, not dropped) in case sales teams come back as a real feature
// later - this endpoint just stops reading it.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { pushPolicyToInsurer } from '../../../lib/pushPolicyToInsurer'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const {
    agentId, patientId, patientName, lineItems, bundleDiscountHkd, discountProofPath,
    policyNumber, startDate, renewalDate, inquiryId,
    brokerCommissionHkd, referralFeeHkd, paymentFrequency, healthDeclarationAcknowledged,
    // Real gap: nothing in this form ever collected the client's payment
    // details the insurer actually needs to set up premium collection
    // (direct debit, etc.) - per your call, Medsa stores this the way an
    // agent would keep a copy of a signed contract on file: for the
    // record and to relay to the insurer, never read or acted on by
    // Medsa's own matching/billing logic anywhere.
    payerBankName, payerAccountNumber, payerAccountHolderName,
    // Real gap: "type the name in manually" was the only field offered
    // for a client who isn't a Medsa patient - a real application
    // always collects more than a name. Optional, only used when there's
    // no real patientId to read these from instead.
    manualPatientPhone, manualPatientEmail, manualPatientHkid, manualPatientDob,
    // Financial Needs Analysis, per your call - a real documented step
    // ("if there's an official form it would be more useful" than a
    // reminder), the agent's own professional responsibility: why THIS
    // coverage fits THIS client's actual situation, not just whichever
    // plan paid the best commission. Required server-side, same as the
    // health declaration above - never trusted as "the UI already made
    // them fill it in."
    fnaIncomeBracket, fnaDependentsSupported, fnaExistingCoverage, fnaFinancialGoals, fnaNotes,
  } = req.body || {}

  if (!agentId) return res.status(400).json({ status: 'ERROR', message: 'agentId is required.' })
  if (!fnaIncomeBracket || fnaDependentsSupported == null || !fnaExistingCoverage?.trim() || !fnaFinancialGoals?.trim()) {
    return res.status(400).json({ status: 'ERROR', message: 'Complete the Financial Needs Analysis (income bracket, dependents, existing coverage, and goals) before submitting.' })
  }
  if (!Array.isArray(lineItems) || lineItems.length === 0) {
    return res.status(400).json({ status: 'ERROR', message: 'Add at least one real plan first - from your basket or by searching.' })
  }
  // Real gap found live-testing: an agent could pick 'active' on the
  // client and skip underwriting entirely - there was never a real gate,
  // only a UI toggle. Per your call: every policy an agent writes now
  // goes to the underwriter the moment it's submitted, no separate
  // button, and 'active' only ever happens from the underwriter's own
  // approval (pages/api/underwriter/decide.js) - so status is never
  // trusted from the client, it's always 'quote' here regardless of what
  // (if anything) the client still sends.
  if (!healthDeclarationAcknowledged) {
    return res.status(400).json({ status: 'ERROR', message: 'Review and accept the health declaration with the patient before submitting.' })
  }

  const { data: agent } = await supabase.from('agents').select('id, team_id').eq('id', agentId).maybeSingle()
  if (!agent) return res.status(404).json({ status: 'ERROR', message: 'Agent not found.' })

  const planIds = [...new Set(lineItems.map(l => l.planId).filter(Boolean))]
  if (planIds.length !== lineItems.length) {
    return res.status(400).json({ status: 'ERROR', message: 'Every line item needs a real plan_id - nothing here can be typed into existence.' })
  }

  // Real gap: a discount used to only ever exist on the policy_bundles
  // wrapper, which only gets created for 2+ plans - a real discount
  // (loyalty, first-year promo, a one-off negotiated figure) can apply
  // to a single plan too. agent_policies now has its own discount_hkd;
  // split proportionally by each line's share of the package total so
  // the sum still nets out to the real discounted total, correct for
  // both the single-plan case (gets the whole thing) and a bundle.
  const packageTotal = lineItems.reduce((s, l) => s + (l.premium || 0), 0)
  const discountByLineItem = lineItems.map(li =>
    packageTotal > 0 ? Math.round(((bundleDiscountHkd || 0) * (li.premium || 0) / packageTotal) * 100) / 100 : 0
  )

  try {
    let bundleId = null
    if (lineItems.length > 1) {
      const { data: bundle, error: bErr } = await supabase.from('policy_bundles').insert({
        agent_id: agentId, patient_id: patientId || null, patient_name: patientName,
        discount_hkd: bundleDiscountHkd || 0, notes: null,
      }).select().maybeSingle()
      if (bErr) throw bErr
      bundleId = bundle.id
    }

    const createdPolicyIds = []
    for (const [idx, li] of lineItems.entries()) {
      const { data: pol, error: pErr } = await supabase.from('agent_policies').insert({
        agent_id: agentId, institution_id: li.institutionId, patient_id: patientId || null,
        patient_name: patientName, plan_name: li.planName, plan_id: li.planId,
        policy_number: policyNumber || null, status: 'quote', premium: li.premium, deductible_hkd: li.deductibleHkd,
        discount_hkd: discountByLineItem[idx] || null,
        // Real request: a disability (or any other) discount needs real
        // backing proof on file - the same file is attached to every
        // line item in a bundle, since the discount itself was one
        // negotiated figure before being split proportionally above.
        discount_proof_path: discountProofPath || null,
        start_date: startDate || null, renewal_date: renewalDate || null, bundle_id: bundleId,
        inquiry_id: inquiryId || null,
        broker_commission_hkd: inquiryId && brokerCommissionHkd != null ? brokerCommissionHkd : null,
        referral_fee_hkd: inquiryId && referralFeeHkd != null ? referralFeeHkd : null,
        // Per line item now, per your call - each plan in a bundle can
        // have its own ward-class pricing, see NewPolicyScreen's own
        // header comment on builderWardClass for the real bug this
        // closes (ward class used to be picked here with zero effect on
        // the premium actually charged).
        ward_class: li.wardClass || null, payment_frequency: paymentFrequency,
        health_declaration_acknowledged_at: new Date().toISOString(),
        // Submitted the moment it's written - underwriter_status itself
        // defaults to 'pending' at the database level already; this is
        // the timestamp the underwriter-portal queue and PoliciesScreen
        // both read to know there's nothing left for the agent to do.
        underwriter_submitted_at: new Date().toISOString(),
        payer_bank_name: payerBankName || null, payer_account_number: payerAccountNumber || null,
        payer_account_holder_name: payerAccountHolderName || null,
        manual_patient_phone: patientId ? null : (manualPatientPhone || null),
        manual_patient_email: patientId ? null : (manualPatientEmail || null),
        manual_patient_hkid: patientId ? null : (manualPatientHkid || null),
        manual_patient_dob: patientId ? null : (manualPatientDob || null),
        fna_income_bracket: fnaIncomeBracket, fna_dependents_supported: fnaDependentsSupported,
        fna_existing_coverage: fnaExistingCoverage.trim(), fna_financial_goals: fnaFinancialGoals.trim(),
        fna_notes: fnaNotes?.trim() || null, fna_completed_at: new Date().toISOString(),
      }).select().maybeSingle()
      if (pErr) throw pErr
      createdPolicyIds.push(pol.id)
      if (li.riderIds?.length > 0) {
        await supabase.from('agent_policy_riders').insert(li.riderIds.map(riderId => ({ policy_id: pol.id, rider_id: riderId })))
      }
      // Automated per your call - submission to the underwriter (above)
      // and the push to the insurer's own system are two different real
      // recipients, so both happen the moment this is saved instead of
      // the agent having to remember a separate "Push to insurer" tap.
      // Silently no-ops for a test insurer with no webhook configured -
      // that's expected, not a reason to fail a real policy save.
      await pushPolicyToInsurer(supabase, pol.id, 'new_policy').catch(()=>{})
    }
    // Real bug found live-testing: converting a claimed inquiry into a
    // policy never marked the SOURCE plan_inquiries row as 'converted' -
    // the self-serve auto-purchase path already does this
    // (lib/completeAutoPurchase.js), this path just never had the
    // equivalent line. Left at 'new' forever, it stayed "the open,
    // non-converted inquiry" that match_plan_suitability.js's own dedup-
    // in-place lookup (.neq('status','converted')) would find and AMEND
    // if the same patient ever re-declared against the same plan again -
    // silently rewriting the source record behind an already-issued,
    // possibly-already-active real policy. Status flips to 'converted'
    // here now; this is cosmetic for the agent's own claimed-inquiries
    // card (which already reads the real outcome from agent_policies via
    // convertedInquiryIds, not from this status) but closes the real data
    // gap underneath it.
    if (inquiryId) await supabase.from('plan_inquiries').update({ status: 'converted' }).eq('id', inquiryId)
    return res.status(200).json({ status: 'OK', policyIds: createdPolicyIds, bundleId })
  } catch (e) {
    return res.status(500).json({ status: 'ERROR', message: e.message })
  }
}
