// middleware.js
// ─────────────────────────────────────────────────────────────────────────────
// Password-gates the admin/data-import pages - these write straight to the
// database with no login screen of their own, so anyone with the URL could
// otherwise use them. Requires ADMIN_GATE_PASSWORD to be set in Vercel; if
// it isn't set, these pages are locked out entirely rather than left open.
// Also covers /api/admin/* - server-side routes that use the service-role
// key on medsa-admin's behalf (e.g. setting an external clinic's
// password) and would otherwise be reachable by anyone who found the URL,
// unlike medsa-admin's own page-level gate. The browser already has these
// credentials cached from loading /medsa-admin itself, so fetches from
// that page attach them automatically - nothing extra to wire up client-side.
// ─────────────────────────────────────────────────────────────────────────────
import { NextResponse } from 'next/server'

export function middleware(req) {
  const password = process.env.ADMIN_GATE_PASSWORD
  if (!password) {
    return new NextResponse('Admin tools are not configured. Set ADMIN_GATE_PASSWORD in Vercel.', { status: 503 })
  }

  const auth = req.headers.get('authorization')
  if (auth?.startsWith('Basic ')) {
    const decoded = atob(auth.slice(6))
    const suppliedPassword = decoded.slice(decoded.indexOf(':') + 1)
    if (suppliedPassword === password) return NextResponse.next()
  }

  return new NextResponse('Authentication required', {
    status: 401,
    headers: { 'WWW-Authenticate': 'Basic realm="Medsa Admin Tools"' },
  })
}

export const config = {
  // /institution deliberately excluded - it's been archived to a static
  // "no longer in use" notice (pages/institution.jsx), the same as
  // /insurer-signup, /claim-submit and /claim-review, none of which are
  // gated either. It used to be a real admin surface (a big-hospital ops
  // console) before that archival, which is why it was ever added here -
  // left in the matcher by oversight afterward, gating a harmless static
  // page behind a confusing raw 401 instead of the same plain notice its
  // sibling retired pages show.
  matcher: ['/csv-import', '/import-doctors-csv', '/directory-import', '/seed-osm-clinics', '/medsa-admin', '/insurer-plans', '/api/admin/:path*'],
}
