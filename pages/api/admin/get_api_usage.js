// pages/api/admin/get_api_usage.js
// ─────────────────────────────────────────────────────────────────────────────
// Answers the real question behind "Connect API" in PartnerChecklist: has
// this credential actually been used, or did issuing it just look done?
// api_usage_log (see lib/apiAuth.js's logApiUsage) already records every
// real call a key makes - this just surfaces it, rather than inventing a
// second tracking mechanism. Gated by middleware.js's /api/admin/:path*
// match, same as every other admin route.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { apiClientId } = req.body || {}
  if (!apiClientId) return res.status(400).json({ status: 'ERROR', message: 'apiClientId is required.' })

  const { data, error } = await supabase.from('api_usage_log')
    .select('endpoint, status_code, created_at').eq('api_client_id', apiClientId)
    .order('created_at', { ascending: false }).limit(1)
  if (error) return res.status(500).json({ status: 'ERROR', message: error.message })
  const { count } = await supabase.from('api_usage_log').select('id', { count: 'exact', head: true }).eq('api_client_id', apiClientId)

  return res.status(200).json({ status: 'OK', callCount: count || 0, lastCall: data?.[0] || null })
}
