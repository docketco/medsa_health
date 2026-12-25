# Medsa Health &mdash; End-to-end test suite

This is a real, click-through regression suite: it drives a Chromium
browser against a genuinely live copy of the app (production, by default
&mdash; see "Where this runs" below) using a handful of dedicated test
accounts that already exist there. It is **not** a mock/stub test of the
app's code; it's the automated version of the manual click-through testing
that used to be the only way to catch "did something I didn't touch
quietly break."

It exists to answer one question after every round of changes: **did
anything that used to work stop working?** It is a companion to, not a
replacement for, the QA checklist artifact (the one with checkboxes you
click through yourself) &mdash; that artifact is still the place for
subjective calls (does this look right, does this read well in Chinese)
and anything this suite can't safely automate (see below). This suite is
for the mechanical, repeatable part: does the flow still work exactly the
way it did when it was last verified.

## Running it

```bash
npm install                 # once, picks up @playwright/test
npm run test:e2e            # run everything, headless
npm run test:e2e:ui         # interactive mode - watch it click through live
npm run test:e2e:report     # open the HTML report from the last run
```

Run one file or one test by name:

```bash
npx playwright test --config=e2e/playwright.config.js e2e/tests/portal-logins.spec.js
npx playwright test --config=e2e/playwright.config.js -g "no longer in use"
```

## Where this runs

By default, every test runs against `https://www.medsa.health` &mdash; real
production, using the dedicated test accounts in `e2e/fixtures/accounts.js`
(the same ones already listed in the QA checklist artifact). Point it
somewhere else (a preview deployment, a staging environment, if one gets
set up later) with:

```bash
E2E_BASE_URL=https://your-preview-url.vercel.app npm run test:e2e
```

Every account in `fixtures/accounts.js` can also be overridden by an
environment variable of the same name (`E2E_AGENT_CAPTIVE_EMAIL`, etc.) -
useful for running against a different set of seeded test accounts without
editing code.

A few specs need credentials this suite doesn't ship a default for, and
skip themselves automatically when they're unset rather than failing the
whole run over a missing secret:
- `E2E_ADMIN_GATE_PASSWORD` (+ optional `E2E_ADMIN_GATE_USERNAME`) - the
  real `ADMIN_GATE_PASSWORD` value, for medsa-admin's HTTP Basic Auth
  (there is no DOM login to fill in here - see `middleware.js`).
- `E2E_STAFF_NAME` / `E2E_STAFF_PASSWORD` - a real `staff_credentials`
  doctor/nurse account, for the verified medical-scan login.
- `E2E_PATIENT_HKID` / `E2E_PATIENT_PHONE` - a dedicated patient test
  account (patient login has no password at all, see
  `helpers/login.js#loginPatient`).

## Why only Chromium, and why workers default low

This environment ships one pre-built browser (Chromium) - the config only
defines a `chromium` project so the suite doesn't try to launch a browser
that isn't there. If you're running this somewhere with Firefox/WebKit
available too, feel free to add projects for them in
`e2e/playwright.config.js`.

Workers default to 1, i.e. serial (`E2E_WORKERS` to override) because this
suite runs against **shared, persistent test accounts**, not a
freshly-seeded database per test. Two tests that both touch, say, the
round-robin agent pool, or the one Guardian profile sitting at exactly 4
dependants, can step on each other if they run at the same literal moment -
confirmed directly while building this: 2 workers caused real flakiness
even on plain logins (a "Sign in" button stayed disabled under concurrent
load, but worked instantly alone). As more areas get their own dedicated,
disposable test data, it's safe to raise this.

## What this suite is good at, and what it still can't do

**Good at, and what's actually covered today:**
- Full multi-screen flows: filling forms, following redirects, asserting
  the right text/state appears.
- Multi-actor scenarios (two independent browser contexts in one test -
  e.g. an agent in one, a patient in another, checking both sides of a
  referral or an inquiry).
- Reading the on-screen dev-visible one-time codes (no live SMS/email
  provider needed) - see `e2e/helpers/otp.js`.
- Stripe test-mode payments (card `4242 4242 4242 4242`).
- Catching silent failures a human skim would miss: console errors, failed
  network requests, a button that LOOKS fine but 404s.

**Still needs a human, or a workaround, and why:**
- **Camera-based QR scanning.** A few flows (medical-scan, Medsa Share)
  expect a camera to scan a real QR code. Rather than faking a camera feed,
  specs that hit this either (a) extract the token/URL the QR encodes
  directly (via a Supabase lookup or a visible data attribute) and navigate
  there, which is a legitimate but *not identical* substitute for the real
  camera path, or (b) are left as manual-only steps, clearly commented as
  such in the spec file. Check the comment at the top of each such spec.
- **Visual/design judgment.** This suite asserts that the right text and
  elements exist - it does not judge whether a screen looks good, whether
  spacing feels right, or whether Chinese copy reads naturally. Where that
  matters, a spec takes a screenshot (saved under `test-results/` on
  failure, or deliberately via `page.screenshot()` where noted) so a human
  can review it without re-clicking through themselves - but the "does
  this look right" call itself still belongs to a person.
- **Real external systems.** Anything that depends on an actual government
  registry lookup, a live SMS/email provider once one is connected, or a
  real Stripe Dashboard reconciliation is outside what this suite checks -
  those need the manual steps in the QA checklist artifact instead.

## Layout

```
e2e/
  playwright.config.js     - base URL, workers, reporters
  fixtures/
    accounts.js            - the dedicated test accounts (env-overridable)
  helpers/
    otp.js                 - reads the dev-visible one-time code off the page
    login.js                - one function per role: loginAsPatient(), loginAsAgent(), ...
    multiContext.js         - spins up a second independent browser session (for two-actor flows)
  tests/
    *.spec.js               - one file per feature area, named to match the
                               QA checklist thread it covers where one exists
                               (e.g. medical-scan-domain-gate.spec.js covers
                               Threads X and Z)
```

Current coverage: `public-pages.spec.js` (Thread A, retired static pages +
home page), `portal-logins.spec.js` (agent/insurer login regressions, the
insurer-portal nav trim), `medical-scan-domain-gate.spec.js` (Threads X/Z -
the institutional-email hard gate against `contracted_scan_domains`, plus
the Scan Domains admin tab and a credentialed doctor/nurse login, both
skip-guarded behind env vars if their credentials aren't supplied).

## Extending coverage

This first pass covers this round's new features end-to-end, plus a core
slice of the oldest/highest-traffic flows as a regression safety net - it
is **not** a 1:1 port of every thread in the QA checklist artifact yet.
The checklist is the map of what full coverage looks like; add a spec file
per remaining thread as time allows, reusing the helpers above rather than
re-deriving login/OTP logic per file. Prioritise whatever area is about to
change next - a spec written right before a round of changes to that area
is worth more than one written long after.

When you (the person, not Claude) find a real bug by manually testing
something this suite doesn't cover yet, the most useful thing to do is ask
for a regression spec covering exactly that bug to be added alongside the
fix - that's how this suite actually earns its keep over time, rather than
freezing as a snapshot of today.
