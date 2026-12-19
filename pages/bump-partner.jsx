import { useState, useEffect } from 'react'
import C from '../components/shared/colours'

const STORAGE_KEY = 'medsa_bump_partner_token'

// medsa.health/bump-partner - the real gap versus Flo/Ovia found live-
// testing: Bump had no way for a partner to follow along. Deliberately
// light - a due-date countdown and how far along she is, never the
// clinical data she sees on her own side (BP/glucose/EPDS/OBGYN notes/
// uploaded documents). See pages/api/patient/create_bump_partner_invite.js
// for the full reasoning.
export default function BumpPartnerPage() {
  const [token, setToken] = useState(null)
  const [restoring, setRestoring] = useState(true)
  const [inviteCode, setInviteCode] = useState('')
  const [partnerName, setPartnerName] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [acceptError, setAcceptError] = useState(null)
  const [feed, setFeed] = useState(null)
  const [feedError, setFeedError] = useState(null)

  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null
    if (saved) setToken(saved)
    setRestoring(false)
  }, [])

  async function loadFeed(t) {
    setFeedError(null)
    const res = await fetch('/api/public/bump_partner_feed', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ token: t }) })
    const data = await res.json()
    if (data.status !== 'OK') {
      setFeedError(data.message || 'This link is no longer valid.')
      localStorage.removeItem(STORAGE_KEY)
      setToken(null)
      return
    }
    setFeed(data)
  }

  useEffect(() => { if (token) loadFeed(token) }, [token])

  async function handleAccept() {
    if (!inviteCode.trim() || !partnerName.trim()) return
    setAccepting(true); setAcceptError(null)
    const res = await fetch('/api/public/accept_bump_partner_invite', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ inviteCode: inviteCode.trim(), partnerName: partnerName.trim() }),
    })
    const data = await res.json()
    setAccepting(false)
    if (data.status !== 'OK') { setAcceptError(data.message || "That code doesn't match."); return }
    localStorage.setItem(STORAGE_KEY, data.token)
    setToken(data.token)
  }

  function handleStopFollowing() {
    localStorage.removeItem(STORAGE_KEY)
    setToken(null); setFeed(null)
  }

  const weeklyFunFact = feed?.gestationalWeek != null ? Math.min(40, Math.max(4, feed.gestationalWeek)) : null

  return (
    <div style={{ minHeight: '100vh', background: '#fdf2f5', fontFamily: 'system-ui', padding: '32px 16px' }}>
      <div style={{ maxWidth: 420, margin: '0 auto' }}>
        <div style={{ fontSize: '11px', color: C.textMuted, textAlign: 'center', marginBottom: '6px', letterSpacing: '0.5px', textTransform: 'uppercase' }}>Medsa Bump · Partner</div>
        {restoring && <div style={{ textAlign: 'center', fontSize: '12px', color: C.textMuted }}>Loading…</div>}

        {!restoring && !token && (
          <div style={{ background: '#fff', border: '0.5px solid #f0d8df', borderRadius: '14px', padding: '20px' }}>
            <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '6px' }}>Follow along</div>
            <div style={{ fontSize: '12px', color: C.textSub, marginBottom: '16px', lineHeight: 1.5 }}>Enter the invite code your partner shared with you from their Medsa Bump tools tab.</div>
            <div style={{ fontSize: '11px', color: C.textMuted, marginBottom: '4px' }}>Your name</div>
            <input value={partnerName} onChange={e=>setPartnerName(e.target.value)} placeholder="Your name" style={{ width: '100%', border: '0.5px solid #e8c9d3', borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '10px' }} />
            <div style={{ fontSize: '11px', color: C.textMuted, marginBottom: '4px' }}>Invite code</div>
            <input value={inviteCode} onChange={e=>setInviteCode(e.target.value.toUpperCase())} placeholder="e.g. A1B2C3D4" style={{ width: '100%', border: '0.5px solid #e8c9d3', borderRadius: '8px', padding: '11px 14px', fontSize: '14px', boxSizing: 'border-box', marginBottom: '8px', letterSpacing: '1px' }} />
            {acceptError && <div style={{ fontSize: '12px', color: '#c0392b', marginBottom: '10px' }}>{acceptError}</div>}
            <button onClick={handleAccept} disabled={accepting || !inviteCode.trim() || !partnerName.trim()} style={{ width: '100%', padding: '12px', background: '#e9779b', color: '#fff', border: 'none', borderRadius: '10px', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>{accepting ? 'Checking…' : 'Start following'}</button>
          </div>
        )}

        {!restoring && token && feedError && (
          <div style={{ background: '#fff', border: '0.5px solid #f0d8df', borderRadius: '14px', padding: '20px', textAlign: 'center' }}>
            <div style={{ fontSize: '13px', color: '#c0392b', marginBottom: '12px' }}>{feedError}</div>
            <button onClick={handleStopFollowing} style={{ padding: '10px 16px', background: 'transparent', border: '0.5px solid #e8c9d3', borderRadius: '8px', fontSize: '13px', cursor: 'pointer' }}>OK</button>
          </div>
        )}

        {!restoring && token && feed && !feedError && (
          <div style={{ background: '#fff', border: '0.5px solid #f0d8df', borderRadius: '14px', padding: '24px', textAlign: 'center' }}>
            {feed.born ? (
              <>
                <div style={{ fontSize: '34px', marginBottom: '8px' }}>🎉</div>
                <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '4px' }}>{feed.childFullName || 'The baby'} has arrived!</div>
                <div style={{ fontSize: '12px', color: C.textSub }}>Born {feed.childDob ? new Date(feed.childDob).toLocaleDateString('en-HK',{day:'numeric',month:'long',year:'numeric'}) : ''}</div>
              </>
            ) : (
              <>
                <div style={{ fontSize: '13px', color: C.textSub, marginBottom: '2px' }}>{feed.patientFirstName} is</div>
                <div style={{ fontSize: '40px', fontWeight: 800, color: '#e9779b', lineHeight: 1.1 }}>{weeklyFunFact != null ? `Week ${weeklyFunFact}` : '—'}</div>
                <div style={{ fontSize: '12px', color: C.textMuted, marginBottom: '16px' }}>{feed.isTwinPregnancy ? 'Twin pregnancy' : 'Pregnant'}</div>
                {feed.predictedDueDate && <div style={{ fontSize: '12.5px', color: C.textSub, marginBottom: '6px' }}>Due {new Date(feed.predictedDueDate).toLocaleDateString('en-HK',{day:'numeric',month:'long',year:'numeric'})}</div>}
                <div style={{ fontSize: '11px', color: C.textMuted }}>{feed.kickSessionCount} kick-count session{feed.kickSessionCount===1?'':'s'} logged so far</div>
              </>
            )}
            <div style={{ marginTop: '18px', borderTop: '0.5px solid #f0d8df', paddingTop: '14px' }}>
              <span onClick={handleStopFollowing} style={{ fontSize: '11px', color: C.textMuted, cursor: 'pointer', textDecoration: 'underline' }}>Stop following</span>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
