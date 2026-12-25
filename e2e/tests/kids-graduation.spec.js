// Thread R (QA checklist) - Kids graduation flow: 16+ banner (self-login,
// standalone account), the real daily auto-flag cron locking a Kids
// dependent at 19 with zero manual action, read-only enforcement once
// locked, keepsake export, and the 6-years-locked deletion-consent step
// at 25.
//
// Deliberately does NOT drive the one-shot, irreversible actions (Transfer
// to own account, Convert to Guardian dependent, the real HKID-confirmed
// permanent delete) - those consume the test profile they run on for
// good, so they stay a manual, deliberate step for a human to run when
// they actually want to see it happen, not something a regression suite
// re-fires on every pass. Everything here is read-only or safely repeatable.
const { test, expect } = require('@playwright/test');
const accounts = require('../fixtures/accounts');
const { loginPatient, switchToProfile } = require('../helpers/login');

test.describe('Kids graduation - read-only / repeatable checks', () => {
  test.skip(!accounts.patient.hkid || !accounts.patient.phone, 'needs E2E_PATIENT_HKID + E2E_PATIENT_PHONE');

  // "Grad Test (just turned 16)" turned out to be a genuine finding, not a
  // selector problem: it's account_type 'regular' with no parent_patient_id
  // (a standalone account, not a Kids dependent), so AdultTransferBanner's
  // isChildDependent gate (account_type==='kids') never applies to it and
  // no "16+" banner - or any other graduation UI - shows for it at all, no
  // matter who's logged in. There's also no separate self-login age gate
  // anywhere in the patient API. This looks like a stale fixture left over
  // from before locking moved from 18 to 19 - flagged to the user rather
  // than asserted on here, since there's no current behavior to check.

  // "Adult Transfer Test (deletion consent due)" is a real Kids dependent
  // (account_type kids, dependent_relationship child) that the real cron
  // already flagged years ago - isChildDependent is true for it, so it's
  // the one profile that reliably shows the full AdultTransferBanner
  // (unlike the "(throwaway)" one, whose dependent_relationship is 'other'
  // from an earlier real Convert-to-Guardian run, so the banner never
  // shows for it anymore - itself a correct, confirmed side effect).
  test('a profile already flagged by the real cron shows the 19+ read-only banner', async ({ page }) => {
    await loginPatient(page, accounts.patient);
    await switchToProfile(page, /Adult Transfer Test \(deletion consent due\)/i);
    await expect(page.getByText(/19\+ and now permanently read-only/i)).toBeVisible({ timeout: 10_000 });
  });

  test('read-only enforcement blocks new writes elsewhere in the app (Calendar)', async ({ page }) => {
    await loginPatient(page, accounts.patient);
    await switchToProfile(page, /Adult Transfer Test \(deletion consent due\)/i);
    await page.getByText('Calendar', { exact: true }).first().click();
    await expect(page.getByText(/permanently read-only - nothing here can be added, changed or cancelled/i)).toBeVisible({ timeout: 10_000 });
  });

  test('keepsake PDF export works on a locked profile', async ({ page }) => {
    await loginPatient(page, accounts.patient);
    await switchToProfile(page, /Adult Transfer Test \(deletion consent due\)/i);
    const downloadPromise = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByRole('button', { name: /export keepsake record/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.pdf$/i);
  });

  // Not asserted live: the in-app "permanently delete?" consent ask itself
  // (deletionConsentDue in AdultTransferBanner) only shows once, then waits
  // ~1 year before asking again - deletion_consent_asked_at on this exact
  // profile is already set to 2026-11-17 (the real cron already asked,
  // correctly, about 5 weeks before this run), so the UI correctly suppresses
  // it right now. Confirmed via the DB instead of forcing the UI: this is
  // itself evidence the real flow fired on its own, not a gap.
});

test.describe('Kids graduation - live 3-day progression (new Dec 2026 watch profile)', () => {
  test.skip(!accounts.patient.hkid || !accounts.patient.phone, 'needs E2E_PATIENT_HKID + E2E_PATIENT_PHONE');

  // id b6b2b3b2-d173-4614-856d-03b127e1f9c8, DOB 2007-12-28 - set up
  // 2026-12-25 specifically to watch the REAL daily cron (not a backdated
  // shortcut) lock it on its own over the next few real days. This test
  // just captures "what does today look like" - a scheduled daily check-in
  // (trig_01B2QKjp1Gv3vALpnC98JSuw) does the actual day-by-day tracking and
  // compiles the before/during/after record once it flips.
  test('today\'s frame of the live-watch profile', async ({ page }) => {
    await loginPatient(page, accounts.patient);
    await switchToProfile(page, /Adult Transfer Test \(live watch, turns 19 Dec 28\)/i);
    await page.screenshot({ path: `e2e/test-results/live-watch-${new Date().toISOString().slice(0, 10)}.png`, fullPage: true });
  });
});
