// One function per role. Nothing in this app's login forms carries a
// name/id/data-testid - every field is a bare styled <input> with only a
// placeholder - so selectors here go by placeholder/role/text, same as a
// real user would. Keep these as the single place a selector lives if the
// markup ever changes. baseURL defaults to '' (relative to the config's
// own baseURL) - only pass one explicitly for a multi-actor test using a
// second context pointed somewhere else.

async function loginAgent(page, { email, password }, baseURL = '') {
  await page.goto(`${baseURL}/agent-portal`);
  await page.getByPlaceholder(/email/i).fill(email);
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in/i }).click();
}

async function loginInsurer(page, { email, password }, baseURL = '') {
  await page.goto(`${baseURL}/insurer-portal`);
  await page.getByPlaceholder(/email/i).fill(email);
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in/i }).click();
}

async function loginUnderwriter(page, { email, password }, baseURL = '') {
  await page.goto(`${baseURL}/underwriter-portal`);
  await page.getByPlaceholder(/email/i).fill(email);
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in/i }).click();
}

async function loginClaimsApprover(page, { email, password }, baseURL = '') {
  await page.goto(`${baseURL}/claims-portal`);
  await page.getByPlaceholder(/email/i).fill(email);
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in/i }).click();
}

// ClinicOps staff login is multi-stage: pick your name from a clickable
// list (a styled <div>, not a real <button>), then enter your password.
async function loginClinicStaff(page, { name, password }, baseURL = '') {
  await page.goto(`${baseURL}/clinic-ops`);
  await page.getByText(name, { exact: false }).first().click();
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in|confirm|continue/i }).click();
}

// /medical-scan's "I'm a doctor or nurse" path - same pick-name-then-password
// shape as ClinicOps staff login, a separate session from it though
// (medical_scan_sessions, not the ClinicOps one). The entry card is a plain
// clickable <div>, not a real <button>.
async function loginMedicalScanProfessional(page, { name, password }, baseURL = '') {
  await page.goto(`${baseURL}/medical-scan`);
  await page.getByText(/doctor or nurse/i).click();
  await page.getByText(name, { exact: false }).first().click();
  await page.getByPlaceholder(/password/i).fill(password);
  await page.getByRole('button', { name: /log ?in|sign ?in|confirm|continue|verify/i }).click();
}

// Patient login has no password at all - HKID + phone number only. The
// root page's portal tile takes you to /patient, which asks "already have
// an account" vs "create an account" before showing any fields at all.
async function loginPatient(page, { hkid, phone }, baseURL = '') {
  await page.goto(`${baseURL}/`);
  await page.getByText(/patient portal/i).click();
  await page.getByText(/already got an account/i).click();
  await page.getByPlaceholder(/hkid/i).fill(hkid);
  await page.getByPlaceholder(/phone/i).fill(phone);
  await page.getByRole('button', { name: /log ?in|sign ?in|continue/i }).click();
}

// Kids/dependent profiles aren't listed on Home directly - tap the round
// avatar (top right, shows the signed-in patient's first initial) to open
// "Switch profile", then pick the dependent by name from that list. The
// 'i' here is literally the avatar's initial for the one guardian account
// this suite is pinned to ("ikea  kau") - same fixed-account pattern as
// the other fixtures/accounts.js entries, not a generic selector.
async function switchToProfile(page, namePattern) {
  await page.getByText('i', { exact: true }).first().click();
  await page.getByText(/switch profile/i).waitFor({ state: 'visible', timeout: 10_000 });
  // The list can run past the bottom-sheet's own maxHeight (scrolls
  // internally) once there are more than a handful of dependents - make
  // sure the row actually exists before relying on click()'s auto-scroll.
  const row = page.getByText(namePattern);
  await row.waitFor({ state: 'attached', timeout: 15_000 });
  await row.scrollIntoViewIfNeeded();
  await row.click();
}

// medsa-admin has no DOM login - it's gated entirely by middleware.js's
// HTTP Basic Auth. Pass credentials via the browser context instead of
// typing into a page (see fixtures/accounts.js admin.httpUsername/Password
// and helpers/multiContext.js's newAdminActor).
async function gotoAdmin(page, baseURL = '') {
  await page.goto(`${baseURL}/medsa-admin`);
}

module.exports = {
  loginAgent,
  loginInsurer,
  loginUnderwriter,
  loginClaimsApprover,
  loginClinicStaff,
  loginMedicalScanProfessional,
  loginPatient,
  switchToProfile,
  gotoAdmin,
};
