import { createClient } from '@supabase/supabase-js'

const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)

// Automated clinic credential verification - no manual review step.
// Business Registration is checked against a real, live, government API
// (data.cr.gov.hk, run by the Companies Registry) - tested and confirmed
// working, updated daily, and data.gov.hk's own terms explicitly permit
// commercial reuse. ORPHF clinic licence is checked against the imported
// government open-data registry (hk_small_practice_clinics) from last
// session - currently covers Small Practice Clinics specifically.
//
// "The system remembers" - once a clinic passes, the result is stored
// in verified_clinics and reused on every future visit without
// re-checking, until the freshness window expires (licenses can lapse,
// so "verified" can't mean "verified forever").
//
// Shortened from 90 to 30 days per your call. Note this is now separate
// from outreach tracking below - visit_count/last_seen_at update on
// EVERY pass through this endpoint, remembered or not, so a frequent
// clinic surfaces in the outreach list regardless of how long this
// window is. 30 days just means a repeat clinic re-proves its registry
// match (and re-confirms contact) more often - a real tradeoff against
// convenience, not a free win, since a lost/compromised phone stays
// "trusted" for the length of this window either way.
const REVERIFY_DAYS = 30

async function touchVisit(row) {
  const { data, error } = await supabase.from('verified_clinics')
    .update({ visit_count: (row.visit_count || 1) + 1, last_seen_at: new Date().toISOString() })
    .eq('id', row.id).select().maybeSingle()
  // Outreach bookkeeping only - never block the real verification flow
  // over this failing.
  return error ? row : data
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' })
  const { businessRegistrationNumber, orphfCode, clinicNameDeclared } = req.body
  if (!businessRegistrationNumber?.trim() && !orphfCode?.trim()) {
    return res.status(400).json({ status: 'ERROR', message: 'At least one of businessRegistrationNumber or orphfCode is required.' })
  }

  const brn = businessRegistrationNumber?.trim()?.toUpperCase() || null
  const orphf = orphfCode?.trim()?.toUpperCase() || null

  // System remembers - check for an existing, still-fresh verification
  // before doing any real work. Only takes the shortcut if the ORPHF
  // code submitted this time still matches what's on file - otherwise
  // a BRN reused across a different clinic/ORPHF code would silently
  // keep returning the first record's stale orphf_registration_code
  // forever, since upsert-on-BRN never runs while this shortcut fires.
  let existingBrnRow = null
  if (brn) {
    const { data: existing } = await supabase.from('verified_clinics')
      .select('*').eq('business_registration_number', brn).maybeSingle()
    existingBrnRow = existing || null
    if (existing && existing.overall_status !== 'unverified' && existing.re_verify_after && new Date(existing.re_verify_after) > new Date()
        && (!orphf || existing.orphf_registration_code === orphf)) {
      const touched = await touchVisit(existing)
      return res.status(200).json({ status: 'REMEMBERED', ...touched })
    }
  }

  // Real gap found live-testing: this shortcut only ever existed for
  // BRN-based clinics (keyed by the unique index on
  // business_registration_number) - an ORPHF-only clinic (no BRN, the
  // common case for a small practice clinic) had no equivalent at all,
  // so a repeat visit always re-ran OTP from scratch. existingOrphfRow is
  // looked up once here and reused below at save time too, so an
  // ORPHF-only clinic dedupes to one row the same way a BRN-based one does.
  let existingOrphfRow = null
  if (!brn && orphf) {
    const { data: existing } = await supabase.from('verified_clinics')
      .select('*').eq('orphf_registration_code', orphf).is('business_registration_number', null).maybeSingle()
    existingOrphfRow = existing || null
    if (existing && existing.overall_status !== 'unverified' && existing.re_verify_after && new Date(existing.re_verify_after) > new Date()) {
      const touched = await touchVisit(existing)
      return res.status(200).json({ status: 'REMEMBERED', ...touched })
    }
  }

  // Real, live check against the Companies Registry's actual API.
  let brStatus = 'unchecked', brMatchedName = null, brRaw = null
  if (brn) {
    try {
      const url = `https://data.cr.gov.hk/cr/api/api/v1/api_builder/json/local/search?query[0][key1]=Brn&query[0][key2]=equal&query[0][key3]=${encodeURIComponent(brn)}&format=json`
      const brRes = await fetch(url)
      const brData = await brRes.json()
      if (Array.isArray(brData) && brData.length > 0) {
        brStatus = 'matched'
        brMatchedName = brData[0].English_Company_Name || brData[0].Chinese_Company_Name
        brRaw = brData[0]
      } else {
        brStatus = 'no_match'
      }
    } catch (e) {
      brStatus = 'error'
    }
  }

  // Real check against the imported ORPHF registry - now covers Small
  // Practice Clinics, hospitals, day procedure centres, and scheduled
  // nursing homes across two tables. "no_match" still doesn't mean
  // invalid - it means not in either of these datasets specifically
  // (e.g. a regular licensed clinic not yet covered by a bulk open-data
  // export of that particular category).
  let orphfStatus = 'unchecked', orphfMatchedName = null
  if (orphf) {
    const { data: spcRow } = await supabase.from('hk_small_practice_clinics')
      .select('phf_name').eq('phf_num', orphf).maybeSingle()
    if (spcRow) {
      orphfStatus = 'matched'; orphfMatchedName = spcRow.phf_name
    } else {
      const { data: licensedRow } = await supabase.from('hk_licensed_facilities')
        .select('phf_name').eq('phf_num', orphf).maybeSingle()
      if (licensedRow) { orphfStatus = 'matched'; orphfMatchedName = licensedRow.phf_name }
      else orphfStatus = 'no_match'
    }
  }

  const overallStatus = (brStatus === 'matched' || orphfStatus === 'matched')
    ? ((brn && brStatus !== 'matched') || (orphf && orphfStatus !== 'matched') ? 'partial' : 'verified')
    : 'unverified'

  // Per your call: once "never matched a real registry" attempts cross
  // 10% of everyone ever checked, letting the self-declared-name
  // fallback through stops being a reasonable continuity-of-care
  // tradeoff - past that point it reads as more scam surface than
  // genuine registry-coverage gap. Past the threshold, routes to a
  // human (in-person) verification instead, same as anyone who can't
  // pass this gate at all. Gated on a minimum sample size so a handful
  // of early legitimate gaps can't trip this before there's a real
  // signal - deliberately not persisted, since a blocked attempt isn't
  // a real clinic record worth cluttering the outreach tracker with.
  if (overallStatus === 'unverified') {
    const { count: totalCount } = await supabase.from('verified_clinics').select('id', { count: 'exact', head: true })
    const { count: unverifiedCount } = await supabase.from('verified_clinics').select('id', { count: 'exact', head: true }).eq('overall_status', 'unverified')
    const sampleSize = (totalCount || 0) + 1
    const rate = ((unverifiedCount || 0) + 1) / sampleSize
    if (sampleSize >= 10 && rate >= 0.10) {
      return res.status(200).json({
        status: 'BLOCKED',
        message: 'This registration number could not be matched to a real clinic registry, and too many unverifiable attempts have come through this way recently. Please contact Medsa directly so we can verify your clinic in person.',
      })
    }
  }

  const now = new Date()
  const reVerifyAfter = new Date(now.getTime() + REVERIFY_DAYS*24*60*60*1000)

  // Outreach tracking: carry the prior visit_count forward on a repeat
  // clinic instead of resetting it every time this endpoint actually
  // runs a fresh check (expired window, or first visit ever).
  const priorRow = brn ? existingBrnRow : existingOrphfRow
  const record = {
    business_registration_number: brn, orphf_registration_code: orphf,
    clinic_name_declared: clinicNameDeclared || null,
    clinic_name_matched_br: brMatchedName, clinic_name_matched_orphf: orphfMatchedName,
    br_status: brStatus, orphf_status: orphfStatus, overall_status: overallStatus,
    first_verified_at: now.toISOString(), last_checked_at: now.toISOString(),
    re_verify_after: reVerifyAfter.toISOString(), raw_br_response: brRaw,
    visit_count: (priorRow?.visit_count || 0) + 1, last_seen_at: now.toISOString(),
  }

  // Real bug found live-testing: this used to also write
  // business_reg_doc_path/orphf_licence_doc_path, columns that were never
  // actually added to this table (no caller ever sent them either - the
  // doc-upload idea here was shelved before the table caught up). Every
  // insert/upsert below failed silently (error was never checked), so
  // verified_clinics never actually got a row, result.id was always
  // undefined, and every caller downstream (the /share OTP flow, the
  // 90-day "system remembers" cache) silently degraded to "no record".
  let savedRow = null
  const query = brn
    ? supabase.from('verified_clinics').upsert(record, { onConflict: 'business_registration_number' }).select().maybeSingle()
    // ORPHF-only clinics have no BRN to upsert against - update the same
    // row found above if a dedup target already exists (whether or not
    // its re-verify window was still fresh), otherwise insert fresh.
    : existingOrphfRow
      ? supabase.from('verified_clinics').update(record).eq('id', existingOrphfRow.id).select().maybeSingle()
      : supabase.from('verified_clinics').insert(record).select().maybeSingle()
  const { data, error: saveErr } = await query
  if (saveErr) {
    return res.status(500).json({ status: 'ERROR', message: 'Could not save the verification result.' })
  }
  savedRow = data

  return res.status(200).json({ status: 'CHECKED', ...(savedRow || record) })
}
