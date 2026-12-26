import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Public, from /share's manual_request stage - the path for a clinic
// that can't pass the real registry+OTP gate (or whose number simply
// doesn't match either imported dataset). Deliberately does NOT create
// any account or allow any upload/download here - this is contact
// collection only. Per your call: license number is collected but
// optional (the whole point of this path is clinics whose number
// didn't auto-match, which includes real licensed clinics just not in
// Medsa's two imported registry datasets yet - requiring it here would
// block exactly that legitimate case).
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { clinicName, phone, address, email, licenseNumber, licensePhotoPath } = req.body
  if (!clinicName?.trim() || !phone?.trim() || !address?.trim() || !email?.trim()) {
    return res.status(400).json({ status: 'ERROR', message: 'Clinic name, phone, address, and email are all required.' })
  }

  const { error } = await supabase.from('clinic_verification_requests').insert({
    clinic_name: clinicName.trim(), phone: phone.trim(), address: address.trim(), email: email.trim().toLowerCase(),
    license_number: licenseNumber?.trim() || null, license_photo_path: licensePhotoPath || null,
  })
  if (error) return res.status(500).json({ status: 'ERROR', message: error.message })

  return res.status(200).json({ status: 'SUBMITTED' })
}
