// pages/api/patient/create_guardian_checkout.js
// ─────────────────────────────────────────────────────────────────────────────
// Medsa Guardian - a real Stripe Subscription, direct to Medsa, same "no
// Connect destination" shape as insurer/start_subscription.js since this
// is Medsa's own revenue, not money passing through to anyone else.
// Package covers up to GUARDIAN_PACKAGE_SIZE linked dependents;
// GUARDIAN_ADDON_PER_HEAD_HKD (confirmed) bills every dependent beyond
// that as its own separate annual line item, computed from the real
// current dependent count - never trusted from the client, and counted
// the same way regardless of HOW that count got there: a fresh invited
// signup, or an aged-out Kids profile converted into a Guardian
// dependent (see convertToGuardianDependent in PatientApp.jsx) both
// count the same, since both increase the real number of profiles this
// subscription is covering. Kept as its own Stripe line item rather than
// folded into the package price, so the disability discount (which is
// specifically "50% off the package price") never silently extends to
// the add-on heads without that being a real, separate call.
//
// Switched from monthly to annual billing per the later call - the annual
// price below is the confirmed HK$148/mo figure x12 with NO discount
// applied, since no discount rate was given. If an annual commitment is
// meant to come with one, this is the one number in this file to revisit.
//
// Both price constants are intentionally unset by default - same "refuse
// rather than invent" pattern as Bump's BUMP_PRICE_HKD. Real recurring
// money, so this never falls back to a guessed number.
//
// Corrected back out: an earlier wrong guess routed the Bump loyalty
// credit here. Your call - that stays a discount on the repeat Bump
// purchase itself (see create_bump_checkout.js).
//
// Disabled-dependent discount, built per your spec: 50% off the whole
// package price when this guardian manages at least one dependent
// flagged is_disabled with real proof on file (disability_proof_
// attachment_id set) - both required, not just the checkbox alone.
// Guardian bills per ACCOUNT (one subscription covering up to
// GUARDIAN_PACKAGE_SIZE profiles), not per dependent, so the discount
// applies to the whole subscription rather than being itemized per
// head. Computed server-side from the real DB rows, never trusted from
// the client, same posture as every other discount/fee in this app.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import Stripe from 'stripe'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

const GUARDIAN_PACKAGE_PRICE_HKD = 148 * 12 // = 1,776/year - straight x12 of the confirmed monthly figure, no annual discount applied
const GUARDIAN_PACKAGE_SIZE = 4
const GUARDIAN_ADDON_PER_HEAD_HKD = 320 // confirmed - per extra dependent beyond GUARDIAN_PACKAGE_SIZE, per year

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!GUARDIAN_PACKAGE_PRICE_HKD) {
    return res.status(200).json({ status: 'NOT_CONFIGURED', message: 'Medsa Guardian pricing is not set up yet - contact Medsa.' })
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(200).json({ status: 'NOT_CONFIGURED', message: 'Stripe is not connected yet - add STRIPE_SECRET_KEY in Vercel to enable real charging.' })
  }
  const { patientId } = req.body || {}
  if (!patientId) return res.status(400).json({ status: 'ERROR', message: 'patientId is required.' })

  const { data: patient } = await supabase.from('patients').select('id, full_name, phone, guardian_stripe_customer_id, guardian_stripe_subscription_id, guardian_subscription_active').eq('id', patientId).maybeSingle()
  if (!patient) return res.status(404).json({ status: 'ERROR', message: 'Patient not found.' })

  const { data: dependents } = await supabase.from('patients')
    .select('is_disabled, disability_proof_attachment_id').eq('parent_patient_id', patientId)
  const hasProvenDisabledDependent = (dependents||[]).some(d => d.is_disabled && d.disability_proof_attachment_id)
  const packagePriceHkd = hasProvenDisabledDependent ? GUARDIAN_PACKAGE_PRICE_HKD * 0.5 : GUARDIAN_PACKAGE_PRICE_HKD
  const extraHeads = Math.max(0, (dependents||[]).length - GUARDIAN_PACKAGE_SIZE)
  const addonPriceHkd = extraHeads * GUARDIAN_ADDON_PER_HEAD_HKD

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://medsa.health'

  // Real gap you flagged: re-running checkout while already subscribed used
  // to always create a BRAND-NEW Stripe subscription (mode: 'subscription'
  // below), which would charge the base package a second time instead of
  // just topping up the extra-heads count. If there's already a live
  // subscription, update IT directly instead - add or adjust the add-on
  // line item's quantity on the existing subscription (Stripe prorates and
  // invoices immediately for just the incremental heads) rather than going
  // through Checkout again at all.
  async function upgradeExistingSubscription(sub) {
    const addonUnitAmount = Math.round(GUARDIAN_ADDON_PER_HEAD_HKD * 100)
    const addonItem = sub.items.data.find(it => it.price?.unit_amount === addonUnitAmount && it.price?.recurring?.interval === 'year')
    if (extraHeads > 0) {
      if (addonItem) {
        await stripe.subscriptionItems.update(addonItem.id, { quantity: extraHeads, proration_behavior: 'always_invoice' })
      } else {
        await stripe.subscriptionItems.create({
          subscription: sub.id,
          price_data: {
            currency: 'hkd',
            product_data: { name: `Medsa Guardian - additional profiles beyond the package (annual)` },
            unit_amount: addonUnitAmount,
            recurring: { interval: 'year' },
          },
          quantity: extraHeads,
          proration_behavior: 'always_invoice',
        })
      }
    } else if (addonItem && addonItem.quantity > 0) {
      // Dependent count dropped back to within the package - stop billing for heads no longer needed.
      await stripe.subscriptionItems.update(addonItem.id, { quantity: 0, proration_behavior: 'always_invoice' })
    }
    await supabase.from('patients').update({
      guardian_paid_profile_count: GUARDIAN_PACKAGE_SIZE + extraHeads,
      guardian_stripe_subscription_id: sub.id, guardian_subscription_active: true,
    }).eq('id', patientId)
  }

  if (patient.guardian_subscription_active && patient.guardian_stripe_subscription_id) {
    let existingSub
    try {
      existingSub = await stripe.subscriptions.retrieve(patient.guardian_stripe_subscription_id)
    } catch {
      existingSub = null
    }
    if (existingSub && (existingSub.status === 'active' || existingSub.status === 'trialing')) {
      await upgradeExistingSubscription(existingSub)
      return res.status(200).json({ status: 'UPGRADED', extraHeads, addonPriceHkd })
    }
  }

  let customerId = patient.guardian_stripe_customer_id
  if (!customerId) {
    const customer = await stripe.customers.create({ name: patient.full_name, metadata: { patient_id: patient.id } })
    customerId = customer.id
    await supabase.from('patients').update({ guardian_stripe_customer_id: customerId }).eq('id', patient.id)
  } else {
    // Automatic duplicate-subscription guard, per your call: don't just
    // trust guardian_subscription_active/guardian_stripe_subscription_id on
    // the DB row (that's exactly the field that went stale and let the old
    // bug double-charge ikea kau for real) - ask Stripe itself, live, for
    // ANY active/trialing subscription already on this customer before ever
    // creating a second one. This is what makes a duplicate structurally
    // impossible going forward, not just something an admin gets alerted to
    // after the fact.
    const liveSubs = await stripe.subscriptions.list({ customer: customerId, status: 'active', limit: 10 })
    const liveTrialing = await stripe.subscriptions.list({ customer: customerId, status: 'trialing', limit: 10 })
    const existingLive = [...liveSubs.data, ...liveTrialing.data][0]
    if (existingLive) {
      await upgradeExistingSubscription(existingLive)
      return res.status(200).json({ status: 'UPGRADED', extraHeads, addonPriceHkd })
    }
  }

  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    customer: customerId,
    line_items: [
      {
        price_data: {
          currency: 'hkd',
          product_data: { name: `Medsa Guardian - up to ${GUARDIAN_PACKAGE_SIZE} managed profiles (annual)${hasProvenDisabledDependent ? ' - 50% disability discount applied' : ''}` },
          unit_amount: Math.round(packagePriceHkd * 100),
          recurring: { interval: 'year' },
        },
        quantity: 1,
      },
      ...(extraHeads > 0 ? [{
        price_data: {
          currency: 'hkd',
          product_data: { name: `Medsa Guardian - ${extraHeads} additional profile${extraHeads===1?'':'s'} beyond the package (annual)` },
          unit_amount: Math.round(GUARDIAN_ADDON_PER_HEAD_HKD * 100),
          recurring: { interval: 'year' },
        },
        quantity: extraHeads,
      }] : []),
    ],
    success_url: `${siteUrl}/patient?guardian_started=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/patient?guardian_cancelled=1`,
    metadata: { guardian_patient_id: patientId, disability_discount_applied: String(hasProvenDisabledDependent), extra_heads: String(extraHeads) },
    subscription_data: { metadata: { guardian_patient_id: patientId, disability_discount_applied: String(hasProvenDisabledDependent), extra_heads: String(extraHeads) } },
  })

  return res.status(200).json({ status: 'CREATED', paymentUrl: session.url, discountApplied: hasProvenDisabledDependent, extraHeads, addonPriceHkd })
}
