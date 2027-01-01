// lib/portalSession.js
// ─────────────────────────────────────────────────────────────────────────────
// Real session verification for the insurer/underwriter/claims-approver
// portals' own mutating API routes. Found doing the security review you
// asked for: institutionId/underwriterId/approverId were being trusted
// straight off the request body as if they were secrets proving "I'm
// actually logged in as this account" - they aren't. RLS on
// insurance_companies/insurance_underwriters/insurance_claims_approvers/
// agent_policies is wide open (qual:true for anon), and their id/
// institution_id/institution_ref_id columns are anon-SELECT-granted, so
// anyone with the public anon key (baked into every page load) could read
// every one of those IDs straight off Supabase's REST API, with no login
// at all, then call these endpoints directly. Each role's own account.js
// already sets a hashed, single-device current_session_token on login -
// this just reuses that same hash check on the mutating endpoints that
// were never actually checking it.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from 'crypto'

export function hashSessionToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex')
}

const INVALID = { ok: false, error: 'Your session has expired - please log in again.' }

// institutionId here is insurance_companies.institution_ref_id - the
// identifier the insurer's own UI already works with everywhere else
// (onboarding staff, confirming renewals/payments), not the company row's
// own id (that one's only used internally by /api/insurer/account.js).
export async function verifyInsurerSession(supabase, { institutionId, sessionToken }) {
  if (!institutionId || !sessionToken) return INVALID
  const { data: company } = await supabase.from('insurance_companies')
    .select('id, status, current_session_token').eq('institution_ref_id', institutionId).maybeSingle()
  if (!company || company.status !== 'active' || !company.current_session_token || company.current_session_token !== hashSessionToken(sessionToken)) return INVALID
  return { ok: true, companyId: company.id }
}

export async function verifyUnderwriterSession(supabase, { underwriterId, sessionToken }) {
  if (!underwriterId || !sessionToken) return INVALID
  const { data: u } = await supabase.from('insurance_underwriters')
    .select('id, active, institution_id, current_session_token').eq('id', underwriterId).maybeSingle()
  if (!u || !u.active || !u.current_session_token || u.current_session_token !== hashSessionToken(sessionToken)) return INVALID
  return { ok: true, institutionId: u.institution_id }
}

export async function verifyClaimsApproverSession(supabase, { approverId, sessionToken }) {
  if (!approverId || !sessionToken) return INVALID
  const { data: a } = await supabase.from('insurance_claims_approvers')
    .select('id, active, institution_id, current_session_token').eq('id', approverId).maybeSingle()
  if (!a || !a.active || !a.current_session_token || a.current_session_token !== hashSessionToken(sessionToken)) return INVALID
  return { ok: true, institutionId: a.institution_id }
}

// Same check middleware.js already does for /api/admin/* - reused here for
// the one legitimate unauthenticated-by-design caller on the underwriter/
// claims-approver queue+decide endpoints (Medsa staff handling a
// delegated insurer's queue from medsa-admin, which sends medsaStaff:true
// instead of a real underwriterId/approverId). Works with no frontend
// change: the browser already attaches the same Basic Auth credentials to
// same-origin fetches once it's cached them for /medsa-admin itself.
export function verifyAdminGatePassword(req) {
  const password = process.env.ADMIN_GATE_PASSWORD
  if (!password) return false
  const auth = req.headers.authorization || ''
  if (!auth.startsWith('Basic ')) return false
  const decoded = Buffer.from(auth.slice(6), 'base64').toString('utf8')
  return decoded.slice(decoded.indexOf(':') + 1) === password
}
