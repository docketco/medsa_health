// Threads Z + X's responder step: /medical-scan's "I'm staff at a
// contracted institution" path must be a hard gate against
// contracted_scan_domains, not the soft warning it used to be (that used
// to let ANY email domain on the internet into a full scan session - a
// real security gap, found and fixed this round). This test exercises the
// gate itself; it does not need a real inbox since the OTP always
// degrades to an on-screen dev code when no email provider is connected.
//
// The admin-side half (adding/toggling a domain in medsa-admin's Scan
// Domains tab) needs ADMIN_GATE_PASSWORD - skipped automatically if it
// isn't set, rather than failing the whole suite over a missing secret.
const { test, expect } = require('@playwright/test');
const accounts = require('../fixtures/accounts');
const { getDevOtpCode } = require('../helpers/otp');

test.describe('medical-scan institutional-email hard gate', () => {
  test('a domain with no contract is flatly refused, no code sent', async ({ page }) => {
    await page.goto('/medical-scan');
    await page.getByText(/contracted institution/i).click();
    const rejectedDomain = `e2e-unknown-${Date.now()}.example`;
    await page.getByPlaceholder(/@/i).fill(`staff@${rejectedDomain}`);
    await page.getByRole('button', { name: /send/i }).click();

    // Hard gate = refused outright, never a code to read back - if this
    // regresses to the old soft-warning behavior, a dev code banner would
    // appear here instead. Exact string from send_institutional_otp.js.
    await expect(page.getByText(/No live .*provider/i)).toHaveCount(0, { timeout: 10_000 });
    await expect(page.getByText(/isn't on a contracted institution's list yet/i)).toBeVisible({ timeout: 10_000 });
  });

  test('a pre-seeded contracted domain (fd.gov.hk) is accepted and sends a code', async ({ page }) => {
    await page.goto('/medical-scan');
    await page.getByText(/contracted institution/i).click();
    await page.getByPlaceholder(/@/i).fill(`staff-e2e-${Date.now()}@fd.gov.hk`);
    await page.getByRole('button', { name: /send/i }).click();

    const code = await getDevOtpCode(page);
    expect(code).toMatch(/^\d{6}$/);

    await page.getByPlaceholder(/6-digit code/i).fill(code);
    await page.getByRole('button', { name: /verify/i }).click();
    await expect(page.getByText(/verified/i)).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('medical-scan verified doctor/nurse login', () => {
  test.skip(!process.env.E2E_STAFF_NAME || !process.env.E2E_STAFF_PASSWORD,
    'needs E2E_STAFF_NAME + E2E_STAFF_PASSWORD for a real staff_credentials doctor/nurse account');

  test('a credentialed doctor/nurse can sign in and reach the verified screen', async ({ page }) => {
    const { loginMedicalScanProfessional } = require('../helpers/login');
    await loginMedicalScanProfessional(page, { name: process.env.E2E_STAFF_NAME, password: process.env.E2E_STAFF_PASSWORD });
    await expect(page.getByText(/verified as/i)).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('medsa-admin Scan Domains', () => {
  test.skip(!process.env.E2E_ADMIN_GATE_PASSWORD, 'ADMIN_GATE_PASSWORD not supplied - set E2E_ADMIN_GATE_PASSWORD to run this');

  test.use({
    httpCredentials: {
      username: accounts.admin.httpUsername,
      password: accounts.admin.httpPassword,
    },
  });

  test('pre-seeded government domains show active in Scan Domains', async ({ page }) => {
    await page.goto('/medsa-admin');
    await page.getByText(/scan domains/i).click();
    await expect(page.getByText('fd.gov.hk')).toBeVisible();
    await expect(page.getByText('ha.org.hk')).toBeVisible();
  });

  test('a newly added, then deactivated, domain is refused by the OTP gate', async ({ page, context }) => {
    const testDomain = `e2e-test-${Date.now()}.hk`;

    // The "Add a contracted domain" form is always on screen, no separate
    // trigger button to open it first.
    await page.goto('/medsa-admin');
    await page.getByText(/scan domains/i).click();
    await page.getByPlaceholder('institution.org.hk').fill(testDomain);
    await page.getByPlaceholder('Institution name').fill('E2E Test Hospital');
    await page.getByPlaceholder(/who verified the signed contract/i).fill('E2E Suite');
    await page.getByRole('button', { name: /add domain/i }).click();
    await expect(page.getByText(testDomain)).toBeVisible();

    // New tab, no admin auth needed for /medical-scan itself.
    const scanPage = await context.newPage();
    await scanPage.goto('/medical-scan');
    await scanPage.getByText(/contracted institution/i).click();
    await scanPage.getByPlaceholder(/@/i).fill(`staff@${testDomain}`);
    await scanPage.getByRole('button', { name: /send/i }).click();
    await expect(scanPage.getByText(/No live .*provider/i)).toBeVisible({ timeout: 10_000 });
    await scanPage.close();

    // Toggle it inactive (nearest ancestor div holding both the domain text
    // and its own Deactivate button, regardless of exact nesting depth),
    // confirm the gate now refuses it.
    const card = page.getByText(testDomain).locator('xpath=ancestor::div[.//button][1]');
    await card.getByRole('button', { name: /deactivate/i }).click();
    await expect(card.getByRole('button', { name: /reactivate/i })).toBeVisible();

    const scanPage2 = await context.newPage();
    await scanPage2.goto('/medical-scan');
    await scanPage2.getByText(/contracted institution/i).click();
    await scanPage2.getByPlaceholder(/@/i).fill(`staff@${testDomain}`);
    await scanPage2.getByRole('button', { name: /send/i }).click();
    await expect(scanPage2.getByText(/No live .*provider/i)).toHaveCount(0, { timeout: 10_000 });
    await scanPage2.close();
  });
});
