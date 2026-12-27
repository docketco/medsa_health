import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '../../../lib/email'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Covered by middleware.js's /api/admin/:path* gate, same as
// set_external_clinic_password.js - never callable directly from the
// browser without medsa-admin's own credentials.
//
// Approving here is the human half of the "can't pass the automatic
// gate" path: staff have already independently looked the clinic up
// (e.g. its own Google/booking listing) and called the number found
// there - not the one submitted on the form - to confirm it's real.
// Only then does this create a real clinic_accounts login, via the
// exact same create_clinic_account RPC the self-serve signup path
// uses, so a manually-onboarded clinic works identically afterward.
export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { action, requestId, loginIdentifier, adminNotes } = req.body
  if (!requestId) return res.status(400).json({ status: 'ERROR', message: 'requestId is required.' })

  const { data: request } = await supabase.from('clinic_verification_requests').select('*').eq('id', requestId).maybeSingle()
  if (!request) return res.status(404).json({ status: 'ERROR', message: 'Request not found.' })

  if (action === 'mark_contacted') {
    await supabase.from('clinic_verification_requests').update({ status: 'contacted', admin_notes: adminNotes ?? request.admin_notes }).eq('id', requestId)
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'reject') {
    await supabase.from('clinic_verification_requests').update({ status: 'rejected', admin_notes: adminNotes ?? request.admin_notes, reviewed_at: new Date().toISOString() }).eq('id', requestId)
    // Best-effort - same honest-degrade pattern as every other email in
    // the app (lib/email.js no-ops with no RESEND_API_KEY). Not awaited
    // into the response: a slow/failed email should never hold up the
    // rejection itself.
    if (request.email) {
      sendEmail({
        to: request.email,
        subject: 'Your Medsa Share verification request',
        html: `<p>Hi,</p><p>We weren't able to verify ${request.clinic_name || 'your clinic'} for Medsa Share at this time.</p><p>If you believe this is a mistake, please get in touch and we can take another look.</p><p>- Medsa</p>`,
      }).catch(() => {})
    }
    return res.status(200).json({ status: 'OK' })
  }

  if (action === 'approve') {
    if (request.status === 'verified' && request.created_clinic_account_id) {
      return res.status(409).json({ status: 'ERROR', message: 'This request already has an account.' })
    }
    // Per your call: approving without having marked contacted first
    // meant the call to the independently-found number was skippable
    // in practice, not just in the UI - enforced here too, not only by
    // hiding the button client-side.
    if (request.status !== 'contacted') {
      return res.status(400).json({ status: 'ERROR', message: 'Mark this request as contacted first - that call is the actual verification step.' })
    }
    const identifier = (loginIdentifier || request.email).trim().toLowerCase()
    const channel = identifier.includes('@') ? 'email' : 'phone'

    // No automatic registry match here - this clinic is being manually
    // vetted, so the verified_clinics row it needs (clinic_accounts'
    // verified_clinic_id FK) is created directly, marked contact-
    // verified since staff just confirmed it by phone. clinic_name_
    // matched_orphf is set (not clinic_name_declared alone) so /share's
    // existing verifiedClinicName() picks it up as a confirmed name,
    // same as a real registry match would - it's equally confirmed,
    // just by a human instead of an API.
    const now = new Date().toISOString()
    const { data: clinic, error: clinicErr } = await supabase.from('verified_clinics').insert({
      business_registration_number: null, orphf_registration_code: null,
      clinic_name_declared: request.clinic_name, clinic_name_matched_orphf: request.clinic_name,
      br_status: 'unchecked', orphf_status: 'unchecked', overall_status: 'verified',
      first_verified_at: now, last_checked_at: now, re_verify_after: new Date(Date.now() + 30*24*60*60*1000).toISOString(),
      contact_verified: true, contact_verified_at: now, contact_otp_target: request.phone,
      visit_count: 1, last_seen_at: now,
    }).select().maybeSingle()
    if (clinicErr) return res.status(500).json({ status: 'ERROR', message: clinicErr.message })

    const tempPassword = `Temp${Math.floor(1000 + Math.random() * 9000)}!`
    const { data: accountId, error: createErr } = await supabase.rpc('create_clinic_account', {
      p_verified_clinic_id: clinic.id, p_login_identifier: identifier, p_login_channel: channel, p_password: tempPassword,
    })
    if (createErr) {
      const msg = createErr.message?.includes('duplicate') ? 'That email/phone is already used by a different clinic account.' : createErr.message
      return res.status(400).json({ status: 'ERROR', message: msg })
    }
    // Unlike a self-serve signup (where the clinic picks its own
    // password), this one is admin-issued and shown on screen once -
    // force a real password of the clinic's own choosing on first login.
    await supabase.from('clinic_accounts').update({ must_reset_password: true }).eq('id', accountId)

    await supabase.from('clinic_verification_requests').update({
      status: 'verified', created_clinic_account_id: accountId, reviewed_at: now, admin_notes: adminNotes ?? request.admin_notes,
    }).eq('id', requestId)

    return res.status(200).json({ status: 'OK', loginIdentifier: identifier, tempPassword })
  }

  return res.status(400).json({ status: 'ERROR', message: 'Unknown action.' })
}
