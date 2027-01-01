// components/underwriter/UnderwriterApp.jsx
// ─────────────────────────────────────────────────────────────────────────────
// The insurer's own underwriter role (aq2-06) - a real, separate identity
// from a sales agent, seeing the ONE thing agents never do: the full
// declared-conditions detail and plan-specific reasoning behind a flagged
// case. Only ever reaches a case that lib/planSuitabilityMatch.js couldn't
// confidently approve or decline on its own, plus the lighter "clean case,
// just needs a sign-off" queue for insurers who haven't turned on
// auto_buy_on_clean (aq2-19). Every decision is logged (aq2-16) via
// pages/api/underwriter/decide.js.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from 'react'
import { supabase } from '../../lib/supabase'
import C from '../shared/colours'
import { postJSON } from '../../lib/apiFetch'

const STORAGE_KEY = 'medsa_underwriter_session'

function Btn({ children, onClick, variant='secondary', style:sx={}, disabled }) {
  const base={border:'none',borderRadius:'8px',padding:'10px 18px',fontSize:'13px',fontWeight:500,cursor:disabled?'not-allowed':'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px',opacity:disabled?0.5:1,...sx}
  const V={primary:{background:C.green,color:'#fff'},secondary:{background:C.card,color:C.text,border:`0.5px solid ${C.border}`},danger:{background:C.red,color:'#fff'}}
  return <button style={{...base,...V[variant]}} onClick={onClick} disabled={disabled}>{children}</button>
}
function Card({ children, style:sx={} }) {
  return <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',overflow:'hidden',...sx}}>{children}</div>
}
function SecLabel({ children }) {
  return <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',letterSpacing:'0.9px',color:C.textMuted,margin:'20px 0 10px'}}>{children}</div>
}
function PageWrap({ children }) {
  return <div style={{maxWidth:720,margin:'0 auto',width:'100%',padding:'24px 20px'}}>{children}</div>
}

function UnderwriterLogin({ onLogin, sessionMessage }) {
  const [email,setEmail]=useState('')
  const [password,setPassword]=useState('')
  const [checking,setChecking]=useState(false)
  const [error,setError]=useState(null)

  async function handleLogin() {
    setChecking(true); setError(null)
    const data = await postJSON('/api/underwriter/account', { action: 'login', email: email.trim(), password })
    setChecking(false)
    if (data.status !== 'OK') { setError(data.message||'Could not log in.'); return }
    onLogin(data)
  }

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div style={{textAlign:'center',marginBottom:'28px'}}>
          <div style={{fontSize:'22px',fontWeight:700,color:C.text}}>Medsa Underwriter Portal</div>
          <div style={{fontSize:'13px',color:C.textSub,marginTop:'4px'}}>Sign in with your underwriter account</div>
        </div>
        {sessionMessage&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'14px',fontSize:'12px',color:C.amber}}>{sessionMessage}</div>}
        <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
          <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" onKeyDown={e=>e.key==='Enter'&&handleLogin()} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={handleLogin} disabled={checking||!email||!password}>{checking?'Checking…':'Sign in'}</Btn>
        </div>
        <div style={{fontSize:'11px',color:C.textMuted,textAlign:'center',marginTop:'16px',lineHeight:1.5}}>No account yet? Your insurer's own portal (Teams tab) adds underwriter accounts - not self-serve.</div>
      </div>
    </div>
  )
}

function ResetPasswordGate({ onReset }) {
  const [newPassword,setNewPassword]=useState('')
  const [confirmPassword,setConfirmPassword]=useState('')
  const [error,setError]=useState(null)
  const [resetting,setResetting]=useState(false)
  const mismatch = confirmPassword.length>0 && newPassword!==confirmPassword

  async function handleSubmit() {
    if (!newPassword||mismatch) return
    setResetting(true); setError(null)
    const ok = await onReset(newPassword)
    setResetting(false)
    if (!ok.success) setError(ok.message||'Could not set your new password - try a stronger one.')
  }

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
          <div style={{fontSize:'15px',fontWeight:600,marginBottom:'6px'}}>Choose your own password</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px'}}>This account is still using its one-time temporary password - set a real one to continue.</div>
          <input type="password" value={newPassword} onChange={e=>{setNewPassword(e.target.value);setError(null)}} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input type="password" value={confirmPassword} onChange={e=>{setConfirmPassword(e.target.value);setError(null)}} onKeyDown={e=>{if(e.key==='Enter'&&!resetting&&newPassword&&!mismatch&&confirmPassword)handleSubmit()}} placeholder="Confirm password" style={{width:'100%',border:`0.5px solid ${mismatch?C.red:C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:mismatch?'4px':'14px'}}/>
          {mismatch&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>Passwords don't match.</div>}
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={handleSubmit} disabled={resetting||!newPassword||!confirmPassword||mismatch}>{resetting?'Saving…':'Set password & continue'}</Btn>
        </div>
      </div>
    </div>
  )
}

function CaseCard({ inquiry, underwriter, isCleanSignoff, onDecided }) {
  const [expanded,setExpanded]=useState(false)
  const [reason,setReason]=useState('')
  const [reportNote,setReportNote]=useState('')
  const [reportDoctor,setReportDoctor]=useState('')
  const [showDecline,setShowDecline]=useState(false)
  const [showRequestReport,setShowRequestReport]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(null)

  async function act(action, extra={}) {
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/underwriter/decide', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ inquiryId: inquiry.id, action, underwriterId: underwriter.id, underwriterName: underwriter.full_name, sessionToken: underwriter.sessionToken, ...extra }),
      })
      const data = await res.json()
      if (data.status !== 'OK') {
        setError(data.message||'Could not save this decision.')
        // Someone else decided this case in the same moment - refresh so
        // the stale card (with its now-invalid buttons) disappears
        // instead of sitting there looking actionable.
        if (res.status === 409) onDecided()
        setBusy(false); return
      }
      onDecided()
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card style={{marginBottom:'10px'}}>
      <div style={{padding:'14px 16px',cursor:'pointer'}} onClick={()=>setExpanded(x=>!x)}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:600}}>{inquiry.applicant_full_name||'Unnamed applicant'}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{inquiry.insurance_plans?.plan_name} — {inquiry.insurance_plans?.company_name}</div>
          </div>
          <span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:isCleanSignoff?C.greenXLight:C.amberLight,color:isCleanSignoff?C.green:C.amber,whiteSpace:'nowrap'}}>
            {isCleanSignoff?'Clean - sign-off':'Flagged'}
          </span>
        </div>
        {inquiry.quoted_premium_hkd!=null&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'6px'}}>Est. HK${inquiry.quoted_premium_hkd}/mo</div>}
      </div>
      {expanded&&<div style={{padding:'0 16px 16px',borderTop:`0.5px solid ${C.border}`}} onClick={e=>e.stopPropagation()}>
        <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,margin:'12px 0 6px'}}>Full detail - underwriter-only</div>
        <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,marginBottom:'8px'}}>{inquiry.suitability_summary}</div>
        {(inquiry.declared_conditions||[]).length>0&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>Declared: {inquiry.declared_conditions.join(', ')}</div>}
        {inquiry.applicant_hkid&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'12px'}}>HKID {inquiry.applicant_hkid}</div>}
        {inquiry.requested_report_note&&<div style={{background:C.beige,borderRadius:'8px',padding:'10px 12px',marginBottom:'12px',fontSize:'11px',color:C.textSub}}>
          Report already requested{inquiry.requested_report_doctor?` from ${inquiry.requested_report_doctor}`:''}: {inquiry.requested_report_note}
        </div>}
        {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}

        {showDecline ? (
          <div style={{marginBottom:'8px'}}>
            <textarea value={reason} onChange={e=>setReason(e.target.value)} rows={2} placeholder="Reason - the patient sees this" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setShowDecline(false)}>Cancel</Btn>
              <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy||!reason.trim()} onClick={()=>act('decline',{reason})}>{busy?'Saving…':'Confirm decline'}</Btn>
            </div>
          </div>
        ) : showRequestReport ? (
          <div style={{marginBottom:'8px'}}>
            <input value={reportDoctor} onChange={e=>setReportDoctor(e.target.value)} placeholder="Named doctor (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'8px'}}/>
            <textarea value={reportNote} onChange={e=>setReportNote(e.target.value)} rows={2} placeholder="What the report should cover - scoped to the one flagged item" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setShowRequestReport(false)}>Cancel</Btn>
              <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={busy||!reportNote.trim()} onClick={()=>act('request_report',{reportNote,reportDoctor})}>{busy?'Saving…':'Send request'}</Btn>
            </div>
          </div>
        ) : (
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
            <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>act('approve')}>{busy?'Saving…':'✓ Approve'}</Btn>
            {!isCleanSignoff&&<Btn style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>setShowRequestReport(true)}>Request report</Btn>}
            <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>setShowDecline(true)}>✕ Decline</Btn>
          </div>
        )}
      </div>}
    </Card>
  )
}

// A real agent-written policy, submitted (with documents) for approval -
// a different real-world decision ("should this stay in force") from a
// CaseCard's ("should this applicant be accepted"), so its own card
// rather than forcing it into CaseCard's inquiry-shaped fields.
function PolicyCard({ policy, underwriter, onDecided }) {
  const [expanded,setExpanded]=useState(false)
  const [reason,setReason]=useState('')
  const [showDecline,setShowDecline]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(null)

  async function act(action) {
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/underwriter/decide', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ policyId: policy.id, action, underwriterId: underwriter.id, underwriterName: underwriter.full_name, sessionToken: underwriter.sessionToken, reason }),
      })
      const data = await res.json()
      if (data.status !== 'OK') {
        setError(data.message||'Could not save this decision.')
        // Someone else decided this case in the same moment - refresh so
        // the stale card (with its now-invalid buttons) disappears
        // instead of sitting there looking actionable.
        if (res.status === 409) onDecided()
        setBusy(false); return
      }
      onDecided()
    } finally {
      setBusy(false)
    }
  }

  async function openDoc(path) {
    const { data } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  return (
    <Card style={{marginBottom:'10px'}}>
      <div style={{padding:'14px 16px',cursor:'pointer'}} onClick={()=>setExpanded(x=>!x)}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:600}}>{policy.patient_name||'Unnamed patient'}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{policy.plan_name} — by {policy.agents?.full_name||'an agent'}</div>
          </div>
          <span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:C.amberLight,color:C.amber,whiteSpace:'nowrap'}}>Policy</span>
        </div>
        {policy.premium!=null&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'6px'}}>HK${policy.premium}/mo{policy.ward_class?` · ${policy.ward_class}`:''}</div>}
      </div>
      {expanded&&<div style={{padding:'0 16px 16px',borderTop:`0.5px solid ${C.border}`}} onClick={e=>e.stopPropagation()}>
        <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,margin:'12px 0 6px'}}>Submitted documents</div>
        {(policy.agent_policy_documents||[]).length===0
          ? <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'10px'}}>None attached.</div>
          : (policy.agent_policy_documents||[]).map(d=><div key={d.id} onClick={()=>openDoc(d.file_path)} style={{fontSize:'12px',color:C.blue,cursor:'pointer',marginBottom:'4px'}}>📄 {d.file_name||d.file_path.split('/').pop()}</div>)}
        {policy.policy_number&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>Policy number {policy.policy_number}</div>}
        {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}
        {showDecline ? (
          <div style={{marginBottom:'8px'}}>
            <textarea value={reason} onChange={e=>setReason(e.target.value)} rows={2} placeholder="Reason - the agent sees this" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setShowDecline(false)}>Cancel</Btn>
              <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy||!reason.trim()} onClick={()=>act('decline')}>{busy?'Saving…':'Confirm decline'}</Btn>
            </div>
          </div>
        ) : (
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
            <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>act('approve')}>{busy?'Saving…':'✓ Approve'}</Btn>
            <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>setShowDecline(true)}>✕ Decline</Btn>
          </div>
        )}
      </div>}
    </Card>
  )
}

// Item 5, per your call: a renewal on a plan flagged
// renewal_requires_underwriter_review - a different real decision
// ("should this already-active policy's renewal go through") from
// PolicyCard's ("should this new policy be accepted"), so its own card
// rather than overloading PolicyCard's fields with two different meanings.
function RenewalCard({ policy, underwriter, onDecided }) {
  const [expanded,setExpanded]=useState(false)
  const [reason,setReason]=useState('')
  const [showDecline,setShowDecline]=useState(false)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState(null)

  async function act(action) {
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/underwriter/decide', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ policyId: policy.id, reviewType: 'renewal', action, underwriterId: underwriter.id, underwriterName: underwriter.full_name, sessionToken: underwriter.sessionToken, reason }),
      })
      const data = await res.json()
      if (data.status !== 'OK') {
        setError(data.message||'Could not save this decision.')
        if (res.status === 409) onDecided()
        setBusy(false); return
      }
      onDecided()
    } finally {
      setBusy(false)
    }
  }

  async function openDoc(path) {
    const { data } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  return (
    <Card style={{marginBottom:'10px'}}>
      <div style={{padding:'14px 16px',cursor:'pointer'}} onClick={()=>setExpanded(x=>!x)}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:600}}>{policy.patient_name||'Unnamed patient'}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{policy.plan_name} — by {policy.agents?.full_name||'an agent'}</div>
          </div>
          <span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:C.amberLight,color:C.amber,whiteSpace:'nowrap'}}>Renewal</span>
        </div>
        {policy.premium!=null&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'6px'}}>HK${policy.premium}/mo from {policy.renewal_date?new Date(policy.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}</div>}
      </div>
      {expanded&&<div style={{padding:'0 16px 16px',borderTop:`0.5px solid ${C.border}`}} onClick={e=>e.stopPropagation()}>
        {policy.contract_file_path&&<div onClick={()=>openDoc(policy.contract_file_path)} style={{fontSize:'12px',color:C.blue,cursor:'pointer',marginBottom:'10px'}}>📄 View signed renewal contract</div>}
        {policy.policy_number&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>Policy number {policy.policy_number}</div>}
        {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}
        {showDecline ? (
          <div style={{marginBottom:'8px'}}>
            <textarea value={reason} onChange={e=>setReason(e.target.value)} rows={2} placeholder="Reason - the agent sees this" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setShowDecline(false)}>Cancel</Btn>
              <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy||!reason.trim()} onClick={()=>act('decline')}>{busy?'Saving…':'Confirm decline'}</Btn>
            </div>
          </div>
        ) : (
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
            <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>act('approve')}>{busy?'Saving…':'✓ Approve'}</Btn>
            <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={busy} onClick={()=>setShowDecline(true)}>✕ Decline</Btn>
          </div>
        )}
      </div>}
    </Card>
  )
}

function QueueScreen({ underwriter }) {
  const [flagged,setFlagged]=useState([])
  const [cleanSignoff,setCleanSignoff]=useState([])
  const [pendingPolicies,setPendingPolicies]=useState([])
  const [pendingRenewals,setPendingRenewals]=useState([])
  const [loading,setLoading]=useState(true)

  async function load() {
    setLoading(true)
    const res = await fetch('/api/underwriter/list_queue', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ underwriterId: underwriter.id, sessionToken: underwriter.sessionToken }),
    })
    const data = await res.json()
    setFlagged(data.flagged||[])
    setCleanSignoff(data.cleanSignoff||[])
    setPendingPolicies(data.pendingPolicies||[])
    setPendingRenewals(data.pendingRenewals||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [underwriter.id])

  if (loading) return <PageWrap><div style={{textAlign:'center',color:C.textMuted,padding:'40px 0'}}>Loading…</div></PageWrap>

  return (
    <PageWrap>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline'}}>
        <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'4px'}}>Underwriting Queue</h2>
        {/* This only ever loads once per login - a case decided by a
            colleague in another session won't disappear here without a
            real reload. Same gap found and fixed this round on the
            agent/insurer portals. */}
        <div onClick={load} style={{fontSize:'12px',color:C.blue,cursor:'pointer'}}>↻ Refresh</div>
      </div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>{underwriter.institutions?.name||'Your insurer'}</div>

      <SecLabel>Flagged - needs real review ({flagged.length})</SecLabel>
      {flagged.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>Nothing flagged right now.</div>}
      {flagged.map(i=><CaseCard key={i.id} inquiry={i} underwriter={underwriter} isCleanSignoff={false} onDecided={load}/>)}

      <SecLabel>Clean - quick sign-off ({cleanSignoff.length})</SecLabel>
      {cleanSignoff.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>Nothing waiting on a clean-case sign-off.</div>}
      {cleanSignoff.map(i=><CaseCard key={i.id} inquiry={i} underwriter={underwriter} isCleanSignoff={true} onDecided={load}/>)}

      <SecLabel>Policies submitted by agents ({pendingPolicies.length})</SecLabel>
      {pendingPolicies.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>Nothing submitted right now.</div>}
      {pendingPolicies.map(p=><PolicyCard key={p.id} policy={p} underwriter={underwriter} onDecided={load}/>)}

      <SecLabel>Renewals needing review ({pendingRenewals.length})</SecLabel>
      {pendingRenewals.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>Nothing waiting on a renewal review right now.</div>}
      {pendingRenewals.map(p=><RenewalCard key={p.id} policy={p} underwriter={underwriter} onDecided={load}/>)}
    </PageWrap>
  )
}

export default function UnderwriterApp() {
  const [restoring,setRestoring]=useState(true)
  const [underwriterId,setUnderwriterId]=useState(null)
  const [sessionToken,setSessionToken]=useState(null)
  const [underwriter,setUnderwriter]=useState(null)
  const [mustResetPassword,setMustResetPassword]=useState(false)
  const [sessionMessage,setSessionMessage]=useState(null)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)||'null')
      if (saved?.underwriterId && saved?.sessionToken) { setUnderwriterId(saved.underwriterId); setSessionToken(saved.sessionToken) }
    } catch {}
    setRestoring(false)
  }, [])

  function signOutLocally(message) {
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
    setUnderwriterId(null); setSessionToken(null); setUnderwriter(null); setMustResetPassword(false)
    if (message) setSessionMessage(message)
  }

  useEffect(() => {
    if (restoring||!underwriterId||!sessionToken) return
    let cancelled = false
    async function check() {
      const data = await postJSON('/api/underwriter/account', { action: 'session_check', underwriterId, sessionToken })
      if (cancelled||data.transient) return
      if (data.status !== 'OK') { signOutLocally(data.reason==='logged_in_elsewhere'?'You were signed out because this account was signed in elsewhere.':null); return }
      setUnderwriter(data.underwriter); setMustResetPassword(!!data.mustResetPassword)
    }
    check()
    const interval = setInterval(check, 5000)
    return () => { cancelled=true; clearInterval(interval) }
  }, [restoring, underwriterId, sessionToken])

  function handleLogin(data) {
    setUnderwriterId(data.underwriter.id); setSessionToken(data.sessionToken)
    setUnderwriter(data.underwriter); setMustResetPassword(!!data.mustResetPassword)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ underwriterId: data.underwriter.id, sessionToken: data.sessionToken })) } catch {}
  }

  async function handleLogout() {
    await postJSON('/api/underwriter/account', { action: 'logout', underwriterId, sessionToken })
    signOutLocally(null)
  }

  async function handleReset(newPassword) {
    const data = await postJSON('/api/underwriter/account', { action: 'reset_password', underwriterId, sessionToken, newPassword })
    if (data.status !== 'OK') return { success: false, message: data.message }
    setMustResetPassword(false)
    return { success: true }
  }

  if (restoring) return null
  if (!underwriterId) return <UnderwriterLogin onLogin={handleLogin} sessionMessage={sessionMessage}/>
  if (mustResetPassword) return <ResetPasswordGate onReset={handleReset}/>
  if (!underwriter) return null
  return (
    <div style={{minHeight:'100vh',background:C.beige}}>
      <div style={{background:C.cream,borderBottom:`0.5px solid ${C.border}`,padding:'14px 20px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
        <div>
          <div style={{fontSize:'14px',fontWeight:700}}>{underwriter.full_name}</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>{underwriter.medsa_id}</div>
        </div>
        <Btn onClick={handleLogout}>Sign out</Btn>
      </div>
      {/* sessionToken is only ever kept in this component's own state
          (never in the underwriter object session_check/login return) -
          attached here so decide.js/list_queue.js can finally prove the
          caller really is logged in, not just naming an underwriterId
          anyone with the public anon key could read off Supabase. */}
      <QueueScreen underwriter={{ ...underwriter, sessionToken }}/>
    </div>
  )
}
