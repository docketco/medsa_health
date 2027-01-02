import { createClient } from '@supabase/supabase-js'
import { isValidEmail, isValidPhone } from '../../../lib/validators'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Public, from /share's manual_request stage - the path for a clinic
// that can't pass the real registry+OTP gate (or whose number simply
// doesn't match either imported dataset). Deliberately does NOT create
// any account or allow any upload/download here - this is contact
// collection only. No licence number/photo field - per your call,
// nothing in the actual approval process checks either one against
// anything (the verification step is calling the number staff find
// independently, not matching a submitted licence number), so asking
// for them was pure decoration.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { clinicName, phone, address, email } = req.body
  if (!clinicName?.trim() || !phone?.trim() || !address?.trim() || !email?.trim()) {
    return res.status(400).json({ status: 'ERROR', message: 'Clinic name, phone, address, and email are all required.' })
  }
  if (!isValidEmail(email)) return res.status(400).json({ status: 'ERROR', message: 'That doesn\'t look like a real email address.' })
  if (!isValidPhone(phone)) return res.status(400).json({ status: 'ERROR', message: 'That doesn\'t look like a real phone number.' })

  const { error } = await supabase.from('clinic_verification_requests').insert({
    clinic_name: clinicName.trim(), phone: phone.trim(), address: address.trim(), email: email.trim().toLowerCase(),
  })
  if (error) return res.status(500).json({ status: 'ERROR', message: error.message })

  return res.status(200).json({ status: 'SUBMITTED' })
}
