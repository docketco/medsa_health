// @ts-check
const { defineConfig, devices } = require('@playwright/test');

// This suite runs against a real, already-live environment (production,
// unless E2E_BASE_URL points somewhere else) using a small set of
// dedicated test accounts that already exist there - it is not a
// from-scratch fixture environment. That has two consequences for how
// this file is written:
//
// 1. Only `chromium` is configured, because that is the one browser this
//    environment ships pre-built (see CLAUDE.md / e2e/README.md) - adding
//    firefox/webkit projects here would just fail to launch wherever that
//    assumption doesn't hold.
// 2. Workers default to 1 (serial). Several specs touch the SAME shared
//    test accounts (e.g. the round-robin agent pool, or a single Guardian
//    test profile) - running too many of those in true parallel risks one
//    test's setup colliding with another's assertions, not because the app
//    is broken but because two tests stepped on the same row at once.
//    Confirmed directly: 2 workers caused real, reproducible flakiness on
//    plain agent-portal logins running concurrently (a "Sign in" button
//    stayed disabled the whole 15s action timeout under that load, but
//    passed instantly alone) - this isn't about app correctness, so 1 is
//    the honest default until areas get isolated test data of their own.
//    Raise E2E_WORKERS once that's true for the areas you're running.

const BASE_URL = process.env.E2E_BASE_URL || 'https://www.medsa.health';

module.exports = defineConfig({
  testDir: './tests',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 1,
  workers: process.env.E2E_WORKERS ? Number(process.env.E2E_WORKERS) : 1,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
  ],
  outputDir: 'test-results',
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
