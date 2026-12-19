// lib/openFdaLookup.js
// ─────────────────────────────────────────────────────────────────────────────
// Thin client for openFDA's drug label endpoint (api.fda.gov/drug/label.json)
// - the U.S. FDA's own public data on real approved drug labeling, free and
// keyless (an OPENFDA_API_KEY env var is used if set, for openFDA's higher
// rate limit, but nothing here requires one). Built to replace an unbacked
// "dangerous drug" list in scan_ingredient_label.js - see that file's header
// comment for the full reasoning.
// Every call is capped with a short timeout and never throws past its own
// boundary - a miss, a timeout, or openFDA being unreachable all just mean
// "no FDA label flag for this one," never an error that blocks the scan.
// ─────────────────────────────────────────────────────────────────────────────

const TIMEOUT_MS = 4000
const WARNING_FIELDS = ['boxed_warning', 'warnings', 'warnings_and_cautions', 'contraindications']

async function fetchOpenFdaLabel(ingredient) {
  const term = ingredient.trim().replace(/"/g, '')
  if (term.length < 3) return null
  const apiKeyParam = process.env.OPENFDA_API_KEY ? `&api_key=${encodeURIComponent(process.env.OPENFDA_API_KEY)}` : ''
  const query = encodeURIComponent(`openfda.substance_name:"${term}"`)
  const url = `https://api.fda.gov/drug/label.json?search=${query}&limit=1${apiKeyParam}`

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(url, { signal: controller.signal })
    if (!res.ok) return null // includes openFDA's own 404 for "no matches" - not an error, just a miss
    const json = await res.json()
    const result = json?.results?.[0]
    if (!result) return null

    for (const field of WARNING_FIELDS) {
      const text = Array.isArray(result[field]) ? result[field][0] : null
      if (text && text.trim()) {
        return { field, text: text.trim().slice(0, 500) }
      }
    }
    return null
  } catch {
    return null // timeout, network error, or malformed response - silently skip, never block the scan
  } finally {
    clearTimeout(timer)
  }
}

const FIELD_LABELS = {
  boxed_warning: 'FDA boxed warning',
  warnings: 'FDA warning',
  warnings_and_cautions: 'FDA warnings and cautions',
  contraindications: 'FDA contraindication',
}

// Looks up each distinct ingredient against openFDA's real drug-label data
// and returns flags in the same shape buildFlags already produces, capped
// to the first `maxLookups` ingredients so one long label can't fire off
// dozens of outbound requests per scan.
export async function lookupOpenFdaWarnings(ingredients, maxLookups = 12) {
  const distinct = [...new Set(ingredients.map(i => (i || '').trim()).filter(i => i.length >= 3))].slice(0, maxLookups)
  const results = await Promise.allSettled(distinct.map(async ingredient => ({ ingredient, hit: await fetchOpenFdaLabel(ingredient) })))

  const flags = []
  for (const r of results) {
    if (r.status !== 'fulfilled' || !r.value.hit) continue
    const { ingredient, hit } = r.value
    flags.push({
      ingredient, matchedAgainst: 'openfda_label',
      detail: `${FIELD_LABELS[hit.field] || 'FDA label note'} on file for this ingredient (via openFDA, the U.S. FDA's public drug labeling data): "${hit.text}"`,
    })
  }
  return flags
}
