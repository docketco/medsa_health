import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { extractScannedToken } from '../lib/scannedPatientCode'
import C from '../components/shared/colours'
import QrScanner from '../components/QrScanner'

// medsa.health/medical-scan - built per your call: the general-public QR
// (today's /emergency, no login, anyone who scans it) is going away - a
// layperson "can't do shit about the situation, and would risk data leak."
// QR access to a patient's safety data should only ever work for verified
// medical personnel, which is what this is. Two ways in:
// - Doctor/nurse: the SAME real identity already built for ClinicOps staff
//   (staff_credentials, real e-PC on file, hashed-password login via the
//   verify_staff_password RPC) - no second account to create, no new
//   verification mechanism, since one credentialed real one already exists.
// - Emergency responder (EMT/ambulance, hospital emergency staff): no public
//   licensed register exists for this the way doctors/nurses have one, so
//   this is a lighter, one-time check instead - an OTP to a real
//   institutional email (@fd.gov.hk, @ha.org.hk), good for this session only,
//   not a standing account.
// Once verified either way, this shows the SAME deeper, unredacted data a
// verified professional needs (DOB, medsa_id included - unlike the public
// card, which strips both), never stored client-side beyond this session.
// /emergency itself is not yet retired - this is the replacement to build
// out first, per your call, before that happens.

const EPC_ROLES = ['doctor']

export default function MedicalScanPage() {
  const [method, setMethod] = useState(null) // null | 'professional' | 'responder'
  const [token, setToken] = useState(null)
  const [verifiedLabel, setVerifiedLabel] = useState(null)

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
    const res = await fetch('/api/medical_scan/start_professional_session', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ medsaId: selectedStaff.medsa_id }),
    })
    const data = await res.json()
    setCheckingPin(false)
    if (data.status !== 'OK') { setPinError(data.message || 'Could not verify eligibility.'); return }
    setToken(data.token); setVerifiedLabel(data.verifiedLabel)
  }

  // ── Emergency responder (institutional email OTP) ──────────────────────
  const [email, setEmail] = useState('')
  const [emailSent, setEmailSent] = useState(false)
  const [sendingEmail, setSendingEmail] = useState(false)
  const [emailWarning, setEmailWarning] = useState(null)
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
    setEmailWarning(data.domainWarning); setEmailDevCode(data.devOnlyCode); setEmailSent(true)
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
    setToken(data.token); setVerifiedLabel(data.verifiedLabel)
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
    if (data.status !== 'OK') { setLookupError(data.message || 'Could not look this up.'); return }
    setResult(data)
  }

  return (
    <div style={{ minHeight: '100vh', background: C.beige, fontFamily: 'system-ui', padding: '24px 16px 40px' }}>
      <div style={{ maxWidth: 420, margin: '0 auto' }}>
        <div style={{ fontSize: '11px', color: C.textMuted, textAlign: 'center', marginBottom: '6px', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Medsa Medical Scanner</div>
        <div style={{ fontSize: '12px', color: C.textSub, textAlign: 'center', marginBottom: '20px', lineHeight: 1.5 }}>For credentialed medical personnel only - scan a patient's Medsa or Emergency Card QR to see their active conditions, allergies, medications and emergency contact.</div>

        {!token && !method && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div onClick={() => { setMethod('professional'); loadStaffList() }} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px', cursor: 'pointer' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '4px' }}>I'm a doctor or nurse</div>
              <div style={{ fontSize: '12px', color: C.textSub }}>Sign in with your existing Medsa staff credentials (real e-PC on file)</div>
            </div>
            <div onClick={() => setMethod('responder')} style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '16px', cursor: 'pointer' }}>
              <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '4px' }}>I'm an emergency responder</div>
              <div style={{ fontSize: '12px', color: C.textSub }}>Ambulance/hospital emergency staff - verify with your institutional email</div>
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
            ) : (
              <>
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>{selectedStaff.full_name} - enter your PIN</div>
                <input type="password" value={pin} onChange={e => { setPin(e.target.value); setPinError(null) }} placeholder="PIN" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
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
                <input value={email} onChange={e => setEmail(e.target.value)} placeholder="you@fd.gov.hk" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {otpError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{otpError}</div>}
                <button onClick={handleSendEmailOtp} disabled={sendingEmail || !email.trim()} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{sendingEmail ? 'Sending…' : 'Send code'}</button>
              </>
            ) : (
              <>
                {emailWarning && <div style={{ fontSize: '12px', color: C.amber || '#b8720a', marginBottom: '8px' }}>{emailWarning}</div>}
                <div style={{ fontSize: '13px', fontWeight: 600, marginBottom: '10px' }}>Enter the code sent to {email}</div>
                {emailDevCode && <div style={{ fontSize: '12px', color: C.textMuted, marginBottom: '8px' }}>No live email provider connected yet - your code is: <b>{emailDevCode}</b></div>}
                <input value={otpCode} onChange={e => { setOtpCode(e.target.value); setOtpError(null) }} placeholder="6-digit code" style={{ width: '100%', border: `0.5px solid ${C.border}`, borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px' }} />
                {otpError && <div style={{ fontSize: '12px', color: C.red, marginBottom: '8px' }}>{otpError}</div>}
                <button onClick={handleVerifyEmailOtp} disabled={verifyingOtp || !otpCode.trim()} style={{ width: '100%', padding: '11px', background: C.green || '#1f8a5f', color: '#fff', border: 'none', borderRadius: '8px', fontWeight: 600, cursor: 'pointer' }}>{verifyingOtp ? 'Verifying…' : 'Verify'}</button>
              </>
            )}
          </div>
        )}

        {token && !result && (
          <div style={{ background: C.card, border: `0.5px solid ${C.border}`, borderRadius: '12px', padding: '18px' }}>
            <div style={{ fontSize: '12px', color: C.green || '#1f8a5f', fontWeight: 600, marginBottom: '14px' }}>✓ Verified as {verifiedLabel}</div>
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
