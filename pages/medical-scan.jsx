import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { extractScannedToken } from '../lib/scannedPatientCode'
import C from '../components/shared/colours'
import QrScanner from '../components/QrScanner'

const STORAGE_KEY = 'medsa_medical_scan_professional_session'

// medsa.health/medical-scan - built per your call: the general-public QR
// (today's /emergency, no login, anyone who scans it) is going away - a
// layperson "can't do shit about the situation, and would risk data leak."
// QR access to a patient's safety data should only ever work for verified
// medical personnel, which is what this is. One combined sign-in, per your
// call - picking a track first ("I'm a doctor/nurse" vs "I'm institution
// staff") before even logging in was friction nobody needs; both
// populations already live in the same staff_credentials table, and sign
// in the same way here (institution, then email + password, via the
// verify_staff_password_by_email RPC, which tags which kind each match
// is behind the scenes):
// - Doctor/nurse: the SAME real identity already built for ClinicOps staff
//   (staff_credentials, real e-PC on file, hashed-password login) - no
//   second account to create, no new verification mechanism, since one
//   credentialed real one already exists. A ClinicOps doctor/nurse's
//   existing ClinicOps login (same medsa_id, same password) is all they
//   need here too - nothing separate to set up.
// - Contracted institution staff (EMT/ambulance, hospital emergency staff,
//   or any institution that's signed a direct Medsa scan-access contract -
//   for hospitals and others who can't/won't run ClinicOps): no public
//   licensed register exists for most of these the way doctors/nurses have
//   one. Real gap found live-testing and fixed per your call: this used to
//   be an anonymous email+OTP check (any email at a contracted domain, no
//   name on file) - now it's a real named profile, same staff_credentials
//   table as doctors/nurses (institution_source: 'contracted_institution',
//   no e-PC/HKID required), onboarded by the institution's own self-serve
//   login (see pages/institution-portal.jsx and
//   pages/api/institution/staff.js) via bulk CSV import, temp password,
//   forced change on first login - exactly the same mechanism ClinicOps
//   uses to onboard its own staff. The institution's signed contract is
//   what's vouching for the people on that CSV, same trust basis as
//   before, but now there's a real name on every access-log row, and
//   offboarding (removing someone from the CSV) actually revokes their
//   access immediately - see lookup_patient.js's re-validation.
// Once verified either way, this shows the SAME deeper, unredacted data a
// verified professional needs (DOB, medsa_id included - unlike the public
// card, which strips both). /emergency itself is not yet retired - this is
// the replacement to build out first, per your call, before that happens.
//
// Both kinds stay signed in across visits/reloads (a real session token
// in localStorage, 30 days), per your call - re-entering a PIN every
// single scan isn't realistic for someone using this throughout a shift.
// Single device at a time, same real mechanism ClinicOps's own StaffLogin
// already uses: a new login elsewhere overwrites this medsa_id's session
// row, and a poll here notices the mismatch and signs the old device out.

const EPC_ROLES = ['doctor']

export default function MedicalScanPage() {
  const [token, setToken] = useState(null)
  const [verifiedLabel, setVerifiedLabel] = useState(null)
  const [sessionKind, setSessionKind] = useState(null) // 'professional' | 'institution_staff'
  const [medsaId, setMedsaId] = useState(null)
  const [restoring, setRestoring] = useState(true)
  const [kickedOutMessage, setKickedOutMessage] = useState(null)

  // Stay signed in, per your call - a professional's session survives a
  // page reload/new browser tab, not just the one visit. Only the
  // professional path persists this way; the responder path is a one-time
  // per-incident email OTP with no standing identity worth remembering.
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      if (saved?.token && saved?.medsaId && saved?.sessionKind) {
        setToken(saved.token); setVerifiedLabel(saved.verifiedLabel); setSessionKind(saved.sessionKind); setMedsaId(saved.medsaId)
      }
    } catch {}
    setRestoring(false)
  }, [])

  function signOutLocally(message) {
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
    setToken(null); setVerifiedLabel(null); setSessionKind(null); setMedsaId(null)
    if (message) setKickedOutMessage(message)
  }

  function handleSignOut() {
    if (medsaId && sessionKind) supabase.from('medical_scan_sessions').delete().eq('medsa_id', medsaId).eq('kind', sessionKind).then(() => {})
    signOutLocally(null)
  }

  // Single device at a time, per your call - same real mechanism ClinicOps's
  // own StaffLogin already uses: a new login elsewhere overwrites this
  // medsa_id's row, and this poll notices the token no longer matches and
  // signs this device out. Fails open (a poll error just skips a check,
  // never locks someone out over a flaky request). Covers both the
  // doctor/nurse track and institution-staff track - both persist and
  // both get single-device enforcement the same way; only the one-time
  // responder OTP path (no medsaId at all) never reaches this.
  useEffect(() => {
    if ((sessionKind !== 'professional' && sessionKind !== 'institution_staff') || !medsaId || !token) return
    const interval = setInterval(async () => {
      const { data, error } = await supabase.from('medical_scan_sessions').select('token').eq('medsa_id', medsaId).eq('kind', sessionKind).maybeSingle()
      if (!error && (!data || data.token !== token)) {
        signOutLocally('You were signed out because this account was signed in on another device.')
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [sessionKind, medsaId, token])

  // ── One combined sign-in for everyone who can use this scanner ─────────
  // Per your call - a doctor/nurse and a contracted institution's own
  // staff are both just "credentialed medical personnel" from the
  // person signing in's point of view; there's no reason to make them
  // pick a track first. Both populations already live in the same
  // staff_credentials table, so one RPC (verify_staff_password_by_email)
  // checks both at once and tags which kind matched - that tag, not a
  // user-picked track, is what decides which session-start route
  // finishLogin() calls below.
  // Institution picked first, same as before - institutions already
  // carries one real row per clinic (from /clinic-signup) and per
  // contracted institution (from the Scan Domains approval flow), and
  // staff_credentials.institution_id already points to it either way, so
  // this is what scopes the email+password check to just that
  // institution's own people instead of matching nationwide.
  // Per your call: email + password instead of finding your name off a
  // list. staff_credentials.email has no uniqueness constraint (a real
  // duplicate pair already exists at one institution), so the RPC tries
  // the password against every eligible match for that institution+email
  // rather than guessing - see its definition for the exact logic.
  const [institutionQuery, setInstitutionQuery] = useState('')
  const [institutionResults, setInstitutionResults] = useState(null)
  const [selectedInstitution, setSelectedInstitution] = useState(null)
  const [selectedStaff, setSelectedStaff] = useState(null)
  const [loginEmail, setLoginEmail] = useState('')
  const [pin, setPin] = useState('')
  const [pinError, setPinError] = useState(null)
  const [checkingPin, setCheckingPin] = useState(false)

  useEffect(() => {
    const q = institutionQuery.trim()
    if (q.length < 2) { setInstitutionResults(null); return }
    const t = setTimeout(async () => {
      const { data } = await supabase.from('institutions')
        .select('id, name').in('institution_type', ['clinic', 'contracted_institution'])
        .ilike('name', `%${q}%`).order('name').limit(15)
      setInstitutionResults(data || [])
    }, 250)
    return () => clearTimeout(t)
  }, [institutionQuery])

  function handleChangeInstitution() {
    setSelectedInstitution(null); setSelectedStaff(null)
    setInstitutionQuery(''); setInstitutionResults(null)
    setLoginEmail(''); setPin(''); setPinError(null)
  }

  // Real gap found live-testing: staff_credentials.email has no unique
  // constraint - at least one institution already has two different
  // active accounts sharing the same email. So this can't just trust
  // "email matched" to pick the right person; it tries the password
  // against every eligible account at this institution with that email
  // (verify_staff_password_by_email does this server-side) and signs in
  // as whichever one it actually matches - same security property as
  // before (you still need the real password), just no longer ambiguous.
  async function handlePinConfirm() {
    if (!loginEmail.trim() || !pin) return
    setCheckingPin(true); setPinError(null)
    const { data: rows } = await supabase.rpc('verify_staff_password_by_email', {
      p_institution_id: selectedInstitution.id, p_email: loginEmail.trim(), p_password: pin,
    })
    const match = rows && rows[0]
    if (!match) { setCheckingPin(false); setPinError("That email and password don't match - check both and try again.") ; return }
    const staff = { medsa_id: match.medsa_id, full_name: match.full_name, _kind: match.institution_source === 'contracted_institution' ? 'institution_staff' : 'professional' }
    setSelectedStaff(staff)
    // Same forced-change-on-first-login gap closed in ClinicOps's own
    // StaffLogin, reused here since this is the SAME staff_credentials
    // account - a bulk-imported temp password must not keep working
    // indefinitely just because this is a different app's login screen.
    if (match.must_change_password) { setCheckingPin(false); setMustChangePassword(true); return }
    await finishLogin(staff)
  }

  async function finishLogin(staff) {
    const who = staff || selectedStaff
    const isInstitution = who._kind === 'institution_staff'
    const res = await fetch(isInstitution ? '/api/medical_scan/start_institution_staff_session' : '/api/medical_scan/start_professional_session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ medsaId: who.medsa_id }),
    })
    const data = await res.json()
    setCheckingPin(false)
    if (data.status !== 'OK') { setPinError(data.message || 'Could not verify eligibility.'); return }
    const kind = isInstitution ? 'institution_staff' : 'professional'
    setToken(data.token); setVerifiedLabel(data.verifiedLabel); setSessionKind(kind); setMedsaId(data.medsaId)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: data.token, verifiedLabel: data.verifiedLabel, medsaId: data.medsaId, sessionKind: kind })) } catch {}
  }

  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [forcedNewPassword, setForcedNewPassword] = useState('')
  const [forcedConfirmPassword, setForcedConfirmPassword] = useState('')
  const [forcingPasswordChange, setForcingPasswordChange] = useState(false)
  const [forcePasswordError, setForcePasswordError] = useState(null)
  const forcedPasswordsMismatch = forcedConfirmPassword.length > 0 && forcedNewPassword !== forcedConfirmPassword
  async function handleForcePasswordChange() {
    if (!forcedNewPassword || forcedNewPassword !== forcedConfirmPassword) return
    setForcingPasswordChange(true); setForcePasswordError(null)
    // Per your call: this is its own password now, separate from
    // ClinicOps's - force_change_scan_password.js is the scan-specific
    // twin of ClinicOps's own force_change_password.js, same shape, but
    // targeting scan_pin_hash/must_change_scan_password via service_role
    // (set_staff_scan_password only ever writes once, same one-time-
    // onboarding guard as its ClinicOps counterpart, so a real reset
    // needs this server leg rather than a direct client RPC).
    const res = await fetch('/api/staff/force_change_scan_password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ medsaId: selectedStaff.medsa_id, oldPassword: pin, newPassword: forcedNewPassword }),
    })
    const data = await res.json()
    if (data.status !== 'OK') { setForcingPasswordChange(false); setForcePasswordError(data.message || 'Could not set your new password - try a stronger one.'); return }
    setForcingPasswordChange(false); setForcedNewPassword(''); setForcedConfirmPassword(''); setMustChangePassword(false); setCheckingPin(true)
    await finishLogin()
  }

  // Voluntary change, while already signed in - ClinicOps already has
  // this (change_staff_password); medical-scan had no equivalent at all
  // for its own separate scan password, only the one-time forced-change
  // screen above. Same atomic verify+overwrite shape, just against
  // scan_pin_hash via change_staff_scan_password.
  const [changingScanPw, setChangingScanPw] = useState(false)
  const [scanPwCurrent, setScanPwCurrent] = useState('')
  const [scanPwNew, setScanPwNew] = useState('')
  const [scanPwConfirm, setScanPwConfirm] = useState('')
  const [scanPwSaving, setScanPwSaving] = useState(false)
  const [scanPwError, setScanPwError] = useState(null)
  const [scanPwSuccess, setScanPwSuccess] = useState(false)
  const scanPwMismatch = scanPwConfirm.length > 0 && scanPwNew !== scanPwConfirm
  async function handleChangeScanPassword() {
    setScanPwError(null)
    if (!scanPwCurrent) { setScanPwError('Enter your current password.'); return }
    if (scanPwNew.length < 8) { setScanPwError('New password must be at least 8 characters.'); return }
    if (!/[0-9]/.test(scanPwNew)) { setScanPwError('New password must contain at least one number.'); return }
    if (!/[A-Z]/.test(scanPwNew)) { setScanPwError('New password must contain at least one capital letter.'); return }
    if (!/[^A-Za-z0-9]/.test(scanPwNew)) { setScanPwError('New password must contain at least one special character.'); return }
    if (scanPwNew !== scanPwConfirm) { setScanPwError("New password and confirmation don't match."); return }
    setScanPwSaving(true)
    const { data: ok, error } = await supabase.rpc('change_staff_scan_password', { p_medsa_id: medsaId, p_current_password: scanPwCurrent, p_new_password: scanPwNew })
    setScanPwSaving(false)
    if (error) { setScanPwError(error.message); return }
    if (!ok) { setScanPwError('Current password is incorrect.'); return }
    setScanPwCurrent(''); setScanPwNew(''); setScanPwConfirm('')
    setChangingScanPw(false); setScanPwSuccess(true)
  }

  // ── Scan + lookup ────────────────────────────────────────────────────────
  const [scanning, setScanning] = useState(false)
  const [lookingUp, setLookingUp] = useState(false)
  const [result, setResult] = useState(null) // null | {found:false} | patient data
  const [lookupError, setLookupError] = useState(null)

  async function handleScanned(qrData) {
    setScanning(false); setLookingUp(true); setLookupError(null)
    const qrValue = extractScannedToken(qrData)
    const res = await fetch('/api/medical_scan/lookup_patient', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, qrValue }),
    })
    const data = await res.json()
    setLookingUp(false)
    if (res.status === 401) { signOutLocally(data.message || 'Your session has expired - sign in again.'); return }
    if (data.status !== 'OK') { setLookupError(data.message || 'Could not look this up.'); return }
    setResult(data)
  }

  return (
    <div style={{ minHeight: '100vh', background: C.beige, fontFamily: 'system-ui', padding: '24px 16px 40px' }}>
      <div style={{ maxWidth: 420, margin: '0 auto' }}>
        <div style={{ fontSize: '11px', color: C.textMuted, textAlign: 'center', marginBottom: '6px', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Medsa Medical Scanner</div>
        <div style={{ fontSize: '12px', color: C.textSub, textAlign: 'center', marginBottom: '20px', lineHeight: 1.5 }}>For credentialed medical personnel only - scan a patient's Medsa or Emergency Card QR to see their active conditions, allergies, medications and emergency contact.</div>

        {kickedOutMessage && !token && <div style={{ background: C.amberLight, border: `0.5px solid ${C.amber}`, borderRadius: '10px', padding: '12px 14px', marginBottom: '14px', fontSize: '12px', color: C.amber }}>{kickedOutMessage}</div>}

        {restoring && <div style={{ textAlign: 'center', fontSize: '12px', color: C.textMuted }}>Loading…</div>}

        {!token && !selectedInstitution && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Which clinic or institution are you with?</div>
            <input type="text" value={institutionQuery} onChange={e => setInstitutionQuery(e.target.value)} placeholder="Start typing its name…" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box' }} />
            {institutionResults && institutionResults.length === 0 && <div style={{ fontSize: '12px', color: C.textMuted, marginTop: '10px' }}>No match - check the spelling, or ask your clinic/institution's admin which name is on file.</div>}
            {institutionResults && institutionResults.map(i => (
              <div key={i.id} onClick={() => setSelectedInstitution(i)} style={{ padding: '10px 0', borderBottom: `0.5px solid ${C.border}`, cursor: 'pointer', fontSize: '13px' }}>{i.name}</div>
            ))}
          </div>
        )}

        {!token && selectedInstitution && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            {!mustChangePassword && <div onClick={handleChangeInstitution} style={{ fontSize: '12px', color: C.accent || '#2f5dd6', cursor: 'pointer', marginBottom: '12px' }}>← Not {selectedInstitution.name}?</div>}
            {mustChangePassword ? (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Choose your own password</div>
                <div style={{ fontSize: '12px', color: C.textSub, marginBottom: '10px' }}>This account is still using its one-time temporary password - set a real one to continue.</div>
                <input type="password" value={forcedNewPassword} onChange={e => { setForcedNewPassword(e.target.value); setForcePasswordError(null) }} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                <input type="password" value={forcedConfirmPassword} onChange={e => { setForcedConfirmPassword(e.target.value); setForcePasswordError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !forcingPasswordChange && forcedNewPassword && !forcedPasswordsMismatch && forcedConfirmPassword) handleForcePasswordChange() }} placeholder="Confirm password" style={{ width: '100%', border: `0.5px solid ${forcedPasswordsMismatch ? C.red : C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: forcedPasswordsMismatch ? '4px' : '8px' }} />
                {forcedPasswordsMismatch && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>Passwords don't match.</div>}
                {forcePasswordError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{forcePasswordError}</div>}
                <button onClick={handleForcePasswordChange} disabled={forcingPasswordChange || !forcedNewPassword || !forcedConfirmPassword || forcedPasswordsMismatch} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{forcingPasswordChange ? 'Saving…' : 'Set password & continue'}</button>
              </>
            ) : (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Sign in at {selectedInstitution.name}</div>
                <input type="email" value={loginEmail} onChange={e => { setLoginEmail(e.target.value); setPinError(null) }} placeholder="Email" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                <input type="password" value={pin} onChange={e => { setPin(e.target.value); setPinError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !checkingPin && loginEmail.trim() && pin) handlePinConfirm() }} placeholder="Password" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {pinError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{pinError}</div>}
                <button onClick={handlePinConfirm} disabled={checkingPin || !loginEmail.trim() || !pin} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{checkingPin ? 'Checking…' : 'Sign in'}</button>
              </>
            )}
          </div>
        )}

        {token && !result && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <div style={{ fontSize: '12px', color: C.green || '#1f8a5f', fontWeight: 600 }}>✓ Verified as {verifiedLabel}</div>
              <div>
                <span onClick={() => { setScanPwError(null); setScanPwSuccess(false); setChangingScanPw(v => !v) }} style={{ fontSize: '11px', color: C.textMuted, cursor: 'pointer', textDecoration: 'underline', marginRight: '12px' }}>Change password</span>
                <span onClick={handleSignOut} style={{ fontSize: '11px', color: C.textMuted, cursor: 'pointer', textDecoration: 'underline' }}>Sign out</span>
              </div>
            </div>
            {changingScanPw ? (
              <div style={{ marginBottom: '14px' }}>
                {scanPwSuccess && <div style={{ background: C.greenXLight || 'rgba(31,138,95,0.1)', border: `0.5px solid ${C.green || '#1f8a5f'}`, borderRadius: '8px', padding: '8px 10px', marginBottom: '8px', fontSize: '12px', color: C.green || '#1f8a5f' }}>✓ Password changed.</div>}
                <input type="password" value={scanPwCurrent} onChange={e => { setScanPwCurrent(e.target.value); setScanPwError(null) }} placeholder="Current password" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '10px 12px', fontSize: '13px', boxSizing: 'border-box', marginBottom: '8px' }} />
                <input type="password" value={scanPwNew} onChange={e => { setScanPwNew(e.target.value); setScanPwError(null) }} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '10px 12px', fontSize: '13px', boxSizing: 'border-box', marginBottom: '8px' }} />
                <input type="password" value={scanPwConfirm} onChange={e => { setScanPwConfirm(e.target.value); setScanPwError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !scanPwSaving && scanPwCurrent && scanPwNew && !scanPwMismatch) handleChangeScanPassword() }} placeholder="Confirm new password" style={{ width: '100%', border: `0.5px solid ${scanPwMismatch ? C.red : C.border}`, borderRadius: '8px', padding: '10px 12px', fontSize: '13px', boxSizing: 'border-box', marginBottom: scanPwMismatch ? '4px' : '8px' }} />
                {scanPwMismatch && <div style={{ fontSize: '11px', color: C.red, marginBottom: '8px' }}>Passwords don't match.</div>}
                {scanPwError && <div style={{ fontSize: '11px', color: C.red, marginBottom: '8px' }}>{scanPwError}</div>}
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => setChangingScanPw(false)} style={{ flex: 1, padding: '9px', background: 'transparent', border: `0.5px solid ${C.border}`, borderRadius: '8px', fontSize: '12px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={handleChangeScanPassword} disabled={scanPwSaving} style={{ flex: 1, padding: '9px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, fontSize: '12px', cursor: 'pointer' }}>{scanPwSaving ? 'Saving…' : 'Save new password'}</button>
                </div>
              </div>
            ) : scanPwSuccess && <div style={{ background: C.greenXLight || 'rgba(31,138,95,0.1)', border: `0.5px solid ${C.green || '#1f8a5f'}`, borderRadius: '8px', padding: '8px 10px', marginBottom: '14px', fontSize: '12px', color: C.green || '#1f8a5f' }}>✓ Password changed.</div>}
            {!scanning
              ? <button onClick={() => setScanning(true)} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>Scan patient's QR code</button>
              : <QrScanner onScan={handleScanned} onCancel={() => setScanning(false)} />}
            {lookingUp && <div style={{ fontSize: '12px', color: C.textMuted, marginTop: '10px' }}>Looking up…</div>}
            {lookupError && <div style={{ fontSize: '12px', color: C.red, marginTop: '10px' }}>{lookupError}</div>}
          </div>
        )}

        {result && result.found === false && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px', textAlign: 'center' }}>
            <div style={{ fontSize: '13px', marginBottom: '14px' }}>Could not find a patient for this QR code.</div>
            <button onClick={() => { setResult(null); setScanning(true) }} style={{ padding: '10px 18px', background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '8px', cursor: 'pointer' }}>Scan again</button>
          </div>
        )}

        {result && result.found && (
          <div style={{ background: '#fff', border: `1px solid ${C.red || '#c0392b'}`, borderRadius: '14px', padding: '18px' }}>
            <div style={{ fontSize: '18px', fontWeight: 700, marginBottom: '4px' }}>{result.full_name}</div>
            <div style={{ fontSize: '12px', color: C.textMuted, marginBottom: '14px' }}>{result.medsa_id} · DOB {result.date_of_birth || '—'}</div>
            <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
              <div style={{ flex: 1, background: 'rgba(192,57,43,0.12)', borderRadius: '10px', padding: '12px', textAlign: 'center' }}>
                <div style={{ fontSize: '10px', color: C.red || '#c0392b' }}>Blood type</div>
                <div style={{ fontSize: '26px', fontWeight: 800, color: C.red || '#c0392b' }}>{result.blood_type || '—'}</div>
              </div>
              <div style={{ flex: 2, background: 'rgba(192,57,43,0.12)', borderRadius: '10px', padding: '12px' }}>
                <div style={{ fontSize: '10px', color: C.red || '#c0392b', marginBottom: '4px' }}>Emergency contact</div>
                <div style={{ fontSize: '13px', fontWeight: 600 }}>{result.emergency_contact_name ? `${result.emergency_contact_name} (${result.emergency_contact_rel || 'Contact'})` : 'Not set'}</div>
                <div style={{ fontSize: '12px', color: C.textSub }}>{result.emergency_contact_phone || '—'}</div>
              </div>
            </div>
            <div style={{ fontSize: '10px', color: C.red || '#c0392b', textTransform: 'uppercase', marginBottom: '4px' }}>Active conditions</div>
            {result.conditions.length > 0 ? result.conditions.map((c, i) => <div key={i} style={{ fontSize: '13px', padding: '3px 0' }}>◎ {c.condition_name}{c.severity ? ` (${c.severity})` : ''}</div>) : <div style={{ fontSize: '12px', color: C.textSub }}>None on file</div>}
            <div style={{ fontSize: '10px', color: C.red || '#c0392b', textTransform: 'uppercase', margin: '10px 0 4px' }}>Allergies</div>
            {result.allergies.length > 0 ? result.allergies.map((a, i) => <div key={i} style={{ fontSize: '13px', fontWeight: 700, color: C.red || '#c0392b', padding: '3px 0' }}>⚠ {a.allergen}{a.severity ? ` — ${a.severity}` : ''}</div>) : <div style={{ fontSize: '12px', color: C.textSub }}>None known</div>}
            <div style={{ fontSize: '10px', color: C.red || '#c0392b', textTransform: 'uppercase', margin: '10px 0 4px' }}>Current medications</div>
            {result.medications.length > 0 ? result.medications.map((m, i) => <div key={i} style={{ fontSize: '12.5px', color: C.textSub, padding: '2px 0' }}>◉ {m.medication_name}{m.dosage ? ` ${m.dosage}` : ''}</div>) : <div style={{ fontSize: '12px', color: C.textSub }}>None on file</div>}
            {result.familyHistory.length > 0 && <>
              <div style={{ fontSize: '10px', color: C.red || '#c0392b', textTransform: 'uppercase', margin: '10px 0 4px' }}>Family history (self-reported)</div>
              {result.familyHistory.map((fh, i) => <div key={i} style={{ fontSize: '12px', color: C.textSub, padding: '2px 0' }}>◈ {fh.relationship}: {fh.condition_name}</div>)}
            </>}
            <button onClick={() => { setResult(null); setScanning(true) }} style={{ width: '100%', marginTop: '16px', padding: '11px', background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '8px', cursor: 'pointer' }}>Scan another patient</button>
          </div>
        )}
      </div>
    </div>
  )
}
