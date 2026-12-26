import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Covered by middleware.js's /api/admin/:path* gate. clinic-verification-docs
// has no public read policy on purpose (see its migration) - this is the
// only way to actually view an uploaded licence photo, via a short-lived
// signed URL from the service role.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { path } = req.body
  if (!path) return res.status(400).json({ status: 'ERROR', message: 'path is required.' })

  const { data, error } = await supabase.storage.from('clinic-verification-docs').createSignedUrl(path, 300)
  if (error) return res.status(500).json({ status: 'ERROR', message: error.message })
  return res.status(200).json({ status: 'OK', url: data.signedUrl })
}
