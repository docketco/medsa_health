// pages/institution-portal.jsx
// ─────────────────────────────────────────────────────────────────────────────
// Self-serve portal for a contracted institution (fd.gov.hk/ha.org.hk type),
// per your call: one login per institution, created by Medsa admin once
// the scan-access contract is signed (see medsa-admin's Scan Domains tab),
// handed to the institution's own HR/ops contact. That login then onboards
// (bulk CSV import, temp password + forced change) and offboards their own
// staff for /medical-scan - same mechanism ClinicOps uses for its own
// doctors/nurses, reused rather than rebuilt (see pages/api/institution/
// staff.js). Nothing here needs e-PC/HKID - the institution's signed
// contract is what's vouching for the people on the CSV, not an
// individual government credential.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from 'react'
import C from '../components/shared/colours'
import MedsaLogo from '../components/shared/MedsaLogo'
import { STAFF_CSV_TEMPLATE } from '../lib/staffCsvTemplate'

const STORAGE_KEY = 'medsa_institution_portal_session'

function parseCSV(text) {
  const lines = text.split(/\r?\n/).filter(l => l.trim())
  if (lines.length < 2) return []
  function parseLine(line) {
    const fields = []
    let cur = '', inQuotes = false
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '"') { inQuotes = !inQuotes }
      else if (c === ',' && !inQuotes) { fields.push(cur); cur = '' }
      else { cur += c }
    }
    fields.push(cur)
    return fields.map(f => f.trim())
  }
  const headers = parseLine(lines[0]).map(h => h.toLowerCase().replace(/^\ufeff/, ''))
  return lines.slice(1).map(line => {
    const values = parseLine(line)
    const row = {}
    headers.forEach((h, i) => { row[h] = values[i] || '' })
    return row
  })
}

export default function InstitutionPortalPage() {
  const [loginIdentifier, setLoginIdentifier] = useState(null)
  const [sessionToken, setSessionToken] = useState(null)
  const [institutionName, setInstitutionName] = useState(null)
  const [mustResetPassword, setMustResetPassword] = useState(false)
  const [restoring, setRestoring] = useState(true)
  const [sessionMessage, setSessionMessage] = useState(null)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      if (saved?.loginIdentifier && saved?.sessionToken) {
        setLoginIdentifier(saved.loginIdentifier); setSessionToken(saved.sessionToken)
      }
    } catch {}
    setRestoring(false)
  }, [])

  function signOutLocally(message) {
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
    setLoginIdentifier(null); setSessionToken(null); setInstitutionName(null); setMustResetPassword(false)
    if (message) setSessionMessage(message)
  }

  // Re-checks the session is still the live one before showing anything,
  // same single-device pattern every other custom login in this app uses.
  useEffect(() => {
    if (restoring || !loginIdentifier || !sessionToken) return
    let cancelled = false
    async function check() {
      const res = await fetch('/api/institution/account', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'session_check', loginIdentifier, sessionToken }),
      })
      const data = await res.json()
      if (cancelled) return
      if (data.status !== 'OK') { signOutLocally(data.reason === 'logged_in_elsewhere' ? 'You were signed out because this account was signed in elsewhere.' : null); return }
      setInstitutionName(data.institutionName); setMustResetPassword(!!data.mustResetPassword)
    }
    check()
    const interval = setInterval(check, 5000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [restoring, loginIdentifier, sessionToken])

  const [loginId, setLoginId] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState(null)
  const [loggingIn, setLoggingIn] = useState(false)

  async function handleLogin() {
    if (!loginId.trim() || !password) return
    setLoggingIn(true); setLoginError(null)
    const res = await fetch('/api/institution/account', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'login', loginIdentifier: loginId.trim(), password }),
    })
    const data = await res.json()
    setLoggingIn(false)
    if (data.status !== 'OK') { setLoginError(data.message || 'Could not log in.'); return }
    setLoginIdentifier(data.loginIdentifier); setSessionToken(data.sessionToken)
    setInstitutionName(data.institutionName); setMustResetPassword(!!data.mustResetPassword)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ loginIdentifier: data.loginIdentifier, sessionToken: data.sessionToken })) } catch {}
  }

  async function handleLogout() {
    await fetch('/api/institution/account', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'logout', loginIdentifier, sessionToken }),
    }).catch(() => {})
    signOutLocally(null)
  }

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetError, setResetError] = useState(null)
  const [resetting, setResetting] = useState(false)
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword

  async function handleResetPassword() {
    if (!newPassword || newPassword !== confirmPassword) return
    setResetting(true); setResetError(null)
    const res = await fetch('/api/institution/account', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'reset_password', loginIdentifier, sessionToken, newPassword }),
    })
    const data = await res.json()
    setResetting(false)
    if (data.status !== 'OK') { setResetError(data.message || 'Could not set your new password - try a stronger one.'); return }
    setMustResetPassword(false); setNewPassword(''); setConfirmPassword('')
  }

  // ── Staff roster, once logged in and past the forced reset ─────────────
  const [staff, setStaff] = useState(null)
  const [loadingStaff, setLoadingStaff] = useState(false)

  async function loadStaff() {
    setLoadingStaff(true)
    const res = await fetch('/api/institution/staff', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'list', loginIdentifier, sessionToken }),
    })
    const data = await res.json()
    setStaff(data.staff || [])
    setLoadingStaff(false)
  }
  useEffect(() => { if (loginIdentifier && sessionToken && !mustResetPassword) loadStaff() }, [loginIdentifier, sessionToken, mustResetPassword])

  const [importing, setImporting] = useState(false)
  const [importResult, setImportResult] = useState(null)

  async function handleCSVFile(e) {
    const file = e.target.files[0]
    if (!file) return
    const text = await file.text()
    const rows = parseCSV(text)
    setImporting(true); setImportResult(null)
    const res = await fetch('/api/institution/staff', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'import', loginIdentifier, sessionToken, rows }),
    })
    const data = await res.json()
    setImporting(false)
    if (data.status !== 'OK') { setImportResult({ error: data.message || 'Import failed.' }); return }
    setImportResult(data)
    loadStaff()
    e.target.value = ''
  }

  const [removingId, setRemovingId] = useState(null)
  async function handleRemove(medsaId) {
    setRemovingId(medsaId)
    await fetch('/api/institution/staff', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove', loginIdentifier, sessionToken, medsaId }),
    })
    setRemovingId(null)
    loadStaff()
  }

  if (restoring) return null

  return (
    <div style={{ minHeight: '100vh', background: C.beige, fontFamily: 'system-ui', padding: '24px 16px 40px' }}>
      <div style={{ maxWidth: 480, margin: '0 auto' }}>
        <div style={{ marginBottom: '20px' }}><MedsaLogo height={20} /></div>
        <div style={{ fontSize: '11px', color: C.textMuted, textAlign: 'center', marginBottom: '6px', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Institution staff onboarding</div>

        {sessionMessage && !loginIdentifier && <div style={{ background: C.amberLight, border: `0.5px solid ${C.amber}`, borderRadius: '10px', padding: '12px 14px', marginBottom: '14px', fontSize: '12px', color: C.amber }}>{sessionMessage}</div>}

        {!loginIdentifier && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Sign in</div>
            <div style={{ fontSize: '11px', color: C.textMuted, marginBottom: '10px' }}>Use the login Medsa set up for your institution after your scan-access contract was signed.</div>
            <input value={loginId} onChange={e => setLoginId(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !loggingIn && loginId.trim() && password) handleLogin() }} placeholder="Login" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !loggingIn && loginId.trim() && password) handleLogin() }} placeholder="Password" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
            {loginError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{loginError}</div>}
            <button onClick={handleLogin} disabled={loggingIn || !loginId.trim() || !password} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{loggingIn ? 'Checking…' : 'Sign in'}</button>
          </div>
        )}

        {loginIdentifier && mustResetPassword && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Choose your own password</div>
            <div style={{ fontSize: '12px', color: C.textSub, marginBottom: '10px' }}>This login is still using its one-time temporary password - set a real one to continue.</div>
            <input type="password" value={newPassword} onChange={e => { setNewPassword(e.target.value); setResetError(null) }} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
            <input type="password" value={confirmPassword} onChange={e => { setConfirmPassword(e.target.value); setResetError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !resetting && newPassword && !passwordsMismatch && confirmPassword) handleResetPassword() }} placeholder="Confirm password" style={{ width: '100%', border: `0.5px solid ${passwordsMismatch ? C.red : C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: passwordsMismatch ? '4px' : '8px' }} />
            {passwordsMismatch && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>Passwords don't match.</div>}
            {resetError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{resetError}</div>}
            <button onClick={handleResetPassword} disabled={resetting || !newPassword || !confirmPassword || passwordsMismatch} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{resetting ? 'Saving…' : 'Set password & continue'}</button>
          </div>
        )}

        {loginIdentifier && !mustResetPassword && (
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <div style={{ fontSize: '14px', fontWeight: 600 }}>{institutionName || loginIdentifier}</div>
              <div onClick={handleLogout} style={{ fontSize: '12px', color: C.accent || '#2f5dd6', cursor: 'pointer' }}>Sign out</div>
            </div>

            <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px', marginBottom: '16px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Onboard staff</div>
              <div style={{ fontSize: '11px', color: C.amber, marginBottom: '8px' }}>Before importing, have each staff member's full name, email, and license/registration number ready - gather these first so you only have to do this once.</div>
              <div style={{ fontSize: '11px', color: C.textMuted, marginBottom: '6px' }}>CSV needs full_name and license_number per row (email is optional - used for a reset-password notice; a row with no license/registration number is skipped, not imported). role is a free-text label for their position (e.g. "Nurse", "Paramedic", "Security") - it's shown alongside their name whenever they access a record on scan, but doesn't change what they can see; everyone imported functions the same way. Everyone imported gets their own real, hashed, random one-time temporary password, shown below after import, and must set their own before using the scanner.</div>
              <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(STAFF_CSV_TEMPLATE)}`} download="medsa_staff_import_template.csv" style={{ fontSize: '11px', color: C.accent || '#2f5dd6', marginBottom: '10px', display: 'inline-block' }}>Download a blank CSV template with these columns</a>
              <label style={{ display: 'inline-block', fontSize: '12px', fontWeight: 600, padding: '9px 16px', borderRadius: '10px', cursor: 'pointer', background: C.beige, color: C.textSub }}>
                {'\u2191'} Bulk import staff CSV
                <input type="file" accept=".csv" onChange={handleCSVFile} style={{ display: 'none' }} disabled={importing} />
              </label>
              {importResult?.error && <div style={{ fontSize: '12px', color: C.red, marginTop: '10px' }}>{importResult.error}</div>}
              {importResult && !importResult.error && (
                <div style={{ marginTop: '10px', fontSize: '12px', color: C.textSub }}>
                  <div style={{ fontWeight: 600, marginBottom: '6px' }}>Imported {importResult.imported} of {importResult.total} rows{importResult.skipped > 0 ? `, ${importResult.skipped} skipped` : ''}.</div>
                  {importResult.newLogins?.map(l => (
                    <div key={l.medsaId} style={{ padding: '6px 0', borderTop: `0.5px solid ${C.border}` }}>{l.name} - temp password: <b>{l.tempPassword}</b></div>
                  ))}
                  {importResult.skippedRows?.length > 0 && <div style={{ marginTop: '8px', color: C.textMuted }}>Skipped: {importResult.skippedRows.join(', ')}</div>}
                </div>
              )}
            </div>

            <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px' }}>
              <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '8px' }}>Current staff ({staff?.length ?? '…'})</div>
              {loadingStaff && <div style={{ fontSize: '12px', color: C.textMuted }}>Loading…</div>}
              {staff && staff.length === 0 && <div style={{ fontSize: '12px', color: C.textMuted }}>No staff onboarded yet - bulk import a CSV above.</div>}
              {staff && staff.map(s => (
                <div key={s.medsa_id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 0', borderBottom: `0.5px solid ${C.border}` }}>
                  <div>
                    <div style={{ fontSize: '13px' }}>{s.full_name} <span style={{ color: C.textMuted, fontSize: '11px' }}>({s.role})</span></div>
                    {s.must_change_scan_password && <div style={{ fontSize: '10px', color: C.textMuted }}>Still using temp password</div>}
                  </div>
                  <button onClick={() => handleRemove(s.medsa_id)} disabled={removingId === s.medsa_id} style={{ padding: '6px 12px', background: 'transparent', border: `0.5px solid ${C.border}`, borderRadius: '8px', fontSize: '11px', cursor: 'pointer', color: C.red }}>{removingId === s.medsa_id ? 'Removing…' : 'Remove'}</button>
                </div>
              ))}
              <div style={{ fontSize: '10px', color: C.textMuted, marginTop: '10px' }}>Removing someone revokes their medical-scan access immediately, even if they're already signed in elsewhere.</div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
