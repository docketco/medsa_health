// lib/physicalCardPricing.js
// ─────────────────────────────────────────────────────────────────────────────
// Used by create_physical_card_checkout.js - one place for the price, kept
// separate from the handler for clarity, same pattern as lib/bumpPricing.js.
//
// Intentionally unset until a real price is confirmed - same "refuse rather
// than invent" pattern as BUMP_PRICE_HKD and GUARDIAN_PACKAGE_PRICE_HKD were
// before those were decided. Real money, so this never falls back to a
// guessed number. Covers print + postage for one courtesy card; a reasonable
// anchor once you're ready to pick a number: Pregnancy Pics' own one-time
// unlocks in HK run HK$38-313, so somewhere in the HK$30-80 range is in line
// with what HK consumers already pay for a single physical/unlock item like
// this - not a recommendation, just the comparable found while researching
// Bump pricing.
// ─────────────────────────────────────────────────────────────────────────────
export const PHYSICAL_CARD_PRICE_HKD = null
