// pages/agent-signup.jsx
// ─────────────────────────────────────────────────────────────────────────────
// ARCHIVED per your call: an agent with no insurer relationship is of no
// use on the platform, so cold self-signup (anyone picks their own
// password and is in, with only a non-blocking "pending" license check
// afterward - see pages/api/agent/self_signup.js, now also disabled)
// isn't worth keeping open. The real, working path stays unified with
// clinics/medical-scan: an insurer onboards the people they actually
// want (TeamsAndAgents / InsuranceApp.jsx's Staff tab via
// pages/api/agent/onboard.js), issuing a real temp password with a
// forced change - not a stranger choosing their own password with
// nothing backing it. The 9 already-verified independent + 4 captive
// agents from before this change keep their accounts untouched.
// ─────────────────────────────────────────────────────────────────────────────

import C from '../components/shared/colours'
import MedsaLogo from '../components/shared/MedsaLogo'

export default function AgentSignupPage() {
  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:420,textAlign:'center'}}>
        <MedsaLogo height={24}/>
        <div style={{fontSize:'17px',fontWeight:700,color:C.text,marginTop:'16px',marginBottom:'8px'}}>Self-serve sign-up is no longer available</div>
        <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6}}>Agent accounts are created by the insurer or team you work with - ask them to add you. Already have an account? <a href="/agent-portal" style={{color:C.textSub}}>Sign in here</a>.</div>
      </div>
    </div>
  )
}
