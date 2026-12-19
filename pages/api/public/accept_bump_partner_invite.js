// pages/api/public/accept_bump_partner_invite.js
import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const inviteCode = (req.body?.inviteCode || '').trim().toUpperCase()
  const partnerName = (req.body?.partnerName || '').trim()
  if (!inviteCode) return res.status(400).json({ status: 'ERROR', message: 'Enter the invite code.' })
  if (!partnerName) return res.status(400).json({ status: 'ERROR', message: 'Enter your name.' })

  const { data: link } = await supabase.from('bump_partner_links').select('id, status').eq('invite_code', inviteCode).maybeSingle()
  if (!link) return res.status(404).json({ status: 'ERROR', message: "That code doesn't match an invite." })
  if (link.status === 'revoked') return res.status(403).json({ status: 'ERROR', message: 'This invite has been revoked.' })

  // Re-accepting an already-active link (lost the token, new device) just
  // issues a fresh token on the same link rather than erroring - a
  // partner losing their phone shouldn't need a brand new invite.
  const token = crypto.randomBytes(24).toString('hex')
  await supabase.from('bump_partner_links').update({
    status: 'active', partner_name: partnerName, session_token: token,
    accepted_at: link.status === 'active' ? undefined : new Date().toISOString(),
  }).eq('id', link.id)

  return res.status(200).json({ status: 'OK', token })
}
