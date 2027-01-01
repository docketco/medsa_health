// pages/api/agent/self_signup.js
// ─────────────────────────────────────────────────────────────────────────────
// DISABLED per your call: cold self-signup picked its own password and
// was in immediately, with only a non-blocking "pending" license check
// afterward (pending never blocked login - see AgentVerificationTab's
// own header comment in medsa-admin.jsx) - of no use to an agent with
// no insurer relationship, and no real review gate either. The route is
// disabled here too, not just its page (pages/agent-signup.jsx) - a
// dead page with a live route behind it was the exact gap
// /api/insurer/signup.js had before this round closed it.
// The real, working path is an insurer onboarding the people they
// actually want, via /api/agent/onboard.js (issues a real temp password,
// forces a change) - left untouched, same as the already-verified
// agents this change doesn't retroactively affect.
// ─────────────────────────────────────────────────────────────────────────────

export default async function handler(req, res) {
  return res.status(410).json({ status: 'ERROR', message: 'Self-serve agent sign-up is no longer available - ask your insurer or team to add you.' })
}
