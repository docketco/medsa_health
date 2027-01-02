// pages/medsa-admin.jsx (was content-manager.jsx)
// ─────────────────────────────────────────────────────────────────────────────
// The one Medsa-employee admin tool: home carousel (ads/newsletter), the
// community forum (duplicate review, sponsor assignment, reported-post
// moderation), onboarding insurance partners, and admin-assisted clinic
// onboarding (clinic-signup.jsx still exists too, for clinics that want
// to self-serve - this is the same real flow, run on their behalf).
// Password-gated via middleware.js, same as the other admin/data tools.
// All future onboarding tools belong here too, rather than as their own
// standalone pages.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import C from '../components/shared/colours'
import { COMMUNITY_ENABLED } from '../lib/featureFlags'
import { AD_PRICING_MONTH_OPTIONS, monthsLabel } from '../lib/adPricingMenu'
import { REFERRAL_FEE_ENABLED } from '../lib/featureFlags'
import { GOVERNMENT_SCHEMES } from '../lib/governmentSchemes'
import { STAFF_CREDENTIALS_SAFE_COLUMNS } from '../lib/staffCredentialsColumns'
import { isValidEmail, isValidPhone } from '../lib/validators'
import { generateTempPassword } from '../lib/tempPassword'
import Icon from '../components/shared/Icon'
import { SecLabel } from '../components/shared/UI'
import { PlanManager, InsuranceAdminClaimsLog, AgentClaimView } from '../components/insurance/InsuranceApp'

export default function MedsaAdminPage() {
  const [tab, setTab] = useState('carousel')
  // Real gap reported live-testing: switching tabs kept whatever scroll
  // position the previous tab was left at - a tab opened while scrolled
  // partway down the last one looked blank/confusing until you noticed
  // you had to scroll up first.
  useEffect(() => { window.scrollTo(0, 0) }, [tab])

  // Real gap found live-testing: a self-signed-up agent waiting on
  // license verification had no signal anywhere on this page - the only
  // way to notice was to happen to open Agent Verification and check.
  // Same real alert the insurer-portal's own Team tile now has for an
  // agent appointment request - this is medsa-admin's side of the same
  // gap (two different reviewers, two different pending queues).
  const [pendingAgentCount, setPendingAgentCount] = useState(0)
  useEffect(() => {
    supabase.from('agents').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending')
      .then(({ count }) => setPendingAgentCount(count || 0))
  }, [tab])

  // Per your call Dec 30/31: clinics, insurers, and medical-scan
  // institutions all stay admin-reviewed-contract (no self-serve signing)
  // and all need a proactive contract-expiry alert, 6 months out (not 30
  // days - a real signed-contract renewal needs much more lead time than
  // a quick digital click ever would) - no internal Medsa ops email
  // address exists anywhere in this app to send one to, so this mirrors
  // pendingAgentCount's own nav-badge pattern instead. Matches
  // ClinicsTab/PartnersTab/ScanDomainsTab's own expiringSoon definition
  // exactly (daysLeft<=180, so an already-lapsed contract still counts).
  const [expiringClinicsCount, setExpiringClinicsCount] = useState(0)
  const [expiringInsurersCount, setExpiringInsurersCount] = useState(0)
  const [expiringScanDomainsCount, setExpiringScanDomainsCount] = useState(0)
  useEffect(() => {
    const cutoff = new Date(Date.now() + 180*24*60*60*1000).toISOString().slice(0,10)
    supabase.from('institutions').select('id', { count: 'exact', head: true }).not('contract_expiry_date', 'is', null).lte('contract_expiry_date', cutoff)
      .then(({ count }) => setExpiringClinicsCount(count || 0))
    supabase.from('insurance_companies').select('id', { count: 'exact', head: true }).not('contract_expiry_date', 'is', null).lte('contract_expiry_date', cutoff)
      .then(({ count }) => setExpiringInsurersCount(count || 0))
    supabase.from('contracted_scan_domains').select('id', { count: 'exact', head: true }).eq('active', true).not('contract_expiry_date', 'is', null).lte('contract_expiry_date', cutoff)
      .then(({ count }) => setExpiringScanDomainsCount(count || 0))
  }, [tab])
  return (
    <div style={{background:C.beige,minHeight:'100vh',padding:'24px',maxWidth:560,margin:'0 auto',fontFamily:'system-ui,sans-serif'}}>
      <div style={{fontSize:'20px',fontWeight:700,marginBottom:'2px'}}>Medsa Admin</div>
      {/* Same reasoning as ClinicOpsApp's sidebar build marker - this
          page has been the site of more than one "is this actually the
          latest code" confusion (a button/feature that looks missing
          because of a stale cached bundle reads identical to it never
          having been built at all), and unlike ClinicOps it had no way
          to self-check that at all. */}
      <div style={{fontSize:'9px',color:C.textMuted,marginBottom:'14px',opacity:0.6}}>Build {(process.env.NEXT_PUBLIC_BUILD_SHA||'local').slice(0,7)}</div>
      <div style={{display:'flex',gap:'8px',marginBottom:'20px',flexWrap:'wrap'}}>
        {/* TPA Clinics tab shelved (BeeFintech pivot) - see TpaClinicsTab's
            header comment. Left out of this nav array entirely, same
            pattern as every other shelved tab/screen this pivot.
            Forum tab shelved too now (COMMUNITY_ENABLED, lib/featureFlags)
            - no plan yet for bootstrapping Community, per your call.
            Underwriting tab shelved too, same turn it was added - the
            insurer decides and confirms their own underwriting cases,
            always, through their own login (/underwriter-portal). Medsa
            relaying/deciding on their behalf was wrong; see that page's
            header comment. UnderwritingQueueTab left defined/untouched
            below (frozen, not deleted).
            陪月 Helpers and Verified Pros shelved too, per your call -
            neither is core to the insurer/agent/patient bridge this app
            is now scoped to. ConfinementHelpersTab and VerifiedProsTab
            left defined/untouched below (frozen, not deleted). */}
        {[['carousel','slides','Carousel'],['plans','records','Plans'],['claims','alert','Claims'],...(COMMUNITY_ENABLED?[['forum','community','Forum']]:[]),['partners','insurance','Insurers'],['agentverification','badge','Agent Verification'],['clinics','building','Clinics'],['scandomains','badge','Scan Domains'],['cardorders','badge','Card Orders'],['shareoutreach','badge','Share Outreach'],['apiclients','badge','API Clients'],['recovery','badge','Recovery'],['accountrequests','alert','Account Requests'],['roster','records','Policy Roster'],['adulttransfers','alert','Adult Transfers'],['notices','alert','Notices'],['qa','alert','QA Tools']].map(([k,ic,l])=>(
          <div key={k} onClick={()=>setTab(k)} style={{position:'relative',flex:1,minWidth:70,padding:'10px',borderRadius:'8px',textAlign:'center',fontSize:'13px',fontWeight:600,cursor:'pointer',background:tab===k?C.green:C.card,color:tab===k?'#fff':C.text,display:'flex',flexDirection:'column',alignItems:'center',gap:'4px'}}>
            {k==='agentverification'&&pendingAgentCount>0&&<span style={{position:'absolute',top:'4px',right:'6px',minWidth:'16px',height:'16px',padding:'0 3px',borderRadius:'8px',background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{pendingAgentCount}</span>}
            {k==='clinics'&&expiringClinicsCount>0&&<span title="contracts expiring within 6 months" style={{position:'absolute',top:'4px',right:'6px',minWidth:'16px',height:'16px',padding:'0 3px',borderRadius:'8px',background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{expiringClinicsCount}</span>}
            {k==='partners'&&expiringInsurersCount>0&&<span title="contracts expiring within 6 months" style={{position:'absolute',top:'4px',right:'6px',minWidth:'16px',height:'16px',padding:'0 3px',borderRadius:'8px',background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{expiringInsurersCount}</span>}
            {k==='scandomains'&&expiringScanDomainsCount>0&&<span title="contracts expiring within 6 months" style={{position:'absolute',top:'4px',right:'6px',minWidth:'16px',height:'16px',padding:'0 3px',borderRadius:'8px',background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{expiringScanDomainsCount}</span>}
            <Icon name={ic} size={18}/>
            {l}
          </div>
        ))}
      </div>
      {tab==='carousel' && <CarouselTab/>}
      {tab==='plans' && <AdminPlansTab/>}
      {tab==='claims' && <AdminClaimsTab/>}
      {false&&tab==='confinement' && <ConfinementHelpersTab/>}
      {false&&tab==='verifiedpros' && <VerifiedProsTab/>}
      {tab==='healthcolumn' && <HealthColumnTab/>}
      {tab==='forum' && <ForumModerationTab/>}
      {tab==='partners' && <PartnersTab/>}
      {tab==='agentverification' && <AgentVerificationTab/>}
      {false&&tab==='underwriting' && <UnderwritingQueueTab/>}
      {tab==='clinics' && <ClinicsTab/>}
      {tab==='scandomains' && <ScanDomainsTab/>}
      {tab==='cardorders' && <CardOrdersTab/>}
      {tab==='shareoutreach' && <ShareOutreachTab/>}
      {false&&tab==='tpa' && <TpaClinicsTab/>}
      {tab==='apiclients' && <ApiClientsTab/>}
      {tab==='recovery' && <AccountRecoveryTab/>}
      {tab==='accountrequests' && <AccountActionRequestsTab/>}
      {tab==='roster' && <InsurerTestRosterScreen/>}
      {tab==='adulttransfers' && <AdultTransfersTab/>}
      {tab==='notices' && <NoticesTab/>}
      {tab==='qa' && <QaToolsTab/>}
    </div>
  )
}

// Reviews account_recovery_requests - someone resigning up with an HKID
// that already has a real Medsa account (see SelfRegisterFlow in
// PatientApp.jsx). Manual review for now (verification_method stays
// 'manual' either way); a real ID-verification provider can slot in
// ahead of this queue later without changing the table shape.
// Out-of-network claim intake ("Uber Eats" side of the insurance work) -
// a clinic that never adopts ClinicOps as its EMR can still submit
// claims through Medsa's adjudication engine (lib/insuranceAdapter.js),
// same real eligibility/deductible/copay math as a native clinic, for
// the same per-claim fee. Medsa is purely the claim's biller/router
// here, never this clinic's EMR. Onboarding is admin-provisioned (not
// self-serve), same as insurer partners - a real relationship, not an
// open signup form.
// Shared onboarding checklist for both real partner-relationship paths -
// a TPA clinic (external_clinics) and a fully partnered insurer
// (insurance_companies). Neither activates on a single admin click any
// more: same as any real platform partnership (think Uber onboarding a
// driver or a merchant), there's a contract to sign, a technical
// integration to stand up, and payment terms to agree before the account
// goes live. See set_partner_checkpoint.js, activate_tpa_clinic.js and
// approve_insurer.js, which all enforce this server-side too - this UI
// just makes the three steps visible and completable.
function PartnerChecklist({ entity, entityType, onChanged, contractAction }) {
  const [busy, setBusy] = useState(null)
  const [showContractForm, setShowContractForm] = useState(false)
  const [signerName, setSignerName] = useState('')
  const [contractFile, setContractFile] = useState(null)
  const [showPaymentForm, setShowPaymentForm] = useState(false)
  const [paymentNote, setPaymentNote] = useState('')
  const [paymentFile, setPaymentFile] = useState(null)
  const [apiKeyResult, setApiKeyResult] = useState(null)
  const [usage, setUsage] = useState(null)
  const [error, setError] = useState(null)

  // Real answer to "it's just a click, is that really enough" - this is
  // only ever a credential being issued, not proof anyone is actually
  // using it. api_usage_log (lib/apiAuth.js's logApiUsage) records every
  // real call, so once a key exists, show whether it's ever actually
  // been called rather than leaving "API key issued" looking like "done."
  useEffect(() => {
    if (!entity.integration_configured_at || !entity.api_client_id) { setUsage(null); return }
    fetch('/api/admin/get_api_usage', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ apiClientId: entity.api_client_id }),
    }).then(r=>r.json()).then(data => { if (data.status==='OK') setUsage(data) }).catch(()=>{})
  }, [entity.integration_configured_at, entity.api_client_id])

  async function uploadDoc(file, prefix) {
    const path = `${prefix}/${entity.id}-${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('partner-contracts').upload(path, file)
    if (upErr) throw new Error(upErr.message)
    return path
  }

  async function runCheckpoint(checkpoint, extra) {
    setBusy(checkpoint)
    setError(null)
    const res = await fetch('/api/admin/set_partner_checkpoint', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ entityType, id: entity.id, checkpoint, ...extra }),
    })
    const data = await res.json()
    setBusy(null)
    if (data.status !== 'OK') { setError(data.message); return }
    if (checkpoint === 'integration') setApiKeyResult(data.apiKey)
    setShowContractForm(false); setShowPaymentForm(false); setSignerName(''); setPaymentNote(''); setContractFile(null); setPaymentFile(null)
    onChanged()
  }

  async function confirmContract() {
    if (!signerName.trim() || !contractFile) return
    setBusy('contract'); setError(null)
    try {
      const docPath = await uploadDoc(contractFile, 'partner_checkpoints')
      await runCheckpoint('contract', { signedByName: signerName, docPath })
    } catch (e) { setBusy(null); setError(e.message) }
  }

  async function confirmPayment() {
    if (!paymentFile) return
    setBusy('payment'); setError(null)
    try {
      const docPath = await uploadDoc(paymentFile, 'partner_checkpoints')
      await runCheckpoint('payment', { note: paymentNote, docPath })
    } catch (e) { setBusy(null); setError(e.message) }
  }

  const steps = [
    { key:'contract', label:'Contract / consent signed', done: !!entity.contract_signed_at, note: entity.contract_signed_by ? `Signed by ${entity.contract_signed_by}` : null },
    { key:'integration', label:'Technical integration connected', done: !!entity.integration_configured_at, note: entity.integration_configured_at ? 'API key issued' : null },
    { key:'payment', label:'Payment terms confirmed', done: !!entity.payment_confirmed_at, note: entity.payment_note },
  ]

  // Per your call: no ✓/○ dots, no small inline button beside the label -
  // item, then (if it isn't done yet) one big full-width button right
  // below it, same look as "Set / renew contract date, or upload a
  // contract" elsewhere on this same card.
  const bigBtn = {width:'100%',marginTop:'6px',padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}

  return (
    <div style={{background:C.beige,borderRadius:'10px',padding:'12px',marginBottom:'10px'}}>
      <div style={{fontSize:'11px',color:C.textSub,fontWeight:600,marginBottom:'8px'}}>Partnership checkpoints - all three required before activation</div>
      {steps.map(s => (
        <div key={s.key} style={{marginBottom:'10px'}}>
          <div style={{fontSize:'12px',color:s.done?C.green:C.text,fontWeight:s.done?600:400}}>{s.label}</div>
          {s.done && s.note && <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{s.note}</div>}
          {s.done && s.key==='contract' && entity.contract_doc_url && <div onClick={()=>supabase.storage.from('partner-contracts').createSignedUrl(entity.contract_doc_url,300).then(({data})=>data?.signedUrl&&window.open(data.signedUrl,'_blank'))} style={{fontSize:'11px',color:C.green,cursor:'pointer',marginTop:'2px'}}>View uploaded document</div>}
          {s.done && s.key==='payment' && entity.payment_doc_url && <div onClick={()=>supabase.storage.from('partner-contracts').createSignedUrl(entity.payment_doc_url,300).then(({data})=>data?.signedUrl&&window.open(data.signedUrl,'_blank'))} style={{fontSize:'11px',color:C.green,cursor:'pointer',marginTop:'2px'}}>View uploaded document</div>}
          {s.done && s.key==='integration' && <div style={{fontSize:'11px',color:usage?.callCount?C.green:C.amber,marginTop:'2px'}}>{usage==null?'Checking real usage…':usage.callCount?`Actually used - ${usage.callCount} call${usage.callCount===1?'':'s'}, last ${new Date(usage.lastCall.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:'⚠ Key issued but never actually called yet - not really connected until it is'}</div>}
          {/* Per your call ("two contract upload mechanisms for insurers,
              clean it up"): this used to open its OWN signer-name+upload
              form here, overlapping almost entirely with
              InsuranceCompaniesTab's "Set / renew contract date, or
              upload a contract" button (which additionally captures an
              expiry date and archives the prior contract period) - the
              two together meant admin could, and sometimes had to, upload
              the identical document twice to satisfy one fact. Still the
              one real mechanism for an insurer (no duplicate upload
              re-added) - just handed in as contractAction so it renders
              in this same item-then-button slot as the other two
              checkpoints, instead of floating disconnected above the
              whole checklist. TPA clinics (a frozen, non-live path) keep
              their own separate approval-time upload untouched, so their
              "Mark signed" stays as it was. */}
          {!s.done && s.key==='contract' && entityType==='tpa_clinic' && !showContractForm && <button onClick={()=>setShowContractForm(true)} style={bigBtn}>Mark signed</button>}
          {!s.done && s.key==='contract' && entityType==='insurer' && contractAction}
          {!s.done && s.key==='integration' && <button onClick={()=>runCheckpoint('integration')} disabled={busy==='integration'} style={bigBtn}>{busy==='integration'?'Connecting…':'Connect API'}</button>}
          {!s.done && s.key==='payment' && !showPaymentForm && <button onClick={()=>setShowPaymentForm(true)} style={bigBtn}>Confirm</button>}

          {showContractForm && s.key==='contract' && <div style={{marginTop:'6px'}}>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Date, the signed document itself, and who signed it.</div>
            <input value={signerName} onChange={e=>setSignerName(e.target.value)} placeholder="Full name of signatory" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px',marginBottom:'6px',boxSizing:'border-box'}}/>
            <label style={{display:'block',width:'100%',padding:'8px',border:`1px dashed ${C.border}`,borderRadius:'6px',fontSize:'11px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
              {contractFile?.name || 'Upload signed contract (required)'}
              <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>setContractFile(e.target.files?.[0]||null)}/>
            </label>
            <button onClick={confirmContract} disabled={!signerName.trim()||!contractFile||busy==='contract'} style={{width:'100%',padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>{busy==='contract'?'Saving…':'Confirm'}</button>
          </div>}
          {showPaymentForm && s.key==='payment' && <div style={{marginTop:'6px'}}>
            <input value={paymentNote} onChange={e=>setPaymentNote(e.target.value)} placeholder="Note (optional) - e.g. Invoiced monthly, net 30" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px',marginBottom:'6px',boxSizing:'border-box'}}/>
            <label style={{display:'block',width:'100%',padding:'8px',border:`1px dashed ${C.border}`,borderRadius:'6px',fontSize:'11px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
              {paymentFile?.name || 'Upload payment terms document (required)'}
              <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>setPaymentFile(e.target.files?.[0]||null)}/>
            </label>
            <button onClick={confirmPayment} disabled={!paymentFile||busy==='payment'} style={{width:'100%',padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>{busy==='payment'?'Saving…':'Confirm'}</button>
          </div>}
        </div>
      ))}

      {apiKeyResult && <div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'10px',marginTop:'8px',fontSize:'11px',wordBreak:'break-all'}}>API key: <strong>{apiKeyResult}</strong><div style={{color:C.textMuted,marginTop:'4px'}}>Only shown once - relay to their technical team now. This just issues the credential; it isn't really "connected" until their system actually calls it (see below once they have).</div></div>}
      {error && <div style={{fontSize:'11px',color:C.red,marginTop:'6px'}}>{error}</div>}
    </div>
  )
}

// ARCHIVED (BeeFintech pivot): provisioned TPA clinic accounts for the
// out-of-network claim-intake flow at /claim-submit (components/tpa/
// TpaClinicApp.jsx). That entry point is retired - see claim-submit.jsx's
// header comment - so there's nowhere left for an account created here to
// log in. Left defined/untouched (frozen, not deleted), same as the
// component it provisions for.
function TpaClinicsTab() {
  const [clinics, setClinics] = useState([])
  const [claimStats, setClaimStats] = useState({}) // clinicId -> {count, feesEarned}
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ clinicName:'', contactName:'', contactEmail:'', contactPhone:'', brNumber:'' })
  const [result, setResult] = useState(null)
  const [resettingId, setResettingId] = useState(null)
  const [activatingId, setActivatingId] = useState(null)

  async function load() {
    setLoading(true)
    const clinicsRes = await fetch('/api/admin/list_tpa_clinics', { method: 'POST' }).then(r=>r.json())
    setClinics(clinicsRes.clinics||[])
    // Real claim volume + fees earned per clinic - this is the actual
    // monetization visibility for the TPA side, not just a client list.
    // insurance_claims is still directly readable by the browser (unlike
    // external_clinics, it holds no credential material).
    const { data: claims } = await supabase.from('insurance_claims')
      .select('external_clinic_id, platform_claim_fee').eq('source_type','external_clinic')
    const stats = {}
    for (const c of (claims||[])) {
      if (!c.external_clinic_id) continue
      if (!stats[c.external_clinic_id]) stats[c.external_clinic_id] = { count: 0, feesEarned: 0 }
      stats[c.external_clinic_id].count += 1
      stats[c.external_clinic_id].feesEarned += c.platform_claim_fee || 0
    }
    setClaimStats(stats)
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleSubmit() {
    if (!form.clinicName.trim() || !form.contactEmail.trim()) return
    setSaving(true)
    setResult(null)
    const res = await fetch('/api/admin/create_tpa_clinic', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({
        clinicName: form.clinicName.trim(), contactName: form.contactName.trim()||null,
        contactEmail: form.contactEmail.trim(), contactPhone: form.contactPhone.trim()||null,
        brNumber: form.brNumber.trim()||null,
      }),
    })
    const data = await res.json()
    if (data.status !== 'OK') { setResult({ error: data.message || 'Could not onboard this clinic.' }); setSaving(false); return }

    setResult({ applied: data.clinic.clinic_name })
    setSaving(false)
    setCreating(false)
    setForm({ clinicName:'', contactName:'', contactEmail:'', contactPhone:'', brNumber:'' })
    load()
  }

  async function handleActivate(clinic) {
    setActivatingId(clinic.id)
    setResult(null)
    const res = await fetch('/api/admin/activate_tpa_clinic', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ clinicId: clinic.id }),
    })
    const data = await res.json()
    setActivatingId(null)
    if (data.status !== 'OK') { setResult({ error: data.message || 'Could not activate this clinic.' }); return }
    setResult({ clinicName: data.clinicName, tempPassword: data.tempPassword })
    load()
  }

  async function handleResetPassword(clinic) {
    setResettingId(clinic.id)
    const tempPassword = generateTempPassword()
    const res = await fetch('/api/admin/set_external_clinic_password', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ clinicId: clinic.id, newPassword: tempPassword }),
    })
    const data = await res.json()
    setResettingId(null)
    if (data.status === 'OK') setResult({ clinicName: clinic.clinic_name, tempPassword })
  }

  async function toggleStatus(clinic) {
    await fetch('/api/admin/toggle_tpa_clinic_status', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ clinicId: clinic.id, newStatus: clinic.status==='active'?'suspended':'active' }),
    })
    load()
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>
        Clinics that submit claims through Medsa's claim portal without ever adopting ClinicOps as their EMR. Same adjudication engine, same per-claim fee as a native clinic - Medsa is just the biller here. Onboarding is a real relationship you set up on their behalf, same as an insurer partner - not a public signup.
      </div>

      {result&&result.applied&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.amber,marginBottom:'6px'}}>Application recorded for {result.applied}</div>
        <div style={{fontSize:'12px',color:C.textSub}}>No login yet - complete the partnership checkpoints on their card below, then activate.</div>
      </div>}
      {result&&result.tempPassword&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Activated - credentials set for {result.clinicName}</div>
        <div style={{fontSize:'12px',color:C.textSub}}>Temp password: <strong>{result.tempPassword}</strong></div>
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay this to the clinic directly - not shown again.</div>
      </div>}
      {result?.error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'16px'}}>{result.error}</div>}

      {!creating&&<button onClick={()=>{setCreating(true);setResult(null)}} style={{width:'100%',padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer',marginBottom:'16px'}}>+ Onboard a TPA clinic</button>}
      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        {[['clinicName','Clinic name'],['contactName','Contact name'],['contactEmail','Contact email'],['contactPhone','Contact phone'],['brNumber','Business registration number (optional)']].map(([field,ph]) => (
          <input key={field} value={form[field]} onChange={e=>setForm(f=>({...f,[field]:e.target.value}))} placeholder={ph}
            style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        ))}
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>setCreating(false)} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={handleSubmit} disabled={saving||!form.clinicName.trim()||!form.contactEmail.trim()} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Create & issue password'}</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&clinics.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'20px'}}>No TPA clinics onboarded yet.</div>}
      {!loading&&clinics.map(c => {
        const stats = claimStats[c.id] || { count: 0, feesEarned: 0 }
        return (
          <div key={c.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
              <div>
                <div style={{fontSize:'14px',fontWeight:600}}>{c.clinic_name}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{c.contact_name||'—'} · {c.contact_email}</div>
              </div>
              <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:c.status==='active'?C.greenLight:c.status==='onboarding'?C.amberLight:C.card,color:c.status==='active'?C.green:c.status==='onboarding'?C.amber:C.textMuted,fontWeight:600}}>{c.status}</span>
            </div>
            {c.status==='active' && <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>{stats.count} claim{stats.count===1?'':'s'} submitted · <strong>HK${stats.feesEarned.toFixed(0)}</strong> in platform fees earned</div>}
            {c.status==='onboarding' && <PartnerChecklist entity={c} entityType="tpa_clinic" onChanged={load}/>}
            {c.status==='onboarding'
              ? <button onClick={()=>handleActivate(c)} disabled={activatingId===c.id||!c.contract_signed_at||!c.integration_configured_at||!c.payment_confirmed_at} style={{width:'100%',padding:'10px',background:(!c.contract_signed_at||!c.integration_configured_at||!c.payment_confirmed_at)?C.card:C.green,color:(!c.contract_signed_at||!c.integration_configured_at||!c.payment_confirmed_at)?C.textMuted:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:(!c.contract_signed_at||!c.integration_configured_at||!c.payment_confirmed_at)?'not-allowed':'pointer'}}>{activatingId===c.id?'Activating…':'Activate & issue login'}</button>
              : <div style={{display:'flex',gap:'8px'}}>
                  <button onClick={()=>toggleStatus(c)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{c.status==='active'?'Suspend':'Reactivate'}</button>
                  <button onClick={()=>handleResetPassword(c)} disabled={resettingId===c.id} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{resettingId===c.id?'…':'Reset password'}</button>
                </div>}
          </div>
        )
      })}
    </div>
  )
}

// Infrastructure-as-a-service ("Uber Direct" side of the insurance work) -
// an insurer with no relationship to Medsa's consumer apps or ClinicOps
// pays to call the adjudication engine directly via API. Different
// customer and different pricing from TPA clinics (that's a clinic
// paying indirectly per claim Medsa routes for them); this is an
// insurer paying for the engine itself. See lib/apiAuth.js and
// pages/api/v1/*.
// Real, unmocked one-click tester for the direct insurer API - the actual
// audience for these routes is an insurer's own backend calling them with
// curl/Postman, which medsa-admin has no equivalent of. This makes the
// same real HTTP call server-side (test_partner_api.js just forwards it
// to the live /api/v1/* route) and shows the raw response, so testing
// auth, eligibility and adjudication needs nothing more than pasting a
// key and clicking a button.
function ApiTester({ onTested }) {
  const [apiKey, setApiKey] = useState('')
  const [endpoint, setEndpoint] = useState('eligibility')
  const [hkid, setHkid] = useState('')
  const [policyNumber, setPolicyNumber] = useState('')
  const [totalGrossAmount, setTotalGrossAmount] = useState('500')
  const [testPlanName, setTestPlanName] = useState('API Test Plan')
  const [sending, setSending] = useState(null)
  const [result, setResult] = useState(null)
  const [open, setOpen] = useState(false)

  async function send(mode) {
    setSending(mode)
    setResult(null)
    const keyToSend = mode === 'wrong' ? 'medsa_live_0000000000000000000000000000invalid' : mode === 'missing' ? '' : apiKey
    const body = endpoint === 'eligibility'
      ? (policyNumber.trim() ? { policyNumber: policyNumber.trim() } : { hkid: hkid.trim() })
      : endpoint === 'adjudicate'
      ? { hkid: hkid.trim(), totalGrossAmount: parseFloat(totalGrossAmount) || 0 }
      : { plans: [{ planName: testPlanName.trim(), planType: 'Comprehensive', coveredCategories: 'Outpatient;Specialist', tiers: '0-60:300:360:450:500000' }] }
    const res = await fetch('/api/admin/test_partner_api', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ endpoint, apiKey: keyToSend, body }),
    })
    const data = await res.json()
    setSending(null)
    setResult(data)
    onTested?.()
  }

  const canSend = endpoint==='eligibility' ? (hkid.trim()||policyNumber.trim()) : endpoint==='adjudicate' ? hkid.trim() : testPlanName.trim()

  return (
    <div style={{background:C.beige,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'16px'}}>
      <div onClick={()=>setOpen(o=>!o)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',cursor:'pointer'}}>
        <div style={{fontSize:'13px',fontWeight:700}}>🧪 Test this API</div>
        <div style={{fontSize:'12px',color:C.textSub}}>{open?'Hide ▲':'Open ▼'}</div>
      </div>
      {!open&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Paste an issued API key and send a real request to the live endpoint - same thing an insurer's backend would do, no curl/Postman needed.</div>}
      {open&&<div style={{marginTop:'12px'}}>
        <input value={apiKey} onChange={e=>setApiKey(e.target.value)} placeholder="Paste a raw API key (shown once when issued above)" style={{width:'100%',padding:'9px',fontSize:'12px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontFamily:'monospace'}}/>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          {['eligibility','adjudicate','register_plans'].map(ep => (
            <div key={ep} onClick={()=>setEndpoint(ep)} style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'11px',fontWeight:600,cursor:'pointer',background:endpoint===ep?C.navy:C.card,color:endpoint===ep?'#fff':C.text}}>POST /{ep}</div>
          ))}
        </div>
        {endpoint!=='register_plans' && <input value={hkid} onChange={e=>setHkid(e.target.value)} placeholder="Patient HKID" style={{width:'100%',padding:'9px',fontSize:'12px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}
        {endpoint==='eligibility' && <input value={policyNumber} onChange={e=>setPolicyNumber(e.target.value)} placeholder="…or a policyNumber directly (skips HKID lookup)" style={{width:'100%',padding:'9px',fontSize:'12px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}
        {endpoint==='adjudicate' && <input type="number" value={totalGrossAmount} onChange={e=>setTotalGrossAmount(e.target.value)} placeholder="Total gross amount (HKD)" style={{width:'100%',padding:'9px',fontSize:'12px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}
        {endpoint==='register_plans' && <input value={testPlanName} onChange={e=>setTestPlanName(e.target.value)} placeholder="Test plan name" style={{width:'100%',padding:'9px',fontSize:'12px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}

        <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
          <button onClick={()=>send('normal')} disabled={!apiKey.trim()||!canSend||!!sending} style={{flex:1,minWidth:120,padding:'9px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{sending==='normal'?'Sending…':'Send with this key'}</button>
          <button onClick={()=>send('missing')} disabled={!canSend||!!sending} style={{flex:1,minWidth:120,padding:'9px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{sending==='missing'?'Sending…':'Send with no key'}</button>
          <button onClick={()=>send('wrong')} disabled={!canSend||!!sending} style={{flex:1,minWidth:120,padding:'9px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{sending==='wrong'?'Sending…':'Send with wrong key'}</button>
        </div>
        <div style={{fontSize:'10.5px',color:C.textMuted,marginBottom:'10px'}}>"No key" and "wrong key" should both come back 401 Invalid/Missing - that's the correct, expected result for those two, not a failure.</div>

        {result && <div style={{background:result.status==='ERROR'?C.redLight:result.httpStatus===200?C.greenXLight:C.amberLight,border:`0.5px solid ${result.status==='ERROR'?C.red:result.httpStatus===200?C.green:C.amber}`,borderRadius:'8px',padding:'10px 12px'}}>
          {result.status==='ERROR'
            ? <div style={{fontSize:'12px',color:C.red}}>{result.message}</div>
            : <>
                <div style={{fontSize:'12px',fontWeight:700,marginBottom:'6px'}}>HTTP {result.httpStatus}</div>
                <pre style={{fontSize:'11px',whiteSpace:'pre-wrap',wordBreak:'break-all',margin:0,fontFamily:'monospace'}}>{JSON.stringify(result.response, null, 2)}</pre>
              </>}
        </div>}
      </div>}
    </div>
  )
}

function ApiClientsTab() {
  const [clients, setClients] = useState([])
  const [usage, setUsage] = useState({}) // clientId -> call count
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ name:'', contactEmail:'', insurerCompanyName:'' })
  const [result, setResult] = useState(null)

  async function load() {
    setLoading(true)
    const res = await fetch('/api/admin/list_api_clients', { method: 'POST' }).then(r=>r.json())
    setClients(res.clients||[])
    setUsage(res.usage||{})
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleSubmit() {
    if (!form.name.trim()||!form.insurerCompanyName.trim()) return
    setSaving(true)
    setResult(null)
    const res = await fetch('/api/admin/create_api_client', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ name: form.name.trim(), contactEmail: form.contactEmail.trim(), insurerCompanyName: form.insurerCompanyName.trim() }),
    })
    const data = await res.json()
    setSaving(false)
    if (data.status !== 'OK') { setResult({ error: data.message||'Could not create API client.' }); return }
    setResult({ name: data.apiClient.name, apiKey: data.apiKey })
    setCreating(false)
    setForm({ name:'', contactEmail:'', insurerCompanyName:'' })
    load()
  }

  async function toggleStatus(client) {
    await fetch('/api/admin/toggle_api_client_status', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ clientId: client.id, newStatus: client.status==='active'?'suspended':'active' }),
    })
    load()
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>
        Insurers who pay to call the adjudication engine (POST /api/v1/eligibility, /api/v1/adjudicate) directly with their own API key - no clinic or patient app involved at all. Real HTTP endpoints, real usage logging, same engine as ClinicOps and the TPA portal. POST /api/v1/register_plans is the same key, different job - pm-01's bulk plan registration rebuilt as a real API instead of a CSV upload, so a partner's own system (an insurer, or BeeFintech once that integration exists) can push its catalog whenever it actually changes. Pass externalPlanRef on a plan to make a later call update it instead of creating a duplicate.
      </div>

      <ApiTester onTested={load}/>

      {result&&!result.error&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ API key issued for {result.name}</div>
        <div style={{fontSize:'12px',color:C.textSub,wordBreak:'break-all'}}>{result.apiKey}</div>
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Only the hash is stored - this is the only time it's ever shown. Relay it to the insurer directly.</div>
      </div>}
      {result?.error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'16px'}}>{result.error}</div>}

      {!creating&&<button onClick={()=>{setCreating(true);setResult(null)}} style={{width:'100%',padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer',marginBottom:'16px'}}>+ Issue an API key</button>}
      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <input value={form.name} onChange={e=>setForm(f=>({...f,name:e.target.value}))} placeholder="Insurer/company name" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <input value={form.contactEmail} onChange={e=>setForm(f=>({...f,contactEmail:e.target.value}))} placeholder="Contact email (optional)" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <input value={form.insurerCompanyName} onChange={e=>setForm(f=>({...f,insurerCompanyName:e.target.value}))} placeholder="Scope this key to which insurer's plans? (must match their plans' company name exactly, e.g. AIA)" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>This is what actually restricts the key - it'll only ever be able to look up or adjudicate this insurer's own plans, never another insurer's.</div>
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>setCreating(false)} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={handleSubmit} disabled={saving||!form.name.trim()||!form.insurerCompanyName.trim()} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Issuing…':'Issue key'}</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&clients.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'20px'}}>No API clients issued yet.</div>}
      {!loading&&clients.map(c => (
        <div key={c.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{c.name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{c.contact_email||'—'}</div>
            </div>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:c.status==='active'?C.greenLight:C.card,color:c.status==='active'?C.green:C.textMuted,fontWeight:600}}>{c.status}</span>
          </div>
          {c.insurer_company_name
            ? <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Scoped to: <strong style={{color:C.text}}>{c.insurer_company_name}</strong>'s plans only</div>
            : <div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>⚠ No insurer scoping set - this key is blocked from every lookup until it's given one</div>}
          <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>{usage[c.id]||0} API call{(usage[c.id]||0)===1?'':'s'} total</div>
          <button onClick={()=>toggleStatus(c)} style={{width:'100%',padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{c.status==='active'?'Suspend':'Reactivate'}</button>
        </div>
      ))}
    </div>
  )
}

function AccountRecoveryTab() {
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [reviewerName, setReviewerName] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [imageUrls, setImageUrls] = useState({})

  async function load() {
    setLoading(true)
    const res = await fetch('/api/admin/list_recovery_requests', { method: 'POST' }).then(r=>r.json())
    setRequests(res.requests || [])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function viewImage(path) {
    if (!path) return
    if (imageUrls[path]) { window.open(imageUrls[path], '_blank'); return }
    const { data } = await supabase.storage.from('id-verification').createSignedUrl(path, 300)
    if (data?.signedUrl) {
      setImageUrls(prev => ({ ...prev, [path]: data.signedUrl }))
      window.open(data.signedUrl, '_blank')
    }
  }

  async function handleApprove(req) {
    if (!reviewerName.trim()) { alert('Enter your name before reviewing.'); return }
    setBusyId(req.id)
    // Updates the EXISTING account's phone number - this is the whole
    // point, recovery never creates a second account.
    await fetch('/api/admin/review_recovery_request', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ requestId: req.id, decision: 'approved', reviewerName: reviewerName.trim(), patientId: req.patient_id, newPhone: req.new_phone }),
    })
    setBusyId(null)
    load()
  }

  async function handleReject(req) {
    if (!reviewerName.trim()) { alert('Enter your name before reviewing.'); return }
    setBusyId(req.id)
    await fetch('/api/admin/review_recovery_request', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ requestId: req.id, decision: 'rejected', reviewerName: reviewerName.trim() }),
    })
    setBusyId(null)
    load()
  }

  return (
    <div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>
        Someone tried to register with an HKID that already has a Medsa account. Compare the new ID/selfie against what's on file, then approve (updates the phone number on the existing account) or reject.
      </div>
      <input value={reviewerName} onChange={e=>setReviewerName(e.target.value)} placeholder="Your name (recorded as reviewer)" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'16px',border:`1px solid ${C.border}`,borderRadius:'8px',boxSizing:'border-box'}}/>
      {loading && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>Loading…</div>}
      {!loading && requests.length===0 && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>No pending recovery requests.</div>}
      {requests.map(req => (
        <div key={req.id} style={{background:C.card,borderRadius:'10px',padding:'16px',marginBottom:'12px'}}>
          <div style={{fontSize:'14px',fontWeight:700,marginBottom:'2px'}}>{req.patients?.full_name || 'Unknown'}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>{req.patients?.medsa_id} · HKID {req.hkid}</div>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>Phone on file: <strong>{req.patients?.phone || '(none)'}</strong> → requesting: <strong>{req.new_phone}</strong></div>
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap',marginBottom:'12px'}}>
            <button onClick={()=>viewImage(req.patients?.id_document_path)} disabled={!req.patients?.id_document_path} style={{padding:'6px 10px',fontSize:'11px',border:`1px solid ${C.border}`,borderRadius:'6px',background:'#fff',cursor:'pointer'}}>View original ID</button>
            <button onClick={()=>viewImage(req.patients?.selfie_verification_path)} disabled={!req.patients?.selfie_verification_path} style={{padding:'6px 10px',fontSize:'11px',border:`1px solid ${C.border}`,borderRadius:'6px',background:'#fff',cursor:'pointer'}}>View original selfie</button>
            <button onClick={()=>viewImage(req.id_document_path)} disabled={!req.id_document_path} style={{padding:'6px 10px',fontSize:'11px',border:`1px solid ${C.green}`,borderRadius:'6px',background:'#fff',color:C.green,cursor:'pointer'}}>View new ID</button>
            <button onClick={()=>viewImage(req.selfie_verification_path)} disabled={!req.selfie_verification_path} style={{padding:'6px 10px',fontSize:'11px',border:`1px solid ${C.green}`,borderRadius:'6px',background:'#fff',color:C.green,cursor:'pointer'}}>View new selfie</button>
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>handleReject(req)} disabled={busyId===req.id} style={{flex:1,padding:'8px',background:'#fff',border:`1px solid ${C.red}`,color:C.red,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===req.id?'…':'Reject'}</button>
            <button onClick={()=>handleApprove(req)} disabled={busyId===req.id} style={{flex:1,padding:'8px',background:C.green,border:'none',color:'#fff',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===req.id?'…':'Approve'}</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Real request: "a button for deleting own account/turning into pdf...
// give them a reason multiple choice with an 'other' choice, just so we
// have the data and we can still process it" - a LIVING patient's own
// self-service request to close their account (EditProfileScreen's
// "Close my account"), separate from the "if I die" standing preference.
// This tab is deliberately review-only, not an execute button: actually
// deleting a patient can fail outright on real foreign keys (active
// policies, a parent with dependent kids profiles still linked) rather
// than cascade silently, which is the right failure mode but not one to
// paper over with a single auto-confirm click. Mark it approved/rejected
// here to record the decision and who made it; carry out a delete or a
// read-only PDF export as its own deliberate action once you have,
// same "flag and route, don't auto-adjudicate" boundary as everywhere
// else sensitive in this app.
function AccountActionRequestsTab() {
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [reviewerName, setReviewerName] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [notes, setNotes] = useState({})

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('account_action_requests')
      .select('*, patients(full_name, hkid, medsa_id)')
      .eq('status', 'pending').order('requested_at')
    setRequests(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function decide(req, decision) {
    if (!reviewerName.trim()) { alert('Enter your name before reviewing.'); return }
    setBusyId(req.id)
    await supabase.from('account_action_requests').update({
      status: decision, reviewed_at: new Date().toISOString(), reviewer_name: reviewerName.trim(),
      admin_note: notes[req.id]?.trim() || null,
    }).eq('id', req.id)
    setBusyId(null)
    load()
  }

  return (
    <div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>
        A patient asked, from their own Account Settings, to close their own account - never about someone else's death (see Adult Transfers for that). Marking approved here records the decision; it does NOT delete anything or generate a PDF by itself - do that deliberately once you've confirmed there's nothing in the way (active policies, dependent kids profiles still linked, etc).
      </div>
      <input value={reviewerName} onChange={e=>setReviewerName(e.target.value)} placeholder="Your name (recorded as reviewer)" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'16px',border:`1px solid ${C.border}`,borderRadius:'8px',boxSizing:'border-box'}}/>
      {loading && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>Loading…</div>}
      {!loading && requests.length===0 && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>No pending account requests.</div>}
      {requests.map(req => (
        <div key={req.id} style={{background:C.card,borderRadius:'10px',padding:'16px',marginBottom:'12px'}}>
          <div style={{fontSize:'14px',fontWeight:700,marginBottom:'2px'}}>{req.patients?.full_name || 'Unknown'}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>{req.patients?.medsa_id} · HKID {req.patients?.hkid||'(none on file)'}</div>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'6px'}}>Wants: <strong>{req.request_type==='delete'?'Account deleted entirely':'Turned into a permanent read-only PDF'}</strong></div>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>Reason: <strong>{req.reason}</strong>{req.reason_other?` - "${req.reason_other}"`:''}</div>
          <input value={notes[req.id]||''} onChange={e=>setNotes(prev=>({...prev,[req.id]:e.target.value}))} placeholder="Admin note (optional)" style={{width:'100%',padding:'8px 10px',fontSize:'12px',marginBottom:'10px',border:`1px solid ${C.border}`,borderRadius:'6px',boxSizing:'border-box'}}/>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>decide(req,'rejected')} disabled={busyId===req.id} style={{flex:1,padding:'8px',background:'#fff',border:`1px solid ${C.red}`,color:C.red,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===req.id?'…':'Reject'}</button>
            <button onClick={()=>decide(req,'approved')} disabled={busyId===req.id} style={{flex:1,padding:'8px',background:C.green,border:'none',color:'#fff',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===req.id?'…':'Approve'}</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Cold self-signup (pages/agent-signup.jsx) is archived per your call -
// an agent with no insurer relationship has no use on the platform.
// This tab is left defined/untouched (frozen, not deleted) for any
// agent that's still 'pending' from before that change, or if a future
// path ever lands one here again - the claimed license number gets
// checked against the HK Insurance Authority's own public Register of
// Licensed Insurance Intermediaries (iir.ia.org.hk), which has no public
// API, so this is a real human lookup, not automated. Agents onboarded
// by an insurer/team (the one real path now) are already 'verified' on
// creation and never show up here.
function AgentVerificationTab() {
  const [agents, setAgents] = useState([])
  const [recentlyDecided, setRecentlyDecided] = useState([])
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [rejectingId, setRejectingId] = useState(null)
  const [notice, setNotice] = useState(null)

  async function load() {
    setLoading(true)
    const [{data:pending},{data:decided}] = await Promise.all([
      supabase.from('agents').select('id, full_name, email, phone, license_number, license_proof_path, created_at')
        .eq('verification_status', 'pending').order('created_at'),
      // Real gap found live-testing: once decided, a self-signup vanished
      // from this screen for good, with nothing anywhere confirming a
      // reject (or approve) had actually stuck - looked identical to a
      // silently-failed decide() that left it pending, which this same
      // round's agent-appointment bug turned out to really be. This
      // gives you a real, visible record that it landed.
      supabase.from('agents').select('id, full_name, email, verification_status, created_at')
        .in('verification_status', ['verified','rejected']).order('created_at',{ascending:false}).limit(8),
    ])
    setAgents(pending||[])
    setRecentlyDecided(decided||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function viewProof(path) {
    const { data } = await supabase.storage.from('policy-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // Real bug found live-testing: this never checked whether the write
  // actually landed - a reject that silently failed (or hit a row that
  // had already been decided elsewhere) still called load() right after,
  // which then still showed it pending - reads exactly like "I rejected
  // it and it reappeared," because nothing ever actually changed. Same
  // fix shape as decideAppointment's own fix this round: guard on the
  // row still being pending, read back what was actually written, and
  // only claim success when a row really came back.
  async function decide(id, verified, fullName) {
    setBusyId(id); setNotice(null)
    const { data: updated, error } = await supabase.from('agents')
      .update({ verification_status: verified?'verified':'rejected' })
      .eq('id', id).eq('verification_status','pending').select().maybeSingle()
    setBusyId(null); setRejectingId(null)
    if (error) { setNotice(`Error: ${error.message}`); load(); return }
    if (!updated) { setNotice(`Could not decide ${fullName||'that agent'} - they're not pending any more (already decided elsewhere, or the page was out of date). Reloading the list.`); load(); return }
    setNotice(`${fullName||'That agent'} ${verified?'verified and approved':'rejected'}.`)
    load()
  }

  return (
    <div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px',lineHeight:1.6,background:C.beige,borderRadius:'8px',padding:'12px'}}>
        An agent who self-registered (not onboarded by an insurer or team - that path is already trusted and skips this queue). Most onboarding should go through an insurer or a partner management company instead; self-signup is the fallback for an independent agent nobody's appointed yet, so check it carefully.<br/><br/>
        <strong>How to verify:</strong> open the IA's own public register at <a href="https://iir.ia.org.hk/searchLicenceNo.html" target="_blank" rel="noreferrer">iir.ia.org.hk/searchLicenceNo.html</a>, search the license number below, and confirm the name and status ("Active") on the result match what's declared here. There's no API for this - it's a real manual lookup every time, same as it would be for any other individual license check. If it doesn't match (or the license is lapsed/revoked), reject.
      </div>
      {notice&&<div style={{fontSize:'12px',color:notice.startsWith('Error')||notice.startsWith('Could not')?C.red:C.green,marginBottom:'12px',fontWeight:600}}>{notice}</div>}
      {loading && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>Loading…</div>}
      {!loading && agents.length===0 && <div style={{fontSize:'13px',color:C.textMuted,textAlign:'center',padding:'20px'}}>No pending agent sign-ups.</div>}
      {agents.map(a => (
        <div key={a.id} style={{background:C.card,borderRadius:'10px',padding:'16px',marginBottom:'12px'}}>
          <div style={{fontSize:'14px',fontWeight:700,marginBottom:'2px'}}>{a.full_name}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>{a.email}{a.phone?` · ${a.phone}`:''}</div>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}>License number: <strong>{a.license_number}</strong> <span onClick={()=>navigator.clipboard?.writeText(a.license_number||'')} style={{fontSize:'11px',color:C.blue,cursor:'pointer'}}>Copy</span></div>
          {a.license_proof_path&&<button onClick={()=>viewProof(a.license_proof_path)} style={{padding:'6px 10px',fontSize:'11px',border:`1px solid ${C.border}`,borderRadius:'6px',background:'#fff',cursor:'pointer',marginBottom:'10px'}}>View submitted proof</button>}
          {rejectingId===a.id ? (
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>setRejectingId(null)} style={{flex:1,padding:'8px',background:'#fff',border:`1px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
              <button onClick={()=>decide(a.id,false,a.full_name)} disabled={busyId===a.id} style={{flex:1,padding:'8px',background:C.red,border:'none',color:'#fff',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===a.id?'…':'Confirm reject'}</button>
            </div>
          ) : (
            <div style={{display:'flex',gap:'8px'}}>
              <button onClick={()=>setRejectingId(a.id)} disabled={busyId===a.id} style={{flex:1,padding:'8px',background:'#fff',border:`1px solid ${C.red}`,color:C.red,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Reject</button>
              <button onClick={()=>decide(a.id,true,a.full_name)} disabled={busyId===a.id} style={{flex:1,padding:'8px',background:C.green,border:'none',color:'#fff',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{busyId===a.id?'…':'Verify & approve'}</button>
            </div>
          )}
        </div>
      ))}
      {recentlyDecided.length>0&&<>
        <div style={{fontSize:'13px',fontWeight:600,color:C.textMuted,margin:'20px 0 10px'}}>Recently decided</div>
        {recentlyDecided.map(a=>(
          <div key={a.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 12px',fontSize:'12px'}}>
            <span>{a.full_name} <span style={{color:C.textMuted}}>({a.email})</span></span>
            <span style={{fontWeight:600,color:a.verification_status==='verified'?C.green:C.red}}>{a.verification_status==='verified'?'Verified':'Rejected'}</span>
          </div>
        ))}
      </>}
    </div>
  )
}

const PLAN_CATEGORIES = ['Hospitalisation','Outpatient','Specialist','Labs & imaging','Dental (basic)','Surgery','Travel emergency','Mental health','Critical illness lump sum']

function PartnersTab() {
  const [companies, setCompanies] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [form, setForm] = useState({ name:'', contact_name:'', contact_email:'', contact_phone:'' })
  const [contractDocUrl, setContractDocUrl] = useState(null)
  const [contractDocName, setContractDocName] = useState(null)
  const [managingPlansFor, setManagingPlansFor] = useState(null)
  const [renewingId, setRenewingId] = useState(null)
  const [renewDate, setRenewDate] = useState('')
  const [renewSignerName, setRenewSignerName] = useState('')
  const [renewError, setRenewError] = useState(null)
  const [historyOpenId, setHistoryOpenId] = useState(null)
  const [historyEntries, setHistoryEntries] = useState({})
  async function viewInsurerContract(path) {
    const { data } = await supabase.storage.from('partner-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }
  async function loadHistory(c) {
    if (historyOpenId === c.id) { setHistoryOpenId(null); return }
    setHistoryOpenId(c.id)
    if (historyEntries[c.id]) return
    const { data } = await supabase.from('contract_renewals').select('*').eq('partner_type', 'insurer').eq('partner_id', c.id).order('archived_at', { ascending: false })
    setHistoryEntries(prev => ({ ...prev, [c.id]: data || [] }))
  }
  const [approvingId, setApprovingId] = useState(null)
  const [approvedPassword, setApprovedPassword] = useState(null)
  const [regeneratingPwId, setRegeneratingPwId] = useState(null)
  const [referralFeeDrafts, setReferralFeeDrafts] = useState({})
  const [savingReferralFeeId, setSavingReferralFeeId] = useState(null)
  const [savedReferralFeeId, setSavedReferralFeeId] = useState(null)
  // Medsa's actual revenue model: a flat monthly platform subscription fee
  // per insurer, not a per-policy/commission-shaped charge. A fee tied to
  // each policy sold reads, to a regulator, like a referral fee - exactly
  // what the HK Insurance Authority has been cracking down on for
  // unlicensed parties. A subscription for platform access (quoting
  // engine, claims processing, patient-app listing) reads as paying for
  // software, the same way an EMR or TPA vendor charges, and isn't tied to
  // any specific policy sale.
  const [subscriptionFeeDrafts, setSubscriptionFeeDrafts] = useState({})
  const [savingSubscriptionFeeId, setSavingSubscriptionFeeId] = useState(null)
  const [savedSubscriptionFeeId, setSavedSubscriptionFeeId] = useState(null)
  const [markingFeeId, setMarkingFeeId] = useState(null)
  const [markFeeError, setMarkFeeError] = useState(null)
  const [annualPaymentFormId, setAnnualPaymentFormId] = useState(null)
  const [annualPaymentFile, setAnnualPaymentFile] = useState(null)
  const [annualPaymentNote, setAnnualPaymentNote] = useState('')
  // Per your call: the underwriting audit log came off this page entirely
  // (that belongs on the insurer's own portal, not something Medsa admin
  // needs to see) - in its place, the real payment history this round
  // actually asked for: every "payment terms confirmed" checkpoint and
  // every annual platform-fee confirmation, both now logged to
  // insurer_payment_history (set_partner_checkpoint.js /
  // confirm_annual_payment.js), read back here the same on-demand way.
  const [paymentHistoryOpenId, setPaymentHistoryOpenId] = useState(null)
  const [paymentHistoryEntries, setPaymentHistoryEntries] = useState({})

  const [uploadError, setUploadError] = useState(null)

  async function load() {
    // Real bug found live-testing: this unconditionally flipped loading
    // back to true on every refresh, including the one fired right after
    // confirming a checkpoint/renewal - the whole card list (and whatever
    // form was open) unmounted and remounted a beat later, reading as a
    // jarring blink. Only the very first load should show the full
    // "Loading…" placeholder; a refresh after an action should update
    // the list in place.
    if (companies.length === 0) setLoading(true)
    // Explicit column list, not '*' - insurance_companies now locks down
    // password_hash and verification_api_key from anon the same way
    // institutions.mims_api_key is locked down (see the migration that
    // added policy verification); naming even one ungranted column fails
    // the whole select, and '*' would ask for both.
    const { data } = await supabase.from('insurance_companies').select('id, name, contact_name, contact_email, contact_phone, status, onboarded_by, created_at, contract_start_date, contract_expiry_date, contract_doc_url, relationship_type, self_serve, medsa_id, institution_ref_id, contract_signed_at, contract_signed_by, integration_configured_at, api_client_id, payment_confirmed_at, payment_note, payment_doc_url, verification_mode, verification_api_url, roster_updated_at, referral_fee_rate_pct, platform_fee_hkd_annual, platform_fee_status, platform_fee_paid_through, stripe_payments_enabled, subscription_payment_method, stripe_subscription_id, must_reset_password').order('created_at',{ascending:false})
    // New-inquiry counts per company, surfaced right here rather than
    // only visible after drilling into "Manage plans" - that's where
    // "Inquire about plan" on the patient side actually lands, and it
    // was too easy to miss.
    const { data: plans } = await supabase.from('insurance_plans').select('id, company_name')
    const { data: inquiries } = await supabase.from('plan_inquiries').select('plan_id').eq('status', 'new')
    const planToCompany = Object.fromEntries((plans||[]).map(p=>[p.id, p.company_name]))
    const countsByCompany = {}
    for (const inq of (inquiries||[])) {
      const companyName = planToCompany[inq.plan_id]
      if (companyName) countsByCompany[companyName] = (countsByCompany[companyName]||0) + 1
    }
    setCompanies((data||[]).map(c => ({ ...c, newInquiries: countsByCompany[c.name]||0 })))
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleContractUpload(file) {
    setUploading(true)
    setUploadError(null)
    setContractDocName(file.name)
    // Same pattern as staff registration documents - storing the path,
    // not a public URL, since a signed URL should be generated on
    // demand when a real "view contract" feature is built.
    const path = `insurance_companies/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('partner-contracts').upload(path, file)
    if (error) { setUploadError(error.message); setUploading(false); return }
    setContractDocUrl(path)
    setUploading(false)
  }

  async function handleSubmit() {
    if (!form.name.trim()) return
    // Confirmed live on production: this form let "yes@" and
    // "yyyyyyyyyyy" straight through with no pushback at all for contact
    // email/phone. Both fields stay optional (trimmed to null below if
    // empty) - this only blocks a value that's there but not shaped like
    // a real email/phone.
    if (!isValidEmail(form.contact_email) || !isValidPhone(form.contact_phone)) return
    setSaving(true)
    // Every insurance_companies row needs a real institutions counterpart
    // (institution_type='insurer') - the table agents/agent_policies
    // actually attach to. Reuses one if it already exists under this
    // exact name (e.g. an insurer institutions row created earlier for
    // agents, being onboarded here now for the first time as a partner).
    const { data: existingInst } = await supabase.from('institutions').select('id').eq('institution_type','insurer').ilike('name', form.name.trim()).maybeSingle()
    const institutionRefId = existingInst?.id || (await supabase.from('institutions').insert({ name: form.name.trim(), institution_type:'insurer' }).select().maybeSingle()).data?.id
    await supabase.from('insurance_companies').insert({
      name: form.name.trim(), contact_name: form.contact_name.trim()||null,
      contact_email: form.contact_email.trim()||null, contact_phone: form.contact_phone.trim()||null,
      onboarded_by: 'Medsa admin',
      // Real gap caught reading this flow closely: status defaults to
      // 'active' at the column level, so without setting this
      // explicitly, this row would've gone live immediately - no
      // checkpoint gate, no password ever issued (set_insurance_
      // company_password only ever runs from approveInsurer below),
      // leaving a company that looks active but can never actually log
      // in. Same ungated-activation shape as the self-serve route had.
      status: 'pending',
      institution_ref_id: institutionRefId || null,
    })
    setSaving(false)
    setCreating(false)
    setForm({ name:'', contact_name:'', contact_email:'', contact_phone:'' })
    load()
  }

  // Deactivating cascades to offboard everyone under this insurer in one
  // action - per your call ("remove for whole insurer on medsa admin"),
  // mirroring the Scan Domains deactivation cascade (ScanDomainsTab's
  // own toggleActive): one-way, same as offboarding one person at a
  // time in StaffScreen - reactivating only restores the insurer's own
  // login, underwriters/approvers/agents stay offboarded and need
  // re-onboarding, exactly like scan-access staff do today.
  async function toggleStatus(company) {
    const activating = company.status !== 'active'
    await supabase.from('insurance_companies').update({
      status: activating?'active':'inactive',
      ...(activating?{}:{ current_session_token: null }),
    }).eq('id', company.id)
    if (!activating && company.institution_ref_id) {
      await supabase.from('insurance_underwriters').update({ active: false, current_session_token: null }).eq('institution_id', company.institution_ref_id).eq('active', true)
      await supabase.from('insurance_claims_approvers').update({ active: false, current_session_token: null }).eq('institution_id', company.institution_ref_id).eq('active', true)
      await supabase.from('agent_institution_appointments').update({ status: 'removed', decided_at: new Date().toISOString() }).eq('institution_id', company.institution_ref_id).eq('status', 'active')
    }
    load()
  }

  // Medsa's own referral-fee rate on this partnership - a contract term
  // Medsa sets, never something an agent (or the insurer) gets to declare.
  // An agent's real referral_fee_hkd on a given policy is computed from
  // this rate against their commission (see AgentApp.jsx), same pattern
  // as the insurer-set commission rate on a plan.
  async function saveReferralFeeRate(company) {
    const raw = referralFeeDrafts[company.id]
    const pct = raw===undefined || raw==='' ? null : parseFloat(raw)
    setSavingReferralFeeId(company.id)
    setSavedReferralFeeId(null)
    const { error } = await supabase.from('insurance_companies').update({ referral_fee_rate_pct: pct }).eq('id', company.id)
    setSavingReferralFeeId(null)
    if (!error) {
      setSavedReferralFeeId(company.id)
      setReferralFeeDrafts(d => { const n = {...d}; delete n[company.id]; return n })
      load()
    }
  }

  async function saveSubscriptionFee(company) {
    const raw = subscriptionFeeDrafts[company.id]
    const amt = raw===undefined || raw==='' ? null : parseFloat(raw)
    setSavingSubscriptionFeeId(company.id)
    setSavedSubscriptionFeeId(null)
    const { error } = await supabase.from('insurance_companies').update({ platform_fee_hkd_annual: amt }).eq('id', company.id)
    setSavingSubscriptionFeeId(null)
    if (!error) {
      setSavedSubscriptionFeeId(company.id)
      setSubscriptionFeeDrafts(d => { const n = {...d}; delete n[company.id]; return n })
      load()
    }
  }

  async function togglePaymentHistory(company) {
    if (paymentHistoryOpenId === company.id) { setPaymentHistoryOpenId(null); return }
    setPaymentHistoryOpenId(company.id)
    if (!paymentHistoryEntries[company.id]) {
      const { data } = await supabase.from('insurer_payment_history').select('*').eq('company_id', company.id).order('created_at', { ascending: false })
      setPaymentHistoryEntries(prev => ({ ...prev, [company.id]: data || [] }))
    }
  }

  // Per your call: no Stripe for this at all - this is a real contracted
  // platform fee, billed annually per the signed contract's own terms
  // (not a Stripe-style monthly subscription), by bank transfer only,
  // arranged directly with the insurer's billing contact outside this
  // app. This is the one mechanism that tracks it: advances a year at a
  // time, and (since approveInsurer now requires
  // platform_fee_status==='active' before it'll issue a login) this is
  // also what the admin uses to record that the FIRST year's transfer
  // actually landed, before this insurer ever gets a login - receive
  // payment first, not bill-after-activating.
  // Per your call: a real invoice after confirming, not just a status
  // flip - moved server-side (confirm_annual_payment.js) so the same
  // request can also require the uploaded invoice/receipt, email it as an
  // attachment, and log it to insurer_payment_history (see "Payment
  // history" below), same as the one-time "payment terms confirmed"
  // checkpoint now does.
  async function confirmAnnualPayment(company) {
    if (!annualPaymentFile) return
    setMarkingFeeId(company.id)
    setMarkFeeError(null)
    try {
      const path = `annual_payment/${company.id}-${Date.now()}-${annualPaymentFile.name}`
      const { error: upErr } = await supabase.storage.from('partner-contracts').upload(path, annualPaymentFile)
      if (upErr) throw new Error(upErr.message)
      const res = await fetch('/api/admin/confirm_annual_payment', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyId: company.id, docPath: path, note: annualPaymentNote.trim() || null }),
      })
      const data = await res.json()
      if (data.status !== 'OK') throw new Error(data.message)
      setAnnualPaymentFormId(null); setAnnualPaymentFile(null); setAnnualPaymentNote('')
      load()
    } catch (e) {
      setMarkFeeError({ id: company.id, message: e.message })
    } finally {
      setMarkingFeeId(null)
    }
  }

  // Self-serve signup (/insurer-signup) and this page's own "Onboard a
  // company" flow both land a company here as 'pending' - per your
  // call, a real signed-contract review by a human is the one gate for
  // either path, so neither one skips it. Approving here is what
  // actually issues their first login, via the same server-side
  // set_insurance_company_password flow create_tpa_clinic.js uses.
  async function approveInsurer(company) {
    setApprovingId(company.id)
    setApprovedPassword(null)
    try {
      const res = await fetch('/api/admin/approve_insurer', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyId: company.id }),
      })
      const data = await res.json()
      if (data.status === 'OK') setApprovedPassword({ id: company.id, password: data.tempPassword, emailSent: data.emailSent, emailReason: data.emailReason })
    } finally {
      setApprovingId(null)
      load()
    }
  }

  // Real fix for "there's no temp password to fall back on" - rather than
  // storing the plaintext anywhere (a genuine credential-leak risk on a
  // table anon can read from), this issues a fresh one on demand, shown
  // once, exactly like the first one approveInsurer gets - works any time
  // up until the insurer actually claims the account (must_reset_password
  // flips false once they pick their own password), so it's always
  // recoverable until then instead of only existing for one render.
  async function regenerateInsurerPassword(company) {
    setRegeneratingPwId(company.id)
    setApprovedPassword(null)
    try {
      const res = await fetch('/api/admin/regenerate_insurer_password', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ companyId: company.id }),
      })
      const data = await res.json()
      if (data.status === 'OK') setApprovedPassword({ id: company.id, password: data.tempPassword, emailSent: false })
      else setApprovedPassword({ id: company.id, error: data.message })
    } finally {
      setRegeneratingPwId(null)
      load()
    }
  }

  async function handleRenew(company) {
    // The one real mechanism for setting a signed contract on an insurer
    // - first signing or a later renewal alike (a 'pending' company has
    // no contract_expiry_date/contract_doc_url yet, so the archive step
    // below naturally no-ops the first time). Per your call ("two
    // contract upload mechanisms for insurers, clean it up"): this used
    // to be duplicated by a separate, incomplete upload in the "Onboard
    // a company" form (no signatory name, never actually satisfied the
    // "Contract / consent signed" checkpoint) and by PartnerChecklist's
    // own "Mark signed" button (no expiry date, no history archiving) -
    // both removed, this is now the only place. Same gate as every
    // contract-touching flow: set expiry date -> upload the actual
    // contract -> name of signatory -> save. Nothing attached was never
    // really signed, just a date typed in with nothing behind it.
    if (!renewDate) return
    if (!contractDocUrl) { setRenewError('Upload the signed contract before saving.'); return }
    if (!renewSignerName.trim()) { setRenewError('Enter the full name of who signed this.'); return }
    // Archive the period being replaced before overwriting it, so a past
    // contract's file/dates are never just lost - see "Contract history"
    // below.
    if (company.contract_expiry_date || company.contract_doc_url) {
      await supabase.from('contract_renewals').insert({
        partner_type: 'insurer', partner_id: company.id,
        file_path: company.contract_doc_url, start_date: company.contract_start_date, end_date: company.contract_expiry_date,
        verified_by: company.contract_signed_by, verified_at: company.contract_signed_at,
      })
      // Real bug you caught: Contract history was cached forever once
      // opened once (loadHistory's own `if (historyEntries[c.id]) return`),
      // so a renewal archived here never showed up if you'd already looked
      // at this company's history earlier in the session - looked like
      // renewing "doesn't add new contracts to the list." Dropping the
      // cached entry means the next open refetches instead of reusing it.
      setHistoryEntries(prev => { const next = { ...prev }; delete next[company.id]; return next })
    }
    await supabase.from('insurance_companies').update({
      contract_expiry_date: renewDate, contract_start_date: new Date().toISOString().slice(0,10),
      contract_doc_url: contractDocUrl, contract_signed_by: renewSignerName.trim(), contract_signed_at: new Date().toISOString(),
    }).eq('id', company.id)
    setRenewingId(null); setRenewDate(''); setContractDocUrl(null); setContractDocName(null); setRenewSignerName(''); setRenewError(null)
    load()
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null
    return Math.ceil((new Date(dateStr) - new Date()) / (1000*60*60*24))
  }

  if (managingPlansFor) return <CompanyPlansManager company={managingPlansFor} onBack={()=>setManagingPlansFor(null)}/>

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Onboard an insurance partner - same idea as clinic-signup.jsx, but admin-driven rather than self-serve, and no login yet (that's part of the bigger insurance build). Once onboarded, tap "Manage plans" on their card to add their plans - same place, no separate page. This just creates the record - the real contract (expiry date, signed document, signatory name) gets set right after, on their pending card below, through "Set / renew contract date, or upload a contract" - the one place that sets it, first time or renewal alike (used to be duplicated here too, as its own separate upload with no signatory name captured, which never actually satisfied the "Contract / consent signed" checkpoint below).</div>

      {!creating&&<button onClick={()=>setCreating(true)} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ Onboard a company</button>}

      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>New insurance partner</div>
        {[['name','Company name (e.g. AIA)'],['contact_name','Contact person'],['contact_email','Contact email','email'],['contact_phone','Contact phone','tel']].map(([field,ph,type]) => (
          <input key={field} type={type||'text'} value={form[field]} onChange={e=>setForm(f=>({...f,[field]:e.target.value}))} placeholder={ph}
            style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom: field==='contact_email'&&!isValidEmail(form.contact_email) ? '4px' : field==='contact_phone'&&!isValidPhone(form.contact_phone) ? '4px' : '10px',boxSizing:'border-box',border:`0.5px solid ${(field==='contact_email'&&!isValidEmail(form.contact_email))||(field==='contact_phone'&&!isValidPhone(form.contact_phone))?C.red:C.border}`,borderRadius:'8px'}}/>
        ))}
        {!isValidEmail(form.contact_email)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real email address.</div>}
        {!isValidPhone(form.contact_phone)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real phone number.</div>}
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>setCreating(false)} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={handleSubmit} disabled={saving||!form.name.trim()||!isValidEmail(form.contact_email)||!isValidPhone(form.contact_phone)} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Onboard'}</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&companies.map(c => {
        const daysLeft = daysUntil(c.contract_expiry_date)
        // Per your call Dec 31: 6 months' notice, not 30 days - a real
        // signed-contract renewal needs much more lead time than a quick
        // digital click ever would.
        const expiringSoon = daysLeft!=null && daysLeft<=180
        // Per your call: the real contract action belongs directly under
        // "Contract / consent signed" in the checklist itself, not
        // floating above it - same item-then-button placement as the
        // other two checkpoints. Still the one real mechanism (no
        // duplicate upload added) - handed to PartnerChecklist as a slot
        // it renders in the right spot while 'pending' (the checklist is
        // up); once active (checklist gone, approval already done) it's
        // rendered directly on the card instead, since there's nothing
        // else there to attach it to.
        const contractActionNode = renewingId===c.id
          ? <div style={{marginBottom:'8px'}}>
              <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Expiry date, the signed contract itself, and who signed it - all three, whether this is the first signing or a renewal.</div>
              <input type="date" value={renewDate} onChange={e=>setRenewDate(e.target.value)} style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
              <label style={{display:'block',width:'100%',padding:'10px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
                {contractDocName || 'Upload signed contract (required)'}
                <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleContractUpload(e.target.files[0])}/>
              </label>
              <input value={renewSignerName} onChange={e=>setRenewSignerName(e.target.value)} placeholder="Full name of signatory" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
              {uploading&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Uploading…</div>}
              {uploadError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>Upload failed: {uploadError}</div>}
              {renewError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{renewError}</div>}
              <div style={{display:'flex',gap:'6px'}}>
                <button onClick={()=>{setRenewingId(null);setRenewDate('');setContractDocUrl(null);setContractDocName(null);setRenewSignerName('');setRenewError(null)}} style={{padding:'8px 12px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                <button onClick={()=>handleRenew(c)} disabled={!renewDate||!contractDocUrl||!renewSignerName.trim()} style={{flex:1,padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Save</button>
              </div>
            </div>
          : <button onClick={()=>{setRenewingId(c.id);setRenewDate(c.contract_expiry_date||'')}} style={{width:'100%',marginTop:'6px',padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Set / renew contract date, or upload a contract</button>
        return (
        <div key={c.id} style={{background:C.cream,border:`0.5px solid ${c.status==='pending'?C.amber:expiringSoon?C.amber:C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{c.name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{c.contact_name}{c.contact_email?` · ${c.contact_email}`:''}</div>
              {c.self_serve&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>Self-serve</div>}
            </div>
            <div style={{display:'flex',flexDirection:'column',alignItems:'flex-end',gap:'4px'}}>
              <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:c.status==='active'?C.greenLight:c.status==='pending'?C.amberLight:C.card,color:c.status==='active'?C.green:c.status==='pending'?C.amber:C.textMuted,fontWeight:600}}>{c.status}</span>
              {c.newInquiries>0&&<span onClick={()=>setManagingPlansFor(c)} style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:C.amberLight,color:C.amber,fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>{c.newInquiries} new inquir{c.newInquiries===1?'y':'ies'}</span>}
            </div>
          </div>
          {/* Per your call ("contract button is disconnected, doesn't have
              to look like a checklist, item then button is fine"): this
              used to sit far below (past Approve, the expiry warning, the
              fee section, the audit log) with only a text pointer up in
              PartnerChecklist saying where to find it. Now it's the first
              thing after the header - the contract's real status right
              next to the one real action for it, for pending and active
              insurers alike. */}
          {c.contract_expiry_date
            ? <div style={{fontSize:'11px',marginBottom:'6px',color:expiringSoon?C.amber:C.textMuted,fontWeight:expiringSoon?600:400}}>{expiringSoon?`⚠ Contract expires in ${daysLeft} day${daysLeft===1?'':'s'} - send a new one`:`Contract until ${c.contract_expiry_date}`}{c.contract_doc_url?' · signed copy on file':''}</div>
            : <div style={{fontSize:'11px',marginBottom:'6px',color:C.amber}}>⚠ No contract expiry on file</div>}
          {c.status!=='pending' && contractActionNode}
          {c.status==='pending'&&(()=>{
            // Per your call: receive payment first, not bill-after-
            // activating - the contracted platform fee's first bank
            // transfer (see markBankTransferReceived below) now has to
            // actually land, same as the other 3 real checkpoints, before
            // this button will issue a login. approve_insurer.js enforces
            // the same 4 checks server-side.
            const notReady = !c.contract_signed_at||!c.integration_configured_at||!c.payment_confirmed_at||!c.platform_fee_hkd_annual||c.platform_fee_status!=='active'
            return (
          <div style={{marginBottom:'8px'}}>
            <PartnerChecklist entity={c} entityType="insurer" onChanged={load} contractAction={contractActionNode}/>
            <button onClick={()=>approveInsurer(c)} disabled={approvingId===c.id||notReady} style={{width:'100%',padding:'10px',background:notReady?C.card:C.amber,color:notReady?C.textMuted:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:notReady?'not-allowed':'pointer'}}>{approvingId===c.id?'Approving…':'Approve & activate - issues login'}</button>
            {notReady&&(!c.platform_fee_hkd_annual||c.platform_fee_status!=='active')&&c.contract_signed_at&&c.integration_configured_at&&c.payment_confirmed_at&&
              <div style={{fontSize:'11px',color:C.textMuted,marginTop:'6px'}}>Still needs: {!c.platform_fee_hkd_annual?'a contracted platform fee set':'this year\'s bank transfer marked received'} below.</div>}
          </div>
            )
          })()}
          {/* Not persisted anywhere (plaintext temp passwords aren't safe
              to store on a table anon can read from) - instead this stays
              available the whole time the account is unclaimed, not just
              for the one render right after approval, so it's an actual
              backup rather than something gone the instant the list
              reloads. */}
          {c.status==='active'&&c.must_reset_password&&<div style={{marginBottom:'8px'}}>
            {approvedPassword?.id===c.id
              ? (approvedPassword.error
                  ? <div style={{background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'8px',padding:'10px 12px',fontSize:'12px',color:C.red}}>{approvedPassword.error}</div>
                  : <div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'8px',padding:'10px 12px',fontSize:'12px'}}>Temp password: <strong style={{letterSpacing:'0.5px'}}>{approvedPassword.password}</strong> - shown once, write it down now.</div>)
              : <button onClick={()=>regenerateInsurerPassword(c)} disabled={regeneratingPwId===c.id} style={{width:'100%',padding:'8px',background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{regeneratingPwId===c.id?'Generating…':'Not yet claimed - show temp password'}</button>}
          </div>}
          {REFERRAL_FEE_ENABLED && <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'8px',flexWrap:'wrap'}}>
            <div style={{fontSize:'11px',color:C.textSub,flexShrink:0}}>Medsa's referral fee rate (contract term):</div>
            <input type="number" value={referralFeeDrafts[c.id] ?? (c.referral_fee_rate_pct ?? '')}
              onChange={e=>{setReferralFeeDrafts(d=>({...d,[c.id]:e.target.value}));setSavedReferralFeeId(null)}}
              placeholder="%" style={{width:60,padding:'4px 6px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
            <button onClick={()=>saveReferralFeeRate(c)} disabled={savingReferralFeeId===c.id || referralFeeDrafts[c.id]===undefined}
              style={{padding:'4px 10px',fontSize:'11px',fontWeight:600,border:'none',borderRadius:'6px',cursor:referralFeeDrafts[c.id]===undefined?'default':'pointer',background:referralFeeDrafts[c.id]===undefined?C.card:C.green,color:referralFeeDrafts[c.id]===undefined?C.textMuted:'#fff'}}>
              {savingReferralFeeId===c.id?'Saving…':'Save'}
            </button>
            {savedReferralFeeId===c.id&&<span style={{fontSize:'11px',color:C.green,fontWeight:600}}>✓ Saved</span>}
            <div style={{fontSize:'10px',color:C.textMuted}}>of the agent's commission on this insurer's plans</div>
          </div>}
          {/* Medsa's actual revenue model: a real contracted platform fee,
              billed annually per the signed contract's own terms (not a
              Stripe-style monthly subscription, and not a per-policy/
              commission-shaped fee - see the state comment above for why
              that matters regulatorily). Applies uniformly whether a
              policy was sold by an agent or through the automated path. */}
          <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'6px',flexWrap:'wrap'}}>
            <div style={{fontSize:'11px',color:C.textSub,flexShrink:0}}>Contracted platform fee (HK$/year):</div>
            <input type="number" value={subscriptionFeeDrafts[c.id] ?? (c.platform_fee_hkd_annual ?? '')}
              onChange={e=>{setSubscriptionFeeDrafts(d=>({...d,[c.id]:e.target.value}));setSavedSubscriptionFeeId(null)}}
              placeholder="0" style={{width:70,padding:'4px 6px',fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
            <button onClick={()=>saveSubscriptionFee(c)} disabled={savingSubscriptionFeeId===c.id || subscriptionFeeDrafts[c.id]===undefined}
              style={{padding:'4px 10px',fontSize:'11px',fontWeight:600,border:'none',borderRadius:'6px',cursor:subscriptionFeeDrafts[c.id]===undefined?'default':'pointer',background:subscriptionFeeDrafts[c.id]===undefined?C.card:C.green,color:subscriptionFeeDrafts[c.id]===undefined?C.textMuted:'#fff'}}>
              {savingSubscriptionFeeId===c.id?'Saving…':'Save'}
            </button>
            {savedSubscriptionFeeId===c.id&&<span style={{fontSize:'11px',color:C.green,fontWeight:600}}>✓ Saved</span>}
            <span style={{fontSize:'10px',padding:'2px 8px',borderRadius:'20px',fontWeight:600,background:c.platform_fee_status==='active'?C.greenLight:c.platform_fee_status==='past_due'?C.amberLight:C.card,color:c.platform_fee_status==='active'?C.green:c.platform_fee_status==='past_due'?C.amber:C.textMuted}}>
              {c.platform_fee_status==='active'?'Fee paid':c.platform_fee_status==='past_due'?'Payment past due':c.platform_fee_status==='canceled'?'Cancelled':'No fee set yet'}
            </span>
          </div>
          {/* Bank transfer only now (per your call, no Stripe) - there's no
              auto-renewing billing system advancing this on its own, so
              "Paid through" means "through the year Medsa last confirmed
              a transfer for," not a real auto-renewal. */}
          {c.platform_fee_status==='active'&&c.platform_fee_paid_through&&
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>Paid through {new Date(c.platform_fee_paid_through).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - renews once Medsa confirms next year's transfer.</div>}
          {/* Underwriting is always the insurer's own call, made through
              their own login (/underwriter-portal) - never Medsa's.
              underwriting_delegated_to_medsa stays false for every
              insurer; the flag and list_queue.js/decide.js's medsaStaff
              branch stay defined/untouched (frozen, not deleted) as a
              seam, not a live path. Per your call, the audit log itself
              came off this page - that's visibility the insurer's own
              portal should have, not Medsa admin. */}
          {annualPaymentFormId===c.id ? (
            <div style={{background:C.beige,borderRadius:'8px',padding:'10px 12px',marginBottom:'8px'}}>
              <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Upload the invoice/receipt - emailed to {c.contact_email||'their contact'} as a downloadable attachment, and logged below in payment history.</div>
              <input value={annualPaymentNote} onChange={e=>setAnnualPaymentNote(e.target.value)} placeholder="Note (optional)" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px',marginBottom:'6px',boxSizing:'border-box'}}/>
              <label style={{display:'block',width:'100%',padding:'8px',border:`1px dashed ${C.border}`,borderRadius:'6px',fontSize:'11px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
                {annualPaymentFile?.name || 'Upload invoice/receipt (required)'}
                <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>setAnnualPaymentFile(e.target.files?.[0]||null)}/>
              </label>
              <div style={{display:'flex',gap:'8px'}}>
                <button onClick={()=>{setAnnualPaymentFormId(null);setAnnualPaymentFile(null);setAnnualPaymentNote('')}} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                <button onClick={()=>confirmAnnualPayment(c)} disabled={!annualPaymentFile||markingFeeId===c.id} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>{markingFeeId===c.id?'Saving…':'Confirm'}</button>
              </div>
            </div>
          ) : (
            <>
              {c.platform_fee_status!=='active'&&c.platform_fee_hkd_annual&&
                <button onClick={()=>setAnnualPaymentFormId(c.id)} style={{width:'100%',marginBottom:'8px',padding:'8px',background:C.navy,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{`Mark ${c.status==='pending'?"first year's":"this year's"} bank transfer received`}</button>}
              {c.platform_fee_status==='active'&&
                <button onClick={()=>setAnnualPaymentFormId(c.id)} style={{width:'100%',marginBottom:'8px',padding:'6px',background:C.card,border:'none',borderRadius:'8px',fontSize:'11px',cursor:'pointer'}}>Advance another year (next transfer received)</button>}
            </>
          )}
          {markFeeError?.id===c.id&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>Could not save: {markFeeError.message}</div>}
          <div style={{display:'flex',gap:'8px',marginBottom:'6px'}}>
            <button onClick={()=>toggleStatus(c)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{c.status==='active'?'Deactivate':'Reactivate'}</button>
            <button onClick={()=>setManagingPlansFor(c)} style={{flex:1,padding:'8px',background:C.navy,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Manage plans</button>
          </div>
          <button onClick={()=>loadHistory(c)} style={{padding:'4px 10px',fontSize:'11px',fontWeight:600,border:`0.5px solid ${C.border}`,borderRadius:'6px',cursor:'pointer',background:C.card,color:C.textSub}}>
            {historyOpenId===c.id?'▾':'▸'} Contract history
          </button>
          {historyOpenId===c.id&&<div style={{marginTop:'6px',marginBottom:'6px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
            {!historyEntries[c.id]&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>}
            {historyEntries[c.id]&&historyEntries[c.id].length===0&&<div style={{fontSize:'11px',color:C.textMuted}}>No past contracts on file yet.</div>}
            {(historyEntries[c.id]||[]).map(h=>(
              <div key={h.id} style={{fontSize:'11px',color:C.textSub,padding:'6px 0',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <span>{h.start_date||'?'} – {h.end_date||'?'}{h.verified_by?` · verified by ${h.verified_by}`:''}</span>
                {h.file_path&&<span onClick={()=>viewInsurerContract(h.file_path)} style={{color:C.accent||'#2f5dd6',cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>View</span>}
              </div>
            ))}
          </div>}
          <button onClick={()=>togglePaymentHistory(c)} style={{padding:'4px 10px',fontSize:'11px',fontWeight:600,border:`0.5px solid ${C.border}`,borderRadius:'6px',cursor:'pointer',background:C.card,color:C.textSub}}>
            {paymentHistoryOpenId===c.id?'▾':'▸'} Payment history
          </button>
          {paymentHistoryOpenId===c.id&&<div style={{marginTop:'6px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
            {!paymentHistoryEntries[c.id]&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>}
            {paymentHistoryEntries[c.id]&&paymentHistoryEntries[c.id].length===0&&<div style={{fontSize:'11px',color:C.textMuted}}>No payments on file yet.</div>}
            {(paymentHistoryEntries[c.id]||[]).map(h=>(
              <div key={h.id} style={{fontSize:'11px',color:C.textSub,padding:'6px 0',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                <div>
                  <div>{h.payment_type==='annual_platform_fee'?'Annual platform fee':'Payment terms confirmed'}{h.amount_hkd?` · HK$${h.amount_hkd.toLocaleString()}`:''}</div>
                  <div style={{color:C.textMuted,marginTop:'2px'}}>{new Date(h.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}{h.period_paid_through?` · paid through ${new Date(h.period_paid_through).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:''}{h.emailed?' · emailed':' · not emailed'}{h.note?` · ${h.note}`:''}</div>
                </div>
                {h.invoice_doc_url&&<span onClick={()=>viewInsurerContract(h.invoice_doc_url)} style={{color:C.accent||'#2f5dd6',cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>View</span>}
              </div>
            ))}
          </div>}
        </div>
        )
      })}
    </div>
  )
}

// The Medsa-relay replacement for the old self-serve /underwriter-portal
// (see that page's header comment for why it's archived). Same two real
// API endpoints the portal used - pages/api/underwriter/list_queue.js and
// decide.js - just called with medsaStaff:true instead of a logged-in
// underwriter. Medsa reads the case, approves or declines; it never
// writes the underwriting logic itself (lib/planSuitabilityMatch.js
// already decided flagged vs. clean - this is the human sign-off that
// was always required either way, now just done by Medsa staff instead
// of insurer staff who never logged in to do it).
function UnderwritingQueueTab() {
  const [flagged, setFlagged] = useState([])
  const [cleanSignoff, setCleanSignoff] = useState([])
  const [loading, setLoading] = useState(true)
  const [expandedId, setExpandedId] = useState(null)
  const [showDeclineId, setShowDeclineId] = useState(null)
  const [reason, setReason] = useState('')
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)

  async function load() {
    setLoading(true)
    const res = await fetch('/api/underwriter/list_queue', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ medsaStaff: true }),
    })
    const data = await res.json()
    setFlagged(data.flagged||[])
    setCleanSignoff(data.cleanSignoff||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function act(inquiryId, action, extra={}) {
    setBusyId(inquiryId); setError(null)
    try {
      const res = await fetch('/api/underwriter/decide', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ inquiryId, action, medsaStaff: true, underwriterName: 'Medsa staff', ...extra }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setError(data.message||'Could not save this decision.'); setBusyId(null); return }
      setShowDeclineId(null); setReason('')
      load()
    } finally {
      setBusyId(null)
    }
  }

  function CaseRow(i, isCleanSignoff) {
    const expanded = expandedId === i.id
    return (
      <div key={i.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',marginBottom:'10px',overflow:'hidden'}}>
        <div style={{padding:'12px 14px',cursor:'pointer'}} onClick={()=>setExpandedId(expanded?null:i.id)}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px'}}>
            <div>
              <div style={{fontSize:'13px',fontWeight:600}}>{i.applicant_full_name||'Unnamed applicant'}</div>
              <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{i.insurance_plans?.plan_name} — {i.insurance_plans?.company_name}</div>
            </div>
            <span style={{fontSize:'10px',fontWeight:700,padding:'3px 9px',borderRadius:'20px',background:isCleanSignoff?C.greenXLight:C.amberLight,color:isCleanSignoff?C.green:C.amber,whiteSpace:'nowrap'}}>
              {isCleanSignoff?'Clean - sign-off':'Flagged'}
            </span>
          </div>
          {i.quoted_premium_hkd!=null&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'6px'}}>Est. HK${i.quoted_premium_hkd}/mo</div>}
        </div>
        {expanded&&<div style={{padding:'0 14px 14px',borderTop:`0.5px solid ${C.border}`}} onClick={e=>e.stopPropagation()}>
          <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,margin:'10px 0 8px'}}>{i.suitability_summary}</div>
          {(i.declared_conditions||[]).length>0&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>Declared: {i.declared_conditions.join(', ')}</div>}
          {i.applicant_hkid&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>HKID {i.applicant_hkid}</div>}
          {i.requested_report_note&&<div style={{background:C.beige,borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'11px',color:C.textSub}}>
            Report already requested{i.requested_report_doctor?` from ${i.requested_report_doctor}`:''}: {i.requested_report_note}
          </div>}
          {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}
          {showDeclineId===i.id ? (
            <div>
              <textarea value={reason} onChange={e=>setReason(e.target.value)} rows={2} placeholder="Reason - the patient sees this" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',fontFamily:'inherit',marginBottom:'8px'}}/>
              <div style={{display:'flex',gap:'8px'}}>
                <button onClick={()=>{setShowDeclineId(null);setReason('')}} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                <button onClick={()=>act(i.id,'decline',{reason})} disabled={busyId===i.id||!reason.trim()} style={{flex:1,padding:'8px',background:C.red,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{busyId===i.id?'Saving…':'Confirm decline'}</button>
              </div>
            </div>
          ) : (
            <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
              <button onClick={()=>act(i.id,'approve')} disabled={busyId===i.id} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{busyId===i.id?'Saving…':'✓ Approve'}</button>
              <button onClick={()=>setShowDeclineId(i.id)} disabled={busyId===i.id} style={{flex:1,padding:'8px',background:C.red,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>✕ Decline</button>
            </div>
          )}
        </div>}
      </div>
    )
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Medsa relays - never decides. Everything below is a case lib/planSuitabilityMatch.js already matched (or couldn't): "flagged" means it genuinely couldn't tell, "clean - sign-off" means it's a clear match but this insurer hasn't turned on auto-buy for clean cases. Approve or decline only - a decline needs a reason, the patient sees it.</div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&<>
        <SecLabel>Flagged - needs real review ({flagged.length})</SecLabel>
        {flagged.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'16px'}}>Nothing flagged right now.</div>}
        {flagged.map(i=>CaseRow(i,false))}
        <SecLabel>Clean - quick sign-off ({cleanSignoff.length})</SecLabel>
        {cleanSignoff.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>Nothing waiting on a clean-case sign-off.</div>}
        {cleanSignoff.map(i=>CaseRow(i,true))}
      </>}
    </div>
  )
}

// Same real plan-management flow that used to live on its own page
// (/insurer-plans) - folded in here so onboarding a company and setting
// up its plans is one place, one tool, not two.
function CompanyPlansManager({ company, onBack }) {
  const [subTab, setSubTab] = useState('plans')
  const [plans, setPlans] = useState([])
  const [inquiries, setInquiries] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ plan_name:'', plan_type:'', covered_conditions:'', covered_categories:[], key_benefits:'', additional_terms:'', patient_facing_description:'', sponsored:false, requires_doctor_referral_for_allied_health:false })
  const [tiers, setTiers] = useState([{ age_min:'', age_max:'', monthly_premium:'', annual_limit:'' }])
  const [generatingDescription, setGeneratingDescription] = useState(false)
  const [descriptionError, setDescriptionError] = useState(null)

  // The only place left a plan can be registered at all, now that the
  // insurer-portal Plan Manager it was built for (components/insurance/
  // InsuranceApp.jsx) is archived - see that file's own header comment.
  // Same propose-don't-auto-apply pattern as every other AI draft in
  // this app: writes into patient_facing_description for admin to review
  // and edit, never saves on its own.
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
      setDescriptionError('Could not reach the AI description service - write one in manually.')
    }
    setGeneratingDescription(false)
  }

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('insurance_plans').select('*, insurance_plan_pricing_tiers(*)').eq('company_name', company.name).order('created_at',{ascending:false})
    setPlans(data||[])
    const planIds = (data||[]).map(p=>p.id)
    if (planIds.length>0) {
      const { data: inq } = await supabase.from('plan_inquiries').select('*, insurance_plans(plan_name), agents:claimed_by_agent_id(name)').in('plan_id', planIds).order('created_at',{ascending:false})
      // Referral-fee ledger: which of these inquiries actually converted
      // to a real policy, and what's owed for it. inquiry_id only gets
      // set when an agent uses "Convert to policy" (see AgentApp.jsx) -
      // an inquiry with no linked policy here just hasn't converted yet.
      const inqIds = (inq||[]).map(i=>i.id)
      let policiesByInquiry = {}
      if (inqIds.length>0) {
        const { data: pol } = await supabase.from('agent_policies').select('id, inquiry_id, broker_commission_hkd, referral_fee_hkd, referral_fee_status').in('inquiry_id', inqIds)
        policiesByInquiry = Object.fromEntries((pol||[]).map(p=>[p.inquiry_id, p]))
      }
      setInquiries((inq||[]).map(i => ({ ...i, policy: policiesByInquiry[i.id] || null })))
    } else {
      setInquiries([])
    }
    setLoading(false)
  }
  useEffect(() => { load() }, [company.name])

  async function markContacted(inq) {
    await supabase.from('plan_inquiries').update({ status:'contacted' }).eq('id', inq.id)
    load()
  }

  async function saveReferralFee(policyId, hkd) {
    await supabase.from('agent_policies').update({ referral_fee_hkd: parseFloat(hkd) || null }).eq('id', policyId)
    load()
  }

  async function advanceReferralFeeStatus(policyId, currentStatus) {
    const next = currentStatus==='unbilled' ? 'invoiced' : currentStatus==='invoiced' ? 'paid' : 'unbilled'
    await supabase.from('agent_policies').update({ referral_fee_status: next }).eq('id', policyId)
    load()
  }

  function updateTier(i, field, value) {
    setTiers(t => t.map((tier,idx) => idx===i ? {...tier, [field]: value} : tier))
  }
  function addTier() {
    setTiers(t => [...t, { age_min:'', age_max:'', monthly_premium:'', annual_limit:'' }])
  }
  function removeTier(i) {
    setTiers(t => t.filter((_,idx)=>idx!==i))
  }
  function toggleCategory(cat) {
    setForm(f => ({ ...f, covered_categories: f.covered_categories.includes(cat) ? f.covered_categories.filter(c=>c!==cat) : [...f.covered_categories, cat] }))
  }

  async function handleSubmit() {
    if (!form.plan_name) return
    const validTiers = tiers.filter(t => t.age_min!=='' && t.age_max!=='' && t.monthly_premium!=='')
    if (validTiers.length===0) return
    setSaving(true)
    const { data: newPlan } = await supabase.from('insurance_plans').insert({
      company_name: company.name,
      plan_name: form.plan_name,
      plan_type: form.plan_type || null,
      covered_conditions: form.covered_conditions.split(',').map(s=>s.trim()).filter(Boolean),
      covered_categories: form.covered_categories,
      key_benefits: form.key_benefits || null,
      additional_terms: form.additional_terms || null,
      patient_facing_description: form.patient_facing_description || null,
      sponsored: form.sponsored,
      requires_doctor_referral_for_allied_health: form.requires_doctor_referral_for_allied_health,
      status: 'active',
    }).select().maybeSingle()

    if (newPlan) {
      await supabase.from('insurance_plan_pricing_tiers').insert(
        validTiers.map(t => ({
          plan_id: newPlan.id,
          age_min: parseInt(t.age_min), age_max: parseInt(t.age_max),
          monthly_premium: parseFloat(t.monthly_premium),
          annual_limit: t.annual_limit ? parseFloat(t.annual_limit) : null,
        }))
      )
    }
    setSaving(false)
    setCreating(false)
    setForm({ plan_name:'', plan_type:'', covered_conditions:'', covered_categories:[], key_benefits:'', additional_terms:'', patient_facing_description:'', sponsored:false, requires_doctor_referral_for_allied_health:false })
    setTiers([{ age_min:'', age_max:'', monthly_premium:'', annual_limit:'' }])
    setDescriptionError(null)
    load()
  }

  async function toggleStatus(plan) {
    await supabase.from('insurance_plans').update({ status: plan.status==='active'?'inactive':'active' }).eq('id', plan.id)
    load()
  }

  async function toggleReferralRequirement(plan) {
    await supabase.from('insurance_plans').update({ requires_doctor_referral_for_allied_health: !plan.requires_doctor_referral_for_allied_health }).eq('id', plan.id)
    load()
  }

  return (
    <div>
      <button onClick={onBack} style={{background:'none',border:'none',color:C.textSub,fontSize:'13px',cursor:'pointer',padding:0,marginBottom:'12px'}}>‹ Back to partners</button>
      <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>{company.name}</div>

      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        {[['plans','Plans'],['inquiries',`Inquiries${inquiries.filter(i=>i.status==='new').length>0?` (${inquiries.filter(i=>i.status==='new').length})`:''}`]].map(([k,l])=>(
          <div key={k} onClick={()=>setSubTab(k)} style={{flex:1,padding:'9px',borderRadius:'8px',textAlign:'center',fontSize:'13px',fontWeight:500,cursor:'pointer',background:subTab===k?C.green:C.card,color:subTab===k?'#fff':C.text}}>{l}</div>
        ))}
      </div>

      {subTab==='inquiries'&&<>
        {/* Real patient inquiries - "Inquire about plan" on the patient
            side used to write here and nothing ever read it back out.
            Medsa relays these to the insurer manually until they have a
            live login of their own. */}
        {inquiries.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px'}}>No inquiries yet.</div>}
        {inquiries.map(inq=>(
          <div key={inq.id} style={{background:C.cream,border:`0.5px solid ${inq.status==='new'?C.amber:C.border}`,borderRadius:'12px',padding:'12px 16px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{inq.applicant_full_name||'Unknown applicant'} · {inq.insurance_plans?.plan_name}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>HKID {inq.applicant_hkid||'—'} · DOB {inq.applicant_dob||'—'}</div>
            <div style={{fontSize:'12px',color:C.textSub}}>{inq.applicant_phone||'no phone on file'}{inq.applicant_email?` · ${inq.applicant_email}`:''}</div>
            <div style={{fontSize:'11px',color:inq.agents?.name?C.green:C.textMuted,marginTop:'2px'}}>{inq.agents?.name?`Claimed by ${inq.agents.name}`:'Not yet claimed by an agent'}{inq.switch_requested_at&&' · patient requested a different agent'}</div>
            {inq.status==='new'
              ? <button onClick={()=>markContacted(inq)} style={{marginTop:'8px',padding:'6px 12px',background:C.card,border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>Mark as contacted</button>
              : <div style={{marginTop:'6px',fontSize:'11px',color:C.green}}>✓ Contacted</div>}
            {REFERRAL_FEE_ENABLED && inq.policy&&<div style={{marginTop:'10px',paddingTop:'10px',borderTop:`0.5px solid ${C.border}`,display:'flex',alignItems:'center',gap:'8px',flexWrap:'wrap'}}>
              <span style={{fontSize:'11px',color:C.textMuted}}>Converted to policy - referral fee:</span>
              <input type="number" defaultValue={inq.policy.referral_fee_hkd||''} onBlur={e=>saveReferralFee(inq.policy.id, e.target.value)} placeholder="HK$" style={{width:80,padding:'5px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              {inq.policy.broker_commission_hkd&&<span style={{fontSize:'11px',color:C.textMuted}}>(commission HK${inq.policy.broker_commission_hkd}, cap HK${(inq.policy.broker_commission_hkd*0.5).toFixed(0)})</span>}
              <span onClick={()=>advanceReferralFeeStatus(inq.policy.id, inq.policy.referral_fee_status)} style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',cursor:'pointer',fontWeight:600,background:inq.policy.referral_fee_status==='paid'?C.greenLight:inq.policy.referral_fee_status==='invoiced'?C.amberLight:C.card,color:inq.policy.referral_fee_status==='paid'?C.green:inq.policy.referral_fee_status==='invoiced'?C.amber:C.textMuted}}>{inq.policy.referral_fee_status} - tap to advance</span>
            </div>}
          </div>
        ))}
      </>}

      {subTab==='plans'&&<>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px'}}>Plans added here appear in patient-facing plan matching immediately. Inactive plans stay on file but stop showing to patients.</div>

      {!creating&&<button onClick={()=>setCreating(true)} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ Add new plan</button>}

      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>New plan for {company.name}</div>
        {[['plan_name','Plan name'],['plan_type','Plan type (e.g. Comprehensive)']].map(([field,ph]) => (
          <input key={field} value={form[field]} onChange={e=>setForm(f=>({...f,[field]:e.target.value}))} placeholder={ph}
            style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        ))}
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Pricing tiers - real insurance pricing varies by age, so at least one age-banded tier is required</div>
        {tiers.map((tier,i) => (
          <div key={i} style={{background:C.card,borderRadius:'8px',padding:'10px',marginBottom:'8px'}}>
            <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
              <input type="number" value={tier.age_min} onChange={e=>updateTier(i,'age_min',e.target.value)} placeholder="Age from"
                style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              <input type="number" value={tier.age_max} onChange={e=>updateTier(i,'age_max',e.target.value)} placeholder="Age to (use 120 for +)"
                style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
            </div>
            <div style={{display:'flex',gap:'6px'}}>
              <input type="number" value={tier.monthly_premium} onChange={e=>updateTier(i,'monthly_premium',e.target.value)} placeholder="Monthly premium (HK$)"
                style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              <input type="number" value={tier.annual_limit} onChange={e=>updateTier(i,'annual_limit',e.target.value)} placeholder="Annual limit (HK$, optional)"
                style={{flex:1,padding:'8px',fontSize:'12px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
              {tiers.length>1&&<button onClick={()=>removeTier(i)} style={{padding:'0 10px',background:C.redLight,color:C.red,border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>×</button>}
            </div>
          </div>
        ))}
        <button onClick={addTier} style={{width:'100%',padding:'8px',background:C.card,border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer',marginBottom:'10px'}}>+ Add another age tier</button>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Covered conditions (comma-separated) - this drives real patient matching</div>
        <input value={form.covered_conditions} onChange={e=>setForm(f=>({...f,covered_conditions:e.target.value}))} placeholder="e.g. diabetes, hypertension, asthma"
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Coverage categories</div>
        <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
          {PLAN_CATEGORIES.map(cat => (
            <div key={cat} onClick={()=>toggleCategory(cat)} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',cursor:'pointer',background:form.covered_categories.includes(cat)?C.green:C.card,color:form.covered_categories.includes(cat)?'#fff':C.textSub}}>{cat}</div>
          ))}
        </div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Key benefits (your own words - raw info the AI draft below works from)</div>
        <textarea value={form.key_benefits} onChange={e=>setForm(f=>({...f,key_benefits:e.target.value}))} rows={2} placeholder="e.g. Hospitalisation, outpatient, specialist, dental…"
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',resize:'none',fontFamily:'inherit'}}/>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>Additional terms (optional - exclusions, waiting periods, etc.)</div>
        <textarea value={form.additional_terms} onChange={e=>setForm(f=>({...f,additional_terms:e.target.value}))} rows={2} placeholder="Anything else a patient should know"
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',resize:'none',fontFamily:'inherit'}}/>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
          <div style={{fontSize:'12px',color:C.textSub}}>Patient-facing description - shown instead of linking patients out to the insurer's own site</div>
          <div onClick={generatingDescription?undefined:generateDescription} style={{fontSize:'11px',fontWeight:600,color:generatingDescription?C.textMuted:C.green,cursor:form.plan_name.trim()?'pointer':'default',whiteSpace:'nowrap'}}>{generatingDescription?'Writing…':'✨ Generate with AI'}</div>
        </div>
        <textarea value={form.patient_facing_description} onChange={e=>setForm(f=>({...f,patient_facing_description:e.target.value}))} rows={4} placeholder="A short, plain-language description patients see on this plan - write your own, or generate a draft above from what you've already entered."
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'4px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',resize:'none',fontFamily:'inherit'}}/>
        {descriptionError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'10px'}}>{descriptionError}</div>}
        <label style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'13px',marginBottom:'8px',marginTop:'6px',cursor:'pointer'}}>
          <input type="checkbox" checked={form.sponsored} onChange={e=>setForm(f=>({...f,sponsored:e.target.checked}))}/>
          Sponsored placement
        </label>
        <label style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'13px',marginBottom:'14px',cursor:'pointer'}}>
          <input type="checkbox" checked={form.requires_doctor_referral_for_allied_health} onChange={e=>setForm(f=>({...f,requires_doctor_referral_for_allied_health:e.target.checked}))}/>
          Requires a doctor referral for out-of-network allied health claims
        </label>
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>setCreating(false)} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={handleSubmit} disabled={saving||!form.plan_name||!tiers.some(t=>t.age_min!==''&&t.age_max!==''&&t.monthly_premium!=='')} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Submit plan'}</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&plans.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px'}}>No plans listed yet for {company.name}.</div>}
      {!loading&&plans.map(p => (
        <div key={p.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{p.plan_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.plan_type||'—'}</div>
            </div>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:p.status==='active'?C.greenLight:C.card,color:p.status==='active'?C.green:C.textMuted,fontWeight:600}}>{p.status}</span>
          </div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Covers: {(p.covered_conditions||[]).join(', ')||'none listed'}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>
            {(p.insurance_plan_pricing_tiers||[]).length===0
              ? <span style={{color:C.red}}>No pricing tiers entered</span>
              : p.insurance_plan_pricing_tiers.sort((a,b)=>a.age_min-b.age_min).map(t=>
                  `Age ${t.age_min}-${t.age_max}: HK$${t.monthly_premium}/mo`
                ).join(' · ')}
          </div>
          <div style={{fontSize:'11px',color:p.requires_doctor_referral_for_allied_health?C.amber:C.textMuted,marginBottom:'8px'}}>
            {p.requires_doctor_referral_for_allied_health ? '⚠ Requires doctor referral for out-of-network allied health' : 'No referral requirement for out-of-network allied health'}
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>toggleStatus(p)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{p.status==='active'?'Deactivate':'Reactivate'}</button>
            <button onClick={()=>toggleReferralRequirement(p)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{p.requires_doctor_referral_for_allied_health?'Remove referral requirement':'Require referral'}</button>
          </div>
        </div>
      ))}
      </>}
    </div>
  )
}

// Contract-based institution onboarding for /medical-scan (the OTP-to-
// institutional-email path), per your call: a hospital or other
// institution that can't/won't run ClinicOps still needs its own staff
// able to use the scanner, without onboarding or verifying each person
// individually. This is the actual contract record - domain, which
// institution, who at Medsa verified the signed contract, when it
// expires - and it's the ONLY thing send_institutional_otp.js will issue
// a code to. Deactivating here (or letting the contract expire) is the
// whole offboarding story for the institution as a whole; an individual
// leaving just stops being able to send from that domain, which Medsa
// never has to manage. fd.gov.hk/ha.org.hk are pre-seeded as the two
// government services already trusted before this existed.

function ScanDomainsTab() {
  const [domains, setDomains] = useState([])
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [creatingLoginFor, setCreatingLoginFor] = useState(null)
  const [newLoginId, setNewLoginId] = useState('')
  const [newLoginResult, setNewLoginResult] = useState(null)
  const [creatingLogin, setCreatingLogin] = useState(false)
  const [createLoginError, setCreateLoginError] = useState(null)

  // Self-serve request review (pages/institution-signup.jsx) - per your
  // call, a matching domain on a self-filed request is never enough by
  // itself to grant anything. Approving here is the one real gate: it
  // both records who at Medsa actually checked the signed contract AND, in
  // the same action, creates the one login (same create_institution_account
  // RPC the manual "Create institution login" button below already
  // uses) - there's no path from "request submitted" to "login exists"
  // that skips a human here confirming it.
  //
  // A same-day self-serve e-sign experiment (institution types their name
  // on /institution-portal instead of Medsa reviewing a real file) was
  // reverted here per your call - too weak a proof of a binding contract,
  // and it doesn't verify the signer has authority to bind the institution.
  const [approvingId, setApprovingId] = useState(null)
  const [approveVerifiedBy, setApproveVerifiedBy] = useState('')
  const [approveContractFile, setApproveContractFile] = useState(null)
  const [approveContractStart, setApproveContractStart] = useState('')
  const [approveContractEnd, setApproveContractEnd] = useState('')
  const [approving, setApproving] = useState(false)
  const [approveError, setApproveError] = useState(null)
  const [approveResult, setApproveResult] = useState(null)
  // Per your call: a self-serve request can't be approved on a name
  // alone any more - the admin has to actually have the signed contract
  // in hand (uploaded here) and its real period, not just assert they
  // checked it. Same partner-contracts bucket + path-only-storage
  // pattern as InsuranceCompaniesTab's contract upload above.
  async function handleApproveRequest(d) {
    if (!approveVerifiedBy.trim()) { setApproveError('Your name (confirming you checked the signed contract) is required.'); return }
    if (!approveContractFile) { setApproveError('Upload the signed contract to approve.'); return }
    if (!approveContractStart || !approveContractEnd) { setApproveError('Contract start and end dates are both required.'); return }
    setApproving(true); setApproveError(null)
    const path = `institution_requests/${d.id}-${Date.now()}-${approveContractFile.name}`
    const { error: upErr } = await supabase.storage.from('partner-contracts').upload(path, approveContractFile)
    if (upErr) { setApproving(false); setApproveError(upErr.message); return }
    const { error: updErr } = await supabase.from('contracted_scan_domains').update({
      request_status: 'approved', active: true,
      contract_verified_by: approveVerifiedBy.trim(), contract_verified_at: new Date().toISOString(),
      contract_file_path: path, contract_start_date: approveContractStart, contract_expiry_date: approveContractEnd,
    }).eq('id', d.id)
    if (updErr) { setApproving(false); setApproveError(updErr.message); return }
    const tempPassword = generateTempPassword()
    const { error: rpcErr } = await supabase.rpc('create_institution_account', {
      p_contracted_scan_domain_id: d.id, p_login_identifier: d.requested_by_email, p_password: tempPassword,
    })
    if (rpcErr) { setApproving(false); setApproveError(rpcErr.message?.includes('duplicate') ? 'A login already exists for this email.' : rpcErr.message); load(); return }
    const emailRes = await fetch('/api/institution/send_login_email', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ email: d.requested_by_email, institutionName: d.institution_name, loginIdentifier: d.requested_by_email, tempPassword }),
    }).then(r=>r.json()).catch(()=>({status:'NOT_SENT'}))
    setApproving(false)
    setApproveResult({ domainId: d.id, loginIdentifier: d.requested_by_email, tempPassword, emailSent: emailRes.status==='SENT' })
    setApprovingId(null); setApproveVerifiedBy(''); setApproveContractFile(null); setApproveContractStart(''); setApproveContractEnd('')
    load()
  }
  async function viewInstitutionContract(path) {
    const { data } = await supabase.storage.from('partner-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }
  async function handleRejectRequest(d) {
    await supabase.from('contracted_scan_domains').update({ request_status: 'rejected', active: false }).eq('id', d.id)
    load()
  }

  // Renewal, same "Set / renew contract date, or upload a contract"
  // pattern as ClinicsTab/PartnersTab - this tab previously had no way
  // to extend an already-approved contract at all, only deactivate it.
  const [renewingId, setRenewingId] = useState(null)
  const [renewDate, setRenewDate] = useState('')
  const [renewContractFile, setRenewContractFile] = useState(null)
  const [renewSignerName, setRenewSignerName] = useState('')
  const [renewing, setRenewing] = useState(false)
  const [renewError, setRenewError] = useState(null)
  const [historyOpenId, setHistoryOpenId] = useState(null)
  const [historyEntries, setHistoryEntries] = useState({})
  async function handleRenewScanDomain(d) {
    // Same gate as every contract-touching flow now, per your call: date
    // -> new signed contract -> name of signatory -> save. A typed date
    // with no new document behind it was never really a renewal.
    if (!renewDate) return
    if (!renewContractFile) { setRenewError('Upload the new signed contract before saving.'); return }
    if (!renewSignerName.trim()) { setRenewError('Enter the full name of who signed this renewal.'); return }
    setRenewing(true); setRenewError(null)
    const newPath = `institution_requests/${d.id}-${Date.now()}-${renewContractFile.name}`
    const { error: upErr } = await supabase.storage.from('partner-contracts').upload(newPath, renewContractFile)
    if (upErr) { setRenewing(false); setRenewError(upErr.message); return }
    // Archive the period being replaced before overwriting it - see
    // "Contract history" below.
    if (d.contract_expiry_date || d.contract_file_path) {
      await supabase.from('contract_renewals').insert({
        partner_type: 'scan_institution', partner_id: d.id,
        file_path: d.contract_file_path, start_date: d.contract_start_date, end_date: d.contract_expiry_date,
        verified_by: d.contract_verified_by, verified_at: d.contract_verified_at,
      })
      // Real bug you caught: Contract history was cached forever once
      // opened once (loadHistory's own `if (historyEntries[d.id]) return`),
      // so a renewal archived here never showed up if you'd already looked
      // at this domain's history earlier in the session - looked like
      // renewing "doesn't add new contracts to the list." Dropping the
      // cached entry means the next open refetches instead of reusing it.
      setHistoryEntries(prev => { const next = { ...prev }; delete next[d.id]; return next })
    }
    await supabase.from('contracted_scan_domains').update({
      contract_expiry_date: renewDate, contract_start_date: new Date().toISOString().slice(0,10),
      contract_file_path: newPath, contract_verified_by: renewSignerName.trim(), contract_verified_at: new Date().toISOString(),
    }).eq('id', d.id)
    setRenewing(false); setRenewingId(null); setRenewDate(''); setRenewContractFile(null); setRenewSignerName(''); setRenewError(null)
    load()
  }
  async function loadHistory(d) {
    if (historyOpenId === d.id) { setHistoryOpenId(null); return }
    setHistoryOpenId(d.id)
    if (historyEntries[d.id]) return
    const { data } = await supabase.from('contract_renewals').select('*').eq('partner_type', 'scan_institution').eq('partner_id', d.id).order('archived_at', { ascending: false })
    setHistoryEntries(prev => ({ ...prev, [d.id]: data || [] }))
  }

  async function load() {
    // Same blink fix as PartnersTab.load - only show the full "Loading…"
    // placeholder on the very first load, not on the refresh fired right
    // after approving a request or saving a renewal.
    if (domains.length === 0) setLoading(true)
    const [{ data: d }, { data: a }] = await Promise.all([
      supabase.from('contracted_scan_domains').select('*').order('created_at',{ascending:false}),
      supabase.from('institution_accounts').select('id, contracted_scan_domain_id, login_identifier, must_reset_password, status'),
    ])
    setDomains(d||[])
    setAccounts(a||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  // Per your call - self-serve, one login per institution, created here
  // once the contract is signed, handed off for the institution to
  // onboard/offboard its own staff at pages/institution-portal.jsx.
  async function handleCreateLogin(domainId) {
    if (!newLoginId.trim()) { setCreateLoginError('A login identifier is required.'); return }
    setCreatingLogin(true); setCreateLoginError(null)
    const tempPassword = generateTempPassword()
    const { error: rpcErr } = await supabase.rpc('create_institution_account', {
      p_contracted_scan_domain_id: domainId, p_login_identifier: newLoginId.trim(), p_password: tempPassword,
    })
    setCreatingLogin(false)
    if (rpcErr) { setCreateLoginError(rpcErr.message?.includes('duplicate') ? 'That login identifier is already in use.' : rpcErr.message); return }
    // Real bug caught live-testing: load() below refetches accounts, and
    // the per-row render below checked accounts.find(...) FIRST - so the
    // one-time temp-password banner got immediately replaced by the
    // plain "Institution login: X" line before anyone could read it, with
    // no way to ever retrieve it again (it's hashed, never stored raw).
    // domainId here is what makes the render keep showing it regardless
    // of what load() finds, until the admin navigates away.
    setNewLoginResult({ domainId, loginIdentifier: newLoginId.trim(), tempPassword })
    setNewLoginId('')
    load()
  }

  // Real gap caught live-testing: deactivating a row here used to be a
  // no-op for a contracted_institution's own login/roster (it only ever
  // gated the older email-domain OTP track) - an admin could pull a
  // contract here and the institution's self-serve login plus every
  // already-imported staff member would keep working indefinitely.
  // Deactivating now suspends that institution's own login (and kicks
  // any live session, same as a password change does) and offboards its
  // current staff exactly like the institution's own "Remove" action
  // does per-person - one-way, so re-activating only restores the
  // institution's own login, never staff that were already offboarded.
  async function toggleActive(d) {
    const activating = !d.active
    await supabase.from('contracted_scan_domains').update({ active: activating }).eq('id', d.id)
    const { data: linkedAccounts } = await supabase.from('institution_accounts').select('id, institution_id').eq('contracted_scan_domain_id', d.id)
    if (activating) {
      for (const acc of linkedAccounts || []) {
        await supabase.from('institution_accounts').update({ status: 'active' }).eq('id', acc.id)
      }
    } else {
      for (const acc of linkedAccounts || []) {
        await supabase.from('institution_accounts').update({ status: 'suspended', current_session_token: null }).eq('id', acc.id)
        if (acc.institution_id) {
          const { data: activeStaff } = await supabase.from('staff_credentials').select('medsa_id').eq('institution_id', acc.institution_id).eq('institution_source', 'contracted_institution').eq('status', 'active')
          for (const s of activeStaff || []) {
            await supabase.from('staff_credentials').update({ status: 'removed' }).eq('medsa_id', s.medsa_id)
            await supabase.from('medical_scan_sessions').delete().eq('medsa_id', s.medsa_id).eq('kind', 'institution_staff')
          }
        }
      }
    }
    load()
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null
    return Math.ceil((new Date(dateStr) - new Date()) / (1000*60*60*24))
  }

  return (
    <div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>
        An institution only gets added here by actually going through the real flow: they file a request at /institution-signup, and an admin reviews the signed contract and Approves below. That's the one path - there's no separate manual &ldquo;add it yourself&rdquo; form any more, since it never followed the same review and only caused confusion.
      </div>

      {!loading&&domains.filter(d=>d.request_status==='pending').length>0&&<>
        <div style={{fontSize:'13px',fontWeight:700,marginBottom:'10px'}}>Pending self-serve requests ({domains.filter(d=>d.request_status==='pending').length})</div>
        {domains.filter(d=>d.request_status==='pending').map(d=>(
          <div key={d.id} style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{d.institution_name}{d.domain?<span style={{fontWeight:400,color:C.textSub}}> @{d.domain}</span>:null}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginTop:'4px'}}>{d.requested_by_name} · {d.requested_by_email}{d.requested_phone?` · ${d.requested_phone}`:''}</div>
            {d.requested_note&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px',fontStyle:'italic'}}>"{d.requested_note}"</div>}
            {approveResult?.domainId===d.id ? (
              <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.amber}`,paddingTop:'10px',fontSize:'12px',color:C.green}}>
                Approved. Login: <b>{approveResult.loginIdentifier}</b> · Temp password: <b>{approveResult.tempPassword}</b> - write these down, shown once. {approveResult.emailSent?'Also emailed to them.':"Email wasn't sent (no email provider configured) - relay this to them directly."}
              </div>
            ) : approvingId===d.id ? (
              <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.amber}`,paddingTop:'10px'}}>
                <input value={approveVerifiedBy} onChange={e=>setApproveVerifiedBy(e.target.value)} placeholder="Your name (confirming you checked the signed contract)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'6px'}}/>
                <label style={{display:'block',fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Signed contract (required to approve)</label>
                <input type="file" onChange={e=>setApproveContractFile(e.target.files?.[0]||null)} style={{width:'100%',fontSize:'11px',marginBottom:'6px'}}/>
                {approveContractFile&&<div style={{fontSize:'11px',color:C.green,marginBottom:'6px'}}>{approveContractFile.name}</div>}
                <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
                  <div style={{flex:1}}>
                    <label style={{display:'block',fontSize:'10px',color:C.textMuted,marginBottom:'3px'}}>Contract start</label>
                    <input type="date" value={approveContractStart} onChange={e=>setApproveContractStart(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
                  </div>
                  <div style={{flex:1}}>
                    <label style={{display:'block',fontSize:'10px',color:C.textMuted,marginBottom:'3px'}}>Contract end</label>
                    <input type="date" value={approveContractEnd} onChange={e=>setApproveContractEnd(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
                  </div>
                </div>
                {approveError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{approveError}</div>}
                <div style={{display:'flex',gap:'8px'}}>
                  <button onClick={()=>handleApproveRequest(d)} disabled={approving} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{approving?'Approving…':'Confirm approval'}</button>
                  <button onClick={()=>{setApprovingId(null);setApproveError(null);setApproveContractFile(null);setApproveContractStart('');setApproveContractEnd('')}} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                </div>
              </div>
            ) : (
              <div style={{display:'flex',gap:'8px',marginTop:'10px'}}>
                <button onClick={()=>{setApprovingId(d.id);setApproveVerifiedBy('');setApproveError(null);setApproveResult(null);setApproveContractFile(null);setApproveContractStart('');setApproveContractEnd('')}} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>Approve</button>
                <button onClick={()=>handleRejectRequest(d)} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.red}`,color:C.red,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Reject</button>
              </div>
            )}
          </div>
        ))}
      </>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&domains.filter(d=>d.request_status!=='pending'&&d.request_status!=='rejected').map(d=>{
        const expiresIn = daysUntil(d.contract_expiry_date)
        const expired = expiresIn !== null && expiresIn < 0
        // Matches ClinicsTab/PartnersTab's own expiringSoon definition
        // exactly (daysLeft<=180, 6 months' notice per your call Dec 31) -
        // this institution/clinic/insurer trio all stay admin-reviewed-
        // contract, so they get the same warning.
        const expiringSoon = !expired && expiresIn !== null && expiresIn <= 180
        return (
          <div key={d.id} style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{d.institution_name}{d.domain?<span style={{fontWeight:400,color:C.textSub}}> @{d.domain}</span>:null}</div>
                <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>Verified by {d.contract_verified_by} on {new Date(d.contract_verified_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}{d.contract_expiry_date?` · expires ${new Date(d.contract_expiry_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:' · no expiry'}</div>
                {expiringSoon&&<div style={{fontSize:'11px',color:C.amber,fontWeight:600,marginTop:'2px'}}>⚠ Contract expires in {expiresIn} day{expiresIn===1?'':'s'} - get a new signed contract</div>}
              </div>
              <span style={{fontSize:'10px',fontWeight:600,padding:'3px 9px',borderRadius:'20px',background:(!d.active||expired)?C.redLight:C.greenLight,color:(!d.active||expired)?C.red:C.green,whiteSpace:'nowrap'}}>
                {!d.active?'Deactivated':expired?'Expired':'Active'}
              </span>
            </div>
            <div style={{display:'flex',gap:'8px',marginTop:'10px'}}>
              <button onClick={()=>toggleActive(d)} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{d.active?'Deactivate':'Reactivate'}</button>
              {d.contract_file_path&&<button onClick={()=>viewInstitutionContract(d.contract_file_path)} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer',color:C.textSub}}>📎 View contract</button>}
            </div>

            {renewingId===d.id ? (
              <div style={{marginTop:'8px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
                <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>New expiry date, the new signed contract itself, and who signed it - all three, every renewal.</div>
                <input type="date" value={renewDate} onChange={e=>setRenewDate(e.target.value)} style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
                <label style={{display:'block',width:'100%',padding:'8px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'11px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
                  {renewContractFile?.name || 'Upload new signed contract (required)'}
                  <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>setRenewContractFile(e.target.files?.[0]||null)}/>
                </label>
                <input value={renewSignerName} onChange={e=>setRenewSignerName(e.target.value)} placeholder="Full name of signatory" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
                {renewError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{renewError}</div>}
                <div style={{display:'flex',gap:'6px'}}>
                  <button onClick={()=>{setRenewingId(null);setRenewDate('');setRenewContractFile(null);setRenewSignerName('');setRenewError(null)}} style={{padding:'8px 12px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                  <button onClick={()=>handleRenewScanDomain(d)} disabled={renewing||!renewDate||!renewContractFile||!renewSignerName.trim()} style={{flex:1,padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{renewing?'Saving…':'Save'}</button>
                </div>
              </div>
            ) : (
              <button onClick={()=>{setRenewingId(d.id);setRenewDate(d.contract_expiry_date||'')}} style={{width:'100%',marginTop:'8px',padding:'8px',background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Set / renew contract date, or upload a contract</button>
            )}

            <div style={{marginTop:'6px'}}>
              <button onClick={()=>loadHistory(d)} style={{padding:'4px 10px',fontSize:'11px',fontWeight:600,border:`0.5px solid ${C.border}`,borderRadius:'6px',cursor:'pointer',background:C.card,color:C.textSub}}>
                {historyOpenId===d.id?'▾':'▸'} Contract history
              </button>
              {historyOpenId===d.id&&<div style={{marginTop:'6px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
                {!historyEntries[d.id]&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>}
                {historyEntries[d.id]&&historyEntries[d.id].length===0&&<div style={{fontSize:'11px',color:C.textMuted}}>No past contracts on file yet.</div>}
                {(historyEntries[d.id]||[]).map(h=>(
                  <div key={h.id} style={{fontSize:'11px',color:C.textSub,padding:'6px 0',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                    <span>{h.start_date||'?'} – {h.end_date||'?'}{h.verified_by?` · verified by ${h.verified_by}`:''}</span>
                    {h.file_path&&<span onClick={()=>viewInstitutionContract(h.file_path)} style={{color:C.accent||'#2f5dd6',cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>View</span>}
                  </div>
                ))}
              </div>}
            </div>

            {(() => {
              // REAL BUG, caught live-testing: approving a self-serve
              // request flips request_status to 'approved', which moves
              // the row out of the "Pending" section (where approveResult
              // was being shown) and into THIS list on the very next
              // load() - so the one-time temp password never showed up
              // anywhere at all, leaving no way to sign into
              // /institution-portal. Same shape as the newLoginResult fix
              // below, just needed its own check here too since approval
              // and the manual "Create institution login" button are two
              // different actions whose rows can each land in this list.
              if (approveResult?.domainId === d.id) {
                return <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.border}`,paddingTop:'10px',fontSize:'12px',color:C.green}}>Approved. Login: <b>{approveResult.loginIdentifier}</b> · Temp password: <b>{approveResult.tempPassword}</b> - write these down, shown once. {approveResult.emailSent?'Also emailed to them.':"Email wasn't sent (no email provider configured) - relay this to them directly."}</div>
              }
              // newLoginResult check comes first and keyed by domainId -
              // the account-exists branch below would otherwise take over
              // as soon as load() refetches (which it does right after
              // creating this), hiding the one-time temp password before
              // anyone could read it, with no way to ever get it back.
              if (newLoginResult?.domainId === d.id) {
                return <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.border}`,paddingTop:'10px',fontSize:'12px',color:C.green}}>Created. Login: <b>{newLoginResult.loginIdentifier}</b> · Temp password: <b>{newLoginResult.tempPassword}</b> - write these down, shown once. Hand them to the institution's contact for /institution-portal.</div>
              }
              const account = accounts.find(a => a.contracted_scan_domain_id === d.id)
              if (account) {
                return <div style={{marginTop:'8px',fontSize:'11px',color:account.status!=='active'?C.red:C.textMuted}}>Institution login: <b>{account.login_identifier}</b>{account.must_reset_password?' (still on temp password)':''}{account.status!=='active'?` - ${account.status}, staff access revoked`:''}</div>
              }
              if (creatingLoginFor === d.id) {
                return (
                  <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.border}`,paddingTop:'10px'}}>
                    <input value={newLoginId} onChange={e=>setNewLoginId(e.target.value)} placeholder="Login identifier (e.g. their ops contact email)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'6px'}}/>
                    {createLoginError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{createLoginError}</div>}
                    <button onClick={()=>handleCreateLogin(d.id)} disabled={creatingLogin} style={{width:'100%',padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{creatingLogin?'Creating…':'Create login'}</button>
                  </div>
                )
              }
              return <button onClick={()=>{setCreatingLoginFor(d.id);setNewLoginResult(null);setCreateLoginError(null)}} style={{marginTop:'8px',width:'100%',padding:'8px',background:'transparent',border:`0.5px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer',color:C.textSub}}>Create institution login</button>
            })()}
          </div>
        )
      })}
    </div>
  )
}

// Real gap found live-testing: a paid physical_card_orders row had
// literally no screen anywhere for Medsa staff to see it, let alone
// fulfill it - orders just sat in the database. This is that screen, and
// the one place the two things fulfillment actually needs both show
// together: the name to print on the front, and a scannable rendering of
// the real QR (card_qr_token) to print on the back - see
// create_physical_card_checkout.js for why this isn't a blank
// pre-printed card any more.
function CardOrdersTab() {
  const [orders, setOrders] = useState([])
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('paid')

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('physical_card_orders').select('*').order('created_at',{ascending:false}).limit(100)
    setOrders(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function markShipped(id) {
    await supabase.from('physical_card_orders').update({ status: 'shipped', shipped_at: new Date().toISOString() }).eq('id', id)
    load()
  }

  const filtered = filter==='all' ? orders : orders.filter(o=>o.status===filter)

  return (
    <div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        {['paid','shipped','pending_payment','all'].map(f=>(
          <div key={f} onClick={()=>setFilter(f)} style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',background:filter===f?C.green:C.card,color:filter===f?'#fff':C.text}}>{f==='paid'?'To print':f==='shipped'?'Shipped':f==='pending_payment'?'Unpaid':'All'}</div>
        ))}
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No orders here.</div>}
      {!loading&&filtered.map(o=>(
        <div key={o.id} style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'10px',display:'flex',gap:'12px',alignItems:'center'}}>
          {o.card_qr_token && <img src={`https://api.qrserver.com/v1/create-qr-code/?size=90x90&data=${encodeURIComponent(`https://medsa.health/emergency?t=${o.card_qr_token}`)}`} alt="Card QR" width={70} height={70} style={{flexShrink:0,borderRadius:'6px'}}/>}
          <div style={{flex:1,minWidth:0}}>
            <div style={{fontSize:'14px',fontWeight:700}}>{o.recipient_name}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{o.address_line1}{o.address_line2?`, ${o.address_line2}`:''}, {o.district}, {o.region}</div>
            {o.phone&&<div style={{fontSize:'11px',color:C.textMuted}}>{o.phone}</div>}
            <div style={{fontSize:'10px',fontWeight:600,marginTop:'4px',color:o.status==='shipped'?C.green:o.status==='paid'?C.amber:C.textMuted}}>{o.status.toUpperCase()}{o.paid_at?` · paid ${new Date(o.paid_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}`:''}</div>
          </div>
          {o.status==='paid'&&<button onClick={()=>markShipped(o.id)} style={{padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',flexShrink:0}}>Mark shipped</button>}
        </div>
      ))}
    </div>
  )
}

// Per your call: /share's registry+OTP gate already does real work
// identifying a clinic, repeatedly, with no partnership involved - worth
// treating as a funnel, not just a one-off continuity-of-care door.
// visit_count/last_seen_at (verify_clinic_credentials.js) tick up on
// EVERY pass through that gate, remembered or not, so a clinic that
// keeps coming back surfaces here regardless of the re-verify window's
// length. Outreach status/notes are tracked here only - nothing
// downstream reads them, this is purely a worklist for a human.
function ShareOutreachTab() {
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [savingId, setSavingId] = useState(null)
  const STATUS_OPTIONS = ['none','contacted','interested','declined','converted']

  async function load() {
    setLoading(true)
    const [{ data: clinics }, { data: requests }] = await Promise.all([
      supabase.from('verified_clinics').select('*').order('visit_count',{ascending:false}).order('last_seen_at',{ascending:false}),
      supabase.from('external_share_requests').select('clinic_registration_number, patient_present, direction'),
    ])
    const presenceByReg = {}
    ;(requests||[]).forEach(req => {
      if (!req.clinic_registration_number) return
      const bucket = presenceByReg[req.clinic_registration_number] || { total: 0, present: 0, uploads: 0, downloads: 0 }
      bucket.total++
      if (req.patient_present) bucket.present++
      if (req.direction === 'upload') bucket.uploads++
      else if (req.direction === 'download') bucket.downloads++
      presenceByReg[req.clinic_registration_number] = bucket
    })
    setRows((clinics||[]).map(c => ({ ...c, _presence: presenceByReg[c.business_registration_number] || presenceByReg[c.orphf_registration_code] || null })))
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function updateOutreach(row, patch) {
    setSavingId(row.id)
    await supabase.from('verified_clinics').update(patch).eq('id', row.id)
    setRows(rs => rs.map(r => r.id===row.id ? {...r, ...patch} : r))
    setSavingId(null)
  }

  // Visibility into the "no_match, self-declared, unverified" volume -
  // the flag you raised: letting those through is fine for one-off
  // continuity of care, but worth watching in aggregate, since a high
  // rate of it is a real credibility problem with an insurance partner.
  const unverifiedCount = rows.filter(r => r.overall_status === 'unverified').length
  const verifiedCount = rows.filter(r => r.overall_status === 'verified').length
  const partialCount = rows.filter(r => r.overall_status === 'partial').length

  return (
    <div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>
        Every clinic that's come through Medsa Share (/share - upload or download, no partnership), ordered by how often. A clinic that keeps coming back is a real candidate for converting into a full Medsa partner - this is just a worklist, nothing here changes what /share itself does.
      </div>
      {!loading && rows.length>0 && (
        <div style={{display:'flex',gap:'8px',marginBottom:'16px',fontSize:'11px'}}>
          <div style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',background:C.card,border:`0.5px solid ${C.border}`}}><div style={{fontWeight:700,fontSize:'15px',color:C.green}}>{verifiedCount}</div>verified</div>
          <div style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',background:C.card,border:`0.5px solid ${C.border}`}}><div style={{fontWeight:700,fontSize:'15px',color:C.amber}}>{partialCount}</div>partial</div>
          <div style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',background:C.card,border:`0.5px solid ${C.border}`}}><div style={{fontWeight:700,fontSize:'15px',color:C.red}}>{unverifiedCount}</div>never matched a registry</div>
        </div>
      )}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&rows.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No clinics have used Medsa Share yet.</div>}
      {!loading&&rows.map(r=>{
        const name = r.clinic_name_matched_orphf || r.clinic_name_matched_br || r.clinic_name_declared || '(no name on file)'
        return (
          <div key={r.id} style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px',gap:'10px'}}>
              <div style={{minWidth:0}}>
                <div style={{fontSize:'13px',fontWeight:600}}>{name}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>{r.business_registration_number||r.orphf_registration_code||'—'} · {r.overall_status}{r.contact_verified?' · contact confirmed':''}</div>
                <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>Last seen {r.last_seen_at?new Date(r.last_seen_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):'—'} · first seen {r.first_verified_at?new Date(r.first_verified_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):'—'}</div>
                {r._presence && <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{r._presence.uploads} upload{r._presence.uploads===1?'':'s'} · {r._presence.downloads} download{r._presence.downloads===1?'':'s'}</div>}
              </div>
              <div style={{textAlign:'center',flexShrink:0}}>
                <div style={{fontSize:'20px',fontWeight:700,color:C.green}}>{r.visit_count||0}</div>
                <div style={{fontSize:'10px',color:C.textMuted}}>OTP verified</div>
              </div>
            </div>
            <div style={{display:'flex',gap:'8px'}}>
              <select value={r.outreach_status||'none'} onChange={e=>updateOutreach(r,{outreach_status:e.target.value})} disabled={savingId===r.id} style={{flexShrink:0,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'7px 10px',fontSize:'12px'}}>
                {STATUS_OPTIONS.map(s=><option key={s} value={s}>{s}</option>)}
              </select>
              <input defaultValue={r.outreach_note||''} onBlur={e=>{ if (e.target.value !== (r.outreach_note||'')) updateOutreach(r,{outreach_note:e.target.value}) }} placeholder="Outreach notes - who contacted, when, response..." style={{flex:1,minWidth:0,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'7px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// The "can't pass the automatic gate" queue, per your call: contact
// details only, no account and no upload/download until a human here
// independently looks the clinic up (e.g. its own Google/booking
// listing) and calls the number found THERE - not request.phone - to
// confirm it's real, then approves. Approving calls the same
// create_clinic_account path the self-serve signup uses, so a
// manually-onboarded clinic works identically afterward.
// Was its own top-level nav tab (Clinic Requests) - per your call, this is
// really a sub-concern of Clinics (both are "a clinic trying to get onto
// Medsa", just two different account types underneath - ClinicOps EMR vs.
// claim-portal-only), so it's rendered as a collapsible section inside
// ClinicsTab now instead of its own tab. Collapsed by default, same as
// every "Contract history" block in this file, but shows an open-request
// count right on the header so it's never silently missed.
function ClinicVerificationRequestsSection() {
  const [requests, setRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [collapsed, setCollapsed] = useState(true)
  const [filter, setFilter] = useState('open')
  const [workingId, setWorkingId] = useState(null)
  const [loginOverride, setLoginOverride] = useState({})
  // Real gap you caught: approve() takes a few seconds (it's 3 sequential
  // writes - verified_clinics insert, create_clinic_account RPC, request
  // update) with no visual difference while `disabled` is true, so it was
  // easy to assume nothing happened and refresh or click away before the
  // password ever rendered - and since this state lived only in memory,
  // any refresh/remount lost it for good (the plain-text password is
  // never stored anywhere, only its hash). Seeding from sessionStorage
  // and writing back on every change means a refresh mid-flight, or even
  // right after, still has it.
  const [issued, setIssuedState] = useState(() => {
    if (typeof window === 'undefined') return null
    try { return JSON.parse(sessionStorage.getItem('medsa_admin_issued_password') || 'null') } catch { return null }
  })
  function setIssued(value) {
    setIssuedState(value)
    try {
      if (value) sessionStorage.setItem('medsa_admin_issued_password', JSON.stringify(value))
      else sessionStorage.removeItem('medsa_admin_issued_password')
    } catch {}
  }

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('clinic_verification_requests').select('*').order('created_at',{ascending:false})
    setRequests(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function act(req, action) {
    setWorkingId(req.id)
    const res = await fetch('/api/admin/review_clinic_verification_request', {
      method:'POST', headers:{'Content-Type':'application/json'},
      body: JSON.stringify({ action, requestId: req.id, loginIdentifier: loginOverride[req.id] }),
    })
    const result = await res.json()
    setWorkingId(null)
    if (result.status !== 'OK') { alert(result.message || 'Something went wrong.'); return }
    if (action === 'approve') setIssued({ requestId: req.id, loginIdentifier: result.loginIdentifier, tempPassword: result.tempPassword })
    load()
  }

  // Real gap you caught: "pending" and "contacted" used to be separate
  // tabs, so marking one contacted made it vanish from the Pending view
  // instead of just updating in place - looked like the request had
  // disappeared. One "Open" tab covers both now; the status badge and
  // which button shows (Mark contacted vs. Approve) still track exactly
  // where each request is.
  const filtered = filter==='all' ? requests : filter==='open' ? requests.filter(r=>r.status==='pending'||r.status==='contacted') : requests.filter(r=>r.status===filter)
  const openCount = requests.filter(r=>r.status==='pending'||r.status==='contacted').length

  return (
    <div style={{marginBottom:'20px'}}>
      <div onClick={()=>setCollapsed(v=>!v)} style={{display:'flex',alignItems:'center',gap:'8px',cursor:'pointer',marginBottom: collapsed?0:'12px'}}>
        <div style={{fontSize:'13px',fontWeight:600}}>{collapsed?'▸':'▾'} Clinic verification requests</div>
        {openCount>0&&<span style={{minWidth:'16px',height:'16px',padding:'0 5px',borderRadius:'8px',background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{openCount}</span>}
      </div>
      {!collapsed&&<>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>
        Clinics whose ORPHF/BRN didn't match either imported registry - look the clinic up independently (Google, its booking page) and call the number found THERE, not the phone field below. Mark contacted once you've made that call - approving is only available after that.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        {['open','verified','rejected','all'].map(f=>(
          <div key={f} onClick={()=>setFilter(f)} style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'11px',fontWeight:600,cursor:'pointer',background:filter===f?C.green:C.card,color:filter===f?'#fff':C.text}}>{f}</div>
        ))}
      </div>
      {/* Real bug you caught: this used to render inside the row itself,
          which vanished the instant Approve succeeded, since approving
          flips status to 'verified' - no longer part of the 'open' tab
          filter above - taking the one-time password display with it
          before you could even read it. A persistent banner here isn't
          tied to any row's visibility, so it survives that transition. */}
      {issued && <div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',display:'flex',justifyContent:'space-between',alignItems:'flex-start',gap:'10px'}}>
        <div>Account created. Login: <strong>{issued.loginIdentifier}</strong> · Temp password: <strong style={{letterSpacing:'0.5px'}}>{issued.tempPassword}</strong> - relay this to them on the call, it's shown once.</div>
        <span onClick={()=>setIssued(null)} style={{cursor:'pointer',color:C.textMuted,flexShrink:0}}>✕</span>
      </div>}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No requests here.</div>}
      {!loading&&filtered.map(r=>(
        <div key={r.id} style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'10px'}}>
          <div style={{fontSize:'13px',fontWeight:600}}>{r.clinic_name}</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{r.phone} · {r.email}</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>{r.address}</div>
          <div style={{fontSize:'10px',fontWeight:600,marginTop:'6px',color:r.status==='verified'?C.green:r.status==='rejected'?C.red:C.amber}}>{r.status.toUpperCase()} · submitted {new Date(r.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>
          {r.status==='pending' || r.status==='contacted' ? <>
            {r.status==='contacted' && <input value={loginOverride[r.id] ?? r.email} onChange={e=>setLoginOverride(o=>({...o,[r.id]:e.target.value}))} placeholder="Login email/phone to issue" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'7px 10px',fontSize:'12px',boxSizing:'border-box',marginTop:'10px',marginBottom:'6px'}}/>}
            <div style={{display:'flex',gap:'8px',marginTop:r.status==='pending'?'10px':0}}>
              {r.status==='pending'
                ? <button onClick={()=>act(r,'mark_contacted')} disabled={workingId===r.id} style={{flex:1,padding:'8px',background:C.amber,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',opacity:workingId===r.id?0.6:1}}>{workingId===r.id ? 'Marking…' : 'Mark contacted'}</button>
                : <button onClick={()=>act(r,'approve')} disabled={workingId===r.id} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',opacity:workingId===r.id?0.6:1}}>{workingId===r.id ? 'Creating account…' : 'Approve & create account'}</button>}
              <button onClick={()=>act(r,'reject')} disabled={workingId===r.id} style={{flex:1,padding:'8px',background:'#fff',border:`0.5px solid ${C.red}`,color:C.red,borderRadius:'8px',fontSize:'12px',cursor:'pointer',opacity:workingId===r.id?0.6:1}}>Reject</button>
            </div>
          </> : null}
        </div>
      ))}
      </>}
    </div>
  )
}

// Same real flow as clinic-signup.jsx (real institution + real staff
// login + the same BR/ORPHF check), just run by a Medsa employee on the
// clinic's behalf instead of the clinic filling it in themselves - for
// when onboarding happens over a call, not a link. A temp password is
// generated and shown once, same pattern as the CSV bulk staff import.
function ClinicsTab() {
  const [clinics, setClinics] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [verifying, setVerifying] = useState(false)
  const [result, setResult] = useState(null)
  const [form, setForm] = useState({ name:'', medicineType:'western', businessRegNumber:'', orphfCode:'', phone:'', address:'', adminName:'', adminEmail:'', contractExpiryDate:'', schemes:[], otherSchemes:[] })
  const [otherSchemeInput, setOtherSchemeInput] = useState('')
  function addOtherScheme() {
    const v = otherSchemeInput.trim()
    if (!v || form.otherSchemes.some(s => s.toLowerCase() === v.toLowerCase())) return
    setForm(f => ({ ...f, otherSchemes: [...f.otherSchemes, v] }))
    setOtherSchemeInput('')
  }
  const [renewingId, setRenewingId] = useState(null)
  const [renewDate, setRenewDate] = useState('')
  const [renewContractFile, setRenewContractFile] = useState(null)
  const [renewSignerName, setRenewSignerName] = useState('')
  const [renewError, setRenewError] = useState(null)
  const [historyOpenId, setHistoryOpenId] = useState(null)
  const [historyEntries, setHistoryEntries] = useState({})
  // Real question you asked: "unchecked" on its own doesn't say what
  // wasn't checked or why - it's verify_clinic_credentials.js's
  // overall_status, which is only ever computed when a BR number or
  // ORPHF code was actually given at signup (clinic-signup.jsx/this tab's
  // own handleSubmit); 'unchecked' specifically means neither was - never
  // attempted, not attempted-and-failed (that's 'unverified' below).
  function verificationStatusLabel(status) {
    if (status === 'verified') return '✓ BR/ORPHF matched a real registry'
    if (status === 'partial') return '◇ Only one of BR/ORPHF matched - check the other'
    if (status === 'unverified') return '✗ BR/ORPHF given but didn\'t match either registry'
    return 'License unchecked - no BR/ORPHF number was given at signup'
  }
  async function loadHistory(clinic) {
    if (historyOpenId === clinic.id) { setHistoryOpenId(null); return }
    setHistoryOpenId(clinic.id)
    if (historyEntries[clinic.id]) return
    const { data } = await supabase.from('contract_renewals').select('*').eq('partner_type', 'clinic').eq('partner_id', clinic.id).order('archived_at', { ascending: false })
    setHistoryEntries(prev => ({ ...prev, [clinic.id]: data || [] }))
  }
  // Real gap found live-testing: nothing stopped onboarding a second
  // clinic with the exact same name as one that already exists - the
  // ClinicOps login picker then shows two identical entries with no way
  // to tell them apart, and whichever one the practice manager happens
  // to pick might not be the one their actual credentials live on. Not
  // a hard block (two real, unrelated clinics can legitimately share a
  // common name) - just a confirmation step so this only ever happens
  // on purpose.
  const [dupNameWarning, setDupNameWarning] = useState(null)

  // Backup/safety-net per your call - a clinic's own practice manager is
  // the normal way to offboard their staff (ClinicOpsApp's own Offboard
  // button), but Medsa admin needs the same ability directly, same real
  // mechanism (status: 'offboarded', which every login-scoping query
  // already filters out), for when the practice manager can't/won't act
  // (locked out themselves, unresponsive, an account created in error).
  const [expandedStaffId, setExpandedStaffId] = useState(null)
  const [staffByClinic, setStaffByClinic] = useState({})
  const [loadingStaffId, setLoadingStaffId] = useState(null)

  async function handleToggleStaff(clinicId) {
    if (expandedStaffId === clinicId) { setExpandedStaffId(null); return }
    setExpandedStaffId(clinicId)
    if (staffByClinic[clinicId]) return
    setLoadingStaffId(clinicId)
    const { data } = await supabase.from('staff_credentials').select(STAFF_CREDENTIALS_SAFE_COLUMNS)
      .eq('institution_id', clinicId).eq('status', 'active').order('full_name')
    setStaffByClinic(prev => ({ ...prev, [clinicId]: data || [] }))
    setLoadingStaffId(null)
  }

  async function handleAdminOffboardStaff(person, clinicId) {
    if (!window.confirm(`Offboard ${person.full_name} (${person.medsa_id})? This can't be reversed - they'll immediately lose access on both ClinicOps and medical-scan. Re-onboarding afterward creates a brand new account, not a restore.`)) return
    await supabase.from('staff_credentials').update({ status: 'offboarded', offboarded_by: 'medsa-admin', offboarded_at: new Date().toISOString() }).eq('id', person.id)
    setStaffByClinic(prev => ({ ...prev, [clinicId]: prev[clinicId].filter(s => s.id !== person.id) }))
  }

  // The backup half of the above: a practice manager can't always do
  // their own CSV import or single onboard (locked out, on leave,
  // import keeps failing) - this lets Medsa staff onboard someone
  // directly, same temp-password-and-email mechanism as every other
  // onboarding path, without needing the clinic's own account at all.
  const [addStaffId, setAddStaffId] = useState(null)
  const [addStaffForm, setAddStaffForm] = useState({ fullName:'', email:'', role:'doctor', department:'', epcLink:'', hkid:'', dob:'', isNurse:false })
  const [addStaffError, setAddStaffError] = useState(null)
  const [addStaffResult, setAddStaffResult] = useState(null)
  const [addingStaff, setAddingStaff] = useState(false)
  function openAddStaff(clinicId) {
    setAddStaffId(addStaffId===clinicId ? null : clinicId)
    setAddStaffForm({ fullName:'', email:'', role:'doctor', department:'', epcLink:'', hkid:'', dob:'', isNurse:false })
    setAddStaffError(null); setAddStaffResult(null)
  }
  async function handleAdminAddStaff(clinicId) {
    const f = addStaffForm
    if (!f.fullName.trim()) { setAddStaffError('Full name is required.'); return }
    if (!f.email.trim()) { setAddStaffError('Email is required - it\'s how they get their temp password(s).'); return }
    if (!f.department.trim()) { setAddStaffError('Department is required.'); return }
    if (f.role==='doctor' && !f.dob) { setAddStaffError('Date of birth is required for a doctor account.'); return }
    const needsEpc = f.role==='doctor' || (f.role==='clinic_assistant' && f.isNurse)
    if (needsEpc && (!f.epcLink.trim() || !f.hkid.trim())) { setAddStaffError('A real e-PC link and HKID are both required for a doctor or nurse account.'); return }
    setAddingStaff(true); setAddStaffError(null)
    let practitionerIdentityId = null
    if (needsEpc) {
      const { data: existingIdentity } = await supabase.from('practitioner_identities')
        .select('id').eq('hkid', f.hkid.trim()).eq('epc_link', f.epcLink.trim()).maybeSingle()
      practitionerIdentityId = existingIdentity?.id || null
      if (!practitionerIdentityId) {
        const { data: newIdentity, error: identityErr } = await supabase.from('practitioner_identities')
          .insert({ hkid: f.hkid.trim(), epc_link: f.epcLink.trim(), full_name: f.fullName.trim() }).select().maybeSingle()
        if (identityErr) { setAddingStaff(false); setAddStaffError(identityErr.message); return }
        practitionerIdentityId = newIdentity?.id || null
      }
    }
    const medsaId = `MED-${Date.now().toString(36).toUpperCase()}`
    const { error: insertErr } = await supabase.from('staff_credentials').insert({
      institution_source:'clinic_ops', institution_id:clinicId, medsa_id:medsaId,
      full_name:f.fullName.trim(), email:f.email.trim(), role:f.role, department:f.department.trim(),
      date_of_birth:f.dob||null, has_epc:!!f.epcLink.trim(), epc_link:f.epcLink.trim()||null,
      hkid:needsEpc?f.hkid.trim():null, practitioner_identity_id:practitionerIdentityId,
      is_nurse:f.role==='clinic_assistant'?f.isNurse:false,
      disciplinary_status:'clear', onboarded_by:'medsa-admin', status:'active', verification_status:'verified',
      practitioner_portal_enabled: f.role==='doctor' || (f.role==='clinic_assistant' && f.isNurse),
      practitioner_portal_granted_by:'onboarding', practitioner_portal_granted_at:new Date().toISOString(),
      must_change_password:true,
      // Same gap ClinicOpsApp.jsx's onboarding paths had - was never
      // set anywhere, so a scan temp password just kept working
      // indefinitely once issued instead of forcing a real one.
      must_change_scan_password: needsEpc,
    })
    if (insertErr) { setAddingStaff(false); setAddStaffError(insertErr.message); return }
    const tempPassword = generateTempPassword()
    const { error: pwErr } = await supabase.rpc('set_staff_password', { p_medsa_id: medsaId, p_new_password: tempPassword })
    if (pwErr) { setAddingStaff(false); setAddStaffError(`Staff created, but setting password failed: ${pwErr.message}`); return }
    let scanTempPassword = null
    if (needsEpc) {
      scanTempPassword = generateTempPassword()
      await supabase.rpc('set_staff_scan_password', { p_medsa_id: medsaId, p_new_password: scanTempPassword })
    }
    fetch('/api/staff/send_onboarding_email', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ email: f.email.trim(), fullName: f.fullName.trim(), medsaId, tempPassword, scanAccess: needsEpc, scanTempPassword }),
    }).catch(()=>{})
    setAddingStaff(false)
    setAddStaffResult({ name: f.fullName.trim(), tempPassword, scanTempPassword })
    const { data: refreshed } = await supabase.from('staff_credentials').select(STAFF_CREDENTIALS_SAFE_COLUMNS)
      .eq('institution_id', clinicId).eq('status', 'active').order('full_name')
    setStaffByClinic(prev => ({ ...prev, [clinicId]: refreshed || [] }))
    setExpandedStaffId(clinicId)
  }

  // Real gap found live-testing: /clinic-signup used to create a fully
  // active admin login with real prescribing/billing access the instant
  // the form was submitted - no Medsa review at all, unlike /institution-
  // signup which already gated on an admin Approve here. 'pending_review'
  // (not the old, never-actually-checked 'pending' default every
  // existing clinic already sits at) is what clinic-signup.jsx now sets,
  // so approving/rejecting below only ever touches a brand new self-serve
  // request, never an already-active clinic.
  const [approvingSignupId, setApprovingSignupId] = useState(null)
  const [signupResult, setSignupResult] = useState(null)
  const [signupError, setSignupError] = useState(null)
  const pendingSignups = clinics.filter(c => c.onboarding_status === 'pending_review')

  // Per your call: this used to approve on a name alone - no signed
  // contract on file anywhere, unlike institution-signup/ScanDomainsTab's
  // own request review, which already required one. Same gate, same
  // partner-contracts bucket, mirrored here.
  const [expandedSignupId, setExpandedSignupId] = useState(null)
  const [signupVerifiedBy, setSignupVerifiedBy] = useState('')
  const [signupContractFile, setSignupContractFile] = useState(null)
  const [signupContractStart, setSignupContractStart] = useState('')
  const [signupContractEnd, setSignupContractEnd] = useState('')

  async function viewClinicContract(path) {
    const { data } = await supabase.storage.from('partner-contracts').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  async function handleApproveSignup(inst) {
    if (!signupVerifiedBy.trim()) { setSignupError('Your name (confirming you checked the signed contract) is required.'); return }
    if (!signupContractFile) { setSignupError('Upload the signed contract to approve.'); return }
    if (!signupContractStart || !signupContractEnd) { setSignupError('Contract start and end dates are both required.'); return }
    setApprovingSignupId(inst.id); setSignupError(null)
    const path = `clinic_requests/${inst.id}-${Date.now()}-${signupContractFile.name}`
    const { error: upErr } = await supabase.storage.from('partner-contracts').upload(path, signupContractFile)
    if (upErr) { setApprovingSignupId(null); setSignupError(upErr.message); return }
    const medsaId = `MED-${Date.now().toString(36).toUpperCase()}`
    const tempPassword = generateTempPassword()
    const { error: staffErr } = await supabase.from('staff_credentials').insert({
      institution_source: 'clinic_ops', institution_id: inst.id, medsa_id: medsaId,
      full_name: inst.created_by_name, email: inst.created_by_email, role: 'admin', department: 'All departments',
      onboarded_by: 'self-signup-approved', status: 'active', verification_status: 'verified', mchk_declaration_agreed: false,
      must_change_password: true,
    })
    if (staffErr) { setApprovingSignupId(null); setSignupError(staffErr.message); return }
    const { error: pwErr } = await supabase.rpc('set_staff_password', { p_medsa_id: medsaId, p_new_password: tempPassword })
    if (pwErr) { setApprovingSignupId(null); setSignupError(pwErr.message); return }
    await supabase.from('institutions').update({
      onboarding_status: 'approved',
      contract_file_path: path, contract_verified_by: signupVerifiedBy.trim(), contract_verified_at: new Date().toISOString(),
      contract_start_date: signupContractStart, contract_expiry_date: signupContractEnd,
    }).eq('id', inst.id)
    if (inst.created_by_email) {
      fetch('/api/staff/send_onboarding_email', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ email: inst.created_by_email, fullName: inst.created_by_name, medsaId, tempPassword, includeCsvTemplate: true }),
      }).catch(()=>{})
    }
    setApprovingSignupId(null)
    setSignupResult({ clinicName: inst.name, adminEmail: inst.created_by_email, medsaId, tempPassword })
    setExpandedSignupId(null); setSignupVerifiedBy(''); setSignupContractFile(null); setSignupContractStart(''); setSignupContractEnd('')
    load()
  }

  async function handleRejectSignup(inst) {
    setApprovingSignupId(inst.id)
    await supabase.from('institutions').update({ onboarding_status: 'rejected' }).eq('id', inst.id)
    setApprovingSignupId(null)
    load()
  }

  async function load() {
    // Same blink fix as PartnersTab.load - only show the full "Loading…"
    // placeholder on the very first load, not on the refresh fired right
    // after a renewal or signup approval.
    if (clinics.length === 0) setLoading(true)
    // Named columns, not '*' - institutions.mims_api_key is a real
    // credential (locked down the same way staff_credentials' password
    // columns are) and a wildcard select fails outright the moment any
    // selected column, wildcard included, isn't granted to anon.
    const { data } = await supabase.from('institutions').select('id,name,type,address,district,phone,email,medsa_partner,active,created_at,institution_type,name_tc,onboarding_status,created_by_name,created_by_email,medicine_type,business_registration_number,orphf_code,verification_status,contract_start_date,contract_expiry_date,contract_file_path,contract_verified_by,contract_verified_at,government_schemes,mims_connected_at,mims_connected_by').order('created_at',{ascending:false}).limit(50)
    setClinics(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleSubmit(confirmedDuplicate) {
    if (!form.name.trim() || !form.adminName.trim() || !form.adminEmail.trim()) return
    // Same gap confirmed live on the insurer onboarding form, applies here
    // too - adminEmail is required so it's always checked, phone stays
    // optional and only gated when something's actually typed in it.
    if (!isValidEmail(form.adminEmail) || !isValidPhone(form.phone)) return
    if (!confirmedDuplicate) {
      const { data: existing } = await supabase.from('institutions').select('id').ilike('name', form.name.trim()).limit(1)
      if (existing && existing.length > 0) { setDupNameWarning(form.name.trim()); return }
    }
    setDupNameWarning(null)
    setSaving(true)
    setResult(null)
    let verification = { status: 'unchecked' }
    if (form.businessRegNumber.trim() || form.orphfCode.trim()) {
      setVerifying(true)
      const res = await fetch('/api/cds/verify_clinic_credentials', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ businessRegistrationNumber: form.businessRegNumber, orphfCode: form.orphfCode, clinicNameDeclared: form.name }),
      })
      verification = await res.json()
      setVerifying(false)
    }
    // Fold in anything still sitting unadded in the text box too, so
    // typing a scheme but forgetting to tap "+ Add" before submitting
    // doesn't silently lose it.
    const pendingTyped = otherSchemeInput.trim()
    const allOtherSchemes = pendingTyped && !form.otherSchemes.some(s => s.toLowerCase() === pendingTyped.toLowerCase()) ? [...form.otherSchemes, pendingTyped] : form.otherSchemes
    const allSchemes = [...form.schemes, ...allOtherSchemes]
    const { data: institution, error: instErr } = await supabase.from('institutions').insert({
      name: form.name.trim(), medicine_type: form.medicineType,
      onboarding_status: 'pending', created_by_name: form.adminName.trim(), created_by_email: form.adminEmail.trim(),
      business_registration_number: form.businessRegNumber.trim()||null, orphf_code: form.orphfCode.trim()||null,
      phone: form.phone.trim()||null, address: form.address.trim()||null,
      verification_status: verification.overall_status || verification.status || 'unchecked',
      contract_start_date: new Date().toISOString().slice(0,10),
      contract_expiry_date: form.contractExpiryDate || null,
      government_schemes: allSchemes.length ? allSchemes : null,
    }).select('id').maybeSingle()
    if (instErr) { setResult({ error: instErr.message }); setSaving(false); return }

    const medsaId = `MED-${Date.now().toString(36).toUpperCase()}`
    const tempPassword = generateTempPassword()
    await supabase.from('staff_credentials').insert({
      institution_source: 'clinic_ops', institution_id: institution.id, medsa_id: medsaId,
      full_name: form.adminName.trim(), email: form.adminEmail.trim(), role: 'admin', department: 'All departments',
      onboarded_by: 'medsa-admin', status: 'active', verification_status: 'verified', mchk_declaration_agreed: false,
      must_change_password: true,
    })
    await supabase.rpc('set_staff_password', { p_medsa_id: medsaId, p_new_password: tempPassword })
    if (form.adminEmail.trim()) {
      fetch('/api/staff/send_onboarding_email', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ email: form.adminEmail.trim(), fullName: form.adminName.trim(), medsaId, tempPassword, includeCsvTemplate: true }),
      }).catch(()=>{})
    }

    setResult({ medsaId, tempPassword, verified: verification.overall_status==='verified' })
    setSaving(false)
    setCreating(false)
    setForm({ name:'', medicineType:'western', businessRegNumber:'', orphfCode:'', phone:'', address:'', adminName:'', adminEmail:'', contractExpiryDate:'', schemes:[], otherSchemes:[] })
    setOtherSchemeInput('')
    load()
  }

  async function handleRenew(clinic) {
    // Same gate as every contract-touching flow now, per your call: date
    // -> new signed contract -> name of signatory -> save.
    if (!renewDate) return
    if (!renewContractFile) { setRenewError('Upload the new signed contract before saving.'); return }
    if (!renewSignerName.trim()) { setRenewError('Enter the full name of who signed this renewal.'); return }
    const path = `clinic_requests/${clinic.id}-${Date.now()}-${renewContractFile.name}`
    const { error: upErr } = await supabase.storage.from('partner-contracts').upload(path, renewContractFile)
    if (upErr) { setRenewError(upErr.message); return }
    // Archive the period being replaced before overwriting it - see
    // "Contract history" below.
    if (clinic.contract_expiry_date || clinic.contract_file_path) {
      await supabase.from('contract_renewals').insert({
        partner_type: 'clinic', partner_id: clinic.id,
        file_path: clinic.contract_file_path, start_date: clinic.contract_start_date, end_date: clinic.contract_expiry_date,
        verified_by: clinic.contract_verified_by, verified_at: clinic.contract_verified_at,
      })
      // Real bug you caught: Contract history was cached forever once
      // opened once (loadHistory's own `if (historyEntries[clinic.id])
      // return`), so a renewal archived here never showed up if you'd
      // already looked at this clinic's history earlier in the session -
      // looked like renewing "doesn't add new contracts to the list."
      // Dropping the cached entry means the next open refetches instead
      // of reusing it.
      setHistoryEntries(prev => { const next = { ...prev }; delete next[clinic.id]; return next })
    }
    await supabase.from('institutions').update({
      contract_expiry_date: renewDate, contract_start_date: new Date().toISOString().slice(0,10),
      contract_file_path: path, contract_verified_by: renewSignerName.trim(), contract_verified_at: new Date().toISOString(),
    }).eq('id', clinic.id)
    setRenewingId(null)
    setRenewDate('')
    setRenewContractFile(null)
    setRenewSignerName('')
    setRenewError(null)
    load()
  }

  function daysUntil(dateStr) {
    if (!dateStr) return null
    return Math.ceil((new Date(dateStr) - new Date()) / (1000*60*60*24))
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Onboard a clinic on their behalf - same real flow as clinic-signup.jsx (real institution, real staff login, same BR/ORPHF check), for when it happens over a call instead of them using the link themselves. Onboarding here means a real contract, not self-serve - set a contract expiry date and this flags it for renewal as it approaches. No auto-email exists yet, so a flagged contract is your cue to send the new one yourself, tracked here once you do.</div>

      <ClinicVerificationRequestsSection/>

      {result&&!result.error&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ Clinic created{result.verified?' - registration matched a real registry':' - registration not matched, can be updated later'}</div>
        <div style={{fontSize:'12px',color:C.textSub}}>Medsa ID: <strong>{result.medsaId}</strong> · Temp password: <strong>{result.tempPassword}</strong></div>
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Relay these to the clinic directly - not shown again.</div>
      </div>}
      {result?.error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'16px'}}>{result.error}</div>}

      {signupResult&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'14px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:C.green,marginBottom:'6px'}}>✓ {signupResult.clinicName} approved</div>
        <div style={{fontSize:'12px',color:C.textSub}}>Medsa ID: <strong>{signupResult.medsaId}</strong> · Temp password: <strong>{signupResult.tempPassword}</strong></div>
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>Email it to {signupResult.adminEmail} yourself - no live email provider configured yet, not shown again here.</div>
      </div>}
      {signupError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'16px'}}>{signupError}</div>}

      {pendingSignups.length>0&&<div style={{marginBottom:'20px'}}>
        <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>Pending self-serve requests ({pendingSignups.length})</div>
        {pendingSignups.map(inst=>(
          <div key={inst.id} style={{background:C.cream,border:`0.5px solid ${C.amber}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{inst.name}</div>
            <div style={{fontSize:'12px',color:C.textSub}}>{inst.created_by_name} · {inst.created_by_email}</div>
            <div style={{fontSize:'12px',color:C.textSub}}>{inst.address||'No address on file'}{inst.phone?` · ${inst.phone}`:''}</div>
            <div style={{fontSize:'11px',marginTop:'4px',color:inst.verification_status==='verified'?C.green:C.amber}}>{verificationStatusLabel(inst.verification_status)}</div>
            {clinics.some(c=>c.id!==inst.id&&c.name.trim().toLowerCase()===inst.name.trim().toLowerCase())&&
              <div style={{fontSize:'11px',marginTop:'4px',color:C.amber}}>⚠ Another clinic already named "{inst.name}" exists - the sign-in screen can't tell them apart, so double check this isn't a duplicate before approving.</div>}
            {expandedSignupId===inst.id ? (
              <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.amber}`,paddingTop:'10px'}}>
                <input value={signupVerifiedBy} onChange={e=>setSignupVerifiedBy(e.target.value)} placeholder="Your name (confirming you checked the signed contract)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box',marginBottom:'6px'}}/>
                <label style={{display:'block',fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>Signed contract (required to approve)</label>
                <input type="file" onChange={e=>setSignupContractFile(e.target.files?.[0]||null)} style={{width:'100%',fontSize:'11px',marginBottom:'6px'}}/>
                {signupContractFile&&<div style={{fontSize:'11px',color:C.green,marginBottom:'6px'}}>{signupContractFile.name}</div>}
                <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
                  <div style={{flex:1}}>
                    <label style={{display:'block',fontSize:'10px',color:C.textMuted,marginBottom:'3px'}}>Contract start</label>
                    <input type="date" value={signupContractStart} onChange={e=>setSignupContractStart(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
                  </div>
                  <div style={{flex:1}}>
                    <label style={{display:'block',fontSize:'10px',color:C.textMuted,marginBottom:'3px'}}>Contract end</label>
                    <input type="date" value={signupContractEnd} onChange={e=>setSignupContractEnd(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
                  </div>
                </div>
                {signupError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{signupError}</div>}
                <div style={{display:'flex',gap:'8px'}}>
                  <button onClick={()=>handleApproveSignup(inst)} disabled={approvingSignupId===inst.id} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{approvingSignupId===inst.id?'Approving…':'Confirm approval'}</button>
                  <button onClick={()=>{setExpandedSignupId(null);setSignupError(null);setSignupContractFile(null);setSignupContractStart('');setSignupContractEnd('')}} style={{flex:1,padding:'8px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                </div>
              </div>
            ) : (
              <div style={{display:'flex',gap:'8px',marginTop:'10px'}}>
                <button onClick={()=>handleRejectSignup(inst)} disabled={approvingSignupId===inst.id} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Reject</button>
                <button onClick={()=>{setExpandedSignupId(inst.id);setSignupVerifiedBy('');setSignupError(null);setSignupContractFile(null);setSignupContractStart('');setSignupContractEnd('')}} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>Approve</button>
              </div>
            )}
          </div>
        ))}
      </div>}

      {!creating&&<button onClick={()=>setCreating(true)} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ Onboard a clinic</button>}

      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>New clinic</div>
        {[['name','Clinic name'],['businessRegNumber','Business Registration Number'],['orphfCode','ORPHF licence/exemption code'],['phone','Clinic phone'],['address','Clinic address'],['adminName','Practice manager full name'],['adminEmail','Practice manager email']].map(([field,ph]) => (
          <input key={field} value={form[field]} onChange={e=>{setForm(f=>({...f,[field]:e.target.value})); if (field==='name') setDupNameWarning(null)}} placeholder={ph}
            style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        ))}
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Contract expiry date</div>
        <input type="date" value={form.contractExpiryDate} onChange={e=>setForm(f=>({...f,contractExpiryDate:e.target.value}))}
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Government schemes participated in (self-declared, optional)</div>
        <div style={{marginBottom:'6px'}}>
          {GOVERNMENT_SCHEMES.map(([key,label])=>(
            <label key={key} style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'13px',color:C.textSub,marginBottom:'6px',cursor:'pointer'}}>
              <input type="checkbox" checked={form.schemes.includes(key)} onChange={e=>setForm(f=>({...f,schemes:e.target.checked?[...f.schemes,key]:f.schemes.filter(x=>x!==key)}))}/>
              {label}
            </label>
          ))}
        </div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={otherSchemeInput} onChange={e=>setOtherSchemeInput(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addOtherScheme()}}} placeholder="Other scheme not listed above (optional)"
            style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          <button type="button" onClick={addOtherScheme} disabled={!otherSchemeInput.trim()} style={{padding:'0 16px',border:`0.5px solid ${C.border}`,borderRadius:'8px',background:otherSchemeInput.trim()?C.green:C.card,color:otherSchemeInput.trim()?'#fff':C.textMuted,fontSize:'13px',fontWeight:600,cursor:otherSchemeInput.trim()?'pointer':'default'}}>+ Add</button>
        </div>
        {form.otherSchemes.length>0 && (
          <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'8px'}}>
            {form.otherSchemes.map(s=>(
              <span key={s} style={{fontSize:'11px',padding:'4px 10px',borderRadius:'20px',background:C.greenLight,color:C.green,fontWeight:600,display:'flex',alignItems:'center',gap:'6px'}}>
                {s}
                <span onClick={()=>setForm(f=>({...f,otherSchemes:f.otherSchemes.filter(x=>x!==s)}))} style={{cursor:'pointer',fontWeight:700}}>&times;</span>
              </span>
            ))}
          </div>
        )}
        <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'10px',lineHeight:1.4}}>Search tag only, shown to patients browsing - Medsa doesn't process the billing or subsidy for any of these yet. Nothing checks that a clinic is actually enrolled in whatever it ticks (or adds under "Other") - purely self-declared until real per-scheme verification exists.</div>
        {dupNameWarning&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'12px',color:C.amber,lineHeight:1.5}}>⚠ A clinic named "{dupNameWarning}" already exists. The sign-in screen can't tell two same-named clinics apart, so whoever logs in might land on the wrong one. Only continue if this is genuinely a second, different clinic.</div>}
        {!isValidEmail(form.adminEmail)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real email address.</div>}
        {!isValidPhone(form.phone)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real phone number.</div>}
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>{setCreating(false);setDupNameWarning(null)}} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={()=>handleSubmit(!!dupNameWarning)} disabled={saving||!form.name.trim()||!form.adminName.trim()||!form.adminEmail.trim()||!isValidEmail(form.adminEmail)||!isValidPhone(form.phone)} style={{flex:1,padding:'10px',background:dupNameWarning?C.amber:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?(verifying?'Verifying…':'Creating…'):dupNameWarning?'Yes, create anyway':'Onboard'}</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&clinics.filter(c => c.onboarding_status !== 'pending_review').map(c => {
        const daysLeft = daysUntil(c.contract_expiry_date)
        // Per your call Dec 31: 6 months' notice, not 30 days - a real
        // signed-contract renewal needs much more lead time than a quick
        // digital click ever would.
        const expiringSoon = daysLeft!=null && daysLeft<=180
        return (
          <div key={c.id} style={{background:C.cream,border:`0.5px solid ${expiringSoon?C.amber:C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{c.name}</div>
            <div style={{fontSize:'12px',color:C.textSub}}>{c.address||'No address on file'}{c.phone?` · ${c.phone}`:''}</div>
            <div style={{fontSize:'11px',marginTop:'4px',color:c.verification_status==='verified'?C.green:C.amber}}>{verificationStatusLabel(c.verification_status)}</div>
            {c.contract_expiry_date
              ? <div style={{fontSize:'11px',marginTop:'2px',color:expiringSoon?C.amber:C.textMuted,fontWeight:expiringSoon?600:400}}>{expiringSoon?`⚠ Contract expires in ${daysLeft} day${daysLeft===1?'':'s'} - send a new one`:`Contract until ${c.contract_expiry_date}`}</div>
              : <div style={{fontSize:'11px',marginTop:'2px',color:C.amber}}>⚠ No contract expiry on file</div>}
            {c.contract_file_path&&<div style={{fontSize:'11px',marginTop:'2px'}}>
              <span onClick={()=>viewClinicContract(c.contract_file_path)} style={{color:C.green,cursor:'pointer'}}>View signed contract</span>
              {c.contract_verified_by&&<span style={{color:C.textMuted}}> · verified by {c.contract_verified_by}</span>}
            </div>}
            {renewingId===c.id
              ? <div style={{marginTop:'8px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
                  <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>New expiry date, the new signed contract itself, and who signed it - all three, every renewal.</div>
                  <input type="date" value={renewDate} onChange={e=>setRenewDate(e.target.value)} style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
                  <label style={{display:'block',width:'100%',padding:'8px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'11px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box',marginBottom:'6px'}}>
                    {renewContractFile?.name || 'Upload new signed contract (required)'}
                    <input type="file" accept="image/*,.pdf" style={{display:'none'}} onChange={e=>setRenewContractFile(e.target.files?.[0]||null)}/>
                  </label>
                  <input value={renewSignerName} onChange={e=>setRenewSignerName(e.target.value)} placeholder="Full name of signatory" style={{width:'100%',padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'6px',boxSizing:'border-box'}}/>
                  {renewError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{renewError}</div>}
                  <div style={{display:'flex',gap:'6px'}}>
                    <button onClick={()=>{setRenewingId(null);setRenewDate('');setRenewContractFile(null);setRenewSignerName('');setRenewError(null)}} style={{padding:'8px 12px',background:'transparent',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Cancel</button>
                    <button onClick={()=>handleRenew(c)} disabled={!renewDate||!renewContractFile||!renewSignerName.trim()} style={{flex:1,padding:'8px 12px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Save</button>
                  </div>
                </div>
              : <button onClick={()=>{setRenewingId(c.id);setRenewDate(c.contract_expiry_date||'')}} style={{width:'100%',marginTop:'8px',padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Set / renew contract date, or upload a contract</button>}
            <div style={{display:'flex',gap:'6px',marginTop:'8px'}}>
              <button onClick={()=>handleToggleStaff(c.id)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{expandedStaffId===c.id?'Hide staff':'View staff'}</button>
              <button onClick={()=>openAddStaff(c.id)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{addStaffId===c.id?'Cancel add':'+ Add staff'}</button>
            </div>
            <button onClick={()=>loadHistory(c)} style={{marginTop:'6px',padding:'4px 10px',fontSize:'11px',fontWeight:600,border:`0.5px solid ${C.border}`,borderRadius:'6px',cursor:'pointer',background:C.card,color:C.textSub}}>
              {historyOpenId===c.id?'▾':'▸'} Contract history
            </button>
            {historyOpenId===c.id&&<div style={{marginTop:'6px',background:C.beige,borderRadius:'8px',padding:'10px 12px'}}>
              {!historyEntries[c.id]&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading…</div>}
              {historyEntries[c.id]&&historyEntries[c.id].length===0&&<div style={{fontSize:'11px',color:C.textMuted}}>No past contracts on file yet.</div>}
              {(historyEntries[c.id]||[]).map(h=>(
                <div key={h.id} style={{fontSize:'11px',color:C.textSub,padding:'6px 0',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                  <span>{h.start_date||'?'} – {h.end_date||'?'}{h.verified_by?` · verified by ${h.verified_by}`:''}</span>
                  {h.file_path&&<span onClick={()=>viewClinicContract(h.file_path)} style={{color:C.accent||'#2f5dd6',cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>View</span>}
                </div>
              ))}
            </div>}
            {addStaffId===c.id&&<div style={{marginTop:'8px',background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'12px'}}>
              <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px',lineHeight:1.4}}>Backup path only - normally the clinic's own practice manager onboards their staff. Use this when they can't (locked out, CSV import failing, etc). Same temp-password-and-email mechanism as their own onboarding.</div>
              <input value={addStaffForm.fullName} onChange={e=>setAddStaffForm(s=>({...s,fullName:e.target.value}))} placeholder="Full name" style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
              <input value={addStaffForm.email} onChange={e=>setAddStaffForm(s=>({...s,email:e.target.value}))} placeholder="Email" style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
              <select value={addStaffForm.role} onChange={e=>setAddStaffForm(s=>({...s,role:e.target.value}))} style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px'}}>
                <option value="doctor">Doctor</option>
                <option value="clinic_assistant">Clinic assistant</option>
                <option value="admin">Admin / practice manager</option>
              </select>
              {addStaffForm.role==='clinic_assistant'&&<label style={{display:'flex',alignItems:'center',gap:'6px',fontSize:'11px',color:C.textSub,marginBottom:'6px',cursor:'pointer'}}>
                <input type="checkbox" checked={addStaffForm.isNurse} onChange={e=>setAddStaffForm(s=>({...s,isNurse:e.target.checked}))}/> Is a nurse (needs e-PC)
              </label>}
              <input value={addStaffForm.department} onChange={e=>setAddStaffForm(s=>({...s,department:e.target.value}))} placeholder="Department" style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
              {addStaffForm.role==='doctor'&&<input type="date" value={addStaffForm.dob} onChange={e=>setAddStaffForm(s=>({...s,dob:e.target.value}))} style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>}
              {(addStaffForm.role==='doctor'||addStaffForm.isNurse)&&<>
                <input value={addStaffForm.epcLink} onChange={e=>setAddStaffForm(s=>({...s,epcLink:e.target.value}))} placeholder="e-PC link (https://...)" style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
                <input value={addStaffForm.hkid} onChange={e=>setAddStaffForm(s=>({...s,hkid:e.target.value}))} placeholder="HKID" style={{width:'100%',padding:'8px',fontSize:'12px',marginBottom:'6px',boxSizing:'border-box'}}/>
              </>}
              {addStaffError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>{addStaffError}</div>}
              {addStaffResult&&<div style={{fontSize:'11px',color:C.green,marginBottom:'6px',lineHeight:1.5}}>{addStaffResult.name} onboarded. Temp password - ClinicOps: <b>{addStaffResult.tempPassword}</b>{addStaffResult.scanTempPassword?<> · medical-scan: <b>{addStaffResult.scanTempPassword}</b></>:null}. Also emailed where possible.</div>}
              <button onClick={()=>handleAdminAddStaff(c.id)} disabled={addingStaff} style={{width:'100%',padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{addingStaff?'Adding…':'Add staff member'}</button>
            </div>}
            {expandedStaffId===c.id&&<div style={{marginTop:'8px'}}>
              {loadingStaffId===c.id&&<div style={{fontSize:'12px',color:C.textMuted,padding:'6px 0'}}>Loading…</div>}
              {staffByClinic[c.id]&&staffByClinic[c.id].length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'6px 0'}}>No active staff on file.</div>}
              {staffByClinic[c.id]&&staffByClinic[c.id].map(s=>(
                <div key={s.id} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 0',borderTop:`0.5px solid ${C.border}`}}>
                  <div>
                    <div style={{fontSize:'12px',fontWeight:600}}>{s.full_name} <span style={{fontWeight:400,color:C.textMuted}}>({s.role}{s.department?` · ${s.department}`:''})</span></div>
                    <div style={{fontSize:'10px',color:C.textMuted}}>{s.medsa_id}{s.email?` · ${s.email}`:''}</div>
                  </div>
                  <button onClick={()=>handleAdminOffboardStaff(s,c.id)} style={{padding:'5px 10px',background:C.redLight,color:C.red,border:'none',borderRadius:'6px',fontSize:'11px',cursor:'pointer',flexShrink:0}}>Offboard</button>
                </div>
              ))}
            </div>}
          </div>
        )
      })}
    </div>
  )
}

// Same upload-or-URL choice used on the public sponsor-submit.jsx form -
// duplicated here rather than shared since one's a page and one's a tab.
function AdminImagePicker({ label, value, onChange, bucket='carousel-images' }) {
  const [mode, setMode] = useState('url')
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  // Same real report as sponsor-submit.jsx's ImagePicker: a pasted page
  // link (Pinterest pin, search result, social post) instead of a direct
  // image file never renders in an <img> tag - flag it directly here too.
  const [loadFailed, setLoadFailed] = useState(false)
  const looksLikeAPageNotAnImage = /pinterest\.[a-z.]+\/pin\//i.test(value||'') || /\/(search|photos|watch|status)[/?]/i.test(value||'')

  async function handleFile(file) {
    setUploading(true)
    setUploadError(null)
    const path = `admin/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from(bucket).upload(path, file)
    if (error) { setUploadError(error.message); setUploading(false); return }
    const { data } = supabase.storage.from(bucket).getPublicUrl(path)
    onChange(data.publicUrl)
    setUploading(false)
  }

  return (
    <div style={{marginBottom:'10px'}}>
      {label&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>{label}</div>}
      <div style={{display:'flex',gap:'6px',marginBottom:'6px'}}>
        {[['url','Paste a URL'],['upload','Upload a file']].map(([k,l])=>(
          <div key={k} onClick={()=>setMode(k)} style={{flex:1,padding:'6px',borderRadius:'6px',textAlign:'center',fontSize:'11px',cursor:'pointer',background:mode===k?C.green:C.card,color:mode===k?'#fff':C.textSub}}>{l}</div>
        ))}
      </div>
      {mode==='url'&&<input value={value||''} onChange={e=>{onChange(e.target.value);setLoadFailed(false)}} placeholder="https://…" style={{width:'100%',padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}
      {mode==='upload'&&<label style={{display:'block',width:'100%',padding:'10px',border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',color:C.textSub,textAlign:'center',cursor:'pointer',boxSizing:'border-box'}}>
        {uploading?'Uploading…':(value?'Uploaded ✓ - tap to replace':'Tap to upload (JPG/PNG)')}
        <input type="file" accept="image/*" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleFile(e.target.files[0])}/>
      </label>}
      {uploadError&&<div style={{fontSize:'11px',color:C.red,marginTop:'6px'}}>Upload failed: {uploadError}</div>}
      {value&&(loadFailed||looksLikeAPageNotAnImage)&&<div style={{fontSize:'11px',color:C.red,marginTop:'6px',lineHeight:1.5}}>This looks like a link to a <b>page</b> (Pinterest pin, search result, social post), not the image file itself - right-click the actual photo and &ldquo;Copy image address&rdquo; instead (often a different domain, e.g. i.pinimg.com not pinterest.com), or upload a file.</div>}
      {value&&<img src={value} alt="" onLoad={()=>setLoadFailed(false)} onError={()=>setLoadFailed(true)} style={{width:'100%',maxHeight:100,objectFit:'cover',borderRadius:'8px',marginTop:'6px',background:C.beige}}/>}
    </div>
  )
}

// Real preview of how a submission will actually render on the patient
// home screen - same markup as PatientApp.jsx's own carousel card. Used
// both for a pending submission here (so you're approving what it'll
// really look like, not just raw fields) and reused as-is on the
// sponsor's own /sponsor-pay page.
// Real gap found live-testing: this only ever showed the compact home-
// screen card - the admin reviewing/approving a submission never actually
// saw the full article (body paragraphs/images, CTA) before posting it
// live. Expandable now into the same full view a patient would open,
// reusing PatientApp.jsx's CarouselArticleView markup.
function CarouselPreviewCard({ sub }) {
  const [expanded, setExpanded] = useState(false)
  const blocks = sub.content_blocks || []
  return (
    <div style={{borderRadius:'14px',overflow:'hidden',background:C.beige,border:`0.5px solid ${C.border}`,maxWidth:expanded?420:280,marginBottom:'10px'}}>
      {sub.image_url&&<img src={sub.image_url} alt="" style={{width:'100%',height:expanded?180:110,objectFit:'cover',display:'block'}}/>}
      <div style={{padding:'12px 14px'}}>
        <span style={{fontSize:'9px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.5px',color:sub.item_type==='ad'?C.amber:C.green}}>{sub.item_type==='ad'?(sub.sponsor_name?`Sponsored · ${sub.sponsor_name}`:'Sponsored'):'Newsletter'}</span>
        <div style={{fontSize:expanded?'17px':'13px',fontWeight:600,marginTop:'4px',marginBottom:'2px'}}>{sub.title}</div>
        {sub.subtitle&&<div style={{fontSize:expanded?'12px':'11px',color:C.textSub,lineHeight:1.4,marginBottom:expanded?'12px':0}}>{sub.subtitle}</div>}
        {expanded&&<>
          {blocks.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'10px'}}>No further content added.</div>}
          {blocks.map((blk,i)=>blk.type==='image'
            ? <img key={i} src={blk.url} alt="" style={{width:'100%',borderRadius:'8px',margin:'10px 0',display:'block'}}/>
            : <p key={i} style={{fontSize:'13px',color:C.text,lineHeight:1.7,margin:'0 0 10px'}}>{blk.text}</p>)}
          {sub.link_url&&<a href={sub.link_url} target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()} style={{display:'block',textAlign:'center',padding:'10px',background:C.green,color:'#fff',borderRadius:'8px',fontSize:'12px',fontWeight:600,marginTop:'6px',textDecoration:'none'}}>{sub.cta_label||'Learn more'} ↗</a>}
        </>}
        <div onClick={()=>setExpanded(e=>!e)} style={{fontSize:'11px',color:C.blue,cursor:'pointer',marginTop:expanded?'12px':'8px',fontWeight:600}}>{expanded?'▲ Collapse':'▼ View full card'}</div>
      </div>
    </div>
  )
}

function CarouselTab() {
  const [items, setItems] = useState([])
  const [submissions, setSubmissions] = useState([])
  const [awaitingPayment, setAwaitingPayment] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ item_type:'ad', title:'', subtitle:'', image_url:'', sponsor_name:'', link_url:'', location:'HK', ends_at:'' })
  // Real call: "the add a card myself should have the same format as the
  // ad - why can't I add image in between paragraphs?" - this used to be
  // one plain textarea (home_carousel_items.content, a legacy string
  // field), while every sponsor-submitted card already used the real
  // block editor (content_blocks - paragraphs and images, in any order).
  // Same editor here now, writing the same column, so this path and the
  // sponsor path produce identical cards.
  const [formBlocks, setFormBlocks] = useState([{ type:'paragraph', text:'' }])
  // Real call: "the add a card myself should have a review too" - this
  // used to go straight from the form to a live insert with no way to
  // see how it would actually look first, unlike every sponsor
  // submission which already gets a real draft preview before anything
  // is saved. Reuses CarouselPreviewCard (the same expandable preview
  // the submissions-review list already uses) so this is the exact same
  // rendering, not a second guess at it.
  const [formStage, setFormStage] = useState('edit') // edit | preview
  function addFormBlock(type) { setFormBlocks(b => [...b, type==='paragraph' ? { type:'paragraph', text:'' } : { type:'image', url:'' }]) }
  function updateFormBlock(i, field, value) { setFormBlocks(b => b.map((blk,idx) => idx===i ? {...blk,[field]:value} : blk)) }
  function removeFormBlock(i) { setFormBlocks(b => b.filter((_,idx)=>idx!==i)) }
  const [approving, setApproving] = useState(null)
  // Redesigned twice now, per your calls: "price menu should be one for
  // all not quote by quote" (set ONCE here, globally, not re-typed every
  // time a submission is approved - approving just snapshots whatever
  // this menu currently holds, see approve_for_payment.js), and "can it
  // just be month-wise like 1/3/6 month and a year? why would anyone
  // calculate the days?" - durations are now exactly these four fixed
  // calendar-month options (lib/adPricingMenu.js), never a typed-in day
  // count. A blank price just means that duration isn't offered.
  const [pricingMenu, setPricingMenu] = useState([])
  const [menuPrices, setMenuPrices] = useState({}) // months -> price string
  const [savingMenu, setSavingMenu] = useState(false)

  function syncMenuPricesFrom(menu) {
    const next = {}
    for (const m of AD_PRICING_MONTH_OPTIONS) {
      const row = menu.find(o=>o.months===m)
      next[m] = row ? String(row.price_hkd) : ''
    }
    setMenuPrices(next)
  }
  const [approvingForPaymentId, setApprovingForPaymentId] = useState(null)
  const [approveResults, setApproveResults] = useState({}) // submissionId -> {payLink, emailSent, ...} | {error}

  async function saveMenu() {
    setSavingMenu(true)
    await supabase.from('carousel_ad_pricing_options').delete().neq('id','00000000-0000-0000-0000-000000000000')
    const rows = AD_PRICING_MONTH_OPTIONS.filter(m=>menuPrices[m]).map(m=>({months:m,price_hkd:parseFloat(menuPrices[m])}))
    if (rows.length>0) {
      await supabase.from('carousel_ad_pricing_options').insert(rows)
    }
    setSavingMenu(false)
    load()
  }

  async function load() {
    setLoading(true)
    const [{data:i},{data:s},{data:awp},{data:menu}] = await Promise.all([
      supabase.from('home_carousel_items').select('*').order('display_order'),
      supabase.from('home_carousel_submissions').select('*').eq('status','pending').order('submitted_at',{ascending:false}),
      supabase.from('home_carousel_submissions').select('*').eq('status','approved_awaiting_payment').order('reviewed_at',{ascending:false}),
      supabase.from('carousel_ad_pricing_options').select('*').order('months'),
    ])
    setItems(i||[])
    setSubmissions(s||[])
    setAwaitingPayment(awp||[])
    setPricingMenu(menu||[])
    syncMenuPricesFrom(menu||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function handleSubmit() {
    if (!form.title.trim()) return
    const cleanBlocks = formBlocks.filter(b => (b.type==='paragraph' && b.text.trim()) || (b.type==='image' && b.url.trim()))
    if (!form.link_url.trim() && cleanBlocks.length===0) return
    setSaving(true)
    // Real bug found live-testing: this used to take whatever was typed
    // into a free-text "Display order" field, defaulting to 0 - every
    // card made here without someone remembering to change it collided
    // with whatever else was already at 0. Auto-computed the same way
    // handleApprove already does for a sponsor-approved card, so a new
    // card always lands at the end instead of silently colliding.
    const maxOrder = items.reduce((m,i)=>Math.max(m,i.display_order||0), 0)
    await supabase.from('home_carousel_items').insert({
      item_type: form.item_type, title: form.title.trim(), subtitle: form.subtitle.trim()||null,
      image_url: form.image_url.trim()||null, sponsor_name: form.sponsor_name.trim()||null,
      link_url: form.link_url.trim()||null, content_blocks: cleanBlocks.length>0 ? cleanBlocks : null,
      display_order: maxOrder+1, active: true, location: form.location.trim()||'HK',
      // Real gap found live-testing: ends_at is a real column
      // (components/patient/PatientApp.jsx's own carousel query already
      // filters by it) but this form never had a field for it, so every
      // card created here got ends_at=null and just ran forever
      // regardless of intent - there was no way to actually test expiry.
      ends_at: form.ends_at ? new Date(`${form.ends_at}T23:59:59`).toISOString() : null,
    })
    setSaving(false)
    setCreating(false)
    setFormStage('edit')
    setForm({ item_type:'ad', title:'', subtitle:'', image_url:'', sponsor_name:'', link_url:'', location:'HK', ends_at:'' })
    setFormBlocks([{ type:'paragraph', text:'' }])
    load()
  }

  async function toggleActive(item) {
    await supabase.from('home_carousel_items').update({ active: !item.active }).eq('id', item.id)
    load()
  }

  async function handleDelete(item) {
    await supabase.from('home_carousel_items').delete().eq('id', item.id)
    load()
  }

  // Real gap: display_order was only ever SET at creation (a sponsor's
  // approval, or this tab's own "+ Add card yourself" form) - nothing let
  // you change it on a card already live, so "the order isn't working" was
  // right: there was no way to reorder at all once a card existed. Swaps
  // this card's display_order with its neighbor's rather than offering a
  // free-text number to edit, since two cards landing on the same number
  // would make "lower shows first" ambiguous.
  async function moveItem(item, direction) {
    const idx = items.findIndex(i => i.id === item.id)
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1
    if (swapIdx < 0 || swapIdx >= items.length) return
    const other = items[swapIdx]
    await Promise.all([
      supabase.from('home_carousel_items').update({ display_order: other.display_order }).eq('id', item.id),
      supabase.from('home_carousel_items').update({ display_order: item.display_order }).eq('id', other.id),
    ])
    load()
  }

  async function handleApprove(sub) {
    setApproving(sub.id)
    const maxOrder = items.reduce((m,i)=>Math.max(m,i.display_order||0), 0)
    await supabase.from('home_carousel_items').insert({
      item_type: sub.item_type, title: sub.title, subtitle: sub.subtitle,
      image_url: sub.image_url, sponsor_name: sub.sponsor_name,
      link_url: sub.link_url, cta_label: sub.cta_label, content_blocks: sub.content_blocks,
      display_order: maxOrder+1, active: true, location: sub.location||'HK',
    })
    await supabase.from('home_carousel_submissions').update({ status:'approved', reviewed_at:new Date().toISOString() }).eq('id', sub.id)
    setApproving(null)
    load()
  }

  async function handleReject(sub) {
    await supabase.from('home_carousel_submissions').update({ status:'rejected', reviewed_at:new Date().toISOString() }).eq('id', sub.id)
    load()
  }

  // Medsa still reviews content first (this is a health app - a bad ad
  // going live unreviewed is a real risk, unlike Sponsored Listings which
  // only reorders an already-vetted plan). The duration/price menu is the
  // global `pricingMenu` above, not typed in here - this just snapshots
  // it onto the submission and emails the sponsor where to go next;
  // nothing is charged here, and nothing goes live until they've paid for
  // real (/api/sponsor/create_scheduled_checkout.js + the webhook/verify-
  // on-return fallback).
  async function handleApproveForPayment(sub) {
    if (pricingMenu.length===0) return
    setApprovingForPaymentId(sub.id)
    const res = await fetch('/api/sponsor/approve_for_payment', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ submissionId: sub.id }),
    })
    const data = await res.json()
    setApproveResults(prev => ({...prev, [sub.id]: data}))
    setApprovingForPaymentId(null)
    load()
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Ads and newsletter cards shown on the patient home screen. Newsletter articles are Medsa's own editorial content - write those yourself below with &ldquo;+ Add card yourself&rdquo;, they post free immediately, no review step. Sponsored ads are the real revenue and the only thing <strong>medsa.health/sponsor-submit</strong> ever creates - nothing from that public form goes live until you review it below, and it only ever goes live through payment: the sponsor picks one of the options below plus a start date and pays, scheduled to go live/expire on exactly those dates.</div>

      <div style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'20px'}}>
        <div style={{fontSize:'13px',fontWeight:600,marginBottom:'8px'}}>Ad pricing menu</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>One menu for every ad, not set per submission - every &ldquo;Approve for payment&rdquo; below offers exactly this. Fixed calendar-length durations, no day counting - leave a price blank to not offer that length.</div>
        <div style={{display:'flex',gap:'6px',marginBottom:'8px',flexWrap:'wrap'}}>
          {AD_PRICING_MONTH_OPTIONS.map(m=>(
            <div key={m} style={{flex:'1 1 100px'}}>
              <div style={{fontSize:'11px',color:C.textSub,marginBottom:'3px'}}>{monthsLabel(m)}</div>
              <input type="number" step="0.01" value={menuPrices[m]||''} onChange={e=>setMenuPrices(prev=>({...prev,[m]:e.target.value}))} placeholder="HK$ (blank = not offered)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'7px 8px',fontSize:'12px',boxSizing:'border-box'}}/>
            </div>
          ))}
        </div>
        <button onClick={saveMenu} disabled={savingMenu} style={{width:'100%',padding:'7px 12px',background:C.navy,color:'#fff',border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>{savingMenu?'Saving…':'Save menu'}</button>
        {pricingMenu.length===0&&<div style={{fontSize:'11px',color:C.amber,marginTop:'8px'}}>No options set yet - sponsored ads can&rsquo;t be approved for payment until at least one duration has a price.</div>}
      </div>

      {submissions.length>0&&<>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'10px'}}>Pending submissions ({submissions.length})</div>
        {submissions.map(sub=>(
          <div key={sub.id} style={{background:C.cream,border:`0.5px solid ${C.amber}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>How it'll actually look - tap to see the full card, not just the home-screen preview:</div>
            <CarouselPreviewCard sub={sub}/>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>{sub.item_type} · from {sub.sponsor_name} ({sub.sponsor_contact_email})</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{(sub.content_blocks||[]).length} content block{(sub.content_blocks||[]).length===1?'':'s'}{sub.link_url?' · has a CTA link':''}</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
              <button onClick={()=>handleReject(sub)} style={{flex:1,padding:'8px',background:C.redLight,color:C.red,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Reject</button>
              {/* Real question raised live-testing: why post an AD for free
                  at all - that undercuts the entire paid-placement model.
                  Free posting is for Medsa's own editorial content
                  (newsletter type) only now; a sponsored ad only ever goes
                  live through the payment menu below. */}
              {sub.item_type!=='ad'&&<button onClick={()=>handleApprove(sub)} disabled={approving===sub.id} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{approving===sub.id?'Posting…':'Approve & post free'}</button>}
            </div>
            <div style={{background:C.card,borderRadius:'8px',padding:'10px'}}>
              <div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{pricingMenu.length>0
                ? <>Approving will offer: {pricingMenu.map(o=>`${monthsLabel(o.months)} (HK$${Number(o.price_hkd).toLocaleString()})`).join(', ')} - edit the menu above if this isn&rsquo;t right.</>
                : <>No ad pricing menu set yet - add one above first.</>}</div>
              <button onClick={()=>handleApproveForPayment(sub)} disabled={approvingForPaymentId===sub.id||pricingMenu.length===0} style={{width:'100%',padding:'7px 12px',background:C.navy,color:'#fff',border:'none',borderRadius:'6px',fontSize:'12px',cursor:'pointer'}}>{approvingForPaymentId===sub.id?'Approving…':'Approve for payment'}</button>
              {approveResults[sub.id]?.status==='ERROR'&&<div style={{fontSize:'11px',color:C.red,marginTop:'6px'}}>{approveResults[sub.id].message}</div>}
              {approveResults[sub.id]?.status==='OK'&&<div style={{fontSize:'11px',color:C.green,marginTop:'6px'}}>
                Approved. Scheduling link {approveResults[sub.id].emailSent?'emailed to the sponsor':'created (email not sent - ' + approveResults[sub.id].emailReason + ')'}: <a href={approveResults[sub.id].payLink} target="_blank" rel="noreferrer">{approveResults[sub.id].payLink}</a>
              </div>}
            </div>
          </div>
        ))}
      </>}

      {awaitingPayment.length>0&&<>
        <div style={{fontSize:'15px',fontWeight:600,margin:'20px 0 10px'}}>Awaiting sponsor payment ({awaitingPayment.length})</div>
        {awaitingPayment.map(sub=>(
          <div key={sub.id} style={{background:C.navyLight,border:`0.5px solid ${C.navy}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{sub.title}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>{sub.sponsor_name} - options offered: {(sub.pricing_options||[]).map(o=>`${o.label} (HK$${o.priceHkd})`).join(', ')||'none set'}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'6px'}}>{sub.chosen_option_label?`Picked: ${sub.chosen_option_label}${sub.starts_at?`, starting ${sub.starts_at}`:''}`:'Hasn\'t picked an option/start date yet'}</div>
            <div style={{fontSize:'11px',color:C.textMuted}}>Scheduling link (resend manually if needed): <a href={`/sponsor-pay?id=${sub.id}`} target="_blank" rel="noreferrer">{`${typeof window!=='undefined'?window.location.origin:''}/sponsor-pay?id=${sub.id}`}</a></div>
          </div>
        ))}
      </>}

      <div style={{fontSize:'15px',fontWeight:600,margin:'20px 0 10px'}}>Live cards</div>
      {!creating&&<button onClick={()=>setCreating(true)} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ Add card yourself</button>}

      {creating&&formStage==='preview'&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'4px'}}>Preview</div>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'12px'}}>This is exactly how it'll look once added - tap to see the full card, not just the home-screen preview. Nothing's saved yet.</div>
        <CarouselPreviewCard sub={{
          item_type: form.item_type, title: form.title, subtitle: form.subtitle,
          image_url: form.image_url, sponsor_name: form.sponsor_name, link_url: form.link_url,
          content_blocks: formBlocks.filter(b=>(b.type==='paragraph'&&b.text.trim())||(b.type==='image'&&b.url.trim())),
        }}/>
        <div style={{display:'flex',gap:'8px',marginTop:'14px'}}>
          <button onClick={()=>setFormStage('edit')} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>← Edit</button>
          <button onClick={handleSubmit} disabled={saving} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Add card'}</button>
        </div>
      </div>}

      {creating&&formStage==='edit'&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>New card</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          {['ad','newsletter'].map(t=>(
            <div key={t} onClick={()=>setForm(f=>({...f,item_type:t}))} style={{flex:1,padding:'8px',borderRadius:'8px',textAlign:'center',fontSize:'12px',fontWeight:500,cursor:'pointer',background:form.item_type===t?C.green:C.card,color:form.item_type===t?'#fff':C.text,textTransform:'capitalize'}}>{t}</div>
          ))}
        </div>
        {/* Reverted back to a fixed HK/Global picker, per your call -
            letting this be free text would have been a real footgun, not
            a feature: the patient-side query that actually loads these
            (PatientApp.jsx's loadCarousel) is itself hardcoded to
            .in('location', ['HK','Global']) - there's no patient-location
            concept anywhere yet, every patient is treated as HK. Typing
            any third value here would silently make that card invisible
            to every patient, no error shown anywhere. Pinned until Medsa
            actually expands abroad and that query (plus a real patient-
            location field) gets built for real - then this becomes free
            text again, backed by something that actually reads it. */}
        <div style={{display:'flex',gap:'8px',alignItems:'center',marginBottom:'8px'}}>
          <label style={{fontSize:'11px',color:C.textMuted}}>Location - 'Global' shows everywhere</label>
          <select value={form.location} onChange={e=>setForm(f=>({...f,location:e.target.value}))} style={{padding:'6px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}>
            <option value="HK">HK</option>
            <option value="Global">Global</option>
          </select>
        </div>
        <div style={{display:'flex',gap:'8px',alignItems:'center',marginBottom:'10px'}}>
          <label style={{fontSize:'11px',color:C.textMuted}}>Expires on (optional - leave blank to run until you deactivate it)</label>
          <input type="date" value={form.ends_at} onChange={e=>setForm(f=>({...f,ends_at:e.target.value}))} style={{padding:'6px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        </div>
        {[['title','Title'],['subtitle','Subtitle'],['sponsor_name','Sponsor / brand name (optional)']].map(([field,ph]) => (
          <input key={field} value={form[field]} onChange={e=>setForm(f=>({...f,[field]:e.target.value}))} placeholder={ph}
            style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        ))}
        <AdminImagePicker label="Image" value={form.image_url} onChange={v=>setForm(f=>({...f,image_url:v}))}/>
        <input value={form.link_url} onChange={e=>setForm(f=>({...f,link_url:e.target.value}))} placeholder="External link (opens outside the app)"
          style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        {/* Display order is no longer typed here - it always lands at the
            end (handleSubmit computes maxOrder+1), same as a sponsor
            approval. Reorder it afterward with the ↑/↓ buttons below. */}
        <div style={{fontSize:'11px',color:C.textSub,margin:'4px 0 8px'}}>In-app content (for a newsletter article - leave blank if using an external link instead) - add paragraphs and images in whatever order they should appear, same as a sponsor's own submission</div>
        {formBlocks.map((blk,i) => (
          <div key={i} style={{background:C.beige,borderRadius:'8px',padding:'10px',marginBottom:'8px'}}>
            {blk.type==='paragraph'
              ? <textarea value={blk.text} onChange={e=>updateFormBlock(i,'text',e.target.value)} rows={3} placeholder="Paragraph text" style={{width:'100%',padding:'8px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'6px',fontFamily:'inherit',resize:'vertical'}}/>
              : <AdminImagePicker label="" value={blk.url} onChange={v=>updateFormBlock(i,'url',v)}/>}
            <div onClick={()=>removeFormBlock(i)} style={{fontSize:'11px',color:C.red,cursor:'pointer',marginTop:'6px'}}>Remove this block</div>
          </div>
        ))}
        <div style={{display:'flex',gap:'8px',marginBottom:'14px'}}>
          <button onClick={()=>addFormBlock('paragraph')} style={{flex:1,padding:'8px',background:C.card,border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add paragraph</button>
          <button onClick={()=>addFormBlock('image')} style={{flex:1,padding:'8px',background:C.card,border:`1px dashed ${C.border}`,borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ Add image</button>
        </div>
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>{setCreating(false);setFormBlocks([{type:'paragraph',text:''}])}} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={()=>setFormStage('preview')} disabled={!form.title.trim()||(!form.link_url.trim()&&!formBlocks.some(b=>(b.type==='paragraph'&&b.text.trim())||(b.type==='image'&&b.url.trim())))} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>Preview →</button>
        </div>
      </div>}

      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&items.map((item,idx) => (
        <div key={item.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{item.title}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{item.item_type}{item.sponsor_name?` · ${item.sponsor_name}`:''} · order {item.display_order} · {item.location||'HK'}</div>
              <div style={{fontSize:'11px',color:item.ends_at&&new Date(item.ends_at)<new Date()?C.red:C.textMuted,marginTop:'2px'}}>{item.ends_at?`${new Date(item.ends_at)<new Date()?'Expired':'Expires'} ${new Date(item.ends_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:'No expiry set'}</div>
            </div>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:item.active?C.greenLight:C.card,color:item.active?C.green:C.textMuted,fontWeight:600}}>{item.active?'active':'inactive'}</span>
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>moveItem(item,'up')} disabled={idx===0} style={{padding:'8px 12px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:idx===0?'default':'pointer',opacity:idx===0?0.4:1}}>↑</button>
            <button onClick={()=>moveItem(item,'down')} disabled={idx===items.length-1} style={{padding:'8px 12px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:idx===items.length-1?'default':'pointer',opacity:idx===items.length-1?0.4:1}}>↓</button>
            <button onClick={()=>toggleActive(item)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{item.active?'Deactivate':'Reactivate'}</button>
            <button onClick={()=>handleDelete(item)} style={{flex:1,padding:'8px',background:C.redLight,color:C.red,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Your request: a weekly health-facts "column" you publish, with the
// option to pin certain editions behind an upgrade (Bump/Guardian) as a
// subscription perk. Medsa never writes the medical content itself -
// same no-fabrication rule as everywhere else in this app - this just
// gives you a place to publish whatever you (or a clinician you trust)
// write, with a free/premium flag per edition.
function HealthColumnTab() {
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const EMPTY = { title:'', body:'', is_premium:false, published_at: new Date().toISOString().slice(0,10) }
  const [form, setForm] = useState(EMPTY)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('health_columns').select('*').order('published_at',{ascending:false})
    setItems(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  function startCreate() { setEditingId(null); setForm(EMPTY); setCreating(true) }
  function startEdit(item) {
    setEditingId(item.id)
    setForm({ title:item.title, body:item.body, is_premium:!!item.is_premium, published_at:item.published_at })
    setCreating(true)
  }

  async function handleSubmit() {
    if (!form.title.trim() || !form.body.trim()) return
    setSaving(true)
    const payload = { title:form.title.trim(), body:form.body.trim(), is_premium:form.is_premium, published_at:form.published_at }
    if (editingId) await supabase.from('health_columns').update(payload).eq('id', editingId)
    else await supabase.from('health_columns').insert({ ...payload, active:true })
    setSaving(false); setCreating(false); setEditingId(null)
    setForm(EMPTY)
    load()
  }
  async function toggleActive(item) { await supabase.from('health_columns').update({ active: !item.active }).eq('id', item.id); load() }
  async function handleDelete(item) { await supabase.from('health_columns').delete().eq('id', item.id); load() }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Health column editions shown to patients on a dedicated screen. Mark one Premium to lock it behind an active Bump or Guardian subscription - free patients see a locked teaser with an upgrade prompt instead of the full text.</div>
      {!creating&&<button onClick={startCreate} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ New edition</button>}
      {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>{editingId?'Edit edition':'New edition'}</div>
        <input value={form.title} onChange={e=>setForm(f=>({...f,title:e.target.value}))} placeholder="Title" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <input type="date" value={form.published_at} onChange={e=>setForm(f=>({...f,published_at:e.target.value}))} style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <textarea value={form.body} onChange={e=>setForm(f=>({...f,body:e.target.value}))} rows={8} placeholder="Full article text" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',resize:'vertical',fontFamily:'inherit'}}/>
        <label style={{display:'flex',alignItems:'center',gap:'8px',fontSize:'13px',marginBottom:'14px',cursor:'pointer'}}>
          <input type="checkbox" checked={form.is_premium} onChange={e=>setForm(f=>({...f,is_premium:e.target.checked}))}/>
          Premium - locked to active Bump/Guardian subscribers only
        </label>
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>{setCreating(false);setEditingId(null)}} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
          <button onClick={handleSubmit} disabled={saving||!form.title.trim()||!form.body.trim()} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':editingId?'Save changes':'Publish'}</button>
        </div>
      </div>}
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&items.map(item => (
        <div key={item.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{item.title}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{item.published_at}{item.is_premium?' · Premium':''}</div>
            </div>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:item.active?C.greenLight:C.card,color:item.active?C.green:C.textMuted,fontWeight:600}}>{item.active?'active':'inactive'}</span>
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>startEdit(item)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Edit</button>
            <button onClick={()=>toggleActive(item)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{item.active?'Deactivate':'Reactivate'}</button>
            <button onClick={()=>handleDelete(item)} style={{flex:1,padding:'8px',background:C.redLight,color:C.red,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Delete</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Your call, going back to the original (pre-refinement) decision:
// adding/editing a plan is a Medsa job, not insurer self-serve - the
// insurer portal's own Plans screen is now read-only (see PlanManager's
// readOnly prop). This picks a company, then renders the exact same
// PlanManager form the insurer portal used to let insurers fill in
// themselves - one real form, reused, not a second one to keep in sync.
function AdminPlansTab() {
  const [companies, setCompanies] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)

  useEffect(() => {
    supabase.from('insurance_companies').select('id, name, logo_url, status').order('name').then(({data}) => {
      setCompanies(data||[])
      setLoading(false)
    })
  }, [])

  if (selected) {
    return (
      <div>
        <button onClick={()=>setSelected(null)} style={{marginBottom:'12px',padding:'8px 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>← Back to insurers</button>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'12px'}}>{selected.name}</div>
        <PlanManager company={selected}/>
      </div>
    )
  }

  const filtered = companies.filter(c => !search.trim() || c.name.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Pick an insurer to add or edit their plan listings - this is the same form the insurer portal's Plans screen shows, just read-only there now.</div>
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search insurers…" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No insurers found.</div>}
      {!loading&&filtered.map(c=>(
        <div key={c.id} onClick={()=>setSelected(c)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'8px',cursor:'pointer',display:'flex',alignItems:'center',gap:'12px'}}>
          {c.logo_url&&<img src={c.logo_url} alt="" style={{width:32,height:32,borderRadius:'8px',objectFit:'contain'}}/>}
          <div style={{flex:1}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{c.name}</div>
            {c.status&&<div style={{fontSize:'11px',color:C.textMuted}}>{c.status}</div>}
          </div>
          <span style={{color:C.textMuted,fontSize:'18px'}}>›</span>
        </div>
      ))}
    </div>
  )
}

// Real gap this closes: the manual "approve/decline a claim" UI
// (InsuranceAdminClaimsLog + AgentClaimView, both in InsuranceApp.jsx)
// was fully built and working, but only ever reachable through the
// insurer portal's own login - which was archived in the BeeFintech
// pivot (#341). An insurer with no real API/webhook of their own (the
// manual-fallback half of the claims-decision flow) had no way left to
// actually decide a claim at all. Same move as AdminPlansTab above:
// reuse the exact same components, just host them here instead of
// building a second version. Decisions made here write to the same
// insurance_claims row /api/v1/decide_claim.js writes to, so a claim
// read the same way regardless of whether an insurer's own system or a
// Medsa staffer acting on their behalf made the call.
function AdminClaimsTab() {
  const [companies, setCompanies] = useState([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)
  const [openClaimRef, setOpenClaimRef] = useState(null)

  useEffect(() => {
    supabase.from('insurance_companies').select('id, name, logo_url, status').order('name').then(({data}) => {
      setCompanies(data||[])
      setLoading(false)
    })
  }, [])

  if (selected && openClaimRef) {
    return (
      <div>
        <button onClick={()=>setOpenClaimRef(null)} style={{marginBottom:'12px',padding:'8px 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>← Back to claims</button>
        <AgentClaimView claimRef={openClaimRef} readOnly/>
      </div>
    )
  }
  if (selected) {
    return (
      <div>
        <button onClick={()=>setSelected(null)} style={{marginBottom:'12px',padding:'8px 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>← Back to insurers</button>
        <div style={{fontSize:'15px',fontWeight:600,marginBottom:'12px'}}>{selected.name}</div>
        <InsuranceAdminClaimsLog company={selected} onOpenClaim={setOpenClaimRef}/>
      </div>
    )
  }

  const filtered = companies.filter(c => !search.trim() || c.name.toLowerCase().includes(search.trim().toLowerCase()))
  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Pick an insurer to see their claims for counts/reference only - Medsa never decides a claim itself, that's the insurer's own claims-approver role (/claims-portal) or their own API (/api/v1/decide_claim.js).</div>
      <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search insurers…" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No insurers found.</div>}
      {!loading&&filtered.map(c=>(
        <div key={c.id} onClick={()=>setSelected(c)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'8px',cursor:'pointer',display:'flex',alignItems:'center',gap:'12px'}}>
          {c.logo_url&&<img src={c.logo_url} alt="" style={{width:32,height:32,borderRadius:'8px',objectFit:'contain'}}/>}
          <div style={{flex:1}}>
            <div style={{fontSize:'14px',fontWeight:600}}>{c.name}</div>
            {c.status&&<div style={{fontSize:'11px',color:C.textMuted}}>{c.status}</div>}
          </div>
          <span style={{color:C.textMuted,fontSize:'18px'}}>›</span>
        </div>
      ))}
    </div>
  )
}

// 陪月 (confinement helper) marketplace, admin-managed per your call -
// no self-serve helper login for now (vetting matters more here than
// with insurer plans - this is unsupervised access to a newborn), and
// no listing fee (free to list so supply isn't the bottleneck). Medsa's
// revenue is a one-time placement fee, tracked here once an inquiry is
// marked 'confirmed' - collected directly (bank transfer/invoice),
// same as everywhere else in the app that doesn't hold client money.
function ConfinementHelpersTab() {
  const [subTab, setSubTab] = useState('helpers')
  const [helpers, setHelpers] = useState([])
  const [inquiries, setInquiries] = useState([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({ display_name:'', bio:'', years_experience:'', babies_cared_for_count:'', service_type:'live_in', rate_hkd:'', rate_unit:'month', languages:'', availability_start_date:'', availability_end_date:'', phone:'', email:'', status:'pending_verification', admin_notes:'' })
  const [saving, setSaving] = useState(false)

  async function load() {
    setLoading(true)
    const [{data:h},{data:inq}] = await Promise.all([
      supabase.from('confinement_helpers').select('*').order('created_at',{ascending:false}),
      supabase.from('confinement_inquiries').select('*, confinement_helpers(display_name), patients(full_name, phone)').order('created_at',{ascending:false}),
    ])
    setHelpers(h||[]); setInquiries(inq||[]); setLoading(false)
  }
  useEffect(() => { load() }, [])

  function startEdit(h) {
    setEditing(h)
    setForm({ display_name:h.display_name||'', bio:h.bio||'', years_experience:h.years_experience??'', babies_cared_for_count:h.babies_cared_for_count??'', service_type:h.service_type||'live_in', rate_hkd:h.rate_hkd??'', rate_unit:h.rate_unit||'month', languages:(h.languages||[]).join(', '), availability_start_date:h.availability_start_date||'', availability_end_date:h.availability_end_date||'', phone:h.phone||'', email:h.email||'', status:h.status||'pending_verification', admin_notes:h.admin_notes||'' })
    setCreating(true)
  }

  async function handleSubmit() {
    if (!form.display_name.trim()) return
    if (!isValidEmail(form.email) || !isValidPhone(form.phone)) return
    setSaving(true)
    const payload = {
      display_name: form.display_name.trim(), bio: form.bio.trim()||null,
      years_experience: form.years_experience?Number(form.years_experience):null,
      babies_cared_for_count: form.babies_cared_for_count?Number(form.babies_cared_for_count):null,
      service_type: form.service_type, rate_hkd: form.rate_hkd?Number(form.rate_hkd):null, rate_unit: form.rate_unit,
      languages: form.languages.split(',').map(s=>s.trim()).filter(Boolean),
      availability_start_date: form.availability_start_date||null, availability_end_date: form.availability_end_date||null,
      phone: form.phone.trim()||null, email: form.email.trim()||null, status: form.status, admin_notes: form.admin_notes.trim()||null,
      updated_at: new Date().toISOString(),
    }
    if (editing) await supabase.from('confinement_helpers').update(payload).eq('id', editing.id)
    else await supabase.from('confinement_helpers').insert(payload)
    setSaving(false); setCreating(false); setEditing(null)
    load()
  }

  const INQUIRY_STATUSES = ['inquiry','contacted','confirmed','completed','cancelled']
  async function advanceInquiryStatus(inq) {
    const next = INQUIRY_STATUSES[(INQUIRY_STATUSES.indexOf(inq.status)+1) % INQUIRY_STATUSES.length]
    await supabase.from('confinement_inquiries').update({ status: next, updated_at: new Date().toISOString() }).eq('id', inq.id)
    load()
  }
  const FEE_STATUSES = ['n/a','pending','invoiced','paid']
  async function advanceFeeStatus(inq) {
    const next = FEE_STATUSES[(FEE_STATUSES.indexOf(inq.placement_fee_status)+1) % FEE_STATUSES.length]
    await supabase.from('confinement_inquiries').update({ placement_fee_status: next }).eq('id', inq.id)
    load()
  }
  async function saveFee(inqId, value) {
    await supabase.from('confinement_inquiries').update({ placement_fee_hkd: value?Number(value):null }).eq('id', inqId)
    load()
  }

  const pendingCount = inquiries.filter(i=>i.status==='inquiry').length

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>陪月 (confinement helper) directory - free to list, no self-serve login. Medsa's revenue is a one-time placement fee once an inquiry is marked "confirmed", tracked below and collected directly (bank transfer/invoice) - Medsa never holds the family's or helper's money.</div>

      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        {[['helpers','Helpers'],['inquiries',`Inquiries${pendingCount>0?` (${pendingCount})`:''}`]].map(([k,l])=>(
          <div key={k} onClick={()=>setSubTab(k)} style={{flex:1,padding:'9px',borderRadius:'8px',textAlign:'center',fontSize:'13px',fontWeight:500,cursor:'pointer',background:subTab===k?C.green:C.card,color:subTab===k?'#fff':C.text}}>{l}</div>
        ))}
      </div>

      {subTab==='helpers'&&<>
        {!creating&&<button onClick={()=>{setCreating(true);setEditing(null);setForm({ display_name:'', bio:'', years_experience:'', babies_cared_for_count:'', service_type:'live_in', rate_hkd:'', rate_unit:'month', languages:'', availability_start_date:'', availability_end_date:'', phone:'', email:'', status:'pending_verification', admin_notes:'' })}} style={{width:'100%',padding:'12px',background:C.green,color:'#fff',border:'none',borderRadius:'10px',fontSize:'14px',fontWeight:600,cursor:'pointer',marginBottom:'20px'}}>+ Add a helper</button>}

        {creating&&<div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'20px',marginBottom:'20px'}}>
          <div style={{fontSize:'15px',fontWeight:600,marginBottom:'14px'}}>{editing?`Edit ${editing.display_name}`:'New helper'}</div>
          <input value={form.display_name} onChange={e=>setForm(f=>({...f,display_name:e.target.value}))} placeholder="Display name" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          <textarea value={form.bio} onChange={e=>setForm(f=>({...f,bio:e.target.value}))} placeholder="Bio / experience summary" rows={3} style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontFamily:'inherit'}}/>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            <input type="number" value={form.years_experience} onChange={e=>setForm(f=>({...f,years_experience:e.target.value}))} placeholder="Years experience" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
            <input type="number" value={form.babies_cared_for_count} onChange={e=>setForm(f=>({...f,babies_cared_for_count:e.target.value}))} placeholder="Babies cared for" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          </div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Service type</div>
          <div style={{display:'flex',gap:'6px',marginBottom:'10px'}}>
            {[['live_in','Live-in'],['day_8hr','8hr/day'],['hourly','Hourly']].map(([v,l])=>(
              <div key={v} onClick={()=>setForm(f=>({...f,service_type:v}))} style={{flex:1,padding:'8px',textAlign:'center',borderRadius:'8px',fontSize:'12px',cursor:'pointer',background:form.service_type===v?C.green:C.card,color:form.service_type===v?'#fff':C.text}}>{l}</div>
            ))}
          </div>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            <input type="number" value={form.rate_hkd} onChange={e=>setForm(f=>({...f,rate_hkd:e.target.value}))} placeholder="Rate (HK$)" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
            <select value={form.rate_unit} onChange={e=>setForm(f=>({...f,rate_unit:e.target.value}))} style={{flex:1,padding:'10px',fontSize:'13px',border:`0.5px solid ${C.border}`,borderRadius:'8px',background:'#fff'}}>
              <option value="month">per month</option><option value="day">per day</option><option value="hour">per hour</option>
            </select>
          </div>
          <input value={form.languages} onChange={e=>setForm(f=>({...f,languages:e.target.value}))} placeholder="Languages (comma-separated, e.g. Cantonese, Mandarin, English)" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Availability window</div>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            <input type="date" value={form.availability_start_date} onChange={e=>setForm(f=>({...f,availability_start_date:e.target.value}))} style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
            <input type="date" value={form.availability_end_date} onChange={e=>setForm(f=>({...f,availability_end_date:e.target.value}))} style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          </div>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            <input type="tel" value={form.phone} onChange={e=>setForm(f=>({...f,phone:e.target.value}))} placeholder="Phone" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${!isValidPhone(form.phone)?C.red:C.border}`,borderRadius:'8px'}}/>
            <input type="email" value={form.email} onChange={e=>setForm(f=>({...f,email:e.target.value}))} placeholder="Email" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${!isValidEmail(form.email)?C.red:C.border}`,borderRadius:'8px'}}/>
          </div>
          {!isValidEmail(form.email)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real email address.</div>}
          {!isValidPhone(form.phone)&&<div style={{fontSize:'11px',color:C.red,marginBottom:'6px'}}>That doesn't look like a real phone number.</div>}
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>Status</div>
          <div style={{display:'flex',gap:'6px',marginBottom:'10px'}}>
            {[['pending_verification','Pending'],['active','Active'],['inactive','Inactive']].map(([v,l])=>(
              <div key={v} onClick={()=>setForm(f=>({...f,status:v}))} style={{flex:1,padding:'8px',textAlign:'center',borderRadius:'8px',fontSize:'12px',cursor:'pointer',background:form.status===v?C.green:C.card,color:form.status===v?'#fff':C.text}}>{l}</div>
            ))}
          </div>
          <textarea value={form.admin_notes} onChange={e=>setForm(f=>({...f,admin_notes:e.target.value}))} placeholder="Admin notes (certifications, verification steps taken, etc. - not shown to patients)" rows={2} style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',fontFamily:'inherit'}}/>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>{setCreating(false);setEditing(null)}} style={{flex:1,padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer'}}>Cancel</button>
            <button onClick={handleSubmit} disabled={saving||!form.display_name.trim()||!isValidEmail(form.email)||!isValidPhone(form.phone)} style={{flex:1,padding:'10px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':editing?'Save changes':'Add helper'}</button>
          </div>
        </div>}

        {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
        {!loading&&helpers.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No helpers yet.</div>}
        {!loading&&helpers.map(h=>(
          <div key={h.id} onClick={()=>startEdit(h)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'8px',cursor:'pointer'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
              <div>
                <div style={{fontSize:'14px',fontWeight:600}}>{h.display_name}</div>
                <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{({live_in:'Live-in',day_8hr:'8hr/day',hourly:'Hourly'})[h.service_type]}{h.rate_hkd?` · HK$${h.rate_hkd}/${h.rate_unit}`:''}{h.years_experience?` · ${h.years_experience}y exp`:''}</div>
              </div>
              <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:h.status==='active'?C.greenLight:h.status==='pending_verification'?C.amberLight:C.card,color:h.status==='active'?C.green:h.status==='pending_verification'?C.amber:C.textMuted,fontWeight:600,whiteSpace:'nowrap'}}>{h.status}</span>
            </div>
          </div>
        ))}
      </>}

      {subTab==='inquiries'&&<>
        {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
        {!loading&&inquiries.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No inquiries yet.</div>}
        {!loading&&inquiries.map(inq=>(
          <div key={inq.id} style={{background:C.cream,border:`0.5px solid ${inq.status==='inquiry'?C.amber:C.border}`,borderRadius:'12px',padding:'12px 16px',marginBottom:'8px'}}>
            <div style={{fontSize:'13px',fontWeight:600}}>{inq.patients?.full_name||'Unknown patient'} → {inq.confinement_helpers?.display_name||'Unknown helper'}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{inq.requested_start_date||'?'} – {inq.requested_end_date||'?'}{inq.patients?.phone?` · ${inq.patients.phone}`:''}</div>
            {inq.message&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'4px',fontStyle:'italic'}}>"{inq.message}"</div>}
            <div style={{display:'flex',alignItems:'center',gap:'8px',marginTop:'8px',flexWrap:'wrap'}}>
              <span onClick={()=>advanceInquiryStatus(inq)} style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',cursor:'pointer',fontWeight:600,background:inq.status==='confirmed'||inq.status==='completed'?C.greenLight:inq.status==='cancelled'?C.card:C.amberLight,color:inq.status==='confirmed'||inq.status==='completed'?C.green:inq.status==='cancelled'?C.textMuted:C.amber}}>{inq.status} - tap to advance</span>
              {(inq.status==='confirmed'||inq.status==='completed')&&<>
                <input type="number" defaultValue={inq.placement_fee_hkd||''} onBlur={e=>saveFee(inq.id, e.target.value)} placeholder="Placement fee HK$" style={{width:120,padding:'5px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
                <span onClick={()=>advanceFeeStatus(inq)} style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',cursor:'pointer',fontWeight:600,background:inq.placement_fee_status==='paid'?C.greenLight:inq.placement_fee_status==='invoiced'?C.amberLight:C.card,color:inq.placement_fee_status==='paid'?C.green:inq.placement_fee_status==='invoiced'?C.amber:C.textMuted}}>{inq.placement_fee_status} - tap to advance</span>
              </>}
            </div>
          </div>
        ))}
      </>}
    </div>
  )
}

// The half of bc-04 that was deliberately left unbuilt at the time -
// "a real admin-side professional-verification workflow that doesn't
// exist yet." This is that workflow: search a patient by name/Medsa
// ID, grant/revoke the badge and set their title. BumpCohortScreen
// reads is_verified_perinatal_professional off the poster's own patient
// row to show it next to their posts/replies.
// General, non-patient-specific advisories for every patient's Home
// "Alerts & updates" feed (e.g. a flu-season reminder) - replaces what
// used to be a hardcoded string with something that can actually be
// written and retired here. expires_at defaults to 30 days out at
// insert time (the "auto" expiry) unless an explicit date is set below
// (the "manual" expiry); "End now" just moves that date into the past.
function NoticesTab() {
  const [notices, setNotices] = useState([])
  const [loading, setLoading] = useState(true)
  const [form, setForm] = useState({ title_en:'', title_zh:'', body_en:'', body_zh:'', expires_at:'', location:'HK' })
  const [saving, setSaving] = useState(false)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('patient_notices').select('*').order('created_at', { ascending:false })
    setNotices(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function addNotice() {
    if (!form.title_en.trim() || !form.title_zh.trim() || !form.body_en.trim() || !form.body_zh.trim()) return
    setSaving(true)
    await supabase.from('patient_notices').insert({
      title_en: form.title_en.trim(), title_zh: form.title_zh.trim(),
      body_en: form.body_en.trim(), body_zh: form.body_zh.trim(),
      location: form.location.trim() || 'HK',
      ...(form.expires_at ? { expires_at: new Date(`${form.expires_at}T23:59:59`).toISOString() } : {}),
    })
    setForm({ title_en:'', title_zh:'', body_en:'', body_zh:'', expires_at:'', location:'HK' })
    setSaving(false)
    load()
  }
  async function endNow(n) {
    await supabase.from('patient_notices').update({ expires_at: new Date().toISOString() }).eq('id', n.id)
    load()
  }
  async function removeNotice(id) {
    await supabase.from('patient_notices').delete().eq('id', id)
    load()
  }

  const now = Date.now()
  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Shown on every patient's Home screen, not tied to any one patient's own records - things like a seasonal vaccination reminder. Each one expires on its own (30 days out by default) unless you set a different date, or you can end one early below.</div>
      <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'20px'}}>
        <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>New notice</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={form.title_en} onChange={e=>setForm({...form,title_en:e.target.value})} placeholder="Title (English)" style={{flex:1,padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          <input value={form.title_zh} onChange={e=>setForm({...form,title_zh:e.target.value})} placeholder="標題（中文）" style={{flex:1,padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        </div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={form.body_en} onChange={e=>setForm({...form,body_en:e.target.value})} placeholder="Body (English)" style={{flex:1,padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
          <input value={form.body_zh} onChange={e=>setForm({...form,body_zh:e.target.value})} placeholder="內容（中文）" style={{flex:1,padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        </div>
        <div style={{display:'flex',gap:'8px',alignItems:'center',marginBottom:'8px'}}>
          <label style={{fontSize:'11px',color:C.textMuted}}>Expires on (optional, defaults to 30 days out)</label>
          <input type="date" value={form.expires_at} onChange={e=>setForm({...form,expires_at:e.target.value})} style={{padding:'6px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        </div>
        {/* Reverted back to a fixed HK/Global picker, per your call - free
            text here would have been a footgun: PatientApp.jsx's own
            notices query is itself hardcoded to
            .in('location', ['HK','Global']), with no patient-location
            concept anywhere yet (every patient reads as HK). A third
            typed value would silently vanish from every patient's feed,
            no error shown. Pinned until Medsa actually expands abroad and
            that query gets built for real. */}
        <div style={{display:'flex',gap:'8px',alignItems:'center'}}>
          <label style={{fontSize:'11px',color:C.textMuted}}>Location - 'Global' shows everywhere</label>
          <select value={form.location} onChange={e=>setForm({...form,location:e.target.value})} style={{padding:'6px 8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}>
            <option value="HK">HK</option>
            <option value="Global">Global</option>
          </select>
        </div>
        <div style={{display:'flex',justifyContent:'flex-end',marginTop:'10px'}}>
          <button onClick={addNotice} disabled={saving} style={{padding:'8px 16px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Add notice'}</button>
        </div>
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&notices.map(n=>{
        const live = n.active && new Date(n.expires_at).getTime() > now
        return (
          <div key={n.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
              <div>
                <div style={{fontSize:'14px',fontWeight:600}}>{n.title_en} <span style={{color:C.textMuted,fontWeight:400}}>/ {n.title_zh}</span></div>
                <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{n.body_en}</div>
              </div>
              <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:live?C.greenLight:C.card,color:live?C.green:C.textMuted,fontWeight:600,flexShrink:0,whiteSpace:'nowrap'}}>{live?'Live':'Expired'}</span>
            </div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{n.location||'HK'} · Expires {new Date(n.expires_at).toLocaleString('en-HK',{dateStyle:'medium',timeStyle:'short'})}</div>
            <div style={{display:'flex',gap:'8px'}}>
              {live&&<button onClick={()=>endNow(n)} style={{padding:'8px 14px',background:C.card,color:C.text,border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>End now</button>}
              <button onClick={()=>removeNotice(n.id)} style={{padding:'8px 14px',background:'none',color:C.red,border:`0.5px solid ${C.red}`,borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>Delete</button>
            </div>
          </div>
        )
      })}
      {!loading&&notices.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No notices yet.</div>}
    </div>
  )
}

function VerifiedProsTab() {
  const [search, setSearch] = useState('')
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(false)
  const [titleDrafts, setTitleDrafts] = useState({})

  async function runSearch() {
    if (!search.trim()) { setResults([]); return }
    setLoading(true)
    const { data } = await supabase.from('patients').select('id, full_name, medsa_id, is_verified_perinatal_professional, verified_professional_title')
      .or(`full_name.ilike.%${search.trim()}%,medsa_id.ilike.%${search.trim()}%`).limit(20)
    setResults(data||[])
    setLoading(false)
  }

  async function toggleVerified(p) {
    const title = (titleDrafts[p.id] ?? p.verified_professional_title ?? '').trim()
    await supabase.from('patients').update({
      is_verified_perinatal_professional: !p.is_verified_perinatal_professional,
      verified_professional_title: !p.is_verified_perinatal_professional ? (title||'Lactation Consultant') : p.verified_professional_title,
    }).eq('id', p.id)
    runSearch()
  }
  async function saveTitle(p) {
    const title = (titleDrafts[p.id] ?? '').trim()
    if (!title) return
    await supabase.from('patients').update({ verified_professional_title: title }).eq('id', p.id)
    runSearch()
  }

  return (
    <div>
      <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px'}}>Grant the verified badge to a real lactation consultant, midwife, or similar perinatal professional before they post in the Bump due-date cohort discussions (bc-04) - a "Verified" badge with no verification behind it would be worse than none at all, so check their credentials yourself before toggling this.</div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px'}}>
        <input value={search} onChange={e=>setSearch(e.target.value)} onKeyDown={e=>e.key==='Enter'&&runSearch()} placeholder="Search by name or Medsa ID…" style={{flex:1,padding:'10px',fontSize:'13px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
        <button onClick={runSearch} style={{padding:'10px 16px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>Search</button>
      </div>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&results.map(p=>(
        <div key={p.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'8px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
            <div>
              <div style={{fontSize:'14px',fontWeight:600}}>{p.full_name}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{p.medsa_id}</div>
            </div>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:p.is_verified_perinatal_professional?C.greenLight:C.card,color:p.is_verified_perinatal_professional?C.green:C.textMuted,fontWeight:600}}>{p.is_verified_perinatal_professional?'Verified':'Not verified'}</span>
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <input defaultValue={p.verified_professional_title||''} onChange={e=>setTitleDrafts(prev=>({...prev,[p.id]:e.target.value}))} onBlur={()=>p.is_verified_perinatal_professional&&saveTitle(p)} placeholder="Title (e.g. IBCLC Lactation Consultant)" style={{flex:1,padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
            <button onClick={()=>toggleVerified(p)} style={{padding:'8px 14px',background:p.is_verified_perinatal_professional?C.card:C.green,color:p.is_verified_perinatal_professional?C.text:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',whiteSpace:'nowrap'}}>{p.is_verified_perinatal_professional?'Revoke':'Grant badge'}</button>
          </div>
        </div>
      ))}
      {!loading&&search&&results.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>No matches.</div>}
    </div>
  )
}

function parseCSV(text) {
  const lines = text.trim().split('\n')
  const headers = lines[0].split(',').map(h=>h.trim())
  return lines.slice(1).filter(l=>l.trim()).map(line=>{
    const values = (line.match(/(".*?"|[^",]+)(?=,|$)/g)||[]).map(v=>v.trim().replace(/^"|"$/g,''))
    const row = {}
    headers.forEach((h,i)=>row[h]=values[i]||'')
    return row
  })
}

// Same normalization PatientApp.jsx's forum uses for new products -
// kept in sync manually since these are two separate files.
const FORUM_FILLER_WORDS = new Set(['extra','strength','tablets','tablet','capsules','capsule','caps','softgel','softgels','mg','ml','plus','the','a','an'])
function normalizeProductName(name) {
  return (name||'').toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/)
    .filter(w=>w && !FORUM_FILLER_WORDS.has(w) && !/^\d+$/.test(w)).sort().join(' ')
}

// Same scoring PatientApp.jsx's forum uses for new products - kept in
// sync manually since these are two separate files. Word-overlap alone
// misses a typo-duplicate like "panadol" vs "panadoll" (zero shared
// whole words); character-level distance on the full normalized string
// catches that case.
function levenshtein(a, b) {
  const dp = Array.from({length:a.length+1},()=>new Array(b.length+1).fill(0))
  for (let i=0;i<=a.length;i++) dp[i][0]=i
  for (let j=0;j<=b.length;j++) dp[0][j]=j
  for (let i=1;i<=a.length;i++) for (let j=1;j<=b.length;j++)
    dp[i][j] = a[i-1]===b[j-1] ? dp[i-1][j-1] : 1+Math.min(dp[i-1][j],dp[i][j-1],dp[i-1][j-1])
  return dp[a.length][b.length]
}
function nameSimilarity(a, b) {
  const wordsA = new Set(a.split(' ').filter(Boolean))
  const wordsB = new Set(b.split(' ').filter(Boolean))
  const jaccard = wordsA.size && wordsB.size ? [...wordsA].filter(w=>wordsB.has(w)).length / new Set([...wordsA,...wordsB]).size : 0
  const dist = levenshtein(a, b)
  const charSim = 1 - dist / Math.max(a.length, b.length, 1)
  return Math.max(jaccard, charSim)
}

function ForumModerationTab() {
  const [flags, setFlags] = useState([])
  const [reportedPosts, setReportedPosts] = useState([])
  const [loading, setLoading] = useState(true)
  const [sponsorSearch, setSponsorSearch] = useState('')
  const [sponsorResults, setSponsorResults] = useState([])
  const [rescanning, setRescanning] = useState(false)
  const [rescanResult, setRescanResult] = useState(null)
  const [editingPhotoFor, setEditingPhotoFor] = useState(null)
  const [bulkProductResult, setBulkProductResult] = useState(null)
  // One-off (and repeatable) catch-up scan across every existing
  // product pair - needed because the duplicate check only ever ran
  // once, at the moment the second of a pair was created, using
  // whatever scoring existed then. A product created before a scoring
  // improvement (like the typo fix above) never got re-checked against
  // its actual duplicate.
  async function handleRescan() {
    setRescanning(true)
    setRescanResult(null)
    const { data: allProducts } = await supabase.from('forum_products').select('id, canonical_name, normalized_name')
    const { data: existingFlags } = await supabase.from('forum_duplicate_flags').select('product_id_a, product_id_b')
    const alreadyFlagged = new Set((existingFlags||[]).map(f => [f.product_id_a, f.product_id_b].sort().join('|')))
    let found = 0
    const products = allProducts||[]
    for (let i=0;i<products.length;i++) {
      for (let j=i+1;j<products.length;j++) {
        const a = products[i], b = products[j]
        const pairKey = [a.id, b.id].sort().join('|')
        if (alreadyFlagged.has(pairKey)) continue
        const score = nameSimilarity(a.normalized_name||'', b.normalized_name||'')
        if (score >= 0.5) {
          await supabase.from('forum_duplicate_flags').insert({
            product_id_a: a.id, product_id_b: b.id,
            similarity_reason: `${Math.round(score*100)}% match (re-scan): "${a.canonical_name}" vs "${b.canonical_name}"`,
          })
          alreadyFlagged.add(pairKey)
          found++
        }
      }
    }
    setRescanning(false)
    setRescanResult(found)
    load()
  }

  async function load() {
    setLoading(true)
    const [{data:f},{data:p}] = await Promise.all([
      supabase.from('forum_duplicate_flags').select('*, product_a:product_id_a(canonical_name, post_count), product_b:product_id_b(canonical_name, post_count)').eq('status','pending').order('created_at',{ascending:false}),
      supabase.from('forum_posts').select('*').eq('flagged_for_review', true).order('created_at',{ascending:false}),
    ])
    setFlags(f||[])
    setReportedPosts(p||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  // Merges B into A - every post moves, B disappears. Never automatic;
  // an employee always makes this call after reading both names.
  async function handleMerge(flag, keepField, mergeField) {
    const keepId = flag[keepField], mergeId = flag[mergeField]
    await supabase.from('forum_posts').update({ product_id: keepId }).eq('product_id', mergeId)
    const { data: keepRow } = await supabase.from('forum_products').select('post_count').eq('id', keepId).maybeSingle()
    const { data: mergeRow } = await supabase.from('forum_products').select('post_count').eq('id', mergeId).maybeSingle()
    await supabase.from('forum_products').update({ post_count: (keepRow?.post_count||0)+(mergeRow?.post_count||0) }).eq('id', keepId)
    await supabase.from('forum_products').delete().eq('id', mergeId)
    await supabase.from('forum_duplicate_flags').update({ status:'merged', resolved_at:new Date().toISOString() }).eq('id', flag.id)
    load()
  }

  async function handleDismiss(flag) {
    await supabase.from('forum_duplicate_flags').update({ status:'dismissed', resolved_at:new Date().toISOString() }).eq('id', flag.id)
    load()
  }

  async function handleClearReport(post) {
    await supabase.from('forum_posts').update({ flagged_for_review: false }).eq('id', post.id)
    load()
  }

  async function handleDeletePost(post) {
    await supabase.from('forum_posts').delete().eq('id', post.id)
    load()
  }

  async function searchProductsForSponsor() {
    if (!sponsorSearch.trim()) { setSponsorResults([]); return }
    const { data } = await supabase.from('forum_products').select('*').ilike('canonical_name', `%${sponsorSearch.trim()}%`)
    setSponsorResults(data||[])
  }

  // Your call: Kids commerce/brand affiliates should be the same model
  // as this one - a brand sponsors a product thread, set here, no
  // separate affiliate-click-tracking system. 'category' already
  // existed on forum_products but nothing ever set or read it; this is
  // what actually turns that into Kids-relevant surfacing (the patient
  // Community screen filters by it - see CATEGORY_FILTERS there).
  async function setCategory(product, category) {
    await supabase.from('forum_products').update({ category: category||null }).eq('id', product.id)
    searchProductsForSponsor()
  }

  // Product photos are admin-set only, never patient-uploaded - same
  // reasoning as ads: Medsa doesn't want to be responsible for curating
  // what content ends up representing a product's identity.
  async function setProductImage(product, url) {
    await supabase.from('forum_products').update({ image_url: url||null }).eq('id', product.id)
    setEditingPhotoFor(null)
    searchProductsForSponsor()
  }

  // Seeds starter products so the forum isn't empty on day one - real
  // discussion still only happens when a patient actually posts;
  // this just gives them something to find and rate instead of a
  // blank search box with no examples.
  async function handleBulkProductImport(e) {
    const file = e.target.files[0]
    if (!file) return
    const text = await file.text()
    const rows = parseCSV(text)
    let imported = 0
    const skipped = []
    for (const row of rows) {
      if (!row.canonical_name?.trim()) { skipped.push('(blank row)'); continue }
      const normalized = normalizeProductName(row.canonical_name)
      const { data: existing } = await supabase.from('forum_products').select('id').eq('normalized_name', normalized).maybeSingle()
      if (existing) { skipped.push(`${row.canonical_name} - already exists`); continue }
      // sponsored_by in the CSV just sets the plain sponsor_name field now
      // - actually marking it `sponsored` (with a price/expiry) still
      // goes through the Sponsorship tester below, same mechanism as
      // insurance plan sponsorship, not a separate brand-entity system.
      await supabase.from('forum_products').insert({
        canonical_name: row.canonical_name.trim(), normalized_name: normalized,
        image_url: row.image_url?.trim() || null, sponsor_name: row.sponsored_by?.trim() || null,
      })
      imported++
    }
    setBulkProductResult({ imported, skipped, total: rows.length })
  }

  return (
    <div>
      <div style={{fontSize:'15px',fontWeight:600,marginBottom:'10px'}}>Likely-duplicate threads ({flags.length})</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>Flagged automatically by name similarity - nothing merges without your confirmation. New products are checked as they're created; use this to catch up existing ones too (e.g. after a scoring improvement, or just to double-check).</div>
      <button onClick={handleRescan} disabled={rescanning} style={{padding:'8px 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer',marginBottom:'6px'}}>{rescanning?'Scanning…':'Re-scan all products for duplicates'}</button>
      {rescanResult!==null&&<div style={{fontSize:'12px',color:C.green,marginBottom:'10px'}}>Found {rescanResult} new likely-duplicate pair{rescanResult===1?'':'s'}.</div>}
      {rescanResult===null&&<div style={{marginBottom:'14px'}}/>}
      {loading&&<div style={{textAlign:'center',padding:'16px',color:C.textMuted,fontSize:'13px'}}>Loading…</div>}
      {!loading&&flags.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px'}}>Nothing pending.</div>}
      {flags.map(flag=>(
        <div key={flag.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>{flag.similarity_reason}</div>
          <div style={{fontSize:'13px',marginBottom:'4px'}}><strong>{flag.product_a?.canonical_name}</strong> ({flag.product_a?.post_count||0} posts)</div>
          <div style={{fontSize:'13px',marginBottom:'10px'}}><strong>{flag.product_b?.canonical_name}</strong> ({flag.product_b?.post_count||0} posts)</div>
          <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
            <button onClick={()=>handleMerge(flag,'product_id_a','product_id_b')} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'11px',cursor:'pointer'}}>Merge into "{flag.product_a?.canonical_name}"</button>
            <button onClick={()=>handleMerge(flag,'product_id_b','product_id_a')} style={{flex:1,padding:'8px',background:C.green,color:'#fff',border:'none',borderRadius:'8px',fontSize:'11px',cursor:'pointer'}}>Merge into "{flag.product_b?.canonical_name}"</button>
            <button onClick={()=>handleDismiss(flag)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'11px',cursor:'pointer'}}>Not a duplicate</button>
          </div>
        </div>
      ))}

      <div style={{fontSize:'15px',fontWeight:600,marginTop:'24px',marginBottom:'10px'}}>Reported posts ({reportedPosts.length})</div>
      {!loading&&reportedPosts.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px'}}>Nothing reported.</div>}
      {reportedPosts.map(post=>(
        <div key={post.id} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{fontSize:'12px',fontWeight:600,marginBottom:'4px'}}>{post.pseudonym}</div>
          <div style={{fontSize:'13px',marginBottom:'10px'}}>{post.body}</div>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>handleClearReport(post)} style={{flex:1,padding:'8px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Clear report</button>
            <button onClick={()=>handleDeletePost(post)} style={{flex:1,padding:'8px',background:C.redLight,color:C.red,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>Delete post</button>
          </div>
        </div>
      ))}

      <div style={{fontSize:'15px',fontWeight:600,marginTop:'24px',marginBottom:'10px'}}>Set a product's photo & category</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>Sponsorship itself (price, expiry) is set in the Sponsorship tester under QA Tools, same mechanism insurance plan sponsorship already uses - not a separate system here.</div>
      <input value={sponsorSearch} onChange={e=>setSponsorSearch(e.target.value)} onKeyDown={e=>e.key==='Enter'&&searchProductsForSponsor()} placeholder="Search a product…" style={{width:'100%',padding:'10px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
      <button onClick={searchProductsForSponsor} style={{width:'100%',padding:'10px',background:C.card,border:'none',borderRadius:'8px',fontSize:'13px',cursor:'pointer',marginBottom:'12px'}}>Search</button>
      {sponsorResults.map(p=>(
        <div key={p.id} style={{padding:'10px 0',borderBottom:`0.5px solid ${C.border}`}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
            <div style={{display:'flex',alignItems:'center',gap:'8px',flex:1}}>
              {p.image_url&&<img src={p.image_url} alt="" style={{width:32,height:32,objectFit:'cover',borderRadius:'6px'}}/>}
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{p.canonical_name}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{p.sponsored?`Sponsored (${p.sponsor_name||'unnamed'}) until ${p.sponsored_until}`:'Not sponsored'}{p.category?` · ${p.category}`:''}</div>
              </div>
            </div>
            <div style={{display:'flex',gap:'6px',flexShrink:0,alignItems:'center'}}>
              <button onClick={()=>setEditingPhotoFor(editingPhotoFor===p.id?null:p.id)} style={{padding:'6px 12px',background:C.card,border:'none',borderRadius:'8px',fontSize:'11px',cursor:'pointer'}}>Photo</button>
            </div>
          </div>
          <div style={{display:'flex',gap:'6px',marginTop:'8px',flexWrap:'wrap'}}>
            {[['','General'],['baby_kids','Baby & Kids'],['maternity','Maternity']].map(([v,l])=>(
              <div key={v} onClick={()=>setCategory(p,v)} style={{padding:'5px 10px',borderRadius:'14px',fontSize:'11px',cursor:'pointer',background:(p.category||'')===v?C.green:C.card,color:(p.category||'')===v?'#fff':C.textSub}}>{l}</div>
            ))}
          </div>
          {editingPhotoFor===p.id&&<div style={{marginTop:'10px'}}><AdminImagePicker label="" value={p.image_url} onChange={url=>setProductImage(p, url)}/></div>}
        </div>
      ))}

      <div style={{fontSize:'15px',fontWeight:600,marginTop:'24px',marginBottom:'10px'}}>Bulk-seed starter products</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>CSV with canonical_name (required), image_url and sponsored_by (both optional) - gives patients something to find and rate instead of an empty search box on day one. Skips anything that already exists.</div>
      <label style={{display:'inline-block',fontSize:'12px',fontWeight:600,padding:'9px 16px',borderRadius:'10px',cursor:'pointer',background:C.card,color:C.textSub,marginBottom:'12px'}}>
        {'↑'} Bulk import products CSV
        <input type="file" accept=".csv" onChange={handleBulkProductImport} style={{display:'none'}}/>
      </label>
      {bulkProductResult&&<div style={{background:C.greenXLight,border:`0.5px solid ${C.green}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'16px',fontSize:'12px',color:C.green}}>
        Imported {bulkProductResult.imported} of {bulkProductResult.total} rows.
        {bulkProductResult.skipped.length>0&&<div style={{marginTop:'4px'}}>Skipped: {bulkProductResult.skipped.join(', ')}</div>}
      </div>}
    </div>
  )
}

// ── POLICY ROSTER ────────────────────────────────────────────────────────────
// Read-only view of insurer_policy_roster - the raw table a real insurer
// uploads (or Medsa's own test fixtures fill in) to say "this policy
// number/HKID is active, and here are this specific policyholder's own
// negotiated terms, if any." Real gap this closes by living here rather
// than in ClinicOpsApp.jsx (where it started, under a single clinic's
// admin menu): insurer_policy_roster is insurer-owned reference data, not
// scoped to any one clinic - it never had a leak (this query was always
// deliberately global), but showing cross-institution data on a screen
// gated by "this clinic's admin" role was its own kind of confusing, and
// the wrong home for it either way. This is purely a lookup table to
// answer "why did this claim use that number" without asking someone to
// go query the database directly - no editing happens here.
function InsurerTestRosterScreen() {
  const [loading,setLoading]=useState(true)
  const [rows,setRows]=useState([])
  const [companyFilter,setCompanyFilter]=useState('')
  const [search,setSearch]=useState('')

  useEffect(() => { loadRows() }, [])

  async function loadRows() {
    setLoading(true)
    const { data: companies } = await supabase.from('insurance_companies').select('id, name, verification_mode')
    const companyById = new Map((companies||[]).map(c=>[c.id, c]))
    const { data: roster } = await supabase.from('insurer_policy_roster').select('*').order('uploaded_at',{ascending:false}).limit(500)
    // Real gap this closes: this screen used to show each policy's
    // configured deductible/limit but never what's actually been used
    // against them - a practice manager testing "did this year's claims
    // eat into the cap correctly" had to go verify that by asking me to
    // query the database directly, defeating the whole point of this
    // being a self-serve lookup. Same year-to-date sum checkEligibility
    // itself uses (insurance_claims.policy_number, this calendar year),
    // read straight off the real claims history so it can never drift
    // from what adjudication actually saw.
    const policyNumbers = [...new Set((roster||[]).map(r=>r.policy_number).filter(Boolean))]
    const yearStart = new Date(new Date().getFullYear(), 0, 1).toISOString()
    const { data: claims } = policyNumbers.length
      ? await supabase.from('insurance_claims').select('policy_number, amount').in('policy_number', policyNumbers).gte('submitted_at', yearStart)
      : { data: [] }
    const claimedByPolicy = {}
    for (const c of (claims||[])) claimedByPolicy[c.policy_number] = (claimedByPolicy[c.policy_number]||0) + (c.amount||0)
    const merged = (roster||[]).map(r => {
      const claimedYtd = claimedByPolicy[r.policy_number] || 0
      const remaining = r.overall_annual_limit_hkd != null ? Math.max(0, r.overall_annual_limit_hkd - claimedYtd) : null
      return { ...r, companyName: companyById.get(r.insurance_company_id)?.name || 'Unknown insurer', claimedYtd, remaining }
    })
    setRows(merged)
    setLoading(false)
  }

  const companyOptions = [...new Set(rows.map(r=>r.companyName))].sort()
  const filtered = rows
    .filter(r => !companyFilter || r.companyName===companyFilter)
    .filter(r => {
      if (!search.trim()) return true
      const q = search.trim().toLowerCase()
      const haystack = [r.policy_number, r.companyName, r.hkid, r.patient_name, r.plan_name, r.status].filter(Boolean).join(' ').toLowerCase()
      return haystack.includes(q)
    })

  const th = {textAlign:'left',padding:'8px 10px',fontSize:'10px',fontWeight:600,color:C.textMuted,textTransform:'uppercase',borderBottom:`1px solid ${C.border}`,whiteSpace:'nowrap'}
  const td = {padding:'8px 10px',fontSize:'12px',borderBottom:`0.5px solid ${C.border}`,whiteSpace:'nowrap'}
  const statusPill = (status) => {
    const active = status==='active'
    return <span style={{fontSize:'11px',background:active?C.greenLight:C.card,color:active?C.green:C.textSub,padding:'4px 10px',borderRadius:'20px',fontWeight:500,whiteSpace:'nowrap'}}>{status}</span>
  }

  return (
    <div>
      <SecLabel>Insurer test roster (read-only)</SecLabel>
      <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'16px',lineHeight:1.5}}>
        {'◇'} This is the raw list every real policy-number check runs against - what a real insurer's own system would say if we called them. Only insurers with verification turned on (see the mode next to each company below) actually use this; everyone else's plans use their own configured numbers directly, always. "Claimed YTD" and "Remaining" are computed live from this year's real claims against each policy number - nothing here can be edited from this screen.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'16px',flexWrap:'wrap'}}>
        <input type="text" placeholder="Search policy no, HKID, patient, plan, status…" value={search} onChange={e=>setSearch(e.target.value)} style={{flex:1,minWidth:'220px',padding:'8px 10px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}/>
        <select value={companyFilter} onChange={e=>setCompanyFilter(e.target.value)} style={{padding:'8px',fontSize:'12px',border:`0.5px solid ${C.border}`,borderRadius:'6px',background:'#fff'}}>
          <option value="">All insurers</option>
          {companyOptions.map(c=><option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted}}>Loading...</div>}
      {!loading&&filtered.length===0&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'20px'}}>No roster entries match.</div>}
      {!loading&&filtered.length>0&&
        <div style={{overflowX:'auto',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}>
          <table style={{borderCollapse:'collapse',width:'100%'}}>
            <thead><tr>
              {['Policy number','Insurer','Status','HKID','Patient','Plan','Copay','Annual deductible','Annual limit','Claimed YTD','Remaining','Category overrides'].map(h=>
                <th key={h} style={th}>{h}</th>
              )}
            </tr></thead>
            <tbody>
              {filtered.map(r=>(
                <tr key={r.id}>
                  <td style={{...td,fontWeight:600}}>{r.policy_number||'(none)'}</td>
                  <td style={td}>{r.companyName}</td>
                  <td style={td}>{statusPill(r.status)}</td>
                  <td style={td}>{r.hkid||'-'}</td>
                  <td style={td}>{r.patient_name||'-'}</td>
                  <td style={td}>{r.plan_name||'-'}</td>
                  <td style={td}>{r.copay_rate!=null?`${Math.round(r.copay_rate*100)}%`:'plan default'}</td>
                  <td style={td}>{r.annual_deductible_hkd!=null?`HK$${r.annual_deductible_hkd}`:'plan default'}</td>
                  <td style={td}>{r.overall_annual_limit_hkd!=null?`HK$${r.overall_annual_limit_hkd}`:'plan default'}</td>
                  <td style={td}>HK${r.claimedYtd.toFixed(2)}</td>
                  <td style={{...td,color:r.remaining===0?C.red:C.text}}>{r.remaining!=null?`HK$${r.remaining.toFixed(2)}`:'uncapped'}</td>
                  <td style={{...td,whiteSpace:'normal',fontFamily:'monospace',fontSize:'10px'}}>{r.category_limits&&Object.keys(r.category_limits).length>0?JSON.stringify(r.category_limits):'-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      }
    </div>
  )
}

// ── QA TOOLS ─────────────────────────────────────────────────────────────────
// A real way to test Stripe-gated states without a connected Stripe
// account - this is exactly what the webhook itself would write on a
// successful payment, just triggered by hand instead of a real charge.
// Never touches anything the webhook doesn't also touch, and every write
// is scoped to one row the admin explicitly picked.
// Per your call (this round's redesign): locking moved from 18 to 19 (a
// full year past 18 - plenty of time to turn it into a regular/guardian
// account manually, on top of adult_transfer_reminders.js's own 3-year
// countdown). Flagging is automatic now (pages/api/cron/
// adult_transfer_auto_flag.js, daily) - this tab's "Flag" button is just
// an early-override for a parent who wants it locked before 19; the
// 30-day grace window that used to follow a manual flag is gone too
// (redundant on top of a whole extra year of warning) - read-only applies
// the instant pending_deletion_at is set, no further wait. Still never
// auto-deleted: real childhood medical history has genuine value far
// later in life. Once locked for 6 more years (age 25 - HK's general
// clinical-record retention guidance, applied from adulthood since a
// minor's own record needs longer protection than the usual baseline),
// pages/api/cron/deletion_consent_requests.js and PatientApp.jsx's own
// AdultTransferBanner ask the parent directly whether to delete it for
// real - never on an unattended schedule. "Delete now" below stays only
// for a genuine manual request (e.g. GDPR-style) - never the expected
// outcome, and still requires a click naming the exact patient.
function AdultTransfersTab() {
  const [overdue,setOverdue] = useState([])
  const [pendingDeletion,setPendingDeletion] = useState([])
  const [awaitingConsent,setAwaitingConsent] = useState([])
  const [loading,setLoading] = useState(true)
  const [busyId,setBusyId] = useState(null)
  const [notice,setNotice] = useState(null)

  async function load() {
    setLoading(true)
    const eighteenYearsAgo = new Date(); eighteenYearsAgo.setFullYear(eighteenYearsAgo.getFullYear()-18)
    const { data } = await supabase.from('patients')
      .select('id, full_name, medsa_id, date_of_birth, parent_patient_id, adult_transfer_choice, pending_deletion_at, deletion_consent_asked_at')
      .eq('account_type','kids').or('dependent_relationship.is.null,dependent_relationship.eq.child')
      .is('adult_transfer_choice', null)
      .lte('date_of_birth', eighteenYearsAgo.toISOString().slice(0,10))
      .order('date_of_birth')
    const sixYearsMs = 6*365.25*86400000
    setOverdue((data||[]).filter(p=>!p.pending_deletion_at))
    setPendingDeletion((data||[]).filter(p=>p.pending_deletion_at && (Date.now()-new Date(p.pending_deletion_at).getTime())<sixYearsMs))
    setAwaitingConsent((data||[]).filter(p=>p.pending_deletion_at && (Date.now()-new Date(p.pending_deletion_at).getTime())>=sixYearsMs))
    setLoading(false)
  }
  useEffect(() => { load() }, [])

  async function flagForDeletion(p) {
    setBusyId(p.id); setNotice(null)
    const { error } = await supabase.from('patients').update({ pending_deletion_at: new Date().toISOString() }).eq('id', p.id)
    setBusyId(null)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setNotice(`${p.full_name} flagged - now permanently read-only immediately.`)
    load()
  }
  async function deleteNow(p) {
    setBusyId(p.id); setNotice(null)
    const { error } = await supabase.from('patients').delete().eq('id', p.id)
    setBusyId(null)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setNotice(`${p.full_name} deleted permanently.`)
    load()
  }
  function ageYears(dob) { return Math.floor((Date.now()-new Date(dob).getTime())/(365.25*86400000)) }

  return (
    <div>
      <div style={{background:C.card,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',color:C.textSub,lineHeight:1.6}}>
        Kids profiles (dependent_relationship 'child') with no adult_transfer_choice on file - the parent never transferred it, converted it to a Guardian dependent, or dismissed the prompt. 18-19 year olds below are early-override candidates only - the real lock happens automatically at 19. "Delete now" is a rare, manual, one-at-a-time action - not the expected outcome; real deletion otherwise only ever happens after the parent is asked directly and says yes (see "Awaiting deletion consent" below). Always check first whether the parent is mid-flow before acting.
      </div>
      {notice&&<div style={{fontSize:'12px',color:notice.startsWith('Error')?C.red:C.green,marginBottom:'12px'}}>{notice}</div>}
      {loading ? <div style={{fontSize:'12px',color:C.textMuted}}>Loading…</div> : <>
        <div style={{fontSize:'13px',fontWeight:700,marginBottom:'8px'}}>18+, not yet flagged ({overdue.length})</div>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>18-year-olds here are expected - the real lock is at 19, this is just early visibility (flag early only for a specific reason). A 19+ one here should be rare/brief - the auto-flag cron runs daily, so it's just waiting for tomorrow's run.</div>
        {overdue.length===0 && <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'16px'}}>None right now.</div>}
        {overdue.map(p=>(
          <div key={p.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'8px'}}>
            <div style={{flex:1}}>
              <div style={{fontSize:'13px',fontWeight:600}}>{p.full_name} <span style={{fontWeight:400,color:C.textMuted}}>· {p.medsa_id}</span></div>
              <div style={{fontSize:'11px',color:C.textMuted}}>Turned {ageYears(p.date_of_birth)} · DOB {p.date_of_birth}</div>
            </div>
            <button onClick={()=>flagForDeletion(p)} disabled={busyId===p.id} style={{padding:'7px 14px',border:`0.5px solid ${C.amber}`,borderRadius:'8px',background:'#fff',color:C.amber,fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{busyId===p.id?'…':'Flag now'}</button>
          </div>
        ))}
        <div style={{fontSize:'13px',fontWeight:700,margin:'20px 0 8px'}}>Flagged, read-only ({pendingDeletion.length})</div>
        {pendingDeletion.length===0 && <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'16px'}}>None right now.</div>}
        {pendingDeletion.map(p=>(
          <div key={p.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'8px'}}>
            <div style={{flex:1}}>
              <div style={{fontSize:'13px',fontWeight:600}}>{p.full_name} <span style={{fontWeight:400,color:C.textMuted}}>· {p.medsa_id}</span></div>
              <div style={{fontSize:'11px',color:C.textMuted}}>Flagged {new Date(p.pending_deletion_at).toLocaleDateString('en-HK')} - permanently read-only</div>
            </div>
            <button onClick={()=>{ if(confirm(`Permanently delete ${p.full_name}'s profile and all its records? This cannot be undone - only do this for a genuine manual deletion request.`)) deleteNow(p) }} disabled={busyId===p.id} title="Rare manual action" style={{padding:'7px 14px',border:`0.5px solid ${C.border}`,borderRadius:'8px',background:'#fff',color:C.red,fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{busyId===p.id?'…':'Delete now (manual)'}</button>
          </div>
        ))}
        <div style={{fontSize:'13px',fontWeight:700,margin:'20px 0 8px'}}>Awaiting deletion consent, 6+ years read-only ({awaitingConsent.length})</div>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>Visibility only - the actual ask and decision happen with the parent (email + in-app banner), never here.</div>
        {awaitingConsent.length===0 && <div style={{fontSize:'12px',color:C.textMuted}}>None right now.</div>}
        {awaitingConsent.map(p=>(
          <div key={p.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'8px'}}>
            <div style={{flex:1}}>
              <div style={{fontSize:'13px',fontWeight:600}}>{p.full_name} <span style={{fontWeight:400,color:C.textMuted}}>· {p.medsa_id}</span></div>
              <div style={{fontSize:'11px',color:C.textMuted}}>Read-only since {new Date(p.pending_deletion_at).toLocaleDateString('en-HK')}{p.deletion_consent_asked_at?` · parent last asked ${new Date(p.deletion_consent_asked_at).toLocaleDateString('en-HK')}`:' · not yet asked'}</div>
            </div>
          </div>
        ))}
      </>}
    </div>
  )
}

function QaToolsTab() {
  return (
    <div>
      <div style={{background:C.card,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',color:C.textSub,lineHeight:1.6}}>
        Testing tools that bypass a real Stripe payment - use these to simulate what a successful checkout would have written, so paid-gated flows can be tested end to end without a connected Stripe account.
      </div>
      <SponsorshipTester table="insurance_plans" title="Insurance plan sponsorship" searchPlaceholder="Search plan name or company…" nameField="plan_name" subField="company_name" hasSelfServe/>
      {COMMUNITY_ENABLED && <SponsorshipTester table="forum_products" title="Community product sponsorship" searchPlaceholder="Search a product…" nameField="canonical_name" collectSponsorName/>}
      <VideoConsultTester/>
      <ClaimsPluginTester/>
    </div>
  )
}

// Same shape as VideoConsultTester - toggles the claims plug-in paid
// add-on directly (patient-uploaded unverified receipts pushed into an
// insurer's own system), bypassing a real Stripe charge for testing.
function ClaimsPluginTester() {
  const [query,setQuery]=useState('')
  const [results,setResults]=useState([])
  const [searching,setSearching]=useState(false)
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)

  const [searched,setSearched]=useState(false)

  async function search() {
    if (!query.trim()) return
    setSearching(true); setNotice(null)
    // Real gap this fixes: a query that came back with zero rows (a
    // typo, a name that doesn't match, or a genuine real error) used to
    // render nothing at all - the results block only ever appears when
    // results.length>0 - which looked exactly like a broken button no
    // matter which of those it actually was. searched (was a search
    // ever run) and an explicit error surface now make a real zero-
    // match distinguishable from a network/query failure, instead of
    // both looking like silence.
    const { data, error } = await supabase.from('insurance_companies')
      .select('id, name, claims_plugin_enabled, claims_plugin_expires_at, claims_plugin_price_hkd')
      .ilike('name', `%${query.trim()}%`).order('name').limit(20)
    if (error) { setNotice(`Error: ${error.message}`); setResults([]); setSearching(false); setSearched(true); return }
    setResults(data||[])
    setSearching(false)
    setSearched(true)
  }

  async function setClaimsPlugin(company, enable) {
    setSaving(company.id); setNotice(null)
    const payload = enable
      ? { claims_plugin_enabled: true, claims_plugin_expires_at: (() => { const d=new Date(); d.setFullYear(d.getFullYear()+1); return d.toISOString().slice(0,10) })(), claims_plugin_price_hkd: 4800 }
      : { claims_plugin_enabled: false, claims_plugin_expires_at: null, claims_plugin_price_hkd: null, claims_webhook_url: null, claims_webhook_key: null }
    const { error } = await supabase.from('insurance_companies').update(payload).eq('id', company.id)
    setSaving(false)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setNotice(enable ? `${company.name} can now use the claims plug-in (until ${payload.claims_plugin_expires_at}).` : `${company.name}'s claims plug-in disabled.`)
    setResults(results.map(r=>r.id===company.id?{...r,...payload}:r))
  }

  return (
    <div style={{background:'#fff',borderRadius:'10px',padding:'16px',border:`0.5px solid ${C.border}`,marginBottom:'16px'}}>
      <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Claims plug-in tester</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>
        Enables (or disables) the claims plug-in for an insurer directly - lets them push patient-uploaded unverified receipts into their own system (e.g. their own MediConCen connection). Available to any insurer tier, partnered or TPA-only.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()} placeholder="Search insurer name…" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px'}}/>
        <button onClick={search} disabled={searching} style={{padding:'0 16px',border:'none',borderRadius:'8px',background:C.green,color:'#fff',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{searching?'…':'Search'}</button>
      </div>
      {notice&&<div style={{fontSize:'12px',color:notice.startsWith('Error')?C.red:C.green,marginBottom:'10px'}}>{notice}</div>}
      {searched&&results.length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'10px 0'}}>No insurers matched "{query.trim()}" - check the spelling, or it may not exist yet.</div>}
      {results.length>0&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px'}}>
        {results.map(company=>{
          const today = new Date().toISOString().slice(0,10)
          const active = company.claims_plugin_enabled && (!company.claims_plugin_expires_at || company.claims_plugin_expires_at>=today)
          return (
            <div key={company.id} style={{padding:'10px 12px',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{company.name}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{active?`Enabled until ${company.claims_plugin_expires_at}`:'Not enabled'}</div>
              </div>
              <button onClick={()=>setClaimsPlugin(company, !active)} disabled={saving===company.id} style={{flexShrink:0,padding:'7px 12px',border:active?`0.5px solid ${C.border}`:'none',borderRadius:'8px',background:active?'#fff':C.green,color:active?C.text:'#fff',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{saving===company.id?'…':active?'Disable':'Enable'}</button>
            </div>
          )
        })}
      </div>}
    </div>
  )
}

function VideoConsultTester() {
  const [query,setQuery]=useState('')
  const [results,setResults]=useState([])
  const [searching,setSearching]=useState(false)
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)

  async function search() {
    if (!query.trim()) return
    setSearching(true)
    const { data } = await supabase.from('institutions')
      .select('id, name, video_consult_enabled, video_consult_expires_at, video_consult_price_hkd')
      .ilike('name', `%${query}%`).order('name').limit(20)
    setResults(data||[])
    setSearching(false)
  }

  async function setVideoConsult(inst, enable) {
    setSaving(inst.id); setNotice(null)
    const payload = enable
      ? { video_consult_enabled: true, video_consult_expires_at: (() => { const d=new Date(); d.setFullYear(d.getFullYear()+1); return d.toISOString().slice(0,10) })(), video_consult_price_hkd: 6210 }
      : { video_consult_enabled: false, video_consult_expires_at: null, video_consult_price_hkd: null }
    const { error } = await supabase.from('institutions').update(payload).eq('id', inst.id)
    setSaving(false)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setNotice(enable ? `${inst.name} can now offer video consultations (until ${payload.video_consult_expires_at}).` : `${inst.name}'s video consultations disabled.`)
    setResults(results.map(r=>r.id===inst.id?{...r,...payload}:r))
  }

  return (
    <div style={{background:'#fff',borderRadius:'10px',padding:'16px',border:`0.5px solid ${C.border}`,marginBottom:'16px'}}>
      <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Video consult tester</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>
        Enables (or disables) video consultations for a clinic directly - the same fields the Stripe webhook sets on a real payment. Search a clinic, toggle it, done - no need to ask for this by hand each time.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()} placeholder="Search clinic name…" style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px'}}/>
        <button onClick={search} disabled={searching} style={{padding:'0 16px',border:'none',borderRadius:'8px',background:C.green,color:'#fff',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{searching?'…':'Search'}</button>
      </div>
      {notice&&<div style={{fontSize:'12px',color:notice.startsWith('Error')?C.red:C.green,marginBottom:'10px'}}>{notice}</div>}
      {results.length>0&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px'}}>
        {results.map(inst=>{
          const today = new Date().toISOString().slice(0,10)
          const active = inst.video_consult_enabled && (!inst.video_consult_expires_at || inst.video_consult_expires_at>=today)
          return (
            <div key={inst.id} style={{padding:'10px 12px',borderBottom:`0.5px solid ${C.border}`,display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:600}}>{inst.name}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{active?`Enabled until ${inst.video_consult_expires_at}`:'Not enabled'}</div>
              </div>
              <button onClick={()=>setVideoConsult(inst, !active)} disabled={saving===inst.id} style={{flexShrink:0,padding:'7px 12px',border:active?`0.5px solid ${C.border}`:'none',borderRadius:'8px',background:active?'#fff':C.green,color:active?C.text:'#fff',fontSize:'12px',fontWeight:600,cursor:'pointer'}}>{saving===inst.id?'…':active?'Disable':'Enable'}</button>
            </div>
          )
        })}
      </div>}
    </div>
  )
}

// Generalized per your call: product sponsorship (forum_products) used to
// be its own separate brand-entity system (forum_brands) - no real reason
// for two mechanisms doing the same job. This one component now drives
// both insurance-plan sponsorship and product sponsorship, same inline
// fields (sponsored/sponsored_until/sponsor_price_hkd) either way - just
// pointed at a different table. Products don't have an existing field
// that doubles as "who's sponsoring" the way a plan's own company_name
// does, so collectSponsorName adds the one extra input products need.
function SponsorshipTester({ table, title, searchPlaceholder, nameField, subField, hasSelfServe=false, collectSponsorName=false }) {
  const [query,setQuery]=useState('')
  const [results,setResults]=useState([])
  const [searching,setSearching]=useState(false)
  const [selected,setSelected]=useState(null)
  const [months,setMonths]=useState('1')
  const [customExpiry,setCustomExpiry]=useState('')
  const [sponsorNameInput,setSponsorNameInput]=useState('')
  const [saving,setSaving]=useState(false)
  const [notice,setNotice]=useState(null)

  const orFields = subField ? [nameField, subField] : [nameField]
  const selectCols = ['id', nameField, subField, hasSelfServe?'self_serve_only':null, 'sponsored', 'sponsored_until', 'sponsor_price_hkd', 'sponsor_description', 'sponsor_thumbnail_url'].filter(Boolean).join(', ')

  async function search() {
    if (!query.trim()) return
    setSearching(true)
    const { data } = await supabase.from(table)
      .select(selectCols)
      .or(orFields.map(f=>`${f}.ilike.%${query}%`).join(','))
      .order(nameField).limit(20)
    setResults(data||[])
    setSearching(false)
  }

  function selectRow(p) {
    setSelected(p)
    setNotice(null)
    setCustomExpiry('')
    setSponsorNameInput(p.sponsor_name||'')
  }

  async function applySponsorship(enable) {
    if (!selected) return
    setSaving(true); setNotice(null)
    const payload = enable
      ? {
          sponsored: true,
          sponsored_until: customExpiry || (() => { const d=new Date(); d.setMonth(d.getMonth()+parseInt(months||'1')); return d.toISOString().slice(0,10) })(),
          sponsor_price_hkd: selected.sponsor_price_hkd || 3000*parseInt(months||'1'),
          ...(collectSponsorName ? { sponsor_name: sponsorNameInput.trim()||null } : {}),
        }
      : { sponsored: false, sponsored_until: null, sponsor_price_hkd: null, ...(collectSponsorName ? { sponsor_name: null } : {}) }
    const { error } = await supabase.from(table).update(payload).eq('id', selected.id)
    setSaving(false)
    if (error) { setNotice(`Error: ${error.message}`); return }
    setNotice(enable ? `Marked sponsored until ${payload.sponsored_until}.` : 'Sponsorship cleared.')
    setSelected({ ...selected, ...payload })
    setResults(results.map(r=>r.id===selected.id?{...r,...payload}:r))
  }

  return (
    <div style={{background:'#fff',borderRadius:'10px',padding:'16px',border:`0.5px solid ${C.border}`,marginBottom:'16px'}}>
      <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{title}</div>
      <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>
        Marks a {collectSponsorName?'product':'plan'} sponsored (or clears it) directly - the same fields{hasSelfServe?' the Stripe webhook sets on a real payment':''} (sponsored, sponsored_until, sponsor_price_hkd). Set a custom expiry a few minutes out to test that a promoted listing actually disappears once its window lapses, instead of waiting a real month.
      </div>
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <input value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&search()} placeholder={searchPlaceholder} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px'}}/>
        <button onClick={search} disabled={searching} style={{padding:'0 16px',border:'none',borderRadius:'8px',background:C.green,color:'#fff',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{searching?'…':'Search'}</button>
      </div>
      {results.length>0&&!selected&&<div style={{maxHeight:220,overflowY:'auto',border:`0.5px solid ${C.border}`,borderRadius:'8px',marginBottom:'12px'}}>
        {results.map(p=>(
          <div key={p.id} onClick={()=>selectRow(p)} style={{padding:'10px 12px',borderBottom:`0.5px solid ${C.border}`,cursor:'pointer',fontSize:'13px'}}>
            <div style={{fontWeight:600}}>{p[nameField]}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{subField&&p[subField]}{hasSelfServe&&p.self_serve_only?' · self-serve':''}{p.sponsored?` · sponsored until ${p.sponsored_until}`:''}</div>
          </div>
        ))}
      </div>}
      {selected&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'12px'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'10px'}}>
          <div>
            <div style={{fontSize:'14px',fontWeight:700}}>{selected[nameField]}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{subField&&selected[subField]}{hasSelfServe?(selected.self_serve_only?' · self-serve (Coverage Rules)':' · marketplace plan'):''}</div>
          </div>
          <span onClick={()=>{setSelected(null);setResults([])}} style={{fontSize:'11px',color:C.textSub,cursor:'pointer'}}>Change</span>
        </div>
        <div style={{fontSize:'12px',marginBottom:'10px'}}>
          Current: {selected.sponsored ? <span style={{color:C.green,fontWeight:600}}>Sponsored until {selected.sponsored_until}</span> : <span style={{color:C.textMuted}}>Not sponsored</span>}
        </div>
        {collectSponsorName&&<input value={sponsorNameInput} onChange={e=>setSponsorNameInput(e.target.value)} placeholder="Sponsor / brand name" style={{width:'100%',padding:'9px 10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>}
        <div style={{display:'flex',gap:'8px',marginBottom:'8px',alignItems:'center',flexWrap:'wrap'}}>
          <span style={{fontSize:'12px',color:C.textSub}}>Quick duration:</span>
          {[['1','1 mo'],['3','3 mo'],['6','6 mo']].map(([v,l])=>(
            <div key={v} onClick={()=>{setMonths(v);setCustomExpiry('')}} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'11px',cursor:'pointer',background:!customExpiry&&months===v?C.green:C.card,color:!customExpiry&&months===v?'#fff':C.textSub}}>{l}</div>
          ))}
        </div>
        <div style={{marginBottom:'12px'}}>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'4px'}}>Or set a custom expiry date (sponsored_until is date-only, not time-of-day) - set it to yesterday and apply to test that a lapsed sponsorship actually disappears once its window lapses, or tomorrow to confirm it still shows</div>
          <input type="date" value={customExpiry} onChange={e=>setCustomExpiry(e.target.value)} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
        </div>
        {notice&&<div style={{fontSize:'12px',color:notice.startsWith('Error')?C.red:C.green,marginBottom:'10px'}}>{notice}</div>}
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={()=>applySponsorship(true)} disabled={saving} style={{flex:1,padding:'9px',border:'none',borderRadius:'8px',background:C.green,color:'#fff',fontSize:'13px',fontWeight:600,cursor:'pointer'}}>{saving?'Saving…':'Mark sponsored'}</button>
          <button onClick={()=>applySponsorship(false)} disabled={saving} style={{flex:1,padding:'9px',border:`0.5px solid ${C.border}`,borderRadius:'8px',background:'#fff',color:C.text,fontSize:'13px',cursor:'pointer'}}>Clear sponsorship</button>
        </div>
      </div>}
    </div>
  )
}
