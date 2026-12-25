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
// medical personnel, which is what this is. Two ways in:
// - Doctor/nurse: the SAME real identity already built for ClinicOps staff
//   (staff_credentials, real e-PC on file, hashed-password login via the
//   verify_staff_password RPC) - no second account to create, no new
//   verification mechanism, since one credentialed real one already exists.
// - Contracted institution staff (EMT/ambulance, hospital emergency staff,
//   or any institution that's signed a direct Medsa scan-access contract -
//   for hospitals and others who can't/won't run ClinicOps): no public
//   licensed register exists for most of these the way doctors/nurses have
//   one, so this is a lighter, one-time check instead - an OTP to a real
//   institutional email, good for this session only, not a standing
//   account. The institution's signed contract is what's actually vouching
//   for "anyone emailing from this domain is really their staff" - see
//   contracted_scan_domains and send_institutional_otp.js for the real
//   gate. Onboarding a whole institution's staff is one admin action
//   (adding their domain) with nothing further to maintain per person.
// Once verified either way, this shows the SAME deeper, unredacted data a
// verified professional needs (DOB, medsa_id included - unlike the public
// card, which strips both). /emergency itself is not yet retired - this is
// the replacement to build out first, per your call, before that happens.
//
// The professional login stays signed in across visits/reloads (a real
// session token in localStorage, 30 days), per your call - re-entering a
// PIN every single scan isn't realistic for someone using this throughout
// a shift. Single device at a time, same real mechanism ClinicOps's own
// StaffLogin already uses: a new login elsewhere overwrites this medsa_id's
// session row, and a 30s poll here notices the mismatch and signs the old
// device out. The responder path does NOT persist - it's a one-time,
// per-incident email verification with no standing identity to remember.

const EPC_ROLES = ['doctor']

export default function MedicalScanPage() {
  const [method, setMethod] = useState(null) // null | 'professional' | 'responder'
  const [token, setToken] = useState(null)
  const [verifiedLabel, setVerifiedLabel] = useState(null)
  const [sessionKind, setSessionKind] = useState(null) // 'professional' | 'institutional_email'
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
      if (saved?.token && saved?.medsaId) {
        setToken(saved.token); setVerifiedLabel(saved.verifiedLabel); setSessionKind('professional'); setMedsaId(saved.medsaId)
      }
    } catch {}
    setRestoring(false)
  }, [])

  function signOutLocally(message) {
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
    setToken(null); setVerifiedLabel(null); setSessionKind(null); setMedsaId(null); setMethod(null)
    if (message) setKickedOutMessage(message)
  }

  function handleSignOut() {
    if (medsaId) supabase.from('medical_scan_sessions').delete().eq('medsa_id', medsaId).eq('kind', 'professional').then(() => {})
    signOutLocally(null)
  }

  // Single device at a time, per your call - same real mechanism ClinicOps's
  // own StaffLogin already uses: a new login elsewhere overwrites this
  // medsa_id's row, and this poll notices the token no longer matches and
  // signs this device out. Fails open (a poll error just skips a check,
  // never locks someone out over a flaky request).
  useEffect(() => {
    if (sessionKind !== 'professional' || !medsaId || !token) return
    const interval = setInterval(async () => {
      const { data, error } = await supabase.from('medical_scan_sessions').select('token').eq('medsa_id', medsaId).eq('kind', 'professional').maybeSingle()
      if (!error && (!data || data.token !== token)) {
        signOutLocally('You were signed out because this account was signed in on another device.')
      }
    }, 30000)
    return () => clearInterval(interval)
  }, [sessionKind, medsaId, token])

  // ── Professional (doctor/nurse) login ───────────────────────────────────
  const [staffList, setStaffList] = useState(null)
  const [selectedStaff, setSelectedStaff] = useState(null)
  const [pin, setPin] = useState('')
  const [pinError, setPinError] = useState(null)
  const [checkingPin, setCheckingPin] = useState(false)

  async function loadStaffList() {
    const { data } = await supabase.from('staff_credentials')
      .select('medsa_id, full_name, role, is_nurse, epc_link, status')
      .eq('status', 'active').not('epc_link', 'is', null)
    setStaffList((data || []).filter(s => EPC_ROLES.includes(s.role) || s.is_nurse))
  }

  async function handlePinConfirm() {
    if (!selectedStaff || !pin) return
    setCheckingPin(true); setPinError(null)
    const { data: ok } = await supabase.rpc('verify_staff_password', { p_medsa_id: selectedStaff.medsa_id, p_password: pin })
    if (!ok) { setCheckingPin(false); setPinError("That PIN doesn't match."); return }
    // Same forced-change-on-first-login gap closed in ClinicOps's own
    // StaffLogin, reused here since this is the SAME staff_credentials
    // account - a bulk-imported temp password must not keep working
    // indefinitely just because this is a different app's login screen.
    const { data: credRow } = await supabase.from('staff_credentials').select('must_change_password').eq('medsa_id', selectedStaff.medsa_id).maybeSingle()
    if (credRow?.must_change_password) { setCheckingPin(false); setMustChangePassword(true); return }
    await finishProfessionalLogin()
  }

  async function finishProfessionalLogin() {
    const res = await fetch('/api/medical_scan/start_professional_session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ medsaId: selectedStaff.medsa_id }),
    })
    const data = await res.json()
    setCheckingPin(false)
    if (data.status !== 'OK') { setPinError(data.message || 'Could not verify eligibility.'); return }
    setToken(data.token); setVerifiedLabel(data.verifiedLabel); setSessionKind('professional'); setMedsaId(data.medsaId)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: data.token, verifiedLabel: data.verifiedLabel, medsaId: data.medsaId })) } catch {}
  }

  const [mustChangePassword, setMustChangePassword] = useState(false)
  const [forcedNewPassword, setForcedNewPassword] = useState('')
  const [forcingPasswordChange, setForcingPasswordChange] = useState(false)
  const [forcePasswordError, setForcePasswordError] = useState(null)
  async function handleForcePasswordChange() {
    setForcingPasswordChange(true); setForcePasswordError(null)
    // Real bug found live-testing: set_staff_password only ever writes
    // when pin_hash is still null (a one-time-onboarding guard) - it
    // silently no-ops for an account that already has a temp password,
    // which is every bulk-imported account this screen exists for. The
    // real reset needs service_role (admin_reset_staff_password), so
    // this goes through a server route instead of a direct client RPC.
    const res = await fetch('/api/staff/force_change_password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ medsaId: selectedStaff.medsa_id, oldPassword: pin, newPassword: forcedNewPassword }),
    })
    const data = await res.json()
    if (data.status !== 'OK') { setForcingPasswordChange(false); setForcePasswordError(data.message || 'Could not set your new password - try a stronger one.'); return }
    setForcingPasswordChange(false); setForcedNewPassword(''); setMustChangePassword(false); setCheckingPin(true)
    await finishProfessionalLogin()
  }

  // ── Emergency responder (institutional email OTP) ──────────────────────
  const [email, setEmail] = useState('')
  const [emailSent, setEmailSent] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [emailDevCode, setEmailDevCode] = useState(null)
  const [otpCode, setOtpCode] = useState('')
  const [verifyingOtp, setVerifyingOtp] = useState(false)
  const [otpError, setOtpError] = useState(null)

  async function handleSendEmailOtp() {
    if (!email.trim()) return
    setSendingEmail(true); setOtpError(null)
    const res = await fetch('/api/medical_scan/send_institutional_otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim() }),
    })
    const data = await res.json()
    setSendingEmail(false)
    if (data.status !== 'SENT') { setOtpError(data.message || 'Could not send a code.'); return }
    setEmailDevCode(data.devOnlyCode); setEmailSent(true)
  }

  async function handleVerifyEmailOtp() {
    if (!otpCode.trim()) return
    setVerifyingOtp(true); setOtpError(null)
    const res = await fetch('/api/medical_scan/verify_institutional_otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.trim(), code: otpCode.trim() }),
    })
    const data = await res.json()
    setVerifyingOtp(false)
    if (data.status !== 'OK') { setOtpError(data.message || "That code doesn't match."); return }
    setToken(data.token); setVerifiedLabel(data.verifiedLabel); setSessionKind('institutional_email')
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

        {!restoring && !token && !method && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div onClick={() => { setMethod('professional'); loadStaffList() }} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px', cursor: 'pointer' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '4px' }}>I'm a doctor or nurse</div>
              <div style={{ fontSize: '12px', color: C.textSub }}>Sign in with your existing Medsa staff credentials (real e-PC on file)</div>
            </div>
            <div onClick={() => setMethod('responder')} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px', cursor: 'pointer' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '4px' }}>I'm staff at a contracted institution</div>
              <div style={{ fontSize: '12px', color: C.textSub }}>Ambulance/hospital emergency staff, or staff at any institution that's signed a Medsa scan-access contract - verify with your institutional email</div>
            </div>
          </div>
        )}

        {!token && method === 'professional' && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div onClick={() => setMethod(null)} style={{ fontSize: '12px', color: C.accent || '#2f5dd6', cursor: 'pointer', marginBottom: '12px' }}>← Back</div>
            {!selectedStaff ? (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Find your name</div>
                {staffList === null && <div style={{ fontSize: '12px', color: C.textMuted }}>Loading…</div>}
                {staffList && staffList.length === 0 && <div style={{ fontSize: '12px', color: C.textMuted }}>No credentialed doctors/nurses found - make sure a real e-PC is on file.</div>}
                {staffList && staffList.map(s => (
                  <div key={s.medsa_id} onClick={() => setSelectedStaff(s)} style={{ padding: '10px 0', borderBottom: `0.5px solid ${C.border}`, cursor: 'pointer', fontSize: '13px' }}>
                    {s.full_name} <span style={{ color: C.textMuted, fontSize: '11px' }}>({s.role === 'doctor' ? 'Doctor' : 'Nurse'})</span>
                  </div>
                ))}
              </>
            ) : mustChangePassword ? (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '6px' }}>Choose your own password</div>
                <div style={{ fontSize: '12px', color: C.textSub, marginBottom: '10px' }}>This account is still using its one-time temporary password - set a real one to continue.</div>
                <input type="password" value={forcedNewPassword} onChange={e => { setForcedNewPassword(e.target.value); setForcePasswordError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !forcingPasswordChange && forcedNewPassword) handleForcePasswordChange() }} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {forcePasswordError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{forcePasswordError}</div>}
                <button onClick={handleForcePasswordChange} disabled={forcingPasswordChange || !forcedNewPassword} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{forcingPasswordChange ? 'Saving…' : 'Set password & continue'}</button>
              </>
            ) : (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>{selectedStaff.full_name} - enter your PIN</div>
                <input type="password" value={pin} onChange={e => { setPin(e.target.value); setPinError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !checkingPin && pin) handlePinConfirm() }} placeholder="PIN" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {pinError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{pinError}</div>}
                <button onClick={handlePinConfirm} disabled={checkingPin || !pin} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{checkingPin ? 'Checking…' : 'Sign in'}</button>
              </>
            )}
          </div>
        )}

        {!token && method === 'responder' && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div onClick={() => setMethod(null)} style={{ fontSize: '12px', color: C.accent || '#2f5dd6', cursor: 'pointer', marginBottom: '12px' }}>← Back</div>
            {!emailSent ? (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Your institutional email</div>
                <div style={{ fontSize: '11px', color: C.textMuted, marginBottom: '8px' }}>Only email domains Medsa has a signed scan-access contract with can get a code - if yours doesn't work, ask your institution to contact Medsa.</div>
                <input value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !sendingEmail && email.trim()) handleSendEmailOtp() }} placeholder="you@fd.gov.hk" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {otpError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{otpError}</div>}
                <button onClick={handleSendEmailOtp} disabled={sendingEmail || !email.trim()} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{sendingEmail ? 'Sending…' : 'Send code'}</button>
              </>
            ) : (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Enter the code sent to {email}</div>
                {emailDevCode && <div style={{ fontSize: '12px', color: C.textMuted, marginBottom: '8px' }}>No live email provider connected yet - your code is: <b>{emailDevCode}</b></div>}
                <input value={otpCode} onChange={e => { setOtpCode(e.target.value); setOtpError(null) }} onKeyDown={e => { if (e.key === 'Enter' && !verifyingOtp && otpCode.trim()) handleVerifyEmailOtp() }} placeholder="6-digit code" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {otpError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{otpError}</div>}
                <button onClick={handleVerifyEmailOtp} disabled={verifyingOtp || !otpCode.trim()} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{verifyingOtp ? 'Verifying…' : 'Verify'}</button>
              </>
            )}
          </div>
        )}

        {token && !result && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
              <div style={{ fontSize: '12px', color: C.green || '#1f8a5f', fontWeight: 600 }}>✓ Verified as {verifiedLabel}</div>
              {sessionKind === 'professional' && <span onClick={handleSignOut} style={{ fontSize: '11px', color: C.textMuted, cursor: 'pointer', textDecoration: 'underline' }}>Sign out</span>}
            </div>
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
