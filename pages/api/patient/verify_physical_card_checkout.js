// pages/api/patient/verify_physical_card_checkout.js
// ─────────────────────────────────────────────────────────────────────────────
// Same pattern as verify_bump_checkout.js - checks the real Stripe session
// directly on return rather than trusting the webhook (confirmed unreliable
// elsewhere in this app). Idempotent: re-confirming an already-paid order is
// a no-op, not a second mark-as-paid.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { retrievePaidSession } from '../../../lib/verifyStripeCheckout'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { sessionId } = req.body || {}
  const result = await retrievePaidSession(sessionId)
  if (result.status !== 'PAID') return res.status(result.status === 'ERROR' ? 400 : 200).json(result)
  const { session } = result

  const orderId = session.metadata?.physical_card_order_id
  if (!orderId) return res.status(200).json({ status: 'ERROR', message: 'This session has no order on file - contact Medsa.' })

  const { data: order } = await supabase.from('physical_card_orders').select('id, status').eq('id', orderId).maybeSingle()
  if (!order) return res.status(200).json({ status: 'ERROR', message: 'Order not found - contact Medsa.' })
  if (order.status === 'pending_payment') {
    await supabase.from('physical_card_orders').update({ status: 'paid', paid_at: new Date().toISOString() }).eq('id', orderId)
  }

  return res.status(200).json({ status: 'OK' })
}
