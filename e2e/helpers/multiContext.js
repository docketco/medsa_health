// Several threads need two independent actors at once (referring doctor +
// receiving doctor, agent A + agent B, patient + Bump partner incognito
// tab, etc). A second browser context is a clean way to do that - fully
// separate cookies/localStorage from the first, same as a real second
// person in an incognito window, without spinning up a second browser.

async function newActor(browser, options = {}) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  return { context, page };
}

// medsa-admin's HTTP Basic Auth needs httpCredentials set on the context
// itself (a page.fill() can't answer the browser's native auth dialog).
async function newAdminActor(browser, { httpUsername, httpPassword }) {
  return newActor(browser, {
    httpCredentials: { username: httpUsername, password: httpPassword },
  });
}

async function closeActor(actor) {
  await actor.context.close();
}

module.exports = { newActor, newAdminActor, closeActor };
