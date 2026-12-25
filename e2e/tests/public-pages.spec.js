// Thread A (QA checklist) - public, no-login pages. Needs no test
// credentials at all, so this is always safe to run unattended.
const { test, expect } = require('@playwright/test');

const RETIRED_STATIC_PAGES = ['/institution', '/insurer-signup', '/claim-submit', '/claim-review'];

for (const path of RETIRED_STATIC_PAGES) {
  test(`${path} shows the static "no longer in use" notice, no auth prompt`, async ({ page, baseURL }) => {
    const response = await page.goto(`${baseURL}${path}`);
    // The real regression this guards: /institution was wrongly left in
    // middleware.js's admin-gate matcher after being archived, so it 401'd
    // with a browser-native Basic Auth prompt instead of rendering this
    // notice (found + fixed Dec 25, see middleware.js and the QA checklist's
    // Thread A step for the same fix).
    expect(response.status(), `${path} should respond 200, not get caught by the admin gate`).toBe(200);
    await expect(page.getByText(/no longer (in use|available)/i)).toBeVisible();
  });
}

test('home page shows both portal entry points', async ({ page }) => {
  // No <title> is set anywhere in the app (checked pages/_document.js,
  // pages/_app.js) - that's pre-existing, not a regression to assert on,
  // so this checks real visible content instead.
  await page.goto('/');
  await expect(page.getByText(/patient portal/i).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/practitioner portal/i).first()).toBeVisible();
});
