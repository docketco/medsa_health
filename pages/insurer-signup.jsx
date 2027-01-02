// pages/insurer-signup.jsx
// ─────────────────────────────────────────────────────────────────────────────
// medsa.health/insurer-signup - a prospective insurance partner's own
// entry point, restored (this session) as a real self-serve REQUEST,
// per your call: "insurer request --> medsa admin review and contract
// and contact in person, attach contract and approve --> insurer gets a
// login with temp password". Submitting here only ever creates a
// status='pending' insurance_companies row (see /api/insurer/signup.js) -
// it grants nothing by itself. A Medsa admin still has to review it,
// attach the signed contract and confirm the other partnership
// checkpoints in medsa-admin's Insurers tab (PartnerChecklist) before
// "Approve & activate" issues the first real login.
// Previously archived under an earlier "BeeFintech pivot, backend sync
// only, no self-serve" decision - now un-archived to close the exact
// same ungated gap /api/insurer/signup.js itself had (it used to
// activate on submission, no review at all).
// ─────────────────────────────────────────────────────────────────────────────

import { useState } from 'react'
import C from '../components/shared/colours'
import MedsaLogo from '../components/shared/MedsaLogo'
import { isValidEmail, isValidPhone } from '../lib/validators'

export default function InsurerSignupPage() {
  const [stage, setStage] = useState('form') // form | done
  const [companyName, setCompanyName] = useState('')
  const [contactName, setContactName] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  async function handleSubmit() {
    setError(null)
    if (!companyName.trim()) { setError('Company name is required.'); return }
    if (!contactEmail.trim()) { setError('Contact email is required.'); return }
    if (!isValidEmail(contactEmail)) { setError('That doesn\'t look like a real email address.'); return }
    if (!isValidPhone(contactPhone)) { setError('That doesn\'t look like a real phone number.'); return }
    setSaving(true)
    try {
      const res = await fetch('/api/insurer/signup', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyName: companyName.trim(), contactName: contactName.trim(), contactEmail: contactEmail.trim(), contactPhone: contactPhone.trim() }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setError(data.message || 'Could not submit your request.'); setSaving(false); return }
      setStage('done')
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (stage === 'done') return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{background:'#fff',borderRadius:'16px',padding:'32px',maxWidth:420,width:'100%',textAlign:'center'}}>
        <div style={{fontSize:'32px',marginBottom:'12px'}}>✓</div>
        <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>Request submitted</div>
        <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6}}>Medsa will review this against a signed contract and follow up at <b>{contactEmail}</b> to confirm the remaining partnership steps - nothing is active yet.</div>
      </div>
    </div>
  )

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:420}}>
        <div style={{textAlign:'center',marginBottom:'20px'}}><MedsaLogo height={24}/></div>
        <div style={{background:'#fff',borderRadius:'16px',padding:'28px'}}>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'6px'}}>Request an insurance partnership</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>For an insurer wanting to list plans on Medsa. This only files a request - Medsa reviews it and contacts you directly before anything is active.</div>

          <input value={companyName} onChange={e=>setCompanyName(e.target.value)} placeholder="Company name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
          <input value={contactName} onChange={e=>setContactName(e.target.value)} placeholder="Your name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
          <input value={contactEmail} onChange={e=>setContactEmail(e.target.value)} placeholder="Contact email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
          <input value={contactPhone} onChange={e=>setContactPhone(e.target.value)} placeholder="Phone (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'16px'}}/>

          {error && <div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <button onClick={handleSubmit} disabled={saving} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:saving?'not-allowed':'pointer'}}>{saving?'Submitting…':'Submit request'}</button>
        </div>
        <div style={{fontSize:'11px',color:C.textMuted,textAlign:'center',marginTop:'16px'}}>Already partnered? <a href="/insurer-portal" style={{color:C.textSub}}>Sign in here</a>.</div>
      </div>
    </div>
  )
}
