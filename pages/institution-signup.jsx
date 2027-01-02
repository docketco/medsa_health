import { useState } from 'react'
import { supabase } from '../lib/supabase'
import C from '../components/shared/colours'
import { isValidEmail, isValidPhone } from '../lib/validators'

// medsa.health/institution-signup - the self-serve request a large
// contracted institution (fd.gov.hk/ha.org.hk type) fills in themselves,
// instead of having to email Medsa to get it set up by hand in
// medsa-admin's Scan Domains tab. Per your call, this does NOT grant
// anything by itself - it only ever creates a PENDING row
// (request_status: 'pending', active: false). A Medsa admin still has
// to actually review the request, upload the signed contract, and
// Approve it there before any login exists.
//
// UPDATED - no email-domain field any more, per your call: it never
// actually gated anything (access is per-named-staff via CSV, not
// domain-matching), so asking for one just implied a security property
// this flow never had. All this form collects now is who to contact and
// what to call the institution - the admin's contract upload is what
// actually backs the approval.
export default function InstitutionSignupPage() {
  const [stage, setStage] = useState('form') // form | done
  const [institutionName, setInstitutionName] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit() {
    setError(null)
    if (!institutionName.trim()) { setError('Institution name is required.'); return }
    if (!contactName.trim() || !contactEmail.trim()) { setError('Your name and email are required.'); return }
    if (!isValidEmail(contactEmail)) { setError('That doesn\'t look like a real email address.'); return }
    if (!isValidPhone(phone)) { setError('That doesn\'t look like a real phone number.'); return }
    setSaving(true)
    try {
      const { error: insErr } = await supabase.from('contracted_scan_domains').insert({
        institution_name: institutionName.trim(),
        requested_by_name: contactName.trim(), requested_by_email: contactEmail.trim(), requested_phone: phone.trim()||null,
        requested_note: note.trim()||null,
        contract_verified_by: null, request_status: 'pending', active: false,
      })
      if (insErr) throw insErr
      setStage('done')
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (stage === 'done') return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'32px',maxWidth:420,width:'100%',textAlign:'center'}}>
        <div style={{fontSize:'32px',marginBottom:'12px'}}>✓</div>
        <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>Request submitted</div>
        <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6}}>Medsa will review this against your signed scan-access contract and follow up at <b>{contactEmail}</b> once approved - nothing is active yet. While you wait, it helps to gather the full name, email, and license/registration number for each staff member you'll want to onboard - you'll import them as a CSV once your login is ready.</div>
      </div>
    </div>
  )

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'28px',maxWidth:440,width:'100%'}}>
        <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Request scan access for your institution</div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>For a contracted institution (hospital, clinic network) wanting /medical-scan access for its own staff. This only files a request - Medsa reviews it against the signed contract before anything is active.</div>

        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Institution name</div>
        <input value={institutionName} onChange={e=>setInstitutionName(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'18px'}}/>

        <div style={{fontSize:'12px',fontWeight:600,marginBottom:'10px'}}>Your details (named HR/ops contact on the contract)</div>
        <input value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={contactEmail} onChange={e=>setContactEmail(e.target.value)} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Phone (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <textarea value={note} onChange={e=>setNote(e.target.value)} placeholder="Anything that helps us confirm the contract (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px',minHeight:'60px',fontFamily:'inherit'}}/>

        {error && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
        <button onClick={handleSubmit} disabled={saving} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>{saving?'Submitting…':'Submit request'}</button>
      </div>
    </div>
  )
}
