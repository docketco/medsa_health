// Every OTP-bearing flow in the app (medical-scan responder, /share,
// agent/staff onboarding, etc.) degrades the same honest way when no live
// SMS/email provider is connected: it shows the dev-only code inline,
// preceded by text matching "No live ... provider". One shared reader
// instead of one bespoke selector per flow.

async function getDevOtpCode(page) {
  const banner = page.locator('text=/No live .*provider/i').first();
  await banner.waitFor({ state: 'visible' });
  const code = await banner.locator('strong, b').first().innerText();
  return code.trim();
}

module.exports = { getDevOtpCode };
