import { createClient } from '@supabase/supabase-js'
import crypto from 'crypto'
import { sendSms, makeVoiceCall } from '../../../lib/sms'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Real OTP challenge, targeted only at the contact info the registry
// itself lists for this clinic - never something the uploader typed in.
// This is the piece that actually confirms affiliation, not just that
// the registration number is real (which is public information anyone
// could look up and enter). No skip option - this step is mandatory,
// but the person chooses which registry-listed channel to use.
//
// Call and text both target the registry's phone number - the registry
// only has one phone field, not a separate mobile/voice distinction, so
// this is the same number either way, just a different delivery method.
//
// Same honest-degrade pattern as everywhere else in this app: actually
// delivers via Twilio (sendSms/makeVoiceCall) or Resend (sendEmail) once
// those are connected - devOnlyCode only appears in the response when
// real delivery did NOT happen, so this stops showing the code on
// screen the moment a real provider is wired up, same as the existing
// claim-code pattern elsewhere.
function toE164HK(raw) {
  const digits = raw.replace(/\D/g, '')
  if (digits.startsWith('852')) return `+${digits}`
  if (digits.length === 8) return `+852${digits}`
  return raw.startsWith('+') ? raw : `+${digits}`
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { verifiedClinicId, channel, action } = req.body
  if (!verifiedClinicId) return res.status(400).json({ status: 'ERROR', message: 'verifiedClinicId is required.' })

  const { data: clinic } = await supabase.from('verified_clinics').select('*').eq('id', verifiedClinicId).maybeSingle()
  if (!clinic) return res.status(404).json({ status: 'ERROR', message: 'No verification record found for this clinic.' })

  // Only ever pulled from the ORPHF registry's own data - never from
  // anything the uploader entered on this form. Checks both registry
  // tables, consistent with the credentials endpoint's coverage.
  let registryPhone = null, registryEmail = null
  if (clinic.orphf_registration_code) {
    const { data: spcRow } = await supabase.from('hk_small_practice_clinics')
      .select('phone, email').eq('phf_num', clinic.orphf_registration_code).maybeSingle()
    if (spcRow) {
      registryPhone = spcRow.phone || null
      registryEmail = spcRow.email || null
    } else {
      const { data: licensedRow } = await supabase.from('hk_licensed_facilities')
        .select('phone, email').eq('phf_num', clinic.orphf_registration_code).maybeSingle()
      registryPhone = licensedRow?.phone || null
      registryEmail = licensedRow?.email || null
    }
  }

  // Real bug found live-testing: a manually-approved clinic (the Clinic
  // Requests queue) has no registry row at all - orphf_registration_code
  // is always null for those - so this always came up empty and login
  // was broken for every manually-created account, right after approval.
  // For those, the human phone call at approval time is what vetted the
  // contact; the account's own login_identifier IS that vetted channel
  // from that point on, so fall back to it, but only when the registry
  // genuinely has nothing - never overrides a real registry contact.
  if (!registryPhone && !registryEmail) {
    const { data: account } = await supabase.from('clinic_accounts')
      .select('login_identifier, login_channel').eq('verified_clinic_id', verifiedClinicId).maybeSingle()
    if (account) {
      if (account.login_channel === 'email') registryEmail = account.login_identifier
      else registryPhone = account.login_identifier
    }
  }

  // First call: action='list_channels' - report what's actually
  // available so the frontend can offer real choices, not guesses.
  if (action === 'list_channels') {
    const channels = []
    if (registryPhone) {
      channels.push('call')
      // HK mobile numbers start with 5/6/9 (8 digits) - landlines start
      // with 2/3. Registry phone numbers are very often the clinic's
      // office landline, which can't receive SMS at all - offering
      // "text" there would just silently fail. Only offer it when the
      // number actually looks mobile.
      const digitsOnly = registryPhone.replace(/\D/g, '')
      const looksMobile = /^[569]\d{7}$/.test(digitsOnly)
      if (looksMobile) channels.push('text')
    }
    if (registryEmail) channels.push('email')
    return res.status(200).json({ status: 'CHANNELS', channels, hasPhone: !!registryPhone, hasEmail: !!registryEmail })
  }

  // Second call: action='send' with the person's chosen channel.
  if (!channel) return res.status(400).json({ status: 'ERROR', message: 'channel is required.' })
  const target = channel === 'email' ? registryEmail : registryPhone
  if (!target) {
    return res.status(200).json({ status: 'NO_CONTACT_ON_FILE', message: `The registry has no ${channel === 'email' ? 'email' : 'phone number'} on file for this clinic.` })
  }

  const code = Math.floor(100000 + Math.random()*900000).toString()
  const codeHash = crypto.createHash('sha256').update(code).digest('hex')
  const now = new Date()
  const expiresAt = new Date(now.getTime() + 10*60*1000)

  // Real bug found live-testing: this write's error was never checked,
  // and contact_otp_target/contact_otp_code_hash/contact_otp_sent_at/
  // contact_otp_expires_at didn't exist as columns on verified_clinics at
  // all until now - so the code shown on screen below was never actually
  // the one stored, and verify_clinic_otp.js always found no pending
  // challenge for it. The OTP confirm step has never worked for anyone.
  const { error: otpSaveErr } = await supabase.from('verified_clinics').update({
    contact_otp_target: target, contact_otp_code_hash: codeHash,
    contact_otp_sent_at: now.toISOString(), contact_otp_expires_at: expiresAt.toISOString(),
  }).eq('id', verifiedClinicId)
  if (otpSaveErr) return res.status(500).json({ status: 'ERROR', message: 'Could not prepare the code - try again.' })

  let delivery = { sent: false }
  if (channel === 'email') {
    delivery = await sendEmail({ to: target, subject: 'Your Medsa clinic verification code', html: `<p>Your Medsa clinic verification code is <strong>${code}</strong>. It expires in 10 minutes.</p><p>If you didn't request this, you can ignore this email.</p>` })
  } else if (channel === 'text') {
    delivery = await sendSms({ to: toE164HK(target), body: `Your Medsa clinic verification code is ${code}. It expires in 10 minutes.` })
  } else if (channel === 'call') {
    delivery = await makeVoiceCall({ to: toE164HK(target), message: `Your Medsa clinic verification code is ${code.split('').join(', ')}.` })
  }

  return res.status(200).json({
    status: 'SENT', channel, target, expiresInMinutes: 10,
    // Only shown when delivery genuinely didn't happen - once Twilio/
    // Resend are actually connected, this stops appearing.
    ...(delivery.sent ? {} : { devOnlyCode: code }),
  })
}
