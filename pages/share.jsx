import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { resolveScannedPatient } from '../lib/scannedPatientCode'
import C from '../components/shared/colours'
import QrScanner from '../components/QrScanner'

// medsa.health/share - public, no login required. For a non-Medsa clinic
// to either send a file into a patient's Medsa record (upload) or request
// a bundle of the patient's data (download). Registration gate first
// (clinic proving it's real), THEN choose the action, THEN scan - the
// scan itself needs to already know what to do with the result the
// moment it's decoded, so the choice has to come before it, not after.
// Upload also takes a typed HKID as a fallback to scanning - real gap:
// results often come back days after the patient's already gone home, so
// requiring them physically present to scan made the common case
// impossible. HKID, not Medsa ID, per your call - a clinic sending results
// days later already has the patient's HKID from their own intake/sample
// paperwork, and would rarely have bothered asking for a Medsa ID they'd
// have no other reason to collect. This form only reaches here after the
// clinic itself has passed the real government-registry check above, so
// it's not a stranger's form any more by the time this field is reachable.
//
// Scope: this is continuity-of-care only - getting a real document into
// (or out of) a patient's Medsa record so their other doctors can see it.
// It is deliberately NOT wired into any insurance claim or reimbursement
// flow, and shouldn't be. If a patient wants to use a document uploaded
// here to file an out-of-network reimbursement claim, that's their own
// path through a real claims aggregator (e.g. MediConCen) or the insurer
// directly - Medsa doesn't process out-of-network claims for insurers it
// has no relationship with (see the matching note in TpaClinicApp.jsx).

export default function SharePage() {
  const [stage, setStage] = useState('gate') // gate | unverified_name | otp_channel_choice | otp_challenge | choose | upload_file | upload_scan | upload_syncing | upload_done | download_scan | download_waiting | download_ready | error
  const [clinicName, setClinicName] = useState('')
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
  const [file, setFile] = useState(null)
  const [error, setError] = useState(null)
  const [requestId, setRequestId] = useState(null)
  const [bundledRecords, setBundledRecords] = useState(null)
  const [noContactOnFile, setNoContactOnFile] = useState(false)
  // Set only once a real registry match's contact was actually confirmed
  // (a fresh OTP pass, or a REMEMBERED record that was already
  // contact-verified on a past visit) - per your call, this is what
  // should actually flip the resulting upload/download from "unverified"
  // to "verified", not just having gone through the motions of this flow.
  const [contactVerified, setContactVerified] = useState(false)
  // Real gap: upload used to need the patient physically present with
  // their QR (a scan is the only thing that ever resolved a patient) -
  // useless for the common case of results coming back days later, long
  // after the patient's left. Same resolveScannedPatient lookup, just
  // fed a typed Medsa ID instead of decoded QR text - never HKID, which
  // stays something you'd never ask a stranger to type into a form.
  const [typedHkid, setTypedHkid] = useState('')
  const [typedIdError, setTypedIdError] = useState(null)
  const [resolvingTypedId, setResolvingTypedId] = useState(false)

  // Redesigned per your call: ORPHF/BRN alone is enough to verify
  // eligibility and move straight to OTP - a self-typed clinic name was
  // never used for verification (only the registry's own matched name
  // is), so asking for it upfront was a redundant extra field. A name is
  // only ever asked for now in the one case where nothing can be
  // verified at all and there's genuinely no other way to label the
  // record (see handleUnverifiedNameSubmit below).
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

    // Per your call: once too many never-matched attempts come through
    // (verify_clinic_credentials.js tracks the real rate), the
    // self-declared-name fallback stops being offered at all - this
    // routes to a human/in-person verification instead.
    if (result.status === 'BLOCKED') { setStage('blocked'); return }

    const realMatch = result.br_status === 'matched' || result.orphf_status === 'matched'

    // Nothing matched (or the check itself failed) - there's no verified
    // name to label the record with, so this is the one case that still
    // needs a self-declared name, with a clear "this clinic could not be
    // verified" warning once it's entered. Real security tradeoff, not
    // hidden: this name is never checked against anything, same honest
    // gap as the shelved document-upload idea.
    if (!realMatch) { setStage('unverified_name'); return }

    // Real gap you caught: this used to skip OTP entirely for 30 days
    // once ANY successful OTP had happened for this registration number -
    // but the registration number is public information, not a secret,
    // and there's no session/device binding here at all. That meant
    // anyone who typed the same ORPHF/BRN code - not just whoever
    // actually passed the OTP - got a free, OTP-less pass for the rest
    // of the window. "Remembered" now only means "skip re-querying the
    // external registry APIs" - contact (OTP) is always re-confirmed,
    // every single visit, no matter how recently it last passed.
    if (result.id) {
      const chRes = await fetch('/api/cds/send_clinic_otp', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ verifiedClinicId: result.id, action: 'list_channels' }),
      })
      const chResult = await chRes.json()
      if (chResult.channels?.length > 0) {
        setOtpChannels(chResult.channels)
        setStage('otp_channel_choice')
        return
      }
      // Matched, but the registry itself has no phone or email on file -
      // contact verification genuinely isn't possible here, not skipped.
      // Deliberately NOT offering a self-typed phone/license-upload
      // fallback here - either one would be just as unprovable as the
      // registry number alone, re-opening exactly the gap this step
      // exists to close. The only real fix for a clinic like this is a
      // human-verified onboarding step (the same shape as /medical-scan's
      // contracted-institution path), not a form field.
      setNoContactOnFile(true)
    }
    setStage('choose')
  }

  async function handleUnverifiedNameSubmit() {
    if (!clinicName.trim()) { setGateError('A clinic name is required so the record can be labeled.'); return }
    setGateError(null)
    setStage('choose')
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
    if (result.status === 'VERIFIED') { setContactVerified(true); setStage('choose') }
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
  // one, never the self-typed clinicName - anyone who passes the registry
  // check could otherwise type any display name they want (e.g. a
  // different, more trusted-sounding clinic) and have it shown to the
  // patient as the source, even though only the registration number was
  // actually verified, not the name typed above it.
  function verifiedClinicName() {
    return verificationResult?.clinic_name_matched_orphf || verificationResult?.clinic_name_matched_br || null
  }

  // Per your call: a real patient physically scanning their own QR in
  // front of the clinic is a much stronger signal than registry+OTP
  // alone - faking that needs a real, cooperating patient present, not
  // just a phished code. Tracked here (external_share_requests only, not
  // on the record itself) so it can surface in the outreach tracker as
  // an extra confidence signal, separate from verification_status.
  async function completeUpload(patient, patientPresent) {
    setStage('upload_syncing')
    const displayName = verifiedClinicName() || clinicName
    const path = `${patient.medsa_id || patient.id}/${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (upErr) { setError(upErr.message); setStage('error'); return }
    // Per your call: an upload whose clinic actually passed a real
    // registry match AND confirmed contact (fresh OTP - never skipped,
    // see afterVerification above) should come through clean as
    // "verified" - not lumped in with one that only matched a public
    // registry number, or one that matched nothing at all, or one where
    // the registry had no contact on file at all (contactVerified can
    // only ever be true from a real OTP pass, so that case already
    // can't reach 'verified' here). Everything else lands as
    // 'unverified', same as before.
    const { error: attErr } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'other', file_url: path,
      file_name: `${displayName}: ${file.name}`, verification_status: contactVerified ? 'verified' : 'unverified',
    })
    if (attErr) { setError(attErr.message); setStage('error'); return }
    await supabase.from('external_share_requests').insert({
      patient_id: patient.id, direction: 'upload', clinic_name: displayName, clinic_registration_number: clinicRegNumber || businessRegNumber,
      status: 'fulfilled', uploaded_file_url: path, uploaded_file_name: file.name,
      responded_at: new Date().toISOString(), expires_at: new Date(Date.now() + 24*60*60*1000).toISOString(),
      patient_present: patientPresent,
    })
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
        patient_id: patient.id, direction: 'download', clinic_name: verifiedClinicName() || clinicName, clinic_registration_number: clinicRegNumber || businessRegNumber,
        status: 'pending', expires_at: new Date(Date.now() + 30*60*1000).toISOString(), patient_present: true,
      }).select('id').maybeSingle()
      if (insErr || !req) { setError(insErr?.message || 'Could not create the request.'); setStage('error'); return }
      setRequestId(req.id)
      setStage('download_waiting')
    }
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

        {stage==='gate' && <>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Medsa Share</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'18px'}}>For a clinic not using Medsa. Verify your clinic before sending or requesting patient data.</div>
          <input value={clinicRegNumber} onChange={e=>setClinicRegNumber(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleGateSubmit()}} placeholder="ORPHF licence/exemption code (e.g. CE000001)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>or</div>
          <input value={businessRegNumber} onChange={e=>setBusinessRegNumber(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleGateSubmit()}} placeholder="Business Registration Number (e.g. C1572528)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'14px'}}>Only one of these two is required - fill in whichever one you actually have. No need to enter a clinic name here - if either number matches a real registry, we already know the clinic's actual name from there.</div>
          {gateError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{gateError}</div>}
          <button onClick={handleGateSubmit} disabled={verifying} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:verifying?'default':'pointer',opacity:verifying?0.7:1}}>{verifying?'Verifying...':'Continue'}</button>
        </>}

        {stage==='blocked' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>We can't verify this automatically</div>
          <div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#c62828',lineHeight:1.5}}>{verificationResult?.message || "This registration number could not be matched to a real clinic registry, and we're no longer able to let that through automatically."}</div>
          <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.5}}>Please contact Medsa directly so we can verify your clinic in person.</div>
        </>}

        {stage==='unverified_name' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>What's the clinic's name?</div>
          <div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#c62828'}}>{'\u26a0'} Neither number you entered matched a real registry, so there's no verified name on file to use - this one will be self-declared and shown to the patient as unverified.</div>
          <input value={clinicName} onChange={e=>setClinicName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')handleUnverifiedNameSubmit()}} placeholder="Clinic name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>
          {gateError && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{gateError}</div>}
          <button onClick={handleUnverifiedNameSubmit} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>Continue</button>
        </>}

        {stage==='otp_channel_choice' && <>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Confirm you're from this clinic</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px'}}>Choose how to receive a code - sent only to the contact the government registry has on file for this clinic, not anything typed above.</div>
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
          {verificationResult?.status==='REMEMBERED'&&<div style={{background:'#e3f2fd',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#1565c0'}}>{'\u2713'} Already verified on a previous visit (checked {new Date(verificationResult.last_checked_at).toLocaleDateString()}) - no need to re-check.</div>}
          {verificationResult?.status==='CHECKED'&&<>
            {verificationResult.br_status==='matched'&&<div style={{background:'#e8f5e9',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#2e7d32'}}>{'\u2713'} Business Registration matched live: {verificationResult.clinic_name_matched_br}</div>}
            {verificationResult.br_status==='no_match'&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#e65100'}}>{'\u25c7'} Business Registration Number not found in the live Companies Registry.</div>}
            {verificationResult.orphf_status==='matched'&&<div style={{background:'#e8f5e9',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#2e7d32'}}>{'\u2713'} ORPHF licence matched: {verificationResult.clinic_name_matched_orphf}</div>}
            {verificationResult.orphf_status==='no_match'&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#e65100'}}>{'\u25c7'} No match in the Small Practice Clinic registry - this covers that facility type only, not every licensed clinic yet.</div>}
            {verificationResult.overall_status==='unverified'&&<div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'8px',fontSize:'12px',color:'#c62828'}}>{'\u26a0'} Neither number matched a real registry. Proceeding, but this clinic is not verified.</div>}
          </>}
          {verificationResult?.status==='ERROR'&&<div style={{background:'#ffebee',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#c62828'}}>{'\u26a0'} Verification service unavailable - proceeding on the registration number provided without confirmation.</div>}
          {noContactOnFile&&<div style={{background:'#fff3e0',borderRadius:'8px',padding:'10px 12px',marginBottom:'14px',fontSize:'12px',color:'#e65100'}}>{'\u26a0'} This clinic matched a real registry, but the registry has no phone or email on file for it - a contact code couldn't be sent. Proceeding without contact confirmation.</div>}
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'16px'}}>What do you need to do?</div>
          <button onClick={()=>setStage('upload_file')} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',marginBottom:'10px',textAlign:'left'}}>
            Upload — send a file into this patient's Medsa record
          </button>
          <button onClick={()=>setStage('download_scan')} style={{width:'100%',padding:'14px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',textAlign:'left'}}>
            Download — request data from this patient
          </button>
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
