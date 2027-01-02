import { useState } from 'react'
import { supabase } from '../lib/supabase'
import C from '../components/shared/colours'
import { GOVERNMENT_SCHEMES } from '../lib/governmentSchemes'
import { isValidEmail, isValidPhone } from '../lib/validators'

// medsa.health/clinic-signup - the actual missing piece. StaffLogin only
// ever worked for a clinic that already had an institution row and at
// least one staff member in it - there was no way for a brand new
// clinic to get into the system at all. This files the request; a
// Medsa admin still has to review and approve it before anything is
// active (see ClinicSignupsTab in medsa-admin.jsx) - same real gate
// /institution-signup already has, closing a serious gap found live-
// testing: this used to create a fully active admin login with real
// prescribing/billing access the instant the form was submitted, with
// no Medsa review at all.
//
// BR/ORPHF/phone/address were missing entirely until now - a clinic
// could self-onboard with full prescribing/billing capability and zero
// tie to any real registry, while every outside-clinic upload elsewhere
// in this app goes through a real BR/ORPHF check. Same check here now
// (verify_clinic_credentials.js, already built for /share and the
// referral portal) - never blocks creation, just records whether it
// actually matched a real registry.

export default function ClinicSignupPage() {
  const [stage, setStage] = useState('form') // form | verifying | done
  const [clinicName, setClinicName] = useState('')
  const [medicineType, setMedicineType] = useState('western')
  const [businessRegNumber, setBusinessRegNumber] = useState('')
  const [orphfCode, setOrphfCode] = useState('')
  const [phone, setPhone] = useState('')
  const [address, setAddress] = useState('')
  const [schemes, setSchemes] = useState([])
  const [otherSchemes, setOtherSchemes] = useState([])
  const [otherSchemeInput, setOtherSchemeInput] = useState('')
  function addOtherScheme() {
    const v = otherSchemeInput.trim()
    if (!v || otherSchemes.some(s => s.toLowerCase() === v.toLowerCase())) return
    setOtherSchemes(list => [...list, v])
    setOtherSchemeInput('')
  }
  const [adminFirstName, setAdminFirstName] = useState('')
  const [adminLastName, setAdminLastName] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminEmailConfirm, setAdminEmailConfirm] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [verificationResult, setVerificationResult] = useState(null)

  async function handleSubmit() {
    setError(null)
    if (!clinicName.trim()) { setError('Clinic name is required.'); return }
    if (!adminFirstName.trim() || !adminEmail.trim()) { setError('Your name and email are required.'); return }
    if (adminEmail.trim().toLowerCase() !== adminEmailConfirm.trim().toLowerCase()) { setError('Email and confirm email don\'t match.'); return }
    if (!isValidEmail(adminEmail)) { setError('That doesn\'t look like a real email address.'); return }
    if (!isValidPhone(phone)) { setError('That doesn\'t look like a real phone number.'); return }
    setSaving(true)
    try {
      // Real check against the live registries - same one used
      // throughout the rest of the app. Never blocks signup either way;
      // this just records what's actually true.
      let verification = { status: 'unchecked' }
      if (businessRegNumber.trim() || orphfCode.trim()) {
        setStage('verifying')
        const res = await fetch('/api/cds/verify_clinic_credentials', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({ businessRegistrationNumber: businessRegNumber, orphfCode, clinicNameDeclared: clinicName }),
        })
        verification = await res.json()
        setVerificationResult(verification)
        setStage('form')
      }

      // pending_review, not 'pending' - that value already sat unused on
      // every existing clinic row (never actually gated anything), so a
      // distinct status here is what a real Medsa-admin review gate can
      // check for without touching any already-active clinic. No staff_
      // credentials row or password gets created yet - that only happens
      // once an admin approves (see ClinicSignupsTab in medsa-admin.jsx),
      // same real gate /institution-signup already has.
      // Fold in anything still sitting unadded in the text box too, so a
      // clinic that typed a scheme but forgot to tap "+ Add" before
      // submitting doesn't silently lose it.
      const pendingTyped = otherSchemeInput.trim()
      const allOtherSchemes = pendingTyped && !otherSchemes.some(s => s.toLowerCase() === pendingTyped.toLowerCase()) ? [...otherSchemes, pendingTyped] : otherSchemes
      const allSchemes = [...schemes, ...allOtherSchemes]
      const { error: instErr } = await supabase.from('institutions').insert({
        name: clinicName.trim(), medicine_type: medicineType,
        onboarding_status: 'pending_review', created_by_name: `${adminFirstName} ${adminLastName}`.trim(),
        created_by_email: adminEmail.trim(),
        business_registration_number: businessRegNumber.trim() || null,
        orphf_code: orphfCode.trim() || null, phone: phone.trim() || null, address: address.trim() || null,
        verification_status: verification.overall_status || verification.status || 'unchecked',
        government_schemes: allSchemes.length ? allSchemes : null,
      }).select('id').maybeSingle()
      if (instErr) throw instErr

      setStage('done')
    } catch (e) {
      setError(e.message)
      setStage('form')
    } finally {
      setSaving(false)
    }
  }

  if (stage === 'done') return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'32px',maxWidth:420,width:'100%',textAlign:'center'}}>
        <div style={{fontSize:'32px',marginBottom:'12px'}}>✓</div>
        <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>Request submitted</div>
        {verificationResult&&<div style={{fontSize:'12px',color:verificationResult.overall_status==='verified'?C.green:C.amber,marginBottom:'12px'}}>
          {verificationResult.overall_status==='verified' ? '✓ Matched a real government registry.' : '◇ Registration number provided did not match a live registry - can be updated later.'}
        </div>}
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.6}}>Medsa will review {clinicName} and follow up at <b>{adminEmail}</b> once approved - nothing is active yet, including any login. You'll get a one-time temporary password by email to sign into ClinicOps as the Practice Manager once it's reviewed.</div>
      </div>
    </div>
  )

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'28px',maxWidth:440,width:'100%'}}>
        <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Set up your clinic on Medsa</div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px'}}>This files a request for your clinic and your own Practice Manager account - Medsa reviews it before anything is active.</div>

        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Clinic name</div>
        <input value={clinicName} onChange={e=>setClinicName(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px'}}/>

        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Medicine type</div>
        <select value={medicineType} onChange={e=>setMedicineType(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px',fontSize:'14px',marginBottom:'18px',boxSizing:'border-box'}}>
          <option value="western">Western</option>
          <option value="chinese">Chinese</option>
        </select>

        <div style={{fontSize:'12px',fontWeight:600,marginBottom:'10px'}}>Clinic registration (checked against real government registries)</div>
        <input value={businessRegNumber} onChange={e=>setBusinessRegNumber(e.target.value)} placeholder="Business Registration Number (e.g. C1572528)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={orphfCode} onChange={e=>setOrphfCode(e.target.value)} placeholder="ORPHF licence/exemption code (e.g. CE000001)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Clinic phone number" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={address} onChange={e=>setAddress(e.target.value)} placeholder="Clinic address" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>

        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Government schemes participated in (self-declared, optional)</div>
        <div style={{marginBottom:'10px'}}>
          {GOVERNMENT_SCHEMES.map(([key,label])=>(
            <label key={key} style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'12px',color:C.textSub,marginBottom:'6px',cursor:'pointer'}}>
              <input type="checkbox" checked={schemes.includes(key)} onChange={e=>setSchemes(s=>e.target.checked?[...s,key]:s.filter(x=>x!==key))}/>
              {label}
            </label>
          ))}
        </div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={otherSchemeInput} onChange={e=>setOtherSchemeInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addOtherScheme()}}} placeholder="Other scheme not listed above (optional)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
          <button type="button" onClick={addOtherScheme} disabled={!otherSchemeInput.trim()} style={{padding:'0 16px',border:`0.5px solid ${C.border}`,borderRadius:'8px',background:otherSchemeInput.trim()?C.green:C.card,color:otherSchemeInput.trim()?'#fff':C.textMuted,fontSize:'13px',fontWeight:600,cursor:otherSchemeInput.trim()?'pointer':'default'}}>+ Add</button>
        </div>
        {otherSchemes.length>0 && (
          <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
            {otherSchemes.map(s=>(
              <span key={s} style={{fontSize:'11px',padding:'4px 10px',borderRadius:'20px',background:C.greenLight,color:C.green,fontWeight:600,display:'flex',alignItems:'center',gap:'6px'}}>
                {s}
                <span onClick={()=>setOtherSchemes(list=>list.filter(x=>x!==s))} style={{cursor:'pointer',fontWeight:700}}>&times;</span>
              </span>
            ))}
          </div>
        )}
        <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'18px',lineHeight:1.4}}>Search tag only, shown to patients browsing - Medsa doesn't process the billing or subsidy for any of these yet. Nothing checks that a clinic is actually enrolled in whatever it ticks (or adds under "Other") - purely self-declared until real per-scheme verification exists.</div>

        <div style={{fontSize:'12px',fontWeight:600,marginBottom:'10px'}}>Your account (Practice Manager)</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          <input value={adminFirstName} onChange={e=>setAdminFirstName(e.target.value)} placeholder="First name" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px',fontSize:'14px',boxSizing:'border-box'}}/>
          <input value={adminLastName} onChange={e=>setAdminLastName(e.target.value)} placeholder="Last name" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px',fontSize:'14px',boxSizing:'border-box'}}/>
        </div>
        <input value={adminEmail} onChange={e=>setAdminEmail(e.target.value)} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={adminEmailConfirm} onChange={e=>setAdminEmailConfirm(e.target.value)} placeholder="Confirm email" style={{width:'100%',border:`0.5px solid ${adminEmailConfirm&&adminEmail.trim().toLowerCase()!==adminEmailConfirm.trim().toLowerCase()?C.red:C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'6px'}}/>
        {adminEmailConfirm && adminEmail.trim().toLowerCase()!==adminEmailConfirm.trim().toLowerCase() && <div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>Emails don't match</div>}

        {error && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
        <button onClick={handleSubmit} disabled={saving} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>{saving?(stage==='verifying'?'Verifying registration...':'Submitting...'):'Submit for review'}</button>
      </div>
    </div>
  )
}
