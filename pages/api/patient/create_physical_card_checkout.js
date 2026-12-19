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
// Personalized per your call - not a blank pre-printed card: the patient's
// own name goes on the front (recipient_name, already their full_name - see
// below) and THEIR OWN real QR code (not a placeholder) goes on the back.
// card_qr_token is set to their real emergency_card_token - the exact same
// value /emergency and /medical-scan already read - generated here if they
// don't have one yet (same auto-provision PatientApp.jsx's own digital
// card does), and snapshotted onto the order so what actually gets printed
// is on record even if something about the patient's account changes later.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import Stripe from 'stripe'
import { grossUpForStripeFee } from '../../../lib/paymentFees'
import { PHYSICAL_CARD_PRICE_HKD } from '../../../lib/physicalCardPricing'
import crypto from 'crypto'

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

  const { data: patient } = await supabase.from('patients').select('id, full_name, emergency_card_token').eq('id', patientId).maybeSingle()
  if (!patient) return res.status(404).json({ status: 'ERROR', message: 'Patient not found.' })

  // A printed card nobody can actually scan would be a broken product -
  // ordering one is exactly the "I want this usable in an emergency"
  // signal, so this provisions (and switches on) the same real card the
  // digital Emergency Card setup does, rather than silently printing a
  // QR that returns NOT_FOUND until the patient separately finds that
  // toggle in Account Settings.
  let cardQrToken = patient.emergency_card_token
  if (!cardQrToken) cardQrToken = crypto.randomUUID().replace(/-/g, '')
  await supabase.from('patients').update({ emergency_card_token: cardQrToken, emergency_card_consent: true, emergency_card_active: true }).eq('id', patientId)

  const { grossAmountHKD } = grossUpForStripeFee(PHYSICAL_CARD_PRICE_HKD)
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY)
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://medsa.health'

  const { data: order, error: orderErr } = await supabase.from('physical_card_orders').insert({
    patient_id: patientId, recipient_name: patient.full_name, card_qr_token: cardQrToken,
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
