// lib/apiFetch.js
// Every custom login/account screen in this app assumes a POST to our own
// /api route always resolves to real JSON. It doesn't always - a Vercel-level
// firewall/attack challenge, a cold-start 504, or any edge failure returns an
// HTML page instead, and a bare `await res.json()` throws on that, uncaught,
// which freezes the calling screen (stuck on "Checking...", "Signing in...",
// etc.) forever with zero feedback. postJSON always resolves to the same
// {status, message, ...} shape every caller already checks, so a network or
// non-JSON failure surfaces as a real error message instead of a silent hang.
// These synthetic failures also carry `transient: true` - a flag for callers
// like a periodic session re-check that must NOT treat "couldn't reach the
// server this one time" the same as a real "the server says this session is
// invalid" and sign the user out over a passing hiccup like this one.
export async function postJSON(url, body) {
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
  } catch {
    return { status: 'ERROR', transient: true, message: 'Could not reach the server - check your connection and try again.' }
  }
  try {
    return await res.json()
  } catch {
    return {
      status: 'ERROR',
      transient: true,
      message: res.ok
        ? 'The server sent back something unexpected - try again.'
        : `The server returned an error (${res.status}) - try again in a moment.`,
    }
  }
}
