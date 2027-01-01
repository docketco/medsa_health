// pages/api/underwriter/list_queue.js
// ─────────────────────────────────────────────────────────────────────────────
// The underwriter's own queue - the ONE place that sees the full picture
// (raw declared conditions, the plan-specific reasoning) an agent never
// gets (see aq2-04/aq2-11). Two real buckets, both waiting on a human
// decision before a purchase can go through:
//   - flagged: a genuinely ambiguous case (lib/planSuitabilityMatch.js
//     couldn't confidently approve or decline it).
//   - clean sign-off: a clean verdict, but the insurer hasn't turned on
//     auto_buy_on_clean, so even an unambiguous "approved" still waits for
//     a quick human look (aq2-19) - shown separately since it's a much
//     faster read than a real flagged case.
// Scoped to the underwriter's own institution unless the insurer has
// explicitly delegated to Medsa staff (underwriting_delegated_to_medsa) -
// Medsa staff querying this endpoint pass medsaStaff:true and see every
// delegated insurer's queue instead of one institution's.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js'
import { verifyUnderwriterSession, verifyAdminGatePassword } from '../../../lib/portalSession'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { underwriterId, medsaStaff, sessionToken } = req.body || {}

  // Real fix from the security review: underwriterId alone isn't a secret,
  // and medsaStaff previously needed no credentials of any kind - either
  // way this used to hand over every declared condition/HKID in a whole
  // insurer's pending queue to anyone who asked. Gated the same way
  // decide.js now is.
  let companyNames = []
  if (medsaStaff) {
    if (!verifyAdminGatePassword(req)) return res.status(401).json({ status: 'ERROR', message: 'Not authorized for Medsa-staff review.' })
    const { data: delegated } = await supabase.from('insurance_companies').select('name').eq('underwriting_delegated_to_medsa', true)
    companyNames = (delegated || []).map(c => c.name)
  } else {
    if (!underwriterId) return res.status(400).json({ status: 'ERROR', message: 'underwriterId is required.' })
    const session = await verifyUnderwriterSession(supabase, { underwriterId, sessionToken })
    if (!session.ok) return res.status(401).json({ status: 'ERROR', message: session.error })
    const { data: companies } = await supabase.from('insurance_companies').select('name').eq('institution_ref_id', session.institutionId)
    companyNames = (companies || []).map(c => c.name)
  }
  if (companyNames.length === 0) return res.status(200).json({ status: 'OK', flagged: [], cleanSignoff: [] })

  const { data: inquiries } = await supabase.from('plan_inquiries')
    .select('id, applicant_full_name, applicant_hkid, declared_conditions, suitability_verdict, suitability_summary, flag_category, quoted_premium_hkd, created_at, requested_report_note, requested_report_doctor, requested_report_at, insurance_plans!inner(plan_name, company_name)')
    .eq('underwriter_status', 'pending').in('insurance_plans.company_name', companyNames)
    .order('created_at', { ascending: true })

  const flagged = (inquiries || []).filter(i => i.suitability_verdict === 'flagged')
  const cleanSignoff = (inquiries || []).filter(i => i.suitability_verdict === 'approved')

  // A real agent-written policy, submitted (with its documents) for
  // approval - a different real-world decision from "should this
  // applicant be accepted at all" above, but the same human makes it, so
  // it's the same queue. institution_id is a direct FK here (unlike
  // plan_inquiries, which only ever carries a plan's company_name text),
  // so this scopes to every company whose institution_ref_id matched
  // above - not just the one name-matched list.
  let pendingPolicies = []
  // Item 5, per your call: a renewal on a plan flagged
  // renewal_requires_underwriter_review waits in this same queue, on its
  // own renewal_underwriter_status - a separate bucket from
  // pendingPolicies (new-application sign-off) since it's a different
  // real decision on an already-active policy, not its original
  // underwriting.
  let pendingRenewals = []
  if (companyNames.length > 0) {
    const { data: instRows } = await supabase.from('insurance_companies').select('institution_ref_id').in('name', companyNames)
    const institutionIds = (instRows || []).map(r => r.institution_ref_id).filter(Boolean)
    if (institutionIds.length > 0) {
      const { data: policies } = await supabase.from('agent_policies')
        .select('id, patient_name, plan_name, premium, policy_number, start_date, ward_class, payment_frequency, underwriter_submitted_at, agents(full_name), agent_policy_documents(id, file_path, file_name)')
        .eq('underwriter_status', 'pending').not('underwriter_submitted_at', 'is', null).in('institution_id', institutionIds)
        .order('underwriter_submitted_at', { ascending: true })
      pendingPolicies = policies || []

      const { data: renewals } = await supabase.from('agent_policies')
        .select('id, patient_name, plan_name, premium, policy_number, renewal_date, renewal_underwriter_submitted_at, contract_file_path, agents(full_name)')
        .eq('renewal_underwriter_status', 'pending').not('renewal_underwriter_submitted_at', 'is', null).in('institution_id', institutionIds)
        .order('renewal_underwriter_submitted_at', { ascending: true })
      pendingRenewals = renewals || []
    }
  }

  return res.status(200).json({ status: 'OK', flagged, cleanSignoff, pendingPolicies, pendingRenewals })
}
