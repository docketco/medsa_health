// lib/validators.js
// ─────────────────────────────────────────────────────────────────────────────
// Shared format checks for optional contact fields across onboarding/signup
// forms (insurer onboarding, clinic/institution/agent signup, etc.) - none of
// these fields are required, so both return true for empty/missing input;
// they only catch a value that's actually there but obviously not a real
// email/phone (e.g. "yes@" or "yyyyyyyyyyy" slipping straight into the DB
// with zero pushback, confirmed live in production).
// ─────────────────────────────────────────────────────────────────────────────

export function isValidEmail(value) {
  const v = (value || '').trim()
  if (!v) return true
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
}

export function isValidPhone(value) {
  const v = (value || '').trim()
  if (!v) return true
  if (!/^[0-9+\-().\s]+$/.test(v)) return false
  const digits = v.replace(/\D/g, '')
  return digits.length >= 7 && digits.length <= 15
}
