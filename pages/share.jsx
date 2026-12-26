import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { resolveScannedPatient } from '../lib/scannedPatientCode'
import C from '../components/shared/colours'
import QrScanner from '../components/QrScanner'

// medsa.health/share - public, no Medsa login required (that's the whole
// point - it's for a clinic that ISN'T on Medsa). For a non-Medsa clinic
// to either send a file into a patient's Medsa record (upload) or
// request a bundle of the patient's data (download).
//
// Redesigned per your call: a clinic that passes the real registry+OTP
// gate once now gets a free, persistent clinic_accounts login instead of
// redoing that gate every visit. This stays low-risk only because it's
// capped at exactly what the old one-off flow already allowed - upload
// for a patient who's actually there, or a patient-approved download -
// nothing more, until a human upgrades them to a real partner (that
// upgrade path, and the "can't pass the check at all" manual/in-person
// account-creation path, are both deferred, reminder for later). A
// password alone never starts a new session - every fresh login still
// redoes a step-up OTP against the registry's own contact, which is
// what "logs the other device out" when it happens. Downloads now
// require being logged in at all - the old anonymous one-off download
// path is gone, since a patient themselves could be the one testing
// whether an unaccountable drive-by request works.
//
// Upload still has a typed-HKID fallback to scanning (a result that
// comes back days after the patient's already gone home) - that part
// is unchanged from before.
//
// Scope: this is continuity-of-care only - getting a real document into
// (or out of) a patient's Medsa record so their other doctors can see it.
// It is deliberately NOT wired into any insurance claim or reimbursement
// flow, and shouldn't be. If a patient wants to use a document uploaded
// here to file an out-of-network reimbursement claim, that's their own
// path through a real claims aggregator (e.g. MediConCen) or the insurer
// directly - Medsa doesn't process out-of-network claims for insurers it
// has no relationship with (see the matching note in TpaClinicApp.jsx).

const SESSION_KEY = 'medsaShareSession'
function storeSession(loginIdentifier, sessionToken) {
  try { localStorage.setItem(SESSION_KEY, JSON.stringify({ loginIdentifier, sessionToken })) } catch (e) {}
}
function loadStoredSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null') } catch (e) { return null }
}
function clearStoredSession() {
  try { localStorage.removeItem(SESSION_KEY) } catch (e) {}
}

export default function SharePage() {
  // start = choose login/signup | login_identity | gate (signup)
  // | manual_request | otp_channel_choice | otp_challenge | create_password
  // | logged_out_notice | choose | upload_file | upload_scan | upload_syncing
  // | upload_done | download_scan | download_waiting | download_ready | error
  const [stage, setStage] = useState('loading')
  const [clinicRegNumber, setClinicRegNumber] = useState('')
  const [businessRegNumber, setBusinessRegNumber] = useState('')
  const [gateError, setGateError] = useState(null)
  const [verifying, setVerifying] = useState(false)
  const [verificationResult, setVerificationResult] = useState(null)
  const [otpState, setOtpState] = useState(null)
  const [otpChannels, setOtpChannels] = useState([])
  const [otpSending, setOtpSending] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [otpVerifying, setOtpVerifying] = useState(false)
  const [otpVerifyResult, setOtpVerifyResult] = useState(null)
  // Which flow the OTP challenge is actually for - decides what happens
  // the moment it comes back VERIFIED (set a password for a brand-new
  // account, or finish logging an existing one in, same OTP mechanism
  // either way).
  const [otpPurpose, setOtpPurpose] = useState(null) // 'signup' | 'login' | 'reverify'
  const [file, setFile] = useState(null)
  const [error, setError] = useState(null)
  const [requestId, setRequestId] = useState(null)
  const [bundledRecords, setBundledRecords] = useState(null)
  const [noContactOnFile, setNoContactOnFile] = useState(false)
  const [contactVerified, setContactVerified] = useState(false)
  const [typedHkid, setTypedHkid] = useState('')
  const [typedIdError, setTypedIdError] = useState(null)
  const [resolvingTypedId, setResolvingTypedId] = useState(false)

  // Account state - set once logged in (fresh signup, fresh login, or a
  // resumed still-valid session). null means "no account" - the old
  // anonymous self-declared-name path for a clinic that never matched a
  // real registry still works without one, upload-only.
  const [clinicSession, setClinicSession] = useState(null)
  const [loginIdentifier, setLoginIdentifier] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginError, setLoginError] = useState(null)
  const [loggingIn, setLoggingIn] = useState(false)
  const [createPassword, setCreatePassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [creatingAccount, setCreatingAccount] = useState(false)
  const [createAccountError, setCreateAccountError] = useState(null)

  // "Can't pass the check" path - contact collection only, per your
  // call. No account, no upload/download here - a human independently
  // looks the clinic up and calls the number THEY find (not this form's
  // phone field) before anything is created.
  const [manualForm, setManualForm] = useState({ clinicName:'', phone:'', address:'', email:'' })
  const [manualSubmitting, setManualSubmitting] = useState(false)
  const [manualSubmitError, setManualSubmitError] = useState(null)

  // On load: resume an already-valid session straight to the dashboard,
  // route a due reverification into the same OTP flow signup/login use,
  // or explain why a session is no longer valid before sending them back
  // to start - never silently drop them back to square one with no
  // explanation, per your call on avoiding confusion.
  useEffect(() => {
    const stored = loadStoredSession()
    if (!stored) { setStage('start'); return }
    ;(async () => {
      const res = await fetch('/api/cds/clinic_account', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'session_check', ...stored }),
      })
      const result = await res.json()
      if (result.status === 'OK') {
        setLoginIdentifier(stored.loginIdentifier)
        setClinicSession({ loginIdentifier: stored.loginIdentifier, verifiedClinicId: result.verifiedClinicId, reverifyDueAt: result.reverifyDueAt })
        setVerificationResult({ id: result.verifiedClinicId, ...result.clinic })
        setStage(result.mustResetPassword ? 'force_reset_password' : 'choose')
      } else if (result.status === 'REVERIFY_REQUIRED') {
        await startStepUp(stored.loginIdentifier, result.verifiedClinicId, 'reverify')
      } else {
        clearStoredSession()
        setStage(result.reason === 'logged_in_elsewhere' ? 'logged_out_notice' : 'start')
      }
    })()
  }, [])

  async function startStepUp(identifier, verifiedClinicId, purpose) {
    setLoginIdentifier(identifier)
    setVerificationResult({ id: verifiedClinicId })
    setOtpPurpose(purpose)
    const chRes = await fetch('/api/cds/send_clinic_otp', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verifiedClinicId, action: 'list_channels' }),
    })
    const chResult = await chRes.json()
    if (!chResult.channels?.length) {
      setError("Could not reach this clinic's registry contact to confirm it's you - contact Medsa for help.")
      setStage('error')
      return
    }
    setOtpChannels(chResult.channels)
    setStage('otp_channel_choice')
  }

  // Redesigned per your call: ORPHF/BRN alone is enough to verify
  // eligibility and move straight to OTP - a self-typed clinic name was
  // never used for verification (only the registry's own matched name
  // is), so asking for it upfront was a redundant extra field.
  async function handleGateSubmit() {
    if (!clinicRegNumber.trim() && !businessRegNumber.trim()) { setGateError('At least one real registration number (ORPHF or Business Registration) is required to verify eligibility.'); return }
    setGateError(null)
    setVerifying(true)
    try {
      const res = await fetch('/api/cds/verify_clinic_credentials', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ businessRegistrationNumber: businessRegNumber, orphfCode: clinicRegNumber }),
      })
      const result = await res.json()
      await afterVerification(result)
    } catch (e) {
      await afterVerification({ status: 'ERROR', message: 'Could not reach the verification service.' })
    }
  }

  async function afterVerification(result) {
    setVerificationResult(result)
    setVerifying(false)
    setNoContactOnFile(false)

    const realMatch = result.br_status === 'matched' || result.orphf_status === 'matched'

    // Nothing matched (or the check itself failed) - there's no verified
    // name and no registry contact to ever build an account on. Per
    // your call, this no longer self-declares and proceeds anonymously -
    // it routes to a contact-collection form instead, and a human
    // verifies and creates a real account before anything can be
    // uploaded or downloaded.
    if (!realMatch) { setStage('manual_request'); return }

    // Real gap you caught: this used to skip OTP entirely for 30 days
    // once ANY successful OTP had happened for this registration number -
    // but the registration number is public information, not a secret.
    // Every signup OTP below is the real, mandatory first step toward an
    // account - never skipped.
    if (result.id) {
      const chRes = await fetch('/api/cds/send_clinic_otp', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ verifiedClinicId: result.id, action: 'list_channels' }),
      })
      const chResult = await chRes.json()
      if (chResult.channels?.length > 0) {
        setOtpPurpose('signup')
        setOtpChannels(chResult.channels)
        setStage('otp_channel_choice')
        return
      }
      // Matched, but the registry itself has no phone or email on file -
      // contact verification (and so an account) genuinely isn't
      // possible here, not skipped. Deliberately NOT offering a
      // self-typed phone/license-upload fallback here - either one would
      // be just as unprovable as the registry number alone. The only
      // real fix for a clinic like this is the deferred manual/in-person
      // path, not a form field.
      setNoContactOnFile(true)
    }
    setStage('choose')
  }

  async function handleManualRequestSubmit() {
    const f = manualForm
    if (!f.clinicName.trim() || !f.phone.trim() || !f.address.trim() || !f.email.trim()) {
      setManualSubmitError('Clinic name, phone, address, and email are all required.'); return
    }
    setManualSubmitting(true); setManualSubmitError(null)
    const res = await fetch('/api/cds/submit_clinic_verification_request', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ clinicName: f.clinicName, phone: f.phone, address: f.address, email: f.email }),
    })
    const result = await res.json()
    setManualSubmitting(false)
    if (result.status !== 'SUBMITTED') { setManualSubmitError(result.message || 'Could not submit - please try again.'); return }
    setStage('manual_request_done')
  }

  async function handleChooseChannel(channel) {
    setOtpSending(true)
    const res = await fetch('/api/cds/send_clinic_otp', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ verifiedClinicId: verificationResult.id, action: 'send', channel }),
    })
    const result = await res.json()
    setOtpState(result)
    setOtpSending(false)
    if (result.status === 'SENT') setStage('otp_challenge')
  }

  async function handleOtpVerify() {
    if (otpCode.trim().length < 6) return
    setOtpVerifying(true)
    const res = await fetch('/api/cds/verify_clinic_otp', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ verifiedClinicId: verificationResult.id, code: otpCode }),
    })
    const result = await res.json()
    setOtpVerifyResult(result)
    setOtpVerifying(false)
    if (result.status !== 'VERIFIED') return
    setContactVerified(true)

    if (otpPurpose === 'signup') { setStage('create_password'); return }

    if (otpPurpose === 'login' || otpPurpose === 'reverify') {
      const finRes = await fetch('/api/cds/clinic_account', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ action: otpPurpose === 'login' ? 'login_finalize' : 'reverify_finalize', loginIdentifier, verifiedClinicId: verificationResult.id }),
      })
      const finResult = await finRes.json()
      if (finResult.status !== 'LOGGED_IN') { setError(finResult.message || 'Could not finish logging in.'); setStage('error'); return }
      storeSession(loginIdentifier, finResult.sessionToken)
      setClinicSession({ loginIdentifier, verifiedClinicId: verificationResult.id })
      setVerificationResult(v => ({ ...v, ...finResult.clinic }))
      setStage(finResult.mustResetPassword ? 'force_reset_password' : 'choose')
      return
    }
    setStage('choose')
  }

  // Only reachable for an admin-issued temp password (never a self-serve
  // signup one) - gated before 'choose' so a clinic can't upload/download
  // on the one-time password shown to staff on screen.
  const [newPassword, setNewPassword] = useState('')
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('')
  const [resetPasswordError, setResetPasswordError] = useState(null)
  const [resettingPassword, setResettingPassword] = useState(false)
  async function handleForceResetPassword() {
    if (!newPassword) { setResetPasswordError('A new password is required.'); return }
    if (newPassword !== newPasswordConfirm) { setResetPasswordError('Passwords do not match.'); return }
    const stored = loadStoredSession()
    if (!stored) { setResetPasswordError('Your session has expired - please log in again.'); return }
    setResettingPassword(true); setResetPasswordError(null)
    const res = await fetch('/api/cds/clinic_account', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ action: 'reset_password', ...stored, newPassword }),
    })
    const result = await res.json()
    setResettingPassword(false)
    if (result.status !== 'OK') { setResetPasswordError(result.message || 'Could not set your new password.'); return }
    setStage('choose')
  }

  async function handleLoginSubmit() {
    if (!loginIdentifier.trim() || !loginPassword) { setLoginError('Email/phone and password are required.'); return }
    setLoginError(null); setLoggingIn(true)
    const res = await fetch('/api/cds/clinic_account', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ action: 'login_password', loginIdentifier, password: loginPassword }),
    })
    const result = await res.json()
    setLoggingIn(false)
    if (result.status !== 'PASSWORD_OK') { setLoginError(result.message || 'Could not log in.'); return }
    setVerificationResult({ id: result.verifiedClinicId, ...result.clinic })
    await startStepUp(loginIdentifier, result.verifiedClinicId, 'login')
  }

  async function handleCreateAccount() {
    if (!loginIdentifier.trim() || !createPassword) { setCreateAccountError('Email/phone and password are required.'); return }
    if (createPassword !== confirmPassword) { setCreateAccountError('Passwords do not match.'); return }
    setCreatingAccount(true); setCreateAccountError(null)
    const res = await fetch('/api/cds/clinic_account', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        action: 'signup', verifiedClinicId: verificationResult.id, loginIdentifier,
        loginChannel: loginIdentifier.includes('@') ? 'email' : 'phone', password: createPassword,
      }),
    })
    const result = await res.json()
    setCreatingAccount(false)
    if (result.status !== 'CREATED') { setCreateAccountError(result.message || 'Could not create the account.'); return }
    storeSession(result.loginIdentifier, result.sessionToken)
    setClinicSession({ loginIdentifier: result.loginIdentifier, verifiedClinicId: verificationResult.id })
    setVerificationResult(v => ({ ...v, ...result.clinic }))
    setStage('choose')
  }

  async function handleLogout() {
    const stored = loadStoredSession()
    if (stored) await fetch('/api/cds/clinic_account', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ action: 'logout', ...stored }) }).catch(()=>{})
    clearStoredSession()
    setClinicSession(null)
    setStage('start')
  }

  // Re-checked right before any upload/download, never just trusted from
  // page load - a login elsewhere, or a reverify window passing, needs to
  // interrupt here, not silently let a stale session through.
  async function ensureSessionFresh() {
    if (!clinicSession) return true
    const stored = loadStoredSession()
    if (!stored) { setStage('logged_out_notice'); return false }
    const res = await fetch('/api/cds/clinic_account', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ action: 'session_check', ...stored }) })
    const result = await res.json()
    if (result.status === 'OK') return true
    if (result.status === 'REVERIFY_REQUIRED') { await startStepUp(stored.loginIdentifier, result.verifiedClinicId, 'reverify'); return false }
    clearStoredSession(); setClinicSession(null)
    setStage(result.reason === 'logged_in_elsewhere' ? 'logged_out_notice' : 'start')
    return false
  }

  // Real gap found while fixing this: the uploaded file used to only
  // ever land in external-clinic-uploads with nothing anywhere reading
  // it back - no patient-facing screen, no record, it just sat there.
  // Writes to the exact same bucket/table patient self-uploads already
  // use (medical_record_attachments + patient-uploaded-records) so it
  // actually shows up under the patient's own Records -> Upload tab,
  // tagged unverified same as every other externally-sourced document.
  //
  // Security fix: label with the registry-CONFIRMED name when there is
  // one, never the self-typed clinicName.
  function verifiedClinicName() {
    return verificationResult?.clinic_name_matched_orphf || verificationResult?.clinic_name_matched_br || null
  }
  function regNumber() {
    return verificationResult?.business_registration_number || verificationResult?.orphf_registration_code || clinicRegNumber || businessRegNumber
  }

  // Per your call: a real patient physically scanning their own QR in
  // front of the clinic is a much stronger signal than registry+OTP
  // alone - faking that needs a real, cooperating patient present, not
  // just a phished code. Tracked here (external_share_requests only, not
  // on the record itself) so it can surface in the outreach tracker as
  // an extra confidence signal, separate from verification_status.
  async function completeUpload(patient, patientPresent) {
    setStage('upload_syncing')
    const displayName = verifiedClinicName() || 'Unknown clinic'
    const path = `${patient.medsa_id || patient.id}/${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (upErr) { setError(upErr.message); setStage('error'); return }
    const { error: attErr } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'other', file_url: path,
      file_name: `${displayName}: ${file.name}`, verification_status: contactVerified ? 'verified' : 'unverified',
    })
    if (attErr) { setError(attErr.message); setStage('error'); return }
    await supabase.from('external_share_requests').insert({
      patient_id: patient.id, direction: 'upload', clinic_name: displayName, clinic_registration_number: regNumber(),
      status: 'fulfilled', uploaded_file_url: path, uploaded_file_name: file.name,
      responded_at: new Date().toISOString(), expires_at: new Date(Date.now() + 24*60*60*1000).toISOString(),
      patient_present: patientPresent,
    })
    // Best-effort, never blocks completing the upload on the clinic's
    // screen - VAPID_PRIVATE_KEY is server-only, so this has to be a
    // separate call rather than something done from here directly.
    fetch('/api/patient/notify_share_upload', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ patientId: patient.id, clinicName: displayName }),
    }).catch(()=>{})
    setStage('upload_done')
  }

  async function handleTypedIdUpload() {
    const id = typedHkid.trim()
    if (!id) return
    setResolvingTypedId(true); setTypedIdError(null)
    const { data: patient } = await supabase.from('patients').select('id, full_name, medsa_id').eq('hkid', id).maybeSingle()
    setResolvingTypedId(false)
    if (!patient) { setTypedIdError("No patient found with that HKID - double-check it, or ask them to show you their QR code instead."); return }
    await completeUpload(patient, false)
  }

  async function handleQrScanned(qrData, direction) {
    const patient = await resolveScannedPatient(qrData)
    if (!patient) { setError('Could not find a patient for this QR code.'); setStage('error'); return }

    if (direction === 'upload') {
      await completeUpload(patient, true)
    } else {
      const { data: req, error: insErr } = await supabase.from('external_share_requests').insert({
        patient_id: patient.id, direction: 'download', clinic_name: verifiedClinicName() || 'Unknown clinic', clinic_registration_number: regNumber(),
        status: 'pending', expires_at: new Date(Date.now() + 30*60*1000).toISOString(), patient_present: true,
      }).select('id').maybeSingle()
      if (insErr || !req) { setError(insErr?.message || 'Could not create the request.'); setStage('error'); return }
      setRequestId(req.id)
      setStage('download_waiting')
    }
  }

  async function goToUpload() {
    if (!(await ensureSessionFresh())) return
    setStage('upload_file')
  }
  async function goToDownload() {
    if (!(await ensureSessionFresh())) return
    setStage('download_scan')
  }

  useEffect(() => {
    if (stage !== 'download_waiting' || !requestId) return
    const interval = setInterval(async () => {
      const { data } = await supabase.from('external_share_requests').select('status, bundled_record_ids').eq('id', requestId).maybeSingle()
      if (data?.status === 'fulfilled') {
        const { data: records } = await supabase.from('medical_records').select('*').in('id', data.bundled_record_ids || [])
        setBundledRecords(records || [])
        setStage('download_ready')
      } else if (data?.status === 'declined') {
        setError('The patient declined this request.')
        setStage('error')
      }
    }, 4000)
    return () => clearInterval(interval)
  }, [stage, requestId])

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'28px',maxWidth:400,width:'100%'}}>

        {stage==='loading' && <div style={{textAlign:'center',fontSize:'13px',color:C.textMuted}}>Loading...</div>}

        {stage==='logged_out_notice' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>You were logged out</div>
          <div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#e65100',lineHeight:1.5}}>This account was signed in on another device, which only ever happens one at a time - so this device was signed out. If that wasn't you, contact Medsa immediately.</div>
          <button onClick={()=>setStage('start')} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>Continue</button>
        </>}

        {stage==='start' && <>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Medsa Share</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px'}}>For a clinic not using Medsa. Send or request patient data.</div>
          <button onClick={()=>setStage('login_identity')} style={{width:'100%',padding:'14px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',marginBottom:'10px'}}>Log in</button>
          <button onClick={()=>setStage('gate')} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>First time - verify your clinic</button>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'14px',lineHeight:1.5}}>Verifying creates a free account, so you won't need to redo this every visit. Logging in from a new device still re-confirms it's you via a fresh code to your clinic's registry contact - a password alone is never enough on its own.</div>
        </>}

        {stage==='login_identity' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'14px'}}>Log in</div>
          <input value={loginIdentifier} onChange={e=>setLoginIdentifier(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleLoginSubmit()}} placeholder="Email or phone" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input type="password" value={loginPassword} onChange={e=>setLoginPassword(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleLoginSubmit()}} placeholder="Password" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>
          {loginError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{loginError}</div>}
          <button onClick={handleLoginSubmit} disabled={loggingIn} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:loggingIn?'default':'pointer',opacity:loggingIn?0.7:1,marginBottom:'8px'}}>{loggingIn?'Checking...':'Continue'}</button>
          <button onClick={()=>{setStage('start');setLoginError(null)}} style={{width:'100%',padding:'10px',background:'none',border:'none',color:C.textSub,fontSize:'12px',cursor:'pointer'}}>Back</button>
        </>}

        {stage==='create_password' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Create your clinic's account</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>You won't need to verify again every visit. Only one device can be logged in at a time - logging in elsewhere signs this one out, and you'll be asked to reconfirm it's you (a fresh code to your registry contact, not just the password) about every 6 months.</div>
          <input value={loginIdentifier} onChange={e=>setLoginIdentifier(e.target.value)} placeholder="Email or phone to log in with" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input type="password" value={createPassword} onChange={e=>setCreatePassword(e.target.value)} placeholder="Password (8+ chars, a number, a capital, a symbol)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input type="password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleCreateAccount()}} placeholder="Confirm password" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>
          {createAccountError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{createAccountError}</div>}
          <button onClick={handleCreateAccount} disabled={creatingAccount} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:creatingAccount?'default':'pointer',opacity:creatingAccount?0.7:1}}>{creatingAccount?'Creating...':'Create account'}</button>
        </>}

        {stage==='force_reset_password' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Set your own password</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>This account was set up with a one-time password issued by Medsa staff - choose your own before continuing.</div>
          <input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password (8+ chars, a number, a capital, a symbol)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input type="password" value={newPasswordConfirm} onChange={e=>setNewPasswordConfirm(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleForceResetPassword()}} placeholder="Confirm new password" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>
          {resetPasswordError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{resetPasswordError}</div>}
          <button onClick={handleForceResetPassword} disabled={resettingPassword} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:resettingPassword?'default':'pointer',opacity:resettingPassword?0.7:1}}>{resettingPassword?'Saving...':'Set password & continue'}</button>
        </>}

        {stage==='gate' && <>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Verify your clinic</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'18px'}}>This creates your clinic's account - you'll only need to do this once.</div>
          <input value={clinicRegNumber} onChange={e=>setClinicRegNumber(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleGateSubmit()}} placeholder="ORPHF licence/exemption code (e.g. CE000001)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>or</div>
          <input value={businessRegNumber} onChange={e=>setBusinessRegNumber(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleGateSubmit()}} placeholder="Business Registration Number (e.g. C1572528)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'14px'}}>Only one of these two is required - fill in whichever one you actually have. No need to enter a clinic name here - if either number matches a real registry, we already know the clinic's actual name from there.</div>
          {gateError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{gateError}</div>}
          <button onClick={handleGateSubmit} disabled={verifying} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:verifying?'default':'pointer',opacity:verifying?0.7:1,marginBottom:'8px'}}>{verifying?'Verifying...':'Continue'}</button>
          <button onClick={()=>{setStage('start');setGateError(null)}} style={{width:'100%',padding:'10px',background:'none',border:'none',color:C.textSub,fontSize:'12px',cursor:'pointer'}}>Back</button>
        </>}

        {stage==='manual_request' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>We can't verify this automatically</div>
          <div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#e65100',lineHeight:1.5}}>{'\u26a0'} Neither number matched a real registry. Leave your details and Medsa will verify you and set up an account - we don't allow uploads or downloads until that's done.</div>
          <input value={manualForm.clinicName} onChange={e=>setManualForm(f=>({...f,clinicName:e.target.value}))} placeholder="Clinic name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input value={manualForm.phone} onChange={e=>setManualForm(f=>({...f,phone:e.target.value}))} placeholder="Phone number" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input value={manualForm.address} onChange={e=>setManualForm(f=>({...f,address:e.target.value}))} placeholder="Clinic address" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <input value={manualForm.email} onChange={e=>setManualForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>
          {manualSubmitError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{manualSubmitError}</div>}
          <button onClick={handleManualRequestSubmit} disabled={manualSubmitting} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:manualSubmitting?'default':'pointer',opacity:manualSubmitting?0.7:1}}>{manualSubmitting?'Submitting...':'Submit'}</button>
        </>}

        {stage==='manual_request_done' && <>
          <div style={{fontSize:'32px',textAlign:'center',marginBottom:'10px'}}>{'\u2713'}</div>
          <div style={{fontSize:'15px',fontWeight:700,textAlign:'center',marginBottom:'6px'}}>Request sent</div>
          <div style={{fontSize:'13px',color:C.textSub,textAlign:'center'}}>Medsa will contact you to verify your clinic and set up an account.</div>
        </>}

        {stage==='otp_channel_choice' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{otpPurpose==='reverify' ? "Re-confirm it's still you" : "Confirm you're from this clinic"}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px'}}>
            {/* Real gap you caught: this used to show the exact same
                generic copy as a first-time signup, even when it popped
                up mid-session on an already-logged-in account - with
                zero explanation of why, since reverify can fire from
                ensureSessionFresh() right before an upload/download, not
                just at login. */}
            {otpPurpose==='reverify' && "It's been 6 months since this clinic last confirmed its contact with Medsa - re-checked periodically, even for an already-logged-in account, so a stolen password alone can never be enough on its own. "}
            Choose how to receive a code - sent only to the contact the government registry has on file for this clinic, not anything typed above.
          </div>
          <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
            {otpChannels.includes('call')&&<button onClick={()=>handleChooseChannel('call')} disabled={otpSending} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>Phone call</button>}
            {otpChannels.includes('text')&&<button onClick={()=>handleChooseChannel('text')} disabled={otpSending} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>Text message</button>}
            {otpChannels.includes('email')&&<button onClick={()=>handleChooseChannel('email')} disabled={otpSending} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>Email</button>}
          </div>
          {otpSending&&<div style={{fontSize:'12px',color:C.textMuted,marginTop:'10px',textAlign:'center'}}>Sending...</div>}
        </>}

        {stage==='otp_challenge' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Enter the code</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px'}}>Sent via {otpState?.channel} to {otpState?.target} - the registry's own contact for this clinic.</div>
          {otpState?.devOnlyCode&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#e65100'}}>{'\u25c7'} No live SMS/voice/email provider connected yet - shown here for now: <strong>{otpState.devOnlyCode}</strong></div>}
          <input value={otpCode} onChange={e=>setOtpCode(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleOtpVerify()}} placeholder="6-digit code" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px',letterSpacing:'2px'}}/>
          {otpVerifyResult?.status==='INCORRECT'&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>That code doesn't match.</div>}
          {otpVerifyResult?.status==='EXPIRED'&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>That code expired - request a new one.</div>}
          {otpVerifyResult?.status==='ERROR'&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>{otpVerifyResult.message || 'Something went wrong - try again.'}</div>}
          <button onClick={handleOtpVerify} disabled={otpVerifying||otpCode.length<6} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',marginBottom:'8px',opacity:otpVerifying||otpCode.length<6?0.6:1}}>{otpVerifying?'Checking...':'Confirm'}</button>
          <button onClick={()=>setStage('otp_channel_choice')} style={{width:'100%',padding:'10px',background:'none',border:'none',color:C.textSub,fontSize:'12px',cursor:'pointer'}}>Try a different channel</button>
        </>}

        {stage==='choose' && <>
          {clinicSession && <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'14px',paddingBottom:'12px',borderBottom:`0.5px solid ${C.border}`}}>
            <div style={{fontSize:'11px',color:C.textMuted}}>Logged in as {clinicSession.loginIdentifier}</div>
            <button onClick={handleLogout} style={{background:'none',border:'none',color:C.textSub,fontSize:'11px',cursor:'pointer',textDecoration:'underline'}}>Log out</button>
          </div>}
          {verificationResult?.status==='REMEMBERED'&&<div style={{background:'#e3f2fd',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#1565c0'}}>{'\u2713'} Already verified on a previous visit (checked {new Date(verificationResult.last_checked_at).toLocaleDateString()}) - no need to re-check the registry, though confirming it's you is never skipped.</div>}
          {verificationResult?.status==='CHECKED'&&<>
            {verificationResult.br_status==='matched'&&<div style={{background:'#e8f5e9',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#2e7d32'}}>{'\u2713'} Business Registration matched live: {verificationResult.clinic_name_matched_br}</div>}
            {verificationResult.br_status==='no_match'&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#e65100'}}>{'\u25c7'} Business Registration Number not found in the live Companies Registry.</div>}
            {verificationResult.orphf_status==='matched'&&<div style={{background:'#e8f5e9',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#2e7d32'}}>{'\u2713'} ORPHF licence matched: {verificationResult.clinic_name_matched_orphf}</div>}
            {verificationResult.orphf_status==='no_match'&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#e65100'}}>{'\u25c7'} No match in the Small Practice Clinic registry - this covers that facility type only, not every licensed clinic yet.</div>}
            {verificationResult.overall_status==='unverified'&&<div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#c62828'}}>{'\u26a0'} Neither number matched a real registry. Proceeding, but this clinic is not verified.</div>}
          </>}
          {verificationResult?.status==='ERROR'&&<div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#c62828'}}>{'\u26a0'} Verification service unavailable - proceeding on the registration number provided without confirmation.</div>}
          {noContactOnFile&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#e65100'}}>{'\u26a0'} This clinic matched a real registry, but the registry has no phone or email on file for it - a contact code couldn't be sent, so no account can be created either. Proceeding without contact confirmation - uploads only.</div>}
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'16px'}}>What do you need to do?</div>
          <button onClick={goToUpload} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',marginBottom:'10px',textAlign:'left'}}>
            Upload — send a file into this patient's Medsa record
          </button>
          {clinicSession ? (
            <button onClick={goToDownload} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>
              Download — request data from this patient
            </button>
          ) : (
            <div style={{fontSize:'11px',color:C.textMuted,lineHeight:1.5}}>Downloading patient data needs a logged-in clinic account - verify your clinic from the start screen to create one.</div>
          )}
        </>}

        {stage==='upload_file' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'12px'}}>Upload the file first</div>
          <input type="file" onChange={e=>setFile(e.target.files[0])} style={{marginBottom:'16px'}}/>
          <button disabled={!file} onClick={()=>setStage('upload_scan')} style={{width:'100%',padding:'12px',background:file?C.green:C.border,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:file?'pointer':'default'}}>Submit, then scan patient QR</button>
        </>}

        {stage==='upload_scan' && <>
          <QrScanner onScan={(data)=>handleQrScanned(data,'upload')} onCancel={()=>setStage('upload_file')}/>
          <div style={{marginTop:'16px',paddingTop:'16px',borderTop:`0.5px solid ${C.border}`}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>Patient not here to scan? (e.g. a result that came back after their visit) Enter their HKID instead - the one you already have on file from this patient's visit:</div>
            <input value={typedHkid} onChange={e=>{setTypedHkid(e.target.value);setTypedIdError(null)}} onKeyDown={e=>{if(e.key==='Enter')handleTypedIdUpload()}} placeholder="A123456(7)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'8px'}}/>
            {typedIdError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'8px'}}>{typedIdError}</div>}
            <button onClick={handleTypedIdUpload} disabled={!typedHkid.trim()||resolvingTypedId} style={{width:'100%',padding:'11px',background:typedHkid.trim()?C.card:C.beige,border:'none',borderRadius:'8px',fontWeight:600,cursor:typedHkid.trim()?'pointer':'default'}}>{resolvingTypedId?'Looking up…':'Send by HKID'}</button>
          </div>
        </>}

        {stage==='upload_syncing' && <div style={{textAlign:'center',fontSize:'13px',color:C.textMuted}}>Syncing to the patient's Medsa portal...</div>}

        {stage==='upload_done' && <>
          <div style={{fontSize:'32px',textAlign:'center',marginBottom:'10px'}}>{'\u2713'}</div>
          <div style={{fontSize:'15px',fontWeight:700,textAlign:'center',marginBottom:'6px'}}>Synced</div>
          <div style={{fontSize:'13px',color:C.textSub,textAlign:'center'}}>The file is now on the patient's Medsa portal.</div>
        </>}

        {stage==='download_scan' && <QrScanner onScan={(data)=>handleQrScanned(data,'download')} onCancel={()=>setStage('choose')}/>}

        {stage==='download_waiting' && <div style={{textAlign:'center',fontSize:'13px',color:C.textMuted}}>Request sent to the patient's Medsa app - waiting for them to choose what to share...</div>}

        {stage==='download_ready' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'12px'}}>The patient shared {bundledRecords?.length||0} record{bundledRecords?.length===1?'':'s'}</div>
          {bundledRecords?.map(r=>(
            <div key={r.id} style={{padding:'10px',background:C.card,borderRadius:'8px',marginBottom:'8px',fontSize:'13px'}}>
              <div style={{fontWeight:600}}>{r.title}</div>
              <div style={{color:C.textSub}}>{r.date_of_record}</div>
            </div>
          ))}
          <button onClick={()=>window.print()} style={{width:'100%',padding:'12px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',marginTop:'10px'}}>Print</button>
        </>}

        {stage==='error' && <div style={{textAlign:'center',fontSize:'13px',color:C.red}}>{error}</div>}
      </div>
    </div>
  )
}
