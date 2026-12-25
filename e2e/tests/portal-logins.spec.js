// Smoke tests for the password-based portals (agent/insurer/underwriter).
// These don't assert deep feature behaviour - just that a known-good
// account can actually get past its own login screen and land somewhere
// real, which is the single most disruptive kind of regression (a typo'd
// RPC name, a renamed column) and the cheapest thing to catch automatically.
const { test, expect } = require('@playwright/test');
const accounts = require('../fixtures/accounts');
const { loginAgent, loginInsurer, loginUnderwriter } = require('../helpers/login');

test('agent (captive) can sign in to /agent-portal', async ({ page }) => {
  await loginAgent(page, accounts.agentCaptive);
  await expect(page.getByPlaceholder(/password/i)).toHaveCount(0, { timeout: 15_000 });
});

test('agent (independent) can sign in to /agent-portal', async ({ page }) => {
  await loginAgent(page, accounts.agentIndependent);
  await expect(page.getByPlaceholder(/password/i)).toHaveCount(0, { timeout: 15_000 });
});

test('insurer can sign in to /insurer-portal', async ({ page }) => {
  await loginInsurer(page, accounts.insurer);
  await expect(page.getByPlaceholder(/password/i)).toHaveCount(0, { timeout: 15_000 });
  // Thread G: the insurer-portal nav is deliberately trimmed - no
  // Payments/Preauth/Teams tabs should exist at all.
  await expect(page.getByText(/^payments$/i)).toHaveCount(0);
  await expect(page.getByText(/^preauth$/i)).toHaveCount(0);
});

test('wrong agent password is rejected, not silently accepted', async ({ page }) => {
  await loginAgent(page, { email: accounts.agentCaptive.email, password: 'definitely-wrong-password' });
  // Still on a password field somewhere (login failed) - the exact error
  // copy isn't pinned here on purpose, just that it didn't let us through.
  await expect(page.getByPlaceholder(/password/i)).toBeVisible({ timeout: 15_000 });
});
