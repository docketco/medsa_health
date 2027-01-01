// pages/insurer-portal.jsx
// ─────────────────────────────────────────────────────────────────────────────
// medsa.health/insurer-portal - the real, public entry point for an
// insurer to log into their own account and see their own real data.
// Restored (earlier this session): archived once under an earlier
// "BeeFintech pivot, pure backend sync, no human-facing insurer portal"
// decision (#341) - but every self-serve feature built since (self-
// declare questionnaire, agent-to-agent transfer, the plan catalog
// upload + pending-review gate, onboarding your own underwriter)
// assumed an insurer actually logs in somewhere to use it, and medsa-
// admin's own "Approve & activate" flow (PartnersTab) still issues a
// real login password on approval - a portal that showed a dead notice
// was the one piece that never caught up. Accounts come from medsa-
// admin approving a partnered application (/insurer-signup now files a
// real pending request - see its own header comment).
//
// Session persistence + forced password change added per your call -
// before this, the login just held the company in React state (a page
// refresh logged them out) and the onboarding email's "please change
// your password" was never enforced. Same hashed-session-token,
// single-device pattern institution-portal.jsx already uses, via
// /api/insurer/account.js.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect } from 'react'
import C from '../components/shared/colours'
import InsuranceApp from '../components/insurance/InsuranceApp'
import MedsaLogo from '../components/shared/MedsaLogo'
import { postJSON } from '../lib/apiFetch'

const STORAGE_KEY = 'medsa_insurer_session'

export default function InsurerPortalPage() {
  const [restoring, setRestoring] = useState(true)
  const [companyId, setCompanyId] = useState(null)
  const [sessionToken, setSessionToken] = useState(null)
  const [company, setCompany] = useState(null)
  const [mustResetPassword, setMustResetPassword] = useState(false)
  const [sessionMessage, setSessionMessage] = useState(null)

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
      if (saved?.companyId && saved?.sessionToken) {
        setCompanyId(saved.companyId); setSessionToken(saved.sessionToken)
      }
    } catch {}
    setRestoring(false)
  }, [])

  function signOutLocally(message) {
    try { localStorage.removeItem(STORAGE_KEY) } catch {}
    setCompanyId(null); setSessionToken(null); setCompany(null); setMustResetPassword(false)
    if (message) setSessionMessage(message)
  }

  useEffect(() => {
    if (restoring || !companyId || !sessionToken) return
    let cancelled = false
    async function check() {
      const data = await postJSON('/api/insurer/account', { action: 'session_check', companyId, sessionToken })
      if (cancelled || data.transient) return
      if (data.status !== 'OK') { signOutLocally(data.reason === 'logged_in_elsewhere' ? 'You were signed out because this account was signed in elsewhere.' : null); return }
      setCompany(data.company); setMustResetPassword(!!data.mustResetPassword)
    }
    check()
    const interval = setInterval(check, 5000)
    return () => { cancelled = true; clearInterval(interval) }
  }, [restoring, companyId, sessionToken])

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [loginError, setLoginError] = useState(null)
  const [checking, setChecking] = useState(false)

  async function handleLogin() {
    if (!email.trim() || !password) return
    setChecking(true); setLoginError(null)
    const data = await postJSON('/api/insurer/account', { action: 'login', email: email.trim(), password })
    setChecking(false)
    if (data.status !== 'OK') { setLoginError(data.message || 'Could not log in.'); return }
    setCompanyId(data.company.id); setSessionToken(data.sessionToken)
    setCompany(data.company); setMustResetPassword(!!data.mustResetPassword)
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ companyId: data.company.id, sessionToken: data.sessionToken })) } catch {}
  }

  async function handleLogout() {
    await postJSON('/api/insurer/account', { action: 'logout', companyId, sessionToken })
    signOutLocally(null)
  }

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetError, setResetError] = useState(null)
  const [resetting, setResetting] = useState(false)
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword

  async function handleResetPassword() {
    if (!newPassword || newPassword !== confirmPassword) return
    setResetting(true); setResetError(null)
    const data = await postJSON('/api/insurer/account', { action: 'reset_password', companyId, sessionToken, newPassword })
    setResetting(false)
    if (data.status !== 'OK') { setResetError(data.message || 'Could not set your new password - try a stronger one.'); return }
    setMustResetPassword(false); setNewPassword(''); setConfirmPassword('')
  }

  if (restoring) return null

  if (!companyId) return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div style={{textAlign:'center',marginBottom:'28px'}}>
          <MedsaLogo height={24}/>
          <div style={{fontSize:'18px',fontWeight:700,color:C.text,marginTop:'12px'}}>Insurance Partner Portal</div>
          <div style={{fontSize:'13px',color:C.textSub,marginTop:'4px'}}>For insurers with a Medsa account</div>
        </div>
        {sessionMessage&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'14px',fontSize:'12px',color:C.amber}}>{sessionMessage}</div>}
        <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
          <input value={email} onChange={e=>setEmail(e.target.value)} placeholder="Contact email" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="Password" onKeyDown={e=>e.key==='Enter'&&handleLogin()} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
          {loginError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{loginError}</div>}
          <button onClick={handleLogin} disabled={checking||!email||!password} style={{width:'100%',border:'none',borderRadius:'10px',padding:'12px',fontSize:'14px',fontWeight:600,cursor:checking?'not-allowed':'pointer',background:C.green,color:'#fff',fontFamily:'inherit',opacity:checking?0.6:1}}>{checking?'Checking…':'Sign in'}</button>
        </div>
        <div style={{fontSize:'11px',color:C.textMuted,textAlign:'center',marginTop:'16px',lineHeight:1.5}}>No account yet? <a href="/insurer-signup" style={{color:C.textSub}}>Request a partnership</a>.</div>
      </div>
    </div>
  )

  if (mustResetPassword) return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'20px'}}>
          <div style={{fontSize:'15px',fontWeight:600,marginBottom:'6px'}}>Choose your own password</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'14px'}}>This account is still using its one-time temporary password - set a real one to continue.</div>
          <input type="password" value={newPassword} onChange={e=>{setNewPassword(e.target.value);setResetError(null)}} placeholder="New password (8+ chars, 1 number, 1 capital, 1 special)" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input type="password" value={confirmPassword} onChange={e=>{setConfirmPassword(e.target.value);setResetError(null)}} onKeyDown={e=>{if(e.key==='Enter'&&!resetting&&newPassword&&!passwordsMismatch&&confirmPassword)handleResetPassword()}} placeholder="Confirm password" style={{width:'100%',border:`0.5px solid ${passwordsMismatch?C.red:C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:passwordsMismatch?'4px':'14px'}}/>
          {passwordsMismatch&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>Passwords don't match.</div>}
          {resetError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{resetError}</div>}
          <button onClick={handleResetPassword} disabled={resetting||!newPassword||!confirmPassword||passwordsMismatch} style={{width:'100%',border:'none',borderRadius:'10px',padding:'12px',fontSize:'14px',fontWeight:600,cursor:'pointer',background:C.green,color:'#fff',fontFamily:'inherit'}}>{resetting?'Saving…':'Set password & continue'}</button>
        </div>
      </div>
    </div>
  )

  if (!company) return null
  // sessionToken is only ever kept in this page's own state (never in the
  // company object /api/insurer/account.js returns) - attached here so
  // InsuranceApp's own mutating calls (onboarding staff, confirming
  // renewals/payments, regenerating a temp password) can finally prove
  // they're really logged in, not just naming an institutionId anyone
  // with the public anon key could read off Supabase directly.
  return <InsuranceApp company={{ ...company, sessionToken }} onLogout={handleLogout}/>
}
