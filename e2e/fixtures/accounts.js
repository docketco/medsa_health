// Dedicated test-only accounts that already exist in the environment this
// suite points at (see e2e/playwright.config.js for which one that is).
// These are not real customers and not production secrets - they are the
// same seeded accounts already shared in the QA checklist artifact, kept
// here as the single source of truth so a test file never hardcodes one
// inline. Every value can still be overridden by an environment variable
// of the same name (see e2e/README.md), which is the right way to point
// this at a different test account or environment without editing code.

function env(name, fallback) {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

module.exports = {
  insurer: {
    email: env('E2E_INSURER_EMAIL', 'test-insurer@medsa.health'),
    password: env('E2E_INSURER_PASSWORD', 'TestInsurer123!'),
    name: 'Test Insurer Co',
  },

  // Captive agent - can reach My Plans, cannot reach My Insurers (only one
  // appointment, so there's nothing to compare against there).
  agentCaptive: {
    email: env('E2E_AGENT_CAPTIVE_EMAIL', 'test-agent@medsa.health'),
    password: env('E2E_AGENT_CAPTIVE_PASSWORD', 'TestAgent123!'),
  },

  // Independent agent - appointed with more than one insurer, so My
  // Insurers is reachable/meaningful for this one specifically.
  agentIndependent: {
    email: env('E2E_AGENT_INDEPENDENT_EMAIL', 'marcus.ho@example.com'),
    password: env('E2E_AGENT_INDEPENDENT_PASSWORD', 'TestIndependent123!'),
  },

  // Test Insurer Co's round-robin pool is deliberately kept to exactly
  // these two agents for clean, deterministic round-robin assertions.
  roundRobinAgentA: {
    email: env('E2E_RR_AGENT_A_EMAIL', 'fiona.leung@example.com'),
    password: env('E2E_RR_AGENT_A_PASSWORD', 'TestFiona123!'),
  },
  roundRobinAgentB: {
    email: env('E2E_RR_AGENT_B_EMAIL', 'agentb@gmaill.com'), // sic - real address on file, not a typo
    password: env('E2E_RR_AGENT_B_PASSWORD', 'TestAgentB123!'),
  },

  // Patient login is HKID + phone number only - there is no password field
  // on this flow (PatientApp.jsx ~line 11344 flags this itself as a stand-in
  // for a real password/SMS-OTP login). This is the main guardian test
  // account ("ikea  kau") already used throughout the QA checklist's Kids/
  // Guardian test profiles - signup itself is covered by a dedicated spec
  // instead of a fixed login, since that flow is the thing under test.
  patient: {
    hkid: env('E2E_PATIENT_HKID', 'Y5656567'),
    phone: env('E2E_PATIENT_PHONE', '45675434565'),
  },

  // medsa-admin has no login form of its own at all - middleware.js gates
  // the whole route with HTTP Basic Auth (ADMIN_GATE_PASSWORD), so this is
  // passed as httpCredentials on the browser context, not typed into a
  // page. username can be anything; only the password is actually checked.
  admin: {
    httpUsername: env('E2E_ADMIN_GATE_USERNAME', 'admin'),
    httpPassword: env('E2E_ADMIN_GATE_PASSWORD', ''),
  },
};
