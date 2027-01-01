// pages/api/patient/complete_auto_purchase.js
// ─────────────────────────────────────────────────────────────────────────────
// Finishes the fully-automated "quote immediately" path. Two ways this can
// go, decided per-insurer (insurance_companies.self_serve_checkout_enabled):
//
// 1. Default (no Stripe involvement): the policy is held immediately and
//    the insurer bills the patient directly, off-platform - same as
//    buying straight from the insurer's own site. Real HK insurers bill
//    premiums directly to the patient, never through a broker, and Medsa
//    isn't in the business of collecting insurance premiums or holding
//    client money.
// 2. Self-serve checkout (an insurer that has connected their own Stripe
//    account, Bowtie-style): redirects the patient to a real Stripe
//    Checkout session that pays the INSURER's connected account directly
//    (Connect transfer_data.destination, zero application fee) - Medsa
//    still never touches the premium. The policy itself is only created
//    once Stripe confirms payment, via the webhook.
//
// Either way, Medsa's own revenue is the flat, contracted annual platform
// fee (insurance_companies.subscription_fee_hkd_monthly - a real annual
// fee now, not a Stripe subscription), not a per-policy fee - that model
// (referral-fee-shaped, billed per case) is
// exactly what invites being treated as unlicensed insurance intermediary
// activity, which is why it was replaced.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import Stripe from 'stripe'
import { createAutoPurchasePolicy } from '../../../lib/completeAutoPurchase'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { inquiryId, patientId, planId, wardClass, paymentFrequency, healthDeclarationAcknowledged } = req.body || {}
  if (!healthDeclarationAcknowledged) return res.status(400).json({ status: 'ERROR', message: 'The health declaration must be acknowledged before a policy can be issued.' })

  const { data: inquiry } = await supabase.from('plan_inquiries').select('id, plan_id').eq('id', inquiryId).eq('patient_id', patientId).eq('plan_id', planId).maybeSingle()
  if (!inquiry) return res.status(404).json({ status: 'ERROR', message: 'Inquiry not found.' })
  // Self-serve checkout is a per-PLAN choice (an insurer might want it
  // for some plans and not others) that can only ever actually run while
  // the company's own Connect account can take a charge - both have to
  // be true.
  const { data: plan } = await supabase.from('insurance_plans').select('company_name, plan_name, self_serve_checkout_enabled').eq('id', planId).maybeSingle()
  const { data: company } = plan
    ? await supabase.from('insurance_companies').select('id, name, stripe_connect_status, stripe_connect_account_id').eq('name', plan.company_name).maybeSingle()
    : { data: null }

  const selfServeReady = plan?.self_serve_checkout_enabled && company?.stripe_connect_status === 'active' && company.stripe_connect_account_id && process.env.STRIPE_SECRET_KEY

  if (selfServeReady) {
    // Recompute the same way the direct path would, purely to quote the
    // patient the real premium on the Checkout page - the policy itself
    // isn't created until the webhook confirms payment.
    const { matchPlanSuitability } = await import('../../../lib/planSuitabilityMatch')
    const { data: fullPlan } = await supabase.from('insurance_plans').select('id, plan_name, company_name, insurance_plan_pricing_tiers(*)').eq('id', planId).maybeSingle()
    const { data: fullInquiry } = await supabase.from('plan_inquiries').select('declared_conditions').eq('id', inquiryId).maybeSingle()
    const { data: patient } = await supabase.from('patients').select('date_of_birth').eq('id', patientId).maybeSingle()
    const age = patient?.date_of_birth ? Math.floor((Date.now() - new Date(patient.date_of_birth).getTime()) / (365.25 * 24 * 3600 * 1000)) : null
    const { quotedPremium } = matchPlanSuitability({ plan: fullPlan, patientAge: age, conditions: fullInquiry?.declared_conditions || [], wardClass })
    // Real bug found live-testing: this charged the raw monthly-quoted
    // figure no matter what payment frequency the patient picked - an
    // "Annually" choice still only ever collected one month's worth for
    // a full year of coverage. quotedPremium is always the per-month
    // rate (see planSuitabilityMatch.js / the pricing tier it reads),
    // so the real amount due for an annual term is 12x that.
    const freq = paymentFrequency || 'monthly'
    const amountDue = freq === 'annual' ? quotedPremium * 12 : quotedPremium

    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://medsa.health'
    const metadata = {
      // Namespaced auto_purchase_* keys - the webhook's sponsor-plan
      // branch already reads a bare "plan_id" key for a different
      // purpose (marking a plan sponsored), so reusing that name here
      // would make this checkout get misread as a sponsorship payment.
      auto_purchase_inquiry_id: inquiryId, auto_purchase_patient_id: patientId, auto_purchase_plan_id: planId,
      auto_purchase_ward_class: wardClass || '', auto_purchase_payment_frequency: freq,
      // Read back verbatim by the webhook/verify-on-return path rather
      // than recomputed independently there - the amount actually
      // charged should never drift from what Stripe's own session says.
      auto_purchase_amount_due_hkd: String(amountDue),
    }
    // Real gap found live-testing: "monthly" used to run through this
    // same one-time mode:'payment' branch - a single charge for one
    // month's premium, then the policy held a full YEAR of coverage with
    // no further charge ever collected. A monthly-frequency policy is a
    // real recurring obligation (same as a direct-debit premium at any
    // real insurer), so it needs a real Stripe Subscription, not a
    // one-time payment - Stripe's own card-decline retry schedule plus
    // the webhook handlers below (invoice.payment_failed,
    // customer.subscription.updated/deleted) are what actually enforce
    // that payment keeps happening, same as the rest of this app never
    // trusts the client for anything money-related.
    const session = freq === 'monthly'
      ? await stripe.checkout.sessions.create({
          mode: 'subscription',
          payment_method_types: ['card'],
          line_items: [{
            price_data: {
              currency: 'hkd',
              product_data: { name: `${plan.plan_name} - ${company.name} (monthly premium)` },
              unit_amount: Math.round(amountDue * 100),
              recurring: { interval: 'month' },
            },
            quantity: 1,
          }],
          subscription_data: {
            transfer_data: { destination: company.stripe_connect_account_id },
            // Subscription-lifecycle events (invoice.payment_failed,
            // customer.subscription.updated/deleted) carry the
            // subscription object itself, never the checkout session -
            // this metadata is what lets the webhook find the right
            // policy from those events, not just from checkout.session.completed.
            metadata,
          },
          success_url: `${siteUrl}/patient?auto_purchase=1&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${siteUrl}/patient?auto_purchase_cancelled=1`,
          metadata,
        })
      : await stripe.checkout.sessions.create({
          mode: 'payment',
          payment_method_types: ['card'],
          line_items: [{
            price_data: {
              currency: 'hkd',
              product_data: { name: `${plan.plan_name} - ${company.name} (annual premium)` },
              unit_amount: Math.round(amountDue * 100),
            },
            quantity: 1,
          }],
          payment_intent_data: {
            transfer_data: { destination: company.stripe_connect_account_id },
            application_fee_amount: 0,
          },
          // Real bug found live-testing: this was the one checkout
          // session in the app that never passed {CHECKOUT_SESSION_ID}
          // back - every other Stripe flow here (subscription,
          // sponsorship, video consult) already needed it for its own
          // verify-on-return fallback, since the webhook is confirmed
          // not firing in this environment.
          success_url: `${siteUrl}/patient?auto_purchase=1&session_id={CHECKOUT_SESSION_ID}`,
          cancel_url: `${siteUrl}/patient?auto_purchase_cancelled=1`,
          metadata,
        })
    return res.status(200).json({ status: 'REDIRECT', checkoutUrl: session.url })
  }

  const result = await createAutoPurchasePolicy(supabase, { inquiryId, patientId, planId, wardClass, paymentFrequency })
  if (result.status === 'ERROR') return res.status(400).json(result)
  return res.status(200).json(result)
}
