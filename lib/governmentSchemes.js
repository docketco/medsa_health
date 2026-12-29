// lib/governmentSchemes.js
// ─────────────────────────────────────────────────────────────────────────────
// Was 4 separately hardcoded checkbox lists (clinic-signup.jsx,
// medsa-admin.jsx's ClinicsTab, ClinicOpsApp.jsx's per-doctor onboarding)
// plus a 4th, independent allowlist on the read side (PatientApp.jsx's
// doctor-search badges) that silently dropped any scheme not in its own
// copy - so a scheme recorded anywhere else never actually reached a
// patient's screen. One shared list now; adding #9 is a one-file change.
//
// This still isn't every HK government subsidy scheme and never will be -
// new ones launch over time, and listing every one up front isn't what
// gates a clinic signing up. The signup/onboarding forms that use this
// never require picking any of these, and each also offers a free-text
// "Other" field alongside it for anything not listed here yet.
// ─────────────────────────────────────────────────────────────────────────────

export const GOVERNMENT_SCHEMES = [
  ['cdcc', 'Chronic Disease Co-Care (CDCC) Pilot Scheme'],
  ['dhc_network', 'District Health Centre (DHC) Network'],
  ['ehcv', 'Elderly Health Care Voucher (EHCV)'],
  ['vaccination_subsidy', 'Vaccination Subsidy Scheme (VSS)'],
  ['gopc_ppp', 'General Out-patient Clinic Public-Private Partnership (GOPC PPP)'],
  ['colorectal_screening', 'Colorectal Cancer Screening Programme'],
  ['cervical_screening', 'Cervical Screening Programme'],
  ['hpv_vaccination', 'HPV Vaccination Subsidy'],
]

export const GOVERNMENT_SCHEME_LABELS = Object.fromEntries(GOVERNMENT_SCHEMES)
