import { useState, useEffect } from 'react'
import { supabase } from '../../lib/supabase'
import C from '../shared/colours'
import TermsAgreementModal from '../shared/TermsAgreementModal'
import { REFERRAL_FEE_ENABLED } from '../../lib/featureFlags'
import { assignInquiryToNextAgent } from '../../lib/agentAssignment'

function Btn({ children, onClick, variant='secondary', style:sx={}, disabled }) {
  const base={border:'none',borderRadius:'8px',padding:'10px 18px',fontSize:'13px',fontWeight:500,cursor:disabled?'not-allowed':'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px',opacity:disabled?0.5:1,...sx}
  const V={primary:{background:C.green,color:'#fff'},secondary:{background:C.card,color:C.text,border:`0.5px solid ${C.border}`},danger:{background:C.red,color:'#fff'},amber:{background:C.amber,color:'#fff'}}
  return <button style={{...base,...V[variant]}} onClick={onClick} disabled={disabled}>{children}</button>
}
function Card({ children, style:sx={}, onClick }) {
  return <div onClick={onClick} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',overflow:'hidden',cursor:onClick?'pointer':'default',...sx}}>{children}</div>
}
function SecLabel({ children }) {
  return <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',letterSpacing:'0.9px',color:C.textMuted,marginBottom:'10px'}}>{children}</div>
}
function StatCard({ label, value, sub, color=C.green, bg=C.greenLight }) {
  return (
    <div style={{flex:1,background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'16px'}}>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px',fontWeight:600,textTransform:'uppercase'}}>{label}</div>
      <div style={{fontSize:'26px',fontWeight:700,color}}>{value}</div>
      {sub&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{sub}</div>}
    </div>
  )
}
function Badge({ text, type }) {
  const map={ok:[C.greenLight,C.green],due:[C.amberLight,C.amber],full:[C.redLight,C.red],waiting:[C.blueLight,C.blue]}
  const [bg,fg]=map[type]||map.ok
  return <span style={{fontSize:'11px',background:bg,color:fg,padding:'4px 10px',borderRadius:'20px',fontWeight:500,whiteSpace:'nowrap'}}>{text}</span>
}
function PageWrap({ children, maxWidth=720 }) {
  return <div style={{maxWidth, margin:'0 auto', width:'100%'}}>{children}</div>
}

function daysUntil(dateStr) {
  if (!dateStr) return null
  const diff = new Date(dateStr).getTime() - Date.now()
  return Math.ceil(diff / (1000*60*60*24))
}

// Visible warning for how long this lead has left before the daily
// reassign_stale_plan_inquiries cron moves it to the next eligible agent
// (lib/agentAssignment.js's responseWindowHours, 24h by default now -
// matches the cron's own once-daily cadence, per your call, since a
// shorter window never actually sped anything up) - so an agent sitting
// on a lead can see it's about to slip away instead of only finding out
// after the fact.
function formatReassignCountdown(dueAtStr) {
  if (!dueAtStr) return null
  const diffMs = new Date(dueAtStr).getTime() - Date.now()
  if (diffMs <= 0) return { text: '⏱ Overdue - moves to next agent on the next daily check', urgent: true }
  const totalHours = Math.floor(diffMs / (1000*60*60))
  const days = Math.floor(totalHours / 24)
  const hours = totalHours % 24
  const text = days > 0 ? `⏱ ${days}d ${hours}h left to respond` : `⏱ ${hours}h left to respond`
  return { text, urgent: totalHours < 24 }
}

// ── AGENT LOGIN ───────────────────────────────────────────────────────────
// Captive agents belong to one insurer (like a doctor belongs to one
// clinic). Independent agents are standalone and can hold policies with
// multiple insurers at once - their view aggregates across all of them.
// Real login - this used to be "pick your name off a public list of
// every agent in the system, type a PIN" with the PIN never actually
// checked (Sign in fired regardless of what was typed). Same
// email+password pattern already fixed this session for external
// clinics and insurance companies.
function AgentLogin({ onLogin }) {
  const [email,setEmail]=useState('')
  const [password,setPassword]=useState('')
  const [checking,setChecking]=useState(false)
  const [error,setError]=useState(null)
  // Real gap: a generated temp password's "please change this once
  // you're in" was only ever advisory email text - nothing enforced it.
  // mustChangeAgent holds the real agent row once a temp-password login
  // succeeds, gating everything else behind a real change-password step.
  const [mustChangeAgent,setMustChangeAgent]=useState(null)
  const [newPassword,setNewPassword]=useState('')
  const [newPassword2,setNewPassword2]=useState('')
  const [changingPassword,setChangingPassword]=useState(false)
  const [changeError,setChangeError]=useState(null)

  async function handleLogin() {
    setChecking(true)
    setError(null)
    const { data: agent } = await supabase.from('agents')
      .select('id, full_name, agent_type, institution_id, team_id, medsa_id, my_plans_last_viewed_at, verification_status, must_change_password, institutions(name)')
      .ilike('email', email.trim()).maybeSingle()
    if (!agent) { setChecking(false); setError('No agent account matches that email.'); return }
    const { data: ok } = await supabase.rpc('verify_agent_password', { p_agent_id: agent.id, p_password: password })
    setChecking(false)
    if (!ok) { setError('Incorrect password.'); return }
    if (agent.verification_status === 'pending') { setError("Your account is still being verified against your license - you'll be able to sign in once that's done."); return }
    if (agent.verification_status === 'rejected') { setError('Your account could not be verified. Contact your Medsa account manager.'); return }
    if (agent.must_change_password) { setMustChangeAgent(agent); return }
    onLogin(agent)
  }

  async function handleChangePassword() {
    setChangeError(null)
    if (newPassword.length < 8) { setChangeError('New password must be at least 8 characters.'); return }
    if (newPassword !== newPassword2) { setChangeError("Passwords don't match."); return }
    setChangingPassword(true)
    try {
      const res = await fetch('/api/agent/change_password', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ agentId: mustChangeAgent.id, currentPassword: password, newPassword }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setChangeError(data.message || 'Could not change password.'); setChangingPassword(false); return }
      onLogin(mustChangeAgent)
    } catch {
      setChangeError('Could not reach Medsa - try again.')
      setChangingPassword(false)
    }
  }

  if (mustChangeAgent) {
    return (
      <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
        <div style={{width:'100%',maxWidth:380}}>
          <div style={{textAlign:'center',marginBottom:'28px'}}>
            <div style={{fontSize:'22px',fontWeight:700,color:C.text}}>Set a real password</div>
            <div style={{fontSize:'13px',color:C.textSub,marginTop:'4px'}}>You're signing in with a temporary password - pick a real one before continuing.</div>
          </div>
          <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
            <input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} placeholder="New password (8+ characters)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
            <input type="password" value={newPassword2} onChange={e=>setNewPassword2(e.target.value)} placeholder="Confirm new password" onKeyDown={e=>e.key==='Enter'&&handleChangePassword()} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
            {changeError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{changeError}</div>}
            <Btn variant="primary" style={{width:'100%'}} onClick={handleChangePassword} disabled={changingPassword||!newPassword||!newPassword2}>{changingPassword?'Saving\u2026':'Set password & continue'}</Btn>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div style={{textAlign:'center',marginBottom:'28px'}}>
          <div style={{fontSize:'22px',fontWeight:700,color:C.text}}>Medsa Agent Portal</div>
          <div style={{fontSize:'13px',color:C.textSub,marginTop:'4px'}}>Sign in with your agent account</div>
        </div>
        <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
          <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" onKeyDown={e=>e.key==='Enter'&&handleLogin()} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={handleLogin} disabled={checking||!email||!password}>{checking?'Checking\u2026':'Sign in'}</Btn>
        </div>
        <div style={{fontSize:'11px',color:C.textMuted,textAlign:'center',marginTop:'16px',lineHeight:1.5}}>No account yet? Ask the insurer or team you work with to add you - self-serve sign-up is no longer available.</div>
      </div>
    </div>
  )
}

function Sidebar({ screen, setScreen, agent, onLogout, navItems }) {
  return (
    <div style={{width:220,flexShrink:0,background:C.cream,borderRight:`0.5px solid ${C.border}`,display:'flex',flexDirection:'column',height:'100vh',position:'sticky',top:0}}>
      <div style={{padding:'20px 18px',borderBottom:`0.5px solid ${C.border}`}}>
        <div style={{fontSize:'16px',fontWeight:700}}>Medsa Agent</div>
        <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{agent.agent_type==='captive'?agent.institutions?.name||'Insurer':'Independent'}</div>
        {/* Real gap reported live-testing: this was here, but as 10px
            muted grey text easy to miss entirely against everything else
            in the sidebar header - a real ID with nothing marking it as
            one. Same small-badge treatment used for a company's own
            Medsa ID elsewhere in the app. */}
        {agent.medsa_id&&<div style={{display:'inline-block',marginTop:'6px',fontSize:'10px',fontWeight:600,color:C.green,background:C.greenXLight,padding:'2px 8px',borderRadius:'20px'}}>Medsa ID: {agent.medsa_id}</div>}
      </div>
      <div style={{flex:1,padding:'12px 10px',overflowY:'auto'}}>
        {navItems.map(item=>(
          <div key={item.key} onClick={()=>setScreen(item.key)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',borderRadius:'8px',cursor:'pointer',marginBottom:'2px',background:screen===item.key?C.green:'transparent',color:screen===item.key?'#fff':C.text,position:'relative'}}>
            <span style={{fontSize:'16px'}}>{item.icon}</span>
            <span style={{fontSize:'13px',fontWeight:500,flex:1}}>{item.label}</span>
            {item.badge>0&&<span style={{background:screen===item.key?'#fff':C.red,color:screen===item.key?C.green:'#fff',fontSize:'10px',fontWeight:700,borderRadius:'10px',padding:'2px 7px',minWidth:18,textAlign:'center'}}>{item.badge}</span>}
          </div>
        ))}
      </div>
      <div style={{padding:'14px',borderTop:`0.5px solid ${C.border}`}}>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'10px'}}>
          <div style={{width:32,height:32,borderRadius:'8px',background:C.greenLight,color:C.green,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:'13px',flexShrink:0}}>{agent.full_name[0]}</div>
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:'12px',fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{agent.full_name}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{agent.agent_type==='captive'?'Captive agent':'Independent agent'}</div>
          </div>
        </div>
        <Btn style={{width:'100%',fontSize:'12px'}} onClick={onLogout}>Sign out</Btn>
      </div>
    </div>
  )
}

// ── OVERVIEW ──────────────────────────────────────────────────────────────
function OverviewScreen({ agent, policies, newInquiryCount, onPlanDecided }) {
  const activeCount = policies.filter(p=>p.status==='active').length
  const renewalsSoon = policies.filter(p=>{ const d=daysUntil(p.renewal_date); return d!==null && d<=30 && d>=0 }).length

  return (
    <PageWrap maxWidth={720}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'20px',textAlign:'center'}}>Overview</h2>
      <NewPlanBanner agent={agent} onChanged={onPlanDecided}/>
      <div style={{display:'flex',gap:'12px',marginBottom:'24px'}}>
        <StatCard label="Active policies" value={activeCount} sub={agent.agent_type==='captive'?'with your insurer':'across all insurers'} color={C.green} bg={C.greenLight}/>
        <StatCard label="Renewals due soon" value={renewalsSoon} sub="within 30 days" color={C.amber} bg={C.amberLight}/>
        <StatCard label="New plan inquiries" value={newInquiryCount} sub="awaiting response" color={C.blue} bg={C.blueLight}/>
      </div>
      <SecLabel>Recent policies</SecLabel>
      <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
        {policies.slice(0,5).map((p,i)=>(
          <Card key={i} style={{padding:'12px 16px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div>
              <div style={{fontSize:'13px',fontWeight:500}}>{p.patient_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_name}{agent.agent_type==='independent'&&p.institutions?.name?` - ${p.institutions.name}`:''}</div>
            </div>
            <Badge text={p.status} type={p.status==='active'?'ok':p.status==='quote'?'waiting':'due'}/>
          </Card>
        ))}
      </div>
    </PageWrap>
  )
}

// ── POLICIES ──────────────────────────────────────────────────────────────
// Agent-initiated: "I want to hand this client to someone else" - distinct
// from the patient-initiated switch_requested_at flag elsewhere (that one
// creates a fresh inquiry while this policy keeps running uninterrupted;
// this is the agent's own side of a handoff). Used to be scoped to a
// teammate with the team lead approving it - team structure is gone now
// (Medsa doesn't organise agents under a whole insurer any more), so this
// searches any agent on the platform by name, and the target agent
// accepts/declines it themselves (see the "Transfer requests" section on
// PoliciesScreen below) - no team-lead middleman.
function TransferRequestModal({ policy, agent, onClose, onRequested }) {
  const [search,setSearch]=useState('')
  const [results,setResults]=useState([])
  const [toAgent,setToAgent]=useState(null)
  const [reason,setReason]=useState('')
  const [saving,setSaving]=useState(false)

  useEffect(() => {
    if (!search.trim()) { setResults([]); return }
    const t = setTimeout(() => {
      supabase.from('agents').select('id, full_name, email, agent_type')
        .ilike('full_name', `%${search.trim()}%`).neq('id', agent.id).limit(8)
        .then(({data}) => setResults(data||[]))
    }, 250)
    return () => clearTimeout(t)
  }, [search, agent.id])

  if (!policy) return null

  async function handleSubmit() {
    if (!toAgent) return
    setSaving(true)
    await supabase.from('agent_client_transfer_requests').insert({
      policy_id: policy.id, from_agent_id: agent.id, to_agent_id: toAgent.id, reason: reason || null,
    })
    setSaving(false)
    onRequested()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'16px',width:'100%',maxWidth:400,padding:'24px'}}>
        <div style={{fontSize:'16px',fontWeight:700,marginBottom:'4px'}}>Request transfer</div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>{policy.patient_name} - {policy.plan_name}</div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Hand to</div>
        {toAgent
          ? <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',marginBottom:'12px'}}>
              <span style={{fontSize:'13px'}}>{toAgent.full_name}</span>
              <span onClick={()=>setToAgent(null)} style={{fontSize:'12px',color:C.textMuted,cursor:'pointer'}}>Change</span>
            </div>
          : <>
              <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search agents by name…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
              {results.length>0&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'12px',overflow:'hidden'}}>
                {results.map(r=>(
                  <div key={r.id} onClick={()=>{setToAgent(r);setResults([])}} style={{padding:'9px 12px',fontSize:'13px',cursor:'pointer',borderBottom:`0.5px solid ${C.border}`}}>{r.full_name} <span style={{color:C.textMuted,fontSize:'11px'}}>({r.agent_type})</span></div>
                ))}
              </div>}
            </>}
        <textarea value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason (optional)" rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'16px',boxSizing:'border-box',fontFamily:'inherit',resize:'none'}}/>
        <div style={{display:'flex',gap:'8px'}}>
          <Btn style={{flex:1}} onClick={onClose}>Cancel</Btn>
          <Btn variant="primary" style={{flex:1}} onClick={handleSubmit} disabled={saving||!toAgent}>{saving?'Sending…':'Send request'}</Btn>
        </div>
      </div>
    </div>
  )
}

// ── MY PLANS ──────────────────────────────────────────────────────────────
// An agent's own pick of which plans, from an insurer they're actually
// appointed to, they write and sell. Opt-IN (agent_plan_decisions), per
// your call: a brand-new plan is never auto-added - it shows up
// undecided (ticked false) until the agent explicitly confirms it via
// the banner on Overview or right here. This only ever gates
// NewPolicyScreen's basket below, never round-robin eligibility for new
// inquiries - a different concern. Independent agents only see insurers
// they hold a real, active appointment to - picking up a NEW insurer is
// "My Insurers" below, a separate, insurer-approved step.
function MyPlansScreen({ agent, onViewed }) {
  const [insurers,setInsurers]=useState([])
  const [builderInsurer,setBuilderInsurer]=useState(agent.agent_type==='captive'?agent.institution_id:'')
  const [plans,setPlans]=useState([])
  const [decisions,setDecisions]=useState({}) // {planId: 'selected'|'dismissed'}
  const [loading,setLoading]=useState(true)
  const [savingId,setSavingId]=useState(null)

  useEffect(() => {
    if (agent.agent_type==='independent') {
      supabase.from('agent_institution_appointments').select('institutions(id,name)').eq('agent_id', agent.id).eq('status','active')
        .then(({data}) => setInsurers((data||[]).map(d=>d.institutions).filter(Boolean)))
    }
  }, [agent.agent_type, agent.id])

  // Clears the nav badge the moment this screen is actually opened - the
  // badge's whole job is getting the agent to come look, not staying lit
  // forever once they have.
  useEffect(() => {
    supabase.from('agents').update({ my_plans_last_viewed_at: new Date().toISOString() }).eq('id', agent.id).then(() => onViewed?.())
  }, [agent.id])

  async function load() {
    if (!builderInsurer) { setPlans([]); setLoading(false); return }
    setLoading(true)
    const { data: inst } = await supabase.from('institutions').select('name').eq('id', builderInsurer).maybeSingle()
    if (!inst) { setPlans([]); setLoading(false); return }
    const { data: allPlansRaw } = await supabase.from('insurance_plans').select('id, plan_name, plan_type').eq('company_name', inst.name).eq('status','active').eq('self_serve_only',false)
    setPlans(Array.from(new Map((allPlansRaw||[]).map(p=>[p.plan_name,p])).values()))
    const { data: dec } = await supabase.from('agent_plan_decisions').select('plan_id, decision').eq('agent_id', agent.id)
    setDecisions(Object.fromEntries((dec||[]).map(d=>[d.plan_id, d.decision])))
    setLoading(false)
  }
  useEffect(() => { load() }, [builderInsurer, agent.id])

  async function toggle(planId, nextSelected) {
    setSavingId(planId)
    await supabase.from('agent_plan_decisions').upsert({ agent_id: agent.id, plan_id: planId, decision: nextSelected?'selected':'dismissed' })
    setDecisions(prev => ({ ...prev, [planId]: nextSelected?'selected':'dismissed' }))
    setSavingId(null)
  }

  return (
    <PageWrap maxWidth={720}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'6px'}}>My Plans</h2>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px'}}>Which plans, from an insurer you're appointed to, you actually write and sell. A brand-new plan starts unticked - you confirm it before it shows up in your basket, it's never added for you.</div>
      {agent.agent_type==='independent'&&<select value={builderInsurer} onChange={e=>setBuilderInsurer(e.target.value)} style={{width:'100%',border:`1px solid ${C.border}`,borderRadius:'10px',padding:'10px',marginBottom:'14px'}}>
        <option value="">Select an insurer…</option>
        {insurers.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
      </select>}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&builderInsurer&&plans.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No active plans from this insurer yet.</div>}
      {!loading&&plans.map(p=>{
        const checked = decisions[p.id]==='selected'
        return (
          <Card key={p.id} style={{padding:'12px 16px',marginBottom:'8px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer'}} onClick={()=>toggle(p.id, !checked)}>
            <input type="checkbox" checked={checked} disabled={savingId===p.id} onChange={()=>toggle(p.id, !checked)} onClick={e=>e.stopPropagation()} style={{width:18,height:18}}/>
            <div style={{flex:1}}>
              <div style={{fontSize:'14px',fontWeight:600}}>{p.plan_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_type||'—'}</div>
            </div>
            {!decisions[p.id]&&<span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:C.amberLight,color:C.amber}}>New - not yet reviewed</span>}
          </Card>
        )
      })}
    </PageWrap>
  )
}

// ── NEW PLAN BANNER (Overview) ───────────────────────────────────────────
// "Are you equipped to sell this?" - a new plan never silently joins an
// agent's basket now; it prompts them, once, right where they land after
// signing in. "Not for me" is a real answer (dismissed), not just hiding
// the prompt - it won't be asked again, same plan stays reachable to
// pick back up later from My Plans if they change their mind.
function NewPlanBanner({ agent, onChanged }) {
  const [undecided,setUndecided]=useState([])
  const [busyId,setBusyId]=useState(null)

  async function load() {
    let myCompanyNames = []
    if (agent.agent_type === 'captive') {
      myCompanyNames = agent.institutions?.name ? [agent.institutions.name] : []
    } else {
      const { data: appts } = await supabase.from('agent_institution_appointments')
        .select('institutions(name)').eq('agent_id', agent.id).eq('status','active')
      myCompanyNames = [...new Set((appts||[]).map(x=>x.institutions?.name).filter(Boolean))]
    }
    if (myCompanyNames.length===0) { setUndecided([]); return }
    const { data: plans } = await supabase.from('insurance_plans').select('id, plan_name, company_name')
      .eq('status','active').eq('self_serve_only',false).in('company_name', myCompanyNames)
    const { data: dec } = await supabase.from('agent_plan_decisions').select('plan_id').eq('agent_id', agent.id)
    const decidedIds = new Set((dec||[]).map(d=>d.plan_id))
    setUndecided((plans||[]).filter(p=>!decidedIds.has(p.id)))
  }
  useEffect(() => { load() }, [agent.id])

  async function decide(planId, selected) {
    setBusyId(planId)
    await supabase.from('agent_plan_decisions').upsert({ agent_id: agent.id, plan_id: planId, decision: selected?'selected':'dismissed' })
    setUndecided(prev => prev.filter(p=>p.id!==planId))
    setBusyId(null)
    onChanged?.()
  }

  if (undecided.length===0) return null
  return (
    <div style={{marginBottom:'20px'}}>
      {undecided.map(p=>(
        <Card key={p.id} style={{padding:'14px 16px',marginBottom:'8px',background:C.amberLight,border:`1px solid ${C.amber}`}}>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'2px'}}>New plan: {p.plan_name}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>{p.company_name} - are you equipped to sell this?</div>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={busyId===p.id} onClick={()=>decide(p.id,true)}>Yes, add to my plans</Btn>
            <Btn style={{flex:1,fontSize:'12px'}} disabled={busyId===p.id} onClick={()=>decide(p.id,false)}>Not for me</Btn>
          </div>
        </Card>
      ))}
    </div>
  )
}

// ── MY INSURERS ───────────────────────────────────────────────────────────
// Self-service request to add another insurer - per HK's actual licensing
// regime (Insurance Authority's Maximum Number of Authorized Insurers
// Rules), an individual agent can be appointed by up to 4 insurers (max 2
// long-term/life), but each appointment is the INSURER's own real act,
// never something an agent can self-certify into existence - this only
// ever creates a pending_review request (with optional proof), reviewed
// and approved/rejected by that insurer's own staff (InsuranceApp.jsx's
// Staff screen). Independent agents only - a captive agent is tied to
// their one institution by definition.
function MyInsurersScreen({ agent }) {
  const [appointments,setAppointments]=useState([])
  const [allInsurers,setAllInsurers]=useState([])
  const [requesting,setRequesting]=useState(false)
  const [newInsurerId,setNewInsurerId]=useState('')
  const [proofFile,setProofFile]=useState(null)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)

  async function load() {
    const { data } = await supabase.from('agent_institution_appointments')
      .select('id, status, requested_at, appointed_at, decided_at, decision_reason, proof_document_path, institutions(id,name)')
      .eq('agent_id', agent.id).order('requested_at', { ascending: false, nullsFirst: false })
    setAppointments(data||[])
    // Only insurers actually partnered with Medsa (insurance_companies,
    // not just any institution row) - requesting appointment with one
    // that isn't would be a real dead end, nobody on their side to ever
    // see or decide the request.
    const { data: companies } = await supabase.from('insurance_companies').select('institution_ref_id, name').eq('status','active').not('institution_ref_id','is',null)
    setAllInsurers((companies||[]).map(c=>({ id: c.institution_ref_id, name: c.name })))
  }
  useEffect(() => { load() }, [agent.id])

  // 'removed' (the insurer offboarding them, medsa-admin's own staff
  // tab) is excluded here too, same as 'rejected' - neither should block
  // requesting a fresh appointment with that same insurer later.
  const takenIds = new Set(appointments.filter(a=>a.status!=='rejected'&&a.status!=='removed').map(a=>a.institutions?.id))
  const availableInsurers = allInsurers.filter(i=>!takenIds.has(i.id))
  const activeCount = appointments.filter(a=>a.status==='active').length

  async function handleRequest() {
    if (!newInsurerId) return
    setSaving(true); setError(null)
    try {
      let proofPath = null
      if (proofFile) {
        const path = `agent-appointments/${agent.id}/${Date.now()}-${proofFile.name}`
        const { error: upErr } = await supabase.storage.from('policy-contracts').upload(path, proofFile)
        if (upErr) { setError(upErr.message); setSaving(false); return }
        proofPath = path
      }
      const { error: insErr } = await supabase.from('agent_institution_appointments').insert({
        agent_id: agent.id, institution_id: newInsurerId, status: 'pending_review',
        requested_at: new Date().toISOString(), proof_document_path: proofPath,
      })
      if (insErr) { setError(insErr.message); setSaving(false); return }
      setNewInsurerId(''); setProofFile(null); setRequesting(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageWrap maxWidth={720}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'6px'}}>My Insurers</h2>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px'}}>Hong Kong's Insurance Authority caps an individual agent at 4 appointed insurers (at most 2 long-term/life) - each appointment is the insurer's own call, so a request here is reviewed by their staff before it's real, not active on submission.</div>
      {activeCount>=4&&<div style={{fontSize:'12px',color:C.amber,background:C.amberLight,borderRadius:'8px',padding:'10px 12px',marginBottom:'14px'}}>You're at the typical IA cap of 4 appointed insurers - a new one may need your existing insurers' consent first.</div>}
      {appointments.map(a=>(
        <Card key={a.id} style={{padding:'12px 16px',marginBottom:'8px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{a.institutions?.name}</div>
            <span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:a.status==='active'?C.greenLight:a.status==='rejected'||a.status==='removed'?C.redLight:C.amberLight,color:a.status==='active'?C.green:a.status==='rejected'||a.status==='removed'?C.red:C.amber}}>
              {a.status==='active'?'Appointed':a.status==='rejected'?'Rejected':a.status==='removed'?'Offboarded':'Pending review'}
            </span>
          </div>
          {/* Real bug found live-testing: the reason was real and saved
              correctly, it just rendered as a separate, tiny, muted line
              after EVERY institution card instead of inside the one it
              was actually about - easy to miss entirely, read as "no
              reason shown" even though the data was right there. */}
          {a.status==='rejected'&&a.decision_reason&&
            <div style={{fontSize:'12px',color:C.red,marginTop:'6px'}}>{a.decision_reason}</div>}
        </Card>
      ))}

      {!requesting
        ? <Btn variant="primary" style={{width:'100%'}} onClick={()=>setRequesting(true)}>+ Request appointment with another insurer</Btn>
        : <Card style={{padding:'16px'}}>
            <select value={newInsurerId} onChange={e=>setNewInsurerId(e.target.value)} style={{width:'100%',border:`1px solid ${C.border}`,borderRadius:'10px',padding:'10px',marginBottom:'10px'}}>
              <option value="">Select an insurer…</option>
              {availableInsurers.map(i=><option key={i.id} value={i.id}>{i.name}</option>)}
            </select>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Proof of appointment/license with this insurer (optional, but speeds up review)</div>
            <input type="file" onChange={e=>setProofFile(e.target.files?.[0]||null)} style={{fontSize:'11px',marginBottom:'10px'}}/>
            {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setRequesting(false);setNewInsurerId('');setProofFile(null);setError(null)}}>Cancel</Btn>
              <Btn variant="primary" style={{flex:1}} disabled={saving||!newInsurerId} onClick={handleRequest}>{saving?'Submitting…':'Submit request'}</Btn>
            </div>
          </Card>}
    </PageWrap>
  )
}

function PoliciesScreen({ agent, policies, onNewPolicy, onReload }) {
  const [filter,setFilter]=useState('all')
  const [transferringPolicy,setTransferringPolicy]=useState(null)
  const [confirmingCancelId,setConfirmingCancelId]=useState(null)
  const [pushingId,setPushingId]=useState(null)
  const [pushNotice,setPushNotice]=useState(null)
  const displayed = filter==='all' ? policies : policies.filter(p=>p.status===filter)

  async function viewDiscountProof(path) {
    const { data } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // Write-back half of policy issuance - mirrors InsuranceAdminClaimsLog's
  // "Push to your system" for claims exactly, just for a newly-issued
  // policy instead. Medsa never decides anything on the other end
  // (underwriting stays entirely the insurer's job); this only relays
  // what was entered here.
  async function handlePushPolicy(policyId) {
    setPushingId(policyId); setPushNotice(null)
    try {
      const res = await fetch('/api/agent/push_policy', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ policyId }),
      })
      const data = await res.json()
      setPushNotice(res.ok ? { id: policyId, ok: true, text: 'Pushed to the insurer.' } : { id: policyId, ok: false, text: data.error || 'Push failed.' })
      if (res.ok) onReload?.()
    } catch {
      setPushNotice({ id: policyId, ok: false, text: 'Could not reach Medsa - try again.' })
    }
    setPushingId(null)
  }

  // A patient's cancellation request just marks intent - the actual
  // cancellation still has to be processed with the insurer, so this is
  // the agent confirming that's done, not a rubber stamp on a self-
  // service button. Sets status to 'cancelled' so it drops out of the
  // patient's own active-plan view automatically (that view only ever
  // reads status in ['active','renewal_in_progress']).
  async function confirmCancellation(p) {
    setConfirmingCancelId(p.id)
    await supabase.from('agent_policies').update({ status: 'cancelled' }).eq('id', p.id)
    setConfirmingCancelId(null)
    onReload?.()
  }

  return (
    <PageWrap maxWidth={720}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'20px'}}>
        <h2 style={{fontSize:'20px',fontWeight:700}}>Policies</h2>
        <div style={{display:'flex',gap:'10px',alignItems:'center'}}>
          {/* A decision made elsewhere (underwriter approval, payment
              confirmed) won't show here until this screen's own data
              reloads - an explicit refresh beats asking the user to
              guess whether a full page reload will do it. */}
          <div onClick={onReload} style={{fontSize:'12px',color:C.blue,cursor:'pointer'}}>↻ Refresh</div>
          <Btn variant="primary" onClick={onNewPolicy}>+ Issue policy / quote</Btn>
        </div>
      </div>
      {/* A view filter on what's already on file - never a per-policy
          status setter. Relabeled with "Show:" per your call, since this
          pair of pills (Quotes/Active) looks exactly like the old
          quote/active toggle that WAS removed (NewPolicyScreen, see its
          own header comment) - easy to mistake for it still being there. */}
      <div style={{display:'flex',gap:'8px',marginBottom:'16px',alignItems:'center'}}>
        <span style={{fontSize:'11px',color:C.textMuted,fontWeight:600}}>Show:</span>
        {[['all','All'],['quote','Quotes'],['active','Active'],['lapsed','Lapsed']].map(([k,l])=>(
          <div key={k} onClick={()=>setFilter(k)} style={{fontSize:'12px',padding:'7px 14px',borderRadius:'20px',cursor:'pointer',background:filter===k?C.green:C.card,color:filter===k?'#fff':C.textSub,fontWeight:500}}>{l}</div>
        ))}
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
        {displayed.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>No policies here yet.</div>}
        {displayed.map((p,i)=>{
          const d = daysUntil(p.renewal_date)
          return (
            <Card key={i} style={{padding:'14px 18px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
                <div>
                  <div style={{fontSize:'14px',fontWeight:600}}>{p.patient_name}</div>
                  <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_name} - {p.policy_number||'No policy number yet'}</div>
                  {agent.agent_type==='independent'&&<div style={{fontSize:'11px',color:C.purple,marginTop:'2px'}}>{p.institutions?.name||'Unknown insurer'}</div>}
                  {!p.patient_id&&(p.manual_patient_phone||p.manual_patient_email||p.manual_patient_hkid)&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{[p.manual_patient_phone,p.manual_patient_email,p.manual_patient_hkid&&`HKID ${p.manual_patient_hkid}`].filter(Boolean).join(' · ')}</div>}
                  {p.transferredFrom&&<div style={{fontSize:'11px',color:C.purple,marginTop:'2px'}}>Transferred from {p.transferredFrom.from?.full_name||'another agent'}{p.transferredFrom.reason?` - ${p.transferredFrom.reason}`:''}</div>}
                </div>
                <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:'4px'}}>
                  <Badge text={p.status} type={p.status==='active'?'ok':p.status==='quote'?'waiting':'due'}/>
                  {p.underwriter_status==='approved'&&<Badge text="Underwriter approved" type="ok"/>}
                  {p.underwriter_status==='declined'&&<Badge text="Underwriter declined" type="full"/>}
                  {p.underwriter_status==='pending'&&p.underwriter_submitted_at&&<Badge text="Awaiting underwriter" type="waiting"/>}
                </div>
              </div>
              <div style={{display:'flex',gap:'16px',fontSize:'11px',color:C.textMuted,flexWrap:'wrap'}}>
                <span>Premium: HK${p.premium}/mo{p.discount_hkd>0?` (-HK$${p.discount_hkd} discount)`:''}</span>
                {p.discount_hkd>0&&p.discount_proof_path&&<span onClick={()=>viewDiscountProof(p.discount_proof_path)} style={{color:C.blue,cursor:'pointer'}}>📎 View discount proof</span>}
                {p.renewal_date&&<span style={{color:d!==null&&d<=30?C.amber:C.textMuted}}>Renews {new Date(p.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}{d!==null&&d<=30&&d>=0?` (${d}d)`:''}</span>}
              </div>
              {p.cancellation_requested_at&&<div style={{marginTop:'10px',background:C.redLight,borderRadius:'8px',padding:'10px 12px'}}>
                <div style={{fontSize:'11px',fontWeight:600,color:C.red}}>Patient requested cancellation - {new Date(p.cancellation_requested_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div>
                <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>Process it with the insurer, then confirm here once it's actually cancelled.</div>
                <Btn style={{fontSize:'11px',padding:'6px 10px',marginTop:'8px'}} disabled={confirmingCancelId===p.id} onClick={()=>confirmCancellation(p)}>{confirmingCancelId===p.id?'Confirming…':'Confirm cancelled'}</Btn>
              </div>}
              <div style={{marginTop:'10px'}}><Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>setTransferringPolicy(p)}>Request transfer to another agent</Btn></div>
              <div style={{marginTop:'10px'}}>
                {/* Per your call: push now also fires automatically at
                    submission, underwriter decision, and payment confirmed
                    - this button is a manual retry, not the only way it
                    happens. pushed_to_insurer_at flips the moment ANY of
                    those succeed, so this line is the real "yes, it went
                    through" signal either way. Still shows the button
                    (not a dead "pending" state) when nothing's gone
                    through yet, since that's usually because this test
                    insurer has no real webhook configured - tapping it
                    tells you that directly instead of leaving you to guess
                    why it still says this. */}
                {p.pushed_to_insurer_at
                  ? <div style={{fontSize:'11px',color:C.green,fontWeight:600}}>{'✓'} Pushed to insurer {new Date(p.pushed_to_insurer_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div>
                  : <>
                      <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>handlePushPolicy(p.id)} disabled={pushingId===p.id}>{pushingId===p.id?'Pushing…':'Not yet pushed - tap to try'}</Btn>
                      <div style={{fontSize:'10.5px',color:C.textMuted,marginTop:'4px'}}>This is a manual fallback - pushing already happens automatically on submission, underwriter decision, and payment confirmation. You only need this if an automatic attempt failed (see below) or hasn't happened yet.</div>
                    </>}
                {/* Real gap found live-testing: the automatic pushes at
                    submission/underwriter-decision/payment fire-and-forget
                    on purpose (an agent mid-conversation with a patient
                    shouldn't be interrupted by a webhook error), but that
                    used to mean a failed attempt left zero trace - no way
                    to tell "hasn't fired yet" from "fired and failed"
                    without tapping the button yourself. Now shown directly
                    whenever the last automatic attempt failed, which is
                    exactly when to use the manual button above. */}
                {!p.pushed_to_insurer_at&&p.last_push_error&&<div style={{fontSize:'11px',marginTop:'4px',color:C.red}}>⚠ Last automatic push failed ({new Date(p.last_push_attempted_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}): {p.last_push_error}</div>}
                {pushNotice?.id===p.id&&<div style={{fontSize:'11px',marginTop:'4px',color:pushNotice.ok?C.green:C.red}}>{pushNotice.text}</div>}
              </div>
              {/* Separate from "Push to insurer" above - that's for an
                  insurer with their own real webhook/API. This is the
                  in-house path: everything the agent has (documents
                  included) goes to Medsa's own underwriter portal
                  instead, for an insurer that reviews there. Submission
                  itself now happens the moment NewPolicyScreen saves the
                  policy (your call) - every policy is born already
                  submitted, so there's nothing left to do here but show
                  that it happened. A policy created before that change
                  shipped may still show no date - real, not a bug. */}
              {p.underwriter_status==='declined'&&p.underwriter_decision_reason&&
                <div style={{marginTop:'10px',background:C.redLight,borderRadius:'8px',padding:'10px 12px',fontSize:'11px',color:C.red}}>{p.underwriter_decision_reason}</div>}
              {(p.underwriter_status==='pending')&&<div style={{marginTop:'10px'}}>
                <div style={{fontSize:'11px',color:C.blue,fontWeight:600}}>{p.underwriter_submitted_at?`Submitted ${new Date(p.underwriter_submitted_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})} - `:''}Awaiting underwriter approval</div>
              </div>}
              {/* Approved, but not active yet. REMOVED per your call: the
                  agent used to mark this paid themselves - the one person
                  who both delivers the news AND would be confirming their
                  own commission-earning event is a real conflict of
                  interest. The insurer's own back-office now confirms
                  premium receipt (see insurer-portal's Policies tab,
                  mark_premium_received.js) - that's the only place status
                  ever becomes 'active'. This is read-only status here. */}
              {p.underwriter_status==='approved'&&p.status!=='active'&&<div style={{marginTop:'10px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',padding:'10px 12px'}}>
                <div style={{fontSize:'11px',fontWeight:600,color:C.amber}}>Approved - awaiting the insurer to confirm premium received. You'll see this flip to Active once they do - no action needed from you.</div>
              </div>}
            </Card>
          )
        })}
      </div>
      <TransferRequestModal policy={transferringPolicy} agent={agent} onClose={()=>setTransferringPolicy(null)} onRequested={()=>setTransferringPolicy(null)}/>
    </PageWrap>
  )
}

// ── NEW POLICY / QUOTE ────────────────────────────────────────────────────
// Phase 1: manual entry. The AI-assisted entry mentioned for later would
// pre-fill this form from a signed contract document once that pipeline
// exists - this form is built so that slots in without changing structure.
// Rebuilt as a 4-step flow (UX audit item 2) - the single-page version
// showed every field (patient search, plan builder, riders, dates,
// commission, declaration, policy number) at once regardless of how far
// along the agent actually was. Splitting it into Patient → Plan → Terms
// → Confirm doesn't reduce how much a complex sale (riders, bundles, a
// real commission) needs filling in - that's still the same fields,
// just one screen at a time. What it actually buys: a simple sale (one
// plan, no riders) blows through the empty steps fast instead of
// scrolling past fields that don't apply, and an agent always knows
// which step they're missing instead of hunting a long page for the one
// blocking field.
const NEW_POLICY_STEPS = [{n:1,label:'Patient'},{n:2,label:'Plan'},{n:3,label:'Terms'},{n:4,label:'Confirm'}]
function NewPolicyStepIndicator({ current }) {
  return (
    <div style={{display:'flex',alignItems:'center',marginBottom:'16px'}}>
      {NEW_POLICY_STEPS.map((s,i) => (
        <div key={s.n} style={{display:'flex',alignItems:'center',flex:i<NEW_POLICY_STEPS.length-1?1:'none'}}>
          <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'4px'}}>
            <div style={{width:22,height:22,borderRadius:'50%',fontSize:'11px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center',
              background:s.n<current?C.green:s.n===current?C.navy:C.beige,
              color:s.n<=current?'#fff':C.textMuted}}>{s.n<current?'✓':s.n}</div>
            <div style={{fontSize:'9px',fontWeight:s.n===current?700:500,color:s.n<=current?C.text:C.textMuted,whiteSpace:'nowrap'}}>{s.label}</div>
          </div>
          {i<NEW_POLICY_STEPS.length-1&&<div style={{flex:1,height:2,background:s.n<current?C.green:C.border,margin:'0 4px 16px'}}/>}
        </div>
      ))}
    </div>
  )
}
function NewPolicyScreen({ agent, prefillInquiry, onBack, onSaved }) {
  const [step,setStep]=useState(prefillInquiry?.patient_id ? 2 : 1)
  const [patientSearch,setPatientSearch]=useState(prefillInquiry?.applicant_full_name || '')
  const [foundPatient,setFoundPatient]=useState(prefillInquiry?.patient_id ? { id: prefillInquiry.patient_id, full_name: prefillInquiry.applicant_full_name, medsa_id: null } : null)
  // Real gap found live-testing: "you can still type the name in
  // manually" (below) was true, but name was LITERALLY the only field -
  // no phone, email, HKID or DOB for a client who isn't a Medsa patient,
  // even though a real application always collects these. Optional
  // (a quick quote doesn't need them yet), but there when the agent has
  // them - and manualEmail doubles as the nudge step's prefill so the
  // agent isn't asked for the same email twice.
  const [manualPhone,setManualPhone]=useState('')
  const [manualEmail,setManualEmail]=useState('')
  const [manualHkid,setManualHkid]=useState('')
  const [manualDob,setManualDob]=useState('')
  // Real gap found live-testing: manual entry only ever appeared after a
  // search came back with no match - an agent who already knows this
  // client isn't a Medsa patient had to go through a pointless failed
  // search first. A real, deliberate button now. First/last name
  // separately (a real application asks for both, not one combined
  // field) - joined into patientSearch under the hood since that's what
  // handleSave and the rest of this screen already read patientName from.
  const [manualEntryMode,setManualEntryMode]=useState(false)
  const [manualFirstName,setManualFirstName]=useState('')
  const [manualLastName,setManualLastName]=useState('')
  useEffect(() => {
    if (manualEntryMode) setPatientSearch([manualFirstName.trim(), manualLastName.trim()].filter(Boolean).join(' '))
  }, [manualEntryMode, manualFirstName, manualLastName])
  const [patientAge,setPatientAge]=useState(null)
  const [patientDetails,setPatientDetails]=useState(null) // {date_of_birth, phone, email, hkid} - what an agent actually needs to see to work the case
  // Financial Needs Analysis - a real documented step, per your call ("if
  // there's an official form it would be more useful" than just a
  // reminder). This is the agent's own professional responsibility, not
  // Medsa's: a record of why THIS coverage was recommended for THIS
  // client's actual situation, not just whatever plan paid the best
  // commission. Required before moving past the Patient step - see
  // canAdvanceStep below.
  const [fnaIncomeBracket,setFnaIncomeBracket]=useState('')
  const [fnaDependentsSupported,setFnaDependentsSupported]=useState('')
  const [fnaExistingCoverage,setFnaExistingCoverage]=useState('')
  const [fnaFinancialGoals,setFnaFinancialGoals]=useState('')
  const [fnaNotes,setFnaNotes]=useState('')
  const [insurers,setInsurers]=useState([])
  const [policyNumber,setPolicyNumber]=useState('')
  // Stored the way you'd keep a copy of a signed contract on file - for
  // the record and to relay to the insurer, never read by Medsa's own
  // matching/billing logic anywhere. Optional: a quote doesn't need it yet.
  const [payerBankName,setPayerBankName]=useState('')
  const [payerAccountNumber,setPayerAccountNumber]=useState('')
  const [payerAccountHolderName,setPayerAccountHolderName]=useState('')
  const [startDate,setStartDate]=useState('')
  const [renewalDate,setRenewalDate]=useState('')
  // No more agent-picked quote/active toggle, per your call - every
  // policy an agent writes now goes to the underwriter the moment it's
  // submitted (see handleSave below), and 'active' is only ever something
  // the underwriter's own approval sets (pages/api/underwriter/decide.js).
  // A fixed value, not state - there's nothing left for an agent to pick.
  const status = 'quote'
  const [underwriterFiles,setUnderwriterFiles]=useState(null)
  // Referral fee to Medsa - only relevant when this policy converts a
  // real inquiry (an unsolicited manually-entered policy has no referral
  // to pay a fee for). broker_commission_hkd used to be a number the
  // agent typed themselves - backwards, since commission is the
  // insurer's own rate, not the agent's to declare. It's now always
  // computed from the plan's own commission_rate_pct (below) and this
  // field just displays it - every line item on a policy now traces
  // back to a real plan_id, so there's always a real rate to compute
  // from. referral_fee_hkd is still capped at 50% of whichever
  // commission applies, per the Insurance Authority's published
  // referral-fee benchmark.
  const [brokerCommission,setBrokerCommission]=useState('')
  const [referralFee,setReferralFee]=useState('')
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)
  const [nudge,setNudge]=useState(null) // {patientName, planName} - set once, right after a save for a non-Medsa client
  const [nudgeEmail,setNudgeEmail]=useState('')
  const [nudgeSending,setNudgeSending]=useState(false)
  const [nudgeResult,setNudgeResult]=useState(null)
  async function sendNudge() {
    setNudgeSending(true); setNudgeResult(null)
    try {
      const res = await fetch('/api/agent/send_patient_invite', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ email: nudgeEmail, patientName: nudge.patientName, planName: nudge.planName, agentName: agent.full_name }),
      })
      const data = await res.json()
      setNudgeResult(data.sent ? 'Sent.' : (data.reason || 'Could not send.'))
    } catch {
      setNudgeResult('Could not reach Medsa - try again.')
    }
    setNudgeSending(false)
  }
  // Mirrors what the automated patient-side purchase now also collects
  // (see PatientApp.jsx's purchase flow) - an agent-issued policy should
  // carry the same details, not less, than one a patient bought without
  // any human involved at all.
  // Pre-filled from the patient's own answer on the inquiry (see
  // formPaymentFrequency in PatientApp.jsx's "talk to an agent" form)
  // when this policy is being built from one. Ward class moved to
  // builderWardClass below (per line item, where it actually prices) -
  // this field used to double as a second, disconnected ward-class
  // picker for the whole policy that never fed into any premium.
  const [paymentFrequency,setPaymentFrequency]=useState(prefillInquiry?.payment_frequency || 'monthly')
  const [healthDeclarationAck,setHealthDeclarationAck]=useState(false)
  const [termsModalOpen,setTermsModalOpen]=useState(false)

  // ── Package builder (phase 6) ── real plans from this agent's own
  // basket (a team's authorized subset, or - independent/no-team - the
  // whole institution basket), with real riders/deductible options and
  // multi-plan bundling. A plan outside the basket is still only ever
  // added via the real cross-insurer search below, never typed in.
  const [basketPlans,setBasketPlans]=useState([])
  const [builderInsurer,setBuilderInsurer]=useState(agent.agent_type==='captive'?agent.institution_id:'')
  const [builderPlanId,setBuilderPlanId]=useState('')
  const [builderRiders,setBuilderRiders]=useState([])
  const [builderDeductibles,setBuilderDeductibles]=useState([])
  const [builderDeductibleId,setBuilderDeductibleId]=useState('')
  const [builderSelectedRiderIds,setBuilderSelectedRiderIds]=useState(new Set())
  // Real gap found live-testing: ward class used to be one picker for
  // the WHOLE policy, disconnected from pricing entirely - picking
  // "Private" never changed a single number, because the builder only
  // ever read monthly_premium off the matched age tier, even though
  // insurance_plan_pricing_tiers already carries semi_private_premium/
  // private_premium for plans that actually price by ward class. Per
  // line item now (a bundle can mix plans with different ward-class
  // pricing), defaulting to the patient's own stated preference
  // (prefillInquiry.ward_class) when converting a real lead.
  const [builderWardClass,setBuilderWardClass]=useState(prefillInquiry?.ward_class || 'standard')
  const [lineItems,setLineItems]=useState([]) // [{planId, planName, deductibleId, deductibleHkd, riderIds:[], riderNames:[], premium, wardClass}]
  const [bundleDiscount,setBundleDiscount]=useState('')
  // Real request: a disability discount needs real backing proof on
  // file, same as any other negotiated figure worth defending later -
  // not a new "dependants" data model (that's a bigger feature, held
  // for now), just a document attached to this discount. Uploaded
  // immediately since the policy itself doesn't exist yet at this step -
  // create_policy.js just writes the path onto the row it creates.
  const [discountProofPath,setDiscountProofPath]=useState(null)
  const [discountProofName,setDiscountProofName]=useState(null)
  const [uploadingDiscountProof,setUploadingDiscountProof]=useState(false)
  const [discountProofError,setDiscountProofError]=useState(null)
  async function handleUploadDiscountProof(file) {
    setUploadingDiscountProof(true); setDiscountProofError(null)
    const path = `new/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('policy-contracts').upload(path, file)
    setUploadingDiscountProof(false)
    if (error) { setDiscountProofError(error.message); return }
    setDiscountProofPath(path)
    setDiscountProofName(file.name)
  }
  // Real gap found live-testing: the old "manual plan" section let an
  // agent just type a plan name and a premium into existence, unlinked
  // to any real plan_id - no riders, no contract, no real commission
  // rate, and the user's own read was right: agents can only ever write
  // a policy against a plan that actually exists. This replaces that
  // free-text entry with a real cross-insurer search, so a plan found
  // outside the agent's basket still has to be a genuine, active,
  // insurer-published plan - it flows into the exact same
  // deductible/rider/premium/commission builder below as a basket pick.
  const [planSearchTerm,setPlanSearchTerm]=useState('')
  const [planSearchResults,setPlanSearchResults]=useState([])
  const [planSearching,setPlanSearching]=useState(false)
  const [searchedPlan,setSearchedPlan]=useState(null)

  useEffect(() => {
    // Real bug found live-testing: this listed every insurer institution
    // on Medsa, period - an independent agent could pick one they have
    // no real appointment with at all. Scoped to active appointments now,
    // same real source MyPlansScreen's own insurer picker already uses.
    if (agent.agent_type==='independent') {
      supabase.from('agent_institution_appointments').select('institutions(id,name)').eq('agent_id', agent.id).eq('status','active')
        .then(({data})=>setInsurers((data||[]).map(d=>d.institutions).filter(Boolean)))
    }
  }, [agent.agent_type, agent.id])

  // Real gap found live-testing: an agent building or converting a policy
  // had no way to actually see the patient they were writing it for - not
  // even basic contact details, let alone the declared conditions the
  // patient's own inquiry already collected. patientAge was already
  // fetched (for pricing-tier matching) but never shown; this pulls the
  // rest of what an agent needs to actually work the case.
  useEffect(() => {
    if (!foundPatient?.id) { setPatientAge(null); setPatientDetails(null); return }
    supabase.from('patients').select('date_of_birth, phone, email, hkid').eq('id', foundPatient.id).maybeSingle().then(({data}) => {
      if (!data) { setPatientAge(null); setPatientDetails(null); return }
      setPatientDetails(data)
      if (!data.date_of_birth) { setPatientAge(null); return }
      const dob = new Date(data.date_of_birth)
      const age = Math.floor((Date.now() - dob.getTime()) / (365.25*24*3600*1000))
      setPatientAge(age)
    })
  }, [foundPatient?.id])

  // Which plans this agent can actually build a quote from: a team's
  // authorized subset if they're on one, else their whole institution's
  // basket (independent agents pick the institution first, above).
  const [medsaReferralFeeRatePct,setMedsaReferralFeeRatePct]=useState(null)
  useEffect(() => {
    async function loadBasket() {
      if (!builderInsurer) { setBasketPlans([]); setMedsaReferralFeeRatePct(null); return }
      const { data: inst } = await supabase.from('institutions').select('name').eq('id', builderInsurer).maybeSingle()
      if (!inst) { setBasketPlans([]); setMedsaReferralFeeRatePct(null); return }
      const { data: allPlansRaw } = await supabase.from('insurance_plans').select('id, plan_name, commission_rate_pct, waiting_period_days, pre_existing_condition_policy, additional_terms, insurance_plan_pricing_tiers(*)').eq('company_name', inst.name).eq('status','active').eq('self_serve_only',false)
      let allPlans = Array.from(new Map((allPlansRaw||[]).map(p=>[p.plan_name,p])).values())
      // team_plan_authorizations filtering removed - the sales-team
      // feature it belongs to is shelved everywhere else (see
      // create_policy.js's own header comment), so an orphaned test row
      // could silently hide a real plan from an agent's basket with no
      // screen left to see or fix why.
      // The agent's own pick (My Plans) of what they actually sell - opt-
      // IN now, so a plan only ever counts once the agent has explicitly
      // confirmed it (via My Plans or the new-plan banner), never by
      // default. This only ever narrows the basket, never widens it.
      const { data: dec } = await supabase.from('agent_plan_decisions').select('plan_id').eq('agent_id', agent.id).eq('decision','selected')
      const selectedIds = new Set((dec||[]).map(d=>d.plan_id))
      setBasketPlans(allPlans.filter(p=>selectedIds.has(p.id)))
      // Medsa's own cut, set once per insurer partnership by Medsa admin
      // (medsa-admin's Insurers tab) - a contract term, not something an
      // agent types on a per-policy basis.
      const { data: companyRow } = await supabase.from('insurance_companies').select('referral_fee_rate_pct').eq('institution_ref_id', builderInsurer).maybeSingle()
      setMedsaReferralFeeRatePct(companyRow?.referral_fee_rate_pct ?? null)
    }
    loadBasket()
  }, [builderInsurer, agent.team_id])

  // Converting a specific inquiry already tells us exactly which plan the
  // patient asked about - re-showing an empty "Select plan" dropdown and
  // making the agent pick it again from the whole basket was pure friction
  // (and confusing: why ask again when it's already known?). Auto-select
  // it the moment it shows up in the loaded basket.
  useEffect(() => {
    if (!prefillInquiry?.plan_id || builderPlanId) return
    if (basketPlans.some(p=>p.id===prefillInquiry.plan_id)) setBuilderPlanId(prefillInquiry.plan_id)
  }, [basketPlans, prefillInquiry, builderPlanId])

  useEffect(() => {
    setBuilderDeductibleId(''); setBuilderSelectedRiderIds(new Set())
    // A new plan may not offer the ward class the last one did (or may
    // offer one the last one didn't) - reset to the patient's stated
    // preference if this plan actually has it priced, else Standard.
    setBuilderWardClass(prefillInquiry?.ward_class || 'standard')
    if (!builderPlanId) { setBuilderRiders([]); setBuilderDeductibles([]); return }
    supabase.from('insurance_plan_riders').select('*').eq('plan_id', builderPlanId).eq('status','active').then(({data})=>setBuilderRiders(data||[]))
    supabase.from('insurance_plan_deductible_options').select('*').eq('plan_id', builderPlanId).then(({data})=>setBuilderDeductibles(data||[]))
  }, [builderPlanId])

  const builderPlan = basketPlans.find(p=>p.id===builderPlanId) || (searchedPlan?.id===builderPlanId ? searchedPlan : null)
  const builderMatchedTier = (() => {
    if (!builderPlan) return null
    const tiers = builderPlan.insurance_plan_pricing_tiers||[]
    const matched = patientAge!=null ? tiers.find(t=>patientAge>=t.age_min && patientAge<=t.age_max) : null
    return matched || tiers[0] || null
  })()
  // Only ever offer a ward class this tier actually has a real price
  // for - never fall back to monthly_premium silently, that's exactly
  // the "picked Private, nothing changed" bug this closes.
  const builderWardClassOptions = builderMatchedTier ? [
    { key:'standard', label:'Standard/general', premium: builderMatchedTier.monthly_premium },
    ...(builderMatchedTier.semi_private_premium!=null ? [{ key:'semi_private', label:'Semi-private', premium: builderMatchedTier.semi_private_premium }] : []),
    ...(builderMatchedTier.private_premium!=null ? [{ key:'private', label:'Private', premium: builderMatchedTier.private_premium }] : []),
  ] : []
  const builderBasePremium = builderWardClassOptions.find(o=>o.key===builderWardClass)?.premium ?? builderWardClassOptions[0]?.premium ?? 0
  const builderDeductible = builderDeductibles.find(d=>d.id===builderDeductibleId)
  const builderRidersTotal = builderRiders.filter(r=>builderSelectedRiderIds.has(r.id)).reduce((s,r)=>s+(r.monthly_premium||0),0)
  const builderComputedPremium = Math.round((builderBasePremium * (1 + (builderDeductible?.premium_adjustment_pct||0)/100) + builderRidersTotal) * 100) / 100

  function toggleBuilderRider(id) {
    setBuilderSelectedRiderIds(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })
  }

  function addLineItem() {
    if (!builderPlan) return
    const riderNames = builderRiders.filter(r=>builderSelectedRiderIds.has(r.id)).map(r=>r.name)
    setLineItems(prev => [...prev, {
      planId: builderPlan.id, planName: builderPlan.plan_name, institutionId: builderInsurer,
      deductibleId: builderDeductibleId||null, deductibleHkd: builderDeductible?.deductible_hkd??null,
      riderIds: [...builderSelectedRiderIds], riderNames, premium: builderComputedPremium,
      wardClass: builderWardClassOptions.length>0 ? builderWardClass : null,
      commissionRatePct: builderPlan.commission_rate_pct,
      waitingPeriodDays: builderPlan.waiting_period_days ?? null,
      preExistingConditionPolicy: builderPlan.pre_existing_condition_policy || null,
      additionalTerms: builderPlan.additional_terms || null,
    }])
    setBuilderPlanId(''); setSearchedPlan(null); setPlanSearchTerm(''); setPlanSearchResults([])
    setHealthDeclarationAck(false) // the plan set changed - the declaration has to be reviewed again
  }
  function removeLineItem(i) {
    setLineItems(prev => prev.filter((_,idx)=>idx!==i))
    setHealthDeclarationAck(false)
  }
  // Searches every insurer's active, agent-sellable plans (not just this
  // agent's own basket) by name - a captive agent still only ever sees
  // their own institution's plans, matching how the basket picker above
  // already restricts them.
  async function searchAllPlans(term) {
    setPlanSearchTerm(term)
    setSearchedPlan(null)
    const q = term.trim()
    if (!q) { setPlanSearchResults([]); return }
    setPlanSearching(true)
    let query = supabase.from('insurance_plans')
      .select('id, plan_name, company_name, commission_rate_pct, waiting_period_days, pre_existing_condition_policy, additional_terms, insurance_plan_pricing_tiers(*)')
      .eq('status','active').eq('self_serve_only', false)
      .ilike('plan_name', `%${q}%`).limit(10)
    if (agent.agent_type==='captive' && agent.institutions?.name) query = query.eq('company_name', agent.institutions.name)
    const { data } = await query
    // team_plan_authorizations filtering removed here too - see
    // create_policy.js's own header comment for why (the sales-team
    // feature this belonged to is shelved everywhere, so an orphaned
    // test row had no screen left anywhere to see or fix it from).
    let results = data || []
    setPlanSearching(false)
    setPlanSearchResults(results)
  }
  async function selectSearchedPlan(plan) {
    const { data: company } = await supabase.from('insurance_companies').select('institution_ref_id').eq('name', plan.company_name).maybeSingle()
    if (!company?.institution_ref_id) { setError(`Could not find ${plan.company_name}'s institution record on Medsa - contact Medsa admin before selling this plan.`); return }
    setSearchedPlan(plan)
    setBuilderInsurer(company.institution_ref_id)
    setBuilderPlanId(plan.id)
    setPlanSearchTerm(''); setPlanSearchResults([])
  }
  const lineItemsTotal = lineItems.reduce((s,l)=>s+l.premium,0)
  const bundleDiscountNum = parseFloat(bundleDiscount) || 0
  // Commission is the insurer's own published rate (set in Plan Manager),
  // never something an agent gets to declare - computed from each line
  // item's plan automatically. A plan the basket picked up before an
  // insurer set a rate shows as unset rather than silently defaulting to
  // 0, since 0% and "not set yet" mean very different things here.
  const anyLineItemMissingCommissionRate = lineItems.length>0 && lineItems.some(l=>l.commissionRatePct==null)
  const computedCommission = lineItems.length===0 ? null : (anyLineItemMissingCommissionRate ? null
    : lineItems.reduce((s,l)=>s+(l.premium*(l.commissionRatePct||0)/100),0))

  useEffect(() => {
    setBrokerCommission(computedCommission!=null ? computedCommission.toFixed(2) : '')
  }, [computedCommission])

  const commissionNum = parseFloat(brokerCommission) || 0
  // Medsa's referral fee is likewise computed, never agent-typed, once a
  // real commission and Medsa's contracted rate for this insurer are both
  // known - same reasoning as commission itself, one level up.
  // Real bug found live-testing: this ran regardless of REFERRAL_FEE_
  // ENABLED - only the display block below was gated on the flag, so a
  // referral fee amount was still being silently computed and saved to
  // referral_fee_hkd on every real converted policy, invisible to the
  // agent, even with the feature supposedly off. Gated at the source now.
  const computedReferralFee = (REFERRAL_FEE_ENABLED && lineItems.length>0 && commissionNum>0 && medsaReferralFeeRatePct!=null)
    ? Math.min(commissionNum * medsaReferralFeeRatePct / 100, commissionNum * 0.5) : null
  useEffect(() => {
    setReferralFee(computedReferralFee!=null ? computedReferralFee.toFixed(2) : '')
  }, [computedReferralFee])
  const referralFeeNum = parseFloat(referralFee) || 0
  const referralFeeExceedsCap = commissionNum > 0 && referralFeeNum > commissionNum * 0.5

  async function searchPatient() {
    const term = patientSearch.trim()
    if (!term) return
    // Real bug found live-testing: a stored name with irregular spacing
    // ("ikea  kau", two spaces) never matched a normally-typed single-
    // space search - ILIKE needs the literal substring, and extra
    // whitespace breaks that silently (no error, just zero results).
    // Collapsing whitespace in the search term into a wildcard makes any
    // amount of spacing between words match.
    const pattern = term.replace(/\s+/g, '%')
    const { data } = await supabase.from('patients').select('id,full_name,medsa_id')
      .or(`medsa_id.ilike.%${pattern}%,full_name.ilike.%${pattern}%`).limit(1).maybeSingle()
    setFoundPatient(data||null)
  }

  async function handleSave() {
    // No more freehand fallback - every policy has to trace back to at
    // least one real plan_id, added via the basket or the cross-insurer
    // search above. If neither ever produced a line item, there is
    // nothing real to save.
    if (lineItems.length === 0) { setError('Add at least one real plan first - from your basket or by searching.'); return }
    setSaving(true)
    setError(null)
    try {
      // Real gap found live-testing (ag-02): this used to insert straight
      // into agent_policies from the browser - the basket's own team-
      // authorization filter (hi-05) was UI-only, and "search any other
      // plan by name" skipped it entirely with nothing underneath to stop
      // it. Routed through a real server-side check now (see
      // /api/agent/create_policy.js), which re-derives the agent's team
      // itself rather than trusting anything the client sends.
      const res = await fetch('/api/agent/create_policy', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          agentId: agent.id, patientId: foundPatient?.id||null, patientName: foundPatient?.full_name||patientSearch,
          lineItems, bundleDiscountHkd: bundleDiscountNum, discountProofPath: discountProofPath||null,
          policyNumber: policyNumber||null, status, startDate: startDate||null, renewalDate: renewalDate||null,
          inquiryId: prefillInquiry?.id || null,
          brokerCommissionHkd: prefillInquiry && brokerCommission ? commissionNum : null,
          referralFeeHkd: prefillInquiry && referralFee ? referralFeeNum : null,
          paymentFrequency, healthDeclarationAcknowledged: healthDeclarationAck,
          payerBankName: payerBankName||null, payerAccountNumber: payerAccountNumber||null, payerAccountHolderName: payerAccountHolderName||null,
          manualPatientPhone: !foundPatient?.id ? (manualPhone.trim()||null) : null,
          manualPatientEmail: !foundPatient?.id ? (manualEmail.trim()||null) : null,
          manualPatientHkid: !foundPatient?.id ? (manualHkid.trim()||null) : null,
          manualPatientDob: !foundPatient?.id ? (manualDob||null) : null,
          fnaIncomeBracket, fnaDependentsSupported: fnaDependentsSupported===''?null:Number(fnaDependentsSupported),
          fnaExistingCoverage: fnaExistingCoverage.trim(), fnaFinancialGoals: fnaFinancialGoals.trim(), fnaNotes: fnaNotes.trim()||null,
        }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setError(data.message || 'Could not save this policy.'); return }
      // Real gap this closes: document attachment used to be a SEPARATE
      // step (PoliciesScreen's old "Submit for underwriter approval"),
      // meaning a policy could sit around never actually submitted. Every
      // policy now gets submitted the moment it's created (server-side,
      // see create_policy.js) - this just uploads whatever was attached
      // here, same storage path/table handleSubmitForApproval used to.
      if (underwriterFiles && underwriterFiles.length > 0 && data.policyIds?.length > 0) {
        for (const policyId of data.policyIds) {
          for (const file of underwriterFiles) {
            const path = `agent-policies/${policyId}/${Date.now()}-${file.name}`
            const { error: upErr } = await supabase.storage.from('policy-contracts').upload(path, file)
            if (!upErr) await supabase.from('agent_policy_documents').insert({ policy_id: policyId, file_path: path, file_name: file.name })
          }
        }
      }
      // Real build this round, per your call: a client without a Medsa
      // account was always writable (see canAdvanceStep's step 1 check
      // above), but nothing ever offered to bring them onto the platform
      // afterward - the policy just sat there, visible only to the agent.
      // One-time nudge, skippable - never required.
      if (!foundPatient?.id) {
        if (manualEmail.trim()) setNudgeEmail(manualEmail.trim())
        setNudge({ patientName: foundPatient?.full_name||patientSearch, planName: lineItems[0]?.planName })
      }
      else onSaved()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  function canAdvanceStep(s) {
    if (s===1) return (manualEntryMode ? !!(manualFirstName.trim() && manualLastName.trim()) : !!foundPatient)
      && !!fnaIncomeBracket && fnaDependentsSupported!=='' && !!fnaExistingCoverage.trim() && !!fnaFinancialGoals.trim()
    if (s===2) return lineItems.length>0
    // Real bug found this round: this used to read `status!=='active' ||
    // healthDeclarationAck` - a leftover from when status was a picker.
    // Since status is now always the fixed 'quote' const, `status!=='active'`
    // is always true, which short-circuited the whole check regardless of
    // the box being ticked. The server-side gate in create_policy.js still
    // caught it (never saved an unacknowledged policy), just with a late,
    // confusing error instead of simply not letting you past this step.
    if (s===3) return healthDeclarationAck
    return true
  }

  // Real gap found live-testing: Next just goes grey with zero
  // explanation on steps 1 and 2 (step 3 is the only one with a visible
  // "Required" indicator, via the health-declaration card above) - an
  // agent stuck on step 1's five separate requirements (match/name a
  // patient, plus four FNA fields) had no way to tell which one was
  // still missing. Same canAdvanceStep checks, just surfaced as text.
  function stepBlockedReasons(s) {
    const reasons = []
    if (s===1) {
      if (manualEntryMode ? !(manualFirstName.trim()&&manualLastName.trim()) : !foundPatient) reasons.push(manualEntryMode?'Enter the client\'s first and last name':'Search for and match a patient, or add them manually')
      if (!fnaIncomeBracket) reasons.push('Select a monthly household income bracket')
      if (fnaDependentsSupported==='') reasons.push('Enter the number of dependents (0 if none)')
      if (!fnaExistingCoverage.trim()) reasons.push('Describe existing insurance coverage (or enter "none")')
      if (!fnaFinancialGoals.trim()) reasons.push('Describe the client\'s stated financial goals')
    }
    if (s===2 && lineItems.length===0) reasons.push('Add at least one plan to the basket')
    return reasons
  }

  if (nudge) return (
    <PageWrap maxWidth={560}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'8px',textAlign:'center'}}>Policy saved</h2>
      <div style={{fontSize:'13px',color:C.textSub,textAlign:'center',marginBottom:'20px'}}>{nudge.patientName} isn't a Medsa patient yet. Send them a link to track this policy, message you, and submit claims later - entirely optional.</div>
      <input value={nudgeEmail} onChange={e=>setNudgeEmail(e.target.value)} placeholder="Client's email (optional)" type="email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}/>
      {nudgeResult&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{nudgeResult}</div>}
      <div style={{display:'flex',gap:'8px'}}>
        <Btn style={{flex:1}} onClick={onSaved}>Skip</Btn>
        <Btn variant="primary" style={{flex:1}} disabled={!nudgeEmail.trim()||nudgeSending} onClick={async()=>{await sendNudge();onSaved()}}>{nudgeSending?'Sending…':'Send link & finish'}</Btn>
      </div>
    </PageWrap>
  )

  return (
    <PageWrap maxWidth={560}>
      <div onClick={onBack} style={{fontSize:'13px',color:C.green,cursor:'pointer',marginBottom:'16px'}}>Back</div>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'16px',textAlign:'center'}}>Issue Policy / Quote</h2>

      {/* Reflects how this screen was opened, not a clickable switch - a
          lead is converted from that inquiry's own "Convert" button
          elsewhere, not from inside this form. */}
      <div style={{display:'flex',gap:'6px',marginBottom:'8px'}}>
        <div style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'11px',fontWeight:600,background:prefillInquiry?C.green:C.card,color:prefillInquiry?'#fff':C.textMuted,border:prefillInquiry?'none':`0.5px solid ${C.border}`}}>Converting a lead</div>
        <div style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'11px',fontWeight:600,background:!prefillInquiry?C.navy:C.card,color:!prefillInquiry?'#fff':C.textMuted,border:!prefillInquiry?'none':`0.5px solid ${C.border}`}}>Write new policy</div>
      </div>
      {prefillInquiry&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'12px'}}>{prefillInquiry.applicant_full_name||'This applicant'}'s inquiry - already pre-filled below, and saving links this policy back to it for referral-fee tracking.</div>}

      <NewPolicyStepIndicator current={step}/>

      {step===1 && (<>
      <SecLabel>Patient</SecLabel>
      {!manualEntryMode&&<>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={patientSearch} onChange={e=>setPatientSearch(e.target.value)} placeholder="Search by name or Medsa ID" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          <Btn onClick={searchPatient}>Search</Btn>
        </div>
        <div onClick={()=>{setManualEntryMode(true);setFoundPatient(null);setPatientSearch('')}} style={{fontSize:'12px',color:C.green,fontWeight:600,cursor:'pointer',marginBottom:'16px'}}>+ This client isn't a Medsa patient - add manually</div>
      </>}
      {/* Real gap this closes: an agent building or converting a policy
          used to see just a name and a Medsa ID - no age, no way to
          reach the patient, and (when converting a real inquiry)
          nothing of what the patient had already declared. Everything
          below is real data already on file, never agent-typed. */}
      {foundPatient&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'10px 12px',marginBottom:'16px',fontSize:'12px',color:C.text}}>
        <div style={{color:C.green,fontWeight:600,marginBottom:'2px'}}>Matched: {foundPatient.full_name} {foundPatient.medsa_id?`(${foundPatient.medsa_id})`:''}</div>
        <div style={{color:C.textSub,fontSize:'11px',lineHeight:1.6}}>
          {patientAge!=null&&`Age ${patientAge}`}
          {patientDetails?.phone&&` · ${patientDetails.phone}`}
          {patientDetails?.email&&` · ${patientDetails.email}`}
          {patientDetails?.hkid&&` · HKID ${patientDetails.hkid}`}
        </div>
      </div>}
      {!foundPatient&&patientSearch&&!manualEntryMode&&<div onClick={()=>{setManualEntryMode(true);setPatientSearch('')}} style={{fontSize:'11px',color:C.textMuted,marginBottom:'16px'}}>No match - <span style={{color:C.green,fontWeight:600,cursor:'pointer'}}>add this client manually instead</span></div>}
      {manualEntryMode&&<>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline',marginBottom:'8px'}}>
          <div style={{fontSize:'11px',color:C.textMuted}}>Not linked to a Medsa profile - first/last name required, everything else optional.</div>
          <span onClick={()=>{setManualEntryMode(false);setManualFirstName('');setManualLastName('');setPatientSearch('')}} style={{fontSize:'11px',color:C.textMuted,cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>Search instead</span>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'8px'}}>
          <input value={manualFirstName} onChange={e=>setManualFirstName(e.target.value)} placeholder="First name" style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          <input value={manualLastName} onChange={e=>setManualLastName(e.target.value)} placeholder="Last name" style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px',marginBottom:'16px'}}>
          <input value={manualPhone} onChange={e=>setManualPhone(e.target.value)} placeholder="Phone" style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          <input value={manualEmail} onChange={e=>setManualEmail(e.target.value)} placeholder="Email" type="email" style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          <input value={manualHkid} onChange={e=>setManualHkid(e.target.value)} placeholder="HKID" style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          <input value={manualDob} onChange={e=>setManualDob(e.target.value)} placeholder="Date of birth" type="date" max={new Date().toISOString().slice(0,10)} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
        </div>
      </>}

      <SecLabel>Financial Needs Analysis</SecLabel>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.6}}>Document why this client actually needs this coverage, before picking a plan - your own professional record, not Medsa's. Required to continue.</div>
      <select value={fnaIncomeBracket} onChange={e=>setFnaIncomeBracket(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}>
        <option value="">Monthly household income bracket</option>
        <option value="under_15k">Under HK$15,000</option>
        <option value="15k_30k">HK$15,000 - 30,000</option>
        <option value="30k_60k">HK$30,000 - 60,000</option>
        <option value="60k_100k">HK$60,000 - 100,000</option>
        <option value="over_100k">Over HK$100,000</option>
        <option value="declined">Client declined to disclose</option>
      </select>
      <input value={fnaDependentsSupported} onChange={e=>setFnaDependentsSupported(e.target.value)} type="number" min="0" placeholder="Number of dependents this client financially supports" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
      <textarea value={fnaExistingCoverage} onChange={e=>setFnaExistingCoverage(e.target.value)} placeholder="Existing insurance coverage on file (what they already have, or 'none')" rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box',fontFamily:'inherit',resize:'vertical'}}/>
      <textarea value={fnaFinancialGoals} onChange={e=>setFnaFinancialGoals(e.target.value)} placeholder="Client's stated goals (e.g. retirement, children's education, income protection)" rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box',fontFamily:'inherit',resize:'vertical'}}/>
      <textarea value={fnaNotes} onChange={e=>setFnaNotes(e.target.value)} placeholder="Why this recommendation fits the gap above (your own reasoning, for the record)" rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'16px',boxSizing:'border-box',fontFamily:'inherit',resize:'vertical'}}/>
      </>)}

      {step===2 && (<>
      {prefillInquiry&&prefillInquiry.suitability_verdict&&<div style={{background:prefillInquiry.suitability_verdict==='flagged'?C.amberLight:prefillInquiry.suitability_verdict==='declined'?C.redLight:C.card,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'16px',fontSize:'11px',lineHeight:1.6}}>
        <div style={{fontWeight:600,marginBottom:'4px',color:prefillInquiry.suitability_verdict==='flagged'?C.amber:prefillInquiry.suitability_verdict==='declined'?C.red:C.green}}>
          {prefillInquiry.suitability_verdict==='approved'&&'✓ Pre-checked: suitable'}
          {prefillInquiry.suitability_verdict==='flagged'&&'⚠ With the underwriter for review'}
          {prefillInquiry.suitability_verdict==='declined'&&'✕ Declined under this plan\'s terms'}
        </div>
        {/* Redaction is deliberate, not an oversight (this is the actual
            fix for the raw-history exposure this session kept re-finding -
            see the rebuild's aq2-04/aq2-11 design decisions): an agent
            never sees the patient's declared conditions, visit history, or
            even the plan-specific reasoning sentence - only the verdict
            above and, if flagged, a generic category below. Raw detail is
            underwriter-only (see /underwriter-portal), matching how real
            agents work - told the outcome so they can explain it to the
            client, never handed the medical file behind it. */}
        {prefillInquiry.suitability_verdict==='flagged'&&prefillInquiry.flag_category&&<div style={{color:C.textSub}}>Reason category: {prefillInquiry.flag_category}. An underwriter is reviewing - you'll see the outcome here once it's back.</div>}
        {prefillInquiry.suitability_verdict==='declined'&&<div style={{color:C.textSub}}>This plan doesn't work for what the patient declared. Consider recommending a different plan from your basket.</div>}
        {prefillInquiry.suitability_verdict==='approved'&&<div style={{color:C.textSub}}>Nothing declared conflicts with this plan's coverage - clear to proceed.</div>}
      </div>}

      <SecLabel>Build from basket (real plans, riders, deductibles)</SecLabel>
      <Card style={{padding:'16px',marginBottom:'8px'}}>
        {patientAge!=null&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>Patient age {patientAge} - matching pricing tier auto-selected below.</div>}
        <select value={builderInsurer||''} onChange={e=>setBuilderInsurer(e.target.value)} disabled={agent.agent_type==='captive'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}>
          <option value="">Select insurer</option>
          {agent.agent_type==='captive'
            ? <option value={agent.institution_id}>{agent.institutions?.name||'Your insurer'}</option>
            : insurers.map(ins=><option key={ins.id} value={ins.id}>{ins.name}</option>)}
        </select>
        <select value={searchedPlan?'':builderPlanId} onChange={e=>{setSearchedPlan(null);setBuilderPlanId(e.target.value)}} disabled={!builderInsurer} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}>
          <option value="">{basketPlans.length===0?'No authorized plans in this basket':'Select plan'}</option>
          {basketPlans.map(p=><option key={p.id} value={p.id}>{p.plan_name}</option>)}
        </select>
        {/* Replaces the old freehand "manual plan" entry - a plan not in
            this agent's basket still has to be found here, as a real,
            active, insurer-published plan_id, never typed into existence. */}
        {!searchedPlan&&<div style={{marginBottom:'8px'}}>
          <input value={planSearchTerm} onChange={e=>searchAllPlans(e.target.value)} placeholder="Or search any other plan by name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
          {planSearching&&<div style={{fontSize:'11px',color:C.textMuted,padding:'6px 0'}}>Searching…</div>}
          {!planSearching&&planSearchTerm.trim()&&planSearchResults.length===0&&<div style={{fontSize:'11px',color:C.textMuted,padding:'6px 0'}}>No matching active plan found.</div>}
          {planSearchResults.map(p=>(
            <div key={p.id} onClick={()=>selectSearchedPlan(p)} style={{padding:'8px 10px',borderRadius:'8px',cursor:'pointer',fontSize:'12px',background:C.beige,marginTop:'6px'}}>
              <div style={{fontWeight:600}}>{p.plan_name}</div>
              <div style={{color:C.textMuted,fontSize:'11px'}}>{p.company_name}</div>
            </div>
          ))}
        </div>}
        {searchedPlan&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'9px 12px',marginBottom:'8px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <div><div style={{fontSize:'12px',fontWeight:600}}>{searchedPlan.plan_name}</div><div style={{fontSize:'11px',color:C.textMuted}}>{searchedPlan.company_name} - found by search, not in your basket</div></div>
          <span onClick={()=>{setSearchedPlan(null);setBuilderPlanId('')}} style={{fontSize:'11px',color:C.green,cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>Change</span>
        </div>}
        {builderPlan&&<>
          {builderDeductibles.length>0&&<>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Deductible</div>
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginBottom:'10px'}}>
              {builderDeductibles.map(d=>(
                <div key={d.id} onClick={()=>setBuilderDeductibleId(d.id)} style={{padding:'6px 10px',borderRadius:'8px',fontSize:'11px',cursor:'pointer',background:builderDeductibleId===d.id?C.green:C.card,color:builderDeductibleId===d.id?'#fff':C.text}}>HK${d.deductible_hkd} ({d.premium_adjustment_pct>0?'+':''}{d.premium_adjustment_pct}%)</div>
              ))}
            </div>
          </>}
          {builderRiders.length>0&&<>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Riders / add-ons</div>
            <div style={{marginBottom:'10px'}}>
              {builderRiders.map(r=>(
                <div key={r.id} onClick={()=>toggleBuilderRider(r.id)} style={{display:'flex',alignItems:'center',gap:'8px',padding:'4px 0',cursor:'pointer'}}>
                  <div style={{width:16,height:16,borderRadius:'4px',border:`1.5px solid ${builderSelectedRiderIds.has(r.id)?C.green:C.border}`,background:builderSelectedRiderIds.has(r.id)?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'#fff',flexShrink:0}}>{builderSelectedRiderIds.has(r.id)?'✓':''}</div>
                  <span style={{fontSize:'12px'}}>{r.name} (+HK${r.monthly_premium}/mo)</span>
                </div>
              ))}
            </div>
          </>}
          {/* Only shows when this plan's own pricing table actually
              prices by ward class (semi-private/private premiums on
              file) - a plan with one flat rate has nothing to pick. */}
          {builderWardClassOptions.length>1&&<>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Ward class</div>
            <div style={{display:'flex',gap:'6px',flexWrap:'wrap',marginBottom:'10px'}}>
              {builderWardClassOptions.map(o=>(
                <div key={o.key} onClick={()=>setBuilderWardClass(o.key)} style={{padding:'6px 10px',borderRadius:'8px',fontSize:'11px',cursor:'pointer',background:builderWardClass===o.key?C.green:C.card,color:builderWardClass===o.key?'#fff':C.text}}>{o.label} (HK${o.premium})</div>
              ))}
            </div>
          </>}
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>Line premium: HK${builderComputedPremium}/mo</div>
          <Btn variant="primary" style={{width:'100%'}} onClick={addLineItem}>+ Add this plan to the package</Btn>
        </>}
      </Card>
      {lineItems.length>0&&<Card style={{padding:'16px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>Package ({lineItems.length} plan{lineItems.length>1?'s':''})</div>
        {lineItems.map((li,i)=>(
          <div key={i} style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',padding:'6px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
            <div>
              <div style={{fontWeight:500}}>{li.planName}</div>
              {(li.deductibleHkd!=null||li.riderNames.length>0||li.wardClass)&&<div style={{color:C.textMuted,fontSize:'11px'}}>{[li.wardClass&&li.wardClass!=='standard'&&li.wardClass.replace('_',' '),li.deductibleHkd!=null&&`HK$${li.deductibleHkd} deductible`,li.riderNames.length>0&&li.riderNames.join(', ')].filter(Boolean).join(' · ')}</div>}
            </div>
            <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
              <span>HK${li.premium}/mo</span>
              <span onClick={()=>removeLineItem(i)} style={{color:C.textMuted,cursor:'pointer'}}>✕</span>
            </div>
          </div>
        ))}
        <div style={{display:'flex',justifyContent:'space-between',fontSize:'13px',fontWeight:700,marginTop:'12px',paddingTop:'10px',borderTop:`0.5px solid ${C.border}`}}>
          <span>Subtotal</span><span>HK${lineItemsTotal.toFixed(2)}/mo</span>
        </div>
      </Card>}
      </>)}

      {step===3 && (<>
      {/* Dates, commission and the health declaration all moved here
          from the single long page - none of them meant anything until
          a real plan existed (step 2), so this is just making that
          dependency explicit in the flow instead of leaving it
          conditionally hidden on one long page.
          Real gap found live-testing: this used to only show for a 2+
          plan bundle - a real discount (first-year promo, loyalty, a
          negotiated one-off) can apply to a single plan too, not only
          when plans are bundled together. No longer gated on
          lineItems.length - agent_policies now has its own discount_hkd
          (split proportionally across line items in create_policy.js
          when there's more than one), so a single-plan policy can carry
          a real discount on its own row, not only via the policy_bundles
          wrapper a 2+ plan package gets. */}
      <SecLabel>Discount</SecLabel>
      <div style={{marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>HK$/mo, real negotiated figure - optional</div>
        <input value={bundleDiscount} onChange={e=>setBundleDiscount(e.target.value)} type="number" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
        <div style={{display:'flex',justifyContent:'space-between',fontSize:'12px',fontWeight:600,marginTop:'8px'}}>
          <span>Total after discount</span><span>HK${(lineItemsTotal-bundleDiscountNum).toFixed(2)}/mo</span>
        </div>
        {bundleDiscountNum>0&&<div style={{marginTop:'10px'}}>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>Attach proof backing this discount (optional) - e.g. a disability certificate for a disability discount</div>
          <label style={{display:'block',padding:'9px 12px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',color:C.textSub,textAlign:'center',cursor:'pointer'}}>
            {uploadingDiscountProof?'Uploading…':(discountProofName?`Uploaded: ${discountProofName} - tap to replace`:'Tap to upload a document')}
            <input type="file" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleUploadDiscountProof(e.target.files[0])}/>
          </label>
          {discountProofError&&<div style={{fontSize:'11px',color:C.red,marginTop:'4px'}}>Upload failed: {discountProofError}</div>}
        </div>}
      </div>

      {/* Real gap found live-testing: these dates apply to the whole
          policy - basket-built or not - but used to live only under "Or
          add a plan not in the basket," which reads as optional/manual-
          only. An agent building straight from the basket had no visible
          reason to scroll down into that section at all, so a basket-
          built policy could go out with no start/renewal date on file. */}
      <SecLabel>Policy dates</SecLabel>
      <div style={{display:'flex',gap:'10px',marginBottom:'16px'}}>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Start date</div>
          <input value={startDate} onChange={e=>setStartDate(e.target.value)} type="date" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 10px',fontSize:'13px',boxSizing:'border-box'}}/>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Renewal date</div>
          <input value={renewalDate} onChange={e=>setRenewalDate(e.target.value)} type="date" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 10px',fontSize:'13px',boxSizing:'border-box'}}/>
        </div>
      </div>

      <SecLabel>Coverage details</SecLabel>
      {/* Ward class moved to a per-line-item pick back in step 2 (where
          it actually drives the premium, see builderWardClassOptions) -
          this used to be one global picker here that never changed a
          single number, which was the real bug. Read-only summary of
          what was picked, not a second place to set it. */}
      {lineItems.some(li=>li.wardClass)&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.6}}>
        {lineItems.map((li,i)=>li.wardClass&&<div key={i}>{li.planName}: {li.wardClass.replace('_',' ')}</div>)}
      </div>}
      {prefillInquiry?.payment_frequency
        ? <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>Payment frequency pre-filled from the patient's own answer when they reached out - change it if it's no longer right.</div>
        : null}
      <div style={{marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Payment frequency</div>
        <select value={paymentFrequency} onChange={e=>setPaymentFrequency(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 10px',fontSize:'13px',boxSizing:'border-box'}}>
          <option value="monthly">Monthly</option>
          <option value="annual">Annual</option>
        </select>
      </div>

      {/* Real gap this closes: this used to be one inline checkbox
          sentence, ticked by the agent alone with no real document - not
          something the agent could actually walk the patient through.
          Now a real, scrollable declaration screen (Uber-Merchant-
          onboarding style) built from the plan's own on-file terms and
          whatever the inquiry already declared, meant to be reviewed
          together with the patient before issuing an active policy. */}
      {/* Real fix: made more obvious, per your call - this is a required
          gate now (every policy submits straight to the underwriter), not
          an optional checkbox, so it needed to read as one: a bordered
          amber card instead of a plain button blending into the rest of
          the step, with explicit "Required" wording. */}
      <div style={{marginBottom:'16px'}}>
        {healthDeclarationAck
          ? <div style={{background:C.greenXLight,border:`1px solid ${C.green}`,borderRadius:'10px',padding:'12px 14px',fontSize:'13px',color:C.green,fontWeight:600}}>✓ Health declaration & terms reviewed and accepted with the patient.</div>
          : <div style={{background:C.amberLight,border:`1px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px'}}>
              <div style={{fontSize:'12px',fontWeight:700,color:C.amber,marginBottom:'8px'}}>⚠ Required before you can submit</div>
              <Btn variant="primary" style={{width:'100%'}} onClick={()=>setTermsModalOpen(true)}>Review & accept health declaration with patient</Btn>
            </div>}
      </div>
      <TermsAgreementModal
        open={termsModalOpen} onClose={()=>setTermsModalOpen(false)} isEn={true}
        planName={lineItems.map(l=>l.planName).join(', ')}
        hideDeclaredDetail={true}
        waitingPeriodDays={lineItems[0]?.waitingPeriodDays}
        preExistingConditionPolicy={lineItems[0]?.preExistingConditionPolicy}
        additionalTerms={lineItems[0]?.additionalTerms}
        onAccept={()=>{setHealthDeclarationAck(true);setTermsModalOpen(false)}}
      />
      <SecLabel>Documents for the underwriter</SecLabel>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px',lineHeight:1.5}}>Attach everything you'd hand an underwriter in real life (signed application, supporting documents) - optional, but this is your one chance to include them: saving below submits straight to the underwriter, there's no separate submit step afterward.</div>
      <input type="file" multiple onChange={e=>setUnderwriterFiles(e.target.files)} style={{fontSize:'11px',marginBottom:'16px'}}/>

      {/* Real fix: this used to only show the computed HK$ commission
          figure, unlabelled beyond a placeholder, buried inside a block
          titled "Referral fee owed to Medsa" (Medsa's own cut, now off -
          see REFERRAL_FEE_ENABLED) - an agent's own commission is a
          separate thing they should always be able to see regardless of
          that toggle, and the rate itself (what "convoluted" was really
          about) never showed at all, only the dollar amount it produced.
          Now: a real "Your commission" label, the insurer's % rate shown
          first, then the HK$ figure it computes to. */}
      <SecLabel>Your commission</SecLabel>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px',lineHeight:1.5}}>
        {anyLineItemMissingCommissionRate ? "The insurer hasn't set a commission rate for this plan yet - not something you enter." : "Set by the insurer's own published rate for this plan, not something you enter."}
      </div>
      {/* Real gap found live-testing: bundling two plans with different
          rates used to show both rates jammed into one string ("5%, 8%")
          next to a single combined dollar figure, with no way to tell
          which plan contributed what. One row per line item now, each
          showing its own premium × rate = amount, then the real sum. */}
      {lineItems.length>1&&!anyLineItemMissingCommissionRate&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'10px',overflow:'hidden'}}>
        {lineItems.map((l,i)=>(
          <div key={i} style={{display:'flex',justifyContent:'space-between',padding:'8px 12px',fontSize:'11px',color:C.textSub,borderBottom:i<lineItems.length-1?`0.5px solid ${C.border}`:'none'}}>
            <span>{l.planName} - HK${l.premium} × {l.commissionRatePct}%</span>
            <span style={{fontWeight:600,color:C.text}}>HK${(l.premium*(l.commissionRatePct||0)/100).toFixed(2)}</span>
          </div>
        ))}
      </div>}
      <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'16px'}}>
        <div style={{padding:'10px 12px',borderRadius:'8px',fontSize:'13px',background:C.beige,color:C.textSub,fontWeight:600}}>
          {anyLineItemMissingCommissionRate ? 'Rate not set' : `${lineItems.map(l=>l.commissionRatePct).filter((v,idx,arr)=>arr.indexOf(v)===idx).join(', ')}%`}
        </div>
        <div style={{color:C.textMuted,fontSize:'13px'}}>→</div>
        <input value={brokerCommission} disabled type="number" placeholder="HK$ (sum of all lines)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box',background:C.beige,color:C.textSub}}/>
      </div>
      {REFERRAL_FEE_ENABLED && prefillInquiry&&<>
        <SecLabel>Referral fee owed to Medsa</SecLabel>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>
          Medsa's fee is its own contracted rate against that commission{medsaReferralFeeRatePct!=null?` (${medsaReferralFeeRatePct}%, set by Medsa admin)`:' (not set yet by Medsa admin)'}, capped at 50% either way (the Insurance Authority's own referral-fee benchmark).
        </div>
        <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'8px'}}>
          {medsaReferralFeeRatePct!=null&&<div style={{padding:'10px 12px',borderRadius:'8px',fontSize:'13px',background:C.beige,color:C.textSub,fontWeight:600}}>{medsaReferralFeeRatePct}%</div>}
          {medsaReferralFeeRatePct!=null&&<div style={{color:C.textMuted,fontSize:'13px'}}>→</div>}
          <input value={referralFee} disabled type="number" placeholder={medsaReferralFeeRatePct==null?'Not set by Medsa admin yet':'Referral fee to Medsa (HK$)'} style={{flex:1,border:`0.5px solid ${referralFeeExceedsCap?C.red:C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box',background:C.beige,color:C.textSub}}/>
        </div>
        {referralFeeExceedsCap&&<div style={{fontSize:'11px',color:C.red,marginBottom:'12px'}}>That's more than 50% of the commission entered (HK${(commissionNum*0.5).toFixed(0)} max) - the IA's referral-fee benchmark.</div>}
      </>}
      </>)}

      {step===4 && (<>
      <SecLabel>Review</SecLabel>
      <Card style={{padding:'16px',marginBottom:'16px'}}>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}><strong style={{color:C.text}}>Patient:</strong> {foundPatient?.full_name||patientSearch||'Not set'}</div>
        {lineItems.map((li,i)=>(
          <div key={i} style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>{li.planName}{li.wardClass?` (${li.wardClass.replace('_',' ')})`:''} - HK${li.premium}/mo{li.riderNames.length>0?` (+${li.riderNames.join(', ')})`:''}</div>
        ))}
        {bundleDiscountNum>0&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Discount: -HK${bundleDiscountNum}/mo</div>}
        <div style={{fontSize:'13px',fontWeight:700,marginBottom:'8px'}}>Total: HK${(lineItemsTotal-bundleDiscountNum).toFixed(2)}/mo</div>
        <div style={{fontSize:'12px',color:C.textSub}}>{startDate?`Starts ${startDate}`:'Start date not set'}{renewalDate?` · renews ${renewalDate}`:''}</div>
        <div style={{fontSize:'12px',color:C.textSub}}>{paymentFrequency}</div>
        <div style={{fontSize:'12px',color:C.textSub}}>Goes to the underwriter on submit{healthDeclarationAck?' · declaration accepted':' · declaration still needed'}</div>
      </Card>

      <SecLabel>Policy number</SecLabel>
      <div style={{marginBottom:'16px'}}>
        <input value={policyNumber} onChange={e=>setPolicyNumber(e.target.value)} placeholder="Policy number, once the insurer issues it (optional for quotes)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
      </div>

      {/* Real gap: nothing here ever collected the client's payment
          details the insurer needs to actually set up premium collection.
          Kept here, the way you'd keep a copy of a signed contract on
          file - for the record and to relay to the insurer once this
          policy is pushed over (see Policies' "Push to insurer" button),
          never read by Medsa's own matching/billing logic. Optional - a
          quote doesn't need it yet. */}
      <SecLabel>Payment details (optional for a quote)</SecLabel>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px',lineHeight:1.5}}>Kept on file for your own records and to pass along to the insurer - Medsa never uses this for anything itself.</div>
      <div style={{marginBottom:'10px'}}>
        <input value={payerAccountHolderName} onChange={e=>setPayerAccountHolderName(e.target.value)} placeholder="Account holder name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        <input value={payerBankName} onChange={e=>setPayerBankName(e.target.value)} placeholder="Bank name" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
        <input value={payerAccountNumber} onChange={e=>setPayerAccountNumber(e.target.value)} placeholder="Account number" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box'}}/>
      </div>

      <div style={{background:C.blueLight,borderRadius:'8px',padding:'10px 14px',marginBottom:'16px',fontSize:'11px',color:C.blue,lineHeight:1.5}}>
        {'\u25c7'} Manual entry for now. Once a contract is signed and written up, this form is designed to be pre-filled automatically from that document in a future update.
      </div>

      {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
      </>)}

      {step<4&&!canAdvanceStep(step)&&stepBlockedReasons(step).length>0&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',padding:'10px 12px',marginTop:'16px',fontSize:'11px',color:C.amber}}>
        <div style={{fontWeight:700,marginBottom:'4px'}}>Before you can continue:</div>
        <ul style={{margin:0,paddingLeft:'16px'}}>{stepBlockedReasons(step).map((r,i)=><li key={i}>{r}</li>)}</ul>
      </div>}
      <div style={{display:'flex',gap:'8px',marginTop:'12px'}}>
        {step>1&&<Btn style={{flex:1}} onClick={()=>setStep(s=>s-1)}>← Back</Btn>}
        {step<4&&<Btn variant="primary" style={{flex:1}} onClick={()=>setStep(s=>s+1)} disabled={!canAdvanceStep(step)}>Next: {NEW_POLICY_STEPS[step].label} →</Btn>}
        {step===4&&<Btn variant="primary" style={{flex:1}} onClick={handleSave} disabled={saving||lineItems.length===0||referralFeeExceedsCap||!healthDeclarationAck}>{saving?'Saving...':`Submit to underwriter (${lineItems.length} plan${lineItems.length>1?'s':''})`}</Btn>}
      </div>
    </PageWrap>
  )
}

// ── CLAIM INQUIRIES ───────────────────────────────────────────────────────
function ClaimInquiriesScreen({ agent, inquiries, onStatusChange }) {
  const [filter,setFilter]=useState('new')
  const displayed = filter==='all' ? inquiries : inquiries.filter(i=>i.status===filter)

  return (
    <PageWrap maxWidth={680}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'20px',textAlign:'center'}}>Claim Inquiries</h2>
      <div style={{background:C.greenXLight,border:`0.5px solid ${C.greenLight}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'20px',fontSize:'12px',color:C.textSub,lineHeight:1.6}}>
        Inquiries arrive here from Medsa's patient claim-prep tool, or can be logged manually if a patient reaches you by phone or external email.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        {[['new','New'],['in_progress','In progress'],['resolved','Resolved'],['all','All']].map(([k,l])=>(
          <div key={k} onClick={()=>setFilter(k)} style={{fontSize:'12px',padding:'7px 14px',borderRadius:'20px',cursor:'pointer',background:filter===k?C.green:C.card,color:filter===k?'#fff':C.textSub,fontWeight:500}}>{l}</div>
        ))}
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
        {displayed.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>No inquiries here.</div>}
        {displayed.map((inq,i)=>(
          <Card key={i} style={{padding:'14px 18px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{inq.patient_name}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{inq.source==='medsa_portal'?'Via Medsa portal':'External (email/phone)'} - {new Date(inq.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div>
              </div>
              <Badge text={inq.status.replace('_',' ')} type={inq.status==='new'?'due':inq.status==='resolved'?'ok':'waiting'}/>
            </div>
            {inq.notes&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>{inq.notes}</div>}
            <div style={{display:'flex',gap:'8px'}}>
              {inq.status!=='in_progress'&&<Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>onStatusChange(inq.id,'in_progress')}>Mark in progress</Btn>}
              {inq.status!=='resolved'&&<Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>onStatusChange(inq.id,'resolved')}>Mark resolved</Btn>}
            </div>
          </Card>
        ))}
      </div>
    </PageWrap>
  )
}

// ── RENEWALS ──────────────────────────────────────────────────────────────
// ── RENEW POLICY MODAL ────────────────────────────────────────────────────
function RenewPolicyModal({ policy, onClose, onRenewed }) {
  // Item 5, per your call: a plan can require underwriter review on
  // renewal (insurer-set in Plan Manager) - real-world renewal
  // underwriting varies the same way (a simple personal policy often
  // auto-renews; commercial/group/higher-risk contracts get a human
  // look), and Medsa's own granularity for that is the plan, not
  // anything finer it actually tracks. Reuses the same underwriter
  // queue/decide.js machinery as a new application, on separate
  // renewal_underwriter_* columns so a renewal decision never overwrites
  // the policy's original underwriting history.
  const needsUnderwriterReview = !!policy?.insurance_plans?.renewal_requires_underwriter_review
  const stage = !policy ? null
    : policy.status==='active' || policy.status==='lapsed' ? 'prep'
    : policy.status==='renewal_in_progress' && !policy.contract_ready_at ? 'checklist'
    : policy.status==='renewal_in_progress' && policy.contract_ready_at && !policy.renewal_terms_confirmed_at ? 'awaiting_signature'
    : policy.status==='renewal_in_progress' && needsUnderwriterReview && policy.renewal_underwriter_status==='declined' ? 'underwriter_declined'
    : policy.status==='renewal_in_progress' && needsUnderwriterReview && policy.renewal_underwriter_status!=='approved' ? 'awaiting_underwriter'
    : policy.status==='renewal_in_progress' && policy.renewal_terms_confirmed_at ? 'awaiting_insurer'
    : 'prep'

  const checklist = policy?.renewal_checklist || {}
  const [checks,setChecks]=useState({
    confirmContact: checklist.confirmContact||false,
    declareConditions: checklist.declareConditions||false,
    confirmBeneficiary: checklist.confirmBeneficiary||false,
    confirmBilling: checklist.confirmBilling||false,
  })
  const [newDate,setNewDate]=useState(() => {
    if (!policy?.renewal_date) return ''
    const d = new Date(policy.renewal_date)
    d.setFullYear(d.getFullYear()+1)
    return d.toISOString().slice(0,10)
  })
  const [newPremium,setNewPremium]=useState(policy?.premium||'')
  const [contractFile,setContractFile]=useState(null)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)

  if (!policy) return null

  const checklistItems = [
    {key:'confirmContact', label:'Confirmed contact details are current'},
    {key:'declareConditions', label:'Client has declared any new medical conditions'},
    {key:'confirmBeneficiary', label:'Beneficiary / dependent info confirmed'},
    {key:'confirmBilling', label:'Payment / billing details confirmed'},
  ]

  async function handleStartPrep() {
    setSaving(true)
    setError(null)
    const { error: updErr } = await supabase.from('agent_policies').update({
      status: 'renewal_in_progress',
      renewal_started_at: new Date().toISOString(),
      renewal_checklist: checks,
    }).eq('id', policy.id)
    setSaving(false)
    if (updErr) { setError(`Could not start renewal: ${updErr.message}`); return }
    onRenewed()
  }

  function toggleCheck(key) {
    const updated = {...checks, [key]: !checks[key]}
    setChecks(updated)
    supabase.from('agent_policies').update({ renewal_checklist: updated }).eq('id', policy.id)
  }

  async function handleUploadForSignature() {
    // Terms (date/premium) are locked in HERE now, at the same time as
    // the contract upload - per your call, the contract document and the
    // terms of record were two disconnected steps before (a contract
    // could go out for signature with no figures tied to it yet, then the
    // agent typed a date/premium separately afterward that was only ever
    // supposed to match what's actually in the file). Now what the patient
    // signs and what the system records as the real terms are locked
    // together, in one action, before it ever reaches the patient.
    if (!newDate || !newPremium) { setError('Set the new renewal date and premium before sending.'); return }
    if (!contractFile) { setError('Upload the new contract to send for signature.'); return }
    setSaving(true)
    setError(null)
    try {
      const filePath = `${policy.id}/${Date.now()}-${contractFile.name}`
      const { error: upErr } = await supabase.storage.from('policy-contracts').upload(filePath, contractFile)
      if (upErr) throw upErr
      const { error: updErr } = await supabase.from('agent_policies').update({
        contract_file_path: filePath,
        contract_uploaded_at: new Date().toISOString(),
        contract_ready_at: new Date().toISOString(),
        renewal_date: newDate,
        premium: parseFloat(newPremium) || policy.premium,
      }).eq('id', policy.id)
      if (updErr) throw updErr
      onRenewed()
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveTerms() {
    // This used to flip status to 'active' directly - an agent confirming
    // their own commission-earning renewal was the same conflict of
    // interest as the old confirm_payment.js. Now this just hands off to
    // the insurer's own back-office (pages/api/insurer/confirm_renewal.js)
    // - the only place a renewal actually goes active again. The terms
    // themselves (date/premium) are already locked in from
    // handleUploadForSignature above, before the patient ever signed -
    // nothing left to set here, just the send-to-insurer handoff. If the
    // plan requires underwriter review on renewal, that review happens
    // first - confirm_renewal.js itself also refuses until it's approved.
    setSaving(true)
    setError(null)
    const { error: updErr } = await supabase.from('agent_policies').update({
      renewal_terms_confirmed_at: new Date().toISOString(),
      ...(needsUnderwriterReview ? { renewal_underwriter_status: 'pending', renewal_underwriter_submitted_at: new Date().toISOString() } : {}),
    }).eq('id', policy.id)
    setSaving(false)
    if (updErr) { setError(`Could not save: ${updErr.message}`); return }
    onRenewed()
  }

  // A declined renewal isn't a dead end - the agent goes back to the
  // checklist stage with a fresh contract/terms, same starting point as
  // any renewal, rather than getting stuck unable to do anything once
  // declined.
  async function handleRestartAfterDecline() {
    setSaving(true)
    setError(null)
    const { error: updErr } = await supabase.from('agent_policies').update({
      contract_ready_at: null, contract_file_path: null, contract_uploaded_at: null, patient_signed_at: null,
      renewal_terms_confirmed_at: null, renewal_underwriter_status: null, renewal_underwriter_submitted_at: null,
      renewal_underwriter_decided_at: null, renewal_underwriter_decision_reason: null,
    }).eq('id', policy.id)
    setSaving(false)
    if (updErr) { setError(`Could not restart: ${updErr.message}`); return }
    onRenewed()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}} onClick={onClose}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'16px',width:'100%',maxWidth:440,padding:'24px',maxHeight:'85vh',overflowY:'auto'}}>
        <div style={{fontSize:'16px',fontWeight:700,marginBottom:'4px'}}>
          {stage==='prep'&&'Start renewal'}
          {stage==='checklist'&&'Lock terms & send contract for signature'}
          {stage==='awaiting_signature'&&'Send to insurer'}
          {stage==='awaiting_underwriter'&&'Awaiting underwriter review'}
          {stage==='underwriter_declined'&&'Underwriter declined this renewal'}
          {stage==='awaiting_insurer'&&'Awaiting insurer confirmation'}
        </div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'18px'}}>{policy.patient_name} - {policy.plan_name}</div>
        {policy.patient_requested_renewal_at&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'10px 12px',marginBottom:'16px',fontSize:'12px',color:C.green}}>Patient requested this renewal on {new Date(policy.patient_requested_renewal_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div>}

        {stage==='prep' && <>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>Starting this notifies the patient that you're working on their renewal. Work through this checklist with them, then come back to upload the new contract.</div>
          <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'20px'}}>
            {checklistItems.map(item=>(
              <div key={item.key} onClick={()=>setChecks({...checks,[item.key]:!checks[item.key]})} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:C.card,borderRadius:'8px',cursor:'pointer'}}>
                <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${checks[item.key]?C.green:C.border}`,background:checks[item.key]?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0}}>{checks[item.key]?'\u2713':''}</div>
                <span style={{fontSize:'12px'}}>{item.label}</span>
              </div>
            ))}
          </div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={onClose}>Cancel</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleStartPrep} disabled={saving}>{saving?'Starting...':'Start renewal process'}</Btn>
          </div>
        </>}

        {stage==='checklist' && <>
          <div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,textTransform:'uppercase',marginBottom:'8px'}}>Checklist</div>
          <div style={{display:'flex',flexDirection:'column',gap:'6px',marginBottom:'18px'}}>
            {checklistItems.map(item=>(
              <div key={item.key} onClick={()=>toggleCheck(item.key)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 10px',background:C.card,borderRadius:'8px',cursor:'pointer'}}>
                <div style={{width:16,height:16,borderRadius:'4px',border:`1.5px solid ${checks[item.key]?C.green:C.border}`,background:checks[item.key]?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'#fff',flexShrink:0}}>{checks[item.key]?'\u2713':''}</div>
                <span style={{fontSize:'12px'}}>{item.label}</span>
              </div>
            ))}
          </div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>Set the new terms and attach the matching contract together - what the patient signs should always be exactly what gets recorded. They'll see it's ready and be asked to review and sign.</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>New renewal date</div>
          <input value={newDate} onChange={e=>setNewDate(e.target.value)} type="date" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Premium (HK$/mo)</div>
          <input value={newPremium} onChange={e=>setNewPremium(e.target.value)} type="number" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box'}}/>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Upload new contract (reflecting the terms above)</div>
          <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e=>setContractFile(e.target.files[0])} style={{width:'100%',fontSize:'12px',marginBottom:'20px'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={onClose}>Close</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleUploadForSignature} disabled={saving}>{saving?'Sending...':'Lock terms & send for signature'}</Btn>
          </div>
        </>}

        {stage==='awaiting_signature' && <>
          <div style={{background:policy.patient_signed_at?C.greenXLight:C.amberLight,border:`0.5px solid ${policy.patient_signed_at?C.green:C.amber}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'18px',fontSize:'12px',color:policy.patient_signed_at?C.green:C.amber}}>
            {policy.patient_signed_at
              ? `\u2713 Patient reviewed and signed on ${new Date(policy.patient_signed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}`
              : '\u25c7 Contract sent - awaiting patient review and signature'}
          </div>
          {/* Read-only now - the terms were already locked in alongside
              the contract upload in the checklist stage above, so there's
              nothing left to edit here, only to confirm and send on. */}
          <div style={{background:C.card,borderRadius:'8px',padding:'12px 14px',marginBottom:'18px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'2px'}}>Locked renewal terms</div>
            <div style={{fontSize:'13px',fontWeight:600}}>HK${policy.premium}/mo from {policy.renewal_date?new Date(policy.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}</div>
          </div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={onClose}>Close</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleSaveTerms} disabled={saving||!policy.patient_signed_at}>{saving?'Sending...':needsUnderwriterReview?'Send for underwriter review':'Send to insurer'}</Btn>
          </div>
        </>}

        {stage==='awaiting_underwriter' && <>
          <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'18px',fontSize:'12px',color:C.amber,lineHeight:1.5}}>
            {'\u25c7'} This plan requires underwriter review on renewal - {policy.patient_name}'s renewal at HK${policy.premium}/mo from {policy.renewal_date?new Date(policy.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} is waiting on that decision before it goes to the insurer for payment confirmation. No action needed from you yet.
          </div>
          <Btn style={{width:'100%'}} onClick={onClose}>Close</Btn>
        </>}

        {stage==='underwriter_declined' && <>
          <div style={{background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'18px',fontSize:'12px',color:C.red,lineHeight:1.5}}>
            {'\u2715'} Not approved: {policy.renewal_underwriter_decision_reason||'No reason given.'}
          </div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={onClose}>Close</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleRestartAfterDecline} disabled={saving}>{saving?'Restarting...':'Start over with new terms'}</Btn>
          </div>
        </>}

        {stage==='awaiting_insurer' && <>
          <div style={{background:C.navyLight,border:`0.5px solid ${C.navy}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'18px',fontSize:'12px',color:C.navy,lineHeight:1.5}}>
            {'\u2713'} Terms sent - {policy.patient_name} renews at HK${policy.premium}/mo from {policy.renewal_date?new Date(policy.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}. Waiting on the insurer to confirm the renewal premium was received - this will flip to Active on its own once they do. No action needed from you.
          </div>
          <Btn style={{width:'100%'}} onClick={onClose}>Close</Btn>
        </>}
      </div>
    </div>
  )
}

// New plan inquiries (someone shopping for a policy, not an existing
// policyholder) - first-come-first-served claiming, then a direct
// message thread with the applicant once claimed. If the patient asks
// to switch agents, the inquiry is simply released back into the
// unclaimed pool for the next agent to claim, rather than routing
// through Medsa Admin.
// Real bug found live-testing: a patient's attachment never showed here
// at all - PatientInquiryThread (PatientApp.jsx) sends it as a reference
// to a medical_record_attachments row (attachment_record_id), a private
// bucket needing a fresh signed URL each time, while this screen only
// ever checked attachment_url (the old-style public link an agent's own
// upload uses). Same resolve-on-click pattern as the patient side.
function InquiryMessageAttachment({ m }) {
  const [opening,setOpening]=useState(false)
  async function openLinkedRecord() {
    setOpening(true)
    const { data: rec } = await supabase.from('medical_record_attachments').select('file_url').eq('id', m.attachment_record_id).maybeSingle()
    if (rec?.file_url) {
      const { data, error } = await supabase.storage.from('patient-uploaded-records').createSignedUrl(rec.file_url, 300)
      if (!error && data?.signedUrl) window.open(data.signedUrl, '_blank')
    }
    setOpening(false)
  }
  if (m.attachment_record_id) {
    return <span onClick={openLinkedRecord} style={{fontSize:'12px',color:C.green,cursor:'pointer'}}>{'📎'} {opening?'Opening…':(m.attachment_name||'Attachment')}</span>
  }
  if (m.attachment_url) {
    return <a href={m.attachment_url} target="_blank" rel="noreferrer" style={{fontSize:'12px',color:C.green}}>{'📎'} {m.attachment_name||'Attachment'}</a>
  }
  return null
}

function InquiryMessageThread({ inquiry, agentName }) {
  const [messages,setMessages]=useState([])
  const [loading,setLoading]=useState(true)
  const [body,setBody]=useState('')
  const [sending,setSending]=useState(false)
  const [attachment,setAttachment]=useState(null)
  const [uploading,setUploading]=useState(false)
  const [uploadError,setUploadError]=useState(null)

  async function load() {
    const { data } = await supabase.from('inquiry_messages').select('*').eq('inquiry_id', inquiry.id).order('created_at',{ascending:true})
    setMessages(data||[])
    setLoading(false)
    // Expanding the card is what "reading" the thread means here - clears
    // the unread badge on the claimed-inquiries list the moment the agent
    // actually opens the conversation.
    const unreadIds = (data||[]).filter(m=>!m.read_by_agent).map(m=>m.id)
    if (unreadIds.length>0) await supabase.from('inquiry_messages').update({ read_by_agent: true }).in('id', unreadIds)
  }
  useEffect(() => { load() }, [inquiry.id])

  async function handleFile(file) {
    setUploading(true)
    setUploadError(null)
    const path = `${inquiry.id}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('inquiry-attachments').upload(path, file)
    if (error) { setUploadError(error.message); setUploading(false); return }
    const { data } = supabase.storage.from('inquiry-attachments').getPublicUrl(path)
    setAttachment({ url: data.publicUrl, name: file.name })
    setUploading(false)
  }

  async function handleSend() {
    if (!body.trim() && !attachment) return
    setSending(true)
    await supabase.from('inquiry_messages').insert({
      inquiry_id: inquiry.id, sender_type: 'agent', sender_name: agentName,
      body: body.trim()||null, attachment_url: attachment?.url||null, attachment_name: attachment?.name||null,
      read_by_agent: true, read_by_patient: false,
    })
    // Real response-time signal for round-robin's own responsiveness
    // weighting (lib/agentAssignment.js) - stamped only the FIRST time an
    // agent actually replies on this inquiry (the .is() guard below is a
    // no-op on every message after the first), measuring claimed_at to
    // actually responding, not claimed_at to converting/closing it.
    await supabase.from('plan_inquiries').update({ responded_at: new Date().toISOString() }).eq('id', inquiry.id).is('responded_at', null)
    setBody(''); setAttachment(null); setSending(false)
    load()
  }

  return (
    <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.border}`,paddingTop:'10px'}}>
      {loading&&<div style={{fontSize:'12px',color:C.textMuted}}>Loading messages…</div>}
      {!loading&&messages.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>No messages yet - say hello.</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'10px',maxHeight:260,overflowY:'auto'}}>
        {messages.map(m=>(
          <div key={m.id} style={{alignSelf:m.sender_type==='agent'?'flex-end':'flex-start',maxWidth:'80%',background:m.sender_type==='agent'?C.greenLight:C.card,borderRadius:'8px',padding:'8px 10px'}}>
            <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'2px'}}>{m.sender_name||(m.sender_type==='agent'?'You':'Patient')} · {new Date(m.created_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
            {m.body&&<div style={{fontSize:'13px'}}>{m.body}</div>}
            <InquiryMessageAttachment m={m}/>
          </div>
        ))}
      </div>
      <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="Message the applicant, propose a meeting time, ..." rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'13px',boxSizing:'border-box',marginBottom:'6px',fontFamily:'inherit'}}/>
      <div style={{display:'flex',gap:'6px',alignItems:'center'}}>
        <label style={{fontSize:'11px',color:C.textSub,cursor:'pointer',padding:'8px 10px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}>
          {uploading?'Uploading…':(attachment?`✓ ${attachment.name}`:'Attach file')}
          <input type="file" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleFile(e.target.files[0])}/>
        </label>
        <Btn variant="primary" style={{flex:1}} onClick={handleSend} disabled={sending||uploading}>{sending?'Sending…':'Send'}</Btn>
      </div>
      {uploadError&&<div style={{fontSize:'11px',color:C.red,marginTop:'6px'}}>Attachment failed: {uploadError}</div>}
    </div>
  )
}

function PlanInquiriesScreen({ agent, onConvert }) {
  const [unclaimed,setUnclaimed]=useState([])
  const [mine,setMine]=useState([])
  const [convertedInquiryIds,setConvertedInquiryIds]=useState(new Map())
  // plan_id -> [team_id, ...] authorized to sell it. A plan with no entry
  // here has no team gating at all - the old flat claim race still
  // applies unchanged. A plan that DOES have team authorizations can only
  // be won by a member of one of those teams, via team-confirm below.
  const [loading,setLoading]=useState(true)
  const [claimingId,setClaimingId]=useState(null)
  const [claimNotice,setClaimNotice]=useState(null)
  const [expandedId,setExpandedId]=useState(null)
  // inquiry_id -> { count, preview } for messages the agent hasn't opened
  // yet - real gap found live-testing: the message thread already existed
  // (InquiryMessageThread below) but nothing on the collapsed card ever
  // hinted it had anything in it, so an agent had no reason to click to
  // expand a card that otherwise just repeats the same summary they
  // already saw when they claimed it.
  const [unreadByInquiry,setUnreadByInquiry]=useState({})

  async function load() {
    setLoading(true)
    // Real gap found live-testing: this used to show every unclaimed
    // inquiry across every insurer to every agent, regardless of who
    // they actually work for - a Bupa agent could see an AIA applicant's
    // real name/HKID/DOB/phone/email. Scope to insurers this agent can
    // actually work with: their one employer if captive, or whichever
    // insurers they're actively appointed to if independent.
    let myCompanyNames = []
    if (agent.agent_type === 'captive') {
      myCompanyNames = agent.institutions?.name ? [agent.institutions.name] : []
    } else {
      const { data: appts } = await supabase.from('agent_institution_appointments')
        .select('institutions(name)').eq('agent_id', agent.id).eq('status','active')
      myCompanyNames = [...new Set((appts||[]).map(a=>a.institutions?.name).filter(Boolean))]
    }
    // An 'auto' inquiry already got its answer instantly on the patient's
    // own screen - it was never meant to sit in a claim queue for an
    // agent to work, so it's excluded here rather than showing up as a
    // dead lead nobody needs to act on.
    // 30-day cutoff, per your call: this bucket is already labeled as the
    // rare exception (nothing eligible gets left unclaimed under normal
    // round-robin), so an old row sitting here forever is stale clutter,
    // not a real lead still worth claiming - same 30-day window the
    // declaration itself is valid for (match_plan_suitability.js), so an
    // inquiry this old couldn't be converted on its original declaration
    // anyway without a fresh one.
    const unclaimedCutoff = new Date(Date.now() - 30*24*60*60*1000).toISOString()
    const { data: unclaimedRows } = myCompanyNames.length===0 ? { data: [] } : await supabase.from('plan_inquiries').select('*, insurance_plans!inner(plan_name, company_name)')
      .is('claimed_by_agent_id', null).or('mode.is.null,mode.neq.auto').in('insurance_plans.company_name', myCompanyNames).gte('created_at', unclaimedCutoff).order('created_at',{ascending:false})
    const { data: mineRows } = await supabase.from('plan_inquiries').select('*, insurance_plans(plan_name, company_name)')
      .eq('claimed_by_agent_id', agent.id).order('claimed_at',{ascending:false})
    setMine(mineRows||[])

    // Unread-by-agent messages across claimed inquiries - grouped
    // client-side (Supabase JS has no GROUP BY) since a single agent's
    // claimed list is never large enough for this to matter.
    const claimedIds = (mineRows||[]).map(i=>i.id)
    if (claimedIds.length>0) {
      const { data: unreadMsgs } = await supabase.from('inquiry_messages').select('inquiry_id, body, attachment_name, sender_type, sender_name, created_at')
        .in('inquiry_id', claimedIds).eq('read_by_agent', false).order('created_at',{ascending:true})
      const byInquiry = {}
      for (const m of (unreadMsgs||[])) {
        if (!byInquiry[m.inquiry_id]) byInquiry[m.inquiry_id] = { count: 0, preview: null }
        byInquiry[m.inquiry_id].count += 1
        byInquiry[m.inquiry_id].preview = m.body || (m.attachment_name ? `📎 ${m.attachment_name}` : '')
      }
      setUnreadByInquiry(byInquiry)
    } else {
      setUnreadByInquiry({})
    }
    // Which claimed inquiries already converted to a real policy - so
    // "Convert to policy" only ever shows once, not every visit. Real gap
    // found live-testing: the card only ever showed a static "Converted
    // to policy" badge forever after, even once the underwriter actually
    // approved or declined it - decide.js posts that outcome into the
    // message thread, but nothing on the collapsed card itself reflected
    // it, so you'd have to open the thread just to find out what happened.
    const { data: convertedRows } = await supabase.from('agent_policies').select('inquiry_id, status, underwriter_status, underwriter_decision_reason').eq('agent_id', agent.id).not('inquiry_id', 'is', null)
    setConvertedInquiryIds(new Map((convertedRows||[]).map(r=>[r.inquiry_id, r])))

    setUnclaimed(unclaimedRows||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [agent.id])

  // Atomic first-come-first-served claim - the .is('claimed_by_agent_id', null)
  // filter means this UPDATE only affects the row if nobody has claimed
  // it yet. If another agent's claim beat this one, the row simply
  // doesn't match anymore and .select() comes back empty - that's how
  // we know to tell this agent they lost the race, instead of two
  // agents both believing they got the same lead.
  async function handleClaim(inquiry) {
    setClaimingId(inquiry.id)
    setClaimNotice(null)
    const { data } = await supabase.from('plan_inquiries')
      .update({ claimed_by_agent_id: agent.id, claimed_at: new Date().toISOString() })
      .eq('id', inquiry.id).is('claimed_by_agent_id', null).select()
    if (!data || data.length === 0) {
      setClaimNotice('Someone else claimed this inquiry first.')
    }
    setClaimingId(null)
    load()
  }

  // Lets an agent hand an inquiry off instead of sitting on it - same
  // next-in-rotation pick the stale-inquiry cron uses
  // (lib/agentAssignment.js, reassign_stale_plan_inquiries.js), just
  // triggered by the agent themselves instead of a response-due timeout.
  // If nobody else is eligible, the inquiry is unclaimed entirely rather
  // than staying assigned to an agent who just said they don't want it.
  async function handleDeclineInquiry(inquiry) {
    setClaimingId(inquiry.id)
    setClaimNotice(null)
    const companyName = inquiry.insurance_plans?.company_name
    const triedAgentIds = [...(inquiry.reassigned_agent_ids || []), inquiry.claimed_by_agent_id]
    const newAgent = companyName ? await assignInquiryToNextAgent(supabase, {
      inquiryId: inquiry.id, companyName, excludeAgentIds: triedAgentIds,
    }) : null
    if (newAgent) {
      await supabase.from('plan_inquiries').update({ reassigned_agent_ids: triedAgentIds }).eq('id', inquiry.id)
      setClaimNotice(`Declined - reassigned to ${newAgent.full_name || newAgent.email}.`)
    } else {
      await supabase.from('plan_inquiries').update({
        claimed_by_agent_id: null, claimed_at: null, response_due_at: null, reassigned_agent_ids: triedAgentIds,
      }).eq('id', inquiry.id)
      setClaimNotice('Declined - no other eligible agent right now, inquiry unassigned.')
    }
    setClaimingId(null)
    load()
  }

  const isFullyDone = i => {
    const converted = convertedInquiryIds.get(i.id)
    if (!converted) return false
    return converted.underwriter_status==='declined' || (converted.underwriter_status==='approved' && converted.status==='active')
  }
  // Real gap found live-testing: the previous hide-behind-a-toggle
  // version was confusing on its own terms (the toggle itself only
  // showed up once something was hidden, which read as broken when
  // there was nothing to show yet) - simpler now: nothing is ever
  // hidden, a done inquiry just sorts to the bottom so what still needs
  // attention surfaces first without anything disappearing.
  const visibleMine = [...mine].sort((a,b) => (isFullyDone(a)?1:0) - (isFullyDone(b)?1:0))

  return (
    <PageWrap>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'16px'}}>
        <div style={{fontSize:'20px',fontWeight:700}}>New Plan Inquiries</div>
        <div onClick={load} style={{fontSize:'12px',color:C.blue,cursor:'pointer'}}>↻ Refresh</div>
      </div>
      {claimNotice&&<div style={{background:C.amberLight,color:C.amber,borderRadius:'8px',padding:'10px 14px',marginBottom:'14px',fontSize:'12px'}}>{claimNotice}</div>}

      {/* Real gap found live-testing: round-robin now pushes every new
          inquiry straight to a specific agent's own "Your claimed
          inquiries" below, the moment it's created - nothing sits here
          to be raced for any more, except the rare leftover from before
          that shipped, or a company with no eligible agent at all. Kept
          (not removed) as a manual fallback for exactly that case, but
          relabelled so it reads as the exception, not the normal flow. */}
      <SecLabel>Unclaimed (should normally be empty)</SecLabel>
      <div style={{fontSize:'11px',color:C.textMuted,marginTop:'-8px',marginBottom:'12px',lineHeight:1.5}}>Every new inquiry is handed straight to one specific agent automatically - it shows up under "Your claimed inquiries" below for them right away, nobody has to grab it from here. This list is only ever non-empty in two cases: an old inquiry from before that automatic hand-off existed, or an insurer with no agent on file to assign to at all.</div>
      {loading&&<div style={{fontSize:'12px',color:C.textMuted}}>Loading…</div>}
      {!loading&&unclaimed.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px'}}>No unclaimed inquiries you're eligible to work right now.</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'10px',marginBottom:'24px'}}>
        {unclaimed.map(i=>(
          <Card key={i.id} style={{padding:'14px 16px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',flexWrap:'wrap',gap:'8px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{i.applicant_full_name||'Unnamed applicant'}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{i.insurance_plans?.plan_name} - {i.insurance_plans?.company_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{new Date(i.created_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
                {i.is_switch_request&&<div style={{marginTop:'4px'}}><Badge text="⇄ Plan switch request" type="due"/></div>}
              </div>
              <Btn onClick={()=>handleClaim(i)} disabled={claimingId===i.id} style={{fontSize:'12px'}}>{claimingId===i.id?'Claiming…':'Claim for myself'}</Btn>
            </div>
          </Card>
        ))}
      </div>

      <SecLabel>Your claimed inquiries</SecLabel>
      {!loading&&mine.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>None claimed yet.</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
        {visibleMine.map(i=>{
          const converted = convertedInquiryIds.get(i.id)
          return (
          <Card key={i.id} style={{padding:'14px 16px',opacity:isFullyDone(i)?0.65:1}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{i.applicant_full_name||'Unnamed applicant'}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{i.insurance_plans?.plan_name} - {i.insurance_plans?.company_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{i.applicant_phone||''} {i.applicant_email||''}</div>
                {/* Real gap: the declaration's own 30-day validity
                    (declaration_expires_at, match_plan_suitability.js) had
                    nowhere to show on this card - an agent working a stale
                    lead had no way to know without opening the plan's own
                    declaration flow themselves. */}
                {i.declaration_expires_at&&<div style={{fontSize:'10px',color:new Date(i.declaration_expires_at)<new Date()?C.red:C.textMuted,marginTop:'2px'}}>{new Date(i.declaration_expires_at)<new Date()?'Declaration expired':'Declaration valid until'} {new Date(i.declaration_expires_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>}
                {!converted&&(()=>{
                  const countdown = formatReassignCountdown(i.response_due_at)
                  return countdown&&<div style={{marginTop:'6px'}}><Badge text={countdown.text} type={countdown.urgent?'full':'due'}/></div>
                })()}
              </div>
              <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:'6px'}}>
                {i.is_switch_request&&<Badge text="⇄ Plan switch request" type="due"/>}
                {i.switch_requested_at&&<Badge text="Switch requested earlier" type="due"/>}
                {converted&&<Badge text={converted.underwriter_status==='approved'?'✓ Underwriter approved':converted.underwriter_status==='declined'?'✕ Underwriter declined':'Awaiting underwriter'} type={converted.underwriter_status==='approved'?'ok':converted.underwriter_status==='declined'?'full':'waiting'}/>}
                <div style={{display:'flex',gap:'6px'}}>
                  {!converted&&<>
                    <Btn style={{fontSize:'11px',padding:'6px 10px'}} disabled={claimingId===i.id} onClick={()=>handleDeclineInquiry(i)}>Decline</Btn>
                    <Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>onConvert?.(i)}>Convert to policy</Btn>
                  </>}
                  {/* Real gap: the whole card used to be the only way to
                      open the thread (tap anywhere to toggle) - confusing,
                      since nothing marked it as clickable. A plain, always-
                      visible Message button replaces that - unread count
                      shown right on it, no hidden behavior to discover. */}
                  <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>setExpandedId(expandedId===i.id?null:i.id)}>
                    ✉ Message{unreadByInquiry[i.id]?.count>0?` (${unreadByInquiry[i.id].count})`:''}
                  </Btn>
                </div>
              </div>
            </div>
            {converted?.underwriter_status==='declined'&&converted.underwriter_decision_reason&&
              <div style={{marginTop:'8px',background:C.redLight,borderRadius:'8px',padding:'8px 10px',fontSize:'11px',color:C.red}}>{converted.underwriter_decision_reason}</div>}
            {/* Pre-computed suitability read (lib/planSuitabilityMatch.js),
                run the moment the patient submitted this inquiry - lower
                agent workload was the whole point: this isn't a blank
                lead, it's already checked against the plan's own terms.
                Redacted by design (aq2-04/aq2-11): verdict + a generic
                flag_category only, on every screen an agent can reach -
                raw declared_conditions and any visit-history detail never
                render here, no matter how the card is expanded. Full
                detail is underwriter-only, see /underwriter-portal. */}
            {i.suitability_verdict&&<div style={{marginTop:'8px',padding:'8px 10px',borderRadius:'8px',fontSize:'11px',lineHeight:1.5,background:i.suitability_verdict==='flagged'?C.amberLight:i.suitability_verdict==='declined'?C.redLight:C.greenXLight,color:C.textSub}}>
              <span style={{fontWeight:600,color:i.suitability_verdict==='flagged'?C.amber:i.suitability_verdict==='declined'?C.red:C.green}}>
                {i.suitability_verdict==='approved'&&'✓ Pre-checked: suitable'}
                {i.suitability_verdict==='flagged'&&'⚠ With the underwriter'}
                {i.suitability_verdict==='declined'&&'✕ Declined'}
              </span>
              {i.quoted_premium_hkd!=null&&i.suitability_verdict!=='declined'&&<span> · Est. HK${i.quoted_premium_hkd}/mo</span>}
              {i.suitability_verdict==='flagged'&&i.flag_category&&<div style={{marginTop:'2px'}}>Reason category: {i.flag_category}</div>}
              {i.suitability_verdict==='declined'&&<div style={{marginTop:'2px'}}>Doesn't work for this patient - consider another plan from your basket.</div>}
            </div>}
            {/* Real gap found live-testing: a collapsed card gave no sign
                a message or attachment was even waiting. This preview is
                a second way into the conversation (the Message button
                above is the primary, always-visible one) - tapping it
                opens the thread the same way. */}
            {expandedId!==i.id&&unreadByInquiry[i.id]&&<div onClick={()=>setExpandedId(i.id)} style={{marginTop:'8px',background:C.redLight,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',color:C.text,cursor:'pointer',display:'flex',justifyContent:'space-between',gap:'8px'}}>
              <span style={{overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>✉ {unreadByInquiry[i.id].preview || 'New message'}</span>
              <span style={{color:C.red,fontWeight:600,flexShrink:0}}>View ›</span>
            </div>}
            {/* Collected on the "Talk to an agent" contact-prefs step
                (modeled on AIA's own contact-us form) - only set for
                agent-mode inquiries submitted after that shipped, so
                older rows just show nothing here. */}
            {expandedId===i.id&&i.preferred_contact_method&&<div style={{marginTop:'8px',background:C.beige,borderRadius:'8px',padding:'10px 12px',fontSize:'11.5px',color:C.textSub,lineHeight:1.6}}>
              <div style={{fontWeight:600,color:C.text,marginBottom:'2px'}}>How they'd like to be contacted</div>
              Via {i.preferred_contact_method}, in {i.preferred_language}{i.preferred_contact_date?`, on ${new Date(i.preferred_contact_date).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}`:''}{i.preferred_contact_time&&i.preferred_contact_time!=='anytime'?` (${i.preferred_contact_time.toUpperCase()})`:' (anytime)'}.
              {i.has_existing_policy&&<div style={{marginTop:'2px'}}>Already holds an individual policy with this insurer.</div>}
              {i.inquiry_message&&<div style={{marginTop:'6px',fontStyle:'italic'}}>&ldquo;{i.inquiry_message}&rdquo;</div>}
            </div>}
            {expandedId===i.id&&<InquiryMessageThread inquiry={i} agentName={agent.name}/>}
          </Card>
        )})}
      </div>
    </PageWrap>
  )
}

function RenewalsScreen({ agent, policies, onRenewed }) {
  const [renewingPolicy,setRenewingPolicy]=useState(null)
  // Lapsed is terminal now, per your call - once it's actually lapsed
  // (30+ days past renewal_date with nothing confirmed, see
  // policy_renewal_lifecycle.js), it can no longer be renewed at all, only
  // written fresh as a new application. Kept in its own group below, never
  // mixed into Overdue (which is only for a policy that can STILL be
  // renewed).
  const lapsedList = policies.filter(p=>p.status==='lapsed' && p.renewal_date).map(p=>({...p, d:daysUntil(p.renewal_date)})).sort((a,b)=>a.d-b.d)
  const withRenewal = policies.filter(p=>p.renewal_date && p.status!=='lapsed').map(p=>({...p, d:daysUntil(p.renewal_date)})).sort((a,b)=>a.d-b.d)
  const overdue = withRenewal.filter(p=>p.d<0)
  const soon = withRenewal.filter(p=>p.d>=0&&p.d<=30)
  const later = withRenewal.filter(p=>p.d>30)

  function Group({ title, items, color }) {
    if (items.length===0) return null
    return (
      <>
        <SecLabel>{title}</SecLabel>
        <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'20px'}}>
          {items.map((p,i)=>(
            <Card key={i} style={{padding:'12px 16px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:p.patient_requested_renewal_at?'8px':'0'}}>
                <div>
                  <div style={{fontSize:'13px',fontWeight:500}}>{p.patient_name}</div>
                  <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_name}{agent.agent_type==='independent'&&p.institutions?.name?` - ${p.institutions.name}`:''}</div>
                </div>
                <div style={{textAlign:'right'}}>
                  <div style={{fontSize:'12px',fontWeight:600,color}}>{p.d<0?`${Math.abs(p.d)}d overdue`:`${p.d}d left`}</div>
                  <div style={{fontSize:'11px',color:C.textMuted}}>{new Date(p.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>
                </div>
              </div>
              {/* Agent-only - per your call, the patient side never sees
                  this framing ("still have time") since it'd just invite
                  waiting. Agent needs to know the real deadline, though:
                  once this lapses it's not renewable at all any more. */}
              {p.d<0&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{30+p.d<=0?'Lapses any day now':`${30+p.d}d left before this lapses for good`}</div>}
              {p.status==='renewal_in_progress'&&!p.contract_ready_at&&<Badge text="Renewal in progress" type="waiting"/>}
              {p.status==='renewal_in_progress'&&p.contract_ready_at&&!p.patient_signed_at&&!p.renewal_terms_confirmed_at&&<Badge text="Awaiting signature" type="due"/>}
              {p.status==='renewal_in_progress'&&p.patient_signed_at&&!p.renewal_terms_confirmed_at&&<Badge text="Signed - ready to send" type="ok"/>}
              {p.status==='renewal_in_progress'&&p.renewal_terms_confirmed_at&&p.insurance_plans?.renewal_requires_underwriter_review&&p.renewal_underwriter_status==='declined'&&<Badge text="Underwriter declined" type="full"/>}
              {p.status==='renewal_in_progress'&&p.renewal_terms_confirmed_at&&p.insurance_plans?.renewal_requires_underwriter_review&&p.renewal_underwriter_status!=='approved'&&p.renewal_underwriter_status!=='declined'&&<Badge text="Awaiting underwriter" type="waiting"/>}
              {p.status==='renewal_in_progress'&&p.renewal_terms_confirmed_at&&(!p.insurance_plans?.renewal_requires_underwriter_review||p.renewal_underwriter_status==='approved')&&<Badge text="Awaiting insurer" type="waiting"/>}
              {p.patient_requested_renewal_at&&<Badge text="Patient requested renewal" type="due"/>}
              <div style={{marginTop:'10px'}}>
                <Btn variant="primary" style={{width:'100%',fontSize:'12px'}} onClick={()=>setRenewingPolicy(p)}>
                  {p.status!=='renewal_in_progress' ? 'Start renewal'
                    : p.renewal_terms_confirmed_at&&p.insurance_plans?.renewal_requires_underwriter_review&&p.renewal_underwriter_status==='declined' ? 'View decision'
                    : p.renewal_terms_confirmed_at ? 'View status'
                    : p.contract_ready_at ? (p.patient_signed_at&&p.insurance_plans?.renewal_requires_underwriter_review ? 'Send for underwriter review' : p.patient_signed_at ? 'Send to insurer' : 'View status')
                    : 'Lock terms & send for signature'}
                </Btn>
              </div>
            </Card>
          ))}
        </div>
      </>
    )
  }

  return (
    <PageWrap maxWidth={680}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'20px',textAlign:'center'}}>Renewal Alerts</h2>
      <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'20px',fontSize:'12px',color:C.amber,lineHeight:1.6}}>
        Patients see the same renewal countdown on their side of Medsa, and can flag that they'd like it renewed - you'll see that flag here.
      </div>
      <Group title="Overdue" items={overdue} color={C.red}/>
      <Group title="Due within 30 days" items={soon} color={C.amber}/>
      <Group title="Later" items={later} color={C.textSub}/>
      {lapsedList.length>0&&<>
        <SecLabel>Lapsed - can no longer be renewed</SecLabel>
        <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'20px'}}>
          {lapsedList.map((p,i)=>(
            <Card key={i} style={{padding:'12px 16px'}}>
              <div style={{fontSize:'13px',fontWeight:500}}>{p.patient_name}</div>
              <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>{p.plan_name}{agent.agent_type==='independent'&&p.institutions?.name?` - ${p.institutions.name}`:''}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>Lapsed {p.lapsed_at?new Date(p.lapsed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} - more than 30 days past its renewal date. This can't be renewed any more; write it as a new application if the patient still wants cover.</div>
            </Card>
          ))}
        </div>
      </>}
      {withRenewal.length===0&&lapsedList.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>No policies with renewal dates yet.</div>}
      <RenewPolicyModal policy={renewingPolicy} onClose={()=>setRenewingPolicy(null)} onRenewed={()=>{setRenewingPolicy(null);onRenewed()}}/>
    </PageWrap>
  )
}

// ── TEAM LEAD SCREEN ─────────────────────────────────────────────────────
// ARCHIVED (BeeFintech pivot): was reachable by whoever
// insurance_teams.team_lead_agent_id pointed at, as an extra nav item on
// this same portal. Medsa doesn't organise its own agent teams under the
// BeeFintech model - a BeeFintech-style vendor already has its own
// agent/broker hierarchy, and duplicating it isn't the product (same
// reasoning as InsuranceApp's own Teams & Agents archival - see that
// file's header comment). Shelved from the nav below (navItems, and the
// screen==='team' render branch); left defined/untouched here (frozen,
// not deleted) in case a real reason to organise agents under Medsa
// itself ever comes up.
function TeamLeadScreen({ agent, team }) {
  const [members,setMembers]=useState([])
  const [plans,setPlans]=useState([])
  const [authorizedPlanIds,setAuthorizedPlanIds]=useState(new Set())
  const [pendingAssignments,setPendingAssignments]=useState([])
  const [transferRequests,setTransferRequests]=useState([])
  const [transferPicks,setTransferPicks]=useState({})
  const [loading,setLoading]=useState(true)
  const [showAddMember,setShowAddMember]=useState(false)
  const [memberForm,setMemberForm]=useState({ fullName:'', email:'', phone:'', licenseNumber:'' })
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)
  const [assigningId,setAssigningId]=useState(null)

  async function load() {
    setLoading(true)
    const { data: appts } = await supabase.from('agent_institution_appointments')
      .select('agent_id, agents(id, full_name, email, medsa_id)').eq('team_id', team.id).eq('status','active')
    setMembers((appts||[]).map(a=>a.agents).filter(Boolean))
    const { data: planRows } = await supabase.from('insurance_plans').select('id, plan_name').eq('company_name', agent.institutions?.name||'').eq('status','active').eq('self_serve_only',false)
    // Same dedupe as the insurer-side Teams screen (InsuranceApp.jsx) -
    // this is a separate, parallel implementation of the same "Plans
    // this team is authorized to sell" screen for the team-lead view,
    // and hit the exact same leftover-duplicate-seed-row bug independently.
    const dedupedPlans = Array.from(new Map((planRows||[]).map(p=>[p.plan_name, p])).values())
    setPlans(dedupedPlans)
    const { data: auths } = await supabase.from('team_plan_authorizations').select('plan_id').eq('team_id', team.id)
    setAuthorizedPlanIds(new Set((auths||[]).map(a=>a.plan_id)))
    // Inquiries this team won but that need a human to hand them to one
    // member - only ever non-empty when the team's assignment_mode is
    // 'manual'.
    const { data: pending } = await supabase.from('plan_inquiries')
      .select('*, insurance_plans(plan_name)').eq('team_confirmed_by_team_id', team.id).is('claimed_by_agent_id', null)
    setPendingAssignments(pending||[])
    const { data: transfers } = await supabase.from('agent_client_transfer_requests')
      .select('*, agent_policies(patient_name, plan_name), from:from_agent_id(full_name), to:to_agent_id(full_name)')
      .eq('team_id', team.id).eq('status','pending')
    setTransferRequests(transfers||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [team.id])

  const [savedNotice,setSavedNotice]=useState(null)
  async function toggleAuthorization(planId, planName) {
    if (authorizedPlanIds.has(planId)) {
      await supabase.from('team_plan_authorizations').delete().eq('team_id', team.id).eq('plan_id', planId)
      setSavedNotice(`✓ Saved - ${planName} no longer authorized`)
    } else {
      await supabase.from('team_plan_authorizations').insert({ team_id: team.id, plan_id: planId })
      setSavedNotice(`✓ Saved - ${planName} authorized`)
    }
    load()
    setTimeout(() => setSavedNotice(null), 2500)
  }

  async function setAssignmentMode(mode) {
    await supabase.from('insurance_teams').update({ assignment_mode: mode }).eq('id', team.id)
    load()
  }

  async function assignInquiry(inquiryId, toAgentId) {
    setAssigningId(inquiryId)
    await supabase.from('plan_inquiries').update({ claimed_by_agent_id: toAgentId, claimed_at: new Date().toISOString() }).eq('id', inquiryId)
    setAssigningId(null)
    load()
  }

  // Real bug found here: a request left "Any teammate" (to_agent_id null,
  // meaning "team lead, you pick") approved with status='approved' but
  // never actually reassigned the policy - the guard below only ever ran
  // for a request that already named someone. Approving looked like it
  // worked (the card disappeared) while silently doing nothing to
  // agent_policies.agent_id. Now requires picking someone at approval
  // time when the request didn't already name one.
  async function decideTransfer(reqRow, approve, pickedAgentId) {
    const targetAgentId = reqRow.to_agent_id || pickedAgentId || null
    if (approve && !targetAgentId) return
    await supabase.from('agent_client_transfer_requests').update({
      status: approve?'approved':'rejected', decided_at: new Date().toISOString(), decided_by_agent_id: agent.id,
    }).eq('id', reqRow.id)
    if (approve && targetAgentId) {
      await supabase.from('agent_policies').update({ agent_id: targetAgentId }).eq('id', reqRow.policy_id)
    }
    load()
  }

  async function handleAddMember() {
    if (!memberForm.email.trim()) return
    setSaving(true); setNotice(null)
    try {
      const res = await fetch('/api/agent/onboard', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...memberForm, agentType:'captive', institutionId: agent.institution_id, teamId: team.id }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setNotice(data.message||'Could not add member.'); setSaving(false); return }
      setNotice(data.isNew ? `Added - temp password ${data.emailSent?'emailed':data.tempPassword}.` : 'Existing agent appointed to this team.')
      setMemberForm({ fullName:'', email:'', phone:'', licenseNumber:'' })
      setShowAddMember(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <PageWrap maxWidth={720}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'6px',textAlign:'center'}}>{team.name}</h2>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'20px',textAlign:'center'}}>{team.medsa_id}</div>
      {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted}}>Loading...</div>}

      {pendingAssignments.length>0&&<>
        <SecLabel>Awaiting your assignment</SecLabel>
        {pendingAssignments.map(inq=>(
          <Card key={inq.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{inq.applicant_full_name||'Unnamed applicant'} - {inq.insurance_plans?.plan_name}</div>
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginTop:'10px'}}>
              {members.map(m=>(
                <Btn key={m.id} variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>assignInquiry(inq.id, m.id)} disabled={assigningId===inq.id}>{m.full_name}</Btn>
              ))}
            </div>
          </Card>
        ))}
      </>}

      {transferRequests.length>0&&<>
        <SecLabel>Transfer requests</SecLabel>
        {transferRequests.map(r=>{
          const needsPick = !r.to_agent_id
          const picked = transferPicks[r.id] || ''
          const eligible = members.filter(m=>m.id!==r.from_agent_id)
          return (
          <Card key={r.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{r.agent_policies?.patient_name} - {r.agent_policies?.plan_name}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{r.from?.full_name||'Agent'} wants to hand this to {r.to?.full_name||'another member (your pick)'}{r.reason?`: ${r.reason}`:''}</div>
            {needsPick&&<select value={picked} onChange={e=>setTransferPicks(prev=>({...prev,[r.id]:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',marginTop:'8px',boxSizing:'border-box'}}>
              <option value="">Pick who gets this client</option>
              {eligible.map(m=><option key={m.id} value={m.id}>{m.full_name}</option>)}
            </select>}
            <div style={{display:'flex',gap:'8px',marginTop:'10px'}}>
              <Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>decideTransfer(r, true, picked)} disabled={needsPick&&!picked}>Approve</Btn>
              <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>decideTransfer(r, false)}>Reject</Btn>
            </div>
          </Card>
          )
        })}
      </>}

      <SecLabel>Members</SecLabel>
      {!loading&&members.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'10px'}}>No members yet.</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'6px',marginBottom:'16px'}}>
        {members.map(m=>(
          <Card key={m.id} style={{padding:'10px 16px',display:'flex',justifyContent:'space-between'}}>
            <span style={{fontSize:'13px'}}>{m.full_name}{team.team_lead_agent_id===m.id?' (lead)':''}</span>
            <span style={{fontSize:'11px',color:C.textMuted}}>{m.medsa_id}</span>
          </Card>
        ))}
      </div>
      {notice&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>{notice}</div>}
      {showAddMember ? (
        <Card style={{padding:'16px',marginBottom:'20px'}}>
          {[['fullName','Full name (blank if adding an existing agent)'],['email','Email'],['phone','Phone'],['licenseNumber','License number']].map(([k,ph])=>(
            <input key={k} value={memberForm[k]} onChange={e=>setMemberForm(f=>({...f,[k]:e.target.value}))} placeholder={ph} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
          ))}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setShowAddMember(false)}>Cancel</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleAddMember} disabled={saving||!memberForm.email.trim()}>{saving?'Saving…':'Add / appoint'}</Btn>
          </div>
        </Card>
      ) : (
        <div style={{marginBottom:'20px'}}><Btn variant="primary" style={{width:'100%'}} onClick={()=>setShowAddMember(true)}>+ Add member</Btn></div>
      )}

      <SecLabel>Won-inquiry assignment</SecLabel>
      <div style={{display:'flex',gap:'8px',marginBottom:'20px'}}>
        {[['confirmer','Whoever confirmed'],['random','Random member'],['manual','I assign manually']].map(([k,l])=>(
          <div key={k} onClick={()=>setAssignmentMode(k)} style={{flex:1,padding:'10px',borderRadius:'8px',textAlign:'center',fontSize:'12px',fontWeight:500,cursor:'pointer',background:team.assignment_mode===k?C.green:C.card,color:team.assignment_mode===k?'#fff':C.text}}>{l}</div>
        ))}
      </div>

      <SecLabel>Plans this team is authorized to sell</SecLabel>
      {plans.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>No plans in your insurer's basket yet.</div>}
      {plans.map(p=>(
        <div key={p.id} onClick={()=>toggleAuthorization(p.id, p.plan_name)} style={{display:'flex',alignItems:'center',gap:'8px',padding:'6px 0',cursor:'pointer'}}>
          <div style={{width:16,height:16,borderRadius:'4px',border:`1.5px solid ${authorizedPlanIds.has(p.id)?C.green:C.border}`,background:authorizedPlanIds.has(p.id)?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'#fff',flexShrink:0}}>{authorizedPlanIds.has(p.id)?'✓':''}</div>
          <span style={{fontSize:'13px'}}>{p.plan_name}</span>
        </div>
      ))}
      {savedNotice&&<div style={{fontSize:'11px',color:C.green,fontWeight:500,marginTop:'6px'}}>{savedNotice}</div>}
    </PageWrap>
  )
}

// ── ROOT ──────────────────────────────────────────────────────────────────
// ── PENDING CLAIMS REVIEW ────────────────────────────────────────────────
// Claims that adjudicateClaim flagged - an unverified/out-of-network
// practitioner, or a plan that requires a referral and doesn't have an
// approved one yet. Never auto-settled; this is the manual step that
// decides whether it goes through. Scoped to this agent's own book of
// business (policies they wrote), same scoping as everything else here.
function ClaimsReviewScreen({ agent }) {
  const [claims, setClaims] = useState([])
  const [loading, setLoading] = useState(true)

  async function load() {
    setLoading(true)
    const { data: myPolicies } = await supabase.from('agent_policies').select('plan_id').eq('agent_id', agent.id)
    const planIds = [...new Set((myPolicies||[]).map(p=>p.plan_id).filter(Boolean))]
    if (planIds.length === 0) { setClaims([]); setLoading(false); return }
    const { data } = await supabase.from('insurance_claims').select('*, patients(full_name), insurance_plans(plan_name, company_name)')
      .eq('status', 'pending_review').in('plan_id', planIds).order('submitted_at', { ascending: false })
    setClaims(data || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleDecision(claim, approve) {
    const payableTotal = (claim.patient_copay_amount||0) + (claim.deductible_applied||0)
    const settlesNow = approve && payableTotal === 0
    await supabase.from('insurance_claims').update({
      status: approve ? (settlesNow ? 'settled' : 'approved') : 'rejected',
      settled_at: settlesNow ? new Date().toISOString() : null,
    }).eq('id', claim.id)
    load()
  }

  return (
    <PageWrap maxWidth={680}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'6px',textAlign:'center'}}>Pending Claims</h2>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'20px',textAlign:'center'}}>Flagged for review - an unverified practitioner, or a referral requirement not yet met. Nothing here auto-settles until you decide.</div>
      {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted}}>Loading...</div>}
      {!loading&&claims.length===0&&<div style={{textAlign:'center',fontSize:'13px',color:C.textMuted,padding:'20px'}}>Nothing pending review.</div>}
      {claims.map(c=>(
        <Card key={c.id} style={{padding:'16px 18px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:700}}>{c.patients?.full_name || 'Unknown patient'}</div>
              <div style={{fontSize:'11px',color:C.textSub}}>{c.insurance_plans?.plan_name} · {c.insurance_plans?.company_name}</div>
            </div>
            <Badge text={c.verification_flag==='referral_required'?'Referral required':'Unverified practitioner'} type="due"/>
          </div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>Claim {c.claim_ref} · HK${c.amount}</div>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>handleDecision(c, true)}>Approve</Btn>
            <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>handleDecision(c, false)}>Reject</Btn>
          </div>
        </Card>
      ))}
    </PageWrap>
  )
}

// ── REFERRALS REVIEW ─────────────────────────────────────────────────────
// Referrals submitted via /referral-portal by out-of-network doctors.
// Not insurer-scoped - a referral exists independently of which plan
// eventually processes the claim it supports, so every agent sees the
// same shared queue here.
// Agent-to-agent transfer requests moved here too, per your call - this
// is "things waiting on your decision, or that you've asked someone
// else to decide," which both really are. They used to be split between
// here (nothing, since this screen was accidentally showing unrelated
// clinical referrals) and buried inside the Policies screen, which is
// exactly the "where did I even do that" confusion that prompted the
// move. Initiating a transfer (the "Request transfer to another agent"
// button + modal) stays on Policies - that's an action tied to a
// specific policy card, not a thing waiting to be decided.
function ReferralsScreen({ agent, onReload }) {
  const [referrals, setReferrals] = useState([])
  const [loading, setLoading] = useState(true)
  const [incomingTransfers, setIncomingTransfers] = useState([])
  const [sentTransfers, setSentTransfers] = useState([])
  const [decidingTransferId, setDecidingTransferId] = useState(null)

  async function loadTransfers() {
    const [{data:incoming},{data:sent}] = await Promise.all([
      supabase.from('agent_client_transfer_requests')
        .select('*, agent_policies(patient_name, plan_name), from:from_agent_id(full_name)')
        .eq('to_agent_id', agent.id).eq('status','pending').order('requested_at',{ascending:false}),
      supabase.from('agent_client_transfer_requests')
        .select('*, agent_policies(patient_name, plan_name), to:to_agent_id(full_name)')
        .eq('from_agent_id', agent.id).order('requested_at',{ascending:false}).limit(10),
    ])
    setIncomingTransfers(incoming||[])
    setSentTransfers(sent||[])
  }
  useEffect(() => { loadTransfers() }, [agent.id])

  async function decideIncomingTransfer(reqRow, approve) {
    setDecidingTransferId(reqRow.id)
    await supabase.from('agent_client_transfer_requests').update({
      status: approve?'approved':'rejected', decided_at: new Date().toISOString(), decided_by_agent_id: agent.id,
    }).eq('id', reqRow.id)
    if (approve) await supabase.from('agent_policies').update({ agent_id: agent.id }).eq('id', reqRow.policy_id)
    setDecidingTransferId(null)
    loadTransfers()
    onReload?.()
  }

  async function load() {
    setLoading(true)
    // Real bug found live-testing: status defaults to 'submitted' for
    // EVERY row in this table, including ClinicOps' own doctor-to-doctor
    // clinical referrals (Thread C) - that flow never touches status at
    // all, only its own separate clinical_status column, so every one of
    // those sat here looking like an "out-of-network referral awaiting
    // claim-eligibility review" to every agent, system-wide. The real
    // distinguishing field already exists (insurance_claim_id) - a
    // clinical handoff was never tied to a claim; this screen's whole
    // premise is. Confirmed live: 0 of the real referrals on file have
    // ever had insurance_claim_id set, so nothing currently writes it -
    // this screen correctly shows empty now rather than showing clinical
    // data it was never meant to.
    const { data } = await supabase.from('referrals').select('*, patients(full_name)').eq('status', 'submitted').not('insurance_claim_id', 'is', null).order('created_at', { ascending: false })
    setReferrals(data || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleDecision(referral, approve) {
    await supabase.from('referrals').update({
      status: approve ? 'approved' : 'rejected',
      reviewed_by: agent.name, reviewed_at: new Date().toISOString(),
    }).eq('id', referral.id)
    load()
  }

  return (
    <PageWrap maxWidth={680}>
      <h2 style={{fontSize:'20px',fontWeight:700,marginBottom:'6px',textAlign:'center'}}>Referrals</h2>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'20px',textAlign:'center'}}>Submitted through the out-of-network referral portal. Approving one is what lets a plan requiring a referral treat the matching claim as covered.</div>

      {incomingTransfers.length>0&&<div style={{marginBottom:'20px'}}>
        <SecLabel>Transfer requests for you</SecLabel>
        <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
          {incomingTransfers.map(r=>(
            <Card key={r.id} style={{padding:'14px 16px'}}>
              <div style={{fontSize:'13px',fontWeight:600}}>{r.agent_policies?.patient_name} - {r.agent_policies?.plan_name}</div>
              <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>From {r.from?.full_name||'another agent'}{r.reason?`: ${r.reason}`:''}</div>
              <div style={{display:'flex',gap:'8px',marginTop:'10px'}}>
                <Btn style={{flex:1,fontSize:'12px'}} disabled={decidingTransferId===r.id} onClick={()=>decideIncomingTransfer(r,false)}>Decline</Btn>
                <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={decidingTransferId===r.id} onClick={()=>decideIncomingTransfer(r,true)}>{decidingTransferId===r.id?'…':'Accept'}</Btn>
              </div>
            </Card>
          ))}
        </div>
      </div>}
      {sentTransfers.length>0&&<div style={{marginBottom:'20px'}}>
        <SecLabel>Your sent transfer requests</SecLabel>
        <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
          {sentTransfers.map(r=>(
            <Card key={r.id} style={{padding:'12px 16px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{r.agent_policies?.patient_name} - {r.agent_policies?.plan_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>To {r.to?.full_name||'another agent'}</div>
              </div>
              <Badge text={r.status} type={r.status==='approved'?'ok':r.status==='rejected'?'full':'waiting'}/>
            </Card>
          ))}
        </div>
      </div>}

      <SecLabel>Out-of-network claim referrals</SecLabel>
      {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted}}>Loading...</div>}
      {!loading&&referrals.length===0&&<div style={{textAlign:'center',fontSize:'13px',color:C.textMuted,padding:'20px'}}>No referrals waiting for review.</div>}
      {referrals.map(r=>(
        <Card key={r.id} style={{padding:'16px 18px',marginBottom:'10px'}}>
          <div style={{fontSize:'14px',fontWeight:700,marginBottom:'2px'}}>{r.patients?.full_name || 'Unknown patient'}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>Referred by {r.referring_doctor_name}{r.referring_doctor_mchk_no?` (MCHK ${r.referring_doctor_mchk_no})`:''}{r.referring_practice_name?` · ${r.referring_practice_name}`:''}</div>
          <div style={{fontSize:'10px',color:r.referring_staff_medsa_id?C.green:(r.referring_clinic_verification_id?C.green:C.amber),marginBottom:'8px',fontWeight:600}}>
            {r.referring_staff_medsa_id ? '✓ Verified - existing Medsa doctor login' : r.referring_clinic_verification_id ? '✓ Verified - practice OTP-confirmed' : '⚠ Not identity-verified'}
          </div>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'4px'}}>To: <strong>{r.referred_to_practitioner_name}</strong></div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>{r.reason}</div>
          {r.clinical_notes&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>{r.clinical_notes}</div>}
          {r.document_paths?.length>0&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{r.document_paths.length} document(s) attached</div>}
          <div style={{display:'flex',gap:'8px',marginTop:'8px'}}>
            <Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>handleDecision(r, true)}>Approve</Btn>
            <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>handleDecision(r, false)}>Reject</Btn>
          </div>
        </Card>
      ))}
    </PageWrap>
  )
}

export default function AgentApp() {
  const [agent,setAgent]=useState(null)
  const [screen,setScreen]=useState('overview')
  const [prefillInquiry,setPrefillInquiry]=useState(null)
  const [policies,setPolicies]=useState([])
  const [newInquiryCount,setNewInquiryCount]=useState(0)
  const [newPlansCount,setNewPlansCount]=useState(0)
  const [loading,setLoading]=useState(true)
  const [myLeadTeam,setMyLeadTeam]=useState(null)

  useEffect(() => {
    if (!agent?.id) { setMyLeadTeam(null); return }
    supabase.from('insurance_teams').select('*').eq('team_lead_agent_id', agent.id).maybeSingle()
      .then(({data}) => setMyLeadTeam(data||null))
  }, [agent?.id])

  async function loadData(a) {
    setLoading(true)
    // Captive agents only ever see their own insurer's policies.
    // Independent agents see everything tied to their agent_id, spanning
    // whichever insurers they've written business with.
    // Real gap found live-testing: no order at all before this - rows
    // came back in whatever order the database felt like, so the list
    // reshuffled on every reload. Newest first, like everything else.
    let query = supabase.from('agent_policies').select('*, institutions(name), insurance_plans(renewal_requires_underwriter_review)').eq('agent_id', a.id).order('created_at', { ascending: false })
    const { data: policyRows } = await query
    // Real gap found live-testing: a policy that arrived via transfer
    // showed no sign of that at all on the receiving agent's side - no
    // way to tell it apart from one they wrote themselves, or see who it
    // came from. Only ever matters here (who currently owns it), not on
    // the sender's own list, so this is a read-only lookup, not a new
    // column - the real approved transfer already on file is the source
    // of truth.
    const policyIds = (policyRows||[]).map(p=>p.id)
    let transfersByPolicy = {}
    if (policyIds.length>0) {
      const { data: transfers } = await supabase.from('agent_client_transfer_requests')
        .select('policy_id, reason, decided_at, from:from_agent_id(full_name)')
        .in('policy_id', policyIds).eq('to_agent_id', a.id).eq('status','approved').order('decided_at',{ascending:false})
      for (const t of (transfers||[])) { if (!transfersByPolicy[t.policy_id]) transfersByPolicy[t.policy_id] = t }
    }
    setPolicies((policyRows||[]).map(p => ({ ...p, transferredFrom: transfersByPolicy[p.id] || null })))

    // Same insurer-scoping PlanInquiriesScreen.load() applies to the actual
    // list - this badge counted every unclaimed inquiry system-wide before,
    // so an agent with nothing to claim (wrong insurer) still saw a nonzero
    // count with an empty list behind it.
    let myCompanyNames = []
    if (a.agent_type === 'captive') {
      myCompanyNames = a.institutions?.name ? [a.institutions.name] : []
    } else {
      const { data: appts } = await supabase.from('agent_institution_appointments')
        .select('institutions(name)').eq('agent_id', a.id).eq('status','active')
      myCompanyNames = [...new Set((appts||[]).map(x=>x.institutions?.name).filter(Boolean))]
    }
    const { count: unclaimedCount } = myCompanyNames.length===0 ? { count: 0 } : await supabase.from('plan_inquiries')
      .select('id, insurance_plans!inner(company_name)', {count:'exact', head:true})
      .is('claimed_by_agent_id', null).or('mode.is.null,mode.neq.auto').in('insurance_plans.company_name', myCompanyNames)
    // Real gap found live-testing: round-robin (lib/agentAssignment.js)
    // now auto-assigns claimed_by_agent_id at creation, so a genuinely
    // unclaimed row is now the rare exception (a legacy inquiry from
    // before that shipped, or a company with no eligible agent at all) -
    // this badge used to ONLY count that now-rare case, so it sat at 0
    // for an agent with real new leads sitting in "mine" below, making
    // the tab look empty even when there was something to act on.
    const { count: mineNewCount } = await supabase.from('plan_inquiries')
      .select('id', {count:'exact', head:true}).eq('claimed_by_agent_id', a.id).eq('status', 'new')
    setNewInquiryCount((unclaimedCount||0) + (mineNewCount||0))

    // A plan the agent has never decided on (selected or dismissed,
    // agent_plan_decisions) - same real signal the new-plan banner itself
    // acts on, not just a date comparison, so this and the banner always
    // agree on what still needs a decision. Same myCompanyNames scoping
    // as above, across every insurer this agent is eligible for, not
    // just the one MyPlansScreen happens to have picked in its dropdown.
    let newPlansCount = 0
    if (myCompanyNames.length > 0) {
      const { data: eligiblePlans } = await supabase.from('insurance_plans').select('id')
        .eq('status','active').eq('self_serve_only',false).in('company_name', myCompanyNames)
      const { data: dec } = await supabase.from('agent_plan_decisions').select('plan_id').eq('agent_id', a.id)
      const decidedIds = new Set((dec||[]).map(d=>d.plan_id))
      newPlansCount = (eligiblePlans||[]).filter(p=>!decidedIds.has(p.id)).length
    }
    setNewPlansCount(newPlansCount)
    setLoading(false)
  }

  useEffect(() => {
    if (agent) loadData(agent)
  }, [agent])

  const renewalsSoonCount = policies.filter(p=>{ const d=daysUntil(p.renewal_date); return d!==null && d<=30 }).length

  // "Claim Inquiries" shelved: agent_claim_inquiries had no real write path
  // anywhere in the live app (its own banner's claim about a "patient
  // claim-prep tool" feeding it was stale) - a dead tab showing nothing
  // but leftover test rows from before round-robin shipped (plan_inquiries
  // below is the real, live inquiry feed). "Pending Claims" shelved too -
  // an agent approving/rejecting real insurance_claims rows here duplicates
  // (and bypasses) the dedicated claims-approver role and /claims-portal
  // built this same round: deciding a claim is strictly an insurer/claims-
  // approver call, never an agent's, same principle as underwriting.
  // ClaimInquiriesScreen and ClaimsReviewScreen left defined/untouched
  // below (frozen, not deleted).
  const navItems = [
    {key:'overview', icon:'\u25a3', label:'Overview'},
    {key:'myplans', icon:'\u25a2', label:'My Plans', badge: newPlansCount},
    ...(agent?.agent_type==='independent' ? [{key:'myinsurers', icon:'\u25a0', label:'My Insurers'}] : []),
    {key:'policies', icon:'\u25c7', label:'Policies'},
    {key:'planinquiries', icon:'\u25c6', label:'New Plan Inquiries', badge: newInquiryCount},
    {key:'referrals', icon:'\u25c8', label:'Referrals'},
    {key:'renewals', icon:'\u25ce', label:'Renewals', badge: renewalsSoonCount},
    // Team tab shelved - see TeamLeadScreen's header comment.
  ]

  if (!agent) return <AgentLogin onLogin={setAgent}/>

  return (
    <div style={{display:'flex',minHeight:'100vh',background:C.beige,fontFamily:'system-ui, -apple-system, sans-serif'}}>
      <Sidebar screen={screen} setScreen={setScreen} agent={agent} navItems={navItems} onLogout={()=>{setAgent(null);setScreen('overview')}}/>
      <div style={{flex:1,padding:'32px 40px',overflowY:'auto'}}>
        {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted}}>Loading...</div>}
        {!loading&&screen==='overview'&&<OverviewScreen agent={agent} policies={policies} newInquiryCount={newInquiryCount} onPlanDecided={()=>setNewPlansCount(c=>Math.max(0,c-1))}/>}
        {!loading&&screen==='myplans'&&<MyPlansScreen agent={agent} onViewed={()=>setNewPlansCount(0)}/>}
        {!loading&&screen==='myinsurers'&&<MyInsurersScreen agent={agent}/>}
        {!loading&&screen==='policies'&&<PoliciesScreen agent={agent} policies={policies} onNewPolicy={()=>{setPrefillInquiry(null);setScreen('newpolicy')}} onReload={()=>loadData(agent)}/>}
        {!loading&&screen==='newpolicy'&&<NewPolicyScreen agent={agent} prefillInquiry={prefillInquiry} onBack={()=>setScreen(prefillInquiry?'planinquiries':'policies')} onSaved={()=>{loadData(agent);setPrefillInquiry(null);setScreen('policies')}}/>}
        {false&&screen==='inquiries'&&<ClaimInquiriesScreen agent={agent} inquiries={[]} onStatusChange={()=>{}}/>}
        {!loading&&screen==='planinquiries'&&<PlanInquiriesScreen agent={agent} onConvert={(inq)=>{setPrefillInquiry(inq);setScreen('newpolicy')}}/>}
        {false&&screen==='claimsreview'&&<ClaimsReviewScreen agent={agent}/>}
        {!loading&&screen==='referrals'&&<ReferralsScreen agent={agent} onReload={()=>loadData(agent)}/>}
        {!loading&&screen==='renewals'&&<RenewalsScreen agent={agent} policies={policies} onRenewed={()=>loadData(agent)}/>}
        {false&&screen==='team'&&myLeadTeam&&<TeamLeadScreen agent={agent} team={myLeadTeam}/>}
      </div>
    </div>
  )
}
