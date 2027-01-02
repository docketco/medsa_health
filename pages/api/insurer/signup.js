// pages/api/insurer/signup.js
// ─────────────────────────────────────────────────────────────────────────────
// Self-serve insurer signup request - per your call, this only ever
// files a PENDING application (status:'pending'), never activates
// anything or issues a login by itself. A real insurer partnership
// means access to real plan listings and client-profile data, the same
// reasoning that already keeps medsa-admin's own "Onboard a company"
// flow gated behind PartnerChecklist's three checkpoints (contract,
// integration, payment) before /api/admin/approve_insurer.js can
// activate it and issue the first login. This route used to activate
// immediately - a real gap caught live-testing: 2 of the 3 live
// insurance_companies rows had come in through that ungated path with
// no human ever reviewing a contract. Landing self-serve requests here
// in the exact same pending state as a manually-onboarded one means
// both go through the one real gate.
// Runs with the service-role key only to create the matching
// institutions row (the table agents.institution_id/agent_policies
// point at) in the same request - no password is ever set here.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { sendEmail } from '../../../lib/email'
import { isValidEmail, isValidPhone } from '../../../lib/validators'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { companyName, contactName, contactEmail, contactPhone } = req.body || {}
  if (!companyName?.trim() || !contactEmail?.trim()) {
    return res.status(400).json({ status: 'ERROR', message: 'companyName and contactEmail are required.' })
  }
  // Client-side already gates this (insurer-signup.jsx) - repeated here
  // since this route is reachable directly, same boundary-validation
  // pattern as the rest of the app's server routes.
  if (!isValidEmail(contactEmail)) return res.status(400).json({ status: 'ERROR', message: 'That doesn\'t look like a real email address.' })
  if (!isValidPhone(contactPhone)) return res.status(400).json({ status: 'ERROR', message: 'That doesn\'t look like a real phone number.' })

  const { data: existing } = await supabase.from('insurance_companies')
    .select('id, status').ilike('contact_email', contactEmail.trim()).maybeSingle()
  if (existing) {
    return res.status(409).json({ status: 'ERROR', message: 'An application or account already exists for this email.' })
  }

  // Every insurance_companies row needs a real institutions counterpart
  // (institution_type='insurer') - that's the table agents.institution_id
  // and agent_policies.institution_id actually point at. Without this,
  // a self-serve-signed-up company would have nowhere real for its
  // future teams/agents to attach to.
  const { data: institutionRow, error: instErr } = await supabase.from('institutions')
    .insert({ name: companyName.trim(), institution_type: 'insurer' }).select().maybeSingle()
  if (instErr) return res.status(500).json({ status: 'ERROR', message: instErr.message })

  const { data: company, error: insErr } = await supabase.from('insurance_companies').insert({
    name: companyName.trim(), contact_name: contactName?.trim() || null,
    contact_email: contactEmail.trim(), contact_phone: contactPhone?.trim() || null,
    self_serve: true, status: 'pending', onboarded_by: 'self-serve (pending approval)',
    institution_ref_id: institutionRow.id,
  }).select().maybeSingle()
  if (insErr) return res.status(500).json({ status: 'ERROR', message: insErr.message })

  const emailResult = await sendEmail({
    to: contactEmail.trim(),
    subject: 'Medsa Health - we received your partnership request',
    html: `<p>Hi ${contactName?.trim() || 'there'},</p><p>Thanks for requesting a Medsa partnership for ${company.name}. A Medsa team member will review this against your signed contract and be in touch to confirm the remaining steps before anything goes live - nothing is active yet.</p>`,
  })

  return res.status(200).json({ status: 'OK', companyName: company.name, emailSent: emailResult.sent, emailReason: emailResult.reason })
}
