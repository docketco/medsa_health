import { useState, useEffect, useRef, Component } from 'react'
import MedsaLogo from '../shared/MedsaLogo'
import C from '../shared/colours'
import { supabase } from '../../lib/supabase'
import { parseCSV } from '../../lib/csvImport'
import { grossUpForStripeFee } from '../../lib/paymentFees'

// Opening an edit/create form used to leave the view exactly where it
// was - if that form renders somewhere the user had already scrolled
// past, nothing visibly happens and it looks like the button did
// nothing. Called right after the state flip that reveals the form;
// the timeout waits one tick for that form to actually be in the DOM.
function scrollFormIntoView(id) {
  setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
}

// A crash while RENDERING (as opposed to a data-fetch error, which
// AgentClaimView already catches itself) used to unmount the whole
// claim-detail tree with zero visible trace - from a tester's
// perspective that looks exactly like "I clicked a claim and it just
// went back to the list," with nothing in the UI ever explaining why.
// Scoped to just this one screen so a crash here can't take down the
// rest of the portal.
class ClaimDetailErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  render() {
    if (this.state.error) {
      return <div style={{background:C.beige,flex:1,padding:'32px 20px',textAlign:'center',fontSize:'13px',color:C.red}}>Something went wrong showing this claim: {this.state.error.message || String(this.state.error)}</div>
    }
    return this.props.children
  }
}

function Btn({ children, onClick, variant='secondary', style:sx={}, disabled }) {
  const base={border:'none',borderRadius:'10px',padding:'10px 16px',fontSize:'13px',fontWeight:500,cursor:disabled?'not-allowed':'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px',opacity:disabled?0.5:1,...sx}
  const V={primary:{background:C.green,color:'#fff'},secondary:{background:C.card,color:C.text,border:`0.5px solid ${C.border}`},danger:{background:C.red,color:'#fff'},amber:{background:C.amber,color:'#fff'},navy:{background:C.navy,color:'#fff'}}
  return <button style={{...base,...V[V[variant]?variant:'secondary']}} onClick={onClick} disabled={disabled}>{children}</button>
}
function Card({ children, style:sx={}, onClick }) {
  return <div onClick={onClick} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',margin:'0 16px 10px',overflow:'hidden',cursor:onClick?'pointer':'default',...sx}}>{children}</div>
}
function SecLabel({ children }) {
  return <div style={{fontSize:'10px',fontWeight:600,textTransform:'uppercase',letterSpacing:'0.9px',color:C.textMuted,padding:'16px 16px 8px'}}>{children}</div>
}
function Badge({ text, type }) {
  const map={ok:[C.greenLight,C.green],due:[C.amberLight,C.amber],full:[C.redLight,C.red]}
  const [bg,fg]=map[type]||map.due
  return <span style={{fontSize:'10px',background:bg,color:fg,padding:'3px 9px',borderRadius:'20px',fontWeight:500,whiteSpace:'nowrap'}}>{text}</span>
}
function StatCard({ icon, label, value, sub, color=C.navy, bg=C.navyLight }) {
  return (
    <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'14px',flex:1}}>
      <div style={{width:36,height:36,background:bg,borderRadius:'10px',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'18px',color,marginBottom:'10px'}}>{icon}</div>
      <div style={{fontSize:'22px',fontWeight:700,color:C.text}}>{value}</div>
      <div style={{fontSize:'12px',fontWeight:500,color:C.text,marginTop:'2px'}}>{label}</div>
      {sub&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{sub}</div>}
    </div>
  )
}

// ── INSURANCE DASHBOARD ───────────────────────────────────────────────────────
// Real gap: every number here used to be a hardcoded string ("4,821" plan
// views, "142" new clients...) shown to a real logged-in insurer partner -
// not computed from anything. "Plan views" is dropped rather than faked
// again - Medsa has no view-tracking anywhere, so there's no honest number
// to show. The other three are real counts off this company's own plans.
function InsuranceDashboard({ onNav, company }) {
  const [stats, setStats] = useState({ loading: true, activePlans: 0, newInquiries30d: 0, pendingClaims: 0, pendingAppointments: 0 })
  // Real gap found live-testing: these counts only ever load once, when
  // this screen first mounts - a plan added/removed from a different tab
  // (or even this same portal's own Plans screen, if that nav doesn't
  // actually unmount this one) never updates them without a full reload.
  // refreshKey gives a visible, explicit way to force a refetch instead
  // of the user having to guess whether reloading the whole page helped.
  const [refreshKey, setRefreshKey] = useState(0)
  useEffect(() => {
    let cancelled = false
    async function load() {
      if (!company?.name) { setStats(s => ({ ...s, loading: false })); return }
      // Real gap found live-testing: an agent requesting appointment
      // (My Insurers, agent_institution_appointments) had no signal
      // anywhere on this dashboard - the insurer only found out by
      // happening to open Team and check, same gap the other three
      // stats already closed for plans/inquiries/claims.
      const { count: pendingAppointments } = await supabase.from('agent_institution_appointments')
        .select('id', { count: 'exact', head: true }).eq('institution_id', company.institutionRefId).eq('status', 'pending_review')
      const { data: plans } = await supabase.from('insurance_plans').select('id, status').eq('company_name', company.name)
      const planIds = (plans || []).map(p => p.id)
      const activePlans = (plans || []).filter(p => p.status === 'active').length
      if (planIds.length === 0) { if (!cancelled) setStats({ loading: false, activePlans, newInquiries30d: 0, pendingClaims: 0, pendingAppointments: pendingAppointments || 0 }); return }
      const since30d = new Date(Date.now() - 30*24*60*60*1000).toISOString()
      const [{ count: newInquiries30d }, { count: pendingClaims }] = await Promise.all([
        supabase.from('plan_inquiries').select('id', { count: 'exact', head: true }).in('plan_id', planIds).gte('created_at', since30d),
        supabase.from('insurance_claims').select('id', { count: 'exact', head: true }).in('plan_id', planIds).in('status', ['pending', 'pending_review']),
      ])
      if (!cancelled) setStats({ loading: false, activePlans, newInquiries30d: newInquiries30d || 0, pendingClaims: pendingClaims || 0, pendingAppointments: pendingAppointments || 0 })
    }
    load()
    return () => { cancelled = true }
  }, [company?.name, refreshKey])

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px 0',background:`linear-gradient(135deg,${C.navy} 0%,${C.blue} 100%)`,borderRadius:'16px',padding:'20px',color:'#fff'}}>
        <div style={{fontSize:'11px',opacity:0.65,letterSpacing:'1px',textTransform:'uppercase'}}>{company?.name||'Insurance'} — Partner dashboard</div>
        <div style={{fontSize:'18px',fontWeight:700,marginTop:'4px'}}>Welcome back</div>
        <div style={{fontSize:'13px',opacity:0.8,marginTop:'2px'}}>{company?.medsaId?`Insurer · ${company.medsaId}`:'Insurer'}</div>
      </div>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'baseline'}}>
        <SecLabel>Performance</SecLabel>
        <div onClick={()=>setRefreshKey(k=>k+1)} style={{fontSize:'11px',color:C.blue,cursor:'pointer',marginRight:'16px'}}>{stats.loading?'Refreshing…':'↻ Refresh'}</div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'10px',padding:'0 16px'}}>
        <StatCard icon="▣" label="Active plans" value={stats.loading?'…':stats.activePlans} sub="listed on Medsa"/>
        <StatCard icon="◈" label="New inquiries" value={stats.loading?'…':stats.newInquiries30d} sub="last 30 days" color={C.green} bg={C.greenLight}/>
        <StatCard icon="◇" label="Pending claims" value={stats.loading?'…':stats.pendingClaims} sub="require attention" color={C.amber} bg={C.amberLight}/>
      </div>
      <SecLabel>Quick access</SecLabel>
      <div style={{padding:'0 16px'}}>
        {/* Fully identical for every insurer now, per your call - the
            relationship_type field still exists in the data (contract
            status for medsa-admin's own tracking) but no longer changes
            anything a signed-in insurer actually sees. */}
        {[
          {key:'plans',icon:'▣',label:'Your plans',sub:'Add, edit, and bulk-import your own plan catalog'},
          {key:'verify',icon:'✓',label:'Verify',sub:'Tell Medsa how to confirm a policyholder against your own records'},
          {key:'claims',icon:'◇',label:'Claims',sub:'Claims synced back from your own system'},
          {key:'staff',icon:'◉',label:'Team',sub:'Onboard who reviews applications and who decides payouts - and agent appointment requests'},
          {key:'roster',icon:'▥',label:'Policy roster',sub:'Every patient and plan on file under your institution'},
          {key:'ads',icon:'⬡',label:'Promote your plans',sub:'Sponsor a plan in patient search and AI recommendations'},
        ].map(item=>(
          <div key={item.key} onClick={()=>onNav(item.key)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'14px 16px',marginBottom:'10px',cursor:'pointer',display:'flex',alignItems:'center',gap:'14px'}}>
            <div style={{width:40,height:40,background:C.navyLight,borderRadius:'12px',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'20px',color:C.navy,flexShrink:0}}>{item.icon}</div>
            <div style={{flex:1}}><div style={{fontSize:'14px',fontWeight:500}}>{item.label}{item.key==='staff'&&stats.pendingAppointments>0&&<span style={{marginLeft:'8px',fontSize:'10px',fontWeight:700,color:'#fff',background:C.red,borderRadius:'10px',padding:'2px 7px'}}>{stats.pendingAppointments}</span>}</div><div style={{fontSize:'12px',color:C.textSub}}>{item.sub}</div></div>
            <span style={{color:C.textMuted,fontSize:'18px'}}>›</span>
          </div>
        ))}
      </div>
      <div style={{margin:'0 16px 16px',background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px'}}>
        <div style={{fontSize:'12px',color:C.brown,fontWeight:600,marginBottom:'4px'}}>How Medsa works with insurers</div>
        <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>Your plans appear in patient searches and AI recommendations. Sponsored plans get priority placement. Medsa charges a listing fee + referral commission. Medsa never computes or decides a claim itself - Verify lets you tell Medsa how to confirm a policyholder, and Claims shows what's synced back from your own system.</div>
      </div>
    </div>
  )
}

// ── PLAN RIDERS & DEDUCTIBLES (phase 6 - real quoting tools) ──────────────
// What NewPolicyScreen's package builder actually reads from - a plan
// with none of this still works (line item is just the tier premium,
// no add-ons, one flat deductible), it just can't be combined/customized.
function PlanExtrasManager({ plan, onChanged }) {
  const [riders,setRiders]=useState([])
  const [deductibles,setDeductibles]=useState([])
  const [loading,setLoading]=useState(true)
  const [newRider,setNewRider]=useState({ name:'', monthly_premium:'', description:'' })
  const [newDeductible,setNewDeductible]=useState({ deductible_hkd:'', premium_adjustment_pct:'' })
  const [reviewToggling,setReviewToggling]=useState(false)

  // Item 5, per your call: in real life, simple personal plans can renew
  // on their own but commercial/group/higher-risk ones need a human look -
  // this is the per-plan switch for that, read by AgentApp's
  // RenewPolicyModal and enforced again server-side in confirm_renewal.js.
  async function toggleRenewalReview() {
    setReviewToggling(true)
    await supabase.from('insurance_plans').update({ renewal_requires_underwriter_review: !plan.renewal_requires_underwriter_review }).eq('id', plan.id)
    setReviewToggling(false)
    onChanged?.()
  }

  async function load() {
    setLoading(true)
    const { data: r } = await supabase.from('insurance_plan_riders').select('*').eq('plan_id', plan.id).eq('status','active').order('monthly_premium')
    setRiders(r||[])
    const { data: d } = await supabase.from('insurance_plan_deductible_options').select('*').eq('plan_id', plan.id).order('deductible_hkd')
    setDeductibles(d||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [plan.id])

  async function addRider() {
    if (!newRider.name.trim() || newRider.monthly_premium==='') return
    await supabase.from('insurance_plan_riders').insert({ plan_id: plan.id, name: newRider.name.trim(), monthly_premium: parseFloat(newRider.monthly_premium)||0, description: newRider.description||null })
    setNewRider({ name:'', monthly_premium:'', description:'' })
    load(); onChanged?.()
  }
  async function removeRider(id) {
    await supabase.from('insurance_plan_riders').update({ status:'inactive' }).eq('id', id)
    load(); onChanged?.()
  }
  async function addDeductible() {
    if (newDeductible.deductible_hkd==='') return
    await supabase.from('insurance_plan_deductible_options').insert({ plan_id: plan.id, deductible_hkd: parseFloat(newDeductible.deductible_hkd)||0, premium_adjustment_pct: parseFloat(newDeductible.premium_adjustment_pct)||0 })
    setNewDeductible({ deductible_hkd:'', premium_adjustment_pct:'' })
    load(); onChanged?.()
  }
  async function removeDeductible(id) {
    await supabase.from('insurance_plan_deductible_options').delete().eq('id', id)
    load(); onChanged?.()
  }

  return (
    <div style={{background:C.beige,borderRadius:'8px',padding:'12px',marginTop:'10px'}}>
      {loading&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>}
      <label style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'12px',marginBottom:'14px',cursor:reviewToggling?'wait':'pointer'}}>
        <input type="checkbox" checked={!!plan.renewal_requires_underwriter_review} disabled={reviewToggling} onChange={toggleRenewalReview}/>
        Renewals on this plan need underwriter review before the premium can be confirmed
      </label>
      <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,marginBottom:'6px'}}>Riders / add-ons</div>
      {riders.map(r=>(
        <div key={r.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:'12px',padding:'4px 0'}}>
          <span>{r.name} - HK${r.monthly_premium}/mo{r.description?` (${r.description})`:''}</span>
          <span onClick={()=>removeRider(r.id)} style={{color:C.textMuted,cursor:'pointer'}}>✕</span>
        </div>
      ))}
      <div style={{display:'flex',gap:'6px',marginTop:'6px'}}>
        <input value={newRider.name} onChange={e=>setNewRider(f=>({...f,name:e.target.value}))} placeholder="Rider name (e.g. Dental & Optical)" style={{flex:2,padding:'6px 8px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
        <input value={newRider.monthly_premium} onChange={e=>setNewRider(f=>({...f,monthly_premium:e.target.value}))} type="number" placeholder="HK$/mo" style={{flex:1,padding:'6px 8px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
        <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={addRider}>Add</Btn>
      </div>

      <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,margin:'14px 0 6px'}}>Deductible options</div>
      {deductibles.map(d=>(
        <div key={d.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',fontSize:'12px',padding:'4px 0'}}>
          <span>HK${d.deductible_hkd} deductible - {d.premium_adjustment_pct>0?'+':''}{d.premium_adjustment_pct}% premium</span>
          <span onClick={()=>removeDeductible(d.id)} style={{color:C.textMuted,cursor:'pointer'}}>✕</span>
        </div>
      ))}
      <div style={{display:'flex',gap:'6px',marginTop:'6px'}}>
        <input value={newDeductible.deductible_hkd} onChange={e=>setNewDeductible(f=>({...f,deductible_hkd:e.target.value}))} type="number" placeholder="Deductible HK$" style={{flex:1,padding:'6px 8px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
        <input value={newDeductible.premium_adjustment_pct} onChange={e=>setNewDeductible(f=>({...f,premium_adjustment_pct:e.target.value}))} type="number" placeholder="% premium adj (e.g. -15)" style={{flex:1,padding:'6px 8px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
        <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={addDeductible}>Add</Btn>
      </div>
    </div>
  )
}

// ── CUSTOM DECLARATION QUESTIONS ────────────────────────────────────────────
// Lets an insurer add their own items to the four fixed list-questions on
// the patient's health questionnaire (PlanDetailFlow.jsx), on top of
// Medsa's own reference list - either for just this plan or every plan
// this company sells. A selected custom item flows into the matching
// engine exactly like a built-in one (it's just another declared string).
const CUSTOM_QUESTION_CATEGORIES = [
  ['diagnosed', 'Have you ever been diagnosed with any of these?'],
  ['current', 'Do you currently have any of these?'],
  ['other_symptoms', 'Apart from anything above, do you have any of these?'],
  ['family_history', 'Family history: parents or siblings diagnosed at or before age 60'],
]
function CustomQuestionsManager({ company, planId }) {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [category, setCategory] = useState('diagnosed')
  const [label, setLabel] = useState('')
  const [scope, setScope] = useState(planId ? 'plan' : 'all')

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_plan_custom_questions')
      .select('*').eq('company_id', company.id).order('created_at')
    setItems(data || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  async function addItem() {
    const val = label.trim()
    if (!val) return
    await supabase.from('insurance_plan_custom_questions').insert({
      company_id: company.id, plan_id: scope === 'plan' ? planId : null, category, label: val,
    })
    setLabel('')
    load()
  }
  async function removeItem(id) {
    await supabase.from('insurance_plan_custom_questions').delete().eq('id', id)
    load()
  }

  // Only items relevant here: this exact plan's own additions, or ones
  // this company applied to every plan - not another plan's own-only list.
  const relevant = items.filter(q => q.plan_id === planId || q.plan_id === null)

  return (
    <div style={{marginBottom:'14px',background:C.beige,borderRadius:'10px',padding:'12px 14px'}}>
      <div style={{fontSize:'12px',fontWeight:600,color:C.text,marginBottom:'2px'}}>Custom declaration questions</div>
      <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>Add your own items to the questionnaire's condition lists, on top of Medsa's reference list - scoped to just this plan or every plan you sell.</div>
      {loading
        ? <div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>
        : CUSTOM_QUESTION_CATEGORIES.map(([key, title]) => {
            const forCat = relevant.filter(q => q.category === key)
            if (forCat.length === 0) return null
            return (
              <div key={key} style={{marginBottom:'8px'}}>
                <div style={{fontSize:'10.5px',fontWeight:600,color:C.textSub,marginBottom:'4px'}}>{title}</div>
                <div style={{display:'flex',flexWrap:'wrap',gap:'6px'}}>
                  {forCat.map(q => (
                    <div key={q.id} onClick={()=>removeItem(q.id)} style={{padding:'4px 9px',borderRadius:'14px',fontSize:'10.5px',background:q.plan_id?C.green:C.navy,color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',gap:'5px'}}>
                      {q.label}{q.plan_id?'':' (all plans)'}<span style={{fontWeight:700}}>×</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
      <div style={{display:'flex',gap:'6px',marginTop:'6px',flexWrap:'wrap'}}>
        <select value={category} onChange={e=>setCategory(e.target.value)} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'11.5px',background:'#fff',fontFamily:'inherit'}}>
          {CUSTOM_QUESTION_CATEGORIES.map(([key,title])=><option key={key} value={key}>{title}</option>)}
        </select>
        <input value={label} onChange={e=>setLabel(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(e.preventDefault(),addItem())} placeholder="e.g. Sleep apnoea" style={{flex:1,minWidth:'140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        <select value={scope} onChange={e=>setScope(e.target.value)} disabled={!planId} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'11.5px',background:'#fff',fontFamily:'inherit'}}>
          {planId && <option value="plan">This plan only</option>}
          <option value="all">All my plans</option>
        </select>
        <button onClick={addItem} disabled={!label.trim()} style={{padding:'0 14px',background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add</button>
      </div>
    </div>
  )
}

// Self-serve carve-out from the otherwise Medsa-only Plan Manager form
// (readOnly for insurers - see PlanManager's own header comment): Medsa
// is only ever responsible for wiring the decision up, never for writing
// or picking the actual underwriting questions/criteria, so this one
// piece stays insurer-editable even when the rest of the plan is locked.
// Reads/writes insurance_plans directly (self_declare_enabled,
// requires_agent) rather than going through PlanManager's own form
// state, so it works whether or not that form is even reachable.
function SelfDeclareManager({ company, plan, onChanged }) {
  const [enabled,setEnabled]=useState(!!plan.self_declare_enabled)
  const [requiresAgent,setRequiresAgent]=useState(!!plan.requires_agent)
  const [saving,setSaving]=useState(false)

  async function save(nextEnabled, nextRequiresAgent) {
    setSaving(true)
    await supabase.from('insurance_plans').update({ self_declare_enabled: nextEnabled, requires_agent: nextRequiresAgent }).eq('id', plan.id)
    setSaving(false)
    onChanged?.()
  }

  return (
    <div onClick={e=>e.stopPropagation()}>
      <label style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'10px',cursor:'pointer'}}>
        <input type="checkbox" checked={enabled} disabled={saving} onChange={e=>{const v=e.target.checked; setEnabled(v); save(v, requiresAgent)}}/>
        <div>
          <div style={{fontSize:'12px',color:C.text}}>Enable self-serve health declaration &amp; instant quote</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>Off by default for every plan. On: patients can declare health conditions themselves and get an instant automated verdict instead of only "Talk to an agent". Medsa only wires this up - the questions and what counts as a flag are entirely yours to set below.</div>
        </div>
      </label>
      {enabled&&<label style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'10px',cursor:'pointer'}}>
        <input type="checkbox" checked={requiresAgent} disabled={saving} onChange={e=>{const v=e.target.checked; setRequiresAgent(v); save(enabled, v)}}/>
        <div>
          <div style={{fontSize:'12px',color:C.text}}>But still require talking to an agent</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>Keeps the self-serve path hidden for this plan specifically, even with the account-level setting above on.</div>
        </div>
      </label>}
      {enabled&&<CustomQuestionsManager company={company} planId={plan.id}/>}
    </div>
  )
}

// Reusable local-preview + upload widget. Used for a plan's own logo
// (falls back to the company's when unset) and could be reused anywhere
// else a single-image field is needed.
function LogoField({ value, onChange, uploadPath, fallbackUrl, fallbackLabel }) {
  const [uploading, setUploading] = useState(false)
  const inputId = `logo-field-${uploadPath.replace(/[^a-z0-9]/gi,'-')}`
  async function handleFile(file) {
    setUploading(true)
    const path = `${uploadPath}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('clinic-branding').upload(path, file)
    if (!error) {
      const { data } = supabase.storage.from('clinic-branding').getPublicUrl(path)
      onChange(data.publicUrl)
    }
    setUploading(false)
  }
  const shown = value || fallbackUrl
  return (
    <div style={{display:'flex',alignItems:'center',gap:'12px'}}>
      {shown
        ? <img src={shown} alt="" style={{width:'40px',height:'40px',objectFit:'contain',borderRadius:'8px',border:`0.5px solid ${C.border}`,background:'#fff'}}/>
        : <div style={{width:'40px',height:'40px',borderRadius:'8px',border:`1px dashed ${C.border}`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'9px',color:C.textMuted}}>No logo</div>}
      <div style={{flex:1}}>
        {!value&&fallbackUrl&&<div style={{fontSize:'10.5px',color:C.textMuted,marginBottom:'4px'}}>{fallbackLabel}</div>}
        <input type="file" accept="image/*" id={inputId} style={{display:'none'}} onChange={e=>{const f=e.target.files[0]; if(f) handleFile(f)}}/>
        <div style={{display:'flex',gap:'6px'}}>
          <Btn style={{fontSize:'11px',padding:'6px 12px'}} onClick={()=>document.getElementById(inputId).click()} disabled={uploading}>{uploading?'Uploading…':value?'Replace':'Upload'}</Btn>
          {value&&<Btn style={{fontSize:'11px',padding:'6px 12px'}} onClick={()=>onChange('')}>Use company logo</Btn>}
        </div>
      </div>
    </div>
  )
}

// Shows this insurer's own logo to patients - on the horizontally
// scrollable "Policy on file" cards in the patient app. Reuses the same
// Storage bucket + upload pattern as clinic receipt branding.
function CompanyLogoUploader({ company }) {
  const [logoUrl, setLogoUrl] = useState(company.logo_url || null)
  const [uploading, setUploading] = useState(false)

  async function handleFile(file) {
    setUploading(true)
    const path = `insurers/${company.id}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('clinic-branding').upload(path, file)
    if (!error) {
      const { data } = supabase.storage.from('clinic-branding').getPublicUrl(path)
      await supabase.from('insurance_companies').update({ logo_url: data.publicUrl }).eq('id', company.id)
      setLogoUrl(data.publicUrl)
    }
    setUploading(false)
  }

  return (
    <div style={{display:'flex',alignItems:'center',gap:'12px',padding:'14px 16px 0'}}>
      {logoUrl
        ? <img src={logoUrl} alt={`${company.name} logo`} style={{width:'44px',height:'44px',objectFit:'contain',borderRadius:'8px',border:`0.5px solid ${C.border}`,background:'#fff'}}/>
        : <div style={{width:'44px',height:'44px',borderRadius:'8px',border:`1px dashed ${C.border}`,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'9px',color:C.textMuted,textAlign:'center'}}>No logo</div>}
      <div style={{flex:1}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Shown to patients on their held-policy cards</div>
        <input type="file" accept="image/*" id="insurer-logo-upload" style={{display:'none'}} onChange={e=>{const f=e.target.files[0]; if(f) handleFile(f)}}/>
        <Btn style={{fontSize:'11px',padding:'6px 12px'}} onClick={()=>document.getElementById('insurer-logo-upload').click()} disabled={uploading}>{uploading?'Uploading…':logoUrl?'Replace logo':'Upload logo'}</Btn>
      </div>
    </div>
  )
}

// ── PLAN MANAGER ──────────────────────────────────────────────────────────────
// Collapsed per the pivot: the claims-adjudication fields this used to
// share with CoverageRulesManager (copay, deductible, per-category
// limits, overall/room-&-board limits, billing model, network, pre-auth
// threshold) are gone from both forms - Medsa never computes real
// adjudication math now, partnered insurers included (see
// lib/insuranceAdapter.js's ADJUDICATION_ENABLED). What's left here is
// plan COMMERCE, not claims math: name/type/benefits/categories (real
// info, not claims terms), the pricing tiers below (what the plan
// actually costs to buy), and the agent/commission/self-checkout fields
// - none of that is Medsa deciding a claim, it's Medsa selling a
// policy, which the pivot never objected to.
// Self-declare/instant-quote/auto-buy/self-serve-checkout shelved per
// your call (Nov 12) - Medsa doesn't decide or calculate for a patient,
// an agent does, using their own real-world skill. Those fields stay
// real and untouched on insurance_plans (frozen, not dropped, same
// convention as every other shelved field in this codebase) but this
// form no longer renders or writes them.
const PLAN_MANAGER_EMPTY_FORM = {
  plan_name:'', plan_type:'', key_benefits:'', deductible_label:'',
  covered_categories:[], policy_document_path:'',
  commission_rate_pct:'', insurer_flags:[], additional_terms:'',
  logo_url:'', patient_facing_description:'',
}
// readOnly: left defined for a future "we're not ready to let this
// insurer touch it yet" case, but nothing passes it true anymore -
// insurers upload and edit their own catalog now (insurerSelfServe,
// below), the same real form medsa-admin's own Plans tab uses
// (AdminPlansTab, picks a company first), so there's exactly one form,
// not two to keep in sync.
// insurerSelfServe: true only from the insurer's own portal - kept as a
// prop for the "created_by" audit trail below, nothing else now.
// Dropped, per your call: a NEW plan used to land as 'pending_review'
// until Medsa clicked "Approve & publish" - a safeguard against an
// insurer typing arbitrary numbers into a manual form. That manual form
// is gone; every plan now comes straight from an uploaded brochure (the
// insurer's own real document, read by AI, same trust level as a signed
// contract on file), so there's nothing left for a second human read of
// the same PDF to catch. Every new plan goes 'active' immediately now.
export function PlanManager({ company, readOnly=false, insurerSelfServe=false }) {
  const [plans,setPlans]=useState([])
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(true)
  const [creating,setCreating]=useState(false)
  const [saving,setSaving]=useState(false)
  const [editingId,setEditingId]=useState(null)
  const [form,setForm]=useState(PLAN_MANAGER_EMPTY_FORM)
  const [customFlag,setCustomFlag]=useState('')
  const [generatingDescription,setGeneratingDescription]=useState(false)
  const [descriptionError,setDescriptionError]=useState(null)
  const [tiers,setTiers]=useState([{ age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
  const [expandedPlanId,setExpandedPlanId]=useState(null)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_plans').select('*, insurance_plan_pricing_tiers(*)').eq('company_name',company.name).order('created_at',{ascending:false})
    setPlans(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  function updateTier(i, field, value) {
    setTiers(t => t.map((tier,idx) => idx===i ? {...tier, [field]: value} : tier))
  }
  function addTier() {
    setTiers(t => [...t, { age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
  }
  function removeTier(i) {
    setTiers(t => t.filter((_,idx)=>idx!==i))
  }
  // The insurer's own "always flag this" list - separate from covered
  // categories, matched against a patient's declared/history conditions
  // by lib/planSuitability.js regardless of the plan's own coverage
  // terms. Free-text since this is the insurer naming whatever they
  // personally want a human to see, not a fixed list Medsa controls.
  function addFlag() {
    const val = customFlag.trim()
    if (!val || form.insurer_flags.includes(val)) return
    setForm(f => ({ ...f, insurer_flags: [...f.insurer_flags, val] }))
    setCustomFlag('')
  }
  function removeFlag(val) {
    setForm(f => ({ ...f, insurer_flags: f.insurer_flags.filter(x=>x!==val) }))
  }
  // Parking Lot item, built: a patient reading about this plan shouldn't
  // have to leave Medsa's experience to read the insurer's own PDF -
  // writes Medsa's own patient-facing description from whatever's
  // already typed above (name/type/benefits/categories/terms), nothing
  // new to upload. Proposal only - lands in the textarea below for you
  // to review and edit, same as every other AI draft in this app.
  async function generateDescription() {
    if (!form.plan_name.trim()) return
    setGeneratingDescription(true); setDescriptionError(null)
    try {
      const res = await fetch('/api/insurer/generate_plan_description', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          planName: form.plan_name, planType: form.plan_type,
          keyBenefits: form.key_benefits, coveredCategories: form.covered_categories,
          additionalTerms: form.additional_terms,
        }),
      })
      const data = await res.json()
      if (!res.ok) { setDescriptionError(data.error || 'Could not generate a description.'); setGeneratingDescription(false); return }
      setForm(f => ({ ...f, patient_facing_description: data.draft }))
    } catch {
      setDescriptionError('Could not reach the server - try again.')
    }
    setGeneratingDescription(false)
  }
  function buildAutoFillTerms(f) {
    const lines = []
    if (f.covered_categories.length>0) lines.push(`This plan covers: ${f.covered_categories.join(', ')}.`)
    return lines.join('\n')
  }

  function startCreate() {
    setEditingId(null)
    setForm(PLAN_MANAGER_EMPTY_FORM)
    setTiers([{ age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
    setCreating(true)
    scrollFormIntoView('plan-manager-form')
  }
  function startEdit(plan) {
    setEditingId(plan.id)
    setForm({
      plan_name: plan.plan_name||'', plan_type: plan.plan_type||'', key_benefits: plan.key_benefits||'',
      deductible_label: plan.deductible_label||'',
      covered_categories: plan.covered_categories||[],
      policy_document_path: plan.policy_document_path||'',
      commission_rate_pct: plan.commission_rate_pct!=null ? String(plan.commission_rate_pct) : '',
      insurer_flags: plan.insurer_flags||[],
      additional_terms: plan.additional_terms||'',
      logo_url: plan.logo_url||'',
      patient_facing_description: plan.patient_facing_description||'',
    })
    const existingTiers = (plan.insurance_plan_pricing_tiers||[]).sort((a,b)=>a.age_min-b.age_min)
    setTiers(existingTiers.length>0
      ? existingTiers.map(t=>({ age_min:String(t.age_min), age_max:String(t.age_max), monthly_premium:String(t.monthly_premium), semi_private_premium:t.semi_private_premium!=null?String(t.semi_private_premium):'', private_premium:t.private_premium!=null?String(t.private_premium):'', annual_limit:t.annual_limit!=null?String(t.annual_limit):'' }))
      : [{ age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
    setCreating(true)
    scrollFormIntoView('plan-manager-form')
  }

  // Document auto-fill found more than one deductible option (and/or, for
  // a multi-level brochure like Bupa Hero's Core-through-Deluxe-Pro range,
  // more than one plan LEVEL) in the same premium table - rather than
  // force a choice of just one, create every combination as its own plan
  // straight away (each is a real, separately priced product a patient
  // picks between - but a level is still an option on the SAME base
  // product, same as a deductible choice, never a different product;
  // both labels just combine into one display string here, reusing the
  // existing deductible_label column rather than adding a new one).
  // Deliberately plain: plan_type/key_benefits/terms only, no commission/
  // self-declare/checkout settings - those apply per-plan and the insurer
  // sets them from "Your listed plans" below once these land, same as
  // editing any other auto-filled plan.
  async function createPlansFromVariants(basePlanName, baseExtracted, variants) {
    for (const v of variants) {
      const optionLabel = [v.plan_tier_label, v.deductible_label].filter(Boolean).join(' · ')
      const name = optionLabel ? `${basePlanName} (${optionLabel})` : basePlanName
      const { data: newPlan } = await supabase.from('insurance_plans').insert({
        company_name: company.name, plan_name: name, deductible_label: optionLabel || null,
        plan_type: baseExtracted.plan_type || null, key_benefits: baseExtracted.key_benefits || null,
        covered_categories: baseExtracted.covered_categories || [],
        patient_facing_description: baseExtracted.patient_facing_description || null,
        additional_terms: baseExtracted.additional_terms || null,
        status: 'active',
        created_by: insurerSelfServe ? company.name : null,
      }).select().maybeSingle()
      if (newPlan && v.pricing_tiers?.length) {
        await supabase.from('insurance_plan_pricing_tiers').insert(v.pricing_tiers.map(t => ({
          plan_id: newPlan.id, age_min: t.age_min, age_max: t.age_max, monthly_premium: t.monthly_premium,
          semi_private_premium: t.semi_private_premium ?? null, private_premium: t.private_premium ?? null,
        })))
      }
    }
    setCreating(false); setEditingId(null)
    setForm(PLAN_MANAGER_EMPTY_FORM)
    setTiers([{ age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
    load()
  }

  async function handleSubmit() {
    const validTiers = tiers.filter(t => t.age_min!=='' && t.age_max!=='' && t.monthly_premium!=='')
    if (!form.plan_name || validTiers.length===0) return
    setSaving(true)
    const payload = {
      plan_name: form.plan_name, plan_type: form.plan_type || null,
      key_benefits: form.key_benefits || null,
      covered_categories: form.covered_categories,
      // Deliberately NOT writing copay_rate/annual_deductible_hkd/
      // overall_annual_limit_hkd/room_board_daily_limit_hkd/network_type/
      // preauth_threshold_hkd/category_limits/billing_model/pre_existing_
      // condition_policy/waiting_period_days anymore - Medsa doesn't
      // adjudicate claims for anyone now (lib/insuranceAdapter.js's
      // ADJUDICATION_ENABLED), partnered insurers included. Those columns
      // stay real on the table and just go untouched/null going forward.
      policy_document_path: form.policy_document_path || null,
      policy_document_uploaded_at: form.policy_document_path ? new Date().toISOString() : null,
      deductible_label: form.deductible_label || null,
      // Real gap: an agent's own commission on a policy was a free-text
      // field THEY typed, with Medsa's referral fee capped against
      // whatever number they entered - backwards, since commission is
      // the insurer's own rate, not something an agent gets to declare.
      // Set once here, it now feeds every quote/policy for this plan.
      commission_rate_pct: form.commission_rate_pct!=='' ? parseFloat(form.commission_rate_pct) : null,
      insurer_flags: form.insurer_flags,
      additional_terms: form.additional_terms || null,
      logo_url: form.logo_url || null,
      patient_facing_description: form.patient_facing_description || null,
    }
    let planId = editingId
    if (editingId) {
      await supabase.from('insurance_plans').update(payload).eq('id', editingId)
      await supabase.from('insurance_plan_pricing_tiers').delete().eq('plan_id', editingId)
    } else {
      const { data: newPlan } = await supabase.from('insurance_plans').insert({
        ...payload, company_name: company.name,
        status: 'active',
        created_by: insurerSelfServe ? company.name : null,
      }).select().maybeSingle()
      planId = newPlan?.id
    }
    if (planId) {
      await supabase.from('insurance_plan_pricing_tiers').insert(
        validTiers.map(t => ({
          plan_id: planId, age_min: parseInt(t.age_min), age_max: parseInt(t.age_max),
          monthly_premium: parseFloat(t.monthly_premium),
          // Optional - left blank, a ward class is purely descriptive
          // (today's behavior); set, it's a real price difference the
          // patient sees live when picking a ward class at purchase.
          semi_private_premium: t.semi_private_premium!=='' ? parseFloat(t.semi_private_premium) : null,
          private_premium: t.private_premium!=='' ? parseFloat(t.private_premium) : null,
          annual_limit: t.annual_limit ? parseFloat(t.annual_limit) : null,
        }))
      )
    }
    setSaving(false); setCreating(false); setEditingId(null)
    setForm(PLAN_MANAGER_EMPTY_FORM)
    setTiers([{ age_min:'', age_max:'', monthly_premium:'', semi_private_premium:'', private_premium:'', annual_limit:'' }])
    load()
  }

  // Real gap this closes: the only way to register a new plan was a
  // button buried under the full list of existing ones - scroll past
  // everything already listed just to add another. Moved to the top,
  // with the create form opening right there too (not left pointing at
  // a form that would render far below where the tap happened).
  const filteredPlans = plans.filter(p => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [p.plan_name, p.plan_type].filter(Boolean).some(s => s.toLowerCase().includes(q))
  })

  return (
    <div style={{background:C.beige,flex:1}}>
      <CompanyLogoUploader company={company}/>
      {readOnly&&<div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}>Medsa adds and edits your plan listings - contact your Medsa account manager with new plans or changes to existing ones. This is a read-only view of what's currently registered.</div>
      </div>}
      {insurerSelfServe&&<div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}>A new plan you add needs a quick Medsa review before patients can see it - you'll see it marked "Pending review" until then. Editing an already-published plan goes live immediately.</div>
      </div>}
      {(!readOnly||insurerSelfServe)&&!creating&&<div style={{padding:'16px 16px 0'}}>
        <Btn variant="navy" style={{width:'100%'}} onClick={startCreate}>+ Add new plan</Btn>
      </div>}
      {(!readOnly||insurerSelfServe)&&creating&&(
        <div id="plan-manager-form">
        <Card style={{margin:'16px 16px 0',padding:'16px'}}>
          <div style={{fontSize:'14px',fontWeight:600,marginBottom:'14px'}}>{editingId?'Edit plan listing':'New plan listing'}</div>
          <DocumentAutoFillCard form={form} setForm={setForm} tiers={tiers} setTiers={setTiers} uploadPathPrefix={`insurers/${company.id}/plans`} onCreateVariantPlans={createPlansFromVariants}/>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Plan name</div>
            <input value={form.plan_name} onChange={e=>setForm(f=>({...f,plan_name:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. AIA Gold Health"/>
          </div>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Plan type</div>
            <input value={form.plan_type} onChange={e=>setForm(f=>({...f,plan_type:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. Comprehensive, Critical illness"/>
          </div>
          <div style={{marginBottom:'14px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Plan logo</div>
            <LogoField value={form.logo_url} onChange={v=>setForm(f=>({...f,logo_url:v}))} uploadPath={`insurers/${company.id}/plans/${editingId||'new'}`} fallbackUrl={company.logo_url} fallbackLabel="Using your company logo by default"/>
          </div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Pricing tiers - real pricing varies by age, so at least one tier is required. Semi-private/private premiums are optional - leave blank and that ward class stays the same price as General.</div>
          {tiers.map((tier,i)=>(
            <div key={i} style={{background:C.beige,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px',marginBottom:'8px'}}>
              <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
                <input type="number" value={tier.age_min} onChange={e=>updateTier(i,'age_min',e.target.value)} placeholder="Age from" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
                <input type="number" value={tier.age_max} onChange={e=>updateTier(i,'age_max',e.target.value)} placeholder="Age to (120 for +)" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              </div>
              <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
                <input type="number" value={tier.monthly_premium} onChange={e=>updateTier(i,'monthly_premium',e.target.value)} placeholder="General ward HK$/mo" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
                <input type="number" value={tier.annual_limit} onChange={e=>updateTier(i,'annual_limit',e.target.value)} placeholder="Annual limit (optional)" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
                {tiers.length>1&&<button onClick={()=>removeTier(i)} style={{padding:'0 10px',background:C.redLight,color:C.red,border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>×</button>}
              </div>
              <div style={{display:'flex',gap:'6px'}}>
                <input type="number" value={tier.semi_private_premium} onChange={e=>updateTier(i,'semi_private_premium',e.target.value)} placeholder="Semi-private HK$/mo (optional)" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
                <input type="number" value={tier.private_premium} onChange={e=>updateTier(i,'private_premium',e.target.value)} placeholder="Private HK$/mo (optional)" style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              </div>
            </div>
          ))}
          <button onClick={addTier} style={{width:'100%',padding:'8px',background:C.beige,border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer',marginBottom:'12px'}}>+ Add another age tier</button>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>What's covered (key benefits)</div>
            <textarea value={form.key_benefits} onChange={e=>setForm(f=>({...f,key_benefits:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',resize:'none',boxSizing:'border-box'}} rows={3} placeholder="Hospitalisation, outpatient, specialist, dental…"/>
          </div>
          <div style={{marginBottom:'12px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px'}}>
              <div style={{fontSize:'12px',color:C.textSub}}>Patient-facing description - shown instead of linking patients out to your own site</div>
              <div onClick={generatingDescription?undefined:generateDescription} style={{fontSize:'11px',fontWeight:600,color:generatingDescription?C.textMuted:C.navy,cursor:form.plan_name.trim()?'pointer':'default',whiteSpace:'nowrap'}}>{generatingDescription?'Writing…':'✨ Generate with AI'}</div>
            </div>
            <textarea value={form.patient_facing_description} onChange={e=>setForm(f=>({...f,patient_facing_description:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',resize:'none',boxSizing:'border-box'}} rows={5} placeholder="A short, plain-language description patients see on this plan - write your own, or generate a draft above from what you've already entered."/>
            {descriptionError&&<div style={{fontSize:'11px',color:C.red,marginTop:'4px'}}>{descriptionError}</div>}
          </div>
          <BasicCategoriesSection form={form} setForm={setForm}/>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Deductible (optional) - if your brochure covers several deductible options, upload it once and use "Create all as separate plans" above; this field just labels which one THIS listing is</div>
            <input value={form.deductible_label} onChange={e=>setForm(f=>({...f,deductible_label:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. Deductible HKD8,800"/>
          </div>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Commission rate (%) - what you pay an agent on this plan</div>
            <input type="number" value={form.commission_rate_pct} onChange={e=>setForm(f=>({...f,commission_rate_pct:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. 20"/>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Set by you, not the agent - it now computes automatically on every quote for this plan, and Medsa's referral fee is capped at 50% of it. Leave blank if not set yet; an agent quoting this plan sees "not set by insurer" until it is.</div>
          </div>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Always flag for review</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Anything a patient declares that matches one of these forces a "needs review" verdict for the underwriter, regardless of the plan's own coverage terms above - your own call on what always needs a human, not something Medsa or an agent overrides.</div>
            <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'8px'}}>
              {form.insurer_flags.map(flag=>(
                <div key={flag} onClick={()=>removeFlag(flag)} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',background:C.amber,color:'#fff',cursor:'pointer',display:'flex',alignItems:'center',gap:'6px'}}>{flag}<span style={{fontWeight:700}}>×</span></div>
              ))}
            </div>
            <div style={{display:'flex',gap:'6px'}}>
              <input value={customFlag} onChange={e=>setCustomFlag(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(e.preventDefault(),addFlag())} placeholder="e.g. extreme sports, age over 65" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              <button onClick={addFlag} disabled={!customFlag.trim()} style={{padding:'0 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add</button>
            </div>
          </div>
          {/* Real gap this closes: the previous "upload a contract for
              patients to e-sign" feature made Medsa the custodian of a
              real legal document, which isn't a role it wants - this is
              just the insurer's own terms in their own words, shown to a
              patient/agent before a policy is issued, no document upload
              or signature involved. Auto-fill drafts a starting paragraph
              from the structured fields already on this form; the insurer
              edits it into whatever wording they actually want to use. */}
          <div style={{marginBottom:'12px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px'}}>
              <div style={{fontSize:'12px',color:C.textSub}}>Terms shown to patients before they buy</div>
              <span onClick={()=>setForm(f=>({...f,additional_terms:buildAutoFillTerms(f)}))} style={{fontSize:'11px',color:C.green,cursor:'pointer',fontWeight:600}}>Auto-fill from plan details</span>
            </div>
            <textarea value={form.additional_terms} onChange={e=>setForm(f=>({...f,additional_terms:e.target.value}))} rows={5} placeholder="e.g. exclusions, what counts as a pre-existing condition, how claims are assessed…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box',resize:'vertical'}}/>
          </div>
          {/* Real bug found live-testing: a plan with no pricing tier yet
              (e.g. one created before a tier was added, or where tiers
              got cleared) left Save permanently disabled with zero
              explanation - toggling an unrelated setting like "Buy
              immediately on a clean verdict" looked like it silently did
              nothing, since there was nothing to click. */}
          {!tiers.some(t=>t.age_min!==''&&t.age_max!==''&&t.monthly_premium!=='')&&<div style={{fontSize:'11px',color:C.amber,marginBottom:'8px'}}>Add at least one pricing tier above (age range + monthly premium) before you can save.</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>{setCreating(false);setEditingId(null)}}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1}} onClick={handleSubmit} disabled={saving||!form.plan_name||!tiers.some(t=>t.age_min!==''&&t.age_max!==''&&t.monthly_premium!=='')}>{saving?'Saving…':editingId?'Save changes':'Submit plan'}</Btn>
          </div>
        </Card>
        </div>
      )}
      <SecLabel>Your listed plans</SecLabel>
      <div style={{padding:'0 16px 10px'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search plans by name or type…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filteredPlans.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{plans.length===0?'No plans listed yet.':'No plans match your search.'}</div>}
      {!loading&&filteredPlans.map((p)=>(
        <Card key={p.id} style={{padding:'14px 16px',cursor:'pointer'}} onClick={()=>setExpandedPlanId(expandedPlanId===p.id?null:p.id)}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{p.plan_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_type||'—'}{p.deductible_label?` · ${p.deductible_label}`:''}</div>
            </div>
            <div style={{display:'flex',alignItems:'center',gap:'8px',flexShrink:0}}>
              {p.sponsored&&<span style={{fontSize:'10px',background:C.amberLight,color:C.amber,padding:'2px 8px',borderRadius:'20px',fontWeight:600}}>Sponsored</span>}
              {/* 'pending_review' is a dead status now (see PlanManager's
                  header comment) - no code path writes it anymore, but a
                  plan from before that change could still carry it, so
                  the badge/approve action below stays as a safety net. */}
              {p.status==='pending_review'&&<span style={{fontSize:'10px',background:C.amberLight,color:C.amber,padding:'2px 8px',borderRadius:'20px',fontWeight:600,whiteSpace:'nowrap'}}>Pending review</span>}
              {(!readOnly||insurerSelfServe)&&<span onClick={e=>{e.stopPropagation();startEdit(p)}} style={{fontSize:'11px',color:C.blue,cursor:'pointer'}}>Edit</span>}
            </div>
          </div>
          {p.status==='pending_review'&&!insurerSelfServe&&!readOnly&&
            <Btn variant="primary" style={{width:'100%',marginBottom:'8px',fontSize:'12px',padding:'8px'}} onClick={async e=>{e.stopPropagation(); await supabase.from('insurance_plans').update({status:'active'}).eq('id',p.id); load()}}>✓ Approve & publish</Btn>}
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>
            {p.commission_rate_pct!=null ? `${p.commission_rate_pct}% commission` : 'Commission not set'}{p.additional_terms?' · Terms set':' · No terms yet'}{(p.insurer_flags||[]).length>0?` · ${p.insurer_flags.length} flag${p.insurer_flags.length===1?'':'s'}`:''}
          </div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>
            {(p.insurance_plan_pricing_tiers||[]).length===0
              ? <span style={{color:C.red}}>No pricing tiers entered</span>
              : p.insurance_plan_pricing_tiers.sort((a,b)=>a.age_min-b.age_min).map(t=>`Age ${t.age_min}-${t.age_max}: HK$${t.monthly_premium}/mo`).join(' · ')}
          </div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>{(p.covered_categories||[]).length>0 ? p.covered_categories.join(', ') : 'No covered categories set - claims won\'t match against this plan'}</div>
          <div style={{fontSize:'11px',color:C.blue}}>{expandedPlanId===p.id?'▾':'▸'} Riders & deductible options</div>
          {expandedPlanId===p.id&&<div onClick={e=>e.stopPropagation()}><PlanExtrasManager plan={p} onChanged={load}/></div>}
        </Card>
      ))}
    </div>
  )
}

// ── COVERAGE RULES (self-serve, unpartnered / TPA-claims-only insurers) ──────
// The lightweight counterpart to Plan Manager, for an insurer with no
// relationship to Medsa's marketplace at all - registers just enough
// (copay rate, deductible, covered categories) for the adjudication
// engine to calculate real claims against their plan, with none of the
// marketplace machinery (pricing tiers for agents to sell, sponsorship,
// riders). self_serve_only:true keeps these out of patient/agent-facing
// plan browsing - they never agreed to be sold on Medsa, only to have
// claims processed. Same insurance_plans table, same adjudication engine,
// deliberately smaller form.
const COVERAGE_RULE_CATEGORIES = ['Hospitalisation','Outpatient','Specialist','Labs & imaging','Dental (basic)','Surgery','Travel emergency','Mental health','Critical illness lump sum']
const NETWORK_TYPES = [['any_licensed','Any licensed clinic/hospital'],['panel_only','Panel providers only'],['hong_kong_only','Hong Kong only'],['asia_pacific','Asia-Pacific'],['worldwide','Worldwide']]
const PRE_EXISTING_POLICIES = [['excluded','Excluded permanently'],['covered_after_waiting','Covered after waiting period'],['covered','Covered from day one']]

// ── Shared claims-adjudication fields (UX audit item 5) ──────────────────────
// Real gap found live-testing: Plan Manager (partnered insurers) and
// Coverage Rules (unpartnered/TPA-tier) were two completely separately-
// built forms for "describe a plan's claims terms" - and they'd actually
// drifted to cover DIFFERENT fields, not just look different. Coverage
// Rules had per-category limits, pre-authorization threshold, network
// type, and AI document auto-fill; Plan Manager had none of them, which
// means a fully partnered insurer's plan - the ones actually sold on the
// marketplace - was adjudicating claims with LESS accuracy than an
// unpartnered one's. This is the one shared section both forms now
// render, so a field added here helps every plan, not just one tier's.
function mergeExtractedIntoForm(prevForm, extracted) {
  const category_limits = { ...prevForm.category_limits }
  const covered_categories = [...prevForm.covered_categories]
  for (const cl of (extracted.category_limits||[])) {
    if (!covered_categories.includes(cl.category)) covered_categories.push(cl.category)
    category_limits[cl.category] = {
      annual_limit_hkd: cl.annual_limit_hkd!=null ? String(cl.annual_limit_hkd) : (category_limits[cl.category]?.annual_limit_hkd||''),
      per_visit_limit_hkd: cl.per_visit_limit_hkd!=null ? String(cl.per_visit_limit_hkd) : (category_limits[cl.category]?.per_visit_limit_hkd||''),
      requires_preauth: !!cl.requires_preauth, requires_referral: !!cl.requires_referral,
    }
  }
  for (const cat of (extracted.covered_categories||[])) {
    if (!covered_categories.includes(cat)) covered_categories.push(cat)
    if (!category_limits[cat]) category_limits[cat] = { annual_limit_hkd:'', per_visit_limit_hkd:'', requires_preauth:false, requires_referral:false }
  }
  return {
    ...prevForm,
    plan_name: extracted.plan_name || prevForm.plan_name,
    copay_rate: extracted.copay_rate_pct!=null ? String(extracted.copay_rate_pct) : prevForm.copay_rate,
    annual_deductible_hkd: extracted.annual_deductible_hkd!=null ? String(extracted.annual_deductible_hkd) : prevForm.annual_deductible_hkd,
    overall_annual_limit_hkd: extracted.overall_annual_limit_hkd!=null ? String(extracted.overall_annual_limit_hkd) : prevForm.overall_annual_limit_hkd,
    room_board_daily_limit_hkd: extracted.room_board_daily_limit_hkd!=null ? String(extracted.room_board_daily_limit_hkd) : prevForm.room_board_daily_limit_hkd,
    network_type: extracted.network_type || prevForm.network_type,
    waiting_period_days: extracted.waiting_period_days!=null ? String(extracted.waiting_period_days) : prevForm.waiting_period_days,
    pre_existing_condition_policy: extracted.pre_existing_condition_policy || prevForm.pre_existing_condition_policy,
    preauth_threshold_hkd: extracted.preauth_threshold_hkd!=null ? String(extracted.preauth_threshold_hkd) : prevForm.preauth_threshold_hkd,
    covered_categories, category_limits,
    // Real gap found testing the self-serve upload flow: these three are
    // the fields PlanManager's own real, live form actually saves and
    // shows to patients (key_benefits, plan_type) or shows before
    // purchase (additional_terms) - everything above this line is a
    // CoverageRulesManager claims-adjudication field, and that form isn't
    // reachable by any insurer anymore (see its own shelving comment).
    // Without these three, uploading a brochure here silently extracted
    // numbers nobody could see or save - the insurer still had to retype
    // the one thing a brochure actually has a lot of: its own wording.
    plan_type: extracted.plan_type || prevForm.plan_type,
    key_benefits: extracted.key_benefits || prevForm.key_benefits,
    additional_terms: extracted.additional_terms || prevForm.additional_terms,
    // The brochure upload is now the WHOLE plan-creation step (your call,
    // Nov 12) - these two used to need a second manual pass (writing the
    // patient-facing blurb yourself, typing a deductible label) that the
    // document already answers directly.
    patient_facing_description: extracted.patient_facing_description || prevForm.patient_facing_description,
    deductible_label: [extracted.pricing_variants?.[0]?.plan_tier_label, extracted.pricing_variants?.[0]?.deductible_label].filter(Boolean).join(' · ') || prevForm.deductible_label,
  }
}

// A document's pricing_variants rows come back as numbers; the tier
// editor's inputs are controlled strings, same shape PlanManager already
// uses when loading an existing plan's tiers for editing.
function variantToTierRows(variant) {
  return (variant.pricing_tiers||[]).map(t => ({
    age_min: t.age_min!=null?String(t.age_min):'', age_max: t.age_max!=null?String(t.age_max):'',
    monthly_premium: t.monthly_premium!=null?String(t.monthly_premium):'',
    semi_private_premium: t.semi_private_premium!=null?String(t.semi_private_premium):'',
    private_premium: t.private_premium!=null?String(t.private_premium):'',
    annual_limit: '',
  }))
}

function DocumentAutoFillCard({ form, setForm, tiers, setTiers, uploadPathPrefix, onCreateVariantPlans }) {
  const [docFile,setDocFile]=useState(null)
  const [uploadingDoc,setUploadingDoc]=useState(false)
  const [parsingDoc,setParsingDoc]=useState(false)
  const [docError,setDocError]=useState(null)
  const [autoFilledNote,setAutoFilledNote]=useState(null)
  // Set only when the document covered more than one deductible/excess
  // option - each one is a separate plan listing (see this file's own
  // comment on why), so there's a real choice to make rather than one
  // obvious thing to fill in.
  const [extraVariants,setExtraVariants]=useState(null)
  const [creatingVariants,setCreatingVariants]=useState(false)

  async function handleUploadDoc() {
    if (!docFile) return
    setUploadingDoc(true); setDocError(null); setAutoFilledNote(null); setExtraVariants(null)
    try {
      const path = `${uploadPathPrefix}/${Date.now()}-${docFile.name}`
      const { error: upErr } = await supabase.storage.from('policy-contracts').upload(path, docFile)
      if (upErr) throw upErr
      setForm(f => ({ ...f, policy_document_path: path }))
      setParsingDoc(true)
      const res = await fetch('/api/insurer/parse_plan_document', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ documentPath: path }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not read this document')
      setForm(f => mergeExtractedIntoForm(f, json.extracted))
      const variants = json.extracted.pricing_variants || []
      const rowCount = variants.reduce((n,v)=>n+(v.pricing_tiers?.length||0), 0)
      if (variants.length > 0) setTiers(variantToTierRows(variants[0]))
      let note = 'Filled in from your document - review every field before saving, nothing here was applied automatically.'
      if (rowCount > 0) note += ` Found ${rowCount} age-band pricing row${rowCount===1?'':'s'}${variants.length>1?` across ${variants.length} plan option${variants.length===1?'':'s'}`:''} - no need to type these in by hand.`
      setAutoFilledNote(note)
      if (variants.length > 1) setExtraVariants({ base: json.extracted, variants })
    } catch (e) {
      setDocError(e.message)
    } finally {
      setUploadingDoc(false); setParsingDoc(false)
    }
  }

  async function handleCreateAllVariants() {
    if (!extraVariants) return
    setCreatingVariants(true)
    await onCreateVariantPlans(form.plan_name || extraVariants.base.plan_name, extraVariants.base, extraVariants.variants)
    setCreatingVariants(false)
    setExtraVariants(null)
  }

  return (
    <div style={{background:C.beige,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px',marginBottom:'14px'}}>
      <div style={{fontSize:'12px',fontWeight:600,marginBottom:'6px'}}>✨ Auto-fill from your policy document</div>
      <div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px',lineHeight:1.5}}>Upload the real plan/policy document, including its premium table if it has one (PDF or a clear photo) - every field below AND the age-banded pricing tiers get proposed from it. Review before saving, nothing is applied automatically.</div>
      <div style={{display:'flex',gap:'6px'}}>
        <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={e=>setDocFile(e.target.files?.[0]||null)} style={{flex:1,fontSize:'11px'}}/>
        <Btn variant="navy" style={{flexShrink:0}} onClick={handleUploadDoc} disabled={!docFile||uploadingDoc||parsingDoc}>{uploadingDoc?'Uploading…':parsingDoc?'Reading…':'Upload & fill'}</Btn>
      </div>
      {docError&&<div style={{fontSize:'11px',color:C.red,marginTop:'8px'}}>{docError}</div>}
      {autoFilledNote&&<div style={{fontSize:'11px',color:C.green,marginTop:'8px'}}>{autoFilledNote}</div>}
      {form.policy_document_path&&!docError&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'8px'}}>Document on file - will be saved with this plan.</div>}
      {extraVariants&&<div style={{marginTop:'10px',background:'#fff',border:`1px solid ${C.border}`,borderRadius:'8px',padding:'10px'}}>
        <div style={{fontSize:'11.5px',color:C.text,lineHeight:1.5,marginBottom:'8px'}}>This document covers <b>{extraVariants.variants.length} plan options</b> (a plan level, a deductible choice, or both combined - still one product, just a lot of ways to buy it), each with its own full pricing table. The form below is filled in with the first one ({[extraVariants.variants[0].plan_tier_label, extraVariants.variants[0].deductible_label].filter(Boolean).join(' · ')||'no options stated'}) - rename it yourself if you're keeping just this one, or create all {extraVariants.variants.length} as separate plans in one go (each named after its own option combination, all landing below for you to review/edit/publish same as any other plan).</div>
        <Btn variant="navy" style={{width:'100%'}} onClick={handleCreateAllVariants} disabled={creatingVariants}>{creatingVariants?'Creating…':`Create all ${extraVariants.variants.length} options as separate plans`}</Btn>
      </div>}
    </div>
  )
}

function AdjudicationFieldsSection({ form, setForm }) {
  const [customCategory,setCustomCategory]=useState('')

  function toggleCategory(cat) {
    setForm(f => {
      const has = f.covered_categories.includes(cat)
      const covered_categories = has ? f.covered_categories.filter(c=>c!==cat) : [...f.covered_categories, cat]
      const category_limits = {...f.category_limits}
      if (has) delete category_limits[cat]
      else category_limits[cat] = category_limits[cat] || { annual_limit_hkd:'', per_visit_limit_hkd:'', requires_preauth:false, requires_referral:false }
      return { ...f, covered_categories, category_limits }
    })
  }
  function updateCategoryLimit(cat, key, value) {
    setForm(f => ({ ...f, category_limits: { ...f.category_limits, [cat]: { ...f.category_limits[cat], [key]: value } } }))
  }
  function addCustomCategory() {
    const val = customCategory.trim()
    if (!val || form.covered_categories.includes(val)) return
    setForm(f => ({ ...f, covered_categories: [...f.covered_categories, val], category_limits: { ...f.category_limits, [val]: { annual_limit_hkd:'', per_visit_limit_hkd:'', requires_preauth:false, requires_referral:false } } }))
    setCustomCategory('')
  }

  return (
    <>
      <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
        <div style={{flex:1}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Copay rate (%)</div>
          <input type="number" value={form.copay_rate} onChange={e=>setForm(f=>({...f,copay_rate:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. 10"/>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Annual deductible (HK$)</div>
          <input type="number" value={form.annual_deductible_hkd} onChange={e=>setForm(f=>({...f,annual_deductible_hkd:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. 500"/>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Leave blank and claims default to a HK$500/year deductible. Enter 0 for no deductible.</div>
        </div>
      </div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Covered categories</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
        {COVERAGE_RULE_CATEGORIES.map(cat=>(
          <div key={cat} onClick={()=>toggleCategory(cat)} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',cursor:'pointer',background:form.covered_categories.includes(cat)?C.green:C.card,color:form.covered_categories.includes(cat)?'#fff':C.textSub}}>{cat}</div>
        ))}
      </div>
      <div style={{display:'flex',gap:'6px',marginBottom:'10px'}}>
        <input value={customCategory} onChange={e=>setCustomCategory(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(e.preventDefault(),addCustomCategory())} placeholder="Other category (type your own)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        <button onClick={addCustomCategory} disabled={!customCategory.trim()} style={{padding:'0 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add</button>
      </div>
      {form.covered_categories.filter(c=>!COVERAGE_RULE_CATEGORIES.includes(c)).length>0&&<div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'14px'}}>
        {form.covered_categories.filter(c=>!COVERAGE_RULE_CATEGORIES.includes(c)).map(cat=>(
          <div key={cat} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',background:C.green,color:'#fff',display:'flex',alignItems:'center',gap:'6px'}}>
            {cat}<span onClick={()=>toggleCategory(cat)} style={{cursor:'pointer',fontWeight:700}}>×</span>
          </div>
        ))}
      </div>}

      {form.covered_categories.length>0&&<>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Per-category limits (optional - leave blank for uncapped)</div>
        {form.covered_categories.map(cat=>{
          const cl = form.category_limits[cat] || { annual_limit_hkd:'', per_visit_limit_hkd:'', requires_preauth:false, requires_referral:false }
          return (
            <div key={cat} style={{background:C.beige,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px',marginBottom:'8px'}}>
              <div style={{fontSize:'11px',fontWeight:600,marginBottom:'6px'}}>{cat}</div>
              <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
                <input type="number" value={cl.annual_limit_hkd} onChange={e=>updateCategoryLimit(cat,'annual_limit_hkd',e.target.value)} placeholder="Annual cap (HK$)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'7px 9px',fontSize:'11px',background:C.card,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
                <input type="number" value={cl.per_visit_limit_hkd} onChange={e=>updateCategoryLimit(cat,'per_visit_limit_hkd',e.target.value)} placeholder="Per-visit cap (HK$)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'7px 9px',fontSize:'11px',background:C.card,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              </div>
              <div style={{display:'flex',gap:'14px'}}>
                <label style={{fontSize:'11px',color:C.textSub,display:'flex',alignItems:'center',gap:'5px',cursor:'pointer'}}><input type="checkbox" checked={cl.requires_preauth} onChange={e=>updateCategoryLimit(cat,'requires_preauth',e.target.checked)}/>Needs pre-authorization</label>
                <label style={{fontSize:'11px',color:C.textSub,display:'flex',alignItems:'center',gap:'5px',cursor:'pointer'}}><input type="checkbox" checked={cl.requires_referral} onChange={e=>updateCategoryLimit(cat,'requires_referral',e.target.checked)}/>Needs doctor referral</label>
              </div>
            </div>
          )
        })}
      </>}

      <div style={{fontSize:'12px',color:C.textSub,margin:'14px 0 6px'}}>Overall plan limits</div>
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Overall annual limit (HK$)</div>
          <input type="number" value={form.overall_annual_limit_hkd} onChange={e=>setForm(f=>({...f,overall_annual_limit_hkd:e.target.value}))} placeholder="e.g. 2000000" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Room & board (HK$/day)</div>
          <input type="number" value={form.room_board_daily_limit_hkd} onChange={e=>setForm(f=>({...f,room_board_daily_limit_hkd:e.target.value}))} placeholder="e.g. 1500" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        </div>
      </div>
      <div style={{marginBottom:'10px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Billing model</div>
        <select value={form.billing_model} onChange={e=>setForm(f=>({...f,billing_model:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}>
          <option value="direct">Direct billing (default) - clinic bills us, patient pays copay only</option>
          <option value="reimbursement">Reimbursement only - patient always pays in full and claims it back</option>
        </select>
        {form.billing_model==='reimbursement'
          ? <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Reimbursement-only plans are never pre-authorized or billed directly - every claim goes straight to review after the patient has already paid. The pre-authorization threshold below won't apply.</div>
          : <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>This only decides who pays upfront and who submits the claim - it doesn't mean claims settle automatically. The pre-authorization threshold and per-category rules below still apply and can still send a claim to review.</div>}
      </div>
      <div style={{marginBottom:'10px',opacity:form.billing_model==='reimbursement'?0.5:1}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Pre-authorization required above (HK$){form.billing_model==='reimbursement'?' - not used for reimbursement-only plans':''}</div>
        <input type="number" disabled={form.billing_model==='reimbursement'} value={form.preauth_threshold_hkd} onChange={e=>setForm(f=>({...f,preauth_threshold_hkd:e.target.value}))} placeholder="e.g. 5000 - claims over this need review before auto-settling" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Network</div>
          <select value={form.network_type} onChange={e=>setForm(f=>({...f,network_type:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}>
            <option value="">Not set</option>
            {NETWORK_TYPES.map(([k,l])=><option key={k} value={k}>{l}</option>)}
          </select>
        </div>
        <div style={{flex:1}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Waiting period (days)</div>
          <input type="number" value={form.waiting_period_days} onChange={e=>setForm(f=>({...f,waiting_period_days:e.target.value}))} placeholder="e.g. 30" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        </div>
      </div>
      <div style={{marginBottom:'14px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Pre-existing conditions</div>
        <select value={form.pre_existing_condition_policy} onChange={e=>setForm(f=>({...f,pre_existing_condition_policy:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}>
          <option value="">Not set</option>
          {PRE_EXISTING_POLICIES.map(([k,l])=><option key={k} value={k}>{l}</option>)}
        </select>
      </div>
    </>
  )
}
const EMPTY_FORM = {
  plan_name:'', copay_rate:'', annual_deductible_hkd:'', covered_categories:[],
  overall_annual_limit_hkd:'', room_board_daily_limit_hkd:'', network_type:'', waiting_period_days:'',
  pre_existing_condition_policy:'', preauth_threshold_hkd:'', category_limits:{},
  policy_document_path:'', billing_model:'direct', logo_url:'',
}

// ── Plain category picker, no adjudication fields (Parking Lot: the
// partnered/unpartnered split has no remaining job on the registration
// side, since Medsa isn't the TPA either way - claims/adjudication moves
// to a future plugin layer. An unpartnered insurer's job here is just
// registering a plan and handing Medsa real benefit info: name, logo,
// which categories it covers. No copay/deductible/category-limit/
// pre-auth fields - those were never something to type into a
// registration screen in the first place.) Lifted out of
// AdjudicationFieldsSection's "Covered categories" block (same
// COVERAGE_RULE_CATEGORIES list, same custom-category add) rather than
// touching that shared component, which Plan Manager (partnered
// insurers) still uses untouched.
function BasicCategoriesSection({ form, setForm }) {
  const [customCategory,setCustomCategory]=useState('')
  function toggleCategory(cat) {
    setForm(f => ({ ...f, covered_categories: f.covered_categories.includes(cat) ? f.covered_categories.filter(c=>c!==cat) : [...f.covered_categories, cat] }))
  }
  function addCustomCategory() {
    const val = customCategory.trim()
    if (!val || form.covered_categories.includes(val)) return
    setForm(f => ({ ...f, covered_categories: [...f.covered_categories, val] }))
    setCustomCategory('')
  }
  return (
    <>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Covered categories</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
        {COVERAGE_RULE_CATEGORIES.map(cat=>(
          <div key={cat} onClick={()=>toggleCategory(cat)} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',cursor:'pointer',background:form.covered_categories.includes(cat)?C.green:C.card,color:form.covered_categories.includes(cat)?'#fff':C.textSub}}>{cat}</div>
        ))}
      </div>
      <div style={{display:'flex',gap:'6px',marginBottom:'10px'}}>
        <input value={customCategory} onChange={e=>setCustomCategory(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(e.preventDefault(),addCustomCategory())} placeholder="Other category (type your own)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        <button onClick={addCustomCategory} disabled={!customCategory.trim()} style={{padding:'0 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add</button>
      </div>
      {form.covered_categories.filter(c=>!COVERAGE_RULE_CATEGORIES.includes(c)).length>0&&<div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'14px'}}>
        {form.covered_categories.filter(c=>!COVERAGE_RULE_CATEGORIES.includes(c)).map(cat=>(
          <div key={cat} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',background:C.green,color:'#fff',display:'flex',alignItems:'center',gap:'6px'}}>
            {cat}<span onClick={()=>toggleCategory(cat)} style={{cursor:'pointer',fontWeight:700}}>×</span>
          </div>
        ))}
      </div>}
    </>
  )
}
function CoverageRulesManager({ company }) {
  const [plans,setPlans]=useState([])
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(true)
  const [creating,setCreating]=useState(false)
  const [saving,setSaving]=useState(false)
  const [editingId,setEditingId]=useState(null)
  const [form,setForm]=useState(EMPTY_FORM)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_plans').select('*').eq('company_name',company.name).eq('self_serve_only',true).order('created_at',{ascending:false})
    setPlans(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  function startCreate() {
    setEditingId(null)
    setForm(EMPTY_FORM)
    setCreating(true)
  }
  function startEdit(plan) {
    setEditingId(plan.id)
    setForm({
      ...EMPTY_FORM,
      plan_name: plan.plan_name||'', covered_categories: plan.covered_categories||[],
      policy_document_path: plan.policy_document_path||'', logo_url: plan.logo_url||'',
    })
    setCreating(true)
  }

  // Deliberately NOT writing copay_rate/annual_deductible_hkd/
  // overall_annual_limit_hkd/room_board_daily_limit_hkd/network_type/
  // waiting_period_days/pre_existing_condition_policy/preauth_threshold_hkd/
  // category_limits/billing_model here anymore - this registration no
  // longer feeds any adjudication, so there's nothing for those fields to
  // do. They stay as real columns (still used by partnered insurers' Plan
  // Manager) and just go untouched/null for every self-serve plan from
  // here on; existing self-serve plans keep whatever was saved before,
  // it simply stops mattering.
  async function handleSubmit() {
    if (!form.plan_name.trim()) return
    setSaving(true)
    const payload = {
      plan_name: form.plan_name.trim(),
      covered_categories: form.covered_categories,
      policy_document_path: form.policy_document_path || null,
      policy_document_uploaded_at: form.policy_document_path ? new Date().toISOString() : null,
      logo_url: form.logo_url || null,
    }
    if (editingId) {
      await supabase.from('insurance_plans').update(payload).eq('id', editingId)
    } else {
      await supabase.from('insurance_plans').insert({
        ...payload, company_name: company.name,
        status: 'active', self_serve_only: true, created_by: 'self-serve (TPA-claims-only)',
      })
    }
    setSaving(false); setCreating(false); setEditingId(null)
    setForm(EMPTY_FORM)
    load()
  }

  // Real gap this closes: registering a new plan meant scrolling past
  // every already-registered one first to find the button. Moved to the
  // top, form opening right there too.
  const filteredPlans = plans.filter(p => !search.trim() || (p.plan_name||'').toLowerCase().includes(search.trim().toLowerCase()))

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}>Register your plans so Medsa has the real name, logo, and categories they cover - this is benefit info, not a claims system. Medsa doesn't process or adjudicate claims for an insurer without a full platform partnership; your own existing claims process stays exactly as it is. Combine this with "Promote a plan" to get an individual registered plan into patient search.</div>
      </div>
      {!creating&&<div style={{padding:'0 16px 16px'}}><Btn variant="navy" style={{width:'100%'}} onClick={startCreate}>+ Register a plan</Btn></div>}
      {creating&&(
        <Card style={{padding:'16px'}}>
          <div style={{fontSize:'14px',fontWeight:600,marginBottom:'14px'}}>{editingId?'Edit plan':'New plan'}</div>

          <DocumentAutoFillCard form={form} setForm={setForm} uploadPathPrefix={`coverage-rules/${company.id}`}/>

          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Plan name</div>
            <input value={form.plan_name} onChange={e=>setForm(f=>({...f,plan_name:e.target.value}))} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}} placeholder="e.g. Standard Outpatient"/>
          </div>
          <div style={{marginBottom:'14px'}}>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Plan logo</div>
            <LogoField value={form.logo_url} onChange={v=>setForm(f=>({...f,logo_url:v}))} uploadPath={`insurers/${company.id}/plans/${editingId||'new'}`} fallbackUrl={company.logo_url} fallbackLabel="Using your company logo by default"/>
          </div>

          <BasicCategoriesSection form={form} setForm={setForm}/>

          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>{setCreating(false);setEditingId(null)}}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1}} onClick={handleSubmit} disabled={saving||!form.plan_name.trim()}>{saving?'Saving…':editingId?'Save changes':'Register plan'}</Btn>
          </div>
        </Card>
      )}
      <SecLabel>Your registered plans</SecLabel>
      <div style={{padding:'0 16px 10px'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search plans by name…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filteredPlans.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{plans.length===0?'No plans registered yet.':'No plans match your search.'}</div>}
      {!loading&&filteredPlans.map((p)=>(
        <Card key={p.id} style={{padding:'14px 16px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{p.plan_name}</div>
            <span onClick={()=>startEdit(p)} style={{fontSize:'11px',color:C.blue,cursor:'pointer',flexShrink:0}}>Edit</span>
          </div>
          <div style={{fontSize:'11px',color:C.textMuted}}>{(p.covered_categories||[]).length>0 ? p.covered_categories.join(', ') : 'No categories set yet'}</div>
          {p.policy_document_path&&<div style={{fontSize:'11px',color:C.blue,marginTop:'4px',cursor:'pointer'}} onClick={async()=>{const {data}=await supabase.storage.from('policy-contracts').createSignedUrl(p.policy_document_path,300);if(data?.signedUrl)window.open(data.signedUrl,'_blank')}}>📄 View uploaded policy document</div>}
        </Card>
      ))}
    </div>
  )
}

// ── POLICY VERIFICATION (check a submitted policy number against the
// insurer's own records) ──────────────────────────────────────────────────
// The piece that was missing entirely from Coverage Rules: registering a
// plan's copay/deductible rules never meant anyone checked a claim's real
// policy number against anything - Medsa just trusted whatever was on
// file. This doesn't need a full adjudication partnership (Medsa still
// does 100% of the coverage math) - an insurer only needs to tell Medsa
// how to confirm a policyholder actually exists on their books, via
// whichever of these is realistic for them: a plain roster export (any
// insurer already has one, zero engineering work), or a key to a lookup
// endpoint they already run.
const EMPTY_ROSTER_ROW = { policy_number:'', hkid:'', patient_name:'', plan_name:'', copay_rate:'', annual_deductible_hkd:'', overall_annual_limit_hkd:'' }
const VERIFICATION_MODES = [
  ['none', 'Not verified', 'Any policy number on file is trusted as-is - the same as before this feature existed.'],
  ['roster', 'Roster upload', 'Periodically upload a plain export of your active policyholders. Medsa checks every claim\'s policy number against the most recent upload.'],
  ['api', 'Live lookup API', 'Give Medsa a key to your own member-eligibility endpoint. Medsa calls it at claim time instead of trusting a stored list.'],
]
function PolicyVerificationManager({ company }) {
  const [mode,setMode]=useState('none')
  // Separate from `mode` (the last actually-saved value) - clicking
  // "Live lookup API" used to call saveMode('api') immediately, before
  // the endpoint URL input even existed on screen yet (it only renders
  // once mode==='api'), so it always failed with "verificationApiUrl is
  // required" and the mode picker was stuck. Clicking a card now only
  // switches which section is shown; only the endpoint form's own "Save
  // endpoint" button (already gated on a non-empty URL) actually saves
  // API mode. None/Roster still save immediately since they need nothing
  // else first.
  const [displayMode,setDisplayMode]=useState('none')
  const [apiUrl,setApiUrl]=useState('')
  const [apiKeyInput,setApiKeyInput]=useState('')
  const [rosterCount,setRosterCount]=useState(0)
  const [rosterUpdatedAt,setRosterUpdatedAt]=useState(null)
  const [loading,setLoading]=useState(true)
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)
  const [rosterFile,setRosterFile]=useState(null)
  const [uploadingRoster,setUploadingRoster]=useState(false)
  const [addingOne,setAddingOne]=useState(false)
  const [savingOne,setSavingOne]=useState(false)
  const [oneForm,setOneForm]=useState(EMPTY_ROSTER_ROW)
  // Same automatch idea as the patient app's own "add your policy" search
  // (sanitizeMCHKDisplayData / searchLinkPlans) - a free-typed plan_name
  // here is easy to get slightly wrong (typo, different casing) since
  // nothing checks it against anything, unlike the patient-side flow
  // which only ever lets you pick a real plan row. This doesn't create a
  // relational link (insurer_policy_roster.plan_name is still plain text,
  // no plan_id column exists to point at), just removes the typo risk by
  // suggesting this insurer's own already-registered plan names.
  const [ownPlans,setOwnPlans]=useState([])
  const [showPlanSuggestions,setShowPlanSuggestions]=useState(false)
  useEffect(() => {
    async function loadOwnPlans() {
      const { data } = await supabase.from('insurance_plans').select('id, plan_name').eq('company_name', company.name).eq('status','active')
      setOwnPlans(data||[])
    }
    if (addingOne) loadOwnPlans()
  }, [addingOne, company.name])
  const planSuggestions = oneForm.plan_name.trim()
    ? ownPlans.filter(p => p.plan_name.toLowerCase().includes(oneForm.plan_name.trim().toLowerCase()))
    : ownPlans

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_companies').select('verification_mode, verification_api_url, roster_updated_at').eq('id', company.id).maybeSingle()
    setMode(data?.verification_mode || 'none')
    setDisplayMode(data?.verification_mode || 'none')
    setApiUrl(data?.verification_api_url || '')
    setRosterUpdatedAt(data?.roster_updated_at || null)
    const { count } = await supabase.from('insurer_policy_roster').select('id', { count: 'exact', head: true }).eq('insurance_company_id', company.id)
    setRosterCount(count || 0)
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  async function saveMode(newMode) {
    setSaving(true); setNotice(null)
    const res = await fetch('/api/insurer/set_verification_config', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ companyId: company.id, verificationMode: newMode, verificationApiUrl: apiUrl, verificationApiKey: apiKeyInput }),
    })
    const json = await res.json()
    setSaving(false)
    if (!res.ok) { setNotice(`Error: ${json.error}`); return }
    setMode(newMode)
    setApiKeyInput('')
    setNotice('Saved.')
    load()
  }

  async function handleRosterUpload() {
    if (!rosterFile) return
    setUploadingRoster(true); setNotice(null)
    try {
      const text = await rosterFile.text()
      const { rows } = parseCSV(text)
      if (rows.length === 0) throw new Error('No rows found - check the file has a header row plus at least one data row.')
      // Replace semantics - a stale roster is worse than an empty one
      // (an old row for a policyholder who's since lapsed would wrongly
      // keep verifying). Delete-then-insert rather than diffing, since
      // this is a small, infrequent, whole-file operation.
      await supabase.from('insurer_policy_roster').delete().eq('insurance_company_id', company.id)
      const toInsert = rows.map(r => ({
        insurance_company_id: company.id,
        policy_number: r.policy_number || null, hkid: r.hkid || null,
        patient_name: r.patient_name || null, plan_name: r.plan_name || null,
        status: r.status || 'active',
        // Optional - a real policy's own negotiated terms, when this
        // insurer's export carries them, override whatever a shared plan
        // says (see insuranceAdapter.js's coverageOverrides). Blank
        // columns are fine; existing verification-only rosters (no
        // coverage columns at all) keep working exactly as before.
        copay_rate: r.copay_rate ? parseFloat(r.copay_rate)/100 : null,
        annual_deductible_hkd: r.annual_deductible_hkd ? parseFloat(r.annual_deductible_hkd) : null,
        overall_annual_limit_hkd: r.overall_annual_limit_hkd ? parseFloat(r.overall_annual_limit_hkd) : null,
      })).filter(r => r.policy_number || r.hkid)
      if (toInsert.length === 0) throw new Error('No row had a policy_number or hkid column - nothing to check claims against.')
      const { error } = await supabase.from('insurer_policy_roster').insert(toInsert)
      if (error) throw error
      await supabase.from('insurance_companies').update({ roster_updated_at: new Date().toISOString() }).eq('id', company.id)
      setRosterFile(null)
      setNotice(`Uploaded ${toInsert.length} polic${toInsert.length===1?'y':'ies'}.`)
      load()
    } catch (e) {
      setNotice(`Error: ${e.message}`)
    } finally {
      setUploadingRoster(false)
    }
  }

  async function handleAddOnePolicy() {
    if (!oneForm.policy_number.trim() && !oneForm.hkid.trim()) { setNotice('Error: policy number or HKID is required.'); return }
    setSavingOne(true); setNotice(null)
    const { error } = await supabase.from('insurer_policy_roster').insert({
      insurance_company_id: company.id,
      policy_number: oneForm.policy_number.trim()||null, hkid: oneForm.hkid.trim()||null,
      patient_name: oneForm.patient_name.trim()||null, plan_name: oneForm.plan_name.trim()||null,
      status: 'active',
      copay_rate: oneForm.copay_rate!=='' ? parseFloat(oneForm.copay_rate)/100 : null,
      annual_deductible_hkd: oneForm.annual_deductible_hkd!=='' ? parseFloat(oneForm.annual_deductible_hkd) : null,
      overall_annual_limit_hkd: oneForm.overall_annual_limit_hkd!=='' ? parseFloat(oneForm.overall_annual_limit_hkd) : null,
    })
    setSavingOne(false)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setOneForm(EMPTY_ROSTER_ROW)
    setAddingOne(false)
    setNotice('Policy added.')
    load()
  }

  if (loading) return <div style={{textAlign:'center',padding:'40px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}>Medsa pulls, verifies, and calculates - you don't have to hand-build a matching plan in our Coverage screen first. Upload your real policies (each can carry its own copay/deductible/limit, not one shared rate for everyone) and a claim against that policy number is checked and calculated automatically.</div>
      </div>
      <SecLabel>How should Medsa verify a policy number?</SecLabel>
      {VERIFICATION_MODES.map(([key,label,desc])=>(
        <Card key={key} onClick={()=>{
          setDisplayMode(key)
          // None/Roster need nothing else first, so still save the moment
          // you pick them. API mode needs a URL typed into the form this
          // reveals below - that form's own "Save endpoint" button (only
          // enabled once a URL is entered) is what actually saves it.
          if (key !== 'api' && key !== mode) saveMode(key)
        }} style={{padding:'14px 16px',cursor:'pointer',...(displayMode===key?{border:`1.5px solid ${C.navy}`}:{})}}>
          <div style={{display:'flex',alignItems:'center',gap:'10px',marginBottom:'4px'}}>
            <div style={{width:16,height:16,borderRadius:'50%',border:`1.5px solid ${displayMode===key?C.navy:C.border}`,background:displayMode===key?C.navy:'transparent',flexShrink:0}}/>
            <div style={{fontSize:'13px',fontWeight:600}}>{label}</div>
          </div>
          <div style={{fontSize:'11px',color:C.textSub,lineHeight:1.5,marginLeft:'26px'}}>{desc}</div>
        </Card>
      ))}
      {notice&&<div style={{margin:'0 16px 10px',fontSize:'12px',color:notice.startsWith('Error')?C.red:C.green}}>{notice}</div>}

      {displayMode==='roster'&&<>
        <SecLabel>Your roster</SecLabel>
        <Card style={{padding:'16px'}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px'}}>{rosterCount>0 ? `${rosterCount} polic${rosterCount===1?'y':'ies'} on file${rosterUpdatedAt?`, last updated ${new Date(rosterUpdatedAt).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:''}.` : 'No roster uploaded yet - every claim will be rejected as unverified until one is.'}</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.6}}>CSV columns: policy_number, hkid (either works), patient_name, plan_name, status (defaults to active) - plus optionally copay_rate (%), annual_deductible_hkd, overall_annual_limit_hkd if this policy's own terms differ from your registered plan's defaults. Uploading replaces your whole roster.</div>
          <div style={{display:'flex',gap:'6px',marginBottom:'14px'}}>
            <input type="file" accept=".csv" onChange={e=>setRosterFile(e.target.files?.[0]||null)} style={{flex:1,fontSize:'11px'}}/>
            <Btn variant="navy" style={{flexShrink:0}} onClick={handleRosterUpload} disabled={!rosterFile||uploadingRoster}>{uploadingRoster?'Uploading…':'Upload & replace'}</Btn>
          </div>

          {!addingOne&&<div onClick={()=>setAddingOne(true)} style={{fontSize:'12px',color:C.navy,fontWeight:600,cursor:'pointer',textAlign:'center',padding:'8px 0',borderTop:`0.5px solid ${C.border}`}}>+ Add one new policy</div>}
          {addingOne&&<div style={{borderTop:`0.5px solid ${C.border}`,paddingTop:'14px'}}>
            <div style={{fontSize:'12px',fontWeight:600,marginBottom:'10px'}}>New policy</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
              <input value={oneForm.policy_number} onChange={e=>setOneForm(f=>({...f,policy_number:e.target.value}))} placeholder="Policy number" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              <input value={oneForm.hkid} onChange={e=>setOneForm(f=>({...f,hkid:e.target.value}))} placeholder="HKID (optional)" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
            </div>
            <div style={{display:'flex',gap:'8px',marginBottom:'8px',position:'relative'}}>
              <input value={oneForm.patient_name} onChange={e=>setOneForm(f=>({...f,patient_name:e.target.value}))} placeholder="Policyholder name" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              <div style={{flex:1,position:'relative'}}>
                <input value={oneForm.plan_name} onChange={e=>setOneForm(f=>({...f,plan_name:e.target.value}))} onFocus={()=>setShowPlanSuggestions(true)} onBlur={()=>setTimeout(()=>setShowPlanSuggestions(false),150)} placeholder="Plan name (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
                {showPlanSuggestions&&planSuggestions.length>0&&<div style={{position:'absolute',top:'100%',left:0,right:0,zIndex:5,background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginTop:'4px',maxHeight:'160px',overflowY:'auto',boxShadow:'0 2px 8px rgba(0,0,0,0.1)'}}>
                  {planSuggestions.map(p=>(
                    <div key={p.id} onMouseDown={()=>{setOneForm(f=>({...f,plan_name:p.plan_name}));setShowPlanSuggestions(false)}} style={{padding:'7px 10px',fontSize:'12px',cursor:'pointer'}}>{p.plan_name}</div>
                  ))}
                </div>}
              </div>
            </div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>This policy's own terms (optional - leave blank to use your registered plan's defaults)</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
              <input type="number" value={oneForm.copay_rate} onChange={e=>setOneForm(f=>({...f,copay_rate:e.target.value}))} placeholder="Copay %" style={{flex:1,minWidth:0,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              <input type="number" value={oneForm.annual_deductible_hkd} onChange={e=>setOneForm(f=>({...f,annual_deductible_hkd:e.target.value}))} placeholder="Deductible HK$" style={{flex:1,minWidth:0,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
              <input type="number" value={oneForm.overall_annual_limit_hkd} onChange={e=>setOneForm(f=>({...f,overall_annual_limit_hkd:e.target.value}))} placeholder="Annual limit" style={{flex:1,minWidth:0,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
            </div>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setAddingOne(false);setOneForm(EMPTY_ROSTER_ROW)}}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddOnePolicy} disabled={savingOne}>{savingOne?'Adding…':'Add policy'}</Btn>
            </div>
          </div>}
        </Card>
      </>}

      {displayMode==='api'&&<>
        <SecLabel>Your lookup endpoint</SecLabel>
        <Card style={{padding:'16px'}}>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>Medsa POSTs {'{ policyNumber, hkid }'} and expects back JSON with a valid/eligible boolean. Optionally include that policy's own real copayRate (0-1), annualDeductibleHkd, overallAnnualLimitHkd, and categoryLimits - if your system tracks different terms per policy rather than one flat rate, this is how they get used instead of a shared default.</div>
          <div style={{marginBottom:'10px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Endpoint URL</div>
            <input value={apiUrl} onChange={e=>setApiUrl(e.target.value)} placeholder="https://your-system.example.com/verify" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
          </div>
          <div style={{marginBottom:'12px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>API key{apiUrl.trim()&&' (leave blank to keep the current one)'}</div>
            <input type="password" value={apiKeyInput} onChange={e=>setApiKeyInput(e.target.value)} placeholder="Sent as a Bearer token" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
          </div>
          <Btn variant="navy" style={{width:'100%'}} onClick={()=>saveMode('api')} disabled={saving||!apiUrl.trim()}>{saving?'Saving…':'Save endpoint'}</Btn>
        </Card>
      </>}
    </div>
  )
}

// ── STAFF (underwriters + claims approvers) ──────────────────────────────────
// Two real, separate roles the insurer onboards themselves - underwriting
// (should this applicant be accepted) and claims approval (should this
// claim be paid), your own call that these are different jobs even when
// the same person might hold both accounts. Trimmed out of the old,
// larger TeamsAndAgents screen (teams/bulk-agent-CSV dropped along with
// the team concept itself, see TransferRequestModal's own header comment)
// - this is just the two onboarding sections that were already real and
// working, finally given a way back into the nav.
function StaffScreen({ company }) {
  const [underwriters,setUnderwriters]=useState([])
  const [approvers,setApprovers]=useState([])
  const [loading,setLoading]=useState(true)
  const [showAddUnderwriter,setShowAddUnderwriter]=useState(false)
  const [underwriterForm,setUnderwriterForm]=useState({ fullName:'', email:'' })
  const [savingUnderwriter,setSavingUnderwriter]=useState(false)
  const [underwriterNotice,setUnderwriterNotice]=useState(null)
  const [underwriterCredentialNotice,setUnderwriterCredentialNotice]=useState(null)
  const [showAddApprover,setShowAddApprover]=useState(false)
  const [approverForm,setApproverForm]=useState({ fullName:'', email:'' })
  const [savingApprover,setSavingApprover]=useState(false)
  const [approverNotice,setApproverNotice]=useState(null)
  const [approverCredentialNotice,setApproverCredentialNotice]=useState(null)
  const [appointmentRequests,setAppointmentRequests]=useState([])
  const [decidingAppointmentId,setDecidingAppointmentId]=useState(null)
  const [rejectReasonId,setRejectReasonId]=useState(null)
  const [rejectReason,setRejectReason]=useState('')
  const [decisionNotice,setDecisionNotice]=useState(null)
  const [bulkRows,setBulkRows]=useState([])
  const [bulkFileName,setBulkFileName]=useState('')
  const [bulkRunning,setBulkRunning]=useState(false)
  const [bulkResults,setBulkResults]=useState(null)
  // Offboarding, added per your call - "offboard for all staff": agents,
  // underwriters and claims approvers alike. Underwriters/approvers:
  // active was already selected here but never shown or togglable -
  // flipping it to false didn't even block their login until the RPCs
  // were updated to check it. Agents: appointed-to-you agents weren't
  // listed here at all before - only pending requests were; offboarding
  // only removes THIS institution's appointment (agent_institution_
  // appointments.status -> 'removed'), never the agent's own account or
  // their other insurers, same multi-insurer model you confirmed.
  const [appointedAgents,setAppointedAgents]=useState([])
  const [offboardingId,setOffboardingId]=useState(null)
  const [regeneratingStaffId,setRegeneratingStaffId]=useState(null)
  const [staffRegenResult,setStaffRegenResult]=useState(null)
  // Per your call: bulk CSV import shouldn't be the ONLY way in - a single
  // agent is a real, common case (one new hire, one appointment) that
  // doesn't deserve a whole file. Mirrors the existing one-by-one
  // underwriter/claims-approver forms exactly, just with the agentType
  // choice those two roles don't need.
  const [showAddAgent,setShowAddAgent]=useState(null) // 'independent' | 'captive' | null
  const [agentForm,setAgentForm]=useState({ fullName:'', email:'', phone:'', licenseNumber:'' })
  const [savingAgent,setSavingAgent]=useState(false)
  const [agentNotice,setAgentNotice]=useState(null)
  const [agentCredentialNotice,setAgentCredentialNotice]=useState(null)

  async function load() {
    setLoading(true)
    const { data: underwriterRows } = await supabase.from('insurance_underwriters')
      .select('id, full_name, email, medsa_id, active, must_reset_password').eq('institution_id', company.institutionRefId).order('created_at')
    setUnderwriters(underwriterRows||[])
    const { data: agentRows } = await supabase.from('agent_institution_appointments')
      .select('id, agents(full_name, email, medsa_id, agent_type)').eq('institution_id', company.institutionRefId).eq('status','active').order('appointed_at')
    setAppointedAgents((agentRows||[]).filter(r=>r.agents))
    const { data: approverRows } = await supabase.from('insurance_claims_approvers')
      .select('id, full_name, email, medsa_id, active, must_reset_password').eq('institution_id', company.institutionRefId).order('created_at')
    setApprovers(approverRows||[])
    // Self-service requests from agents (My Insurers) asking to be
    // appointed - a real decision only the insurer can make, per HK's
    // actual licensing regime (see MyInsurersScreen's own header comment).
    const { data: apptRows } = await supabase.from('agent_institution_appointments')
      .select('id, proof_document_path, requested_at, agents(full_name, medsa_id, email)')
      .eq('institution_id', company.institutionRefId).eq('status','pending_review').order('requested_at')
    setAppointmentRequests(apptRows||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  async function decideAppointment(reqId, approve, reason, agentName) {
    setDecidingAppointmentId(reqId)
    // Real bug found live-testing: this never checked whether the write
    // actually landed - update()'s error/empty-result was ignored, so a
    // reject that silently failed (or hit a row that no longer matched
    // .eq('id', reqId), e.g. a stale list after a second tab decided it
    // first) still showed "✓ rejected" and reloaded, which then showed
    // the SAME request back in the pending list - reads exactly like "I
    // rejected it and it jumped back," because nothing ever actually
    // changed underneath that false-positive confirmation.
    const { data: updated, error } = await supabase.from('agent_institution_appointments').update({
      status: approve?'active':'rejected',
      appointed_at: approve?new Date().toISOString():null,
      decided_at: new Date().toISOString(), decision_reason: approve?null:(reason||null),
    }).eq('id', reqId).eq('status','pending_review').select().maybeSingle()
    setDecidingAppointmentId(null)
    setRejectReasonId(null); setRejectReason('')
    if (error) { setDecisionNotice(`Error: ${error.message}`); load(); return }
    if (!updated) { setDecisionNotice(`Could not ${approve?'appoint':'reject'} ${agentName||'that agent'} - this request isn't pending any more (someone else may have just decided it, or the page was out of date). Reloading the list.`); load(); return }
    setDecisionNotice(`${agentName||'That agent'} ${approve?'appointed':'rejected'}.`)
    load()
  }

  async function openProof(path) {
    const { data } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // Per your call: one bulk mechanism for every kind of staff this insurer
  // onboards (underwriters, claims approvers, independent agents, captive
  // agents), not a CSV importer that only ever did agents while
  // underwriters/approvers stayed one-by-one elsewhere on this same page.
  // A `role` column per row picks which of the three real onboarding
  // endpoints that row goes to - all already scoped to THIS insurer's own
  // institutionId, never another one's.
  function handleBulkFile(file) {
    const reader = new FileReader()
    reader.onload = (e) => {
      const lines = String(e.target.result).split(/\r?\n/).filter(l=>l.trim())
      const [header, ...rows] = lines
      // Real bug found live-testing: a header like "Full Name" or
      // "License Number" (a real spreadsheet export, not hand-typed
      // lowercase-no-space column names) survived trim+lowercase as
      // "full name"/"license number" - neither matches the row.fullname/
      // row.licensenumber this code actually reads, so fullName came
      // through as undefined and the request failed "fullName... are
      // required" even though the cell plainly had a name in it.
      // Stripping all whitespace, not just the ends, from the header is
      // what actually normalizes "Full Name" -> "fullname".
      const cols = header.split(',').map(c=>c.trim().toLowerCase().replace(/\s+/g,''))
      const parsed = rows.map(line => {
        const vals = line.split(',').map(v=>v.trim())
        const row = {}
        cols.forEach((c,i)=>{ row[c] = vals[i]||'' })
        return row
      }).filter(r=>r.email)
      setBulkRows(parsed)
      setBulkFileName(file.name)
      setBulkResults(null)
    }
    reader.readAsText(file)
  }

  async function runBulkImport() {
    setBulkRunning(true)
    const results = []
    for (const row of bulkRows) {
      const role = (row.role||'').toLowerCase().replace(/[\s-]+/g,'_')
      let endpoint, body
      if (role === 'underwriter') {
        endpoint = '/api/insurer/onboard_underwriter'
        body = { fullName: row.fullname, email: row.email, institutionId: company.institutionRefId, sessionToken: company.sessionToken }
      } else if (role === 'claims_approver') {
        endpoint = '/api/insurer/onboard_claims_approver'
        body = { fullName: row.fullname, email: row.email, institutionId: company.institutionRefId, sessionToken: company.sessionToken }
      } else if (role === 'independent_agent' || role === 'captive_agent') {
        endpoint = '/api/agent/onboard'
        body = {
          fullName: row.fullname, email: row.email, phone: row.phone, licenseNumber: row.licensenumber,
          agentType: role === 'independent_agent' ? 'independent' : 'captive',
          institutionId: company.institutionRefId,
        }
      } else {
        results.push({ email: row.email, ok: false, message: `Unknown role "${row.role||''}" - must be underwriter, claims_approver, independent_agent or captive_agent.` })
        continue
      }
      try {
        const res = await fetch(endpoint, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) })
        const data = await res.json()
        // Real gap found live-testing: a brand-new account's temp
        // password only ever went out by email (sendEmail, lib/email.js)
        // - with no RESEND_API_KEY configured, emailSent comes back false
        // and that password was simply lost, nowhere on screen, no way
        // to hand it to them another way. Surfaced directly here now
        // whenever a real new temp password exists but the email didn't
        // actually go out (data.isNew===false for an existing agent just
        // appointed means no new password was ever issued, so this
        // naturally skips those).
        const needsManualPassword = data.status==='OK' && data.tempPassword && !data.emailSent
        results.push({
          email: row.email, ok: data.status==='OK',
          message: data.status==='OK' ? (data.isNew===false?'appointed (existing account)':`added as ${role.replace(/_/g,' ')}`) : (data.message||'failed'),
          tempPassword: needsManualPassword ? data.tempPassword : null,
        })
      } catch (e) {
        results.push({ email: row.email, ok: false, message: e.message })
      }
    }
    setBulkResults(results)
    setBulkRunning(false)
    setBulkRows([]); setBulkFileName('')
    // Real bug found live-testing: every single-add form below calls
    // load() on success, but this one never did - a row could succeed
    // for real (confirmed against the database) and still never appear
    // in the categorized lists until a full page reload. Confirmation
    // text alone isn't the same as the list actually reflecting it.
    load()
  }

  async function handleAddUnderwriter() {
    if (!underwriterForm.fullName.trim()||!underwriterForm.email.trim()) return
    setSavingUnderwriter(true); setUnderwriterNotice(null); setUnderwriterCredentialNotice(null)
    try {
      const res = await fetch('/api/insurer/onboard_underwriter', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...underwriterForm, institutionId: company.institutionRefId, sessionToken: company.sessionToken }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setUnderwriterNotice(data.message||'Could not add underwriter.'); setSavingUnderwriter(false); return }
      setUnderwriterCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      setUnderwriterForm({ fullName:'', email:'' })
      setShowAddUnderwriter(false)
      load()
    } finally {
      setSavingUnderwriter(false)
    }
  }

  async function handleAddApprover() {
    if (!approverForm.fullName.trim()||!approverForm.email.trim()) return
    setSavingApprover(true); setApproverNotice(null); setApproverCredentialNotice(null)
    try {
      const res = await fetch('/api/insurer/onboard_claims_approver', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...approverForm, institutionId: company.institutionRefId, sessionToken: company.sessionToken }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setApproverNotice(data.message||'Could not add claims approver.'); setSavingApprover(false); return }
      setApproverCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      setApproverForm({ fullName:'', email:'' })
      setShowAddApprover(false)
      load()
    } finally {
      setSavingApprover(false)
    }
  }

  async function handleAddAgent() {
    if (!agentForm.fullName.trim()||!agentForm.email.trim()) return
    const agentType = showAddAgent // 'independent' | 'captive'
    setSavingAgent(true); setAgentNotice(null); setAgentCredentialNotice(null)
    try {
      const res = await fetch('/api/agent/onboard', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...agentForm, agentType, institutionId: company.institutionRefId }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setAgentNotice(data.message||'Could not add agent.'); setSavingAgent(false); return }
      if (data.isNew && data.tempPassword) setAgentCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      else setAgentNotice('Existing agent appointed here - no new account created.')
      setAgentForm({ fullName:'', email:'', phone:'', licenseNumber:'' })
      setShowAddAgent(null)
      load()
    } finally {
      setSavingAgent(false)
    }
  }

  // Real fix for "no way to see the temp password again once the one-time
  // notice is dismissed/lost" - rather than persisting the plaintext
  // anywhere (a real credential-leak risk on a table anon can read from),
  // this issues a fresh one on demand, shown once, any time the account
  // is still unclaimed - same reasoning/pattern as medsa-admin's insurer
  // regenerate button.
  async function regenerateStaffPassword(role, target) {
    setRegeneratingStaffId(target.id)
    setStaffRegenResult(null)
    try {
      const res = await fetch('/api/insurer/regenerate_staff_password', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ role, targetId: target.id, institutionId: company.institutionRefId, sessionToken: company.sessionToken }),
      })
      const data = await res.json()
      if (data.status === 'OK') setStaffRegenResult({ id: target.id, password: data.tempPassword })
      else setStaffRegenResult({ id: target.id, error: data.message })
    } finally {
      setRegeneratingStaffId(null)
      load()
    }
  }

  async function offboardUnderwriter(u) {
    setOffboardingId(u.id)
    await supabase.from('insurance_underwriters').update({ active: false, current_session_token: null }).eq('id', u.id)
    setOffboardingId(null)
    load()
  }
  async function offboardApprover(a) {
    setOffboardingId(a.id)
    await supabase.from('insurance_claims_approvers').update({ active: false, current_session_token: null }).eq('id', a.id)
    setOffboardingId(null)
    load()
  }
  async function offboardAgent(appt) {
    setOffboardingId(appt.id)
    await supabase.from('agent_institution_appointments').update({ status: 'removed', decided_at: new Date().toISOString() }).eq('id', appt.id)
    setOffboardingId(null)
    load()
  }

  if (loading) return <div style={{textAlign:'center',padding:'40px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>

  return (
    <div style={{padding:'16px'}}>
      <div style={{background:C.navyLight,border:`1px solid ${C.navy}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.navy,marginBottom:'4px'}}>Bulk import staff (CSV)</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>One CSV for every kind of staff - underwriters, claims approvers, and independent or captive agents alike - funnelled into the categorised lists below, all scoped to {company.name} only. CSV columns: <strong>role</strong> (underwriter, claims_approver, independent_agent, or captive_agent), fullName, email, phone, licenseNumber (phone/licenseNumber only apply to agent rows). Agent rows go straight to a real, active appointment, no individual review.</div>
        <input type="file" accept=".csv" onChange={e=>e.target.files?.[0]&&handleBulkFile(e.target.files[0])} style={{width:'100%',fontSize:'11px',marginBottom:'10px'}}/>
        {bulkRows.length>0&&<div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>{bulkFileName} - {bulkRows.length} row{bulkRows.length!==1?'s':''} ready to import.</div>}
        {bulkRows.length>0&&<Btn variant="navy" style={{width:'100%'}} onClick={runBulkImport} disabled={bulkRunning}>{bulkRunning?'Importing…':`Import ${bulkRows.length} row${bulkRows.length!==1?'s':''}`}</Btn>}
        {bulkResults&&<div style={{marginTop:'10px',fontSize:'12px'}}>
          <div style={{color:C.green,fontWeight:600}}>{bulkResults.filter(r=>r.ok).length} of {bulkResults.length} added.</div>
          {bulkResults.filter(r=>!r.ok).length>0&&<div style={{color:C.red,marginTop:'6px'}}>{bulkResults.filter(r=>!r.ok).map((r,i)=><div key={i}>{r.email}: {r.message}</div>)}</div>}
          {bulkResults.some(r=>r.tempPassword)&&<div style={{marginTop:'8px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',padding:'8px 10px',color:C.amber}}>
            <div style={{fontWeight:600,marginBottom:'4px'}}>Email didn't go out for these - send the login yourself:</div>
            {bulkResults.filter(r=>r.tempPassword).map((r,i)=><div key={i}>{r.email}: <strong>{r.tempPassword}</strong></div>)}
          </div>}
        </div>}
      </div>

      <div style={{background:C.greenXLight,border:`1px solid ${C.green}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.green,marginBottom:'4px'}}>Underwriters - review applications</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>Reviews flagged/clean-signoff applications and agent-submitted policies in the Underwriter Portal (/underwriter-portal) - never sees them here.</div>
        {underwriters.filter(u=>u.active).length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>None yet - applications wait here until someone can review them.</div>}
        {underwriters.filter(u=>u.active).map(u=>(
          <div key={u.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',marginBottom:'6px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontSize:'13px'}}>{u.full_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>{u.medsa_id}</div>
              </div>
              <span onClick={()=>offboardingId!==u.id&&offboardUnderwriter(u)} style={{fontSize:'11px',color:C.red,cursor:'pointer',flexShrink:0}}>{offboardingId===u.id?'Offboarding…':'Offboard'}</span>
            </div>
            {u.must_reset_password&&(staffRegenResult?.id===u.id
              ? <div style={{marginTop:'8px',fontSize:'11px',color:staffRegenResult.error?C.red:C.green}}>{staffRegenResult.error||<>Temp password: <strong>{staffRegenResult.password}</strong> - shown once.</>}</div>
              : <div onClick={()=>regeneratingStaffId!==u.id&&regenerateStaffPassword('underwriter',u)} style={{marginTop:'6px',fontSize:'11px',color:C.blue,cursor:'pointer'}}>{regeneratingStaffId===u.id?'Generating…':'Not yet claimed - show temp password'}</div>)}
          </div>
        ))}
        {underwriterNotice&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{underwriterNotice}</div>}
        {underwriterCredentialNotice&&<div style={{background:'#fff',border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Underwriter account created</div>
          {underwriterCredentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{underwriterCredentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again. They sign in at /underwriter-portal.</div>
        </div>}
        {showAddUnderwriter ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={underwriterForm.fullName} onChange={e=>setUnderwriterForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={underwriterForm.email} onChange={e=>setUnderwriterForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>setShowAddUnderwriter(false)}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddUnderwriter} disabled={savingUnderwriter||!underwriterForm.fullName.trim()||!underwriterForm.email.trim()}>{savingUnderwriter?'Saving…':'Add underwriter'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setShowAddUnderwriter(true)}>+ Add an underwriter</Btn>
        )}
      </div>

      <div style={{background:C.amberLight,border:`1px solid ${C.amber}`,borderRadius:'12px',padding:'14px 16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.amber,marginBottom:'4px'}}>Claims approvers - decide payouts</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>A different role from underwriting - decides whether to pay a submitted claim, in the Claims Portal (/claims-portal), never here.</div>
        {approvers.filter(a=>a.active).length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>None yet - claims wait here until someone can review them.</div>}
        {approvers.filter(a=>a.active).map(a=>(
          <div key={a.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',marginBottom:'6px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontSize:'13px'}}>{a.full_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>{a.medsa_id}</div>
              </div>
              <span onClick={()=>offboardingId!==a.id&&offboardApprover(a)} style={{fontSize:'11px',color:C.red,cursor:'pointer',flexShrink:0}}>{offboardingId===a.id?'Offboarding…':'Offboard'}</span>
            </div>
            {a.must_reset_password&&(staffRegenResult?.id===a.id
              ? <div style={{marginTop:'8px',fontSize:'11px',color:staffRegenResult.error?C.red:C.green}}>{staffRegenResult.error||<>Temp password: <strong>{staffRegenResult.password}</strong> - shown once.</>}</div>
              : <div onClick={()=>regeneratingStaffId!==a.id&&regenerateStaffPassword('claims_approver',a)} style={{marginTop:'6px',fontSize:'11px',color:C.blue,cursor:'pointer'}}>{regeneratingStaffId===a.id?'Generating…':'Not yet claimed - show temp password'}</div>)}
          </div>
        ))}
        {approverNotice&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{approverNotice}</div>}
        {approverCredentialNotice&&<div style={{background:'#fff',border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.amber,marginBottom:'6px'}}>✓ Claims approver account created</div>
          {approverCredentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{approverCredentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again. They sign in at /claims-portal.</div>
        </div>}
        {showAddApprover ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={approverForm.fullName} onChange={e=>setApproverForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={approverForm.email} onChange={e=>setApproverForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>setShowAddApprover(false)}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddApprover} disabled={savingApprover||!approverForm.fullName.trim()||!approverForm.email.trim()}>{savingApprover?'Saving…':'Add claims approver'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setShowAddApprover(true)}>+ Add a claims approver</Btn>
        )}
      </div>

      {/* Per your call: agents categorised (independent vs captive), not
          one flat "agents appointed to you" list - same agent_type the
          bulk importer and agent/onboard.js already track, just never
          surfaced as a real distinction here before. */}
      <div style={{background:C.navyLight,border:`1px solid ${C.navy}`,borderRadius:'12px',padding:'14px 16px',marginTop:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.navy,marginBottom:'4px'}}>Independent agents ({appointedAgents.filter(r=>r.agents.agent_type==='independent').length})</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>Not exclusive to you - they keep their own account and any other insurer they're appointed to. Offboarding only removes their appointment here.</div>
        {appointedAgents.filter(r=>r.agents.agent_type==='independent').length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>None yet.</div>}
        {appointedAgents.filter(r=>r.agents.agent_type==='independent').map(r=>(
          <div key={r.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
            <div>
              <div style={{fontSize:'13px'}}>{r.agents.full_name}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>{r.agents.medsa_id}</div>
            </div>
            <span onClick={()=>offboardingId!==r.id&&offboardAgent(r)} style={{fontSize:'11px',color:C.red,cursor:'pointer',flexShrink:0}}>{offboardingId===r.id?'Offboarding…':'Offboard'}</span>
          </div>
        ))}
        {agentNotice&&showAddAgent!=='captive'&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{agentNotice}</div>}
        {agentCredentialNotice&&showAddAgent!=='captive'&&<div style={{background:'#fff',border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Agent account created</div>
          {agentCredentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{agentCredentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again.</div>
        </div>}
        {showAddAgent==='independent' ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={agentForm.fullName} onChange={e=>setAgentForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.email} onChange={e=>setAgentForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.phone} onChange={e=>setAgentForm(f=>({...f,phone:e.target.value}))} placeholder="Phone (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.licenseNumber} onChange={e=>setAgentForm(f=>({...f,licenseNumber:e.target.value}))} placeholder="License number (required if new)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'8px'}}>If this email already has an agent account (e.g. appointed by another insurer), it's just appointed here - name/license aren't required or changed.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setShowAddAgent(null);setAgentNotice(null)}}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddAgent} disabled={savingAgent||!agentForm.fullName.trim()||!agentForm.email.trim()}>{savingAgent?'Saving…':'Add independent agent'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>{setShowAddAgent('independent');setAgentNotice(null);setAgentCredentialNotice(null)}}>+ Add an independent agent</Btn>
        )}
      </div>

      <div style={{background:C.navyLight,border:`1px solid ${C.navy}`,borderRadius:'12px',padding:'14px 16px',marginTop:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.navy,marginBottom:'4px'}}>Captive agents ({appointedAgents.filter(r=>r.agents.agent_type==='captive').length})</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>Tied to you alone at onboarding. Offboarding removes their only appointment.</div>
        {appointedAgents.filter(r=>r.agents.agent_type==='captive').length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>None yet.</div>}
        {appointedAgents.filter(r=>r.agents.agent_type==='captive').map(r=>(
          <div key={r.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
            <div>
              <div style={{fontSize:'13px'}}>{r.agents.full_name}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>{r.agents.medsa_id}</div>
            </div>
            <span onClick={()=>offboardingId!==r.id&&offboardAgent(r)} style={{fontSize:'11px',color:C.red,cursor:'pointer',flexShrink:0}}>{offboardingId===r.id?'Offboarding…':'Offboard'}</span>
          </div>
        ))}
        {agentNotice&&showAddAgent!=='independent'&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{agentNotice}</div>}
        {agentCredentialNotice&&showAddAgent!=='independent'&&<div style={{background:'#fff',border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Agent account created</div>
          {agentCredentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{agentCredentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again.</div>
        </div>}
        {showAddAgent==='captive' ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={agentForm.fullName} onChange={e=>setAgentForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.email} onChange={e=>setAgentForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.phone} onChange={e=>setAgentForm(f=>({...f,phone:e.target.value}))} placeholder="Phone (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={agentForm.licenseNumber} onChange={e=>setAgentForm(f=>({...f,licenseNumber:e.target.value}))} placeholder="License number (required if new)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'8px'}}>If this email already has an agent account, it's just appointed here - name/license aren't required or changed.</div>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setShowAddAgent(null);setAgentNotice(null)}}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddAgent} disabled={savingAgent||!agentForm.fullName.trim()||!agentForm.email.trim()}>{savingAgent?'Saving…':'Add captive agent'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>{setShowAddAgent('captive');setAgentNotice(null);setAgentCredentialNotice(null)}}>+ Add a captive agent</Btn>
        )}
      </div>

      {decisionNotice&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'10px 14px',marginTop:'16px',fontSize:'12px',color:C.green,fontWeight:600}}>✓ {decisionNotice}</div>}
      {appointmentRequests.length>0&&<div style={{background:C.navyLight,border:`1px solid ${C.navy}`,borderRadius:'12px',padding:'14px 16px',marginTop:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.navy,marginBottom:'4px'}}>Agent appointment requests ({appointmentRequests.length})</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>An agent asking to sell your plans - your own call whether they're actually appointed, same as any real licensing decision.</div>
        {appointmentRequests.map(r=>(
          <div key={r.id} style={{background:'#fff',borderRadius:'8px',padding:'12px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{r.agents?.full_name}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>{r.agents?.email} · {r.agents?.medsa_id}</div>
            {r.proof_document_path&&<div onClick={()=>openProof(r.proof_document_path)} style={{fontSize:'12px',color:C.blue,cursor:'pointer',marginBottom:'8px'}}>📄 View submitted proof</div>}
            {rejectReasonId===r.id ? (
              <div>
                <textarea value={rejectReason} onChange={e=>setRejectReason(e.target.value)} rows={2} placeholder="Reason (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
                <div style={{display:'flex',gap:'8px'}}>
                  <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setRejectReasonId(null);setRejectReason('')}}>Cancel</Btn>
                  <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={decidingAppointmentId===r.id} onClick={()=>decideAppointment(r.id,false,rejectReason,r.agents?.full_name)}>Confirm reject</Btn>
                </div>
              </div>
            ) : (
              <div style={{display:'flex',gap:'8px'}}>
                <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={decidingAppointmentId===r.id} onClick={()=>decideAppointment(r.id,true,null,r.agents?.full_name)}>{decidingAppointmentId===r.id?'Saving…':'✓ Appoint'}</Btn>
                <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={decidingAppointmentId===r.id} onClick={()=>setRejectReasonId(r.id)}>✕ Reject</Btn>
              </div>
            )}
          </div>
        ))}
      </div>}
    </div>
  )
}

// ── POLICY ROSTER (every patient + plan bought under this insurer) ───────────
// The "storage" the insurer asked for - a live record of every policy
// actually on file, patient and plan both, not just the plans themselves
// (that's the Plans tab) or claims against them (Claims tab). Read-only -
// Medsa doesn't edit a policy from here, an agent does that in their own
// portal; this is the insurer's own oversight view.
function PolicyRosterScreen({ company }) {
  const [policies,setPolicies]=useState([])
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(true)
  const [confirmingId,setConfirmingId]=useState(null)
  const [confirmedByName,setConfirmedByName]=useState('')
  const [paymentReference,setPaymentReference]=useState('')
  const [proofFile,setProofFile]=useState(null)
  const [confirmError,setConfirmError]=useState(null)
  const [confirming,setConfirming]=useState(false)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('agent_policies')
      .select('id, patient_name, plan_name, policy_number, status, premium, start_date, renewal_date, underwriter_status, underwriter_decision_reason, contract_ready_at, patient_signed_at, renewal_terms_confirmed_at, renewal_underwriter_status, renewal_underwriter_decision_reason, premium_confirmed_by, premium_payment_reference, premium_proof_path, agents(full_name), insurance_plans(renewal_requires_underwriter_review)')
      .eq('institution_id', company.institutionRefId).order('created_at', { ascending: false })
    setPolicies(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  // Two separate moments this screen is the ONLY place that can move a
  // policy forward, because only the insurer's own back-office really
  // knows the money landed: first issuance (quote, approved by
  // underwriting, waiting on premium) and a renewal (terms locked in by
  // the agent once the patient signed, waiting on the renewal premium).
  // Never the agent, on either - see mark_premium_received.js /
  // confirm_renewal.js for why.
  const needsPremium = policies.filter(p => p.underwriter_status==='approved' && p.status==='quote')
  // Item 5: a plan requiring underwriter review on renewal isn't ready
  // for payment confirmation until that review is actually approved -
  // confirm_renewal.js itself also refuses it, this just keeps it off
  // the list so finance staff aren't shown something they'd be rejected
  // for trying to confirm.
  const needsRenewalConfirm = policies.filter(p => p.status==='renewal_in_progress' && p.renewal_terms_confirmed_at && (!p.insurance_plans?.renewal_requires_underwriter_review || p.renewal_underwriter_status==='approved'))
  const awaitingUnderwriterRenewal = policies.filter(p => p.status==='renewal_in_progress' && p.renewal_terms_confirmed_at && p.insurance_plans?.renewal_requires_underwriter_review && p.renewal_underwriter_status!=='approved')
  const actionable = [...needsPremium.map(p=>({...p, _kind:'issue'})), ...needsRenewalConfirm.map(p=>({...p, _kind:'renew'}))]

  async function submitConfirm(p) {
    if (!confirmedByName.trim()) { setConfirmError("Enter who's confirming this - it's kept on the audit record."); return }
    setConfirming(true)
    setConfirmError(null)
    const endpoint = p._kind==='renew' ? '/api/insurer/confirm_renewal' : '/api/insurer/mark_premium_received'
    try {
      // Proof upload is optional (a reference number alone is still
      // accepted) - per your call, real bank/portal reconciliation is
      // reference+amount+cycle matching, not always a document. This just
      // gives finance staff somewhere to attach one when they have it.
      let proofPath = null
      if (proofFile) {
        const path = `${p.id}/premium-proof-${Date.now()}-${proofFile.name}`
        const { error: upErr } = await supabase.storage.from('policy-contracts').upload(path, proofFile)
        if (upErr) throw upErr
        proofPath = path
      }
      const res = await fetch(endpoint, {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ policyId: p.id, institutionId: company.institutionRefId, sessionToken: company.sessionToken, confirmedByName: confirmedByName.trim(), paymentReference: paymentReference.trim()||null, proofPath }),
      })
      const json = await res.json()
      if (json.status !== 'OK') throw new Error(json.message || 'Could not confirm.')
      setConfirmingId(null); setConfirmedByName(''); setPaymentReference(''); setProofFile(null)
      load()
    } catch (e) {
      setConfirmError(e.message)
    } finally {
      setConfirming(false)
    }
  }

  const filtered = policies.filter(p => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [p.patient_name, p.plan_name, p.policy_number].filter(Boolean).some(s => s.toLowerCase().includes(q))
  })

  async function viewPremiumProof(path) {
    const { data, error } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (!error && data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  return (
    <div style={{padding:'16px'}}>
      {awaitingUnderwriterRenewal.length>0&&<div style={{marginBottom:'18px'}}>
        <SecLabel>Waiting on underwriter review ({awaitingUnderwriterRenewal.length})</SecLabel>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>These plans require underwriter review on renewal - nothing for you to do here until that's decided.</div>
        {awaitingUnderwriterRenewal.map(p=>(
          <Card key={`uw-${p.id}`} style={{padding:'12px 16px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{p.patient_name} - {p.plan_name}</div>
            <div style={{fontSize:'11px',color:p.renewal_underwriter_status==='declined'?C.red:C.textMuted}}>{p.renewal_underwriter_status==='declined' ? `Declined: ${p.renewal_underwriter_decision_reason||'No reason given'}` : 'Pending underwriter decision'}</div>
          </Card>
        ))}
      </div>}
      {actionable.length>0&&<div style={{marginBottom:'18px'}}>
        <SecLabel>Needs your confirmation ({actionable.length})</SecLabel>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>Only your back-office can confirm the premium actually landed - this is the one step that activates a policy or a renewal. Enter who's confirming for the audit record.</div>
        {actionable.map(p=>(
          <Card key={`${p._kind}-${p.id}`} style={{padding:'12px 16px',marginBottom:'8px',background:C.navyLight}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{p.patient_name} - {p.plan_name}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>{p._kind==='renew' ? `Renewal ready - HK$${p.premium}/mo from ${p.renewal_date?new Date(p.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}, patient signed` : `Underwriter approved - awaiting premium`}</div>
            {confirmingId===`${p._kind}-${p.id}` ? (
              <div>
                <input value={confirmedByName} onChange={e=>setConfirmedByName(e.target.value)} placeholder="Your name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'6px',fontFamily:'inherit'}}/>
                <input value={paymentReference} onChange={e=>setPaymentReference(e.target.value)} placeholder="Payment reference (optional)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'6px',fontFamily:'inherit'}}/>
                <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Proof of payment (optional)</div>
                <input type="file" accept=".pdf,.jpg,.jpeg,.png" onChange={e=>setProofFile(e.target.files[0])} style={{width:'100%',fontSize:'11px',marginBottom:'8px'}}/>
                {confirmError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{confirmError}</div>}
                <div style={{display:'flex',gap:'8px'}}>
                  <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setConfirmingId(null);setConfirmError(null);setProofFile(null)}}>Cancel</Btn>
                  <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={confirming} onClick={()=>submitConfirm(p)}>{confirming?'Confirming…':'Confirm premium received'}</Btn>
                </div>
              </div>
            ) : (
              <Btn variant="primary" style={{width:'100%',fontSize:'12px'}} onClick={()=>{setConfirmingId(`${p._kind}-${p.id}`);setConfirmedByName('');setPaymentReference('');setProofFile(null);setConfirmError(null)}}>Confirm premium received</Btn>
            )}
          </Card>
        ))}
      </div>}
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by patient, plan, or policy number…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'14px'}}/>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{policies.length===0?'No policies on file yet.':'No policies match your search.'}</div>}
      {!loading&&filtered.map(p=>(
        <Card key={p.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{p.patient_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_name} - {p.policy_number||'No policy number yet'}</div>
              <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>Written by {p.agents?.full_name||'an agent'}</div>
            </div>
            <span style={{fontSize:'10px',fontWeight:600,padding:'3px 9px',borderRadius:'20px',background:p.underwriter_status==='approved'?C.greenLight:p.underwriter_status==='declined'?C.redLight:C.amberLight,color:p.underwriter_status==='approved'?C.green:p.underwriter_status==='declined'?C.red:C.amber,whiteSpace:'nowrap'}}>
              {p.underwriter_status==='approved'?'Approved':p.underwriter_status==='declined'?'Declined':'Pending'}
            </span>
          </div>
          <div style={{fontSize:'11px',color:C.textMuted}}>HK${p.premium}/mo · {p.status}{p.renewal_date?` · renews ${new Date(p.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:''}</div>
          {/* Real gap: a declined policy showed the badge but never why -
              the reason only ever lived in the agent portal's own card
              and the inquiry's message thread, neither reachable from
              here, so the insurer had no way to see their own
              underwriter's stated reason without asking the agent. */}
          {p.underwriter_status==='declined'&&p.underwriter_decision_reason&&
            <div style={{marginTop:'8px',background:C.redLight,borderRadius:'8px',padding:'8px 10px',fontSize:'11px',color:C.red}}>{p.underwriter_decision_reason}</div>}
          {p.premium_confirmed_by&&<div style={{marginTop:'6px',fontSize:'11px',color:C.textMuted}}>
            Premium confirmed by {p.premium_confirmed_by}{p.premium_payment_reference?` · ref ${p.premium_payment_reference}`:''}
            {p.premium_proof_path&&<span onClick={()=>viewPremiumProof(p.premium_proof_path)} style={{color:C.blue,cursor:'pointer',marginLeft:'6px'}}>📎 View proof</span>}
          </div>}
        </Card>
      ))}
    </div>
  )
}

// ── CLAIMS LOG (admin view - real claims, tap one to approve/reject) ──────────
// Was a hardcoded sample array (fake patients, fake "Admin override" buttons
// that did nothing) - now the real insurance_claims table, same rows an
// agent sees via their emailed /claim-review link. Tapping a card opens
// that same real AgentClaimView right here instead of only being reachable
// via a link, so this dashboard isn't a second, disconnected surface.
export function InsuranceAdminClaimsLog({ onOpenClaim, company }) {
  const [filter,setFilter]=useState('All')
  const [search,setSearch]=useState('')
  const [claims,setClaims]=useState([])
  const [loading,setLoading]=useState(true)
  const [pluginEnabled,setPluginEnabled]=useState(false)
  const [pluginConfigured,setPluginConfigured]=useState(false)
  const [pushingId,setPushingId]=useState(null)
  const [pushNotice,setPushNotice]=useState(null)
  const [showPluginSettings,setShowPluginSettings]=useState(false)

  async function load() {
    setLoading(true)
    // Scoped to the logged-in company, matching PlanManager's own
    // company_name filter above - this dashboard is a single insurer's
    // view, not a cross-insurer one.
    const { data } = await supabase.from('insurance_claims')
      .select('*, patients(full_name), insurance_plans!inner(plan_name, company_name)')
      .eq('insurance_plans.company_name', company.name)
      .order('submitted_at', { ascending: false })
      .limit(50)
    setClaims(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.name])

  // Claims plug-in is a paid add-on (see medsa-admin's Claims plug-in
  // tester) - available to any insurer tier, partnered or TPA-only, that
  // wants patient-uploaded unverified receipts pushed straight into their
  // own system (e.g. their own MediConCen connection) instead of only
  // being read here.
  useEffect(() => {
    async function loadPlugin() {
      const { data } = await supabase.from('insurance_companies')
        .select('claims_plugin_enabled, claims_webhook_url').eq('id', company.id).maybeSingle()
      setPluginEnabled(!!data?.claims_plugin_enabled)
      setPluginConfigured(!!data?.claims_webhook_url)
    }
    if (company.id) loadPlugin()
  }, [company.id])

  async function handlePushClaim(claimId) {
    setPushingId(claimId); setPushNotice(null)
    try {
      const res = await fetch('/api/insurer/push_claim', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyId: company.id, claimId }),
      })
      const data = await res.json()
      setPushNotice(res.ok ? { id: claimId, ok: true, text: 'Pushed to your system.' } : { id: claimId, ok: false, text: data.error || 'Push failed.' })
    } catch {
      setPushNotice({ id: claimId, ok: false, text: 'Could not reach Medsa - try again.' })
    }
    setPushingId(null)
  }

  function exportCsv() {
    const header = ['Claim ref','Patient','Plan','Amount HKD','Status','Verification flag','Submitted at']
    const rows = filtered.map(c => [c.claim_ref, c.patients?.full_name||'', c.insurance_plans?.plan_name||'', c.amount??'', c.status, c.verification_flag||'', c.submitted_at||''])
    const csv = [header, ...rows].map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n')
    const blob = new Blob([csv], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Claims-${company.name}-${new Date().toISOString().slice(0,10)}.csv`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
  }

  const statusMeta = {
    approved: {label:'Approved', type:'ok'},
    partially_approved: {label:'Partially approved', type:'due'},
    rejected: {label:'Rejected', type:'full'},
    pending_review: {label:'Pending review', type:'due'},
    settled: {label:'Settled', type:'ok'},
  }
  const sourceLabel = { clinic_ops:'ClinicOps', external_clinic:'TPA portal', api_client:'Insurer API', patient_unverified_upload:'Patient upload' }
  const statusFiltered = filter==='All' ? claims
    : filter==='Pending' ? claims.filter(c=>c.status==='pending_review')
    : filter==='Approved' ? claims.filter(c=>['approved','partially_approved','settled'].includes(c.status))
    : filter==='Rejected' ? claims.filter(c=>c.status==='rejected')
    : claims.filter(c=>c.verification_flag==='patient_unverified_receipt')
  // Real gap this closes: with the plugin/CSV-export additions this list
  // routinely runs to 50 claims and there was no way to jump to one
  // patient or claim ref without scrolling the whole thing - the status
  // chips filter by outcome, not by who or what.
  const filtered = statusFiltered.filter(c => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [c.patients?.full_name, c.insurance_plans?.plan_name, c.claim_ref].filter(Boolean).some(s => s.toLowerCase().includes(q))
  })
  const counts = {
    Pending: claims.filter(c=>c.status==='pending_review').length,
    Approved: claims.filter(c=>['approved','partially_approved','settled'].includes(c.status)).length,
    Rejected: claims.filter(c=>c.status==='rejected').length,
    Unverified: claims.filter(c=>c.verification_flag==='patient_unverified_receipt').length,
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}><strong>Claims flow:</strong> Submitted via ClinicOps, the TPA portal, the direct API, or a patient's own unverified upload - all land here. Tap a claim to approve or reject it, same decision an agent makes from their emailed link.</div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr 1fr',gap:'8px',padding:'16px 16px 0'}}>
        {[{label:'Pending',value:counts.Pending,color:C.amber,bg:C.amberLight},{label:'Approved',value:counts.Approved,color:C.green,bg:C.greenLight},{label:'Rejected',value:counts.Rejected,color:C.red,bg:C.redLight},{label:'Unverified',value:counts.Unverified,color:C.navy,bg:C.navyLight}].map(s=>(
          <div key={s.label} style={{background:s.bg,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px',textAlign:'center'}}>
            <div style={{fontSize:'22px',fontWeight:700,color:s.color}}>{s.value}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{s.label}</div>
          </div>
        ))}
      </div>
      <div style={{padding:'12px 16px 0'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by patient, plan, or claim ref…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      <div style={{display:'flex',gap:'6px',padding:'12px 16px',alignItems:'center',flexWrap:'wrap'}}>
        {['All','Pending','Approved','Rejected','Unverified'].map(f=>(
          <div key={f} onClick={()=>setFilter(f)} style={{flexShrink:0,padding:'5px 14px',borderRadius:'20px',cursor:'pointer',fontSize:'12px',fontWeight:500,background:filter===f?C.green:C.card,color:filter===f?'#fff':C.textSub,border:`0.5px solid ${filter===f?C.green:C.border}`}}>{f}</div>
        ))}
        <div onClick={exportCsv} style={{marginLeft:'auto',fontSize:'12px',color:C.navy,fontWeight:600,cursor:'pointer'}}>⭳ Export CSV</div>
      </div>
      {pluginEnabled&&<div style={{margin:'0 16px 12px'}}>
        <div onClick={()=>setShowPluginSettings(s=>!s)} style={{fontSize:'12px',color:C.navy,fontWeight:600,cursor:'pointer'}}>{showPluginSettings?'▾':'▸'} Claims plug-in {pluginConfigured?'(connected)':'(not connected yet)'}</div>
        {showPluginSettings&&<ClaimsPluginSettings companyId={company.id}/>}
      </div>}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{search.trim()?'No claims match your search.':'No claims here yet.'}</div>}
      {filtered.map((c)=>{
        const meta = statusMeta[c.status] || {label:c.status, type:'due'}
        const isUnverifiedReceipt = c.verification_flag==='patient_unverified_receipt'
        return (
          <Card key={c.id} onClick={()=>onOpenClaim(c.claim_ref)} style={{padding:'14px 16px',cursor:'pointer'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{c.patients?.full_name||'Unknown patient'}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{c.insurance_plans?.plan_name}</div>
              </div>
              <div style={{textAlign:'right'}}>
                <div style={{fontSize:'15px',fontWeight:700,color:C.navy}}>{c.amount!=null?`HK$${c.amount}`:'—'}</div>
                <Badge text={meta.label} type={meta.type}/>
              </div>
            </div>
            {isUnverifiedReceipt&&<div style={{fontSize:'11px',color:C.amber,marginBottom:'6px'}}>⚠ Patient-uploaded, not verified by Medsa</div>}
            <div style={{fontSize:'11px',color:C.textMuted}}>
              Submitted {c.submitted_at?new Date(c.submitted_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'}):'-'} · {c.claim_ref} · via {sourceLabel[c.source_type]||'ClinicOps'}
            </div>
            {isUnverifiedReceipt&&pluginEnabled&&pluginConfigured&&<div style={{marginTop:'8px'}} onClick={e=>e.stopPropagation()}>
              <Btn style={{fontSize:'12px'}} onClick={()=>handlePushClaim(c.id)} disabled={pushingId===c.id}>{pushingId===c.id?'Pushing…':'Push to your system'}</Btn>
              {pushNotice?.id===c.id&&<div style={{fontSize:'11px',marginTop:'4px',color:pushNotice.ok?C.green:C.red}}>{pushNotice.text}</div>}
            </div>}
          </Card>
        )
      })}
    </div>
  )
}

// ── PRE-AUTHORIZATION REQUESTS (real GOP flow) ─────────────────────────────
// Real gap this closes: "pre-authorization" used to just mean an amber
// Medsa's own platform subscription - a flat monthly fee medsa-admin sets
// and the insurer pays via the Checkout link admin sends them, shown here
// read-only so the insurer can see their own status. (Stripe Connect
// self-serve checkout, where the insurer's own connected account took the
// patient's first premium directly, was removed per your call - you don't
// want to deal with Stripe on that side at all, just a confirming
// mechanism once the money has actually landed in the insurer's own
// system. See the payment-confirmation API work instead.)
// Per your call: no Stripe for the platform fee any more - it's a real
// contracted fee, billed annually per the signed contract's own terms
// (not a Stripe-style monthly subscription), by bank transfer only,
// arranged directly with the insurer's billing contact and confirmed on
// medsa-admin's side (markBankTransferReceived), which is also now what
// gates approve_insurer.js issuing a login at all - receive payment
// first, not bill-after-activating. By the time an insurer can ever sign
// in, the first year's transfer has already been confirmed, so this
// screen is read-only status, not something they act on.
function PaymentsManager({ company }) {
  const [status,setStatus]=useState(null)
  const [loading,setLoading]=useState(true)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_companies')
      .select('platform_fee_hkd_annual, platform_fee_status, platform_fee_paid_through')
      .eq('id', company.id).maybeSingle()
    setStatus(data)
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id])

  if (loading || !status) return <div style={{padding:'40px 24px',textAlign:'center',color:C.textMuted,fontSize:'13px'}}>Loading…</div>

  const feePaid = status.platform_fee_status === 'active'

  return (
    <div style={{padding:'16px 20px'}}>
      <Card style={{padding:'16px 18px',marginBottom:'16px'}}>
        <div style={{fontSize:'14px',fontWeight:700,marginBottom:'4px'}}>Medsa platform fee</div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>Medsa's own revenue is a flat annual platform fee, set in your signed contract - not a per-case or commission-shaped charge. Billed by bank transfer, arranged directly with your billing contact - nothing to do on this screen.</div>
        <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
          <div style={{fontSize:'16px',fontWeight:700}}>{status.platform_fee_hkd_annual ? `HK$${status.platform_fee_hkd_annual}/yr` : 'Not set yet'}</div>
          <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',fontWeight:600,background:feePaid?C.greenLight:status.platform_fee_status==='past_due'?C.amberLight:C.card,color:feePaid?C.green:status.platform_fee_status==='past_due'?C.amber:C.textMuted}}>
            {feePaid?'Paid':status.platform_fee_status==='past_due'?'Payment past due':status.platform_fee_status==='canceled'?'Cancelled':'Not started'}
          </span>
        </div>
        {feePaid&&status.platform_fee_paid_through&&
          <div style={{fontSize:'11px',color:C.textSub,marginTop:'6px'}}>Paid through {new Date(status.platform_fee_paid_through).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - renews once Medsa confirms next year's transfer.</div>}
        {!feePaid&&
          <div style={{marginTop:'12px',padding:'10px 12px',background:C.cream,borderRadius:'8px',fontSize:'12px',color:C.textSub}}>Medsa will contact your billing contact directly with transfer details. This screen updates once Medsa confirms it's received.</div>}
      </Card>
    </div>
  )
}

// warning on an already-submitted claim, decided with the exact same
// Approve/Reject a reviewer uses on anything else - not a real GOP
// (Guarantee of Payment) obtained BEFORE the visit happens, which is what
// pre-authorization actually means in insurance. This is that real,
// separate, pre-treatment protocol: ClinicOps submits a request (patient,
// plan, category, estimated cost, description) before billing anything,
// an insurer decides it here, and only an APPROVED request generates a
// GOP code the clinic can enter at billing time to clear the preauth gate
// (see adjudicateClaim's gopCode matching). Reimbursement claims never
// need this at all - see isReimbursementOnly - since the visit (and
// payment) already happened by the time those are ever submitted.
function generateGopCode() {
  return `GOP-${Math.random().toString(36).slice(2, 8).toUpperCase()}`
}
function PreauthRequestsManager({ company }) {
  const [filter,setFilter]=useState('Pending')
  const [search,setSearch]=useState('')
  const [requests,setRequests]=useState([])
  const [loading,setLoading]=useState(true)
  const [decidingId,setDecidingId]=useState(null)
  const [denyReasonFor,setDenyReasonFor]=useState(null)
  const [denyReason,setDenyReason]=useState('')

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('preauth_requests')
      .select('*, patients(full_name, medsa_id), insurance_plans!inner(plan_name, company_name), institutions(name)')
      .eq('insurance_plans.company_name', company.name)
      .order('requested_at', { ascending: false })
      .limit(100)
    setRequests(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.name])

  async function handleApprove(req) {
    setDecidingId(req.id)
    await supabase.from('preauth_requests').update({
      status: 'approved', gop_code: generateGopCode(),
      decided_at: new Date().toISOString(), decided_by: company.name,
      // A GOP that stays valid forever would defeat the point of tying it
      // to a specific visit - 30 days covers the normal gap between
      // requesting authorization and the patient actually coming in.
      expires_at: new Date(Date.now() + 30*24*60*60*1000).toISOString(),
    }).eq('id', req.id)
    setDecidingId(null)
    // Real bug this fixes: the default filter is Pending, so the instant
    // a request was approved, reloading the list made its own card
    // vanish from view mid-action - no chance to actually read the GOP
    // code that just appeared, it just "popped out." Switching the
    // filter to match keeps the same card in view with its new code.
    setFilter('Approved')
    load()
  }
  async function handleDeny(req) {
    setDecidingId(req.id)
    await supabase.from('preauth_requests').update({
      status: 'denied', decided_at: new Date().toISOString(), decided_by: company.name,
      denial_reason: denyReason.trim() || null,
    }).eq('id', req.id)
    setDecidingId(null); setDenyReasonFor(null); setDenyReason('')
    setFilter('Denied')
    load()
  }

  const statusMeta = {
    pending: {label:'Pending', type:'due'},
    approved: {label:'Approved', type:'ok'},
    denied: {label:'Denied', type:'full'},
    expired: {label:'Expired', type:'full'},
  }
  const statusFiltered = filter==='All' ? requests : requests.filter(r => r.status === filter.toLowerCase())
  const filtered = statusFiltered.filter(r => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return [r.patients?.full_name, r.insurance_plans?.plan_name, r.institutions?.name, r.policy_number, r.category].filter(Boolean).some(s => s.toLowerCase().includes(q))
  })
  const counts = {
    Pending: requests.filter(r=>r.status==='pending').length,
    Approved: requests.filter(r=>r.status==='approved').length,
    Denied: requests.filter(r=>r.status==='denied').length,
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}><strong>Pre-authorization:</strong> a clinic requests this BEFORE billing a visit that needs your sign-off. Approving issues a one-time GOP code, valid 30 days, that clears this exact request's preauth gate when the clinic bills - separate from claim review, which still happens after.</div>
      </div>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr 1fr',gap:'8px',padding:'16px 16px 0'}}>
        {[{label:'Pending',value:counts.Pending,color:C.amber,bg:C.amberLight},{label:'Approved',value:counts.Approved,color:C.green,bg:C.greenLight},{label:'Denied',value:counts.Denied,color:C.red,bg:C.redLight}].map(s=>(
          <div key={s.label} style={{background:s.bg,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px',textAlign:'center'}}>
            <div style={{fontSize:'22px',fontWeight:700,color:s.color}}>{s.value}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{s.label}</div>
          </div>
        ))}
      </div>
      <div style={{padding:'12px 16px 0'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search by patient, plan, clinic, or category…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      <div style={{display:'flex',gap:'6px',padding:'12px 16px',flexWrap:'wrap'}}>
        {['All','Pending','Approved','Denied'].map(f=>(
          <div key={f} onClick={()=>setFilter(f)} style={{flexShrink:0,padding:'5px 14px',borderRadius:'20px',cursor:'pointer',fontSize:'12px',fontWeight:500,background:filter===f?C.green:C.card,color:filter===f?'#fff':C.textSub,border:`0.5px solid ${filter===f?C.green:C.border}`}}>{f}</div>
        ))}
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{search.trim()?'No requests match your search.':'No pre-authorization requests here yet.'}</div>}
      {filtered.map(r=>{
        const meta = statusMeta[r.status] || {label:r.status, type:'due'}
        return (
          <Card key={r.id} style={{padding:'14px 16px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{r.patients?.full_name||'Unknown patient'}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{r.insurance_plans?.plan_name}{r.institutions?.name?` · ${r.institutions.name}`:''}{r.policy_number?` · Policy ${r.policy_number}`:''}</div>
              </div>
              <div style={{textAlign:'right'}}>
                <div style={{fontSize:'15px',fontWeight:700,color:C.navy}}>{r.estimated_amount_hkd!=null?`HK$${r.estimated_amount_hkd}`:'—'}</div>
                <Badge text={meta.label} type={meta.type}/>
              </div>
            </div>
            <div style={{fontSize:'12px',color:C.text,marginBottom:'4px'}}>{r.category?`${r.category} - `:''}{r.description||'No description given.'}</div>
            {r.estimated_patient_payable_hkd!=null&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>Computed against this plan's terms: patient ~HK${r.estimated_patient_payable_hkd.toFixed(0)} · you cover ~HK${r.estimated_insurer_payable_hkd.toFixed(0)}</div>}
            {r.notes&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>{r.notes}</div>}
            <div style={{fontSize:'11px',color:C.textMuted}}>Requested {r.requested_at?new Date(r.requested_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'}):'-'}{r.requested_by?` by ${r.requested_by}`:''}</div>
            {r.status==='approved'&&<div style={{marginTop:'8px',background:C.greenXLight,border:`0.5px solid ${C.greenLight}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',color:C.green}}>
              GOP code: <strong>{r.gop_code}</strong>{r.used_at?' · already used on a claim':` · valid until ${new Date(r.expires_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}`}
            </div>}
            {r.status==='denied'&&r.denial_reason&&<div style={{marginTop:'8px',fontSize:'12px',color:C.red}}>Denied: {r.denial_reason}</div>}
            {r.status==='pending'&&<div style={{marginTop:'10px'}}>
              {denyReasonFor===r.id ? (
                <div>
                  <textarea value={denyReason} onChange={e=>setDenyReason(e.target.value)} placeholder="Reason for denial…" rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'12px',background:C.beige,outline:'none',fontFamily:'inherit',resize:'none',boxSizing:'border-box',marginBottom:'6px'}}/>
                  <div style={{display:'flex',gap:'8px'}}>
                    <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setDenyReasonFor(null);setDenyReason('')}}>Cancel</Btn>
                    <button onClick={()=>handleDeny(r)} disabled={decidingId===r.id} style={{flex:1,border:'none',background:C.red,color:'#fff',borderRadius:'8px',fontSize:'12px',fontWeight:500,cursor:'pointer',fontFamily:'inherit'}}>{decidingId===r.id?'Saving…':'Confirm deny'}</button>
                  </div>
                </div>
              ) : (
                <div style={{display:'flex',gap:'8px'}}>
                  <button onClick={()=>handleApprove(r)} disabled={decidingId===r.id} style={{flex:1,border:'none',background:C.green,color:'#fff',borderRadius:'8px',padding:'10px',fontSize:'12px',fontWeight:500,cursor:'pointer',fontFamily:'inherit'}}>{decidingId===r.id?'Saving…':'✓ Approve'}</button>
                  <button onClick={()=>setDenyReasonFor(r.id)} disabled={decidingId===r.id} style={{flex:1,border:`0.5px solid ${C.red}`,background:'transparent',color:C.red,borderRadius:'8px',padding:'10px',fontSize:'12px',fontWeight:500,cursor:'pointer',fontFamily:'inherit'}}>◎ Deny</button>
                </div>
              )}
            </div>}
          </Card>
        )
      })}
    </div>
  )
}

// Webhook config for the claims plug-in - same shape as PolicyVerificationManager's
// API-mode form, since it's the same underlying pattern (a locked-down
// credential the browser can't read back, written via a service-role API
// route). Only rendered once claims_plugin_enabled is true for this company.
function ClaimsPluginSettings({ companyId }) {
  const [url,setUrl]=useState('')
  const [keyInput,setKeyInput]=useState('')
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)

  async function save() {
    setSaving(true); setNotice(null)
    try {
      const res = await fetch('/api/insurer/set_claims_plugin_config', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyId, claimsWebhookUrl: url, claimsWebhookKey: keyInput }),
      })
      const data = await res.json()
      setNotice(res.ok ? 'Saved.' : (data.error || 'Could not save.'))
    } catch {
      setNotice('Could not reach Medsa - try again.')
    }
    setSaving(false)
  }

  return (
    <Card style={{padding:'14px 16px',marginTop:'8px'}}>
      <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>Medsa POSTs each unverified receipt (claim details + short-lived signed document links) to your endpoint when you tap "Push to your system" on it.</div>
      <div style={{marginBottom:'8px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Your endpoint URL</div>
        <input value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://your-system.example.com/claims-inbox" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      <div style={{marginBottom:'10px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>API key (leave blank to keep the current one)</div>
        <input type="password" value={keyInput} onChange={e=>setKeyInput(e.target.value)} placeholder="Sent as a Bearer token" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>
      {notice&&<div style={{fontSize:'12px',color:notice==='Saved.'?C.green:C.red,marginBottom:'8px'}}>{notice}</div>}
      <Btn variant="navy" style={{width:'100%'}} onClick={save} disabled={saving||!url.trim()}>{saving?'Saving…':'Save endpoint'}</Btn>
    </Card>
  )
}

// ── AGENT CLAIM VIEW (standalone page sent to agents via link) ────────────────
// Real claim, real decision - claimRef comes from the URL (see
// pages/claim-review.jsx), same pattern as the /referral-portal?receive=
// and /share links elsewhere. Was previously a single hardcoded claim
// object with no props at all - approve/reject never wrote anywhere.
export function AgentClaimView({ claimRef, readOnly=false }) {
  const [decision,setDecision]=useState(null)
  const [reason,setReason]=useState('')
  const [otherReason,setOtherReason]=useState('')
  const [submitted,setSubmitted]=useState(false)
  const [submitting,setSubmitting]=useState(false)
  const [claim,setClaim]=useState(null)
  const [medicalRecord,setMedicalRecord]=useState(null)
  const [attachments,setAttachments]=useState([])
  const [loading,setLoading]=useState(true)
  const [notFound,setNotFound]=useState(false)
  const [loadError,setLoadError]=useState(null)
  const REJECT_REASONS=['Not covered under current plan','Pre-existing condition exclusion','Missing supporting documents','Treatment not pre-authorised','Duplicate claim','Other (specify below)']

  useEffect(() => {
    async function load() {
      // Real bug this fixes: notFound/loadError only ever got set to
      // true, never reset - so a first run that concluded "not found"
      // (e.g. claimRef was momentarily undefined before the page's own
      // router finished hydrating - see pages/claim-review.jsx) left the
      // component stuck on that screen forever, even once a later run of
      // this same effect (claimRef change triggers it, see the deps
      // array below) successfully loaded a real claim into state.
      setLoading(true); setNotFound(false); setLoadError(null)
      if (!claimRef) { setLoading(false); setNotFound(true); return }
      try {
        const { data: c, error: claimErr } = await supabase.from('insurance_claims')
          .select('*, patients(full_name, medsa_id), insurance_plans(plan_name, company_name), institutions(name)')
          .eq('claim_ref', claimRef).maybeSingle()
        // A real query error (e.g. a column anon can't select) used to
        // read identically to "no claim" - !c is true either way - which
        // made an actual bug invisible as a silent, generic "not found"
        // with no way to tell it apart from a genuinely wrong link.
        if (claimErr) throw claimErr
        if (!c) { setLoading(false); setNotFound(true); return }
        setClaim(c)
        const { data: rec } = await supabase.from('medical_records').select('*').eq('insurance_claim_id', c.id).maybeSingle()
        setMedicalRecord(rec||null)
        if (rec) {
          const { data: atts } = await supabase.from('medical_record_attachments').select('*').eq('medical_record_id', rec.id)
          setAttachments(atts||[])
        }
      } catch (err) {
        setLoadError(err.message || 'Could not load this claim.')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [claimRef])

  async function handleDecide() {
    if (!claim) return
    setSubmitting(true)
    const finalReason = reason==='Other (specify below)' ? otherReason : reason
    if (decision==='approve') {
      const payable = (claim.patient_copay_amount||0) + (claim.deductible_applied||0)
      await supabase.from('insurance_claims').update({
        status: payable===0 ? 'settled' : 'approved',
        settled_at: payable===0 ? new Date().toISOString() : null,
      }).eq('id', claim.id)
      // Real gap this closes: a receipt could sit "unverified" forever
      // even after a real human actually checked it closely enough to
      // pay out against it - approving IS that check. Doesn't help this
      // same claim (already decided either way), but a verified document
      // is trusted evidence for whatever comes next - a different
      // insurer's underwriting, a renewal, another claim - without that
      // next reviewer re-checking it from scratch.
      const unverifiedIds = attachments.filter(a=>a.verification_status!=='verified').map(a=>a.id)
      if (unverifiedIds.length>0) {
        await supabase.from('medical_record_attachments').update({ verification_status: 'verified' }).in('id', unverifiedIds)
      }
    } else {
      await supabase.from('insurance_claims').update({ status:'rejected', rejection_reason: finalReason||null }).eq('id', claim.id)
    }
    setSubmitting(false)
    setSubmitted(true)
  }

  if (loading) return <div style={{background:C.beige,flex:1,padding:'32px 20px',textAlign:'center',fontSize:'13px',color:C.textMuted}}>Loading...</div>
  if (loadError) return <div style={{background:C.beige,flex:1,padding:'32px 20px',textAlign:'center',fontSize:'13px',color:C.red}}>Could not load this claim: {loadError}</div>
  if (notFound) return <div style={{background:C.beige,flex:1,padding:'32px 20px',textAlign:'center',fontSize:'13px',color:C.textMuted}}>No claim found for this link.</div>

  if(submitted) return (
    <div style={{background:C.beige,flex:1,padding:'32px 20px',textAlign:'center'}}>
      <div style={{fontSize:'40px',marginBottom:'16px'}}>{decision==='approve'?'✓':'◎'}</div>
      <div style={{fontSize:'18px',fontWeight:700,color:decision==='approve'?C.green:C.red,marginBottom:'8px'}}>Claim {decision==='approve'?'approved':'rejected'}</div>
      <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',textAlign:'left'}}>
        <div style={{fontSize:'13px',fontWeight:500}}>Claim {claim.claim_ref} · {decision==='approve'?'Approved':'Rejected'}</div>
        {reason&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'4px'}}>Reason: {reason==='Other (specify below)'?otherReason:reason}</div>}
      </div>
    </div>
  )
  // Real gap this closes: reopening an already-decided claim (via the
  // insurer portal's Claims tab) landed on the exact same "Your decision"
  // Approve/Reject screen as a claim that had never been touched -
  // nothing here said a decision already existed, so overriding one read
  // as deciding it for the first time. A reviewer needs to know they're
  // about to CHANGE a standing decision, not make one.
  const alreadyDecided = claim.status !== 'pending_review'
  const decidedStatusLabel = {approved:'Approved',partially_approved:'Partially approved',rejected:'Rejected',settled:'Settled'}[claim.status] || claim.status

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{background:C.navy,padding:'20px 16px',color:'#fff'}}>
        <div style={{fontSize:'11px',opacity:0.6,letterSpacing:'1px',textTransform:'uppercase',marginBottom:'4px'}}>Claim review · {claim.claim_ref}</div>
        <div style={{fontSize:'18px',fontWeight:700}}>{claim.patients?.full_name||'Unknown patient'}</div>
        <div style={{fontSize:'12px',opacity:0.8,marginTop:'2px'}}>{claim.insurance_plans?.plan_name} · Submitted {new Date(claim.submitted_at).toLocaleString('en-HK',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}</div>
        {alreadyDecided&&<div style={{display:'inline-block',marginTop:'8px',background:'rgba(255,255,255,0.15)',borderRadius:'20px',padding:'4px 12px',fontSize:'11px',fontWeight:600}}>Current decision: {decidedStatusLabel}</div>}
      </div>
      <SecLabel>Claim details</SecLabel>
      <Card style={{padding:'0 16px'}}>
        {[['Claim ID',claim.claim_ref],['Patient',claim.patients?.full_name],['Medsa ID',claim.patients?.medsa_id],['Insurer',claim.insurance_plans?.company_name],claim.icd10_codes?['ICD-10',claim.icd10_codes]:null,['Total amount',`HK$${claim.amount}`],['Insurer covers',`HK$${claim.insurer_covered_amount}`],['Patient pays',`HK$${(claim.patient_copay_amount||0)+(claim.deductible_applied||0)}`]].filter(Boolean).map(([l,v],i,arr)=>(
          <div key={l} style={{display:'flex',justifyContent:'space-between',padding:'8px 0',borderBottom:i<arr.length-1?`0.5px solid ${C.border}`:'none',fontSize:'13px'}}><span style={{color:C.textSub}}>{l}</span><span style={{fontWeight:500,textAlign:'right',maxWidth:'60%'}}>{v||'—'}</span></div>
        ))}
      </Card>
      {/* Real bug this fixes: this ternary had no case at all for
          'preauth_required' (see insuranceAdapter.js's
          effectiveVerificationFlag - set whenever a plan/category needs
          pre-authorization regardless of the practitioner) - it fell
          straight through to the catch-all "treating practitioner not
          verified" text, which is simply wrong for a claim that never
          had a practitioner-verification problem at all. Reviewing this
          flag correctly matters: the two causes need completely
          different follow-up (chase a credential vs. get insurer
          sign-off on the procedure), not the same generic warning. */}
      {/* Real bug this fixes: this showed unconditionally whenever
          verification_flag was set, with no check on claim.status -
          approving a flagged claim (see handleDecide, which correctly
          sets status to approved/settled) never cleared
          verification_flag itself, so reopening the SAME already-
          approved claim later kept showing "needs pre-authorization"
          as if it were still an open blocker. Only shown while the
          claim is genuinely still awaiting a decision. */}
      {claim.verification_flag&&claim.status==='pending_review'&&<div style={{margin:'0 16px 16px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',fontSize:'12px',color:C.amber}}>{'⚠'} Flagged: {
        claim.verification_flag==='referral_required'?'referral required, not yet approved'
        :claim.verification_flag==='patient_unverified_receipt'?'patient-uploaded receipt, not verified by Medsa - confirm independently before approving'
        :claim.verification_flag==='preauth_required'?'this visit needs pre-authorization before it can settle (over the plan/category\'s configured threshold) - not a practitioner issue'
        :claim.verification_flag==='unverified_practitioner'?'treating practitioner not verified'
        :claim.verification_flag
      }</div>}
      <SecLabel>Clinical notes</SecLabel>
      <Card style={{padding:'14px 16px'}}>
        {medicalRecord ? <div style={{fontSize:'13px',color:C.text,lineHeight:1.6}}>{medicalRecord.diagnosis&&<div style={{fontWeight:600,marginBottom:'4px'}}>{medicalRecord.diagnosis}</div>}{medicalRecord.notes||'No notes on file.'}</div>
          : <div style={{fontSize:'12px',color:C.textMuted,fontStyle:'italic'}}>No linked consultation record.</div>}
      </Card>
      {/* Real gap this closes: a reviewer had nothing here but a single
          gross amount and a diagnosis - no itemized charges, no provider/
          date, nothing laid out the way a real medical claim form is
          (provider, date of service, diagnosis + ICD-10, itemized
          charges by category, total charged vs. amount claimed). Built
          from data already captured at billing (medical_records.line_items,
          the claim's own category_breakdown) - nothing new to fill in by
          hand, and this is also what a future auto-approval match would
          compare against. */}
      <SecLabel>Claim form</SecLabel>
      <Card style={{padding:'14px 16px'}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',fontSize:'12px',marginBottom:medicalRecord?.line_items?.length>0?'12px':0}}>
          <div><div style={{color:C.textMuted}}>Provider</div><div style={{fontWeight:500}}>{claim.institutions?.name||claim.claimed_clinic_name||'—'}</div></div>
          <div><div style={{color:C.textMuted}}>Treating doctor</div><div style={{fontWeight:500}}>{medicalRecord?.doctor_name||'—'}</div></div>
          <div><div style={{color:C.textMuted}}>Date of service</div><div style={{fontWeight:500}}>{medicalRecord?.date_of_record ? new Date(medicalRecord.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}) : '—'}</div></div>
          <div><div style={{color:C.textMuted}}>Diagnosis codes</div><div style={{fontWeight:500}}>{claim.icd10_codes||'—'}</div></div>
        </div>
        {/* Real signal this adds: a patient submitting an out-of-network
            receipt now types the clinic's name, checked client-side
            against institutions/external_clinics/verified_clinics (see
            PatientApp.jsx's ClaimsTab) - this tells the reviewer whether
            that check found a real clinic on file, not just "the patient
            says so." Separate from the generic unverified-receipt flag
            below since this is reassuring information, not a warning. */}
        {claim.claimed_clinic_name&&<div style={{marginTop:'10px',paddingTop:'10px',borderTop:`0.5px solid ${C.border}`,fontSize:'12px',color:claim.claimed_clinic_verified?C.green:C.textMuted}}>
          {claim.claimed_clinic_verified?'✓':'◇'} {claim.claimed_clinic_name} - {claim.claimed_clinic_verified?'matched a clinic on file (Medsa network, TPA-registered, or HK-registered)':'not found in our clinic records - verify independently'}
        </div>}
        {medicalRecord?.line_items?.length>0&&<div style={{borderTop:`0.5px solid ${C.border}`,paddingTop:'10px'}}>
          {medicalRecord.line_items.map((li,i)=>(
            <div key={i} style={{display:'flex',justifyContent:'space-between',fontSize:'12px',padding:'4px 0'}}>
              <span style={{color:C.textSub}}>{li.description||li.category}{li.qty>1?` ×${li.qty}`:''}</span>
              <span style={{fontWeight:500}}>HK${(li.fee*li.qty).toFixed(2)}</span>
            </div>
          ))}
        </div>}
        {claim.category_breakdown&&Object.keys(claim.category_breakdown).length>0&&<div style={{borderTop:`0.5px solid ${C.border}`,marginTop:'10px',paddingTop:'10px'}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>By benefit category</div>
          {Object.entries(claim.category_breakdown).map(([cat,amt])=>(
            <div key={cat} style={{display:'flex',justifyContent:'space-between',fontSize:'12px',padding:'2px 0'}}><span style={{color:C.textSub}}>{cat}</span><span>HK${Number(amt).toFixed(2)}</span></div>
          ))}
        </div>}
        <div style={{display:'flex',justifyContent:'space-between',fontSize:'13px',fontWeight:600,borderTop:`0.5px solid ${C.border}`,marginTop:'10px',paddingTop:'10px'}}>
          <span>Total charged</span><span>HK${claim.amount}</span>
        </div>
        <div style={{display:'flex',justifyContent:'space-between',fontSize:'13px',fontWeight:600,color:C.green}}>
          <span>Amount claimed</span><span>HK${claim.insurer_covered_amount}</span>
        </div>
      </Card>
      <SecLabel>Supporting documents</SecLabel>
      <Card style={{padding:'12px 16px'}}>
        {attachments.length===0&&<div style={{fontSize:'12px',color:C.textMuted,fontStyle:'italic',padding:'4px 0'}}>None on file.</div>}
        {attachments.map((doc,i,arr)=>(
          <div key={doc.id} style={{padding:'8px 0',borderBottom:i<arr.length-1?`0.5px solid ${C.border}`:'none',fontSize:'13px',color:C.text,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <span>{doc.file_name||doc.category}</span>
            <span style={{fontSize:'10px',padding:'1px 7px',borderRadius:'20px',fontWeight:600,background:doc.verification_status==='verified'?C.greenLight:C.card,color:doc.verification_status==='verified'?C.green:C.textMuted}}>{doc.verification_status==='verified'?'Verified':'Unverified'}</span>
          </div>
        ))}
      </Card>
      {/* Real gap: medsa-admin's own Claims tab reused this same decide
          UI, letting Medsa staff approve/reject a claim directly - but
          the whole point of this design (see the InsuranceDashboard
          disclaimer: "Medsa never computes or decides a claim itself")
          is that it's the INSURER's own call, made through their claims-
          approver role, never Medsa's. medsa-admin passes readOnly now -
          counts/reference only, no decide UI rendered at all. */}
      {readOnly ? (
        <div style={{margin:'0 16px 24px',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'12px',color:C.navy}}>
          Reference only - Medsa doesn't decide claims. Current status: <strong>{decidedStatusLabel}</strong>{claim.rejection_reason?` - ${claim.rejection_reason}`:''}. The insurer's own claims-approver decides this.
        </div>
      ) : (<>
      <SecLabel>{alreadyDecided?`Override decision (currently ${decidedStatusLabel})`:'Your decision'}</SecLabel>
      {alreadyDecided&&<div style={{margin:'0 16px 12px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',fontSize:'12px',color:C.amber}}>{'⚠'} This claim already has a decision. Choosing below replaces it, not a first-time decision.</div>}
      <div style={{padding:'0 16px',display:'flex',gap:'10px',marginBottom:'12px'}}>
        <div onClick={()=>setDecision('approve')} style={{flex:1,border:`1.5px solid ${decision==='approve'?C.green:C.border}`,background:decision==='approve'?C.greenXLight:C.cream,borderRadius:'12px',padding:'14px',textAlign:'center',cursor:'pointer'}}>
          <div style={{fontSize:'20px',marginBottom:'4px'}}>✓</div>
          <div style={{fontSize:'13px',fontWeight:600,color:decision==='approve'?C.green:C.textSub}}>Approve</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>Pay HK${claim.insurer_covered_amount}</div>
        </div>
        <div onClick={()=>setDecision('reject')} style={{flex:1,border:`1.5px solid ${decision==='reject'?C.red:C.border}`,background:decision==='reject'?C.redLight:C.cream,borderRadius:'12px',padding:'14px',textAlign:'center',cursor:'pointer'}}>
          <div style={{fontSize:'20px',marginBottom:'4px'}}>◎</div>
          <div style={{fontSize:'13px',fontWeight:600,color:decision==='reject'?C.red:C.textSub}}>Reject</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>With reason</div>
        </div>
      </div>
      {decision==='reject'&&(
        <div style={{padding:'0 16px 12px'}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px',fontWeight:500}}>Select rejection reason</div>
          {REJECT_REASONS.map((r,i)=>(
            <div key={i} onClick={()=>setReason(r)} style={{border:`0.5px solid ${reason===r?C.red:C.border}`,background:reason===r?C.redLight:C.cream,borderRadius:'10px',padding:'10px 14px',marginBottom:'6px',cursor:'pointer',fontSize:'13px',fontWeight:reason===r?500:400,color:reason===r?C.red:C.text}}>{r}</div>
          ))}
          {reason==='Other (specify below)'&&(
            <textarea value={otherReason} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',resize:'none',marginTop:'6px'}} rows={3} placeholder="Specify reason…" onChange={e=>setOtherReason(e.target.value)}/>
          )}
        </div>
      )}
      {decision&&(
        <div style={{padding:'0 16px 24px'}}>
          <button onClick={handleDecide} disabled={submitting||(decision==='reject'&&!reason)} style={{width:'100%',border:'none',background:decision==='approve'?C.green:C.red,borderRadius:'10px',padding:'14px',fontSize:'14px',fontWeight:500,cursor:'pointer',color:'#fff',fontFamily:'inherit',opacity:submitting||(decision==='reject'&&!reason)?0.6:1}}>
            {submitting?'Saving...':decision==='approve'?`${alreadyDecided?'Override → Approve':'Approve'} · HK$${claim.insurer_covered_amount}`:alreadyDecided?'Override → Reject claim':'Reject claim'}
          </button>
          {decision==='reject'&&!reason&&<div style={{fontSize:'11px',color:C.amber,textAlign:'center',marginTop:'8px'}}>Please select a rejection reason before submitting.</div>}
        </div>
      )}
      </>)}
    </div>
  )
}

// ── SPONSORED LISTINGS ────────────────────────────────────────────────────────
// Self-serve, pay-and-push - no Medsa approval step (unlike the
// carousel/newsletter sponsor flow). Real plans, real Stripe Checkout,
// real expiry - was entirely hardcoded sample data with a "Launch
// sponsorship" button that submitted nothing.
function SponsoredListings({ company }) {
  const [plans,setPlans]=useState([])
  const [search,setSearch]=useState('')
  const [loading,setLoading]=useState(true)
  const [promotingId,setPromotingId]=useState(null)
  const [description,setDescription]=useState('')
  const [thumbnailUrl,setThumbnailUrl]=useState('')
  const [months,setMonths]=useState(3)
  const [termsAccepted,setTermsAccepted]=useState(false)
  const [starting,setStarting]=useState(false)
  const [error,setError]=useState(null)
  const [returnNotice,setReturnNotice]=useState(null)
  const RATE = 3000

  // Real bug found live-testing: this used to trust the webhook alone to
  // activate a sponsorship, with zero confirmation or error shown on
  // return regardless of whether it actually worked - "paid, but nothing
  // happened, no message either way." Verifies the real Stripe session
  // directly now (works even if the webhook never fires) and shows what
  // actually happened.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sessionId = params.get('session_id')
    if (params.get('sponsored') === '1' && sessionId) {
      fetch('/api/insurer/verify_sponsor_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ sessionId }),
      }).then(r=>r.json()).then(data => {
        if (data.status === 'OK') { setReturnNotice({ ok: true, text: 'Payment confirmed - this plan is now sponsored.' }); load() }
        else if (data.status === 'NOT_PAID') setReturnNotice({ ok: false, text: `Payment didn't complete (status: ${data.paymentStatus}) - nothing was charged or sponsored.` })
        else setReturnNotice({ ok: false, text: data.message || 'Could not verify this payment - contact Medsa with your payment confirmation.' })
      }).catch(() => setReturnNotice({ ok: false, text: 'Could not reach Medsa to verify this payment - contact Medsa with your payment confirmation.' }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('sponsor_cancelled') === '1') {
      setReturnNotice({ ok: false, text: 'Checkout was cancelled - nothing was charged.' })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  async function load() {
    setLoading(true)
    // Not filtered by self_serve_only - a TPA-claims-only insurer's
    // Coverage Rules plans can be promoted exactly the same way a
    // partnered insurer's marketplace plans can, at the same per-month
    // rate. Both land in the same insurance_plans table.
    const { data } = await supabase.from('insurance_plans').select('id, plan_name, sponsored, sponsored_until, sponsor_price_hkd, sponsor_description, sponsor_thumbnail_url').eq('company_name', company.name).order('plan_name')
    setPlans(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.name])

  const today = new Date().toISOString().slice(0,10)
  const active = plans.filter(p => p.sponsored && p.sponsored_until >= today)
  const availableAll = plans.filter(p => !(p.sponsored && p.sponsored_until >= today))
  const available = availableAll.filter(p => !search.trim() || p.plan_name.toLowerCase().includes(search.trim().toLowerCase()))
  const promotingPlan = availableAll.find(p=>p.id===promotingId)

  function startPromote(plan) {
    setPromotingId(plan.id)
    setDescription(plan.sponsor_description||'')
    setThumbnailUrl(plan.sponsor_thumbnail_url||'')
    setMonths(3)
    setTermsAccepted(false)
    setError(null)
  }

  async function handleLaunch() {
    if (!promotingId || !termsAccepted) return
    setStarting(true); setError(null)
    try {
      // The description/thumbnail and the terms-acceptance timestamp are
      // real content shown to patients - save them to the plan itself
      // before checkout, not just passed along as Stripe metadata that
      // would otherwise be lost. The webhook only ever sets
      // sponsored/sponsored_until/sponsor_price_hkd once payment clears.
      const { error: updErr } = await supabase.from('insurance_plans').update({
        sponsor_description: description.trim() || null,
        sponsor_thumbnail_url: thumbnailUrl.trim() || null,
        sponsor_terms_accepted_at: new Date().toISOString(),
      }).eq('id', promotingId)
      if (updErr) throw updErr
      const res = await fetch('/api/insurer/create_sponsor_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ planId: promotingId, companyId: company.id, months }),
      })
      const data = await res.json()
      if (data.status === 'CREATED' && data.paymentUrl) { window.location.href = data.paymentUrl; return }
      setError(data.message || 'Could not start checkout.')
    } catch (e) {
      setError(e.message || 'Something went wrong - please try again.')
    }
    setStarting(false)
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px'}}>
        <div style={{fontSize:'14px',fontWeight:600,color:C.navy,marginBottom:'6px'}}>⬡ Sponsored placements</div>
        <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>Sponsored plans get priority placement in patient searches and AI recommendations for the period you pay for. HK${RATE.toLocaleString()}/month, charged upfront for the duration you pick - no approval needed, it goes live as soon as payment clears.</div>
      </div>
      {returnNotice&&<div style={{margin:'12px 16px 0',padding:'12px 14px',borderRadius:'10px',fontSize:'12px',lineHeight:1.5,background:returnNotice.ok?C.greenXLight:C.redLight,border:`0.5px solid ${returnNotice.ok?C.green:C.red}`,color:returnNotice.ok?C.green:C.red}}>{returnNotice.text}</div>}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      <SecLabel>Active sponsorships</SecLabel>
      {!loading&&active.length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'0 16px 10px'}}>None right now.</div>}
      {active.map(p=>(
        <Card key={p.id} style={{padding:'14px 16px'}}>
          <div style={{display:'flex',gap:'10px'}}>
            {p.sponsor_thumbnail_url&&<img src={p.sponsor_thumbnail_url} alt="" style={{width:52,height:52,borderRadius:'10px',objectFit:'cover',flexShrink:0}}/>}
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:'14px',fontWeight:500,marginBottom:'4px'}}>{p.plan_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>Sponsored until {new Date(p.sponsored_until).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}{p.sponsor_price_hkd?` · paid HK$${p.sponsor_price_hkd.toLocaleString()}`:''}</div>
              {p.sponsor_description&&<div style={{fontSize:'12px',color:C.text,marginTop:'4px'}}>{p.sponsor_description}</div>}
            </div>
          </div>
        </Card>
      ))}
      <SecLabel>Promote a plan</SecLabel>
      {!promotingId&&availableAll.length>0&&<div style={{padding:'0 16px 10px'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search your plans…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
      </div>}
      {availableAll.length===0&&!promotingId&&<Card style={{padding:'16px'}}><div style={{fontSize:'12px',color:C.textMuted}}>{plans.length===0?'Add a plan first.':'All your plans are already sponsored.'}</div></Card>}
      {!promotingId&&availableAll.length>0&&available.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No plans match your search.</div>}
      {!promotingId&&available.map(p=>(
        <Card key={p.id} style={{padding:'14px 16px',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:500}}>{p.plan_name}</div>
          <Btn variant="navy" onClick={()=>startPromote(p)}>Promote</Btn>
        </Card>
      ))}
      {promotingId&&promotingPlan&&(
        <Card style={{padding:'16px'}}>
          <div style={{fontSize:'14px',fontWeight:600,marginBottom:'14px'}}>Promote "{promotingPlan.plan_name}"</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Description shown to patients</div>
          <textarea value={description} onChange={e=>setDescription(e.target.value)} rows={3} placeholder="What makes this plan worth a look?" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box',resize:'none',fontFamily:'inherit'}}/>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>Thumbnail image URL</div>
          <input value={thumbnailUrl} onChange={e=>setThumbnailUrl(e.target.value)} placeholder="https://…" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box'}}/>
          {thumbnailUrl.trim()&&<img src={thumbnailUrl} alt="" style={{width:'100%',height:120,objectFit:'cover',borderRadius:'8px',marginBottom:'12px'}} onError={e=>{e.target.style.display='none'}}/>}
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Duration</div>
          <div style={{display:'flex',gap:'8px',marginBottom:'6px'}}>
            {[1,3,6].map(m=>(
              <div key={m} onClick={()=>setMonths(m)} style={{flex:1,padding:'10px',borderRadius:'8px',textAlign:'center',fontSize:'12px',fontWeight:500,cursor:'pointer',background:months===m?C.navy:C.beige,color:months===m?'#fff':C.text,border:`0.5px solid ${months===m?C.navy:C.border}`}}>{m} mo · HK${(RATE*m).toLocaleString()}</div>
            ))}
          </div>
          {/* Real gap found live-testing: the amount actually charged on
              Stripe (base price grossed up to cover its card fee, same
              math as create_sponsor_checkout.js) only ever showed up once
              you'd already reached Stripe's own checkout page - nothing
              on our side disclosed it beforehand. Same math, shown here
              too, so nothing changes between what's promised and what's
              actually charged. */}
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'14px'}}>Actual card charge: HK${grossUpForStripeFee(RATE*months).grossAmountHKD.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} (includes Stripe's card processing fee)</div>
          <div onClick={()=>setTermsAccepted(!termsAccepted)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'12px',background:termsAccepted?C.greenXLight:C.card,border:`0.5px solid ${termsAccepted?C.green:C.border}`,borderRadius:'10px',cursor:'pointer',marginBottom:'14px'}}>
            <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${termsAccepted?C.green:C.border}`,background:termsAccepted?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{termsAccepted?'✓':''}</div>
            <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>I agree this listing must accurately describe the plan's real terms, that Medsa may remove it if it's misleading, and that the sponsorship fee is non-refundable once the placement goes live.</div>
          </div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>{error}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setPromotingId(null)}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1}} onClick={handleLaunch} disabled={!termsAccepted||starting}>{starting?'Starting checkout…':`Pay HK$${grossUpForStripeFee(RATE*months).grossAmountHKD.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})} & launch`}</Btn>
          </div>
        </Card>
      )}
    </div>
  )
}

// ── TEAMS & AGENTS (institution side) ──────────────────────────────────────
// "Onboard/offboard agent/team", teams' plan authorizations from the
// institution's basket - none of this existed before; every agent was
// flatly tied to one institution with no branch layer and no per-team
// product restriction at all.
// Real-time check as the practice manager types an email into "Add
// member"/"Appoint an independent agent" - before this, the only way to
// find out whether an email matched an existing agent (appoint, no new
// password) vs a brand new one (creates an account) was to submit and
// read the result notice after the fact.
function EmailLookupHint({ email }) {
  const [match, setMatch] = useState(undefined) // undefined=no lookup yet, null=checked/no match, object=matched agent
  useEffect(() => {
    const e = email.trim()
    if (!e || !e.includes('@')) { setMatch(undefined); return }
    let cancelled = false
    setMatch('checking')
    const t = setTimeout(async () => {
      const { data } = await supabase.from('agents').select('id, full_name, medsa_id').ilike('email', e).maybeSingle()
      if (!cancelled) setMatch(data || null)
    }, 400)
    return () => { cancelled = true }
  }, [email])
  if (match === undefined) return null
  if (match === 'checking') return <div style={{fontSize:'11px',color:C.textMuted,marginTop:'-4px',marginBottom:'8px'}}>Checking…</div>
  if (match === null) return <div style={{fontSize:'11px',color:C.textMuted,marginTop:'-4px',marginBottom:'8px'}}>No existing agent with this email - a new account will be created.</div>
  return <div style={{fontSize:'11px',color:C.green,marginTop:'-4px',marginBottom:'8px'}}>✓ Existing agent - {match.full_name} ({match.medsa_id}) will be appointed here, no new account created.</div>
}

function TeamManagementCard({ company, team, plans, onChanged }) {
  const [members,setMembers]=useState([])
  const [authorizedPlanIds,setAuthorizedPlanIds]=useState(new Set())
  const [loading,setLoading]=useState(true)
  const [showAddMember,setShowAddMember]=useState(false)
  const [memberForm,setMemberForm]=useState({ fullName:'', email:'', phone:'', licenseNumber:'' })
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)
  const [credentialNotice,setCredentialNotice]=useState(null)

  async function load() {
    setLoading(true)
    const { data: appts } = await supabase.from('agent_institution_appointments')
      .select('agent_id, agents(id, full_name, email, medsa_id)').eq('institution_id', company.institutionRefId).eq('team_id', team.id).eq('status','active')
    setMembers((appts||[]).map(a=>a.agents).filter(Boolean))
    const { data: auths } = await supabase.from('team_plan_authorizations').select('plan_id').eq('team_id', team.id)
    setAuthorizedPlanIds(new Set((auths||[]).map(a=>a.plan_id)))
    setLoading(false)
  }
  useEffect(() => { load() }, [team.id])

  // Real gap reported live-testing: this already wrote to the database
  // immediately on click (there's nothing further to "confirm") - but
  // nothing on screen ever said so, so a toggle looked like it might not
  // have taken. Brief on-screen confirmation, same pattern used for
  // other one-tap saves in this app.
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
    onChanged()
  }

  async function handleAddMember() {
    if (!memberForm.email.trim()) return
    setSaving(true); setNotice(null); setCredentialNotice(null)
    try {
      const res = await fetch('/api/agent/onboard', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...memberForm, agentType:'captive', institutionId: company.institutionRefId, teamId: team.id }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setNotice(data.message||'Could not add member.'); setSaving(false); return }
      if (data.isNew) setCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      else setNotice('Existing agent appointed to this team.')
      setMemberForm({ fullName:'', email:'', phone:'', licenseNumber:'' })
      setShowAddMember(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card style={{padding:'16px'}}>
      <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
        <div>
          <div style={{fontSize:'14px',fontWeight:600}}>{team.name}</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>{team.medsa_id}</div>
        </div>
      </div>
      <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>{loading?'Loading…':`${members.length} member${members.length===1?'':'s'}`}</div>
      {!loading&&members.map(m=>(
        <div key={m.id} style={{display:'flex',justifyContent:'space-between',padding:'6px 0',fontSize:'12px',borderBottom:`0.5px solid ${C.border}`}}>
          <span>{m.full_name}{team.team_lead_agent_id===m.id?' (lead)':''}</span>
          <span style={{color:C.textMuted}}>{m.medsa_id}</span>
        </div>
      ))}

      <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,margin:'14px 0 6px'}}>Won-inquiry assignment</div>
      <div style={{display:'flex',gap:'6px',marginBottom:'14px'}}>
        {[['confirmer','Whoever confirmed'],['random','Random member'],['manual','I assign manually']].map(([k,l])=>(
          <div key={k} onClick={()=>setAssignmentMode(k)} style={{flex:1,padding:'8px',borderRadius:'8px',textAlign:'center',fontSize:'11px',fontWeight:500,cursor:'pointer',background:team.assignment_mode===k?C.navy:C.beige,color:team.assignment_mode===k?'#fff':C.text,border:`0.5px solid ${team.assignment_mode===k?C.navy:C.border}`}}>{l}</div>
        ))}
      </div>

      <div style={{fontSize:'11px',fontWeight:600,textTransform:'uppercase',color:C.textMuted,margin:'14px 0 6px'}}>Plans this team is authorized to sell</div>
      {plans.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'10px'}}>No plans in your basket yet - add one under "Manage plans".</div>}
      {plans.map(p=>(
        <div key={p.id} onClick={()=>toggleAuthorization(p.id, p.plan_name)} style={{display:'flex',alignItems:'center',gap:'8px',padding:'5px 0',cursor:'pointer'}}>
          <div style={{width:16,height:16,borderRadius:'4px',border:`1.5px solid ${authorizedPlanIds.has(p.id)?C.green:C.border}`,background:authorizedPlanIds.has(p.id)?C.green:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'#fff',flexShrink:0}}>{authorizedPlanIds.has(p.id)?'✓':''}</div>
          <span style={{fontSize:'12px'}}>{p.plan_name}</span>
        </div>
      ))}
      {savedNotice&&<div style={{fontSize:'11px',color:C.green,fontWeight:500,marginTop:'6px'}}>{savedNotice}</div>}

      {notice&&<div style={{fontSize:'11px',color:C.textSub,marginTop:'10px'}}>{notice}</div>}
      {credentialNotice&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginTop:'10px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Added - agent account created</div>
        {credentialNotice.emailSent
          ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to the agent.</div>
          : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{credentialNotice.password}</strong></div>}
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this to the agent directly - not shown again.</div>
      </div>}
      {showAddMember ? (
        <div style={{marginTop:'12px',background:C.beige,borderRadius:'8px',padding:'12px'}}>
          {[['fullName','Full name (blank if appointing an existing agent)'],['email','Email'],['phone','Phone'],['licenseNumber','License number (required for a new agent)']].map(([k,ph])=>(
            <div key={k}>
              <input value={memberForm[k]} onChange={e=>setMemberForm(f=>({...f,[k]:e.target.value}))} placeholder={ph} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'8px 10px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
              {k==='email'&&<EmailLookupHint email={memberForm.email}/>}
            </div>
          ))}
          <div style={{display:'flex',gap:'6px'}}>
            <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setShowAddMember(false)}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1,fontSize:'12px'}} onClick={handleAddMember} disabled={saving||!memberForm.email.trim()||(!!memberForm.fullName.trim()&&!memberForm.licenseNumber.trim())}>{saving?'Saving…':'Add / appoint'}</Btn>
          </div>
        </div>
      ) : (
        <Btn style={{width:'100%',marginTop:'12px',fontSize:'12px'}} onClick={()=>setShowAddMember(true)}>+ Add member</Btn>
      )}
    </Card>
  )
}

function TeamsAndAgents({ company }) {
  const [teams,setTeams]=useState([])
  const [plans,setPlans]=useState([])
  const [independents,setIndependents]=useState([])
  const [loading,setLoading]=useState(true)
  const [creating,setCreating]=useState(false)
  const [newTeamName,setNewTeamName]=useState('')
  const [showAddIndependent,setShowAddIndependent]=useState(false)
  const [indyForm,setIndyForm]=useState({ fullName:'', email:'', phone:'', licenseNumber:'' })
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)
  const [credentialNotice,setCredentialNotice]=useState(null)
  // Bulk CSV onboarding - only real path for onboarding at any volume,
  // since there's no real HK agent-license registry to self-serve
  // signup against (same reasoning as leaving license_number
  // self-declared). Columns: fullName,email,phone,licenseNumber.
  const [bulkTeamId,setBulkTeamId]=useState('')
  const [bulkRows,setBulkRows]=useState([])
  const [bulkRunning,setBulkRunning]=useState(false)
  const [bulkResults,setBulkResults]=useState([])
  // Underwriters (aq2-06/aq2-10) - a real role distinct from a sales
  // agent, its own identity system (insurance_underwriters), scoped to
  // this insurer's flagged/clean-signoff queue in the Underwriter Portal.
  const [underwriters,setUnderwriters]=useState([])
  const [showAddUnderwriter,setShowAddUnderwriter]=useState(false)
  const [underwriterForm,setUnderwriterForm]=useState({ fullName:'', email:'' })
  const [savingUnderwriter,setSavingUnderwriter]=useState(false)
  const [underwriterNotice,setUnderwriterNotice]=useState(null)
  const [underwriterCredentialNotice,setUnderwriterCredentialNotice]=useState(null)

  function handleBulkFile(file) {
    const reader = new FileReader()
    reader.onload = (e) => {
      const lines = String(e.target.result).split(/\r?\n/).filter(l=>l.trim())
      const [header, ...rows] = lines
      const cols = header.split(',').map(c=>c.trim().toLowerCase())
      const parsed = rows.map(line => {
        const vals = line.split(',').map(v=>v.trim())
        const row = {}
        cols.forEach((c,i)=>{ row[c] = vals[i]||'' })
        return row
      }).filter(r=>r.email)
      setBulkRows(parsed)
      setBulkResults([])
    }
    reader.readAsText(file)
  }

  async function runBulkImport() {
    setBulkRunning(true)
    const results = []
    for (const row of bulkRows) {
      try {
        const res = await fetch('/api/agent/onboard', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({
            fullName: row.fullname, email: row.email, phone: row.phone, licenseNumber: row.licensenumber,
            agentType: bulkTeamId ? 'captive' : 'independent', institutionId: company.institutionRefId, teamId: bulkTeamId || null,
          }),
        })
        const data = await res.json()
        results.push({ email: row.email, ok: data.status==='OK', message: data.status==='OK' ? (data.isNew?'created':'appointed') : (data.message||'failed') })
      } catch (e) {
        results.push({ email: row.email, ok: false, message: e.message })
      }
    }
    setBulkResults(results)
    setBulkRunning(false)
    setBulkRows([])
    load()
  }

  async function load() {
    setLoading(true)
    const { data: teamRows } = await supabase.from('insurance_teams').select('*').eq('institution_id', company.institutionRefId).order('created_at')
    setTeams(teamRows||[])
    const { data: planRows } = await supabase.from('insurance_plans').select('id, plan_name').eq('company_name', company.name).eq('status','active')
    // Real gap reported live-testing: leftover duplicate seed rows (same
    // plan_name, different id, from an earlier round of test data) made
    // "Plans this team is authorized to sell" show the exact same plan
    // name twice with two separate checkboxes - confusing, and no way to
    // tell which one a click actually toggled. Shown once per name here;
    // toggling still only ever writes the one id kept.
    const dedupedPlans = Array.from(new Map((planRows||[]).map(p=>[p.plan_name, p])).values())
    setPlans(dedupedPlans)
    const { data: apptRows } = await supabase.from('agent_institution_appointments')
      .select('agent_id, agents(id, full_name, email, medsa_id, agent_type)').eq('institution_id', company.institutionRefId).is('team_id', null).eq('status','active')
    setIndependents((apptRows||[]).map(a=>a.agents).filter(Boolean))
    const { data: underwriterRows } = await supabase.from('insurance_underwriters')
      .select('id, full_name, email, medsa_id, active').eq('institution_id', company.institutionRefId).order('created_at')
    setUnderwriters(underwriterRows||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id, company.name])

  async function handleCreateTeam() {
    if (!newTeamName.trim()) return
    setSaving(true)
    await supabase.from('insurance_teams').insert({
      institution_id: company.institutionRefId, name: newTeamName.trim(),
      medsa_id: `${company.medsaId||'TEAM'}-T${Math.floor(100+Math.random()*899)}`,
    })
    setSaving(false); setCreating(false); setNewTeamName('')
    load()
  }

  async function handleAddIndependent() {
    if (!indyForm.email.trim()) return
    setSaving(true); setNotice(null); setCredentialNotice(null)
    try {
      const res = await fetch('/api/agent/onboard', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...indyForm, agentType:'independent', institutionId: company.institutionRefId }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setNotice(data.message||'Could not appoint agent.'); setSaving(false); return }
      if (data.isNew) setCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      else setNotice('Existing agent appointed.')
      setIndyForm({ fullName:'', email:'', phone:'', licenseNumber:'' })
      setShowAddIndependent(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  async function handleAddUnderwriter() {
    if (!underwriterForm.fullName.trim()||!underwriterForm.email.trim()) return
    setSavingUnderwriter(true); setUnderwriterNotice(null); setUnderwriterCredentialNotice(null)
    try {
      const res = await fetch('/api/insurer/onboard_underwriter', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...underwriterForm, institutionId: company.institutionRefId }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setUnderwriterNotice(data.message||'Could not add underwriter.'); setSavingUnderwriter(false); return }
      setUnderwriterCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      setUnderwriterForm({ fullName:'', email:'' })
      setShowAddUnderwriter(false)
      load()
    } finally {
      setSavingUnderwriter(false)
    }
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px'}}>
        <div style={{fontSize:'12px',color:C.navy,lineHeight:1.6}}>Teams are branches under {company.name} - each has its own roster, its own subset of your plan basket it's authorized to sell, and its own rule for how a won inquiry gets down to one member. Independent agents appointed to you directly (not under any team) get your whole basket.</div>
      </div>

      {/* Moved to the very top of this tab, in its own highlighted card -
          previously buried at the bottom of a long page (Teams, CSV
          import, independent agents, THEN this), which was genuinely hard
          to find. Underwriters (aq2-06) are a real role distinct from a
          sales agent - reviews the flagged/clean-signoff queue in the
          Underwriter Portal (/underwriter-portal), never the agent-facing
          screens. */}
      <div style={{margin:'12px 16px 0',background:C.greenXLight,border:`1px solid ${C.green}`,borderRadius:'12px',padding:'14px 16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.green,marginBottom:'4px'}}>Underwriters - review flagged plan applications</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>A different role from a sales agent - reviews cases in the Underwriter Portal, never sees them here.</div>
        {!loading&&underwriters.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>None yet - flagged applications wait here until someone can review them.</div>}
        {underwriters.map(u=>(
          <div key={u.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',display:'flex',justifyContent:'space-between',marginBottom:'6px'}}>
            <span style={{fontSize:'13px'}}>{u.full_name}</span>
            <span style={{fontSize:'11px',color:C.textMuted}}>{u.medsa_id}</span>
          </div>
        ))}
        {underwriterNotice&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{underwriterNotice}</div>}
        {underwriterCredentialNotice&&<div style={{background:'#fff',border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Underwriter account created</div>
          {underwriterCredentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{underwriterCredentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again. They sign in at /underwriter-portal.</div>
        </div>}
        {showAddUnderwriter ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={underwriterForm.fullName} onChange={e=>setUnderwriterForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={underwriterForm.email} onChange={e=>setUnderwriterForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>setShowAddUnderwriter(false)}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAddUnderwriter} disabled={savingUnderwriter||!underwriterForm.fullName.trim()||!underwriterForm.email.trim()}>{savingUnderwriter?'Saving…':'Add underwriter'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setShowAddUnderwriter(true)}>+ Add an underwriter</Btn>
        )}
      </div>

      <SecLabel>Bulk onboard agents (CSV)</SecLabel>
      <Card style={{padding:'16px'}}>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>Columns: fullName, email, phone, licenseNumber. An email that already has an agent account is appointed (not re-created); a new one gets a temp password emailed to them.</div>
        <select value={bulkTeamId} onChange={e=>setBulkTeamId(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}>
          <option value="">Independent (no team - whole basket)</option>
          {teams.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <label style={{display:'block',width:'100%',padding:'10px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'10px'}}>
          {bulkRows.length>0 ? `${bulkRows.length} row(s) ready` : 'Tap to upload CSV'}
          <input type="file" accept=".csv" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleBulkFile(e.target.files[0])}/>
        </label>
        {bulkRows.length>0&&<Btn variant="navy" style={{width:'100%'}} onClick={runBulkImport} disabled={bulkRunning}>{bulkRunning?'Importing…':`Import ${bulkRows.length} agent(s)`}</Btn>}
        {bulkResults.length>0&&<div style={{marginTop:'10px'}}>
          {bulkResults.map((r,i)=>(
            <div key={i} style={{fontSize:'11px',color:r.ok?C.green:C.red}}>{r.ok?'✓':'✕'} {r.email} - {r.message}</div>
          ))}
        </div>}
      </Card>

      <SecLabel>Teams</SecLabel>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&teams.length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'0 16px 10px'}}>No teams yet.</div>}
      {teams.map(t=><TeamManagementCard key={t.id} company={company} team={t} plans={plans} onChanged={load}/>)}
      {creating ? (
        <Card style={{padding:'16px'}}>
          <input value={newTeamName} onChange={e=>setNewTeamName(e.target.value)} placeholder="Team / branch name (e.g. Metrotown Branch)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setCreating(false)}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1}} onClick={handleCreateTeam} disabled={saving||!newTeamName.trim()}>{saving?'Creating…':'Create team'}</Btn>
          </div>
        </Card>
      ) : (
        <div style={{padding:'0 16px 8px'}}><Btn variant="navy" style={{width:'100%'}} onClick={()=>setCreating(true)}>+ New team</Btn></div>
      )}

      <SecLabel>Independent agents appointed to you</SecLabel>
      {!loading&&independents.length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'0 16px 10px'}}>None yet.</div>}
      {independents.map(a=>(
        <Card key={a.id} style={{padding:'12px 16px',display:'flex',justifyContent:'space-between'}}>
          <span style={{fontSize:'13px'}}>{a.full_name}</span>
          <span style={{fontSize:'11px',color:C.textMuted}}>{a.medsa_id}</span>
        </Card>
      ))}
      {notice&&<div style={{fontSize:'11px',color:C.textSub,padding:'0 16px'}}>{notice}</div>}
      {credentialNotice&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',margin:'0 16px 16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Appointed - agent account created</div>
        {credentialNotice.emailSent
          ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to the agent.</div>
          : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{credentialNotice.password}</strong></div>}
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this to the agent directly - not shown again.</div>
      </div>}
      {showAddIndependent ? (
        <Card style={{padding:'16px'}}>
          {[['fullName','Full name (blank if appointing an existing agent)'],['email','Email'],['phone','Phone'],['licenseNumber','License number (required for a new agent)']].map(([k,ph])=>(
            <div key={k}>
              <input value={indyForm[k]} onChange={e=>setIndyForm(f=>({...f,[k]:e.target.value}))} placeholder={ph} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
              {k==='email'&&<EmailLookupHint email={indyForm.email}/>}
            </div>
          ))}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setShowAddIndependent(false)}>Cancel</Btn>
            <Btn variant="navy" style={{flex:1}} onClick={handleAddIndependent} disabled={saving||!indyForm.email.trim()||(!!indyForm.fullName.trim()&&!indyForm.licenseNumber.trim())}>{saving?'Saving…':'Appoint agent'}</Btn>
          </div>
        </Card>
      ) : (
        <div style={{padding:'0 16px 20px'}}><Btn style={{width:'100%'}} onClick={()=>setShowAddIndependent(true)}>+ Appoint an independent agent</Btn></div>
      )}
    </div>
  )
}

// ARCHIVED, twice over: first because underwriting (deciding whether to
// accept a new applicant) is carrier work, never Medsa's or a TPA's - the
// `false&&` guard below already made this unreachable from the nav. Now
// doubly unreachable: every entry point into InsuranceApp itself is gone
// (see this file's own header comment on the final collapse), so there's
// no portal left for a Quick access card to even live on. Left defined/
// untouched here (frozen, not deleted), same as everything else shelved
// this pivot.
function UnderwritersManager({ company }) {
  const [underwriters,setUnderwriters]=useState([])
  const [loading,setLoading]=useState(true)
  const [showAdd,setShowAdd]=useState(false)
  const [form,setForm]=useState({ fullName:'', email:'' })
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)
  const [credentialNotice,setCredentialNotice]=useState(null)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_underwriters')
      .select('id, full_name, email, medsa_id, active').eq('institution_id', company.institutionRefId).order('created_at')
    setUnderwriters(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [company.id, company.name])

  async function handleAdd() {
    if (!form.fullName.trim()||!form.email.trim()) return
    setSaving(true); setNotice(null); setCredentialNotice(null)
    try {
      const res = await fetch('/api/insurer/onboard_underwriter', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ ...form, institutionId: company.institutionRefId }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setNotice(data.message||'Could not add underwriter.'); setSaving(false); return }
      setCredentialNotice({ password: data.tempPassword, emailSent: data.emailSent })
      setForm({ fullName:'', email:'' })
      setShowAdd(false)
      load()
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{background:C.beige,flex:1,padding:'16px'}}>
      <div style={{background:C.greenXLight,border:`1px solid ${C.green}`,borderRadius:'12px',padding:'14px 16px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:C.green,marginBottom:'4px'}}>Underwriters - review flagged plan applications</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>A different role from a sales agent - reviews cases in the Underwriter Portal, never sees them here.</div>
        {!loading&&underwriters.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>None yet - flagged applications wait here until someone can review them.</div>}
        {underwriters.map(u=>(
          <div key={u.id} style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',display:'flex',justifyContent:'space-between',marginBottom:'6px'}}>
            <span style={{fontSize:'13px'}}>{u.full_name}</span>
            <span style={{fontSize:'11px',color:C.textMuted}}>{u.medsa_id}</span>
          </div>
        ))}
        {notice&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{notice}</div>}
        {credentialNotice&&<div style={{background:'#fff',border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Underwriter account created</div>
          {credentialNotice.emailSent
            ? <div style={{fontSize:'12px',color:C.textSub}}>Login details emailed to them.</div>
            : <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{credentialNotice.password}</strong></div>}
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this directly - not shown again. They sign in at /underwriter-portal.</div>
        </div>}
        {showAdd ? (
          <div style={{background:'#fff',borderRadius:'10px',padding:'14px'}}>
            <input value={form.fullName} onChange={e=>setForm(f=>({...f,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <input value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>setShowAdd(false)}>Cancel</Btn>
              <Btn variant="navy" style={{flex:1}} onClick={handleAdd} disabled={saving||!form.fullName.trim()||!form.email.trim()}>{saving?'Saving…':'Add underwriter'}</Btn>
            </div>
          </div>
        ) : (
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setShowAdd(true)}>+ Add an underwriter</Btn>
        )}
      </div>
    </div>
  )
}

// ── ROOT ─────────────────────────────────────────────────────────────────────
// company: {id, name, relationshipType}. This used to be entirely
// hardcoded to "AIA" everywhere below (a demo shell, reachable only from
// behind Medsa's own admin password - see pages/institution.jsx's own
// comment about that) - now driven by whichever real insurer actually
// logged in via pages/insurer-portal.jsx. An unpartnered company (TPA
// service only, no plan/client management) gets a trimmed nav with just
// the claims log - the fuller Plans/Sponsored/Analytics screens are a
// partnered-only concern.
export default function InsuranceApp({ company, onLogout }) {
  const [screen,setScreen]=useState('dashboard')
  const [openClaimRef,setOpenClaimRef]=useState(null)
  // Real gap reported live-testing: this column is its own scroll
  // container (window itself doesn't scroll, see the fixed-height note
  // below), so a regular window.scrollTo on navigation does nothing -
  // switching screens kept whatever scroll position the PREVIOUS screen
  // was left at, landing partway down a page that looks blank/broken.
  const contentRef = useRef(null)
  useEffect(() => { contentRef.current?.scrollTo(0, 0) }, [screen])
  const titles={dashboard:'Insurance partner',plans:'Plan listings',planrules:'Coverage rules',claims:'Claims log','claim-detail':'Claim review',ads:'Sponsored listings',verify:'Policy verification',staff:'Team',roster:'Policy roster'}
  // Real gap reported live-testing: these were arbitrary geometric
  // glyphs (◈ ▣ ◆ ⬡ ◎...) with no visual tie to what each tab actually
  // is - swapped for shapes that at least gesture at the real meaning
  // (a house for Overview, a document for Plans/Coverage, a shield for
  // Verify, a clipboard for Claims, a star for Sponsored/Promote).
  //
  // Strategy pivot (see the milestone doc): Medsa doesn't adjudicate
  // claims, authorize treatment, run payment settlement, or manage an
  // insurer's own agent/broker force - the insurer already has (or a
  // partner like a BeeFintech-style vendor already has) their own
  // systems for all of that, and duplicating it isn't the product.
  // Medsa's job is sending clean, verified claim packages and syncing
  // the insurer's own decisions back to the patient. Teams & Agents,
  // Pre-authorization (as something MEDSA approves), and Payments
  // (claim settlement) are shelved from the nav below for that reason -
  // the components (TeamsAndAgents/PreauthRequestsManager/PaymentsManager)
  // are left defined further up this file, not deleted, in case a real
  // TPA-style deal ever actually calls for them.
  // Full collapse, per your go-ahead: Medsa isn't the TPA for ANY
  // insurer now, partnered included - there's no claims relationship to
  // Verify a policy against, no Claims log to show, and no Underwriters
  // role to staff, since nothing here ever gets adjudicated anymore
  // (lib/insuranceAdapter.js's ADJUDICATION_ENABLED=false). One nav
  // shape for both tiers: Overview, Plans/Coverage (registration - real
  // benefit info, not claims terms), and Sponsored/Promote (a real
  // revenue feature orthogonal to claims, untouched).
  // Restored, per your correction: "never deciding" means Medsa doesn't
  // compute the real adjudication math itself (that stays off -
  // lib/insuranceAdapter.js's ADJUDICATION_ENABLED) - it never meant
  // tearing out the screens that verify a fact (a policy number against
  // the insurer's own records) or display synced claim status, neither
  // of which is Medsa deciding anything. Underwriters stays off - that
  // one genuinely is a decision (whether to accept a new applicant),
  // confirmed earlier as carrier work, never a TPA's - a different,
  // separate call from today's.
  // FULLY ARCHIVED (BeeFintech pivot, superseding the "Restored" note
  // above): there is no longer a human-facing insurer portal AT ALL, not
  // even for Verify/Claims display - every entry point into this
  // component (pages/insurer-portal.jsx, pages/insurer-signup.jsx,
  // pages/institution.jsx's old insurance option) has been archived, so
  // nothing renders InsuranceApp anymore. The insurer relationship, where
  // there is one, is a pure backend sync (lib/insuranceAdapter.js pulls
  // the insurer's own policy/claim decisions in; the claims-plugin
  // webhook pushes documents out) - no insurer ever logs into Medsa for
  // it. This whole file is left defined/untouched (frozen, not deleted)
  // in case a real reason to bring a human portal back ever comes up.
  // Underwriters and the policy roster are back in the nav, per your call
  // reversing the older "Underwriters stays off - that's carrier work"
  // decision - it IS carrier work, which is exactly why the carrier
  // needs a way to staff and see it themselves, not why it should stay
  // hidden. Claims approvers are new, sharing the same Staff screen.
  const navItems=[{key:'dashboard',icon:'⌂',label:'Overview'},{key:'plans',icon:'▦',label:'Plans'},{key:'verify',icon:'✓',label:'Verify'},{key:'claims',icon:'▤',label:'Claims'},{key:'staff',icon:'◉',label:'Team'},{key:'roster',icon:'▥',label:'Policies'},{key:'ads',icon:'✦',label:'Promote'}]

  function openClaim(ref) { setOpenClaimRef(ref); setScreen('claim-detail') }

  return (
    // Real gap reported live-testing: minHeight let this column grow
    // taller than the viewport whenever a screen's content ran long -
    // the whole column (bottom nav included) scrolled off with the page,
    // so the nav only reappeared once scrolled all the way down instead
    // of staying pinned. Fixed height locks this column to the viewport;
    // only the inner content div (overflowY:auto, below) scrolls.
    <div style={{display:'flex',flexDirection:'column',height:'100vh',overflow:'hidden',maxWidth:'440px',margin:'0 auto',background:C.beige}}>
      <div style={{background:C.navy,padding:'14px 16px',display:'flex',alignItems:'center',gap:'10px',position:'sticky',top:0,zIndex:10}}>
        {screen!=='dashboard'&&<button onClick={()=>setScreen(screen==='claim-detail'?'claims':'dashboard')} style={{background:'rgba(255,255,255,0.15)',border:'none',color:'#fff',width:32,height:32,borderRadius:'50%',cursor:'pointer',fontSize:'16px',display:'flex',alignItems:'center',justifyContent:'center'}}>←</button>}
        <MedsaLogo height={20}/>
        <span style={{flex:1,fontSize:'13px',color:'rgba(255,255,255,0.7)',fontWeight:500}}>{titles[screen]}</span>
        <span style={{fontSize:'10px',background:C.navyLight,color:C.navy,padding:'3px 9px',borderRadius:'20px',fontWeight:600}}>⬡ {company?.name||'Preview'}</span>
        {onLogout&&<span onClick={onLogout} style={{fontSize:'11px',color:'rgba(255,255,255,0.6)',cursor:'pointer'}}>Sign out</span>}
      </div>
      <div ref={contentRef} style={{flex:1,overflowY:'auto'}}>
        {screen==='dashboard'&&<InsuranceDashboard onNav={setScreen} company={company}/>}
        {/* One registration flow for every insurer now, per your call -
            the partnered/unpartnered split had no remaining job here
            once adjudication collapsed to nothing for everyone; keeping
            two differently-named, differently-featured forms (Plans vs
            Coverage Rules) made it look like a real distinction still
            existed. CoverageRulesManager is left defined above, not
            deleted, in case a cut-down intake ever makes sense again. */}
        {screen==='plans'&&<PlanManager company={company} insurerSelfServe/>}
        {screen==='verify'&&<PolicyVerificationManager company={company}/>}
        {screen==='claims'&&<InsuranceAdminClaimsLog onOpenClaim={openClaim} company={company}/>}
        {screen==='claim-detail'&&<ClaimDetailErrorBoundary key={openClaimRef}><AgentClaimView claimRef={openClaimRef}/></ClaimDetailErrorBoundary>}
        {/* Available to both tiers - a TPA-claims-only insurer can sponsor
            a registered plan the same way a partnered one sponsors a
            marketplace listing, at the same per-month rate. */}
        {screen==='ads'&&<SponsoredListings company={company}/>}
        {screen==='staff'&&<StaffScreen company={company}/>}
        {screen==='roster'&&<PolicyRosterScreen company={company}/>}
      </div>
      <div style={{background:C.cream,borderTop:`0.5px solid ${C.border}`,display:'flex',padding:'8px 6px 6px',gap:'2px',position:'sticky',bottom:0}}>
        {navItems.map(item=>{
          const active = screen===item.key||(screen==='claim-detail'&&item.key==='claims')
          return (
            // Real gap reported live-testing: the active tab was only a
            // subtle text-color change (navy vs. muted grey) with the
            // same background as everything else - easy to miss which
            // screen you were actually on. Now gets a real filled pill
            // behind it, same pattern used for active state everywhere
            // else in the app (e.g. the green pill on a selected filter
            // chip).
            <div key={item.key} onClick={()=>setScreen(item.key)} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:'2px',cursor:'pointer',padding:'6px 2px',borderRadius:'10px',background:active?C.navyLight:'transparent',color:active?C.navy:C.textMuted,fontSize:'10px',fontWeight:active?600:400,transition:'background 0.12s,color 0.12s'}}>
              <span style={{fontSize:'18px',lineHeight:1}}>{item.icon}</span>
              <span>{item.label}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}
