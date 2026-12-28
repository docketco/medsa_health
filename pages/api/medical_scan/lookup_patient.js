// pages/api/medical_scan/lookup_patient.js
// ─────────────────────────────────────────────────────────────────────────────
// The "deeper" counterpart to public/emergency_card.js - same patient-safety
// data (conditions, allergies, medications, emergency contact), but WITHOUT
// stripping date_of_birth/medsa_id, since the viewer here has actually been
// verified (a real e-PC-backed professional, or at minimum a real
// institutional email) rather than being an anonymous scan of a public QR.
// Real call: this looks a patient up by medsa_id OR emergency_card_token,
// NOT gated on emergency_card_active - that toggle is the PATIENT's own
// "let a stranger off the street see my basics" switch for the public card;
// this route is a different, stronger gate entirely (who's looking matters
// here, not whether the patient separately opted into the old public one),
// so it doesn't make sense to chain the two together.
// Every lookup is logged (medical_scan_access_log) - who, verified how, and
// which patient - precisely because this shows more than the public card
// ever did; that's the real accountability trade for the extra detail.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

function isMedicationActive(m) {
  if (m.active === false) return false
  const explicitEnd = m.end_date ? new Date(m.end_date) : null
  const computedEnd = (!explicitEnd && m.start_date && m.duration_days != null && m.duration_days > 0)
    ? new Date(new Date(m.start_date).getTime() + m.duration_days * 24 * 60 * 60 * 1000)
    : null
  const effectiveEnd = explicitEnd || computedEnd
  return !(effectiveEnd && effectiveEnd < new Date())
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { token, qrValue } = req.body || {}
  if (!token || !qrValue) return res.status(400).json({ status: 'ERROR', message: 'Missing token or scanned value.' })

  const { data: session } = await supabase.from('medical_scan_sessions').select('*').eq('token', token).maybeSingle()
  if (!session || new Date(session.expires_at) < new Date()) {
    return res.status(401).json({ status: 'ERROR', message: 'Your session has expired - sign in again.' })
  }

  // Real gap found while building institution self-serve offboarding: this
  // used to only ever check the session token/expiry - never whether the
  // underlying account is STILL eligible right now. A session mints once
  // at login and lasts up to 30 days, so an offboarded institution staffer
  // (or a doctor/nurse whose account got deactivated, or a domain whose
  // contract lapsed) would keep full scanner access for however long was
  // left on that old session. Re-checking the real source of truth on
  // every single lookup - not just at login - is what makes "remove this
  // person's access" actually mean right now, not eventually.
  if (session.kind === 'professional' || session.kind === 'institution_staff') {
    const { data: staff } = await supabase.from('staff_credentials').select('status, role, is_nurse, epc_link, institution_source').eq('medsa_id', session.medsa_id).maybeSingle()
    const stillEligible = !!staff && staff.status === 'active' && (
      session.kind === 'professional' ? ((staff.role === 'doctor' || staff.is_nurse) && !!staff.epc_link) : staff.institution_source === 'contracted_institution'
    )
    if (!stillEligible) {
      await supabase.from('medical_scan_sessions').delete().eq('token', token)
      return res.status(401).json({ status: 'ERROR', message: 'Your access has been revoked - contact whoever manages your account.' })
    }
  } else if (session.kind === 'institutional_email') {
    const domain = (session.verified_label || '').split('@')[1] || ''
    const { data: contracts } = await supabase.from('contracted_scan_domains').select('domain, contract_expiry_date').eq('active', true)
    const today = new Date().toISOString().slice(0, 10)
    const stillContracted = (contracts || []).some(c => (domain === c.domain || domain.endsWith(`.${c.domain}`)) && (!c.contract_expiry_date || c.contract_expiry_date >= today))
    if (!stillContracted) {
      await supabase.from('medical_scan_sessions').delete().eq('token', token)
      return res.status(401).json({ status: 'ERROR', message: 'Your access has been revoked - this domain is no longer contracted.' })
    }
  }

  const { data: patient } = await supabase.from('patients')
    .select('id, full_name, date_of_birth, medsa_id, blood_type, emergency_contact_name, emergency_contact_rel, emergency_contact_phone')
    .or(`medsa_id.eq.${qrValue},emergency_card_token.eq.${qrValue}`).maybeSingle()
  if (!patient) return res.status(200).json({ status: 'OK', found: false })

  const [{ data: conditions }, { data: allergies }, { data: medications }, { data: familyHistory }] = await Promise.all([
    supabase.from('conditions').select('condition_name,severity,active').eq('patient_id', patient.id),
    supabase.from('allergies').select('allergen,severity,reported_by').eq('patient_id', patient.id),
    supabase.from('medications').select('medication_name,dosage,frequency,active,end_date,start_date,duration_days').eq('patient_id', patient.id),
    supabase.from('family_history').select('relationship,condition_name').eq('patient_id', patient.id),
  ])

  await supabase.from('medical_scan_access_log').insert({
    session_token: token, verified_kind: session.kind, verified_label: session.verified_label, scanned_patient_id: patient.id,
  })

  return res.status(200).json({
    status: 'OK', found: true,
    full_name: patient.full_name, date_of_birth: patient.date_of_birth, medsa_id: patient.medsa_id, blood_type: patient.blood_type,
    emergency_contact_name: patient.emergency_contact_name, emergency_contact_rel: patient.emergency_contact_rel, emergency_contact_phone: patient.emergency_contact_phone,
    conditions: (conditions || []).filter(c => c.active),
    allergies: allergies || [],
    medications: (medications || []).filter(isMedicationActive),
    familyHistory: familyHistory || [],
  })
}
