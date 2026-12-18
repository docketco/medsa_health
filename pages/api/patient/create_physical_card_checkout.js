// pages/api/patient/create_physical_card_checkout.js
// ─────────────────────────────────────────────────────────────────────────────
// Medsa's physical Emergency Card courtesy card - a one-time payment, same
// shape as create_bump_checkout.js (mode: 'payment', not a subscription),
// since this is a single physical item, not a recurring service. Requires a
// real shipping address, which nothing on `patients` collects today - taken
// fresh on this form each time rather than added as a patients column, since
// an order ships to wherever the patient says *this* card should go (may not
// be their permanent address), and a past order's address shouldn't silently
// change if they update their profile later.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import Stripe from 'stripe'
import { grossUpForStripeFee } from '../../../lib/paymentFees'
import { PHYSICAL_CARD_PRICE_HKD } from '../../../lib/physicalCardPricing'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  if (!PHYSICAL_CARD_PRICE_HKD) {
    return res.status(200).json({ status: 'NOT_CONFIGURED', message: 'Physical card pricing is not set up yet - contact Medsa.' })
  }
  if (!process.env.STRIPE_SECRET_KEY) {
    return res.status(200).json({ status: 'NOT_CONFIGURED', message: 'Stripe is not connected yet - add STRIPE_SECRET_KEY in Vercel to enable real charging.' })
  }
  const { patientId, addressLine1, addressLine2, district, region, phone } = req.body || {}
  if (!patientId) return res.status(400).json({ status: 'ERROR', message: 'patientId is required.' })
  if (!addressLine1 || !district || !region) {
    return res.status(400).json({ status: 'ERROR', message: 'A delivery address (address line, district, and region) is required.' })
  }

  const { data: patient } = await supabase.from('patients').select('id, full_name').eq('id', patientId).maybeSingle()
  if (!patient) return res.status(404).json({ status: 'ERROR', message: 'Patient not found.' })

  const { grossAmountHKD } = grossUpForStripeFee(PHYSICAL_CARD_PRICE_HKD)
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://medsa.health'

  const { data: order, error: orderErr } = await supabase.from('physical_card_orders').insert({
    patient_id: patientId, recipient_name: patient.full_name,
    address_line1: addressLine1, address_line2: addressLine2 || null, district, region, phone: phone || null,
    net_price_hkd: PHYSICAL_CARD_PRICE_HKD, status: 'pending_payment',
  }).select().maybeSingle()
  if (orderErr || !order) return res.status(500).json({ status: 'ERROR', message: 'Could not start this order - try again.' })

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [{
      price_data: {
        currency: 'hkd',
        product_data: { name: 'Medsa physical Emergency Card (print + postage)' },
        unit_amount: Math.round(grossAmountHKD * 100),
      },
      quantity: 1,
    }],
    success_url: `${siteUrl}/patient?physical_card_started=1&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${siteUrl}/patient?physical_card_cancelled=1`,
    metadata: { physical_card_order_id: order.id, physical_card_patient_id: patientId },
  })

  await supabase.from('physical_card_orders').update({ stripe_checkout_session_id: session.id }).eq('id', order.id)

  return res.status(200).json({ status: 'CREATED', paymentUrl: session.url })
}
