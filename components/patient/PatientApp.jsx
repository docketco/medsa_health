import { useState, useEffect, useRef, useCallback, useContext, createContext, isValidElement, cloneElement, Children } from 'react'
import { createPortal } from 'react-dom'
import Head from 'next/head'
import { supabase } from '../../lib/supabase'
import { STAFF_CREDENTIALS_SAFE_COLUMNS } from '../../lib/staffCredentialsColumns'
import { hkWallTimeToUTC, hkParts, hkHHMM, hkDayBounds, isSameHkDay } from '../../lib/hkTime'
import { fetchAndDownloadConsultationReceipt, fetchAndDownloadTreatmentPlanReceipt } from '../../lib/receiptPdf'
import { subscribeIncomingCalls } from '../../lib/videoCallSignal'
import { ageDaysBetween, percentileBands, growthPercentile, WHO_MAX_AGE_DAYS } from '../../lib/whoGrowth'
import { searchPregnancyDrugSafety } from '../../lib/pregnancyDrugSafety'
import { GOVERNMENT_SCHEME_LABELS } from '../../lib/governmentSchemes'
import { IAM_SMART_ENABLED, COMMUNITY_ENABLED } from '../../lib/featureFlags'
import MedsaLogo from '../shared/MedsaLogo'
import C from '../shared/colours'
import Icon from '../shared/Icon'
import TermsAgreementModal from '../shared/TermsAgreementModal'
import PlanDetailPage from './PlanDetailFlow'

// Brand-color override while Medsa Bump is active - every screen in this
// file normally reads C.green/greenMid/greenLight/greenXLight directly, so
// this Context (provided once at the PatientApp root) lets every one of
// them switch to the same baby-pink palette without prop-drilling through
// 30+ separate components.
const ThemeContext = createContext({ accent: C.green, accentMid: C.greenMid, accentLight: C.greenLight, accentXLight: C.greenXLight })

// ── PUSH NOTIFICATIONS ──────────────────────────────────────────────────
// Real platform limit, not a bug: iOS only lets a web app receive push
// notifications once it's been added to the Home Screen (standalone
// display mode), iOS 16.4+ - a normal Safari tab can never get
// permission no matter what's asked. Android/Chrome has no such
// requirement. isIos/isStandalone below decide which path to offer.
function isIosDevice() {
  return typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent)
}
function isStandaloneDisplay() {
  if (typeof window === 'undefined') return false
  return window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator.standalone === true
}
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = typeof window !== 'undefined' ? window.atob(base64) : ''
  return Uint8Array.from([...raw].map(c => c.charCodeAt(0)))
}
// Returns 'granted'|'denied'|'needs-install'|'unsupported'|'error' so the
// caller can show the right message without duplicating this logic.
async function enablePushNotifications(patientId) {
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) return 'unsupported'
  if (isIosDevice() && !isStandaloneDisplay()) return 'needs-install'
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') return permission
    const reg = await navigator.serviceWorker.register('/sw.js')
    await navigator.serviceWorker.ready
    const existing = await reg.pushManager.getSubscription()
    const sub = existing || await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY),
    })
    const json = sub.toJSON()
    if (patientId && json.endpoint) {
      await supabase.from('push_subscriptions').upsert({
        patient_id: patientId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, user_agent: navigator.userAgent,
      }, { onConflict: 'patient_id,endpoint' })
    }
    return 'granted'
  } catch (e) {
    return 'error'
  }
}

// ── TRADITIONAL → SIMPLIFIED CHINESE CONVERSION ─────────────────────────────
// Every Chinese string in this file is already written in Traditional
// Chinese (the correct written register - not spoken Cantonese slang).
// Rather than hand-duplicate every string into a second Simplified
// version, this converts on the fly at render time, so the exact same
// source text serves both. Covers the characters actually used across
// this app's medical/UI vocabulary.
const TRAD_TO_SIMP = {
  '醫':'医','療':'疗','記':'记','錄':'录','藥':'药','這':'这','說':'说','話':'话','語':'语','內':'内',
  '麼':'么','來':'来','時':'时','間':'间','會':'会','為':'为','後':'后','與':'与','國':'国','門':'门',
  '開':'开','關':'关','電':'电','號':'号','線':'线','緊':'紧','險':'险','個':'个','們':'们','經':'经',
  '過':'过','還':'还','現':'现','實':'实','發':'发','見':'见','種':'种','應':'应','當':'当','點':'点',
  '較':'较','將':'将','動':'动','務':'务','員':'员','單':'单','歷':'历','歲':'岁','長':'长','級':'级',
  '萬':'万','兒':'儿','兩':'两','價':'价','樣':'样','據':'据','態':'态','狀':'状','層':'层','導':'导',
  '護':'护','診':'诊','劑':'剂','檢':'检','驗':'验','測':'测','壓':'压','齡':'龄','術':'术','傷':'伤',
  '癒':'愈','癌':'癌','腫':'肿','瘤':'瘤','嚴':'严','極':'极','複':'复','雜':'杂','類':'类','數':'数',
  '總':'总','約':'约','報':'报','觀':'观','視':'视','聽':'听','讀':'读','寫':'写','劃':'划','設':'设',
  '備':'备','準':'准','確':'确','認':'认','証':'证','證':'证','試':'试','題':'题','選':'选','擇':'择',
  '買':'买','賣':'卖','費':'费','貴':'贵','賬':'账','帳':'账','財':'财','產':'产','業':'业','營':'营',
  '銷':'销','購':'购','贈':'赠','資':'资','質':'质','獨':'独','親':'亲','屬':'属','衛':'卫','請':'请',
  '讓':'让','謝':'谢','歡':'欢','樂':'乐','漢':'汉','華':'华','灣':'湾','區':'区','縣':'县','鄉':'乡',
  '鎮':'镇','網':'网','絡':'络','連':'连','車':'车','機':'机','場':'场','館':'馆','廳':'厅','樓':'楼',
  '梯':'梯','窗':'窗','鎖':'锁','鑰':'钥','匙':'匙','鐘':'钟','錶':'表','錢':'钱','幣':'币','兌':'兑',
  '換':'换','轉':'转','運':'运','輸':'输','達':'达','適':'适','該':'该','須':'须','義':'义','責':'责',
  '擔':'担','負':'负','擁':'拥','養':'养','飲':'饮','飼':'饲','餵':'喂','飽':'饱','飢':'饥','餓':'饿',
  '渴':'渴','醒':'醒','睡':'睡','眠':'眠','夢':'梦','覺':'觉','聞':'闻','聲':'声','響':'响','靜':'静',
  '鬆':'松','張':'张','緩':'缓','急':'急','慢':'慢','快':'快','遲':'迟','早':'早','晚':'晚','週':'周',
  '曆':'历','嬰':'婴','孕':'孕','婦':'妇','童':'童','幼':'幼','學':'学','習':'习','校':'校','師':'师',
  '課':'课','練':'练','書':'书','籍':'籍','冊':'册','頁':'页','篇':'篇','章':'章','節':'节','興':'兴',
  '趣':'趣','愛':'爱','厭':'厌','惡':'恶','怒':'怒','痛':'痛','癢':'痒','脹':'胀','燒':'烧','熱':'热',
  '溫':'温','涼':'凉','濕':'湿','燥':'燥','乾':'干','淨':'净','髒':'脏','齒':'齿','喉':'喉','嚨':'咙',
  '臉':'脸','頰':'颊','額':'额','頭':'头','腦':'脑','頸':'颈','肩':'肩','臟':'脏','腸':'肠','腎':'肾',
  '肺':'肺','膽':'胆','脾':'脾','膀':'膀','胱':'胱','陰':'阴','陽':'阳','舊':'旧','鮮':'鲜','農':'农',
  '漁':'渔','牧':'牧','園':'园','傳':'传','儲':'储','償':'偿','偽':'伪','倫':'伦','偵':'侦','側':'侧',
  '僑':'侨','傾':'倾','偷':'偷','偏':'偏','停':'停','假':'假','爭':'争','虧':'亏','於':'于','頻':'频',
  '症':'症','斷':'断','保':'保','賠':'赔','索':'索','核':'核','投':'投','預':'预','掛':'挂','排':'排',
  '隊':'队','等':'等','候':'候','叫':'叫','取':'取','消':'消','更':'更','改':'改','期':'期','姓':'姓',
  '名':'名','性':'性','別':'别','出':'出','生':'生','日':'日','身':'身','份':'份','碼':'码','址':'址',
  '郵':'邮','箱':'箱','聯':'联','繫':'系','糖':'糖','脂':'脂','氧':'氧','率':'率','敏':'敏','物':'物',
  '反':'反','副':'副','作':'作','用':'用','禁':'禁','忌':'忌','理':'理','史':'史','家':'家','族':'族',
  '手':'手','查':'查','化':'化','告':'告','結':'结','果':'果','常':'常','異':'异','升':'升','高':'高',
  '降':'降','住':'住','院':'院','留':'留','床':'床','入':'入',
}
function simplifyText(str) {
  if (typeof str !== 'string') return str
  let out = ''
  for (const ch of str) out += TRAD_TO_SIMP[ch] || ch
  return out
}
// Recursively walks a React node tree, converting any string leaves to
// Simplified Chinese - this is what lets us reuse every existing
// Traditional Chinese string without touching hundreds of lines by hand.
// Prop names used across this app's own reusable components to carry
// plain display text (Badge's `text`, InfoRow's `label`/`value`, etc.) -
// converting only these specific names avoids touching functional props
// like `type`, `variant`, or `key` that happen to also be strings.
const SIMPLIFY_PROP_NAMES = new Set(['text','label','value','sub','placeholder'])

function deepSimplify(node) {
  if (typeof node === 'string') return simplifyText(node)
  if (Array.isArray(node)) return Children.map(node, deepSimplify)
  if (isValidElement(node)) {
    const props = node.props || {}
    const propOverrides = {}
    for (const name of SIMPLIFY_PROP_NAMES) {
      if (typeof props[name] === 'string') propOverrides[name] = simplifyText(props[name])
    }
    const children = props.children
    if (children !== undefined) propOverrides.children = deepSimplify(children)
    if (Object.keys(propOverrides).length === 0) return node
    return cloneElement(node, { key: node.key, ...propOverrides })
  }
  return node
}

function Btn({ children, onClick, variant='secondary', style:sx={}, disabled }) {
  const __theme = useContext(ThemeContext)
  const base={border:'none',borderRadius:'10px',padding:'10px 16px',fontSize:'13px',fontWeight:500,cursor:disabled?'not-allowed':'pointer',fontFamily:'inherit',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px',opacity:disabled?0.5:1,...sx}
  const V={primary:{background:__theme.accent,color:'#fff'},secondary:{background:C.card,color:C.text,border:`0.5px solid ${C.border}`},danger:{background:C.red,color:'#fff'},amber:{background:C.amber,color:'#fff'},navy:{background:C.navy,color:'#fff'}}
  return <button style={{...base,...V[variant]}} onClick={onClick} disabled={disabled}>{children}</button>
}
function Card({ children, style:sx={}, onClick }) {
  return <div onClick={onClick} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',margin:'0 16px 10px',overflow:'hidden',cursor:onClick?'pointer':'default',...sx}}>{children}</div>
}
function SecLabel({ children }) {
  return <div style={{fontSize:'10px',fontWeight:600,textTransform:'uppercase',letterSpacing:'0.9px',color:C.textMuted,padding:'16px 16px 8px'}}>{children}</div>
}
function Toggle({ checked=false, onChange, disabled=false }) {
  const __theme = useContext(ThemeContext)
  const [on,setOn]=useState(checked)
  useEffect(() => { setOn(checked) }, [checked])
  return <div onClick={()=>{if(disabled)return;setOn(!on);onChange&&onChange(!on)}} style={{width:34,height:18,borderRadius:20,background:on?__theme.accent:C.border,cursor:disabled?'default':'pointer',opacity:disabled?0.6:1,position:'relative',transition:'background 0.2s',flexShrink:0}}><div style={{position:'absolute',top:2,left:on?16:2,width:14,height:14,borderRadius:'50%',background:'#fff',transition:'left 0.2s'}}/></div>
}
function Badge({ text, type }) {
  const __theme = useContext(ThemeContext)
  const map={ok:[__theme.accentLight,__theme.accent],due:[C.amberLight,C.amber],full:[C.redLight,C.red]}
  const [bg,fg]=map[type]||map.ok
  return <span style={{fontSize:'10px',background:bg,color:fg,padding:'3px 9px',borderRadius:'20px',fontWeight:500,whiteSpace:'nowrap'}}>{text}</span>
}

// ── EMERGENCY CARD SETUP + CONSENT FLOW ──────────────────────────────────────
// This is shown to PATIENTS only for setup/consent — not for showing to EMS.
// EMS access the emergency card automatically via QR scan in the practitioner portal.
function EmergencyCardSetup({ open, onClose, consented, onConsent, onNav, liveConditions=[], liveAllergies=[], liveMedications=[], liveFamilyHistory=[], patient }) {
  const __theme = useContext(ThemeContext)
  const p = patient
  const [step, setStep] = useState(consented ? 'view' : 'intro')
  // Long-term medicine (no end date on file) stays forever, same as
  // everywhere else "active medication" means something in this app -
  // but this screen used to show every medication ever entered,
  // expired course or not, since the public emergency_card.js API
  // already filters correctly but this preview never did.
  const activeLiveMedications = liveMedications.filter(isMedicationActive)
  const [savingConsent, setSavingConsent] = useState(false)
  const [showAddToHome, setShowAddToHome] = useState(false)
  const [showPhysicalCardForm, setShowPhysicalCardForm] = useState(false)
  const [pcAddr1, setPcAddr1] = useState('')
  const [pcAddr2, setPcAddr2] = useState('')
  const [pcDistrict, setPcDistrict] = useState('')
  const [pcRegion, setPcRegion] = useState('')
  const [pcPhone, setPcPhone] = useState('')
  const [pcSubmitting, setPcSubmitting] = useState(false)
  const [pcError, setPcError] = useState('')
  if (!open) return null

  async function handleRequestPhysicalCard() {
    if (!pcAddr1.trim() || !pcDistrict.trim() || !pcRegion.trim()) {
      setPcError('Address line 1, district, and region are required.')
      return
    }
    setPcError('')
    setPcSubmitting(true)
    try {
      const res = await fetch('/api/patient/create_physical_card_checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patientId: p.id,
          addressLine1: pcAddr1.trim(),
          addressLine2: pcAddr2.trim() || undefined,
          district: pcDistrict.trim(),
          region: pcRegion.trim(),
          phone: pcPhone.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (data.status === 'CREATED' && data.paymentUrl) {
        window.location.href = data.paymentUrl
        return
      }
      setPcError(data.message || 'Physical cards aren\'t available for order yet — check back soon.')
    } catch {
      setPcError('Something went wrong. Please try again.')
    } finally {
      setPcSubmitting(false)
    }
  }

  // Activating for the first time generates a stable, unguessable token
  // (not rotated on later re-activation - see the migration note on
  // emergency_card_token) and persists both it and the real
  // consent/active flags, which previously only ever lived in local
  // React state and reset on every reload. Deactivating flips
  // emergency_card_active off, which the public lookup re-checks on
  // every scan, so it takes effect immediately.
  async function handleActivate() {
    if (!p.id) { onConsent(true); setStep('view'); return } // demo/preview mode - no real patient row to persist to
    setSavingConsent(true)
    const token = p.emergency_card_token || (typeof crypto!=='undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g,'') : Math.random().toString(36).slice(2)+Date.now().toString(36))
    await supabase.from('patients').update({
      emergency_card_consent: true, emergency_card_active: true, emergency_card_token: token,
    }).eq('id', p.id)
    setSavingConsent(false)
    onConsent(true)
    setStep('view')
  }
  async function handleDeactivate() {
    if (!p.id) { onConsent(false); setStep('intro'); return } // demo/preview mode
    setSavingConsent(true)
    await supabase.from('patients').update({ emergency_card_active: false }).eq('id', p.id)
    setSavingConsent(false)
    onConsent(false)
    setStep('intro')
  }
  const emergencyUrl = typeof window!=='undefined' && p.emergency_card_token
    ? `${window.location.origin}/emergency?t=${p.emergency_card_token}`
    : null
  if (!p) return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'24px',maxWidth:320,textAlign:'center',fontSize:'13px',color:C.textMuted}}>
        Patient data isn't loaded yet - try again in a moment.
      </div>
    </div>
  )
  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'24px',maxHeight:'90vh',overflowY:'auto'}}>

        {/* Step 1 — intro / not yet consented */}
        {step==='intro'&&<>
          <div style={{textAlign:'center',marginBottom:'20px'}}>
            <div style={{fontSize:'36px',marginBottom:'10px'}}>🛡️</div>
            <div style={{fontSize:'18px',fontWeight:700,color:C.text,marginBottom:'6px'}}>Emergency health card</div>
            <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6}}>When activated, verified emergency personnel can instantly access your critical medical info by scanning your Medsa QR — even if you can't speak or respond.</div>
          </div>
          <div style={{background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'14px',padding:'16px',marginBottom:'16px'}}>
            <div style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginBottom:'10px'}}>What emergency personnel will see:</div>
            {['Blood type','Critical conditions','Severe allergies','Current medications','Family history (self-reported)','Emergency contact'].map((item,i)=>(
              <div key={i} style={{fontSize:'13px',color:C.text,padding:'4px 0',display:'flex',alignItems:'center',gap:'8px'}}><span style={{color:__theme.accent,fontSize:'10px'}}>✓</span>{item}</div>
            ))}
          </div>
          <div style={{background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',color:C.brown,lineHeight:1.6}}>
            ◇ This information is auto-populated from your verified medical records and updates automatically. You cannot selectively hide fields — this ensures accuracy in a life-critical moment. You can deactivate the card at any time.
          </div>
          <Btn variant="primary" style={{width:'100%',marginBottom:'8px',padding:'14px'}} onClick={()=>setStep('consent')}>Set up my emergency card</Btn>
          <Btn style={{width:'100%'}} onClick={onClose}>Not now</Btn>
        </>}

        {/* Step 2 — consent */}
        {step==='consent'&&<>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'16px'}}>One-time consent</div>
          <div style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px',marginBottom:'16px',fontSize:'13px',color:C.text,lineHeight:1.8}}>
            I, <strong>{p.full_name}</strong>, consent to Medsa making my critical medical information accessible to verified emergency medical personnel (EMS, A&E staff, and Medsa-registered practitioners in an emergency context) via QR scan.<br/><br/>
            I understand that:<br/>
            · This information is sourced from my verified medical records<br/>
            · It updates automatically as my records are updated<br/>
            · I cannot selectively withhold fields from the emergency card<br/>
            · I can deactivate this consent at any time from Settings<br/>
            · If I order a printed card, it's personalized with my name and my own QR code, generated from this same information - keeping it current is on me (deactivating or updating my records updates what the QR shows, but doesn't reprint a card already in hand)
          </div>
          <Btn variant="primary" style={{width:'100%',marginBottom:'8px',padding:'14px'}} onClick={handleActivate} disabled={savingConsent}>{savingConsent?'Activating…':'I agree — activate my emergency card'}</Btn>
          <Btn style={{width:'100%'}} onClick={()=>setStep('intro')} disabled={savingConsent}>Back</Btn>
        </>}

        {/* Step 3 — active card view (for patient reference) */}
        {step==='view'&&<>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'16px'}}>
            <div>
              <div style={{fontSize:'17px',fontWeight:700}}>Emergency card</div>
              <div style={{fontSize:'12px',color:__theme.accent,marginTop:'2px'}}>● Active · Auto-updating from records</div>
            </div>
            <span style={{fontSize:'10px',background:__theme.accentLight,color:__theme.accent,padding:'3px 10px',borderRadius:'20px',fontWeight:600}}>Consented ✓</span>
          </div>
          {onNav&&<Btn style={{width:'100%',marginBottom:'14px'}} onClick={()=>{onClose();onNav('editprofile')}}>Edit your info (blood type, contact, allergies & conditions)</Btn>}
          <div style={{background:C.redLight,border:`1px solid ${C.red}`,borderRadius:'14px',padding:'16px',marginBottom:'14px'}}>
            <div style={{fontSize:'13px',color:C.red,fontWeight:600,marginBottom:'10px',textTransform:'uppercase',letterSpacing:'0.5px'}}>What EMS sees on scan</div>
            <div style={{fontSize:'16px',fontWeight:700,marginBottom:'2px'}}>{p.full_name}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px'}}>DOB {new Date(p.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} · {p.medsa_id}</div>
            <div style={{display:'flex',gap:'10px',marginBottom:'12px'}}>
              <div style={{flex:1,background:'rgba(192,57,43,0.12)',borderRadius:'10px',padding:'10px',textAlign:'center'}}>
                <div style={{fontSize:'10px',color:C.red}}>Blood type</div>
                <div style={{fontSize:'28px',fontWeight:800,color:C.red}}>{p.blood_type}</div>
              </div>
              <div style={{flex:2,background:'rgba(192,57,43,0.12)',borderRadius:'10px',padding:'10px'}}>
                <div style={{fontSize:'10px',color:C.red,marginBottom:'4px'}}>Emergency contact</div>
                <div style={{fontSize:'13px',fontWeight:600}}>{p.emergency_contact_name ? `${p.emergency_contact_name} (${p.emergency_contact_rel||'Contact'})` : 'Not set yet'}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{p.emergency_contact_phone || 'Add one in your profile'}</div>
              </div>
            </div>
            {liveConditions.length>0
              ? liveConditions.map((c,i)=>(
                  <div key={i} style={{fontSize:'13px',fontWeight:500,padding:'4px 0',borderTop:i===0?`0.5px solid rgba(192,57,43,0.2)`:undefined}}>◎ {c.condition_name}{c.severity?` (${c.severity})`:''}</div>
                ))
              : <div style={{fontSize:'12px',color:C.textSub,padding:'4px 0'}}>No active conditions on file</div>}
            <div style={{borderTop:`0.5px solid rgba(192,57,43,0.2)`,marginTop:'8px',paddingTop:'8px'}}>
              {liveAllergies.length>0
                ? liveAllergies.map((a,i)=>(
                    <div key={i} style={{padding:'3px 0',display:'flex',alignItems:'center',gap:'6px',flexWrap:'wrap'}}>
                      <span style={{fontSize:'13px',fontWeight:700,color:C.red}}>⚠ {a.allergen}{a.severity?` — ${a.severity}`:''}</span>
                      {a.reported_by==='patient_reported'&&<span style={{fontSize:'9px',padding:'1px 6px',borderRadius:'20px',background:'rgba(212,160,23,0.15)',color:C.amber,fontWeight:600}}>Self-reported</span>}
                      {a.reported_by==='document_scan'&&<span style={{fontSize:'9px',padding:'1px 6px',borderRadius:'20px',background:'rgba(212,160,23,0.15)',color:C.amber,fontWeight:600}}>From a document</span>}
                    </div>
                  ))
                : <div style={{fontSize:'12px',color:C.textSub,padding:'3px 0'}}>No known allergies on file</div>}
            </div>
            <div style={{borderTop:`0.5px solid rgba(192,57,43,0.2)`,marginTop:'8px',paddingTop:'8px'}}>
              {activeLiveMedications.length>0
                ? activeLiveMedications.map((m,i)=>(
                    <div key={i} style={{fontSize:'12px',color:C.textSub,padding:'2px 0'}}>◉ {m.medication_name}{m.dosage?` ${m.dosage}`:''}{m.frequency?` — ${m.frequency}`:''}</div>
                  ))
                : <div style={{fontSize:'12px',color:C.textSub,padding:'2px 0'}}>No current medications on file</div>}
            </div>
            {liveFamilyHistory.length>0&&<div style={{borderTop:`0.5px solid rgba(192,57,43,0.2)`,marginTop:'8px',paddingTop:'8px'}}>
              <div style={{fontSize:'10px',color:C.red,marginBottom:'3px',textTransform:'uppercase',letterSpacing:'0.5px'}}>Family history (self-reported)</div>
              {liveFamilyHistory.map((fh,i)=>(
                <div key={i} style={{fontSize:'12px',color:C.textSub,padding:'2px 0'}}>◈ {fh.relationship}: {fh.condition_name}</div>
              ))}
            </div>}
          </div>
          {emergencyUrl&&<div style={{background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px',marginBottom:'14px',textAlign:'center'}}>
            <div style={{fontSize:'12px',fontWeight:600,color:C.text,marginBottom:'10px'}}>Your emergency QR</div>
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(emergencyUrl)}`}
              alt="QR code linking to your emergency card" width={200} height={200}
              style={{borderRadius:'8px',marginBottom:'10px'}}
            />
            <div style={{fontSize:'11px',color:C.textMuted,lineHeight:1.5}}>Anyone who scans this sees the same live data above - no login needed. Print it on a physical card, or tap below to pin it to your own home screen for quick access.</div>
            <Btn style={{width:'100%',marginTop:'10px',fontSize:'12px'}} onClick={()=>setShowAddToHome(true)}>Add to Home Screen</Btn>
          </div>}

          {showAddToHome&&(
            <div onClick={()=>setShowAddToHome(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:310,display:'flex',alignItems:'center',justifyContent:'center'}}>
              <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'22px',maxWidth:340,fontSize:'13px',color:C.text,lineHeight:1.7}}>
                <div style={{fontWeight:700,marginBottom:'10px'}}>Add to Home Screen</div>
                <div style={{marginBottom:'12px'}}>Medsa doesn't have a true home-screen widget yet (that needs a native app, not this web app) - but you can pin your emergency page itself as an icon for one-tap access, same speed in practice:</div>
                <div style={{marginBottom:'8px'}}><strong>iPhone:</strong> open the link below, tap the Share icon, then "Add to Home Screen."</div>
                <div style={{marginBottom:'14px'}}><strong>Android:</strong> open the link below, tap the ⋮ menu, then "Add to Home Screen" / "Install app."</div>
                <a href={emergencyUrl} target="_blank" rel="noreferrer" style={{display:'block',textAlign:'center',background:__theme.accent,color:'#fff',borderRadius:'10px',padding:'12px',fontSize:'13px',fontWeight:600,textDecoration:'none',marginBottom:'10px'}}>Open my emergency page</a>
                <Btn style={{width:'100%'}} onClick={()=>setShowAddToHome(false)}>Close</Btn>
              </div>
            </div>
          )}

          {showPhysicalCardForm&&(
            <div onClick={()=>!pcSubmitting&&setShowPhysicalCardForm(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:310,display:'flex',alignItems:'center',justifyContent:'center',padding:'16px'}}>
              <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'22px',maxWidth:360,width:'100%',fontSize:'13px',color:C.text,lineHeight:1.6,maxHeight:'85vh',overflowY:'auto'}}>
                <div style={{fontWeight:700,marginBottom:'10px'}}>Request a physical card</div>
                <div style={{marginBottom:'12px',color:C.textMuted,fontSize:'12px'}}>Personalized with your name on the front and your own QR code on the back - posted to this address.</div>
                <input value={pcAddr1} onChange={e=>setPcAddr1(e.target.value)} placeholder="Address line 1" style={{width:'100%',boxSizing:'border-box',padding:'10px',borderRadius:'8px',border:`0.5px solid ${C.border}`,fontSize:'13px',marginBottom:'8px',fontFamily:'inherit'}} />
                <input value={pcAddr2} onChange={e=>setPcAddr2(e.target.value)} placeholder="Address line 2 (optional)" style={{width:'100%',boxSizing:'border-box',padding:'10px',borderRadius:'8px',border:`0.5px solid ${C.border}`,fontSize:'13px',marginBottom:'8px',fontFamily:'inherit'}} />
                <input value={pcDistrict} onChange={e=>setPcDistrict(e.target.value)} placeholder="District" style={{width:'100%',boxSizing:'border-box',padding:'10px',borderRadius:'8px',border:`0.5px solid ${C.border}`,fontSize:'13px',marginBottom:'8px',fontFamily:'inherit'}} />
                <input value={pcRegion} onChange={e=>setPcRegion(e.target.value)} placeholder="Region (HK Island / Kowloon / NT)" style={{width:'100%',boxSizing:'border-box',padding:'10px',borderRadius:'8px',border:`0.5px solid ${C.border}`,fontSize:'13px',marginBottom:'8px',fontFamily:'inherit'}} />
                <input value={pcPhone} onChange={e=>setPcPhone(e.target.value)} placeholder="Phone (optional)" style={{width:'100%',boxSizing:'border-box',padding:'10px',borderRadius:'8px',border:`0.5px solid ${C.border}`,fontSize:'13px',marginBottom:'12px',fontFamily:'inherit'}} />
                {pcError&&<div style={{color:C.red,fontSize:'12px',marginBottom:'10px'}}>{pcError}</div>}
                <div style={{display:'flex',gap:'8px'}}>
                  <Btn style={{flex:1}} onClick={()=>setShowPhysicalCardForm(false)} disabled={pcSubmitting}>Cancel</Btn>
                  <Btn style={{flex:1}} onClick={handleRequestPhysicalCard} disabled={pcSubmitting}>{pcSubmitting?'…':'Continue to pay'}</Btn>
                </div>
              </div>
            </div>
          )}

          <div style={{background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',marginBottom:'14px',fontSize:'12px',color:C.brown,lineHeight:1.5}}>
            ◇ <strong>Physical card:</strong> Medsa prints it with your name on the front and your own personal QR code on the back - nothing to fill in by hand. Keep it in your wallet. Scanning the QR always retrieves your live, up-to-date verified data, not a snapshot from when it was printed.
          </div>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            <button onClick={()=>alert('Add your Medsa Emergency Card to Apple Wallet — coming in Phase 3.')} style={{flex:1,border:'none',borderRadius:'10px',padding:'11px',fontSize:'12px',fontWeight:600,cursor:'pointer',fontFamily:'inherit',background:'#000',color:'#fff',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="white"><path d="M11.5 0C9.6 0 8.8 1 7.5 1 6.2 1 5.2 0 3.5 0 1.6 0 0 1.7 0 4.2c0 3.8 3.2 8.8 5.5 8.8.8 0 1.4-.5 2-.5s1.3.5 2 .5C12 13 15 8.5 15 4.2 15 1.7 13.4 0 11.5 0zM7.5 2.5c-.1-1.2.9-2.3 1.5-2.5.1 1.2-.9 2.3-1.5 2.5z"/></svg>
              Apple Wallet
            </button>
            <button onClick={()=>alert('Add your Medsa Emergency Card to Google Wallet — coming in Phase 3.')} style={{flex:1,border:'0.5px solid #4285f4',borderRadius:'10px',padding:'11px',fontSize:'12px',fontWeight:600,cursor:'pointer',fontFamily:'inherit',background:'#fff',color:'#4285f4',display:'flex',alignItems:'center',justifyContent:'center',gap:'6px'}}>
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="7" stroke="#4285f4" strokeWidth="1.5"/><text x="8" y="12" textAnchor="middle" fontSize="9" fill="#4285f4" fontWeight="bold">G</text></svg>
              Google Wallet
            </button>
          </div>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setPcError('');setShowPhysicalCardForm(true)}}>Request physical card</Btn>
            <Btn variant="danger" style={{flex:1,fontSize:'12px'}} onClick={handleDeactivate} disabled={savingConsent}>{savingConsent?'…':'Deactivate card'}</Btn>
          </div>
          <Btn style={{width:'100%',marginTop:'8px'}} onClick={onClose}>Close</Btn>
        </>}
      </div>
    </div>
  )
}

// ── PULL TO REFRESH — real touch gesture, not a library ─────────────────────
function PullToRefresh({ onRefresh, children }) {
  const [pullDistance,setPullDistance]=useState(0)
  const [refreshing,setRefreshing]=useState(false)
  const startY = useRef(null)
  const dragging = useRef(false)
  const containerRef = useRef(null)
  const THRESHOLD = 70

  function start(clientY) {
    if (containerRef.current && containerRef.current.scrollTop === 0) {
      startY.current = clientY
      dragging.current = true
    }
  }
  function move(clientY) {
    if (startY.current === null || refreshing || !dragging.current) return
    const delta = clientY - startY.current
    if (delta > 0 && containerRef.current && containerRef.current.scrollTop === 0) {
      setPullDistance(Math.min(delta * 0.5, 100))
    }
  }
  async function end() {
    if (!dragging.current) return
    dragging.current = false
    if (pullDistance > THRESHOLD && !refreshing) {
      setRefreshing(true)
      await onRefresh()
      setRefreshing(false)
    }
    setPullDistance(0)
    startY.current = null
  }

  return (
    <div
      ref={containerRef}
      onTouchStart={e=>start(e.touches[0].clientY)}
      onTouchMove={e=>move(e.touches[0].clientY)}
      onTouchEnd={end}
      onMouseDown={e=>start(e.clientY)}
      onMouseMove={e=>move(e.clientY)}
      onMouseUp={end}
      onMouseLeave={end}
      style={{overflowY:'auto',height:'100%',position:'relative',cursor:pullDistance>0?'grabbing':'default'}}
    >
      <div style={{height: refreshing?50:pullDistance, transition: pullDistance===0?'height 0.2s':'none', display:'flex',alignItems:'center',justifyContent:'center',overflow:'hidden'}}>
        <div style={{fontSize:'11px',color:C.textMuted}}>
          {refreshing ? '⟳ Refreshing…' : pullDistance>THRESHOLD ? '↓ Release to refresh' : pullDistance>10 ? '↓ Pull to refresh' : ''}
        </div>
      </div>
      {children}
    </div>
  )
}

// Per your call: the single newest alert pops up here, fixed to the
// top of the screen, instead of only sitting in the Message board list
// below. Swipe up (or tap ✕) to dismiss - both call the same onDismiss
// as the board's own ✕, so it's gone from both places at once, for
// good (patient_alert_dismissals), not just hidden from the bubble.
// Pointer events (not touch-only) so this also works by mouse-drag on
// desktop, same as PullToRefresh above already does for its own drag.
function AlertBubble({ alert, isEn, onDismiss }) {
  const [dragY, setDragY] = useState(0)
  const [dragging, setDragging] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const startY = useRef(null)
  const DISMISS_THRESHOLD = 50

  function finishDismiss() {
    setLeaving(true)
    setTimeout(() => onDismiss(alert.key), 180)
  }
  function onDown(e) {
    e.stopPropagation()
    startY.current = e.clientY
    setDragging(true)
  }
  function onMove(e) {
    if (startY.current === null) return
    e.stopPropagation()
    const delta = e.clientY - startY.current
    if (delta < 0) setDragY(delta)
  }
  function onUp(e) {
    if (startY.current === null) return
    e.stopPropagation()
    setDragging(false)
    startY.current = null
    if (dragY < -DISMISS_THRESHOLD) finishDismiss()
    else setDragY(0)
  }

  return (
    <div
      onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
      style={{
        position:'fixed', top:'max(10px, env(safe-area-inset-top))', left:'12px', right:'12px', maxWidth:'420px', margin:'0 auto', zIndex:260,
        background:'#fff', borderRadius:'16px', boxShadow:'0 6px 20px rgba(0,0,0,0.2)',
        padding:'12px 14px', display:'flex', gap:'10px', alignItems:'flex-start',
        transform:`translateY(${leaving?-130:dragY}px)`,
        opacity: leaving?0:Math.max(1-Math.abs(Math.min(dragY,0))/150,0.25),
        transition: dragging?'none':'transform 0.22s ease, opacity 0.22s ease',
        touchAction:'none', cursor:'grab', userSelect:'none',
      }}
    >
      <div style={{width:8,height:8,borderRadius:'50%',background:alert.dot,marginTop:'5px',flexShrink:0}}/>
      <div style={{flex:1,minWidth:0}}>
        <div style={{fontSize:'12px',fontWeight:600}}>{alert.title}</div>
        <div style={{fontSize:'11px',color:'#666',marginTop:'2px',lineHeight:1.4}}>{alert.body}</div>
        <div style={{fontSize:'10px',color:'#aaa',marginTop:'4px'}}>{isEn?'Swipe up to dismiss':'向上滑動以關閉'}</div>
      </div>
      <span onClick={(e)=>{e.stopPropagation(); finishDismiss()}} style={{fontSize:'12px',color:'#999',cursor:'pointer',flexShrink:0}} title={isEn?'Dismiss':'關閉'}>✕</span>
    </div>
  )
}

function HomeScreen({ onNav, onOpenInquiry, isEn, onOpenEmergencySetup, onOpenShare, onOpenSignUp, emergencyConsented, patient={}, appointments=[], claims=[], onRefreshData, themeAccent=C.green, themeAccentMid=C.greenMid, themeAccentLight=C.greenLight, themeAccentXLight=C.greenXLight, bumpActive=false, onPatientUpdated, onSwitchToPatient, onNotificationCountChange, notifOpen, onNotifOpenChange }) {
  // Live queue position - reads from the real `clinic_queue` table that
  // ClinicOpsApp writes to on check-in, so this updates the moment front
  // desk checks the patient in, and clears once their status is no longer
  // waiting/in_room.
  const [queueStatus,setQueueStatus]=useState({ checkedIn:false })
  const [manualRefreshing,setManualRefreshing]=useState(false)
  const [doctorMessages,setDoctorMessages]=useState([])
  const [messagesLoading,setMessagesLoading]=useState(true)
  const [openThread,setOpenThread]=useState(null) // array of messages in one conversation, shown in a modal
  const [homePatientId,setHomePatientId]=useState(null)
  // A clinic's "request record access ahead of visit" used to write a
  // real row here (record_access_requests), but the only place it ever
  // surfaced was buried in Records → Sharing, with nothing pointing a
  // patient there - functionally it never reached them before a visit,
  // which is the whole point of asking ahead of time. Surfaced here
  // instead, same prominent-banner treatment as urgent doctor messages.
  const [homeAccessRequests,setHomeAccessRequests]=useState([])
  const [homeAccessRequestsLoading,setHomeAccessRequestsLoading]=useState(true)
  const [showAccessRequestsModal,setShowAccessRequestsModal]=useState(false)
  // Multi-guardian handshake, revised Oct 23 per your call - the guardian
  // who created the invite link is always notified HERE, in real time,
  // the moment someone opens it and requests access, rather than just
  // handing out a reusable shared secret up front. The code itself is
  // never auto-approved - this guardian relays it out of band, their own
  // channel and judgment, or taps Deny to kill the request outright.
  const [pendingGuardianRequests,setPendingGuardianRequests]=useState([])
  const [showGuardianRequestsModal,setShowGuardianRequestsModal]=useState(false)
  const [carouselItems,setCarouselItems]=useState([])
  const [openCarouselItem,setOpenCarouselItem]=useState(null)
  const [carouselIndex,setCarouselIndex]=useState(0)
  const carouselScrollRef=useRef(null)
  // Used to be MCHC-specific (bb-02) - but MCHC appointments were never
  // actually connected to anything, just a date a patient typed in by
  // hand, so there was no real reason to keep them in their own table
  // separate from any other manually-added calendar event (consolidated
  // per your call - see patient_calendar_events, also used by Calendar's
  // own "+ Add event"). This is now a generic "something's coming up"
  // reminder, same surfaced-on-Home reasoning as before.
  const [nextCalendarEvent,setNextCalendarEvent]=useState(null)
  // Pulled out of their effects, same reason as loadCarousel below - "the
  // refresh should include everything", your real call. Every one of
  // these used to only ever load once (or once per patient switch) with
  // no way for the explicit Refresh button/pull-to-refresh to touch it.
  async function loadNextCalendarEvent() {
    if (!patient?.id) { setNextCalendarEvent(null); return }
    const { data } = await supabase.from('patient_calendar_events').select('*').eq('patient_id', patient.id)
      .gt('event_at', new Date(Date.now() - 24*60*60*1000).toISOString())
      .order('event_at', { ascending: true }).limit(1).maybeSingle()
    setNextCalendarEvent(data || null)
  }
  useEffect(() => { loadNextCalendarEvent() }, [patient?.id])
  // Admin-authored general advisories (medsa-admin's Notices tab) for the
  // Home alerts feed - replaces a hardcoded flu-season string that used
  // to show to every patient forever with something Medsa Admin can
  // actually write and retire (patient_notices.expires_at).
  const [homeNotices,setHomeNotices]=useState([])
  async function loadHomeNotices() {
    const nowIso = new Date().toISOString()
    // Every patient is HK-based today (patients has no location field of
    // its own yet) - 'Global' is the catch-all every market sees, so
    // this hardcoded pair is the correct filter until Medsa actually
    // operates in a second market and patients carry their own location.
    const { data } = await supabase.from('patient_notices').select('*').eq('active', true).in('location', ['HK','Global'])
      .lte('starts_at', nowIso).gt('expires_at', nowIso)
      .order('created_at', { ascending: false })
    setHomeNotices(data || [])
  }
  useEffect(() => { loadHomeNotices() }, [])
  // Lets a patient dismiss a single Home alert without deleting the
  // record it's derived from (an appointment, a calendar event, a claim,
  // a notice) - alert_key is a stable id computed per entry in the
  // alerts list below, not a foreign key, since the list is assembled
  // fresh from several tables every render, not stored as rows itself.
  const [dismissedAlertKeys,setDismissedAlertKeys]=useState(new Set())
  async function loadDismissedAlertKeys() {
    if (!patient?.id) { setDismissedAlertKeys(new Set()); return }
    const { data } = await supabase.from('patient_alert_dismissals').select('alert_key').eq('patient_id', patient.id)
    setDismissedAlertKeys(new Set((data||[]).map(d=>d.alert_key)))
  }
  useEffect(() => { loadDismissedAlertKeys() }, [patient?.id])
  async function dismissAlert(key) {
    setDismissedAlertKeys(prev => new Set(prev).add(key))
    if (patient?.id) await supabase.from('patient_alert_dismissals').insert({ patient_id: patient.id, alert_key: key })
  }
  // Real request: alerts (e.g. a clinic's Share upload) only ever showed
  // up if the app/tab was already open - nothing reached the patient's
  // phone itself. pushBannerState: 'offer' (not yet asked and not
  // dismissed) | 'needs-install' (iOS, not added to Home Screen yet) |
  // 'done' (granted, denied, unsupported, or dismissed - nothing more to
  // offer). Dismissal is a local flag, not DB-backed like alert
  // dismissals - this is a one-time UI nudge, not per-item state.
  const [pushBannerState, setPushBannerState] = useState('hidden')
  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) { setPushBannerState('hidden'); return }
    if (Notification.permission !== 'default') { setPushBannerState('hidden'); return }
    if (window.localStorage.getItem('medsa_push_banner_dismissed') === '1') { setPushBannerState('hidden'); return }
    setPushBannerState('offer')
  }, [])
  function dismissPushBanner() {
    if (typeof window !== 'undefined') window.localStorage.setItem('medsa_push_banner_dismissed', '1')
    setPushBannerState('hidden')
  }
  async function handleEnablePush() {
    const result = await enablePushNotifications(patient?.id)
    if (result === 'needs-install') { setPushBannerState('needs-install'); return }
    dismissPushBanner()
  }
  // Real request: the weekly size-comparison card was buried inside
  // Account Settings → Medsa Bump, so opening the app never actually
  // showed it - same fetch-your-own-data pattern as nextCalendarEvent above,
  // only queried while bumpActive (currently pregnant OR postpartum;
  // the predicted_due_date/child_dob check below narrows to "currently
  // pregnant" specifically, since that's the only state this card means
  // anything for).
  const [bumpDueDate,setBumpDueDate]=useState(null)
  async function loadBumpDueDate() {
    if (!patient?.id || !bumpActive) { setBumpDueDate(null); return }
    const { data } = await supabase.from('bump_subscriptions').select('predicted_due_date').eq('patient_id', patient.id)
      .is('graduated_at', null).is('child_dob', null).order('created_at',{ascending:false}).limit(1).maybeSingle()
    setBumpDueDate(data?.predicted_due_date || null)
  }
  useEffect(() => { loadBumpDueDate() }, [patient?.id, bumpActive])
  const bumpWeeksUntilDue = bumpDueDate ? Math.ceil((new Date(bumpDueDate) - new Date()) / (7*24*60*60*1000)) : null
  const bumpGestationalWeek = bumpWeeksUntilDue!=null ? 40-bumpWeeksUntilDue : null
  // Clamped the same way weeklySizeComparison clamps internally - a due
  // date far enough out to compute a negative or >40 "week" used to show
  // a mismatched label (e.g. "Week -2") next to a comparison that was
  // silently clamped to week 4's poppy seed. Showing the same clamped
  // number as the comparison keeps the label honest instead of just
  // picking a prettier font size.
  const bumpDisplayWeek = bumpGestationalWeek!=null ? Math.max(4, Math.min(40, Math.round(bumpGestationalWeek))) : null
  const bumpSizeComparison = bumpDisplayWeek!=null ? weeklySizeComparison(bumpDisplayWeek) : null
  function handleCarouselScroll(e) {
    const el = e.target
    const cardWidth = el.firstChild ? el.firstChild.offsetWidth + 10 : 1
    setCarouselIndex(Math.round(el.scrollLeft / cardWidth))
  }

  // Real gap found live-testing: this only ever loaded once on mount - a
  // sponsor who paid and got scheduled on /sponsor-pay would never see
  // their ad appear back on Home without a full page reload, since the
  // explicit "Refresh" button below never touched this. Pulled out of the
  // effect so that button (and pull-to-refresh) can call it too.
  async function loadCarousel() {
    const now = new Date().toISOString()
    // Same hardcoded-for-now ('HK','Global') filter as patient_notices -
    // every patient is HK-based until patients carry their own location.
    const { data } = await supabase.from('home_carousel_items').select('*')
      .eq('active', true).in('location', ['HK','Global']).order('display_order')
    // Scheduling window checked client-side, not in the query - keeps
    // this simple to read and the table is small (a handful of cards,
    // not thousands of rows).
    setCarouselItems((data||[]).filter(c => (!c.starts_at || c.starts_at <= now) && (!c.ends_at || c.ends_at >= now)))
  }
  useEffect(() => { loadCarousel() }, [])

  // Real call: "shouldn't the refresh include everything" - it didn't.
  // Every one of Home's own data sources, in one place, so neither the
  // explicit Refresh button nor pull-to-refresh can drift out of sync
  // with what Home actually loads again as screens get added later.
  async function refreshHomeData() {
    await Promise.all([
      loadDoctorMessages(), loadQueueStatus(), loadCarousel(),
      loadHomeAccessRequests(homePatientId), loadPendingGuardianRequests(patient?.id),
      loadInquiryMessageSummary(homePatientId), loadNextCalendarEvent(), loadHomeNotices(),
      loadDismissedAlertKeys(), loadBumpDueDate(), loadRecentShareUploads(homePatientId), onRefreshData?.(),
    ])
  }

  function msgThreadKey(m) { return m.thread_id || m.id }

  async function loadDoctorMessages() {
    setMessagesLoading(true)
    const medsaId = patient?.medsa_id
    if (!medsaId) { setMessagesLoading(false); return [] }
    const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
    if (!patientRow) { setMessagesLoading(false); return [] }
    setHomePatientId(patientRow.id)
    // Only load messages from the last 90 days - older ones are cleaned up
    // by a scheduled job (see schema_message_expiry.sql) so this doesn't
    // grow unbounded in storage.
    const cutoff = new Date(Date.now() - 90*24*60*60*1000).toISOString()
    const { data } = await supabase.from('patient_messages').select('*').eq('patient_id', patientRow.id).gte('created_at', cutoff).order('created_at',{ascending:false})
    setDoctorMessages(data||[])
    setMessagesLoading(false)
    return data||[]
  }

  useEffect(() => { loadDoctorMessages() }, [patient?.medsa_id])

  // The hero QR below and the Emergency Card are deliberately the SAME
  // code (emergency_card_token), not two separate ones - a plain camera
  // opens it as a URL and lands on the public emergency page; Medsa's own
  // scanners (ClinicOps/referral/share) read the same text and resolve it
  // straight to the patient instead (see lib/scannedPatientCode.js). That
  // only works if every patient has a token on file, not just the ones
  // who opted into the Emergency Card - generate one lazily here,
  // independent of emergency_card_active/consent, which still (and only)
  // gate whether the public page actually shows anything for it.
  useEffect(() => {
    if (!patient?.id || patient?.emergency_card_token) return
    const token = typeof crypto!=='undefined' && crypto.randomUUID ? crypto.randomUUID().replace(/-/g,'') : Math.random().toString(36).slice(2)+Date.now().toString(36)
    supabase.from('patients').update({ emergency_card_token: token }).eq('id', patient.id).then(() => onPatientUpdated && onPatientUpdated())
  }, [patient?.id, patient?.emergency_card_token])

  async function loadHomeAccessRequests(patientRowId) {
    if (!patientRowId) { setHomeAccessRequestsLoading(false); return }
    // Real bug found going through your own test run: this table's
    // timestamp column is requested_at, not created_at - ordering by a
    // column that doesn't exist made Postgres return an error every
    // time, which supabase-js surfaces as data:null, so this silently
    // fell back to an empty list no matter how many real pending
    // requests existed. The banner never had a chance to render.
    const { data } = await supabase.from('record_access_requests').select('*').eq('patient_id', patientRowId).eq('status','pending').order('requested_at',{ascending:false})
    setHomeAccessRequests(data||[])
    setHomeAccessRequestsLoading(false)
  }
  useEffect(() => { loadHomeAccessRequests(homePatientId) }, [homePatientId])

  // Real request: a file a clinic sends in via /share (Medsa Share) used
  // to land silently under Uploads with nothing telling the patient it
  // had even arrived - same 14-day recency window as the claim alert
  // above, sourced from the same external_share_requests row /share
  // itself writes on a successful upload.
  const [recentShareUploads, setRecentShareUploads] = useState([])
  async function loadRecentShareUploads(patientRowId) {
    if (!patientRowId) { setRecentShareUploads([]); return }
    const cutoff = new Date(Date.now() - 14*24*60*60*1000).toISOString()
    const { data } = await supabase.from('external_share_requests').select('*')
      .eq('patient_id', patientRowId).eq('direction', 'upload').eq('status', 'fulfilled')
      .gte('responded_at', cutoff).order('responded_at', { ascending: false })
    setRecentShareUploads(data || [])
  }
  useEffect(() => { loadRecentShareUploads(homePatientId) }, [homePatientId])

  async function handleHomeAccessDecision(req, approve) {
    // Real gap found live-testing: approving this request only ever
    // flipped status to 'approved' - nothing translated that into an
    // actual access grant anywhere, so a doctor who got approved still
    // couldn't see anything (ClinicOps checks appointment_intake's own
    // window, which this table was never wired into). access_window_start/
    // expires_at are set by the STAFF side at request time now (scoped to
    // the specific appointment this was actually requested for - see
    // handleRequestAccess in ClinicOpsApp.jsx), not here - approving just
    // flips status, same as before; it's what makes that pre-set window
    // actually count (see checkApprovedAccessRequest in ClinicOpsApp.jsx).
    await supabase.from('record_access_requests').update({ status: approve?'approved':'denied', resolved_at:new Date().toISOString() }).eq('id', req.id)
    const remaining = homeAccessRequests.filter(r=>r.id!==req.id)
    setHomeAccessRequests(remaining)
    if (remaining.length===0) setShowAccessRequestsModal(false)
  }

  async function loadPendingGuardianRequests(adultPatientId) {
    if (!adultPatientId) return
    const { data } = await supabase.from('dependent_invite_codes')
      .select('*, patients:dependent_patient_id(full_name, preferred_name)')
      .eq('created_by_guardian_id', adultPatientId).eq('status','requested')
      .order('claim_requested_at',{ascending:false})
    setPendingGuardianRequests(data||[])
  }
  useEffect(() => { loadPendingGuardianRequests(patient?.id) }, [patient?.id])

  async function handleDenyGuardianRequest(req) {
    await supabase.from('dependent_invite_codes').update({ status:'denied', denied_at:new Date().toISOString() }).eq('id', req.id)
    const remaining = pendingGuardianRequests.filter(r=>r.id!==req.id)
    setPendingGuardianRequests(remaining)
    if (remaining.length===0) setShowGuardianRequestsModal(false)
  }

  // Unread messages on the patient's own insurance inquiries (agent or
  // underwriter replies) - same shared inquiry_messages thread the My
  // Inquiries tab reads/writes, surfaced here too so a reply doesn't sit
  // invisible until the patient happens to reopen that specific inquiry.
  const [inquiryThreadsUnread,setInquiryThreadsUnread]=useState([]) // [{inquiryId, planName, companyName, count, preview, createdAt}]
  async function loadInquiryMessageSummary(patientRowId) {
    if (!patientRowId) return
    const { data: myInquiries } = await supabase.from('plan_inquiries')
      .select('id, insurance_plans(plan_name, company_name)').eq('patient_id', patientRowId)
    const ids = (myInquiries||[]).map(i=>i.id)
    if (ids.length===0) { setInquiryThreadsUnread([]); return }
    const { data: unreadMsgs } = await supabase.from('inquiry_messages').select('inquiry_id, body, attachment_name, created_at')
      .in('inquiry_id', ids).eq('read_by_patient', false).order('created_at',{ascending:true})
    const byInquiry = {}
    for (const m of (unreadMsgs||[])) {
      if (!byInquiry[m.inquiry_id]) byInquiry[m.inquiry_id] = { count: 0, preview: null, createdAt: m.created_at }
      byInquiry[m.inquiry_id].count += 1
      byInquiry[m.inquiry_id].preview = m.body || (m.attachment_name ? `📎 ${m.attachment_name}` : '')
      // Latest message's own timestamp, not the first - this is what
      // sorts the merged "Messages" list below, same as a doctor thread's
      // own latest-message-wins ordering (doctorThreadsLatestFirst).
      byInquiry[m.inquiry_id].createdAt = m.created_at
    }
    const planById = Object.fromEntries((myInquiries||[]).map(i=>[i.id, i.insurance_plans]))
    setInquiryThreadsUnread(Object.entries(byInquiry).map(([inquiryId, v]) => ({
      inquiryId, count: v.count, preview: v.preview, createdAt: v.createdAt,
      planName: planById[inquiryId]?.plan_name, companyName: planById[inquiryId]?.company_name,
    })))
  }
  const inquiryUnreadTotal = inquiryThreadsUnread.reduce((sum,t)=>sum+t.count, 0)

  // One entry per conversation, latest message first - this feeds both the
  // message board list and the urgent banner at the top.
  const doctorThreadsLatestFirst = Object.values(
    doctorMessages.reduce((acc,m)=>{
      const key = msgThreadKey(m)
      if (!acc[key] || new Date(m.created_at) > new Date(acc[key].created_at)) acc[key] = m
      return acc
    }, {})
  ).sort((a,b)=>new Date(b.created_at)-new Date(a.created_at))

  const urgentMessages = doctorThreadsLatestFirst.filter(m=>m.urgent && !m.read_by_patient)

  // One flat "Messages" list now, per your call - a doctor's message and
  // a reply on an insurance inquiry are both just a message, not two
  // categories a patient has to mentally sort between. Merged and sorted
  // by whichever is actually most recent, not shown as two separate
  // blocks each in their own order.
  const combinedMessages = [
    ...doctorThreadsLatestFirst.map(m=>({ kind:'doctor', key:`doctor:${m.id}`, createdAt:m.created_at, unread:!m.read_by_patient, data:m })),
    ...inquiryThreadsUnread.map(t=>({ kind:'inquiry', key:`inquiry:${t.inquiryId}`, createdAt:t.createdAt, unread:true, data:t })),
  ].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt))
  // Excludes urgent unread doctor messages - those already get their own
  // red banner above, so this count never double-announces the same thing.
  const totalUnreadMessages = doctorThreadsLatestFirst.filter(m=>!m.read_by_patient && !m.urgent).length + inquiryUnreadTotal

  useEffect(() => { loadInquiryMessageSummary(homePatientId) }, [homePatientId])

  // Real gap found live-testing: approving or declining a policy
  // (pages/api/underwriter/decide.js) only ever posted into that one
  // inquiry's own message thread - nothing surfaced on Home the way a
  // claim decision already does (see recentClaim below), so a patient
  // had no reason to think to go look unless they happened to reopen
  // that specific inquiry. Same 14-day window as recentClaim.
  const [recentPolicyDecisions,setRecentPolicyDecisions]=useState([])
  useEffect(() => {
    if (!homePatientId) { setRecentPolicyDecisions([]); return }
    supabase.from('agent_policies').select('id, plan_name, status, underwriter_status, underwriter_decided_at, underwriter_decision_reason')
      .eq('patient_id', homePatientId).in('underwriter_status', ['approved','declined'])
      .gt('underwriter_decided_at', new Date(Date.now()-14*24*60*60*1000).toISOString())
      .order('underwriter_decided_at', { ascending: false })
      .then(({ data }) => setRecentPolicyDecisions(data || []))
  }, [homePatientId])

  function getThreadFrom(list, m) {
    const key = msgThreadKey(m)
    return list.filter(x=>msgThreadKey(x)===key).sort((a,b)=>new Date(a.created_at)-new Date(b.created_at))
  }

  async function handleOpenDoctorMsg(m) {
    const thread = getThreadFrom(doctorMessages, m)
    setOpenThread(thread)
    const unreadIds = thread.filter(x=>!x.read_by_patient).map(x=>x.id)
    if (unreadIds.length>0) {
      await supabase.from('patient_messages').update({ read_by_patient: true }).in('id', unreadIds)
      setDoctorMessages(prev=>prev.map(x=>unreadIds.includes(x.id)?{...x,read_by_patient:true}:x))
    }
  }

  async function handleDeleteConversation(m) {
    // Unlike the single-message delete, this removes the whole thread -
    // the doctor's messages included - since deleting "this row" on the
    // board is naturally understood as deleting the whole conversation.
    const thread = getThreadFrom(doctorMessages, m)
    await supabase.from('patient_messages').delete().in('id', thread.map(x=>x.id))
    loadDoctorMessages()
    if (openThread && msgThreadKey(openThread[0])===msgThreadKey(m)) setOpenThread(null)
  }

  async function loadQueueStatus() {
    const medsaId = patient?.medsa_id
    if (!medsaId) return
    const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
    if (!patientRow) return

    // 'in_room' was never a real clinic_queue status (ClinicOps only ever
    // writes waiting/serving/done/no_show) - this meant the moment a
    // patient was actually called in (status flips to 'serving'), this
    // query found nothing and the whole banner silently vanished instead
    // of showing they're now being seen.
    //
    // Also scoped to TODAY - there was no date bound here at all before,
    // so a queue ticket from a past day that never got explicitly marked
    // done/no_show (e.g. the doctor never submitted a consultation) kept
    // showing this patient as "checked in" and counting other patients
    // ahead of them forever, well past the day it actually happened.
    const dayStart = new Date(); dayStart.setHours(0,0,0,0)
    const dayEnd = new Date(); dayEnd.setHours(23,59,59,999)
    const { data: myEntry } = await supabase
      .from('clinic_queue')
      .select('*, institutions(name), appointments(scheduled_at)')
      .eq('patient_id', patientRow.id)
      .in('status', ['waiting','serving'])
      .gte('checked_in_at', dayStart.toISOString())
      .lte('checked_in_at', dayEnd.toISOString())
      .order('checked_in_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!myEntry) { setQueueStatus({ checkedIn:false }); return }

    if (myEntry.status === 'serving') {
      setQueueStatus({
        checkedIn: true, beingSeen: true, position: 0,
        ticket: myEntry.ticket, clinic: myEntry.institutions?.name || 'Clinic', doctor: myEntry.doctor_name || 'Unassigned',
      })
      return
    }

    // Same rule ClinicOps's own queue board uses (queuePosition there) -
    // an on-time/early booked patient queues near their appointment time
    // rather than pure check-in order, so this doesn't disagree with what
    // front desk is actually looking at. Also scoped to this patient's
    // own queue only, not every other doctor's line at this clinic -
    // counting institution-wide is what made this show inflated numbers
    // once a clinic runs more than one queue.
    const myCheckedInAt = new Date(myEntry.checked_in_at).getTime()
    const myApptTime = myEntry.appointments?.scheduled_at ? new Date(myEntry.appointments.scheduled_at).getTime() : null
    const myPosition = (myApptTime && myCheckedInAt <= myApptTime) ? myApptTime : myCheckedInAt

    let othersQuery = supabase.from('clinic_queue').select('checked_in_at, appointments(scheduled_at)')
      .eq('status', 'waiting').neq('id', myEntry.id)
    othersQuery = myEntry.queue_id
      ? othersQuery.eq('queue_id', myEntry.queue_id)
      : othersQuery.eq('institution_id', myEntry.institution_id).is('queue_id', null)
    const { data: others } = await othersQuery

    const aheadCount = (others||[]).filter(o => {
      const oCheckedInAt = new Date(o.checked_in_at).getTime()
      const oApptTime = o.appointments?.scheduled_at ? new Date(o.appointments.scheduled_at).getTime() : null
      const oPosition = (oApptTime && oCheckedInAt <= oApptTime) ? oApptTime : oCheckedInAt
      return oPosition < myPosition
    }).length

    setQueueStatus({
      checkedIn: true, beingSeen: false,
      position: aheadCount,
      ticket: myEntry.ticket,
      clinic: myEntry.institutions?.name || 'Clinic',
      doctor: myEntry.doctor_name || 'Unassigned',
    })
  }

  useEffect(() => {
    loadQueueStatus()
    // Tightened from 30s - a 30s-stale "people ahead of you" banner right
    // after the doctor actually submits the consultation reads as stuck,
    // even though the underlying data is already correct by then. Also
    // refetch the moment the tab/app comes back to the foreground,
    // instead of waiting out whatever's left of the current interval.
    const interval = setInterval(loadQueueStatus, 10000)
    const onVisible = () => { if (document.visibilityState==='visible') loadQueueStatus() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearInterval(interval); document.removeEventListener('visibilitychange', onVisible) }
  }, [patient?.medsa_id])

  // Lifted out of the Message board's render so the same list can also
  // drive the top swipe-up bubble below - was an inline IIFE computed
  // only where the board rendered, which is too late to also show the
  // newest one up top the moment it appears.
  const realAlerts = []
  // Real upcoming appointment reminder - within the next 48 hours,
  // replacing a hardcoded "Dr Chan, Room 3B" that showed for every
  // patient regardless of what was actually scheduled.
  const soonAppt = appointments.find(a => {
    const t = new Date(a.scheduled_at).getTime()
    return t > Date.now() && t < Date.now() + 48*60*60*1000 && a.status !== 'cancelled'
  })
  if (soonAppt) realAlerts.push({
    key:`appt:${soonAppt.id}`,
    dot:'#d4a017',
    title: isEn?`Reminder: Dr ${soonAppt.doctor_name||'—'} — ${new Date(soonAppt.scheduled_at).toLocaleString('en-HK',{weekday:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}`:`提醒：${soonAppt.doctor_name||'—'}醫生`,
    body: isEn?`${soonAppt.department||'Clinic'} appointment.`:`${soonAppt.department||'診所'}預約。`,
  })
  // Generic calendar-event reminder (used to be MCHC-only, see the
  // comment on nextCalendarEvent above) - same "upcoming within N
  // days" shape as the clinic appointment reminder above. Real bug
  // found reviewing this: it had no lower bound, so an event kept
  // showing as a "reminder" for days after it had already passed.
  if (nextCalendarEvent) {
    const t = new Date(nextCalendarEvent.event_at).getTime()
    if (t > Date.now() && t - Date.now() < 7*24*60*60*1000) realAlerts.push({
      key:`calendarevent:${nextCalendarEvent.id}`,
      dot:C.amber,
      title: isEn?`${nextCalendarEvent.title} — ${new Date(nextCalendarEvent.event_at).toLocaleString('en-HK',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}`:`${nextCalendarEvent.title} — ${new Date(nextCalendarEvent.event_at).toLocaleString('zh-HK',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}`,
      body: nextCalendarEvent.note || (isEn?'From your Calendar.':'來自您的日曆。'),
    })
  }
  // Real recently-approved/settled claim, replacing a hardcoded
  // fake claim number and dollar amount. Only for 14 days after
  // adjudication, so an old approval doesn't sit here forever.
  const recentClaim = [...claims].filter(c=>['approved','settled'].includes(c.status)
      && Date.now() - new Date(c.adjudicated_at||c.submitted_at).getTime() < 14*24*60*60*1000)
    .sort((a,b)=>new Date(b.adjudicated_at||b.submitted_at)-new Date(a.adjudicated_at||a.submitted_at))[0]
  if (recentClaim) realAlerts.push({
    key:`claim:${recentClaim.id}`,
    dot:themeAccent,
    title: isEn?'Insurance claim approved':'保險索賠已批准',
    body: isEn?`Claim ${recentClaim.claim_ref} — HK$${recentClaim.insurer_covered_amount||recentClaim.amount} approved.`:`索賠 ${recentClaim.claim_ref} 已批准。`,
  })
  // Real gap this closes: policy approve/decline never showed
  // here before - see recentPolicyDecisions above.
  recentPolicyDecisions.forEach(p => realAlerts.push({
    key:`policy:${p.id}`,
    dot: p.underwriter_status==='approved'?themeAccent:C.red,
    title: isEn
      ? (p.underwriter_status!=='approved'?'Policy declined':p.status==='active'?'Policy active':'Policy approved')
      : (p.underwriter_status!=='approved'?'保單已被拒絕':p.status==='active'?'保單已生效':'保單已批核'),
    body: p.underwriter_status!=='approved'
      ? (isEn?`${p.plan_name}${p.underwriter_decision_reason?` - ${p.underwriter_decision_reason}`:''}`:`${p.plan_name}${p.underwriter_decision_reason?` - ${p.underwriter_decision_reason}`:''}`)
      : p.status==='active'
        ? (isEn?`${p.plan_name} is now on file.`:`${p.plan_name}已記錄在案。`)
        : (isEn?`${p.plan_name} - your agent will be in touch to arrange payment.`:`${p.plan_name} - 您的代理將聯絡您安排付款。`),
  }))
  // Real gap this closes: a file a clinic sent via /share landed
  // silently under Uploads with no signal anywhere that it had
  // arrived - see recentShareUploads above.
  recentShareUploads.forEach(u => realAlerts.push({
    key:`shareupload:${u.id}`,
    dot:themeAccent,
    title: isEn?`${u.clinic_name||'A clinic'} sent a new file`:`${u.clinic_name||'診所'}傳送了新文件`,
    body: isEn?'Now under Uploads in your records.':'已存放在您記錄中的「上傳」。',
  }))
  // Admin-authored general advisories - see homeNotices above.
  homeNotices.forEach(n => realAlerts.push({
    key:`notice:${n.id}`,
    dot:C.red,
    title: isEn?n.title_en:n.title_zh,
    body: isEn?n.body_en:n.body_zh,
  }))
  const activeAlerts = realAlerts.filter(a => !dismissedAlertKeys.has(a.key))

  // Reports a single combined count up to the app shell's bell icon -
  // this is the one place that already computes every piece (alerts,
  // doctor messages, insurance inquiry messages), so the shell doesn't
  // need its own separate queries just to show a badge number. Runs
  // whenever any of these change, including on refreshHomeData/polling.
  useEffect(() => {
    onNotificationCountChange?.(activeAlerts.length + urgentMessages.length + totalUnreadMessages)
  }, [activeAlerts.length, urgentMessages.length, totalUnreadMessages])

  return (
    <PullToRefresh onRefresh={refreshHomeData}>
    {/* Per your call: the newest alert now also pops up here, at the
        top of the screen, swipe-up (or tap ✕) to dismiss - same
        dismissal as the Message board entry below, which still lists
        everything undismissed, bubble or not. Board's own location is
        unchanged for now. */}
    {activeAlerts[0] && <AlertBubble key={activeAlerts[0].key} alert={activeAlerts[0]} isEn={isEn} onDismiss={dismissAlert}/>}
    <div style={{background:C.beige,flex:1,paddingBottom:'20px'}}>

      {/* A real, always-visible, clickable refresh - pull-to-refresh is
          a drag gesture that's unreliable on desktop/mouse and easy to
          miss even on touch. This works the same way every time,
          regardless of device. */}
      <div style={{display:'flex',justifyContent:'flex-end',padding:'10px 16px 0'}}>
        <div onClick={async()=>{ if(manualRefreshing) return; setManualRefreshing(true); await refreshHomeData(); setManualRefreshing(false) }} style={{display:'flex',alignItems:'center',gap:'5px',fontSize:'11px',color:C.textSub,cursor:'pointer'}}>
          <span style={{display:'inline-block',transition:'transform 0.5s',transform:manualRefreshing?'rotate(360deg)':'none'}}>{'⟳'}</span>
          {manualRefreshing?(isEn?'Refreshing…':'刷新中…'):(isEn?'Refresh':'刷新')}
        </div>
      </div>

      {pushBannerState==='offer' && (
        <div style={{margin:'0 16px 12px',background:themeAccentXLight,border:`0.5px solid ${themeAccentLight}`,borderRadius:'12px',padding:'12px 14px',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
          <div style={{fontSize:'12px',color:C.text,flex:1}}>{isEn?'Get notified the moment a clinic sends a file - even when the app is closed.':'診所傳送文件時即時通知您 - 即使應用程式已關閉。'}</div>
          <div style={{display:'flex',gap:'6px',flexShrink:0}}>
            <button onClick={handleEnablePush} style={{padding:'6px 10px',background:themeAccent,color:'#fff',border:'none',borderRadius:'8px',fontSize:'11px',fontWeight:600,cursor:'pointer'}}>{isEn?'Enable':'開啟'}</button>
            <span onClick={dismissPushBanner} style={{fontSize:'12px',color:C.textMuted,cursor:'pointer',padding:'6px 2px'}}>✕</span>
          </div>
        </div>
      )}
      {pushBannerState==='needs-install' && (
        <div style={{margin:'0 16px 12px',background:themeAccentXLight,border:`0.5px solid ${themeAccentLight}`,borderRadius:'12px',padding:'12px 14px'}}>
          <div style={{fontSize:'12px',color:C.text,marginBottom:'8px'}}>{isEn?'On iPhone, notifications only work once Medsa is added to your Home Screen: open the Share icon in Safari, then "Add to Home Screen" - then come back here and tap Enable again.':'在iPhone上，必須先將Medsa加到主畫面才能接收通知：在Safari點選「分享」圖示，然後「加入主畫面」，再回來點選開啟。'}</div>
          <span onClick={dismissPushBanner} style={{fontSize:'11px',color:themeAccent,cursor:'pointer',fontWeight:600}}>{isEn?'Got it':'知道了'}</span>
        </div>
      )}

      <div style={{padding:'0 16px'}}>
        <AdultTransferBanner isEn={isEn} patient={patient} onPatientUpdated={onPatientUpdated} onSwitchToPatient={onSwitchToPatient}/>
        <HkidReminderBanner isEn={isEn} patient={patient} onNav={onNav}/>
      </div>

      {/* ── Weekly pregnancy size-comparison card - real request: this
          used to be buried inside Account Settings → Medsa Bump, never
          visible just from opening the app. Shown right here whenever
          there's a current pregnancy on file. ── */}
      {/* Real bug found live-testing: this card hardcoded the old, too-
          light pink gradient (#F48FB1/#F8BBD0) directly, instead of
          reading it off ThemeContext like everything else - so the Bump
          contrast fix a few rounds back never touched it. Same accent
          tokens now. */}
      {bumpSizeComparison&&(
        <div onClick={()=>onNav&&onNav('bumphealth')} style={{margin:'14px 16px 0',background:`linear-gradient(135deg,${themeAccent} 0%,${themeAccentMid} 100%)`,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer'}}>
          <span style={{fontSize:'26px'}}>{bumpSizeComparison.emoji}</span>
          <div style={{flex:1}}>
            <div style={{fontSize:'11px',fontWeight:600,color:'rgba(255,255,255,0.9)'}}>{isEn?`Week ${bumpDisplayWeek}`:`第${bumpDisplayWeek}週`}</div>
            <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{isEn?`Your baby is about the size of ${bumpSizeComparison.en}`:`您的寶寶現時大約是${bumpSizeComparison.zh}的大小`}</div>
          </div>
          <span style={{color:'#fff',fontSize:'16px'}}>›</span>
        </div>
      )}

      {/* ── Urgent doctor messages — most prominent alert on the home screen ── */}
      {urgentMessages.length>0&&(
        <div onClick={()=>handleOpenDoctorMsg(urgentMessages[0])} style={{margin:'14px 16px 0',background:C.red,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer'}}>
          <span style={{fontSize:'20px'}}>⚠</span>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:700,color:'#fff'}}>{isEn?`${urgentMessages.length} urgent message${urgentMessages.length>1?'s':''} from your doctor`:`${urgentMessages.length}則來自醫生的緊急訊息`}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{urgentMessages[0].doctor_name} · {urgentMessages[0].subject||urgentMessages[0].body}</div>
          </div>
          <span style={{color:'#fff',fontSize:'16px'}}>›</span>
        </div>
      )}

      {/* ── Unread messages banner — real gap: the combined Messages
          section lived far down the page (past the carousel and quick-
          access tiles), so a reply from a doctor or an agent could sit
          unseen for a while. This surfaces the same count right at the
          top, same prominent-banner pattern as the blocks around it;
          urgent doctor messages above already get their own red banner,
          so this only ever counts what that one doesn't. Clicking
          scrolls straight to the full list below rather than duplicating
          it up here. ── */}
      {totalUnreadMessages>0&&(
        <div onClick={()=>onNotifOpenChange?.(true)} style={{margin:'14px 16px 0',background:themeAccent,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer',boxShadow:'0 2px 10px rgba(0,0,0,0.12)'}}>
          {/* Real gap found live-testing: the envelope glyph had no color
              set at all, so it rendered in the browser's default text
              color (near-black) against a solid-color banner where every
              other character was explicitly white - looked like a stray
              dark smudge. Given its own white circular badge too, so this
              banner reads as a notification, not just another flat tab/
              chip in the same rounded-rectangle shape as everything else
              on Home. */}
          <div style={{position:'relative',width:'32px',height:'32px',flexShrink:0}}>
            <div style={{width:'32px',height:'32px',borderRadius:'50%',background:'rgba(255,255,255,0.25)',display:'flex',alignItems:'center',justifyContent:'center'}}>
              <span style={{fontSize:'17px',color:'#fff',fontWeight:700}}>✉</span>
            </div>
            {/* A number on the icon itself, same corner-badge pattern as a
                phone app icon - the line of text next to it already said
                the count, this makes it readable at a glance too. */}
            <span style={{position:'absolute',top:'-4px',right:'-4px',minWidth:'16px',height:'16px',padding:'0 3px',borderRadius:'8px',background:'#fff',color:themeAccent,fontSize:'10px',fontWeight:700,display:'flex',alignItems:'center',justifyContent:'center'}}>{totalUnreadMessages>99?'99+':totalUnreadMessages}</span>
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:700,color:'#fff'}}>{isEn?`${totalUnreadMessages} unread message${totalUnreadMessages>1?'s':''}`:`${totalUnreadMessages}則未讀訊息`}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{isEn?'Tap to view':'點擊查看'}</div>
          </div>
          <span style={{color:'#fff',fontSize:'16px',fontWeight:700}}>›</span>
        </div>
      )}

      {/* ── Pending clinic access requests — ahead-of-visit record access ── */}
      {!homeAccessRequestsLoading&&homeAccessRequests.length>0&&(
        <div onClick={()=>setShowAccessRequestsModal(true)} style={{margin:'14px 16px 0',background:C.amber,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer'}}>
          <span style={{fontSize:'20px'}}>◇</span>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:700,color:'#fff'}}>{isEn?`${homeAccessRequests.length} clinic${homeAccessRequests.length>1?'s':''} requesting record access`:`${homeAccessRequests.length}間診所要求查看記錄`}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{homeAccessRequests[0].requesting_clinic||homeAccessRequests[0].requesting_staff}{homeAccessRequests[0].reason?` · ${homeAccessRequests[0].reason}`:''}</div>
          </div>
          <span style={{color:'#fff',fontSize:'16px'}}>›</span>
        </div>
      )}

      {/* ── Dependent guardian access requests — the two-stage invite handshake ── */}
      {pendingGuardianRequests.length>0&&(
        <div onClick={()=>setShowGuardianRequestsModal(true)} style={{margin:'14px 16px 0',background:C.amber,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px',cursor:'pointer'}}>
          <span style={{fontSize:'20px'}}>◇</span>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:700,color:'#fff'}}>{isEn?`${pendingGuardianRequests.length} caregiver access request${pendingGuardianRequests.length>1?'s':''}`:`${pendingGuardianRequests.length}項照顧者存取請求`}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{pendingGuardianRequests[0].claim_requested_by_name} - {pendingGuardianRequests[0].patients?.preferred_name||pendingGuardianRequests[0].patients?.full_name}</div>
          </div>
          <span style={{color:'#fff',fontSize:'16px'}}>›</span>
        </div>
      )}

      {/* ── Live queue position — shown only while checked in at a clinic ── */}
      {queueStatus.checkedIn&&(
        <div style={{margin:'14px 16px 0',background:C.navy,borderRadius:'14px',padding:'14px 16px',display:'flex',alignItems:'center',gap:'12px'}}>
          <div style={{width:44,height:44,borderRadius:'12px',background:'rgba(255,255,255,0.15)',display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',flexShrink:0}}>
            {queueStatus.beingSeen
              ? <div style={{fontSize:'20px'}}>◉</div>
              : <><div style={{fontSize:'16px',fontWeight:800,color:'#fff',lineHeight:1}}>{queueStatus.position}</div><div style={{fontSize:'8px',color:'rgba(255,255,255,0.7)'}}>{isEn?'ahead':'位在前'}</div></>}
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{queueStatus.beingSeen ? (isEn?'You’re being seen now':'您正在接受診症') : (isEn?`${queueStatus.position} people ahead of you`:`您前面有${queueStatus.position}位`)}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.7)',marginTop:'2px'}}>{queueStatus.ticket} · {queueStatus.clinic} · {queueStatus.doctor}</div>
          </div>
        </div>
      )}

      {/* ── Emergency card reminder banner (shown until consented) ── */}
      {!emergencyConsented&&(
        <div onClick={onOpenEmergencySetup} style={{margin:'14px 16px 0',background:'linear-gradient(135deg,#D9534F 0%,#B5677A 100%)',borderRadius:'14px',padding:'14px 16px',cursor:'pointer',display:'flex',alignItems:'center',gap:'12px'}}>
          <div style={{width:36,height:36,background:'rgba(255,255,255,0.2)',borderRadius:'10px',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'18px',flexShrink:0}}>🛡️</div>
          <div style={{flex:1}}>
            <div style={{fontSize:'13px',fontWeight:700,color:'#fff'}}>{isEn?'Set up your emergency card':'設置緊急健康卡'}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{isEn?'Let verified EMS access your critical info instantly on scan':'讓緊急人員即時掃描獲取您的關鍵資訊'}</div>
          </div>
          <span style={{color:'rgba(255,255,255,0.8)',fontSize:'18px'}}>›</span>
        </div>
      )}

      {/* ── QR Health Passport — hero element ── */}
      <div onClick={()=>onNav('editprofile')} style={{margin:'14px 16px 0',background:`linear-gradient(135deg,${themeAccent} 0%,${themeAccentMid} 100%)`,borderRadius:'16px',padding:'20px',cursor:'pointer'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'16px'}}>
          <div>
            <div style={{fontSize:'17px',fontWeight:500,color:'#fff'}}>{isEn?`Good morning, ${patient?.preferred_name || patient?.full_name?.split(',')[1]?.trim() || patient?.full_name?.split(' ')[0] || 'there'}`:`早晨，${patient?.preferred_name || patient?.full_name || ''}`}</div>
            <div style={{fontSize:'13px',color:'rgba(255,255,255,0.8)',marginTop:'2px'}}>{isEn?'Your health passport':'您的健康護照'}</div>
            <div style={{fontSize:'10px',color:'rgba(255,255,255,0.6)',marginTop:'6px',letterSpacing:'1px'}}>{patient?.medsa_id||'—'} · Verified ✓</div>
            {onOpenSignUp&&<div onClick={(e)=>{e.stopPropagation();onOpenSignUp()}} style={{fontSize:'10px',color:'rgba(255,255,255,0.7)',marginTop:'6px',textDecoration:'underline',cursor:'pointer'}}>{isEn?'Not you? Claim or register a profile':'不是您？認領或註冊個人檔案'}</div>}
          </div>
          {/* Emergency card status badge */}
          <div onClick={(e)=>{e.stopPropagation();onOpenEmergencySetup()}} style={{cursor:'pointer'}}>
            {emergencyConsented
              ?<span style={{fontSize:'10px',background:'rgba(255,255,255,0.2)',color:'#fff',padding:'4px 10px',borderRadius:'20px',fontWeight:600,display:'flex',alignItems:'center',gap:'4px'}}><span style={{width:6,height:6,borderRadius:'50%',background:'#7fff7f',display:'inline-block'}}/>Emergency card ✓</span>
              :<span style={{fontSize:'10px',background:'rgba(255,180,0,0.3)',color:'#ffe066',padding:'4px 10px',borderRadius:'20px',fontWeight:600}}>Emergency card — set up ›</span>
            }
          </div>
        </div>
        {/* QR Code — large and centred, the hero. Real and scannable - NOT
            decorative (it used to be a static SVG mockup encoding
            nothing). Same code as the Emergency Card, not a second one -
            a plain camera opens it as a URL and lands on the public
            emergency page; Medsa's own scanners (ClinicOps/share/
            referral-portal) read the same text and resolve it straight
            to this patient instead (lib/scannedPatientCode.js). Same
            api.qrserver.com pattern already used for the emergency card
            elsewhere in this file - no new dependency. */}
        <div style={{background:'#fff',borderRadius:'14px',padding:'20px',display:'flex',flexDirection:'column',alignItems:'center',gap:'12px'}}>
          {patient?.emergency_card_token && typeof window!=='undefined'
            ? <img src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(`${window.location.origin}/emergency?t=${patient.emergency_card_token}`)}`} alt="Your Medsa QR code" width={140} height={140}/>
            : <svg width="140" height="140" viewBox="0 0 48 48" fill="none">
                <rect x="2" y="2" width="18" height="18" rx="2" fill={themeAccent}/><rect x="6" y="6" width="10" height="10" rx="1" fill="white"/>
                <rect x="28" y="2" width="18" height="18" rx="2" fill={themeAccent}/><rect x="32" y="6" width="10" height="10" rx="1" fill="white"/>
                <rect x="2" y="28" width="18" height="18" rx="2" fill={themeAccent}/><rect x="6" y="32" width="10" height="10" rx="1" fill="white"/>
                <rect x="28" y="28" width="4" height="4" fill={themeAccent}/><rect x="34" y="28" width="4" height="4" fill={themeAccent}/>
                <rect x="40" y="28" width="6" height="4" fill={themeAccent}/><rect x="28" y="34" width="6" height="4" fill={themeAccent}/>
                <rect x="36" y="34" width="4" height="4" fill={themeAccent}/><rect x="28" y="40" width="4" height="6" fill={themeAccent}/>
                <rect x="34" y="42" width="12" height="4" fill={themeAccent}/>
              </svg>}
          <div style={{textAlign:'center'}}>
            <div style={{fontSize:'12px',fontWeight:600,color:C.text}}>{isEn?'Show this to any Medsa-registered provider':'向任何Medsa註冊醫療人員出示'}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{isEn?'They see what their role permits · You control the rest':'他們只看到其職責所允許的內容'}</div>
          </div>
        </div>
      </div>
      <div onClick={onOpenShare} style={{margin:'10px 16px 0',background:C.card,borderRadius:'12px',padding:'12px 14px',cursor:'pointer',display:'flex',alignItems:'center',gap:'10px'}}>
        <span style={{fontSize:'16px',color:C.textSub}}>{'\u25c7'}</span>
        <div style={{flex:1}}>
          <div style={{fontSize:'12px',fontWeight:600}}>{isEn?'Share for this visit':'為此次診症分享'}</div>
          <div style={{fontSize:'11px',color:C.textMuted}}>{isEn?"For a clinic that doesn't use Medsa - choose what to share":'為未使用Medsa的診所選擇分享內容'}</div>
        </div>
        <span style={{color:C.textMuted,fontSize:'14px'}}>{'\u203a'}</span>
      </div>

{carouselItems.length>0&&<div style={{margin:'14px 0 0'}}>
  <div ref={carouselScrollRef} onScroll={handleCarouselScroll} style={{overflowX:'auto',display:'flex',gap:'10px',padding:'0 16px',scrollSnapType:'x mandatory'}}>
    {carouselItems.map(item=>(
      // Tapping always opens the in-app article now - an outbound link
      // is a call-to-action button inside that article, not something
      // that yanks you out of the app the instant you tap the card.
      <div key={item.id} onClick={()=>setOpenCarouselItem(item)}
        style={{flex:'0 0 82%',maxWidth:280,scrollSnapAlign:'start',cursor:'pointer',borderRadius:'14px',overflow:'hidden',background:C.cream,border:`0.5px solid ${C.border}`}}>
        {item.image_url&&<img src={item.image_url} alt="" style={{width:'100%',height:110,objectFit:'cover',display:'block'}}/>}
        <div style={{padding:'12px 14px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px'}}>
            <span style={{fontSize:'9px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.5px',color:item.item_type==='ad'?C.amber:themeAccent}}>{item.item_type==='ad'?(item.sponsor_name?`Sponsored · ${item.sponsor_name}`:'Sponsored'):'Newsletter'}</span>
          </div>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'2px'}}>{item.title}</div>
          {item.subtitle&&<div style={{fontSize:'11px',color:C.textSub,lineHeight:1.4}}>{item.subtitle}</div>}
        </div>
      </div>
    ))}
  </div>
  {/* Scroll-position dots - the card width leaves a deliberate peek of
      the next card, but a swipeable row with no indicator at all still
      reads as "only however many fit on screen," not "swipe for more." */}
  {carouselItems.length>1&&<div style={{display:'flex',justifyContent:'center',gap:'5px',marginTop:'8px'}}>
    {carouselItems.map((item,i)=>(
      <div key={item.id} style={{width:6,height:6,borderRadius:'50%',background:i===carouselIndex?themeAccent:C.border}}/>
    ))}
  </div>}
</div>}

      <SecLabel>{isEn?'Your health':'您的健康'}</SecLabel>
      <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px',padding:'0 16px'}}>
        {[
          {key:'records',icon:'records',label:isEn?'Medical records':'醫療記錄',sub:isEn?'History, vaccinations, share':'病歷、疫苗、分享',bg:themeAccentLight,badge:null},
          {key:'insurance',icon:'insurance',label:isEn?'Insurance':'保險',sub:isEn?'Plans, claims, agents':'計劃、索賠、代理人',bg:themeAccentLight,badge:inquiryUnreadTotal>0?String(inquiryUnreadTotal):null},
          {key:'prescriptions',icon:'prescriptions',label:isEn?'Prescriptions':'處方',sub:isEn?'Meds, drug info':'藥物、資訊',bg:themeAccentLight,badge:null},
          {key:'calendar',icon:'calendar',label:isEn?'Calendar':'日曆',sub:isEn?'Appointments, alarms':'預約、提醒',bg:themeAccentLight,badge:'1'},
          // Only shown while switched into a child dependent's own profile -
          // growth/feeding tracking (and the Blue-Book-style combined
          // record below) doesn't make sense on the adult account or a
          // non-child dependent.
          ...(patient?.account_type==='kids' && (patient?.dependent_relationship==null||patient?.dependent_relationship==='child') ? [
            {key:'kidsgrowth',icon:'growth',label:isEn?'Growth & feeding':'生長與餵養',sub:isEn?'Weight, height, milk log':'體重、身高、餵奶記錄',bg:themeAccentLight,badge:null},
          ] : []),
          // Only shown while Bump is active on the main account - never
          // makes sense on a dependent profile (never pregnant, same
          // reasoning as the pink theme itself).
          ...(bumpActive ? [
            {key:'bumphealth',icon:'pulse',label:isEn?'Pregnancy health log':'孕期健康記錄',sub:isEn?'Blood pressure, glucose, kicks':'血壓、血糖、胎動',bg:themeAccentLight,badge:null},
            {key:'bumpcohort',icon:'family',label:isEn?'Birth club':'待產小組',sub:isEn?'Chat with your due-month cohort':'與同月預產家長交流',bg:themeAccentLight,badge:null},
          ] : []),
        ].map(item=>(
          <div key={item.key} onClick={()=>onNav(item.key)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px',cursor:'pointer',position:'relative'}}>
            <div style={{width:36,height:36,background:item.bg,borderRadius:'10px',display:'flex',alignItems:'center',justifyContent:'center',marginBottom:'10px',color:themeAccent}}><Icon name={item.icon}/></div>
            <div style={{fontSize:'13px',fontWeight:500,marginBottom:'3px'}}>{item.label}</div>
            <div style={{fontSize:'11px',color:C.textSub,lineHeight:1.4}}>{item.sub}</div>
            {item.badge&&<span style={{position:'absolute',top:10,right:10,background:C.red,color:'#fff',fontSize:'10px',width:18,height:18,borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center'}}>{item.badge}</span>}
          </div>
        ))}
      </div>
      {/* Community bubble - pulled out of the list below into its own
          floating pill so it's not missed the way it was buried as just
          another row. Not shown on a Kids profile - your call, a product-
          review board for adult supplements/products isn't relevant on a
          child's own profile. */}
      {COMMUNITY_ENABLED && !(patient?.account_type==='kids' && (patient?.dependent_relationship==null||patient?.dependent_relationship==='child')) && <div style={{padding:'4px 16px 4px'}}>
        <div onClick={()=>onNav('forum')} style={{background:`linear-gradient(135deg, ${themeAccent} 0%, ${themeAccentMid} 100%)`,borderRadius:'999px',padding:'14px 20px',cursor:'pointer',display:'flex',alignItems:'center',gap:'12px',boxShadow:'0 4px 14px rgba(0,0,0,0.18)'}}>
          <div style={{width:38,height:38,background:'rgba(255,255,255,0.2)',borderRadius:'50%',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',flexShrink:0}}><Icon name="community"/></div>
          <div style={{flex:1}}>
            <div style={{fontSize:'14px',fontWeight:700,color:'#fff'}}>{isEn?'Community':'社群'}</div>
            <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)'}}>{isEn?'Discuss supplements & products, anonymously':'匿名討論保健品與產品'}</div>
          </div>
          <span style={{color:'#fff',fontSize:'18px'}}>›</span>
        </div>
      </div>}
      <SecLabel>{isEn?'Find care & manage':'尋找醫療'}</SecLabel>
      <div style={{padding:'0 16px'}}>
        {[
          {key:'doctors',icon:'doctors',bg:themeAccentLight,label:isEn?'Doctors & clinics':'醫生與診所',sub:isEn?'Search, book, pay':'搜索、預約、付款'},
          {key:'ingredientscan',icon:'scan',bg:themeAccentLight,label:isEn?'Scan an ingredient label':'掃描成分標籤',sub:isEn?'Check against your allergies':'對照您的過敏記錄'},
          {key:'editprofile',icon:'alert',bg:themeAccentLight,label:isEn?'Emergency contact & allergies':'緊急聯絡人與過敏',sub:isEn?'Edit your info':'編輯您的資料'},
        ].map(item=>(
          <div key={item.key} onClick={()=>onNav(item.key)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'14px 16px',cursor:'pointer',display:'flex',alignItems:'center',gap:'14px',marginBottom:'10px'}}>
            <div style={{width:40,height:40,background:item.bg,borderRadius:'12px',display:'flex',alignItems:'center',justifyContent:'center',color:themeAccent,flexShrink:0}}><Icon name={item.icon}/></div>
            <div style={{flex:1}}><div style={{fontSize:'14px',fontWeight:500}}>{item.label}</div><div style={{fontSize:'12px',color:C.textSub}}>{item.sub}</div></div>
            <span style={{color:C.textMuted,fontSize:'18px'}}>›</span>
          </div>
        ))}
      </div>
      {/* Migrated into the bell icon's own panel (see notifOpen below),
          per your call - this used to live here as a permanent on-page
          board you had to scroll down to; the panel now covers it from
          any screen instead, so it's no longer duplicated in both
          places. */}
      <div style={{margin:'0 16px 16px',background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'12px 14px',display:'flex',gap:'10px',alignItems:'center'}}>
        <span style={{color:C.brown}}>◇</span>
        <div>
          <div style={{fontSize:'12px',fontWeight:600,color:C.brown}}>{isEn?'You control your records':'您掌控自己的記錄'}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{isEn?'Choose what each provider sees — anytime.':'隨時選擇每位醫療提供者可查看的內容。'}</div>
        </div>
      </div>

      {/* Notifications panel - the bell icon's target. Per your call this
          replaces the old always-on-page "Message board" Card above: same
          two sections (undismissed alerts, then the merged doctor/
          insurance-agent message list), reachable as a floating bubble
          anchored near the bell, not a full-height sidebar - redesigned
          per your reference (dropdown-style, blurred backdrop) but in
          Medsa's own white/themeAccent palette rather than the dark
          reference theme, which was a layout reference only. */}
      {/* Portal'd straight to <body> - this screen (HomeScreen) stays
          mounted but CSS-hidden (display:none) behind whichever other
          screen is actually showing, so the bell can open this panel's
          live data from anywhere; without the portal, the panel would
          render fine but inherit that same display:none and never
          actually show up while on another screen. */}
      {notifOpen&&typeof document!=='undefined'&&createPortal(
        <div style={{position:'fixed',inset:0,zIndex:310}} onClick={()=>onNotifOpenChange?.(false)}>
          <style>{`@keyframes notifPopIn{from{opacity:0;transform:scale(0.92) translateY(-10px)}to{opacity:1;transform:scale(1) translateY(0)}}@keyframes notifBackdropIn{from{opacity:0}to{opacity:1}}`}</style>
          <div style={{position:'absolute',inset:0,background:'rgba(255,255,255,0.35)',backdropFilter:'blur(10px)',WebkitBackdropFilter:'blur(10px)',animation:'notifBackdropIn 0.18s ease'}}/>
          {/* Positioned under the bell, which sits near the right edge of
              the app's own 440px-max-width centered column - re-centers
              on a wide (desktop) viewport, pins to the real edge on a
              phone-width one. */}
          <div onClick={e=>e.stopPropagation()} style={{position:'absolute',top:'62px',right:'max(16px, calc(50vw - 204px))',width:'min(90vw, 340px)',maxHeight:'min(72vh, 520px)',background:'#fff',borderRadius:'20px',overflow:'hidden',display:'flex',flexDirection:'column',boxShadow:'0 16px 44px rgba(0,0,0,0.2), 0 2px 10px rgba(0,0,0,0.08)',transformOrigin:'top right',animation:'notifPopIn 0.2s cubic-bezier(0.22,1,0.36,1)'}}>
            <div style={{padding:'14px 16px',display:'flex',alignItems:'center',justifyContent:'space-between',flexShrink:0,background:`linear-gradient(135deg,${themeAccent} 0%,${themeAccentMid} 100%)`}}>
              <div style={{fontSize:'14px',fontWeight:700,color:'#fff'}}>{isEn?'Notifications':'通知'}</div>
              <div onClick={()=>onNotifOpenChange?.(false)} style={{width:24,height:24,borderRadius:'50%',background:'rgba(255,255,255,0.22)',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',cursor:'pointer',fontSize:'12px'}}>✕</div>
            </div>
            <div style={{overflowY:'auto',flex:1,background:'#fff'}}>
              <div style={{background:themeAccentXLight,padding:'9px 16px',fontSize:'12px',fontWeight:600,color:themeAccent}}>◈ {isEn?'Alerts & updates':'警報與更新'}</div>
              {activeAlerts.length===0&&<div style={{padding:'16px',textAlign:'center',fontSize:'11px',color:C.textMuted}}>{isEn?'Nothing new.':'沒有新內容。'}</div>}
              {activeAlerts.map((m,i)=>(
                <div key={m.key||i} style={{padding:'10px 16px',borderBottom:`0.5px solid ${C.border}`,display:'flex',gap:'10px',alignItems:'flex-start'}}>
                  <div style={{width:8,height:8,borderRadius:'50%',background:m.dot,marginTop:'5px',flexShrink:0}}/>
                  <div style={{flex:1}}><div style={{fontSize:'12px',fontWeight:500}}>{m.title}</div><div style={{fontSize:'11px',color:C.textSub,marginTop:'2px',lineHeight:1.4}}>{m.body}</div></div>
                  <span onClick={()=>dismissAlert(m.key)} style={{fontSize:'12px',color:C.textMuted,cursor:'pointer',flexShrink:0}} title={isEn?'Dismiss':'關閉'}>✕</span>
                </div>
              ))}
              <div style={{background:themeAccentXLight,padding:'9px 16px',fontSize:'12px',fontWeight:600,color:themeAccent}}>◉ {isEn?'Messages':'訊息'}</div>
              {messagesLoading&&<div style={{padding:'16px',textAlign:'center',fontSize:'11px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div>}
              {!messagesLoading&&combinedMessages.length===0&&<div style={{padding:'16px',textAlign:'center',fontSize:'11px',color:C.textMuted}}>{isEn?'No messages yet.':'暫無訊息。'}</div>}
              {/* One merged, time-sorted list now, per your call - a doctor's
                  message and a reply on an insurance inquiry (PatientInquiryThread,
                  same shared inquiry_messages table) are both just a message,
                  not two separate categories in their own separately-ordered
                  blocks. Tapping either jumps straight into that conversation. */}
              {combinedMessages.map((entry,i)=>entry.kind==='doctor'?(
                <div key={entry.key} onClick={()=>{handleOpenDoctorMsg(entry.data);onNotifOpenChange?.(false)}} style={{padding:'10px 16px',borderBottom:i<combinedMessages.length-1?`0.5px solid ${C.border}`:'none',display:'flex',gap:'10px',alignItems:'flex-start',cursor:'pointer',background:entry.data.urgent&&!entry.data.read_by_patient?C.redLight:'transparent'}}>
                  <div style={{width:8,height:8,borderRadius:'50%',background:entry.data.urgent?C.red:(entry.unread?themeAccent:C.border),marginTop:'5px',flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
                      <span style={{fontSize:'12px',fontWeight:entry.unread?700:500}}>{entry.data.doctor_name}</span>
                      {entry.data.urgent&&<span style={{fontSize:'8px',background:C.red,color:'#fff',padding:'1px 6px',borderRadius:'20px',fontWeight:700,textTransform:'uppercase'}}>Urgent</span>}
                    </div>
                    <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px',lineHeight:1.4}}>{entry.data.sender_type==='patient'?(isEn?'You: ':'您：')+entry.data.body:(entry.data.subject||entry.data.body)}</div>
                  </div>
                  <span style={{fontSize:'10px',color:C.textMuted,flexShrink:0}}>{new Date(entry.data.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</span>
                  <span onClick={(e)=>{e.stopPropagation();handleDeleteConversation(entry.data)}} style={{fontSize:'12px',color:C.textMuted,cursor:'pointer',flexShrink:0,marginLeft:'4px'}} title={isEn?'Delete conversation':'刪除對話'}>✕</span>
                </div>
              ):(
                <div key={entry.key} onClick={()=>{onOpenInquiry&&onOpenInquiry(entry.data.inquiryId);onNotifOpenChange?.(false)}} style={{padding:'10px 16px',borderBottom:i<combinedMessages.length-1?`0.5px solid ${C.border}`:'none',display:'flex',gap:'10px',alignItems:'flex-start',cursor:'pointer'}}>
                  <div style={{width:8,height:8,borderRadius:'50%',background:themeAccent,marginTop:'5px',flexShrink:0}}/>
                  <div style={{flex:1}}>
                    <div style={{fontSize:'12px',fontWeight:700}}>{entry.data.planName||''}{entry.data.companyName?` - ${entry.data.companyName}`:''}</div>
                    <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px',lineHeight:1.4}}>{entry.data.preview}</div>
                  </div>
                  <span style={{background:C.red,color:'#fff',fontSize:'10px',fontWeight:700,borderRadius:'10px',minWidth:18,height:18,padding:'0 5px',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>{entry.data.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Same portal reasoning as the notifications panel above - a
          message tapped inside that panel while on another screen opens
          this, so it needs to escape HomeScreen's hidden subtree too. */}
      {openThread&&typeof document!=='undefined'&&createPortal(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}} onClick={()=>setOpenThread(null)}>
          <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'20px',maxHeight:'85vh',overflowY:'auto'}}>
            <div onClick={()=>setOpenThread(null)} style={{fontSize:'12px',color:themeAccent,cursor:'pointer',marginBottom:'14px'}}>{isEn?'← Close':'← 關閉'}</div>
            {/* Read-only: a doctor's reminder/message to the patient, never a
                two-way thread. The reply box this used to have went silently
                nowhere - every clinic/practitioner screen that sends one of
                these only ever INSERTs into patient_messages, none of them
                ever read a patient's reply back - so a patient typing one
                looked like it reached their doctor when nothing on the
                clinic side could ever see it. Dropped rather than built out
                into a real inbox: HK's default is calling the clinic or
                booking another visit, not async messaging, and the
                doctor-initiated half (results, reminders) already does the
                real job on its own. */}
            {openThread.map((m)=>(
              <Card key={m.id} style={{padding:'14px 16px',marginBottom:'8px',background:m.urgent?C.redLight:'#fff'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
                  <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
                    <span style={{fontSize:'13px',fontWeight:700}}>{m.doctor_name}</span>
                    {m.urgent&&<span style={{fontSize:'9px',background:C.red,color:'#fff',padding:'2px 7px',borderRadius:'20px',fontWeight:700,textTransform:'uppercase'}}>Urgent</span>}
                  </div>
                  <span style={{fontSize:'11px',color:C.textMuted}}>{new Date(m.created_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</span>
                </div>
                {m.subject&&<div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{m.subject}</div>}
                <div style={{fontSize:'13px',color:C.text,lineHeight:1.6}}>{m.body}</div>
              </Card>
            ))}
          </div>
        </div>,
        document.body
      )}

      {showAccessRequestsModal&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}} onClick={()=>setShowAccessRequestsModal(false)}>
          <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'20px',maxHeight:'85vh',overflowY:'auto'}}>
            <div onClick={()=>setShowAccessRequestsModal(false)} style={{fontSize:'12px',color:themeAccent,cursor:'pointer',marginBottom:'14px'}}>{isEn?'← Close':'← 關閉'}</div>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'4px'}}>{isEn?'Clinic access requests':'診所查閱記錄要求'}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>{isEn?'A clinic ahead of your visit, or a doctor asking for a fuller report, is asking to view your records.':'一間診所希望在您就診前,或一位醫生希望查看更詳細的報告,要求查閱您的記錄。'}</div>
            {homeAccessRequests.map(req=>(
              <Card key={req.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
                <div style={{fontSize:'13px',fontWeight:600,marginBottom:'2px'}}>{req.requesting_clinic||req.requesting_staff}</div>
                <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>{isEn?'Requesting your records':'要求查看您的記錄'}{req.reason?` - ${req.reason}`:''}</div>
                <div style={{display:'flex',gap:'8px'}}>
                  <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>handleHomeAccessDecision(req,true)}>{isEn?'Approve':'批准'}</Btn>
                  <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>handleHomeAccessDecision(req,false)}>{isEn?'Deny':'拒絕'}</Btn>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {showGuardianRequestsModal&&(
        <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}} onClick={()=>setShowGuardianRequestsModal(false)}>
          <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'20px',maxHeight:'85vh',overflowY:'auto'}}>
            <div onClick={()=>setShowGuardianRequestsModal(false)} style={{fontSize:'12px',color:themeAccent,cursor:'pointer',marginBottom:'14px'}}>{isEn?'← Close':'← 關閉'}</div>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'4px'}}>{isEn?'Caregiver access requests':'照顧者存取請求'}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>{isEn?"Someone opened your invite link and is requesting access. This never grants access by itself - share the code with them yourself, only if you recognise them, or deny the request.":'有人開啟您的邀請連結並要求存取。此操作不會自動授予存取權 - 只有在您確認對方身份後,才親自提供代碼,或拒絕此請求。'}</div>
            {pendingGuardianRequests.map(req=>(
              <Card key={req.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
                <div style={{fontSize:'13px',fontWeight:600,marginBottom:'2px'}}>{req.claim_requested_by_name}</div>
                <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>{isEn?`Requesting access to ${req.patients?.preferred_name||req.patients?.full_name}'s profile`:`要求存取${req.patients?.preferred_name||req.patients?.full_name}的檔案`}</div>
                <div style={{fontSize:'26px',fontWeight:700,letterSpacing:'4px',color:themeAccent,background:C.card,borderRadius:'8px',padding:'10px',textAlign:'center',marginBottom:'10px',fontFamily:'monospace'}}>{req.confirmation_code}</div>
                <Btn style={{width:'100%',fontSize:'12px'}} onClick={()=>handleDenyGuardianRequest(req)}>{isEn?'Deny this request':'拒絕此請求'}</Btn>
              </Card>
            ))}
          </div>
        </div>
      )}

      {openCarouselItem&&(
        <CarouselArticleView item={openCarouselItem} allItems={carouselItems} isEn={isEn}
          onClose={()=>setOpenCarouselItem(null)} onOpenItem={setOpenCarouselItem}/>
      )}
    </div>
    </PullToRefresh>
  )
}

// Real article-style detail page for a carousel card - hero image, body
// text with images interspersed (content_blocks, one entry per paragraph
// or image, in the order the sponsor/admin arranged them), other cards
// woven in as small sponsored slots every couple of paragraphs, a CTA
// button for the outbound link (never an instant redirect on tap), and
// related cards by subtitle at the bottom. Falls back to the old flat
// `content` text field (split on blank lines into paragraphs) for any
// card created before content_blocks existed.
function CarouselArticleView({ item, allItems=[], isEn, onClose, onOpenItem }) {
  const __theme = useContext(ThemeContext)
  const blocks = item.content_blocks?.length > 0
    ? item.content_blocks
    : (item.content ? item.content.split(/\n\s*\n/).filter(Boolean).map(text=>({type:'paragraph',text})) : [])

  const others = allItems.filter(o=>o.id!==item.id)
  let paragraphCount = 0

  return (
    <div style={{position:'fixed',inset:0,background:C.beige,zIndex:300,overflowY:'auto'}}>
      <div style={{position:'sticky',top:0,background:C.beige,padding:'14px 16px',zIndex:1}}>
        <div onClick={onClose} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer',fontWeight:600}}>{isEn?'← Back':'← 返回'}</div>
      </div>
      <div style={{maxWidth:520,margin:'0 auto',paddingBottom:'32px'}}>
        {item.image_url&&<img src={item.image_url} alt="" style={{width:'100%',height:220,objectFit:'cover',display:'block'}}/>}
        <div style={{padding:'0 16px'}}>
          <div style={{marginTop:'16px'}}>
            <span style={{fontSize:'10px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.5px',color:item.item_type==='ad'?C.amber:__theme.accent}}>{item.item_type==='ad'?(item.sponsor_name?`Sponsored · ${item.sponsor_name}`:'Sponsored'):'Newsletter'}</span>
          </div>
          <div style={{fontSize:'22px',fontWeight:700,margin:'8px 0 4px',lineHeight:1.3}}>{item.title}</div>
          {item.subtitle&&<div style={{fontSize:'14px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>{item.subtitle}</div>}

          {blocks.length===0&&<div style={{fontSize:'13px',color:C.textMuted,marginBottom:'20px'}}>{isEn?'No further content on this one yet.':'暫無更多內容。'}</div>}

          {blocks.map((blk,i)=>{
            const rendered = blk.type==='image'
              ? <img key={i} src={blk.url} alt="" style={{width:'100%',borderRadius:'12px',margin:'16px 0',display:'block'}}/>
              : <p key={i} style={{fontSize:'15px',color:C.text,lineHeight:1.8,margin:'0 0 16px'}}>{blk.text}</p>

            if (blk.type==='paragraph') paragraphCount++
            // A small sponsored slot every 2 paragraphs, pulled from
            // other live cards - swipeable if there's more than one to
            // show, same "slide to the next one" idea as the home feed.
            const showAdSlot = blk.type==='paragraph' && paragraphCount>0 && paragraphCount%2===0 && others.length>0
            const adSlotItems = showAdSlot ? others.slice(0, 3) : []

            return (
              <div key={i}>
                {rendered}
                {showAdSlot&&<div style={{margin:'4px 0 16px',overflowX:'auto',display:'flex',gap:'8px',scrollSnapType:'x mandatory'}}>
                  {adSlotItems.map(ad=>(
                    <div key={ad.id} onClick={()=>onOpenItem(ad)} style={{flex:'0 0 auto',width:180,scrollSnapAlign:'start',cursor:'pointer',borderRadius:'10px',overflow:'hidden',background:C.cream,border:`0.5px solid ${C.border}`}}>
                      {ad.image_url&&<img src={ad.image_url} alt="" style={{width:'100%',height:80,objectFit:'cover',display:'block'}}/>}
                      <div style={{padding:'8px 10px'}}>
                        <div style={{fontSize:'9px',fontWeight:700,color:C.amber,textTransform:'uppercase'}}>{ad.item_type==='ad'?'Sponsored':'Newsletter'}</div>
                        <div style={{fontSize:'12px',fontWeight:600,marginTop:'2px'}}>{ad.title}</div>
                      </div>
                    </div>
                  ))}
                </div>}
              </div>
            )
          })}

          {item.link_url&&<a href={item.link_url} target="_blank" rel="noopener noreferrer" style={{display:'block',textAlign:'center',padding:'13px',background:__theme.accent,color:'#fff',borderRadius:'10px',fontSize:'14px',fontWeight:600,textDecoration:'none',margin:'8px 0 28px'}}>{item.cta_label || (isEn?'Learn more':'了解更多')} ↗</a>}

          {others.length>0&&<>
            <div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,textTransform:'uppercase',letterSpacing:'0.5px',marginBottom:'10px'}}>{isEn?'More from Medsa':'更多內容'}</div>
            {others.map(o=>(
              <div key={o.id} onClick={()=>onOpenItem(o)} style={{background:C.cream,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',marginBottom:'8px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
                <div>
                  <div style={{fontSize:'13px',fontWeight:600}}>{o.title}</div>
                  {o.subtitle&&<div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{o.subtitle}</div>}
                </div>
                <span style={{color:C.textMuted,fontSize:'16px',flexShrink:0}}>›</span>
              </div>
            ))}
          </>}
        </div>
      </div>
    </div>
  )
}

// One-shot celebration burst - no new dependency (canvas-confetti etc.),
// just a handful of CSS-animated pieces that fall/fade and unmount
// themselves. Reused for the growth-journal transition at 5 and the
// teeth-journey completion.
function Confetti({ onDone }) {
  const [pieces] = useState(() => Array.from({length:36}, () => ({
    left: Math.random()*100,
    delay: Math.random()*0.4,
    duration: 1.6+Math.random()*0.8,
    color: [C.green,C.blue,C.amber,'#e85d9c','#a855f7'][Math.floor(Math.random()*5)],
    round: Math.random()<0.4,
  })))
  useEffect(() => {
    const t = setTimeout(() => onDone && onDone(), 2400)
    return () => clearTimeout(t)
  }, [])
  return (
    <div style={{position:'fixed',inset:0,pointerEvents:'none',zIndex:500,overflow:'hidden'}}>
      <style>{`@keyframes medsaConfettiFall{0%{transform:translateY(-10px) rotate(0deg);opacity:1}100%{transform:translateY(100vh) rotate(360deg);opacity:0}}`}</style>
      {pieces.map((p,i)=>(
        <div key={i} style={{position:'absolute',top:0,left:`${p.left}%`,width:8,height:8,background:p.color,borderRadius:p.round?'50%':'2px',animation:`medsaConfettiFall ${p.duration}s ease-in ${p.delay}s forwards`}}/>
      ))}
    </div>
  )
}

// Real gap found live-testing: this used to live only inside
// AdultTransferBanner below, whose own "show" condition goes false the
// moment a transfer or convert decision is made (adult_transfer_choice
// gets set) - meaning the ONE way to ever see this data again
// disappeared forever at exactly the moment it mattered most. A growth/
// teeth/immunisation row is never touched by transfer or convert (both
// only ever update the patients row itself), so the data always
// genuinely survives - it just had no door back to it. Extracted so
// EditProfileScreen can also offer it, permanently, for any patient
// (not gated on account_type/dependent_relationship at all), while
// AdultTransferBanner keeps using it exactly as before.
// Real bug found live-testing: guardian_paid_profile_count is null for
// any subscription that was already active before this column started
// being set (at checkout verification) - null used to be read as
// "never subscribed" everywhere, wrongly treating a guardian with a
// REAL active subscription (just never recounted) as having only the
// free first dependent. A genuinely active subscription with no
// recorded count means "the base package, never recounted" (4), not
// "nothing paid" (1) - the two are different and this is the one place
// that tells them apart, so every caller uses this instead of reading
// guardian_paid_profile_count directly.
const GUARDIAN_MAX_DEPENDENTS = 8 // hard cap, enforced again server-side by a DB trigger - this is just the earlier, friendlier UX message
function guardianEffectivePaidCount(guardian) {
  const today = new Date().toISOString().slice(0,10)
  const isActive = !!guardian?.guardian_subscription_active && (!guardian?.guardian_subscription_expires_at || guardian.guardian_subscription_expires_at >= today)
  if (guardian?.guardian_paid_profile_count != null) return { paidCount: guardian.guardian_paid_profile_count, needsPackage: !isActive }
  return { paidCount: isActive ? 4 : 1, needsPackage: !isActive }
}

async function exportChildHealthKeepsakePdf(patient) {
  // GO GLOBAL (per your call: "make sure it includes everything") - this
  // used to only pull growth/teeth/HKCIP-checklist, which is all the
  // original Thread R setup note ever promised, but a profile heading
  // into a transfer/convert/lock is handing over its WHOLE childhood
  // record, not just those three. Added: conditions, allergies,
  // medications (full history, not just active ones), the general
  // vaccinations table (actual shots a clinic recorded - separate from
  // kids_immunization_checks, which is only ever a self-ticked HKCIP
  // schedule checklist), and developmental milestones.
  // Deliberately NOT included: kids_diaper_logs/feeding_logs/sleep_logs/
  // symptom_logs/milk_symptom_checks - these are day-to-day operational
  // logging (a diary of individual diaper changes), not durable health
  // history; for an actively-logged baby they'd run to hundreds of
  // entries and bury the things actually worth keeping forever. If you
  // want a few standout entries from these (e.g. "had chickenpox, logged
  // via symptom tracker"), that's better served by first promoting them
  // into Conditions, which this already covers.
  const [
    { data: growthLogs }, { data: teethLogRows }, { data: immunizationRows },
    { data: conditionRows }, { data: allergyRows }, { data: medicationRows },
    { data: vaccinationRows }, { data: milestoneRows },
  ] = await Promise.all([
    supabase.from('kids_growth_logs').select('*').eq('patient_id', patient.id).order('recorded_at'),
    supabase.from('kids_teeth_log').select('*').eq('patient_id', patient.id),
    supabase.from('kids_immunization_checks').select('*').eq('patient_id', patient.id),
    supabase.from('conditions').select('*').eq('patient_id', patient.id).order('diagnosed_year'),
    supabase.from('allergies').select('*').eq('patient_id', patient.id),
    supabase.from('medications').select('*').eq('patient_id', patient.id).order('start_date'),
    supabase.from('vaccinations').select('*').eq('patient_id', patient.id).order('date_given'),
    supabase.from('kids_milestone_checks').select('*').eq('patient_id', patient.id).order('achieved_at'),
  ])
  const GREEN = [0,98,65]
  const { jsPDF } = await import('jspdf')
  const doc = new jsPDF()
  const pageWidth = doc.internal.pageSize.getWidth()
  const pageHeight = doc.internal.pageSize.getHeight()
  const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Childhood Health Keepsake`
  drawPdfHeader(doc, pageWidth, subtitle, GREEN)
  let y = 40
  if (growthLogs?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Growth log', subtitle, accentColor: GREEN,
    dateInstitution: `${growthLogs.length} measurement${growthLogs.length===1?'':'s'}`,
    details: [...growthLogs].reverse().map(g=>[g.recorded_at, [g.weight_kg!=null?`${g.weight_kg}kg`:null, g.height_cm!=null?`${g.height_cm}cm`:null, g.head_circumference_cm!=null?`head ${g.head_circumference_cm}cm`:null].filter(Boolean).join(' · ')]),
  })
  {/* Used to only ever mention the single first-erupted tooth plus a
      list of ones that had since fallen out - any other tooth that was
      logged as erupted (just not yet lost) was silently dropped. Every
      tooth with any date on it - erupted, loose, or lost - now gets its
      own line. */}
  const teethWithData = TEETH.map(t=>({t,logged:teethLogRows?.find(l=>l.tooth_key===t.key)})).filter(r=>r.logged?.erupted_at||r.logged?.loose_at||r.logged?.lost_at)
  const teethEvents = teethWithData.flatMap(({t,logged})=>[
    logged.erupted_at ? [logged.erupted_at, `${t.en} erupted`] : null,
    logged.loose_at ? [logged.loose_at, `${t.en} went loose`] : null,
    logged.lost_at ? [logged.lost_at, `${t.en} fell out`] : null,
  ].filter(Boolean)).sort((a,b)=>a[0]<b[0]?-1:1)
  if (teethEvents.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Teeth', subtitle, accentColor: GREEN,
    dateInstitution: `${teethWithData.length} ${teethWithData.length===1?'tooth':'teeth'} logged`,
    details: teethEvents,
  })
  if (immunizationRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Immunisations (HKCIP)', subtitle, accentColor: GREEN,
    dateInstitution: `${immunizationRows.length} dose${immunizationRows.length===1?'':'s'} recorded`,
    details: HKCIP_SCHEDULE.flatMap(band=>band.doses).filter(d=>immunizationRows.some(c=>c.dose_key===d.key)).map(d=>{
      const row = immunizationRows.find(c=>c.dose_key===d.key)
      return [row?.achieved_at||'', `${d.vaccine.en}${d.dose.en?` - ${d.dose.en}`:''}`]
    }),
  })
  if (vaccinationRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Vaccinations (clinic-recorded)', subtitle, accentColor: GREEN,
    dateInstitution: `${vaccinationRows.length} shot${vaccinationRows.length===1?'':'s'} on file`,
    details: vaccinationRows.map(v=>[v.date_given, [v.vaccine_name, v.dose_label].filter(Boolean).join(' - ')+(v.institution?` · ${v.institution}`:'')]),
  })
  if (conditionRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Conditions', subtitle, accentColor: GREEN,
    dateInstitution: `${conditionRows.length} condition${conditionRows.length===1?'':'s'} on file`,
    details: conditionRows.map(c=>[c.diagnosed_year?String(c.diagnosed_year):'', [c.condition_name, c.severity, c.active?'active':'resolved'].filter(Boolean).join(' · ')]),
  })
  if (allergyRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Allergies', subtitle, accentColor: GREEN,
    dateInstitution: `${allergyRows.length} allergy${allergyRows.length===1?'':'ies'} on file`,
    details: allergyRows.map(a=>['', [a.allergen, a.reaction, a.severity].filter(Boolean).join(' · ')]),
  })
  if (medicationRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Medications (full history)', subtitle, accentColor: GREEN,
    dateInstitution: `${medicationRows.length} medication${medicationRows.length===1?'':'s'} on file`,
    details: medicationRows.map(m=>[[m.start_date,m.end_date||(m.active?'ongoing':null)].filter(Boolean).join(' – '), [m.medication_name, m.dosage].filter(Boolean).join(' ')]),
  })
  if (milestoneRows?.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
    title: 'Developmental milestones', subtitle, accentColor: GREEN,
    dateInstitution: `${milestoneRows.length} milestone${milestoneRows.length===1?'':'s'} reached`,
    details: milestoneRows.map(m=>[m.achieved_at, MILESTONES.find(ms=>ms.key===m.milestone_key)?.en || m.milestone_key]),
  })
  doc.save(`${patient.full_name||'keepsake'}-childhood-health-record.pdf`)
  return !!(growthLogs?.length || teethEvents.length || immunizationRows?.length || vaccinationRows?.length || conditionRows?.length || allergyRows?.length || medicationRows?.length || milestoneRows?.length)
}

// HK residents first become eligible for their own HKID around age 11
// (the hkidInput field in KidsGrowthScreen already explains why) - a
// nudge once a Kids dependent crosses that age, since nothing else in
// the app ever prompts for it and a guardian has no reason to think to
// go looking. "Dismiss" only lasts this page load (plain useState, no
// DB write) - deliberately, since the one thing that should actually
// make this stop for good is adding the HKID, not clicking it away
// once.
function HkidReminderBanner({ isEn, patient, onNav }) {
  const ageYears = patient.date_of_birth ? (Date.now()-new Date(patient.date_of_birth).getTime())/(1000*60*60*24*365.25) : null
  const isChildDependent = patient.account_type==='kids' && (patient.dependent_relationship==null||patient.dependent_relationship==='child')
  const [dismissed,setDismissed]=useState(false)
  const show = isChildDependent && !patient.hkid && ageYears!=null && ageYears>=11 && !dismissed
  if (!show) return null
  return (
    <div style={{margin:'0 0 16px',padding:'14px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'10px'}}>
      <div style={{flex:1}}>
        <div style={{fontSize:'12.5px',fontWeight:700,marginBottom:'4px',color:C.amber}}>{isEn?`${patient.full_name||'This profile'} can get an HKID now`:`${patient.full_name||'此檔案'}現可申請香港身份證`}</div>
        <div style={{fontSize:'11px',color:C.textSub,lineHeight:1.5}}>{isEn?"Worth adding once it's issued - speeds up doctor check-ins now, and the account transfer at 18 later.":'申請後建議盡快加入 - 有助現時求診登記，亦方便日後18歲轉移帳戶。'}</div>
      </div>
      <div style={{display:'flex',flexDirection:'column',gap:'6px',flexShrink:0}}>
        <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>onNav('kidsgrowth')}>{isEn?'Add HKID':'新增身份證號碼'}</Btn>
        <span onClick={()=>setDismissed(true)} style={{fontSize:'10.5px',color:C.textMuted,cursor:'pointer',textAlign:'center'}}>{isEn?'Dismiss':'關閉'}</span>
      </div>
    </div>
  )
}

// Lives on Home (your call - not buried in the Growth tab) for any Kids
// dependent profile (dependent_relationship 'child' only) once it turns
// 16, escalating once it's a year past 18. Self-contained: fetches its
// own data for the keepsake export rather than depending on whatever
// screen happens to be mounted, since Home doesn't load growth/teeth/
// immunization state itself.
function AdultTransferBanner({ isEn, patient, onPatientUpdated, onSwitchToPatient }) {
  const ageYears = patient.date_of_birth ? (Date.now()-new Date(patient.date_of_birth).getTime())/(1000*60*60*24*365.25) : null
  const isChildDependent = patient.account_type==='kids' && (patient.dependent_relationship==null||patient.dependent_relationship==='child')
  const show = isChildDependent && !patient.adult_transfer_choice && ageYears!=null && ageYears>=16
  // Locks at 19 now (a full year past 18), per your call - matches
  // adult_transfer_auto_flag.js's own real lock point, not the old 18.
  // Real gap you flagged: ageYears here is pure client-side math, which can
  // cross 19 hours before adult_transfer_auto_flag.js (the daily cron,
  // 09:00 UTC) actually sets pending_deletion_at and makes isReadOnly true
  // anywhere else in the app - this banner used to claim "permanently
  // read-only" during that whole gap when nothing was actually locked yet.
  // pending_deletion_at is the one real signal of enforcement; crossing 19
  // without it yet just means the cron hasn't run today.
  const crossedNineteen = show && ageYears>=19
  const actuallyLocked = !!patient.pending_deletion_at
  const overdue = crossedNineteen && actuallyLocked
  const pendingLock = crossedNineteen && !actuallyLocked
  const [transferModalOpen,setTransferModalOpen]=useState(false)
  const [transferHkid,setTransferHkid]=useState(patient.hkid||'')
  const [transferPhone,setTransferPhone]=useState('')
  const [transferSaving,setTransferSaving]=useState(false)
  const [transferError,setTransferError]=useState(null)
  const [convertingGuardian,setConvertingGuardian]=useState(false)
  const [guardianConfirmOpen,setGuardianConfirmOpen]=useState(false)
  const [guardianBlockReason,setGuardianBlockReason]=useState(null) // {depCount, paidCount, guardianId}
  const [startingGuardianCheckout,setStartingGuardianCheckout]=useState(false)
  async function handlePayForExtraDependent() {
    if (!guardianBlockReason) return
    setStartingGuardianCheckout(true)
    try {
      const res = await fetch('/api/patient/create_guardian_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ patientId: guardianBlockReason.guardianId }),
      })
      const data = await res.json()
      if (data.status === 'CREATED' && data.paymentUrl) { window.location.href = data.paymentUrl; return }
      if (data.status === 'UPGRADED') {
        // Already subscribed - the extra head(s) were just added to the existing
        // subscription (prorated, invoiced immediately), no checkout redirect needed.
        // Retry the conversion that was blocked - it'll pass now.
        setStartingGuardianCheckout(false)
        await convertToGuardianDependent()
        return
      }
      setGuardianBlockReason(r => ({ ...r, error: data.message || 'Could not start checkout.' }))
    } finally {
      setStartingGuardianCheckout(false)
    }
  }
  const [exportingKeepsake,setExportingKeepsake]=useState(false)
  // Deletion is never automatic (your call) - once locked (pending_deletion_at
  // set) for 6+ more years (age 25, Hong Kong's general clinical-record
  // retention guidance applied from adulthood), this asks the parent
  // directly, same cadence as the email cron (deletion_consent_requests.js) -
  // showing it here IS the ask, so it won't show again for about a year
  // either way, same as a "not now" would do.
  const deletionConsentDue = !!patient.pending_deletion_at
    && (Date.now() - new Date(patient.pending_deletion_at).getTime()) >= 6*365.25*86400000
    && (!patient.deletion_consent_asked_at || (Date.now() - new Date(patient.deletion_consent_asked_at).getTime()) >= 365*86400000)
  const [deleteConfirmOpen,setDeleteConfirmOpen]=useState(false)
  const [deleteConfirmName,setDeleteConfirmName]=useState('')
  const [deleting,setDeleting]=useState(false)
  const askedRef = useRef(false)
  useEffect(() => {
    if (deletionConsentDue && !askedRef.current) {
      askedRef.current = true
      supabase.from('patients').update({ deletion_consent_asked_at: new Date().toISOString() }).eq('id', patient.id)
    }
  }, [deletionConsentDue, patient.id])

  async function confirmPermanentDeletion() {
    setDeleting(true)
    const { error } = await supabase.from('patients').delete().eq('id', patient.id)
    setDeleting(false)
    if (error) return
    setDeleteConfirmOpen(false)
    if (patient.parent_patient_id) {
      const { data: parentRow } = await supabase.from('patients').select('*').eq('id', patient.parent_patient_id).maybeSingle()
      if (parentRow) onSwitchToPatient && onSwitchToPatient(parentRow)
    }
  }

  // Detaches from the parent account entirely and sets real login
  // credentials (HKID + phone), same fields LoginFlow checks - this IS
  // the "transfer as keepsake": no data is copied anywhere, it's the
  // exact same patient row (every growth/teeth/immunization record
  // stays attached) just no longer parented, so history survives
  // completely intact under the now-adult's own account.
  async function transferToAdultAccount() {
    setTransferSaving(true); setTransferError(null)
    const { error } = await supabase.from('patients').update({
      parent_patient_id: null, account_type: 'regular', dependent_relationship: null,
      hkid: transferHkid, phone: transferPhone,
      registration_path: 'adult_transfer', claimed_at: new Date().toISOString(),
      adult_transfer_choice: 'transferred', adult_transfer_choice_at: new Date().toISOString(),
    }).eq('id', patient.id)
    setTransferSaving(false)
    if (error) { setTransferError(isEn?'Could not complete the transfer - that HKID/phone may already be in use.':'無法完成轉移 - 該身份證號碼/電話可能已被使用。'); return }
    // This is the actual privacy guarantee a transfer makes - EVERY
    // guardian (primary and any added later via invite) loses access
    // the moment this completes, not just the parent_patient_id link
    // above. Without this, a secondary guardian added through the Oct
    // 23 invite system would silently keep visibility into a now-adult's
    // records after they'd transferred specifically to end that access.
    await supabase.from('dependent_guardians').delete().eq('dependent_patient_id', patient.id)
    setTransferModalOpen(false)
    if (patient.parent_patient_id) {
      const { data: parentRow } = await supabase.from('patients').select('*').eq('id', patient.parent_patient_id).maybeSingle()
      if (parentRow) onSwitchToPatient && onSwitchToPatient(parentRow)
    }
  }
  // Stays a dependent (parent keeps full control, same as today) but
  // moves off the Kids-specific screens - dependent_relationship
  // leaving 'child' is what already hides Growth & feeding and shows
  // Community instead, the same switch a non-child dependent (elderly
  // relative, etc.) already gets. No separate Guardian flag needed -
  // the parent's own Guardian subscription already covers every
  // dependent on their account uniformly.
  async function convertToGuardianDependent() {
    setConvertingGuardian(true)
    setGuardianBlockReason(null)
    const guardianId = patient.parent_patient_id
    // Hard block per your call: converting doesn't literally add a new
    // row (parent_patient_id was already set), but it's exactly the
    // moment you'd expect this to be checked - and if the guardian's
    // real dependent count is already past what they've paid for, letting
    // it through silently is the same gap as never checking at all.
    const [{ data: guardian }, { count: depCount }] = await Promise.all([
      supabase.from('patients').select('guardian_paid_profile_count, guardian_subscription_active, guardian_subscription_expires_at').eq('id', guardianId).maybeSingle(),
      supabase.from('patients').select('id', { count: 'exact', head: true }).eq('parent_patient_id', guardianId),
    ])
    const { paidCount, needsPackage } = guardianEffectivePaidCount(guardian)
    if ((depCount||0) > paidCount) {
      setConvertingGuardian(false)
      setGuardianBlockReason({ depCount: depCount||0, paidCount, guardianId, needsPackage })
      return
    }
    await supabase.from('patients').update({
      dependent_relationship: 'other',
      adult_transfer_choice: 'guardian_dependent', adult_transfer_choice_at: new Date().toISOString(),
    }).eq('id', patient.id)
    setConvertingGuardian(false)
    setGuardianConfirmOpen(false)
    onPatientUpdated && onPatientUpdated()
  }
  async function exportKeepsakePdf() {
    setExportingKeepsake(true)
    await exportChildHealthKeepsakePdf(patient)
    setExportingKeepsake(false)
  }

  if (!show) return null
  return (
    <>
      <div style={{margin:'0 0 16px',padding:'14px',background:overdue?C.redLight:C.amberLight,border:`0.5px solid ${overdue?C.red:C.amber}`,borderRadius:'10px'}}>
        <div style={{fontSize:'12.5px',color:overdue?C.red:C.amber,fontWeight:700,marginBottom:'4px'}}>
          {overdue
            ? (isEn?`${patient.full_name||'This profile'} is 19+ and now permanently read-only - no history is ever deleted automatically. Transfer, convert, or export below to unlock it again.`:`${patient.full_name||'此檔案'}已滿19歲,現為永久唯讀 - 系統不會自動刪除任何記錄。請於下方選擇轉移、轉換或匯出以重新解鎖。`)
            : pendingLock
            ? (isEn?`${patient.full_name||'This profile'} just turned 19 - it will become read-only within the next day once Medsa's daily check runs, but isn't locked yet. Transfer, convert, or export below before then, or just wait for it to lock automatically.`:`${patient.full_name||'此檔案'}剛滿19歲 - 將於Medsa每日檢查運行後(一天內)成為唯讀,但目前尚未鎖定。請於下方選擇轉移、轉換或匯出,或等待系統自動鎖定。`)
            : (isEn?`${patient.full_name||'This profile'} is 16+ - time to decide what happens to this profile as an adult.`:`${patient.full_name||'此檔案'}已年滿16歲 - 請決定此檔案成年後的去向。`)}
        </div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Transfer it to their own account (all history goes with them), convert it to a Guardian dependent if you're staying in control of their care, or export a keepsake copy now. Nothing is ever deleted automatically - the real records stay on file indefinitely unless you later choose to delete them yourself, years from now.":'可轉移為其本人帳戶(所有記錄將一併轉移)、轉為Guardian受養人(由您繼續管理其照護)、或現在匯出紀念副本。系統不會自動刪除任何記錄 - 除非您日後(多年後)主動選擇刪除,否則記錄將永久保留。'}</div>
        <div style={{display:'flex',gap:'8px',flexWrap:'wrap'}}>
          <Btn variant="primary" style={{flex:'1 1 140px'}} onClick={()=>setTransferModalOpen(true)}>{isEn?'Transfer to their own account':'轉移為本人帳戶'}</Btn>
          <Btn style={{flex:'1 1 140px'}} onClick={()=>setGuardianConfirmOpen(true)}>{isEn?'Convert to Guardian dependent':'轉為Guardian受養人'}</Btn>
          <Btn style={{flex:'1 1 140px'}} disabled={exportingKeepsake} onClick={exportKeepsakePdf}>{exportingKeepsake?(isEn?'Exporting…':'匯出中…'):(isEn?'📖 Export keepsake record':'📖 匯出紀念記錄')}</Btn>
        </div>
      </div>

      {transferModalOpen && <div onClick={()=>setTransferModalOpen(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:380,width:'100%'}}>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?`Transfer ${patient.full_name||'this profile'} to their own account`:`將${patient.full_name||'此檔案'}轉移為本人帳戶`}</div>
          <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'14px',lineHeight:1.5}}>{isEn?"Every growth, teeth, and immunisation record stays attached - nothing is copied, it just stops being managed under your account. They'll log in with the HKID and phone number you set here.":'所有生長、牙齒及疫苗記錄將完整保留 - 並非複製,只是不再由您的帳戶管理。對方日後將以您在此設定的身份證號碼及電話號碼登入。'}</div>
          <input value={transferHkid} onChange={e=>setTransferHkid(e.target.value)} placeholder={isEn?"Their HKID":'對方身份證號碼'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
          <input value={transferPhone} onChange={e=>setTransferPhone(e.target.value)} placeholder={isEn?"Their phone number":'對方電話號碼'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
          {transferError && <div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>{transferError}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setTransferModalOpen(false)}>{isEn?'Cancel':'取消'}</Btn>
            <Btn variant="primary" style={{flex:1}} disabled={transferSaving||!transferHkid||!transferPhone} onClick={transferToAdultAccount}>{transferSaving?(isEn?'Transferring…':'轉移中…'):(isEn?'Transfer':'轉移')}</Btn>
          </div>
        </div>
      </div>}

      {guardianConfirmOpen && <div onClick={()=>{setGuardianConfirmOpen(false);setGuardianBlockReason(null)}} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:380,width:'100%'}}>
          {guardianBlockReason ? <>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?(guardianBlockReason.needsPackage?'This needs a Medsa Guardian subscription first':'This Guardian plan needs an extra profile first'):(guardianBlockReason.needsPackage?'需先訂閱Medsa Guardian':'此Guardian方案需先新增額外名額')}</div>
            <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'16px',lineHeight:1.5}}>{isEn
              ?(guardianBlockReason.needsPackage
                ? "Only your first dependent is free - managing more than one needs the Medsa Guardian package (up to 4 profiles)."
                : `This would be profile #${guardianBlockReason.depCount} under this Guardian account, but only ${guardianBlockReason.paidCount} are currently paid for. Add this profile to the plan first (+HK$320/yr) before converting.`)
              :(guardianBlockReason.needsPackage
                ? '只有第一位受養人是免費的 - 管理多於一位需要Medsa Guardian方案(最多4個檔案)。'
                : `此檔案將是此Guardian帳戶的第${guardianBlockReason.depCount}個檔案,但目前僅已付款${guardianBlockReason.paidCount}個名額。請先將此檔案加入方案(+HK$320/年)再進行轉換。`)}</div>
            {guardianBlockReason.error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>{guardianBlockReason.error}</div>}
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setGuardianConfirmOpen(false);setGuardianBlockReason(null)}}>{isEn?'Not now':'暫不處理'}</Btn>
              <Btn variant="primary" style={{flex:1}} disabled={startingGuardianCheckout} onClick={handlePayForExtraDependent}>{startingGuardianCheckout?(isEn?'Starting…':'開始中…'):(isEn?'Add & pay':'新增並付款')}</Btn>
            </div>
          </> : <>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?`Convert ${patient.full_name||'this profile'} to a Guardian dependent`:`將${patient.full_name||'此檔案'}轉為Guardian受養人`}</div>
            <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'16px',lineHeight:1.5}}>{isEn?"You'll keep full control, same as today - this just moves them off the Kids-specific screens (growth charts, teeth, immunisations), since those stop being relevant once they're an adult. Their existing records stay on file.":'您將繼續完全管理此帳戶,一如以往 - 此操作僅將檔案移離兒童專屬畫面(生長圖表、牙齒、疫苗),因為成年後這些已不再適用。現有記錄將繼續保留。'}</div>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>setGuardianConfirmOpen(false)}>{isEn?'Cancel':'取消'}</Btn>
              <Btn variant="primary" style={{flex:1}} disabled={convertingGuardian} onClick={convertToGuardianDependent}>{convertingGuardian?(isEn?'Converting…':'轉換中…'):(isEn?'Convert':'轉換')}</Btn>
            </div>
          </>}
        </div>
      </div>}

      {/* Separate from the three options above - this only ever appears
          6+ years after locking (age 25+), Hong Kong's general clinical-
          record retention guidance applied from adulthood. Deletion is
          never automatic (your call): this is the real ask, and doing
          nothing has the exact same effect as "Not now" - it stays
          exactly as it is, and this asks again in about a year either
          way (same cadence as the matching email,
          deletion_consent_requests.js). */}
      {deletionConsentDue && <div style={{margin:'0 0 16px',padding:'14px',background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px'}}>
        <div style={{fontSize:'12.5px',fontWeight:700,marginBottom:'4px'}}>{isEn?`It's been a long time - permanently delete ${patient.full_name||'this profile'}'s records?`:`已過了很長時間 - 是否永久刪除${patient.full_name||'此檔案'}的記錄?`}</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>{isEn?"This profile has been unclaimed and read-only for several years. Nothing happens unless you say so - if you'd rather keep it (or just aren't ready to decide), do nothing and we'll ask again next year.":'此檔案已長年未被認領並處於唯讀狀態。除非您主動選擇,否則不會有任何變動 - 若希望保留(或尚未決定),您無需採取任何行動,我們將於明年再次詢問。'}</div>
        <Btn style={{color:C.red,borderColor:C.red}} onClick={()=>setDeleteConfirmOpen(true)}>{isEn?'Permanently delete…':'永久刪除…'}</Btn>
      </div>}

      {deleteConfirmOpen && <div onClick={()=>setDeleteConfirmOpen(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:380,width:'100%'}}>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px',color:C.red}}>{isEn?'This cannot be undone':'此操作無法復原'}</div>
          {/* Real call: HKID, not a typed name, confirms this - a name can
              have typos or duplicates (especially multi-part Chinese/
              English names); HKID is the one unambiguous identity check.
              Falls back to full name only if this profile genuinely has
              no HKID on file. */}
          <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'14px',lineHeight:1.5}}>{isEn?`Every growth, teeth, immunisation, and visit record for ${patient.full_name||'this profile'} will be permanently erased - there is no backup, no recovery. Type their ${patient.hkid?'HKID':'full name'} to confirm.`:`${patient.full_name||'此檔案'}的所有生長、牙齒、疫苗及就診記錄將被永久刪除 - 無備份,無法復原。請輸入其${patient.hkid?'身份證號碼':'全名'}以確認。`}</div>
          <input value={deleteConfirmName} onChange={e=>setDeleteConfirmName(e.target.value)} placeholder={patient.hkid||patient.full_name||''} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>{setDeleteConfirmOpen(false);setDeleteConfirmName('')}}>{isEn?'Cancel':'取消'}</Btn>
            <Btn style={{flex:1,background:C.red,color:'#fff',borderColor:C.red}} disabled={deleting||deleteConfirmName.trim()!==(patient.hkid||patient.full_name||'').trim()} onClick={confirmPermanentDeletion}>{deleting?(isEn?'Deleting…':'刪除中…'):(isEn?'Delete permanently':'永久刪除')}</Btn>
          </div>
        </div>
      </div>}
    </>
  )
}

// Shared PDF layout for a patient-downloaded record (single record or a
// bundle) - both the single "Download" button and "Download PDF" bundle
// export used to just stack plain doc.text() calls with no color, no
// header, no visual hierarchy at all (literally just "Label: value" on
// every line). One real design, reused by both, instead of two different
// bare-text layouts.
function drawPdfHeader(doc, pageWidth, subtitle, accentColor) {
  const GREEN = accentColor || [0,98,65]
  doc.setFillColor(...GREEN)
  doc.rect(0, 0, pageWidth, 28, 'F')
  doc.setTextColor(255,255,255)
  doc.setFontSize(17); doc.setFont(undefined,'bold')
  doc.text('Medsa Health', 16, 14)
  doc.setFontSize(9); doc.setFont(undefined,'normal')
  doc.text(subtitle, 16, 21)
  doc.setTextColor(20,20,20)
}
// A medication counts as "current" only while its own prescribed window
// still holds - an explicit active:false, or its course having actually
// ended, means it shouldn't keep appearing under "Active prescriptions"
// or in a doctor/admission handoff packet forever.
// Real bug found live-testing: every medication row in this app's own
// data has end_date = null - whatever logs a medication only ever
// writes start_date + duration_days, never end_date itself - so a check
// against end_date alone never actually excluded anything; months-old
// courses kept showing as active. The real end has to be computed from
// start_date + duration_days when there's no explicit end_date. A
// medication with neither (no end_date, no duration_days - e.g. an
// inhaler taken indefinitely) has no window to expire, so it stays
// active until the doctor/patient explicitly closes it out.
function isMedicationActive(m) {
  if (m.active === false) return false
  const explicitEnd = m.end_date ? new Date(m.end_date) : null
  const computedEnd = (!explicitEnd && m.start_date && m.duration_days != null && m.duration_days > 0)
    ? new Date(new Date(m.start_date).getTime() + m.duration_days*24*60*60*1000)
    : null
  const effectiveEnd = explicitEnd || computedEnd
  return !(effectiveEnd && effectiveEnd < new Date())
}
function drawPdfFooter(doc, pageWidth, pageHeight) {
  const BORDER = [222,220,214], GRAY = [130,130,130]
  doc.setDrawColor(...BORDER); doc.setLineWidth(0.3)
  doc.line(16, pageHeight-14, pageWidth-16, pageHeight-14)
  doc.setFontSize(7.5); doc.setFont(undefined,'normal'); doc.setTextColor(...GRAY)
  doc.text('Medsa Health · Patient-generated record', 16, pageHeight-9)
  doc.text(new Date().toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}), pageWidth-16, pageHeight-9, {align:'right'})
}
// Draws one record's card (title, institution/date, each detail field,
// and a highlighted receipt line if paid) starting at y, returning the
// y position just after it. Adds a page (with header/footer) if the
// card wouldn't fit.
function drawPdfRecordCard(doc, y, pageWidth, pageHeight, { title, dateInstitution, details, receiptText, subtitle, accentColor }) {
  const GREEN = accentColor || [0,98,65], GRAY = [120,120,120], INK = [26,26,26], BORDER = [224,222,216]
  const left = 16, right = pageWidth-16
  if (y > pageHeight - 40) { drawPdfFooter(doc, pageWidth, pageHeight); doc.addPage(); drawPdfHeader(doc, pageWidth, subtitle, accentColor); y = 40 }
  doc.setFontSize(13); doc.setFont(undefined,'bold'); doc.setTextColor(...GREEN)
  doc.text(title || 'Consultation', left, y); y += 6
  doc.setFontSize(9.5); doc.setFont(undefined,'normal'); doc.setTextColor(...GRAY)
  doc.text(dateInstitution, left, y); y += 6
  doc.setDrawColor(...BORDER); doc.setLineWidth(0.3)
  doc.line(left, y, right, y); y += 7
  for (const [label, value] of details) {
    if (y > pageHeight - 30) { drawPdfFooter(doc, pageWidth, pageHeight); doc.addPage(); drawPdfHeader(doc, pageWidth, subtitle, accentColor); y = 40 }
    doc.setFontSize(7.5); doc.setFont(undefined,'bold'); doc.setTextColor(...GRAY)
    doc.text(label.toUpperCase(), left, y); y += 4.5
    doc.setFontSize(10); doc.setFont(undefined,'normal'); doc.setTextColor(...INK)
    const lines = doc.splitTextToSize(String(value||'—'), pageWidth-32)
    doc.text(lines, left, y); y += lines.length*5 + 3
  }
  if (receiptText) {
    doc.setFillColor(234,243,239)
    doc.roundedRect(left, y-4, right-left, 9, 1.5, 1.5, 'F')
    doc.setFontSize(9.5); doc.setFont(undefined,'bold'); doc.setTextColor(...GREEN)
    doc.text(receiptText, left+3, y+1.5)
    y += 12
  }
  y += 4
  doc.setDrawColor(...BORDER); doc.setLineWidth(0.3)
  doc.line(left, y, right, y)
  return y + 10
}

function RecordsScreen({ isEn, records=[], conditions=[], vaccinations=[], patient={}, transactions=[], referrals=[], onShareBundle, deepLinkRecordId=null, onConsumeDeepLink }) {
  const __theme = useContext(ThemeContext)
  // Same pattern as every other screen swept this round - real gap: a
  // permanently-locked profile could still upload and remove its own
  // record attachments.
  const isReadOnly = !!patient?.pending_deletion_at
  const [bundleMode,setBundleMode]=useState(false)
  const [selectedIds,setSelectedIds]=useState(new Set())
  const [bundleFilter,setBundleFilter]=useState('')
  const [generatingPdf,setGeneratingPdf]=useState(false)
  const [accessRequests,setAccessRequests]=useState([])
  const [accessRequestsLoading,setAccessRequestsLoading]=useState(true)
  const [expandedReferral,setExpandedReferral]=useState(null)
  // Keyed by appointment id, not referral id - source_appointment_id/
  // followup_appointment_id are what actually tie a referral to a real
  // visit on either side of it (see the migration comment), so the
  // whole thread (originating consultation + receipt, referral, result,
  // follow-up) reads as one record even while the referred doctor's
  // result is still outstanding.
  const [referralSourceRecords,setReferralSourceRecords]=useState({})
  const [referralFollowups,setReferralFollowups]=useState({})

  useEffect(() => {
    async function loadThreadLinks() {
      const sourceIds = [...new Set(referrals.map(r=>r.source_appointment_id).filter(Boolean))]
      const followupIds = [...new Set(referrals.map(r=>r.followup_appointment_id).filter(Boolean))]
      const [srcRes, fuRes] = await Promise.all([
        sourceIds.length ? supabase.from('medical_records').select('id, title, record_type, diagnosis, notes, date_of_record, department, appointment_id').in('appointment_id', sourceIds) : Promise.resolve({data:[]}),
        followupIds.length ? supabase.from('appointments').select('id, scheduled_at, doctor_name, status').in('id', followupIds) : Promise.resolve({data:[]}),
      ])
      setReferralSourceRecords(Object.fromEntries((srcRes.data||[]).map(rec=>[rec.appointment_id, rec])))
      setReferralFollowups(Object.fromEntries((fuRes.data||[]).map(a=>[a.id, a])))
    }
    if (referrals.length>0) loadThreadLinks()
  }, [referrals])

  async function openReferralAttachment(path) {
    const { data } = await supabase.storage.from('external-clinic-uploads').createSignedUrl(path, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  async function loadAccessRequests() {
    if (!patient?.id) { setAccessRequestsLoading(false); return }
    const { data } = await supabase.from('record_access_requests').select('*').eq('patient_id', patient.id).eq('status','pending').order('requested_at',{ascending:false})
    setAccessRequests(data||[])
    setAccessRequestsLoading(false)
  }
  useEffect(() => { loadAccessRequests() }, [patient?.id])

  async function handleAccessDecision(req, approve) {
    // Real gap found live-testing: approving this request only ever
    // flipped status to 'approved' - nothing translated that into an
    // actual access grant anywhere, so a doctor who got approved still
    // couldn't see anything (ClinicOps checks appointment_intake's own
    // window, which this table was never wired into). access_window_start/
    // expires_at are set by the STAFF side at request time now (scoped to
    // the specific appointment this was actually requested for - see
    // handleRequestAccess in ClinicOpsApp.jsx), not here - approving just
    // flips status, same as before; it's what makes that pre-set window
    // actually count (see checkApprovedAccessRequest in ClinicOpsApp.jsx).
    await supabase.from('record_access_requests').update({ status: approve?'approved':'denied', resolved_at:new Date().toISOString() }).eq('id', req.id)
    setAccessRequests(prev=>prev.filter(r=>r.id!==req.id))
  }

  function toggleSelect(id) {
    setSelectedIds(prev => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }

  function selectAllMatching() {
    const q = bundleFilter.toLowerCase().trim()
    if (!q) return
    const matching = records.filter(r =>
      r.title?.toLowerCase().includes(q) || r.diagnosis?.toLowerCase().includes(q) || r.notes?.toLowerCase().includes(q))
    setSelectedIds(new Set(matching.map(r=>r.id)))
  }

  async function downloadBundle() {
    const selected = records.filter(r => selectedIds.has(r.id))
    if (selected.length === 0) return
    setGeneratingPdf(true)
    // jsPDF - real, client-side PDF generation. Requires `npm install
    // jspdf` if not already in the project.
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name || ''} · ${patient.medsa_id || ''} · Record Bundle`
    drawPdfHeader(doc, pageWidth, subtitle)
    let y = 40

    for (const r of selected) {
      const receipt = transactions.find(t => t.medical_record_id === r.id)
      const details = [
        ...(r.diagnosis ? [['Diagnosis', r.diagnosis]] : []),
        ...(r.icd10_code ? [['ICD-10', r.icd10_code]] : []),
        ...(r.notes ? [['Notes', r.notes]] : []),
      ]
      y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
        title: r.title || 'Consultation',
        dateInstitution: `${r.date_of_record ? new Date(r.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}) : ''} · ${r.institutions?.name || 'Medsa'}`,
        details,
        receiptText: receipt ? `Paid HK$${(receipt.patient_pays||0).toFixed(2)} via ${receipt.payment_method?.replace(/_/g,' ')} on ${new Date(receipt.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}` : null,
        subtitle,
      })
    }
    drawPdfFooter(doc, pageWidth, pageHeight)

    // Explicit blob + anchor download rather than jsPDF's built-in
    // save() shortcut - some mobile/in-app browsers mishandle that
    // shortcut's internals and save the file as plain text instead of
    // a real PDF. This forces the correct MIME type.
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Record-Bundle-${patient.medsa_id || 'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setGeneratingPdf(false)
  }

  // A separate receipt from any consultation record - this one is for the
  // treatment plan PURCHASE itself (the prepaid session package). Shared
  // with the clinic app (lib/receiptPdf.js) so this is the exact same
  // document a clinic staff member would download for the same plan, not
  // a simplified look-alike.
  async function handleDownloadPlanReceipt(p) {
    await fetchAndDownloadTreatmentPlanReceipt(supabase, p.id)
  }

  const [myUploads,setMyUploads]=useState([])
  const [uploading,setUploading]=useState(false)
  const [uploadError,setUploadError]=useState(null)

  // Treatment plans (prepaid session packages, e.g. a physio course) were
  // creatable and billable entirely on the clinic side (Payment >
  // Treatment plans) but never surfaced to the patient anywhere at all -
  // no way to see what they'd paid for or how many sessions were left.
  const [treatmentPlans,setTreatmentPlans]=useState([])
  const [treatmentPlansLoading,setTreatmentPlansLoading]=useState(true)
  useEffect(() => {
    if (!patient?.id) { setTreatmentPlansLoading(false); return }
    async function loadTreatmentPlans() {
      setTreatmentPlansLoading(true)
      const { data } = await supabase.from('treatment_plans').select('*, institutions(name)')
        .eq('patient_id', patient.id).order('created_at', { ascending: false })
      setTreatmentPlans(data || [])
      setTreatmentPlansLoading(false)
    }
    loadTreatmentPlans()
  }, [patient?.id])

  useEffect(() => {
    if (!patient?.id) return
    async function loadUploads() {
      const { data } = await supabase.from('medical_record_attachments').select('*')
        .eq('patient_id', patient.id).order('uploaded_at', { ascending: false })
      setMyUploads(data || [])
    }
    loadUploads()
  }, [patient?.id])
  // Found going through your own test run: "Your uploads" had no way to
  // remove a mistaken upload at all, only View. Blocked once a file is
  // tied to a real submitted claim (insurance_claim_id set) - removing
  // evidence out from under an existing claim would be a real problem,
  // not a convenience.
  async function handleRemoveUpload(id) {
    if (isReadOnly) return
    await supabase.from('medical_record_attachments').delete().eq('id', id)
    setMyUploads(prev => prev.filter(u => u.id !== id))
  }

  // ── Clinic verification for patient uploads ──────────────────────────────
  // Same underlying design as the out-of-network clinic verification used
  // in share.jsx (the "clinic verifying itself" side of this) - not a
  // second, parallel system. Reuses the exact same real registry table
  // (`directory_clinics`, sourced from Companies Registry + ORPHF open
  // data) that Find Care already queries, rather than inventing a new one.
  // Freshness window matches the agreed 365 days (same as e-PC renewal).
  // NOTE: assumes `directory_clinics` carries (or is extended with)
  // `verification_status` and `last_verified_at` columns, and that a
  // `clinic_verification_requests` table exists for the pending/email-sent
  // state - reconcile these exact names with share.jsx's real schema once
  // that file is rebuilt, so the two never drift into two different systems.
  const [pendingUploadFile,setPendingUploadFile]=useState(null)
  const [uploadStage,setUploadStage]=useState('idle') // idle | identify_clinic | confirm | done
  const [clinicSearch,setClinicSearch]=useState('')
  const [clinicPhone,setClinicPhone]=useState('')
  const [clinicMatches,setClinicMatches]=useState([])
  const [selectedClinic,setSelectedClinic]=useState(null)
  const [verifyingClinic,setVerifyingClinic]=useState(false)
  const [uploadOutcome,setUploadOutcome]=useState(null) // {status:'verified'|'pending'|'unverified', clinicName?}
  const [nameCheck,setNameCheck]=useState(null) // {checked, nameFound, matches} | null

  function handlePickFile(file) {
    if (!file) return
    setPendingUploadFile(file)
    setUploadStage('identify_clinic')
    setClinicSearch(''); setClinicPhone(''); setClinicMatches([]); setSelectedClinic(null); setUploadOutcome(null); setNameCheck(null)
  }

  async function searchUploadClinic(term) {
    setClinicSearch(term)
    setSelectedClinic(null)
    if (!term.trim()) { setClinicMatches([]); return }
    const { data } = await supabase.from('directory_clinics').select('*').ilike('name', `%${term}%`).limit(6)
    setClinicMatches(data || [])
  }

  function phonesLooselyMatch(a, b) {
    if (!a || !b) return null // nothing typed yet - not a mismatch, just unconfirmed
    const digitsA = a.replace(/\D/g,'').slice(-8)
    const digitsB = b.replace(/\D/g,'').slice(-8)
    return digitsA && digitsB ? digitsA === digitsB : null
  }

  // Not identity verification - real identity matching for a dependent
  // already happens the real way, every visit, at clinic check-in (see
  // ClinicOps' CheckInSearchScreen). This only catches an honest
  // mistake on the one path that doesn't cover: a document uploaded
  // outside any clinic visit, attached to the wrong profile. Image
  // uploads only (vision needs a readable image, not a PDF/CSV) - never
  // blocks the upload, just a propose-don't-block note on the result
  // screen if the name on the document looks like a different person.
  async function checkUploadNameMatch(file, expectedName) {
    if (!file?.type?.startsWith('image/') || !expectedName) { setNameCheck(null); return }
    try {
      const fileBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const res = await fetch('/api/patient/check_document_name_match', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ fileBase64, mediaType: file.type, expectedName }),
      })
      const data = await res.json()
      setNameCheck(data)
    } catch {
      setNameCheck(null)
    }
  }

  async function proceedWithUpload({ clinicId=null, verificationStatus, isGovernmentRecord=false }) {
    if (!pendingUploadFile || !patient?.id || isReadOnly) return
    setUploading(true)
    setUploadError(null)
    const path = `${patient.medsa_id || patient.id}/${Date.now()}-${pendingUploadFile.name}`
    const { error: uploadErr } = await supabase.storage.from('patient-uploaded-records').upload(path, pendingUploadFile)
    if (uploadErr) { setUploadError(uploadErr.message); setUploading(false); return }
    // Storing the path, not a public URL - this bucket should be private,
    // with a signed, expiring URL generated only when actually viewed
    // (same pattern already used for policy-contracts elsewhere in this
    // app). A permanent public URL for medical documents would mean
    // anyone with the link could view them without ever authenticating.
    const { error: insErr } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'other', file_url: path, file_name: pendingUploadFile.name,
      verification_status: verificationStatus, verified_clinic_id: clinicId, is_government_record: isGovernmentRecord,
    })
    if (insErr) { setUploadError(insErr.message); setUploading(false); return }
    const { data } = await supabase.from('medical_record_attachments').select('*')
      .eq('patient_id', patient.id).order('uploaded_at', { ascending: false })
    setMyUploads(data || [])
    checkUploadNameMatch(pendingUploadFile, patient.full_name) // fire-and-forget, surfaces on the done screen once it resolves
    setUploading(false)
    setUploadStage('idle')
    setPendingUploadFile(null)
  }

  // Fixed Oct 21 - this used to auto-mark a brand-new document "verified"
  // whenever the CLINIC had standing verification on file (within 365
  // days), on the theory that a verified clinic vouches for whatever it
  // sends. That conflated two different kinds of trust: clinic-identity
  // trust (legitimately long-lived - the clinic really is who it says it
  // is) does not mean document-authenticity trust (this specific receipt
  // is real) - nothing stopped a patient from uploading a fake receipt
  // once their clinic happened to have verified status on file. Every
  // patient upload through this flow is now always unverified, and feeds
  // through to the insurer immediately rather than waiting on a clinic
  // confirmation that could never actually attest to THIS document
  // anyway. See the QA checklist's "Unverified claims" pinned note.
  async function handleConfirmClinic(clinic) {
    setSelectedClinic(clinic)
    // Government-record routing, per your call: a match against a real
    // public facility (ownership_type='public' - Hospital Authority/
    // Department of Health, same registry /share already uses) doesn't
    // automatically mean "not a bill" - a public-hospital visit can still
    // generate a real fee a patient wants to claim. What you actually
    // described (an eHealth HK account export) is a general-record
    // transfer, not a receipt, and only the patient themselves knows
    // which this is - so ask, rather than inferring from the clinic type
    // alone and risking silently blocking a legitimate public-hospital
    // claim.
    if (clinic.ownership_type === 'public') {
      setUploadStage('public_institution_type')
      return
    }
    setVerifyingClinic(true)
    await proceedWithUpload({ clinicId: clinic.id, verificationStatus: 'unverified' })
    setVerifyingClinic(false)
    setUploadOutcome({ status:'unverified', clinicName: clinic.name })
    setUploadStage('done')
  }

  async function handlePublicInstitutionChoice(isGovernmentRecord) {
    if (!selectedClinic) return
    setVerifyingClinic(true)
    await proceedWithUpload({ clinicId: selectedClinic.id, verificationStatus: 'unverified', isGovernmentRecord })
    setVerifyingClinic(false)
    setUploadOutcome({ status: isGovernmentRecord?'government':'unverified', clinicName: selectedClinic.name })
    setUploadStage('done')
  }

  async function handleClinicNotListed() {
    // No registry match at all - the upload still isn't blocked (a
    // patient shouldn't lose access to their own document over an
    // automated-matching miss), but it's honestly marked unverified
    // rather than silently treated as confirmed.
    await proceedWithUpload({ clinicId: null, verificationStatus: 'unverified' })
    setUploadOutcome({ status:'unverified' })
    setUploadStage('done')
  }

  function resetUploadFlow() {
    setUploadStage('idle'); setPendingUploadFile(null); setClinicSearch(''); setClinicPhone('')
    setClinicMatches([]); setSelectedClinic(null); setUploadOutcome(null); setNameCheck(null)
  }
  // Real records only - the honest empty state below handles the
  // no-data case, no demo fallback needed.
  const hasLiveData = records.length > 0
  const [tab,setTab]=useState('all')
  const [expanded,setExpanded]=useState(null)

  // Deep-link from Calendar's "View record" - land straight on this
  // record, expanded, with its real "Download" button right there ready
  // to tap (not auto-triggered - arriving here shouldn't itself start a
  // download the patient didn't ask for). Waits for `records` to actually
  // contain it (this screen's own data can still be loading on first
  // navigation) rather than firing once and giving up.
  useEffect(() => {
    if (!deepLinkRecordId) return
    const raw = records.find(r => r.id === deepLinkRecordId)
    if (!raw) return
    setTab('all')
    setExpanded(deepLinkRecordId)
    onConsumeDeepLink?.()
  }, [deepLinkRecordId, records])

  // Real vaccination records, grouped by vaccine name into the same shape
  // the UI already renders - was previously a hardcoded array of 5
  // vaccines shown identically to every patient regardless of the real
  // `vaccinations` prop this component already receives (and previously
  // ignored entirely). Assumes a `vaccinations` row per dose:
  // {vaccine_name, dose_label, administered_date, status, status_label}.
  const vaccineGroups = Object.values(
    vaccinations.reduce((acc, v) => {
      const key = v.vaccine_name
      if (!acc[key]) acc[key] = { name: v.vaccine_name, status: v.status||'ok', label: v.status_label||'On file', doses: [] }
      acc[key].doses.push([v.dose_label || 'Dose', v.administered_date ? new Date(v.administered_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}) : '—'])
      // The most recent dose's status reflects the vaccine's current
      // standing (e.g. a booster due date), so let a later row's status
      // override an earlier one rather than freezing on the first seen.
      acc[key].status = v.status || acc[key].status
      acc[key].label = v.status_label || acc[key].label
      return acc
    }, {})
  )
  const providers=[] // No real data-sharing consent system exists yet
  // to back this list (which institutions/doctors can see this patient's
  // records) - was previously hardcoded identically for every patient,
  // including toggles that didn't actually control anything real.
  // Medical record and vaccination titles/labels were never translated -
  // shown in English regardless of selected language. One dictionary
  // covers records, vaccines, and providers since they share phrasing.
  const MED_TERM_ZH = {
    'Blood panel — full CBC':'血液檢查——全血細胞計數','General check-up':'一般身體檢查','Chest X-ray':'胸部X光',
    'Allergy test results':'過敏測試結果','Queen Elizabeth Hospital':'伊利沙伯醫院','Lab':'化驗所',
    'Matilda International':'明德國際醫院','Visit':'診症','Ruttonjee Hospital':'律敦治醫院','Imaging':'影像檢查',
    'Uploaded manually':'手動上傳','PDF':'PDF','Synced':'已同步','Manual':'手動',
    'Haemoglobin':'血紅蛋白','WBC':'白血球','Glucose':'血糖','Ordered by':'醫囑醫生',
    'Blood pressure':'血壓','BMI':'身高體重指數','Heart rate':'心率','Notes':'備註',
    'Findings':'檢查結果','No active TB. Lungs clear.':'沒有活躍肺結核,肺部清晰。','Radiologist':'放射科醫生',
    'Penicillin':'青黴素','⚠ Severe allergy':'⚠ 嚴重過敏','Verified by':'核實人','Pending review':'待審核',
    'Mild iron deficiency':'輕度缺鐵',
    'COVID-19':'2019冠狀病毒病','Influenza (seasonal)':'季節性流感','Hepatitis B':'乙型肝炎','HPV (Gardasil 9)':'HPV(加衛苗9)',
    'Tetanus / Td booster':'破傷風/Td加強劑','Up to date':'已完成','Due soon':'即將到期','Complete':'已完成','Overdue':'已逾期',
    'Dose 1 — BioNTech':'第1劑——BioNTech','Dose 2 — BioNTech':'第2劑——BioNTech','Booster 1':'第1劑加強劑','Booster 2 — XBB':'第2劑加強劑——XBB',
    '2023–24 Quadrivalent':'2023–24四價疫苗','2024–25 — Book now':'2024–25——立即預約','Recommended':'建議接種',
    'Dose 1':'第1劑','Dose 2':'第2劑','Dose 3':'第3劑','Last booster':'上次加強劑',
    'Next due — every 10 yrs':'下次應接種——每10年一次','Overdue 2023':'2023年已逾期',
    'Medsa partner':'Medsa合作夥伴','Private practitioner':'私人執業醫生','Valley Fitness Clinic':'谷澤健身診所',
    'Non-Medsa':'非Medsa','Link share':'連結分享','On file':'已記錄',
  }
  function mt(term) {
    if (isEn || !term) return term
    return String(term).split(' · ').map(part => MED_TERM_ZH[part] || part).join(' · ')
  }
  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{background:__theme.accentXLight,borderBottom:`0.5px solid ${__theme.accentLight}`,padding:'10px 16px',display:'flex',gap:'8px',alignItems:'center'}}>
        <span style={{color:__theme.accent}}>◇</span>
        <span style={{fontSize:'12px',color:__theme.accent}}>{isEn?'You control exactly what each provider sees.':'您完全掌控每位醫療提供者可查看的內容。'}</span>
      </div>
      <div style={{display:'flex',background:C.cream,borderBottom:`0.5px solid ${C.border}`,overflowX:'auto'}}>
        {[['all',isEn?'All records':'所有記錄'],['vax',isEn?'Vaccinations':'疫苗'],['plans',isEn?'Treatment plans':'療程計劃'],['sharing',isEn?'Sharing':'分享'],['upload',isEn?'Upload':'上傳']].map(([k,l])=>(
          <div key={k} onClick={()=>setTab(k)} style={{flex:1,padding:'11px 8px',fontSize:'12px',fontWeight:500,color:tab===k?__theme.accent:C.textSub,textAlign:'center',borderBottom:`2px solid ${tab===k?__theme.accent:'transparent'}`,cursor:'pointer',whiteSpace:'nowrap'}}>{l}</div>
        ))}
      </div>
      {tab==='all'&&<>
        <SecLabel>{isEn?'Recent records':'最近記錄'}</SecLabel>
        {hasLiveData&&<div style={{padding:'0 16px 12px'}}>
          {!bundleMode&&<div onClick={()=>setBundleMode(true)} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer'}}>{'\u2295'} {isEn?'Bundle records to share or export':'合併記錄以分享或匯出'}</div>}
          {bundleMode&&<Card style={{padding:'12px 14px'}}>
            <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
              <input value={bundleFilter} onChange={e=>setBundleFilter(e.target.value)} placeholder={isEn?'e.g. cancer - filter and select matching records':'例如癌症 - 篩選並選取相關記錄'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',boxSizing:'border-box'}}/>
              <Btn style={{fontSize:'12px'}} onClick={selectAllMatching}>{isEn?'Select matching':'選取相關'}</Btn>
            </div>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{selectedIds.size} {isEn?'selected':'項已選取'}</div>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setBundleMode(false);setSelectedIds(new Set());setBundleFilter('')}}>{isEn?'Cancel':'取消'}</Btn>
              <Btn style={{flex:1,fontSize:'12px'}} disabled={selectedIds.size===0} onClick={()=>onShareBundle(Array.from(selectedIds))}>{isEn?'Share':'分享'}</Btn>
              <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={selectedIds.size===0||generatingPdf} onClick={downloadBundle}>{generatingPdf?(isEn?'Generating...':'生成中...'):(isEn?'Download PDF':'下載 PDF')}</Btn>
            </div>
          </Card>}
        </div>}
        {/* A referral used to be a permanently-second-class section stuck
            below every record regardless of actual date - an old
            referral always read as older than a brand-new record even
            when it wasn't, and a new referral never surfaced near the
            top. Both record and referral cards are now one single feed,
            merge-sorted by real date so recency actually means recency,
            not "whichever list this item happened to live in". */}
        {(()=>{
          // The originating visit now threads inside its referral card
          // (title/diagnosis/receipt, see referralItems below) - without
          // this filter the exact same consultation also kept showing as
          // its own separate top-level card, duplicated.
          const sourceApptIds = new Set(referrals.map(r=>r.source_appointment_id).filter(Boolean))
          const recordItems = records.filter(r=>!sourceApptIds.has(r.appointment_id)).map(r=>{
            const receipt = transactions.find(t => t.medical_record_id === r.id)
            return { kind:'record', sortDate: new Date(r.date_of_record),
              id: r.id,
              icon: r.record_type==='lab'?'◉':r.record_type==='imaging'?'▣':r.record_type==='procedure'?'◇':'◎',
              bg: r.record_type==='lab'?C.blueLight:r.record_type==='imaging'?C.amberLight:r.record_type==='procedure'?C.brownLight:__theme.accentLight,
              title: r.title,
              sub: `${r.institutions?.name||'Unknown'} · ${r.record_type}`,
              date: new Date(r.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}),
              src: r.source==='synced'?'Synced':'Manual',
              // Real gap: this used to also show the full r.notes here, as
              // one inline label/value row with no line-break support at
              // all - a structured note (one field per line) ran together
              // as a single illegible string. Per your call, full notes
              // stay on the receipt (lib/receiptPdf.js, which does respect
              // line breaks) - this card is diagnosis/department at a glance.
              details: [
                ['Diagnosis',r.diagnosis||'—'], ['Department',r.department||'—'],
                ...(receipt ? [['Receipt', `HK$${(receipt.patient_pays||0).toFixed(2)} paid via ${receipt.payment_method} on ${new Date(receipt.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`]] : []),
              ],
              receiptTxn: receipt,
            }
          })
          // Multiple referrals can share one originating visit - a
          // second referral sent from the same consultation, or a
          // "Refer to another specialist" chain after a decline. Each
          // used to render as its own full card, repeating the same
          // REFERRING VISIT section every time. Grouped by
          // source_appointment_id instead, so that section shows once
          // and every referral against it nests underneath as its own
          // "Referred to X" entry.
          const referralGroups = {}
          referrals.forEach(ref=>{
            const toWho = ref.to_doctor_name || ref.referred_to_practitioner_name || (isEn?'Unnamed receiving practitioner':'未具名接收醫療人員')
            const sourceRecord = ref.source_appointment_id ? referralSourceRecords[ref.source_appointment_id] : null
            const key = ref.source_appointment_id || `standalone:${ref.id}`
            if (!referralGroups[key]) referralGroups[key] = { key, sourceRecord, entries: [] }
            referralGroups[key].entries.push({ ref, toWho,
              consults: ref.referral_consultations||[],
              followup: ref.followup_appointment_id ? referralFollowups[ref.followup_appointment_id] : null,
            })
          })
          const referralItems = Object.values(referralGroups).map(g=>{
            // Oldest first - the original attempt, then any "Refer to
            // another specialist" tries after it, in the order sent.
            g.entries.sort((a,b)=>new Date(a.ref.created_at)-new Date(b.ref.created_at))
            const firstRef = g.entries[0].ref
            const sourceReceipt = g.sourceRecord ? transactions.find(t=>t.medical_record_id===g.sourceRecord.id) : null
            return { kind:'referral', key:g.key,
              sortDate: g.sourceRecord ? new Date(g.sourceRecord.date_of_record) : new Date(firstRef.created_at),
              sourceRecord: g.sourceRecord, sourceReceipt, entries: g.entries, firstRef,
              cardTitle: g.sourceRecord?.title || (isEn?'Referred to':'轉介至')+' '+g.entries[0].toWho,
            }
          })
          const feedItems = [...recordItems, ...referralItems].sort((a,b)=>b.sortDate-a.sortDate)
          if (feedItems.length===0) return <div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No records yet - these appear once a clinic logs a visit.':'暫無記錄 - 診所記錄就診後將顯示於此。'}</div>
          return feedItems.map(item => item.kind==='record' ? (
          <Card key={item.id} onClick={()=>bundleMode?toggleSelect(item.id):setExpanded(expanded===item.id?null:item.id)}>
            <div style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'flex-start'}}>
              {bundleMode&&<div style={{width:20,height:20,borderRadius:5,border:`1.5px solid ${selectedIds.has(item.id)?__theme.accent:C.border}`,background:selectedIds.has(item.id)?__theme.accent:'transparent',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,marginTop:'2px',color:'#fff',fontSize:'12px'}}>{selectedIds.has(item.id)?'✓':''}</div>}
              <div style={{width:38,height:38,borderRadius:'10px',background:item.bg,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'18px',color:__theme.accent,flexShrink:0}}>{item.icon}</div>
              <div style={{flex:1}}><div style={{fontSize:'14px',fontWeight:500}}>{mt(item.title)}</div><div style={{fontSize:'12px',color:C.textSub}}>{mt(item.sub)}</div></div>
              <div style={{textAlign:'right',flexShrink:0}}><div style={{fontSize:'11px',color:C.textMuted}}>{item.date}</div><span style={{fontSize:'10px',background:item.src==='Synced'?__theme.accentLight:C.brownLight,color:item.src==='Synced'?__theme.accent:C.brown,padding:'2px 8px',borderRadius:'20px',fontWeight:500}}>{mt(item.src)}</span></div>
            </div>
            {expanded===item.id&&<div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}>
              {item.details.map(([l,v])=><div key={l} style={{display:'flex',justifyContent:'space-between',padding:'5px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}><span style={{color:C.textSub}}>{mt(l)}</span><span style={{fontWeight:500}}>{mt(v)}</span></div>)}
              <div style={{display:'flex',gap:'8px',marginTop:'12px'}}>
                <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{
                  const text = `${item.title}\n${item.details.map(([l,v])=>`${l}: ${v}`).join('\n')}`
                  if (navigator.share) navigator.share({title:item.title, text})
                  else { navigator.clipboard.writeText(text); alert(isEn?'Copied to clipboard':'已複製到剪貼簿') }
                }}>Share</Btn>
                <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={async ()=>{
                  // A visit that was actually billed gets the exact same
                  // receipt design the clinic downloads for it (shared
                  // lib/receiptPdf.js) - medications, itemized charges,
                  // treatment plan usage banner, clinic branding, all of
                  // it. Only a record with no linked transaction (never
                  // billed - e.g. a manually-added record) falls back to
                  // the simpler record-only PDF, since there's no payment
                  // data to build a real receipt from.
                  if (item.receiptTxn) {
                    await fetchAndDownloadConsultationReceipt(supabase, item.receiptTxn)
                    return
                  }
                  const { jsPDF } = await import('jspdf')
                  const doc = new jsPDF()
                  const pageWidth = doc.internal.pageSize.getWidth()
                  const pageHeight = doc.internal.pageSize.getHeight()
                  const subtitle = `${patient.full_name || ''} · ${patient.medsa_id || ''} · Patient Record`
                  drawPdfHeader(doc, pageWidth, subtitle)
                  drawPdfRecordCard(doc, 40, pageWidth, pageHeight, {
                    title: item.title || 'Consultation',
                    dateInstitution: `${item.date || ''}${item.sub?` · ${item.sub}`:''}`,
                    details: item.details.filter(([l])=>l!=='Receipt'),
                    receiptText: null,
                    subtitle,
                  })
                  drawPdfFooter(doc, pageWidth, pageHeight)
                  const blob = doc.output('blob')
                  const url = URL.createObjectURL(blob)
                  const a = document.createElement('a')
                  a.href = url; a.download = `${item.title.replace(/[^a-z0-9]/gi,'_')}.pdf`
                  document.body.appendChild(a); a.click(); document.body.removeChild(a)
                  URL.revokeObjectURL(url)
                }}>Download</Btn>
              </div>
            </div>}
          </Card>
          ) : (()=>{
            const { key, sourceRecord, sourceReceipt, entries, firstRef, cardTitle } = item
            const isOpen = expandedReferral===key
            const lastEntry = entries[entries.length-1]
            const statusOf = (ref) => ref.clinical_status==='completed'?(isEn?'Results in':'已有結果'):ref.clinical_status==='declined'?(isEn?'Declined':'已拒絕'):ref.clinical_status==='accepted'?(isEn?'Accepted':'已接受'):(isEn?'Awaiting decision':'待決定')
            const badgeStyle = (ref) => ({ background: ref.clinical_status==='completed'?__theme.accentLight:ref.clinical_status==='declined'?C.redLight:C.brownLight, color: ref.clinical_status==='completed'?__theme.accent:ref.clinical_status==='declined'?C.red:C.brown })
            return (
              <Card key={key} onClick={()=>setExpandedReferral(isOpen?null:key)}>
                <div style={{padding:'14px 16px',display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
                  <div>
                    <div style={{fontSize:'14px',fontWeight:500}}>{cardTitle}</div>
                    <div style={{fontSize:'12px',color:C.textSub}}>{sourceRecord||entries.length>1?'':(isEn?'Referred to':'轉介至')+' '+entries[0].toWho+' · '}{new Date(sourceRecord?.date_of_record||firstRef.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>
                  </div>
                  <span style={{fontSize:'10px',padding:'2px 8px',borderRadius:'20px',fontWeight:500,...badgeStyle(lastEntry.ref)}}>{statusOf(lastEntry.ref)}</span>
                </div>
                {isOpen&&<div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}>
                  <div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,marginBottom:'4px'}}>{isEn?'REFERRING VISIT':'轉介診症'}</div>
                  {sourceRecord&&<>
                    <div style={{fontSize:'12px',marginBottom:'4px'}}><strong>{isEn?'Visit':'診症'}:</strong> {sourceRecord.title} ({new Date(sourceRecord.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})})</div>
                    {sourceRecord.diagnosis&&<div style={{fontSize:'12px',marginBottom:'4px'}}><strong>{isEn?'Diagnosis':'診斷'}:</strong> {sourceRecord.diagnosis}</div>}
                    {sourceReceipt&&<div onClick={async(e)=>{e.stopPropagation();await fetchAndDownloadConsultationReceipt(supabase, sourceReceipt)}} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer',marginBottom:'4px'}}>{isEn?'Download receipt':'下載收據'} ({isEn?'ready now':'現已可用'})</div>}
                  </>}
                  {!sourceRecord&&firstRef.reason&&<div style={{fontSize:'12px',marginBottom:'4px'}}><strong>{isEn?'Reason':'原因'}:</strong> {firstRef.reason}</div>}
                  {!sourceRecord&&firstRef.diagnosis&&<div style={{fontSize:'12px',marginBottom:'4px'}}><strong>{isEn?'Diagnosis':'診斷'}:</strong> {firstRef.diagnosis}</div>}
                  {entries.map((entry,ei)=>(
                    <div key={entry.ref.id} style={{marginTop:'10px',paddingTop:'10px',borderTop:`0.5px solid ${C.border}`}}>
                      <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px'}}>
                        <div style={{fontSize:'12px',fontWeight:600}}>{isEn?'Referred to':'轉介至'} {entry.toWho}</div>
                        <span style={{fontSize:'9px',padding:'2px 7px',borderRadius:'20px',fontWeight:500,...badgeStyle(entry.ref)}}>{statusOf(entry.ref)}</span>
                      </div>
                      {entry.ref.clinical_status==='declined'&&entry.ref.decline_reason&&<div style={{fontSize:'12px',color:C.red,marginBottom:'4px'}}><strong>{isEn?'Decline reason':'拒絕原因'}:</strong> {entry.ref.decline_reason}</div>}
                      {entry.consults.length===0&&entry.ref.clinical_status!=='declined'&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'4px'}}>{isEn?'No result yet from the receiving practitioner.':'尚未收到接收醫療人員的結果。'}</div>}
                      {entry.consults.map((cons,j)=>(
                        <div key={cons.id} style={{marginTop:j===0?'4px':'8px',paddingTop:j===0?0:'8px',borderTop:j===0?'none':`0.5px dashed ${C.border}`}}>
                          <div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,marginBottom:'4px'}}>{isEn?'RESULT':'結果'} - {cons.practitioner_name||(isEn?'Receiving practitioner':'接收醫療人員')} ({new Date(cons.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})})</div>
                          {cons.findings&&<div style={{fontSize:'12px',marginBottom:'4px'}}><strong>{isEn?'Findings':'檢查結果'}:</strong> {cons.findings}</div>}
                          {cons.interventions&&<div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}><strong style={{color:C.text}}>{isEn?'Interventions':'處理方式'}:</strong> {cons.interventions}</div>}
                          {(cons.document_paths||[]).map((p,k)=>(
                            <div key={k} onClick={(e)=>{e.stopPropagation();openReferralAttachment(p)}} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer',marginTop:'2px'}}>📄 {p.split('/').pop()}</div>
                          ))}
                        </div>
                      ))}
                      {entry.followup&&<div style={{marginTop:'8px',paddingTop:'8px',borderTop:`0.5px dashed ${C.border}`}}>
                        <div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,marginBottom:'4px'}}>{isEn?'FOLLOW-UP':'跟進預約'}</div>
                        <div style={{fontSize:'12px'}}>{new Date(entry.followup.scheduled_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - {entry.followup.doctor_name||entry.toWho}{entry.followup.status==='cancelled'?(isEn?' (cancelled)':'（已取消）'):entry.followup.status==='completed'?(isEn?' (completed)':'（已完成）'):''}</div>
                      </div>}
                    </div>
                  ))}
                </div>}
              </Card>
            )
          })())
        })()}
      </>}
      {tab==='vax'&&<>
        <SecLabel>{isEn?'Vaccination passport':'疫苗接種護照'}</SecLabel>
        {vaccineGroups.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No vaccination records yet - these appear once a clinic logs one.':'暫無疫苗記錄 - 診所記錄後將顯示於此。'}</div>}
        {vaccineGroups.map(v=>(
          <Card key={v.name}>
            <div style={{padding:'14px 16px',display:'flex',justifyContent:'space-between',alignItems:'center'}}><span style={{fontSize:'14px',fontWeight:500}}>{mt(v.name)}</span><Badge text={mt(v.label)} type={v.status}/></div>
            <div style={{padding:'0 16px 14px'}}>
              {v.doses.map(([d,date],i)=>(
                <div key={i} style={{display:'flex',gap:'10px',alignItems:'center',padding:'5px 0',borderTop:`0.5px solid ${C.border}`}}>
                  <div style={{width:8,height:8,borderRadius:'50%',background:v.status==='full'?C.amber:__theme.accent,flexShrink:0}}/>
                  <div style={{flex:1,fontSize:'12px',color:C.textSub}}><strong style={{color:C.text}}>{mt(d)}</strong></div>
                  <span style={{fontSize:'11px',color:C.textMuted}}>{date}</span>
                </div>
              ))}
            </div>
          </Card>
        ))}
        {vaccineGroups.length>0&&<div style={{padding:'0 16px 16px'}}><Btn variant="primary" style={{width:'100%'}}>📅 {isEn?'Book overdue vaccinations':'預約逾期疫苗'}</Btn></div>}
      </>}
      {tab==='plans'&&<>
        <SecLabel>{isEn?'Treatment plans':'療程計劃'}</SecLabel>
        {treatmentPlansLoading&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'Loading...':'載入中...'}</div>}
        {!treatmentPlansLoading&&treatmentPlans.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No treatment plans yet - these appear once a clinic sets one up for you.':'暫無療程計劃 - 診所為您設立後將顯示於此。'}</div>}
        {treatmentPlans.map(p=>{
          const remaining = (p.sessions_paid||0) - (p.sessions_used||0)
          const expired = p.expiry_date && new Date(p.expiry_date) < new Date()
          const badgeType = p.status==='completed' ? 'full' : expired ? 'due' : 'ok'
          const badgeLabel = p.status==='completed' ? (isEn?'Completed':'已完成') : expired ? (isEn?'Expired':'已過期') : (isEn?'Active':'使用中')
          return (
            <Card key={p.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
                <div>
                  <div style={{fontSize:'14px',fontWeight:600}}>{mt(p.plan_name)}</div>
                  <div style={{fontSize:'11px',color:C.textSub}}>{p.institutions?.name||'Medsa'}</div>
                </div>
                <Badge text={badgeLabel} type={badgeType}/>
              </div>
              <div style={{display:'flex',gap:'16px',marginBottom:'6px'}}>
                <div><div style={{fontSize:'10px',color:C.textMuted}}>{isEn?'Sessions remaining':'剩餘節數'}</div><div style={{fontSize:'15px',fontWeight:700,color:remaining>0?__theme.accent:C.amber}}>{remaining} / {p.sessions_paid||0}</div></div>
                {p.price_total!=null&&<div><div style={{fontSize:'10px',color:C.textMuted}}>{isEn?'Total paid':'總付款'}</div><div style={{fontSize:'13px',fontWeight:600}}>HK${(p.price_total||0).toFixed(2)}</div></div>}
              </div>
              {p.expiry_date&&<div style={{fontSize:'11px',color:C.textSub,marginBottom:'8px'}}>{isEn?'Expires':'到期日'} {new Date(p.expiry_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>}
              <div onClick={()=>handleDownloadPlanReceipt(p)} style={{fontSize:'11px',color:__theme.accent,cursor:'pointer',marginTop:'4px'}}>{'⬇'} {isEn?'Download plan receipt (PDF)':'下載療程收據 (PDF)'}</div>
            </Card>
          )
        })}
      </>}
      {tab==='sharing'&&<>
        {!accessRequestsLoading&&accessRequests.length>0&&<>
          <SecLabel>{isEn?'Pending access requests':'待處理的存取請求'}</SecLabel>
          {accessRequests.map(req=>(
            <Card key={req.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
              <div style={{fontSize:'13px',fontWeight:600,marginBottom:'2px'}}>{req.requesting_clinic||req.requesting_staff}</div>
              <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px'}}>{isEn?'Requesting your records':'要求查看您的記錄'}{req.reason?` - ${req.reason}`:''}</div>
              <div style={{display:'flex',gap:'8px'}}>
                <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>handleAccessDecision(req,true)}>{isEn?'Approve':'批准'}</Btn>
                <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>handleAccessDecision(req,false)}>{isEn?'Deny':'拒絕'}</Btn>
              </div>
            </Card>
          ))}
        </>}
        <SecLabel>{isEn?'Who can see your records':'誰可以查看您的記錄'}</SecLabel>
        {providers.length===0&&<div style={{margin:'0 16px 10px',padding:'20px',textAlign:'center',color:C.textMuted,fontSize:'13px'}}>{isEn?'No access controls set up yet.':'尚未設定存取控制。'}</div>}
        <Card>
          {providers.map((p,i)=>(
            <div key={p.init} style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'center',borderBottom:i<providers.length-1?`0.5px solid ${C.border}`:'none'}}>
              <div style={{width:36,height:36,borderRadius:'10px',background:__theme.accentLight,color:__theme.accent,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'12px',fontWeight:600,flexShrink:0}}>{p.init}</div>
              <div style={{flex:1}}><div style={{fontSize:'13px',fontWeight:500}}>{mt(p.name)}</div><div style={{fontSize:'11px',color:C.textSub}}>{mt(p.sub)}</div></div>
              <Toggle checked={p.on}/>
            </div>
          ))}
        </Card>
        <SecLabel>{isEn?'Record type controls':'記錄類型控制'}</SecLabel>
        <Card>
          {['Lab results','Visit summaries','Imaging','Surgical history','Vaccinations','Mental health records','Allergy info'].map((item,i,arr)=>(
            <div key={item} style={{padding:'12px 16px',display:'flex',justifyContent:'space-between',alignItems:'center',borderBottom:i<arr.length-1?`0.5px solid ${C.border}`:'none',fontSize:'13px'}}>
              <span>{item}</span><Toggle checked={item!=='Mental health records'&&item!=='Surgical history'}/>
            </div>
          ))}
        </Card>
        <div style={{padding:'0 16px 16px'}}><Btn variant="primary" style={{width:'100%'}}>◇ {isEn?'Create one-time access link':'建立一次性存取連結'}</Btn></div>
      </>}
      {tab==='upload'&&<>
        <SecLabel>{isEn?'Upload a record':'上傳記錄'}</SecLabel>

        {uploadStage==='idle'&&<>
          <label style={{margin:'0 16px 10px',border:`1.5px dashed ${C.border}`,borderRadius:'14px',padding:'28px 20px',textAlign:'center',background:C.cream,cursor:'pointer',display:'block'}}>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png,.csv" style={{display:'none'}} onChange={e=>handlePickFile(e.target.files[0])}/>
            <div style={{fontSize:'32px',color:__theme.accent,marginBottom:'10px'}}>◈</div>
            <div style={{fontSize:'14px',fontWeight:500,marginBottom:'4px'}}>{isEn?'Tap to upload':'點擊上傳'}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px'}}>{isEn?'Non-Medsa hospitals, overseas providers, personal files':'非Medsa醫院、海外醫療機構或個人文件'}</div>
            <div style={{display:'flex',gap:'6px',justifyContent:'center',flexWrap:'wrap'}}>
              {['PDF','JPG/PNG','CSV'].map(t=><span key={t} style={{fontSize:'10px',background:__theme.accentLight,color:__theme.accent,padding:'3px 10px',borderRadius:'20px'}}>{t}</span>)}
            </div>
          </label>
          <div style={{margin:'0 16px 10px',fontSize:'11px',color:C.textMuted,lineHeight:1.5}}>{isEn?"You'll be asked which clinic this is from, so we can verify it against the real registry - same check used for out-of-network clinic access.":'系統會詢問此文件來自哪間診所，以便與真實登記冊核對——與非Medsa診所存取所用的核實方式相同。'}</div>
        </>}

        {uploadStage==='identify_clinic'&&<Card style={{padding:'16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{isEn?'Which clinic is this record from?':'此記錄來自哪間診所？'}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>{isEn?"We check this against the real government clinic registry, not what you type - this just helps us find the right one.":'我們會核對真實的政府診所登記冊，而非您輸入的內容——此步驟只是協助尋找正確的診所。'}</div>
          <input value={clinicSearch} onChange={e=>searchUploadClinic(e.target.value)} placeholder={isEn?'Clinic name':'診所名稱'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
          <input value={clinicPhone} onChange={e=>setClinicPhone(e.target.value)} placeholder={isEn?'Phone number (as you remember it)':'電話號碼（憑記憶填寫）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box'}}/>
          {clinicMatches.length>0&&<div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'12px'}}>
            {clinicMatches.map(c=>{
              const match = phonesLooselyMatch(clinicPhone, c.contact_phone)
              return (
                <div key={c.id} onClick={()=>handleConfirmClinic(c)} style={{padding:'12px',background:C.card,borderRadius:'10px',cursor:'pointer'}}>
                  <div style={{fontSize:'13px',fontWeight:600}}>{c.name}</div>
                  <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{c.contact_phone||(isEn?'No phone on file':'無電話記錄')}</div>
                  {match===false&&<div style={{fontSize:'10px',color:C.amber,marginTop:'2px'}}>{isEn?"Doesn't match what you typed - check this is the right clinic":'與您輸入的不符 - 請確認是否為正確診所'}</div>}
                  {match===true&&<div style={{fontSize:'10px',color:__theme.accent,marginTop:'2px'}}>{isEn?'✓ Phone matches':'✓ 電話相符'}</div>}
                </div>
              )
            })}
          </div>}
          {clinicSearch.trim()&&clinicMatches.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'12px'}}>{isEn?'No match in the registry yet.':'登記冊中暫無相符結果。'}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={resetUploadFlow}>{isEn?'Cancel':'取消'}</Btn>
            <Btn style={{flex:1}} onClick={handleClinicNotListed} disabled={uploading}>{isEn?"Can't find it - upload anyway":'找不到 - 仍然上傳'}</Btn>
          </div>
        </Card>}

        {uploadStage==='public_institution_type'&&selectedClinic&&<Card style={{padding:'16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{isEn?`${selectedClinic.name} is a public institution`:`${selectedClinic.name}為公營機構`}</div>
          <div style={{fontSize:'11.5px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>{isEn?"Which is this? A real bill/receipt can still be submitted as an insurance claim - a general record (e.g. something you exported from your own eHealth HK account) is kept for your files only and is never offered as a claim.":'此文件屬於哪一類？實際帳單/收據仍可提交作保險索償 - 一般記錄(例如從您自己的「醫健通」帳戶匯出的文件)僅作個人存檔之用,不會用作索償。'}</div>
          <div style={{display:'flex',flexDirection:'column',gap:'8px'}}>
            <Btn variant="primary" disabled={verifyingClinic} onClick={()=>handlePublicInstitutionChoice(false)}>{isEn?'A bill or receipt (may be claimed)':'帳單或收據(可作索償)'}</Btn>
            <Btn disabled={verifyingClinic} onClick={()=>handlePublicInstitutionChoice(true)}>{isEn?"A general record (e.g. eHealth HK export)":'一般記錄(如「醫健通」匯出文件)'}</Btn>
          </div>
        </Card>}

        {uploadStage==='done'&&uploadOutcome&&<Card style={{padding:'16px',textAlign:'center'}}>
          <div style={{fontSize:'28px',marginBottom:'8px'}}>{uploadOutcome.status==='government'?'⌂':'◈'}</div>
          <div style={{fontSize:'13px',color:C.textSub,fontWeight:600,marginBottom:'6px'}}>{uploadOutcome.status==='government'?(isEn?'Saved - government record':'已儲存 - 政府記錄'):(isEn?'Uploaded - unverified':'已上傳 - 未經核實')}</div>
          {uploadOutcome.status==='government'
            ? <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.5}}>{isEn?"Kept for your own files and continuity of care - a government-sourced record isn't a paid receipt, so it's never offered as an insurance claim."
                :'此文件已儲存作個人存檔及延續護理之用 - 政府來源記錄並非付款收據,因此不會用作保險索償。'}</div>
            : <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.5}}>{uploadOutcome.clinicName
                ? (isEn?`Saved and marked unverified. A matching clinic's own standing on file doesn't verify this specific document - it can still be submitted as a claim, just flagged for the insurer's own review.`:`已儲存並標示為未經核實。即使配對的診所本身已登記核實，亦不等於核實此份文件 - 仍可提交作索償，惟會標記供保險公司覆核。`)
                : (isEn?"We couldn't automatically match this to a registered clinic. It's saved and marked unverified - still submittable as a claim, flagged for the insurer's own review.":'無法自動配對至已登記的診所。文件已儲存並標示為未經核實 - 仍可提交作索償，惟會標記供保險公司覆核。')}</div>}
          {nameCheck?.checked&&nameCheck.matches===false&&<div style={{marginTop:'12px',padding:'10px 12px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'8px',fontSize:'11.5px',color:C.amber,lineHeight:1.5,textAlign:'left'}}>
            {isEn?`The name on this document ("${nameCheck.nameFound}") doesn't look like it matches ${patient.full_name} - double check this was uploaded to the right profile.`:`此文件上的姓名(「${nameCheck.nameFound}」)與${patient.full_name}不符 - 請確認文件已上傳至正確的檔案。`}
          </div>}
          <Btn variant="primary" style={{width:'100%',marginTop:'14px'}} onClick={resetUploadFlow}>{isEn?'Done':'完成'}</Btn>
        </Card>}

        {uploadError&&<div style={{margin:'0 16px 10px',fontSize:'12px',color:C.red}}>{uploadError}</div>}
        <SecLabel>{isEn?'Your uploads':'您的上傳'}</SecLabel>
        <div style={{margin:'0 16px 10px',padding:'10px 14px',background:C.card,borderRadius:'10px',fontSize:'11px',color:C.textMuted,lineHeight:1.5}}>
          {isEn?"Medsa only helps transfer whatever you upload - we don't check it's the right document or that it's accurate, and the decision on any claim is the insurer's, never ours. A \"Verified\" badge below reflects a clinic's own confirmation, not a guarantee from Medsa.":'Medsa僅協助轉交您上傳的文件 - 我們並不核實文件是否正確或準確,任何索償的決定均由保險公司作出,並非Medsa。以下的「已核實」標示代表診所自行確認,並非Medsa的保證。'}
        </div>
        {myUploads.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'12px'}}>{isEn?'No files uploaded yet.':'尚未上傳任何文件。'}</div>}
        {myUploads.map(u=>(
          <Card key={u.id} style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'center',marginBottom:'8px'}}>
            <div style={{width:36,height:36,borderRadius:'10px',background:__theme.accentLight,display:'flex',alignItems:'center',justifyContent:'center',color:__theme.accent,fontSize:'18px'}}>◈</div>
            <div style={{flex:1}}>
              <div style={{fontSize:'13px',fontWeight:500}}>{u.file_name}</div>
              <div style={{fontSize:'11px',color:C.textSub}}>{isEn?'Uploaded':'已上傳'} {new Date(u.uploaded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div>
              {u.is_government_record
                ? <span style={{fontSize:'10px',padding:'1px 7px',borderRadius:'20px',fontWeight:600,background:C.card,color:C.textMuted}}>{isEn?'Government record - not claims-eligible':'政府記錄 - 不可用作索償'}</span>
                : u.verification_status&&<span style={{fontSize:'10px',padding:'1px 7px',borderRadius:'20px',fontWeight:600,background:u.verification_status==='verified'?__theme.accentLight:u.verification_status==='pending'?C.amberLight:C.card,color:u.verification_status==='verified'?__theme.accent:u.verification_status==='pending'?C.amber:C.textMuted}}>
                {u.verification_status==='verified'?(isEn?'Verified':'已核實'):u.verification_status==='pending'?(isEn?'Pending verification':'核實中'):(isEn?'Uploaded - Unverified':'已上傳 - 未經核實')}
              </span>}
            </div>
            <div style={{display:'flex',gap:'6px',flexShrink:0}}>
              <Btn style={{fontSize:'11px',padding:'6px 10px'}} onClick={async()=>{
                const { data, error } = await supabase.storage.from('patient-uploaded-records').createSignedUrl(u.file_url, 300)
                if (error) { alert(`Could not open file: ${error.message}`); return }
                window.open(data.signedUrl,'_blank')
              }}>{isEn?'View':'查看'}</Btn>
              {!u.insurance_claim_id&&<span onClick={()=>handleRemoveUpload(u.id)} style={{fontSize:'12px',color:C.red,cursor:'pointer',alignSelf:'center'}}>{isEn?'Remove':'移除'}</span>}
            </div>
          </Card>
        ))}
      </>}
    </div>
  )
}

// ── VIDEO CONSULTATION MODAL ─────────────────────────────────────────────────
// Matches iMeddy's model: video call + medical certificate/referral issuance
// Real, working video call via Jitsi Meet's public server - opens in a new
// browser tab, same mechanism and exact room-naming formula (medsa-{id}-
// {today's date}) as the doctor side in ClinicOpsApp.jsx/PractitionerApp.jsx's
// own startVideoCall - a patient and their doctor calling with the same
// medsaId on the same day land in the same room. Was a fully simulated
// "Connecting…" / fake "Live" placeholder before (VideoCallModal, removed) -
// it never opened a real call, so a patient who booked a video consultation
// had no actual way to have it.
function joinPatientVideoCall(patientDisplayName, roomId) {
  if (!roomId) return
  const roomName = `medsa-${roomId.toString().replace(/[^a-zA-Z0-9]/g,'')}-${new Date().toISOString().slice(0,10)}`
  const name = encodeURIComponent(patientDisplayName || 'Patient')
  window.open(`https://meet.jit.si/${roomName}#config.prejoinPageEnabled=false&userInfo.displayName=%22${name}%22`, '_blank', 'noopener')
}

// Real incoming-call screen - fires when the doctor taps "Video call" on
// their end (see lib/videoCallSignal.js), not just a passive button the
// patient has to remember to go find. Rendered once at the root of the app
// (not inside Calendar) so it interrupts whatever screen the patient is on,
// same as a real phone call. Auto-dismisses after a ring timeout so it
// doesn't sit there forever if the patient's away from their device.
function IncomingCallOverlay({ call, isEn, patient, onDismiss }) {
  const __theme = useContext(ThemeContext)
  useEffect(() => {
    if (!call) return
    const t = setTimeout(onDismiss, 45000)
    return () => clearTimeout(t)
  }, [call, onDismiss])

  if (!call) return null

  function answer() {
    joinPatientVideoCall(patient?.full_name, call.roomId)
    onDismiss()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(10,20,15,0.92)',zIndex:500,display:'flex',flexDirection:'column',alignItems:'center',justifyContent:'center',color:'#fff',padding:'24px'}}>
      <style>{`@keyframes ringPulse{0%,100%{transform:scale(1);opacity:0.55}50%{transform:scale(1.18);opacity:0}}`}</style>
      <div style={{position:'relative',width:100,height:100,marginBottom:'20px',display:'flex',alignItems:'center',justifyContent:'center'}}>
        <div style={{position:'absolute',inset:0,borderRadius:'50%',background:__theme.accent,animation:'ringPulse 1.4s ease-out infinite'}}/>
        <div style={{position:'relative',width:88,height:88,borderRadius:'50%',background:__theme.accentLight,color:__theme.accent,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'32px',fontWeight:700}}>{'◈'}</div>
      </div>
      <div style={{fontSize:'12px',opacity:0.75,marginBottom:'6px',textTransform:'uppercase',letterSpacing:'1px'}}>{isEn?'Video consultation':'視像診症'}</div>
      <div style={{fontSize:'22px',fontWeight:700,marginBottom:'6px',textAlign:'center'}}>{call.doctorName}</div>
      <div style={{fontSize:'13px',opacity:0.7,marginBottom:'40px'}}>{isEn?'is calling…':'來電中…'}</div>
      <div style={{display:'flex',gap:'28px'}}>
        <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'8px'}}>
          <button onClick={onDismiss} style={{width:60,height:60,borderRadius:'50%',background:C.red,border:'none',color:'#fff',fontSize:'22px',cursor:'pointer'}}>{'✕'}</button>
          <span style={{fontSize:'11px',opacity:0.7}}>{isEn?'Decline':'拒接'}</span>
        </div>
        <div style={{display:'flex',flexDirection:'column',alignItems:'center',gap:'8px'}}>
          <button onClick={answer} style={{width:60,height:60,borderRadius:'50%',background:__theme.accent,border:'none',color:'#fff',fontSize:'22px',cursor:'pointer'}}>{'✓'}</button>
          <span style={{fontSize:'11px',opacity:0.7}}>{isEn?'Answer':'接聽'}</span>
        </div>
      </div>
    </div>
  )
}

// Your request: a weekly-ish health-facts column you publish from
// medsa-admin, with the option to pin an edition behind an upgrade.
// Entitlement check mirrors the switcher's own guardianActive logic
// (active, non-expired guardian subscription) plus any non-graduated
// Bump pass - if the signed-in patient is a dependent riding under a
// parent's Guardian subscription, their parent's row is checked too,
// since the child's own row never carries guardian_subscription_active.
function HealthColumnScreen({ isEn, patient={} }) {
  const __theme = useContext(ThemeContext)
  const [items,setItems]=useState([])
  const [loading,setLoading]=useState(true)
  const [isSubscriber,setIsSubscriber]=useState(false)
  const [openId,setOpenId]=useState(null)

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data } = await supabase.from('health_columns').select('*').eq('active',true).lte('published_at', new Date().toISOString().slice(0,10)).order('published_at',{ascending:false})
      setItems(data||[])
      if (patient?.id) {
        const [{ data: bumpRows }] = await Promise.all([
          supabase.from('bump_subscriptions').select('id').eq('patient_id', patient.id).is('graduated_at', null).limit(1),
        ])
        const todayStr = new Date().toISOString().slice(0,10)
        let guardianOk = !!patient.guardian_subscription_active && (!patient.guardian_subscription_expires_at || patient.guardian_subscription_expires_at >= todayStr)
        if (!guardianOk && patient.parent_patient_id) {
          const { data: parentRow } = await supabase.from('patients').select('guardian_subscription_active, guardian_subscription_expires_at').eq('id', patient.parent_patient_id).maybeSingle()
          guardianOk = !!parentRow?.guardian_subscription_active && (!parentRow?.guardian_subscription_expires_at || parentRow.guardian_subscription_expires_at >= todayStr)
        }
        setIsSubscriber((bumpRows&&bumpRows.length>0) || guardianOk)
      } else {
        setIsSubscriber(false)
      }
      setLoading(false)
    }
    load()
  }, [patient?.id])

  if (loading) return <div style={{padding:'40px',textAlign:'center',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div>

  return (
    <div style={{padding:'16px 16px 24px'}}>
      <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,marginBottom:'16px'}}>{isEn?'New editions published regularly - locked ones unlock with any active Medsa Bump or Guardian subscription.':'定期發布新一期 - 鎖定的文章可透過任何有效的Medsa Bump或Guardian訂閱解鎖。'}</div>
      {items.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'Nothing published yet - check back soon.':'暫無發布內容 - 請稍後再查看。'}</div>}
      {items.map(item => {
        const locked = item.is_premium && !isSubscriber
        const open = openId===item.id
        return (
          <div key={item.id} style={{background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px',marginBottom:'12px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'6px'}}>
              <div style={{fontSize:'15px',fontWeight:700,flex:1}}>{item.title}</div>
              {item.is_premium&&<span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',background:__theme.accentXLight,color:__theme.accent,fontWeight:600,flexShrink:0,marginLeft:'8px'}}>{isEn?'Premium':'付費專屬'}</span>}
            </div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{new Date(item.published_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>
            {locked
              ? <div style={{background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'10px',padding:'12px 14px'}}>
                  <div style={{fontSize:'12.5px',color:C.textSub,lineHeight:1.6,marginBottom:'8px'}}>{isEn?'This edition is for Medsa Bump/Guardian subscribers.':'此期文章僅供Medsa Bump/Guardian訂閱者閱讀。'}</div>
                  <div style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:'pointer'}} onClick={()=>window.alert(isEn?'Subscribe to Medsa Bump or Guardian from Account Settings to unlock this.':'請於帳戶設定訂閱Medsa Bump或Guardian以解鎖此內容。')}>{isEn?'Unlock with a subscription →':'訂閱以解鎖 →'}</div>
                </div>
              : <div style={{fontSize:'13px',color:C.text,lineHeight:1.6,whiteSpace:'pre-wrap'}}>{open ? item.body : item.body.slice(0,180)+(item.body.length>180?'…':'')}</div>}
            {!locked&&item.body.length>180&&<div onClick={()=>setOpenId(open?null:item.id)} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginTop:'8px',cursor:'pointer'}}>{open?(isEn?'Show less':'收起'):(isEn?'Read more':'閱讀更多')}</div>}
          </div>
        )
      })}
    </div>
  )
}

// kc-01, reframed - a photo of an ingredient label, not a barcode
// lookup, cross-checked against this patient's own allergies/conditions
// (same for an adult's own profile or a Kids profile - whichever is
// active). Same propose-only framing as every other OCR feature: flags
// to read and judge, never a block/allow verdict.
function IngredientScanScreen({ isEn, patient={} }) {
  const __theme = useContext(ThemeContext)
  const [file,setFile]=useState(null)
  const [preview,setPreview]=useState(null)
  const [scanning,setScanning]=useState(false)
  const [error,setError]=useState(null)
  const [result,setResult]=useState(null)

  function handleFile(f) {
    setFile(f); setResult(null); setError(null)
    if (f) setPreview(URL.createObjectURL(f))
  }

  async function handleScan() {
    if (!file || !patient?.id) return
    setScanning(true); setError(null); setResult(null)
    try {
      const fileBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const res = await fetch('/api/patient/scan_ingredient_label', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ fileBase64, mediaType: file.type, patientId: patient.id }),
      })
      const data = await res.json()
      if (!res.ok) { setError(data.error || (isEn?'Could not scan this label.':'無法掃描此標籤。')); setScanning(false); return }
      setResult(data)
    } catch {
      setError(isEn?'Could not reach the server - try again.':'無法連接伺服器,請重試。')
    }
    setScanning(false)
  }

  return (
    <div style={{padding:'16px 16px 24px'}}>
      <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,marginBottom:'16px'}}>{isEn?"Take or upload a photo of a food/formula/medication/supplement ingredient label - it's read, then checked by plain text matching (not AI judgment) against your known allergies, active medications & supplements, and, if relevant, G6PD-safety guidance. This is a proposal to review, not a safety verdict - always check with a doctor or pharmacist if unsure.":'拍攝或上傳食物/奶粉/藥物/保健品的成分標籤照片 - 系統會讀取內容,再以純文字比對(並非AI判斷)對照您的已知過敏、目前服用的藥物及保健品,以及(如適用)G6PD安全指引。此為建議供您參考,並非安全判斷 - 如有疑問請諮詢醫生或藥劑師。'}</div>
      <Card style={{padding:'16px',marginBottom:'16px'}}>
        <input type="file" accept="image/*" onChange={e=>handleFile(e.target.files?.[0]||null)} style={{width:'100%',fontSize:'12px',marginBottom:'10px'}}/>
        {preview&&<img src={preview} alt="" style={{width:'100%',maxHeight:220,objectFit:'contain',borderRadius:'8px',marginBottom:'10px',background:C.beige}}/>}
        <Btn variant="primary" style={{width:'100%'}} onClick={handleScan} disabled={!file||scanning}>{scanning?(isEn?'Reading…':'讀取中…'):(isEn?'Scan label':'掃描標籤')}</Btn>
        {error&&<div style={{fontSize:'12px',color:C.red,marginTop:'10px'}}>{error}</div>}
      </Card>
      {result&&<>
        {result.flags.length>0
          ? <div style={{background:C.redLight,border:`1px solid ${C.red}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'16px'}}>
              <div style={{fontSize:'13px',fontWeight:700,color:C.red,marginBottom:'8px'}}>⚠ {isEn?`${result.flags.length} possible conflict${result.flags.length>1?'s':''} found`:`發現${result.flags.length}項可能衝突`}</div>
              {result.flags.map((f,i)=>(
                <div key={i} style={{fontSize:'12.5px',color:C.text,padding:'5px 0',borderTop:i===0?undefined:`0.5px solid rgba(192,57,43,0.2)`}}>
                  <strong>{f.ingredient}</strong> — {f.detail}
                </div>
              ))}
            </div>
          : <div style={{background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'12px',padding:'14px 16px',marginBottom:'16px'}}>
              <div style={{fontSize:'13px',fontWeight:600,color:__theme.accent}}>✓ {isEn?'No conflicts found against what\'s on your profile':'與您檔案上的資料沒有發現衝突'}</div>
            </div>}
        {result.disclaimer&&<div style={{fontSize:'10.5px',color:C.textMuted,lineHeight:1.5,marginBottom:'16px'}}>{result.disclaimer}</div>}
        <SecLabel>{isEn?'Ingredients read from label':'從標籤讀取的成分'}</SecLabel>
        <Card style={{padding:'14px 16px'}}>
          {result.ingredients.length===0
            ? <div style={{fontSize:'12px',color:C.textMuted}}>{isEn?'None read.':'未讀取到成分。'}</div>
            : result.ingredients.map((ing,i)=><div key={i} style={{fontSize:'12.5px',color:C.text,padding:'3px 0'}}>• {ing}</div>)}
        </Card>
      </>}
    </div>
  )
}

function DoctorsScreen({ isEn, patient={} }) {
  const __theme = useContext(ThemeContext)
  const isReadOnly = !!patient?.pending_deletion_at
  const [outstandingClaims,setOutstandingClaims]=useState([])
  const [claimsLoading,setClaimsLoading]=useState(true)

  useEffect(() => {
    if (!patient?.id) return
    async function loadClaims() {
      const { data } = await supabase.from('insurance_claims')
        .select('*, insurance_plans(company_name)')
        .eq('patient_id', patient.id).in('status', ['approved','partially_approved'])
        .order('submitted_at', { ascending: false })
      setOutstandingClaims(data || [])
      setClaimsLoading(false)
    }
    loadClaims()
  }, [patient?.id])
  const [tab,setTab]=useState('search')
  const [selTime,setSelTime]=useState('10:30am')
  const [selLang,setSelLang]=useState('廣東話')
  const [booked,setBooked]=useState(false)
  const [whatsappReminder,setWhatsappReminder]=useState(true)
  const [selectedDoctor,setSelectedDoctor]=useState(null)
  const [consultType,setConsultType]=useState('in-person') // 'in-person' | 'video'
  const [reasonForVisit,setReasonForVisit]=useState('')
  const [symptoms,setSymptoms]=useState('')
  const [currentMeds,setCurrentMeds]=useState('')
  const [intakeConsent,setIntakeConsent]=useState(true) // opt-out: consented by default, patient can uncheck
  const [intakeSaving,setIntakeSaving]=useState(false)
  const [intakeError,setIntakeError]=useState(null)
  const [searchQuery,setSearchQuery]=useState('')
  // No sortBy state - the old 'Nearest'/'Top rated' toggle never actually
  // controlled the sort (sortedDoctors always sorted by distance/name
  // regardless of which was selected), and "Top rated" specifically is
  // exactly the promotional sorting label MCHK-safe neutral search design
  // means to avoid - removed rather than fixed, since automatic
  // distance-then-alphabetical sorting is already the objective behaviour
  // this screen should have.
  const [doctors,setDoctors]=useState([])
  const [doctorsLoading,setDoctorsLoading]=useState(true)
  const [filterSpecialty,setFilterSpecialty]=useState('')
  const [filterDistrict,setFilterDistrict]=useState('')
  const [filterPartnerOnly,setFilterPartnerOnly]=useState(false)
  const [filterOwnership,setFilterOwnership]=useState('')
  const [filterFacilityType,setFilterFacilityType]=useState('')
  const [filterScheme,setFilterScheme]=useState('')
  const [userLocation,setUserLocation]=useState(null) // {lat,lng} once granted
  const [locationError,setLocationError]=useState(null)

  function requestLocation() {
    if (!navigator.geolocation) { setLocationError('Location not supported on this device.'); return }
    navigator.geolocation.getCurrentPosition(
      (pos) => { setUserLocation({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setLocationError(null) },
      () => setLocationError('Location permission denied - showing all results without distance.'),
    )
  }

  function distanceKm(lat1, lng1, lat2, lng2) {
    if (lat1==null||lng1==null||lat2==null||lng2==null) return null
    const R = 6371
    const dLat = (lat2-lat1)*Math.PI/180, dLng = (lng2-lng1)*Math.PI/180
    const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2
    return R * 2*Math.atan2(Math.sqrt(a), Math.sqrt(1-a))
  }

  // Real, unified search - both real Medsa doctors (staff_credentials, live
  // availability via doctor_availability) and directory listings (real
  // contact info, no live booking claimed since nothing's actually
  // connected for those).
  useEffect(() => {
    async function loadDoctors() {
      setDoctorsLoading(true)
      // MCHK Appendix D gate - a doctor cannot appear in Find Care at all
      // unless they've agreed to the compliance declaration. Filtered in
      // the query itself, not just hidden in the UI.
      //
      // directory_clinics now holds well over 1000 real rows after this
      // session's imports - Supabase caps an unpaginated select() at 1000
      // by default, so a plain .select('*') would silently drop most of
      // tonight's data. fetchAllRows pages through in batches until done.
      async function fetchAllRows(query) {
        const PAGE = 1000
        let all = [], from = 0
        while (true) {
          const { data, error } = await query.range(from, from + PAGE - 1)
          if (error || !data || data.length === 0) break
          all = all.concat(data)
          if (data.length < PAGE) break
          from += PAGE
        }
        return all
      }
      const [medsaRes, institutionsData, dirResData, clinicsWithDoctorsData, allClinicsData] = await Promise.all([
        supabase.from('staff_credentials').select(STAFF_CREDENTIALS_SAFE_COLUMNS).eq('role','doctor').eq('status','active').eq('mchk_declaration_agreed', true),
        // Fetched separately from staff_credentials rather than as a nested
        // institutions(...) embed - an embed ties the whole doctor query's
        // success to every embedded column already being live in
        // PostgREST's schema cache, which isn't guaranteed to be
        // instant right after a migration. A plain top-level select has
        // no such dependency, and institutions is a small table anyway.
        supabase.from('institutions').select('id, name, name_tc, video_consult_enabled, video_consult_expires_at'),
        fetchAllRows(supabase.from('directory_doctors').select('*, directory_clinics(*)').eq('mchk_declaration_agreed', true)),
        fetchAllRows(supabase.from('directory_doctors').select('clinic_id')),
        filterPartnerOnly ? Promise.resolve([]) : fetchAllRows(supabase.from('directory_clinics').select('*')),
      ])
      const dirRes = { data: dirResData }
      const allClinicsRes = { data: allClinicsData }
      const clinicIdsWithDoctors = new Set(clinicsWithDoctorsData.map(d=>d.clinic_id))
      const institutionById = {}
      ;(institutionsData.data||[]).forEach(inst => { institutionById[inst.id] = inst })
      const todayStr = new Date().toISOString().slice(0,10)
      const medsaDoctors = (medsaRes.data||[]).map(d => {
        const inst = institutionById[d.institution_id]
        return sanitizeMCHKDisplayData({
        source:'medsa', id: d.id, init: d.full_name?.[0]||'?', name: d.full_name, sex: d.sex,
        spec: d.department||'General Practice', specialties: [d.department||'General Practice'],
        clinic: inst?.name || (d.institution_source==='clinic_ops'?'Medsa Clinic':'Medsa Hospital'), clinicTc: inst?.name_tc,
        institution: d.institution_source, institutionId: d.institution_id, district: null, lat:null, lng:null,
        phone:null, email:null, isPartnered:true, registrationNumber: d.registration_number,
        languages: d.languages_spoken, feeMin: d.fee_range_min, feeMax: d.fee_range_max, affiliatedHospitals: d.affiliated_hospitals,
        ownershipType: 'private', facilityType: d.institution_source==='clinic_ops'?'small_practice_clinic':'hospital', schemes: d.schemes||[],
        // Video consultation is a paid, annual, per-clinic feature - only
        // real for a doctor whose own institution has actually paid for
        // it and hasn't lapsed, never assumed just because they're
        // online-bookable.
        videoConsultEnabled: !!(inst?.video_consult_enabled && (!inst?.video_consult_expires_at || inst.video_consult_expires_at >= todayStr)),
      })})
      // Non-partnered listings are shown at clinic level only - no
      // individual doctor name, specialty, or profile is displayed for a
      // clinic Medsa has no real relationship with, matching the
      // directory data-boundary decision: public institutional info
      // (name, address, phone) only, never an individual practitioner's
      // personal profile without their own verification/consent. Doctors
      // at these clinics are aggregated into the clinic's own available
      // specialties instead of being listed as named individuals.
      const nonPartneredDoctorRows = filterPartnerOnly ? [] : (dirRes.data||[])
        .filter(d => d.directory_clinics?.partnership_status!=='medsa_partnered')
      const specialtiesByClinicId = {}
      nonPartneredDoctorRows.forEach(d => {
        const cid = d.clinic_id
        if (!cid) return
        if (!specialtiesByClinicId[cid]) specialtiesByClinicId[cid] = new Set()
        ;(d.specialties||['General Practice']).forEach(s => specialtiesByClinicId[cid].add(s))
      })
      const clinicRowById = {}
      nonPartneredDoctorRows.forEach(d => { if (d.clinic_id && d.directory_clinics) clinicRowById[d.clinic_id] = d.directory_clinics })
      const nonPartneredClinicsWithDoctors = Object.keys(specialtiesByClinicId).map(cid => {
        const c = clinicRowById[cid] || {}
        return sanitizeMCHKDisplayData({
          source:'clinic', id: cid, init: c.name?.[0]||'?', name: c.name||'—', nameTc: c.name_tc,
          specialties: Array.from(specialtiesByClinicId[cid]), clinic: c.name||'—', clinicTc: c.name_tc,
          institution: null, institutionId: null,
          district: c.district||null, lat: c.latitude, lng: c.longitude,
          address: c.address||null, addressTc: c.address_tc||null,
          phone: c.contact_phone, email: c.contact_email, isPartnered: false, noNamedDoctor: true,
          ownershipType: c.ownership_type||null, facilityType: c.facility_type||null, schemes: c.schemes||[],
        })
      })
      // Clinics with no named individual doctor listed at all (public
      // health programs, walk-in clinics) - same clinic-level shape.
      const clinicOnlyListings = (allClinicsRes.data||[])
        .filter(c => !clinicIdsWithDoctors.has(c.id) && c.partnership_status!=='medsa_partnered')
        .map(c => sanitizeMCHKDisplayData({
          source:'clinic', id: c.id, init: c.name?.[0]||'?', name: c.name, nameTc: c.name_tc,
          specialties: [], clinic: c.name, clinicTc: c.name_tc, institution: null, institutionId: null, district: c.district, lat: c.latitude, lng: c.longitude,
          address: c.address||null, addressTc: c.address_tc||null,
          phone: c.contact_phone, email: c.contact_email, isPartnered: false, noNamedDoctor: true,
          ownershipType: c.ownership_type||null, facilityType: c.facility_type||null, schemes: c.schemes||[],
        }))
      setDoctors([...medsaDoctors, ...nonPartneredClinicsWithDoctors, ...clinicOnlyListings])
      setDoctorsLoading(false)
    }
    loadDoctors()
  }, [filterPartnerOnly])

  // Real sanitizer - restricts displayed doctor data to exactly what MCHK's
  // Guidelines on Doctors Directories permits, whitelist-style rather than
  // trusting call sites to remember not to add anything else. Every entry
  // carries a `specialties` array now (even partnered doctors get a
  // single-item array) so filtering and the specialty dropdown work off
  // one consistent shape regardless of whether this is a named doctor or
  // an aggregated clinic-level listing.
  // institutionId is carried through even though it's never shown in the
  // UI itself - it's what lets booking attribute an appointment to the
  // doctor's real institution (see handleConfirmBooking) instead of a
  // hardcoded clinic name.
  function sanitizeMCHKDisplayData(d) {
    return {
      source: d.source, id: d.id, init: d.init, name: d.name, sex: d.sex||null,
      spec: d.spec||null, specialties: d.specialties||[], clinic: d.clinic, institution: d.institution, institutionId: d.institutionId||null,
      district: d.district, lat: d.lat, lng: d.lng, phone: d.phone, email: d.email,
      isPartnered: d.isPartnered, registrationNumber: d.registrationNumber||null,
      languages: d.languages||null, feeMin: d.feeMin||null, feeMax: d.feeMax||null,
      affiliatedHospitals: d.affiliatedHospitals||null, noNamedDoctor: d.noNamedDoctor||false,
      ownershipType: d.ownershipType||null, facilityType: d.facilityType||null, schemes: d.schemes||[],
      nameTc: d.nameTc||null, clinicTc: d.clinicTc||null,
      address: d.address||null, addressTc: d.addressTc||null,
      videoConsultEnabled: d.videoConsultEnabled||false,
    }
  }

  // Doctor specialty and clinic/location terms were never translated -
  // shown in English regardless of selected language. Translated here at
  // render time rather than restructuring the whole doctors array.
  const DR_TERM_ZH = {
    'General Practice':'全科','Cardiologist':'心臟科專科醫生','Internal Medicine':'內科','TCM Practitioner':'中醫師',
    'Psychiatrist':'精神科專科醫生','Dentist':'牙醫',
    'Wan Chai':'灣仔','Yau Ma Tei':'油麻地','Sham Shui Po':'深水埗','Central':'中環','Causeway Bay':'銅鑼灣',
  }
  function dt(term) {
    if (isEn || !term) return term
    return term.split(' · ').map(part => DR_TERM_ZH[part] || part).join(' · ')
  }
  const searchedDoctors = doctors.filter(d => {
    const q = searchQuery.toLowerCase().trim()
    if (q && !(d.name?.toLowerCase().includes(q) || (d.specialties||[]).some(s=>s.toLowerCase().includes(q)) || d.clinic?.toLowerCase().includes(q))) return false
    if (filterSpecialty && !(d.specialties||[]).includes(filterSpecialty)) return false
    if (filterDistrict && d.district !== filterDistrict) return false
    if (filterPartnerOnly && !d.isPartnered) return false
    if (filterOwnership && d.ownershipType !== filterOwnership) return false
    if (filterFacilityType && d.facilityType !== filterFacilityType) return false
    if (filterScheme && !(d.schemes||[]).includes(filterScheme)) return false
    return true
  }).map(d => ({ ...d, distanceKm: userLocation ? distanceKm(userLocation.lat, userLocation.lng, d.lat, d.lng) : null }))
  const sortedDoctors = [...searchedDoctors].sort((a,b) => {
    if (userLocation && a.distanceKm!=null && b.distanceKm!=null) return a.distanceKm - b.distanceKm
    if (userLocation && a.distanceKm!=null) return -1
    if (userLocation && b.distanceKm!=null) return 1
    return (a.name||'').localeCompare(b.name||'')
  })
  const availableSpecialties = [...new Set(doctors.flatMap(d=>d.specialties||[]))].sort()
  const availableDistricts = [...new Set(doctors.map(d=>d.district).filter(Boolean))].sort()
  const availableFacilityTypes = [...new Set(doctors.map(d=>d.facilityType).filter(Boolean))].sort()
  const availableSchemes = [...new Set(doctors.flatMap(d=>d.schemes||[]))].sort()
  const SCHEME_LABELS = {
    public_gopc: 'Public Outpatient Clinic (GOPC)',
    public_dh: 'Department of Health Clinic',
    cap633_licensed: 'Licensed Private Facility',
    general_private: 'Private Practice',
    ...GOVERNMENT_SCHEME_LABELS,
  }
  const schemeLabel = (s) => SCHEME_LABELS[s] || s.replace(/_/g,' ')
  // Real upcoming dates starting today, not a fixed hardcoded month - this
  // is what makes the 48-hour consent window actually testable against
  // the real current time, instead of always landing in the past.
  //
  // "Today" (i=0) has to be Hong Kong's today, not the device's - a
  // patient testing from Canada is often still on their own "yesterday"
  // by their local clock when it's already tomorrow in Hong Kong (HK is
  // 12-16 hours ahead of North America). This is exactly how a booking
  // for "today, 4:30pm" ended up scheduled_at a real Hong Kong day in the
  // past: hkParts(new Date()) below reads the correct HK calendar date;
  // new Date(year, month-1, day) then uses the LOCAL Date constructor, so
  // every later .getFullYear()/.getMonth()/.getDate()/.getDay() read off
  // this object (handleConfirmBooking, loadAvailability, the confirmation
  // summary) returns exactly that Hong Kong date back, regardless of the
  // device's own timezone - unlike building the array from a plain
  // new Date() and shifting it with setDate(), which starts from
  // whatever day the device's clock says "today" is.
  const DAY_LABELS=['SUN','MON','TUE','WED','THU','FRI','SAT']
  const todayHk = hkParts(new Date())
  const DAYS = Array.from({length:5}, (_,i) => {
    const d = new Date(todayHk.year, todayHk.month-1, todayHk.day+i)
    return { label: DAY_LABELS[d.getDay()], date: d.getDate(), fullDate: d }
  })
  const [selDay,setSelDay]=useState(DAYS[0].fullDate)
  // No fallback to doctors[0] - that silently put whichever doctor
  // happened to be first in the list into the booking form if a patient
  // navigated to the Book tab directly without picking anyone, making it
  // look like a doctor had already been chosen for them.
  const activeDoctor = selectedDoctor

  // Real availability, synced from what an admin actually set up for this
  // doctor - replacing the previous hardcoded/pseudo-random time list.
  const [availableSlots,setAvailableSlots]=useState([])
  const [slotsLoading,setSlotsLoading]=useState(true)
  const [dayClosed,setDayClosed]=useState(false)
  const [slotsLoadError,setSlotsLoadError]=useState(null)

  function formatTime12h(timeStr) {
    const [h,m] = timeStr.split(':').map(Number)
    const period = h>=12 ? 'pm' : 'am'
    const h12 = h%12===0 ? 12 : h%12
    return `${h12}:${String(m).padStart(2,'0')}${period}`
  }

  // Wrapped in try/catch/finally - previously any failure partway through
  // (a network blip, a query erroring) left setSlotsLoading(true) as the
  // last thing that ran, so the "Loading availability…" spinner spun
  // forever with no error shown anywhere. Now any failure surfaces a real
  // message with a retry, and the spinner always resolves one way or the
  // other.
  async function loadAvailability(doctor, dateObj) {
    setSlotsLoading(true)
    setDayClosed(false)
    setSlotsLoadError(null)
    try {
      if (!doctor?.institution) {
        // Specialists outside the two core institutions (TCM, dentist, etc.)
        // don't yet have admin-configured hours - fall back to a reasonable
        // fixed default rather than showing nothing at all.
        setAvailableSlots(['9:00am','9:30am','10:00am','10:30am','11:00am','2:00pm','2:30pm','3:00pm'])
        return
      }
      const { data: availRow, error: availErr } = await supabase.from('doctor_availability').select('*')
        .eq('doctor_name', doctor.name).eq('institution_source', doctor.institution).eq('day_of_week', dateObj.getDay()).maybeSingle()
      if (availErr) throw availErr

      if (!availRow || availRow.is_off) {
        setDayClosed(true)
        setAvailableSlots([])
        return
      }

      // Generate every slot between start and end at the configured duration.
      const [startH,startM] = availRow.start_time.slice(0,5).split(':').map(Number)
      const [endH,endM] = availRow.end_time.slice(0,5).split(':').map(Number)
      const duration = availRow.slot_duration_minutes || 30
      const slots = []
      let cur = startH*60+startM
      const end = endH*60+endM
      while (cur < end) {
        slots.push(formatTime12h(`${String(Math.floor(cur/60)).padStart(2,'0')}:${String(cur%60).padStart(2,'0')}`))
        cur += duration
      }

      // Exclude times already booked for this doctor on this exact date.
      // Bounded by the Hong Kong calendar day, and the booked time read back
      // in Hong Kong wall-clock time - scheduled_at is a real UTC instant,
      // and reading it apart with the device's own local time (getHours/
      // getMinutes) silently returns the wrong slot for anyone outside
      // Hong Kong, both undercounting and overcounting what's actually free.
      const { start: dayStart, end: dayEnd } = hkDayBounds(dateObj)
      const { data: existing, error: existingErr } = await supabase.from('appointments').select('scheduled_at')
        .eq('doctor_name', doctor.name).eq('institution_source', doctor.institution).neq('status','cancelled')
        .gte('scheduled_at', dayStart.toISOString()).lte('scheduled_at', dayEnd.toISOString())
      if (existingErr) throw existingErr
      const bookedTimes = new Set((existing||[]).map(a => formatTime12h(hkHHMM(a.scheduled_at))))

      const finalSlots = slots.filter(s => !bookedTimes.has(s))
      setAvailableSlots(finalSlots)
      if (!finalSlots.includes(selTime) && finalSlots.length>0) setSelTime(finalSlots[0])
    } catch (err) {
      setSlotsLoadError(err?.message || (isEn ? 'Could not load availability - try again.' : '無法載入可預約時段,請重試。'))
      setAvailableSlots([])
    } finally {
      setSlotsLoading(false)
    }
  }

  useEffect(() => { if (activeDoctor) loadAvailability(activeDoctor, selDay) }, [activeDoctor?.name, selDay])

  function handleBookClick(doc, type) {
    setSelectedDoctor(doc)
    setConsultType(type)
    setBooked(false)
    setTab('book')
  }

  async function handleConfirmBooking() {
    if (isReadOnly) return
    // Declining consent no longer blocks booking - it only means the
    // clinic won't be able to read past records for this visit. Only a
    // real save failure should stop the booking from going through.
    setIntakeSaving(true)
    setIntakeError(null)
    try {
      const medsaId = patient?.medsa_id
      const { data: patientRow } = await supabase.from('patients').select('id,email,full_name,notify_email,phone,notify_sms').eq('medsa_id', medsaId).maybeSingle()
      if (!patientRow) throw new Error('Could not find your profile - try again in a moment.')

      // Build the actual appointment datetime from the selected day/time.
      // Every slot on screen (availability, "9:00am", the day strip) is a
      // Hong Kong clinic time, not whatever timezone the patient's own
      // device happens to be in - setHours() on a plain Date uses the
      // device's local time, which silently stored the wrong UTC instant
      // for anyone browsing from outside Hong Kong (confirmed: a patient
      // testing from Canada had their selected time land hours off once
      // it was displayed back in Hong Kong time). hkWallTimeToUTC treats
      // the selected day+time as Hong Kong wall-clock time explicitly,
      // regardless of the device's own timezone.
      const timeMatch = selTime.match(/(\d+):(\d+)(am|pm)/i)
      let hour = timeMatch ? parseInt(timeMatch[1]) : 10
      const minute = timeMatch ? parseInt(timeMatch[2]) : 0
      if (timeMatch && timeMatch[3].toLowerCase()==='pm' && hour!==12) hour += 12
      if (timeMatch && timeMatch[3].toLowerCase()==='am' && hour===12) hour = 0
      const apptDate = hkWallTimeToUTC(selDay.getFullYear(), selDay.getMonth()+1, selDay.getDate(), hour, minute)

      // The full window is genuinely 48 hours: 12 hours before the
      // appointment day starts, the entire appointment day itself (24h),
      // and 12 hours after the appointment day ends - not just 12h either
      // side of the exact appointment minute. Bounded by the Hong Kong
      // calendar day, same reasoning as above.
      const { start: dayStart, end: dayEnd } = hkDayBounds(apptDate)
      const windowStart = new Date(dayStart.getTime() - 12*60*60*1000)
      const windowEnd = new Date(dayEnd.getTime() + 12*60*60*1000)

      const { error: insErr } = await supabase.from('appointment_intake').insert({
        patient_id: patientRow.id,
        appointment_time: apptDate.toISOString(),
        doctor_name: activeDoctor.name,
        reason_for_visit: reasonForVisit || null,
        symptoms: symptoms || null,
        current_medications: currentMeds || null,
        consent_given: intakeConsent,
        consent_given_at: new Date().toISOString(),
        access_window_start: windowStart.toISOString(),
        access_window_end: windowEnd.toISOString(),
      })
      if (insErr) throw insErr

      // Real fix - this used to look up an institution by a hardcoded
      // literal name ("Pacific Medical Group"), regardless of which
      // doctor or clinic was actually being booked, meaning every booking
      // through this screen got attributed to one specific clinic no
      // matter who the patient actually chose. activeDoctor.institutionId
      // is now carried through directly from the real staff_credentials
      // row (see sanitizeMCHKDisplayData) - no lookup needed, and it's
      // correct for whichever doctor this booking is actually for.
      const { data: practitionerRow } = await supabase.from('practitioners').select('id').ilike('full_name', `%${activeDoctor.name.replace('Dr ','')}%`).maybeSingle()

      // Real conflict check - nothing stopped two different patients (or
      // the same patient twice) from booking the identical doctor at the
      // identical time before this. Cancelled slots don't block a rebook.
      const { data: clash } = await supabase.from('appointments').select('id')
        .eq('doctor_name', activeDoctor.name).eq('scheduled_at', apptDate.toISOString())
        .neq('status', 'cancelled').limit(1).maybeSingle()
      if (clash) {
        setIntakeError('That slot was just taken by another booking - please pick a different time.')
        setIntakeSaving(false)
        return
      }

      const { error: apptErr } = await supabase.from('appointments').insert({
        patient_id: patientRow.id,
        practitioner_id: practitionerRow?.id || null,
        institution_id: activeDoctor.institutionId || null,
        institution_source: activeDoctor.institution || null,
        doctor_name: activeDoctor.name,
        department: activeDoctor.spec || null,
        scheduled_at: apptDate.toISOString(),
        appointment_type: reasonForVisit || activeDoctor.spec || 'Consultation',
        consult_type: consultType,
        status: 'confirmed',
        reason_for_visit: reasonForVisit || null,
        // No fabricated fee - real billing happens at the clinic after
        // the visit (Payment screen), not a guessed amount at booking.
      })
      if (apptErr) throw apptErr
      setBooked(true)
      // Best-effort - respects the patient's own toggles (Edit profile ->
      // Notifications), both default on. Never blocks the booking itself,
      // which already succeeded above. Email and SMS are independent -
      // send whichever is still opted in, even if the other's turned off.
      const wantsEmail = patientRow.notify_email !== false && patientRow.email
      const wantsSms = patientRow.notify_sms !== false && patientRow.phone
      if (wantsEmail || wantsSms) {
        fetch('/api/appointments/notify_booking', {
          method: 'POST', headers: {'Content-Type':'application/json'},
          body: JSON.stringify({
            email: wantsEmail ? patientRow.email : null,
            phone: wantsSms ? patientRow.phone : null,
            patientName: patientRow.full_name,
            doctorName: activeDoctor.name, scheduledAt: apptDate.toISOString(),
          }),
        }).catch(()=>{})
      }
    } catch (e) {
      // 23505 = unique_violation - the rare case where two bookings for
      // the same slot both passed the earlier check before either
      // insert landed. The database-level constraint is the real
      // guarantee; this just keeps the message a patient can act on.
      setIntakeError(e.code === '23505' ? 'That slot was just taken by another booking - please pick a different time.' : e.message)
    } finally {
      setIntakeSaving(false)
    }
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{background:__theme.accent,padding:'0 16px 14px'}}>
        <div style={{position:'relative',display:'flex',alignItems:'center'}}>
          <span style={{position:'absolute',left:'10px',fontSize:'16px',color:__theme.accent}}>◎</span>
          <input value={searchQuery} onChange={e=>setSearchQuery(e.target.value)} onKeyDown={e=>{ if(e.key==='Enter'){ e.preventDefault(); setTab('search') } }} style={{width:'100%',background:'rgba(255,255,255,0.95)',border:'none',borderRadius:'10px',padding:'10px 12px 10px 34px',fontSize:'14px',outline:'none'}} placeholder={isEn?'Search by name, specialty, clinic…':'按名稱、專科搜尋…'}/>
        </div>
        <div style={{display:'flex',gap:'6px',marginTop:'8px',flexWrap:'wrap'}}>
          <div onClick={requestLocation} style={{padding:'6px 12px',borderRadius:'20px',fontSize:'11px',fontWeight:500,cursor:'pointer',background:userLocation?'#fff':'rgba(255,255,255,0.2)',color:userLocation?__theme.accent:'#fff'}}>
            {'\u25c9'} {userLocation?(isEn?'Sorted by distance':'按距離排序'):(isEn?'Use my location':'使用我的位置')}
          </div>
          <select value={filterSpecialty} onChange={e=>setFilterSpecialty(e.target.value)} style={{padding:'6px 10px',borderRadius:'20px',fontSize:'11px',border:'none',background:filterSpecialty?'#fff':'rgba(255,255,255,0.2)',color:filterSpecialty?C.text:'#fff'}}>
            <option value="">{isEn?'Any specialty':'任何專科'}</option>
            {availableSpecialties.map(s=><option key={s} value={s}>{s}</option>)}
          </select>
          <select value={filterDistrict} onChange={e=>setFilterDistrict(e.target.value)} style={{padding:'6px 10px',borderRadius:'20px',fontSize:'11px',border:'none',background:filterDistrict?'#fff':'rgba(255,255,255,0.2)',color:filterDistrict?C.text:'#fff'}}>
            <option value="">{isEn?'Any district':'任何地區'}</option>
            {availableDistricts.map(d=><option key={d} value={d}>{d}</option>)}
          </select>
          <select value={filterFacilityType} onChange={e=>setFilterFacilityType(e.target.value)} style={{padding:'6px 10px',borderRadius:'20px',fontSize:'11px',border:'none',background:filterFacilityType?'#fff':'rgba(255,255,255,0.2)',color:filterFacilityType?C.text:'#fff'}}>
            <option value="">{isEn?'Any facility type':'任何機構類型'}</option>
            {availableFacilityTypes.map(t=><option key={t} value={t}>{t.replace(/_/g,' ')}</option>)}
          </select>
          <select value={filterScheme} onChange={e=>setFilterScheme(e.target.value)} style={{padding:'6px 10px',borderRadius:'20px',fontSize:'11px',border:'none',background:filterScheme?'#fff':'rgba(255,255,255,0.2)',color:filterScheme?C.text:'#fff'}}>
            <option value="">{isEn?'Any scheme':'任何計劃'}</option>
            {availableSchemes.map(s=><option key={s} value={s}>{schemeLabel(s)}</option>)}
          </select>
          <select value={filterOwnership} onChange={e=>setFilterOwnership(e.target.value)} style={{padding:'6px 10px',borderRadius:'20px',fontSize:'11px',border:'none',background:filterOwnership?'#fff':'rgba(255,255,255,0.2)',color:filterOwnership?C.text:'#fff'}}>
            <option value="">{isEn?'Public/Private/Subsidized':'公立/私立/資助'}</option>
            <option value="public">{isEn?'Public':'公立'}</option>
            <option value="private">{isEn?'Private':'私立'}</option>
            <option value="subsidized">{isEn?'Subsidized':'資助'}</option>
          </select>
          <div onClick={()=>setFilterPartnerOnly(!filterPartnerOnly)} style={{padding:'6px 12px',borderRadius:'20px',fontSize:'11px',fontWeight:500,cursor:'pointer',background:filterPartnerOnly?'#fff':'rgba(255,255,255,0.2)',color:filterPartnerOnly?__theme.accent:'#fff'}}>
            {isEn?'Online booking':'網上預約'}
          </div>
        </div>
        {locationError&&<div style={{fontSize:'10px',color:'#ffe066',marginTop:'6px'}}>{locationError}</div>}
        {filterScheme&&<div style={{fontSize:'10px',color:'#ffe066',marginTop:'6px',lineHeight:1.4}}>{isEn?'These are self-declared by each clinic/doctor as a search filter - Medsa doesn\'t process the billing or subsidy for any scheme yet. Confirm coverage directly with them.':'這些由各診所/醫生自行申報，僅作搜尋篩選之用 - Medsa 暫未處理任何計劃的帳單或資助，請直接向診所確認。'}</div>}
      </div>
      <div style={{display:'flex',background:C.cream,borderBottom:`0.5px solid ${C.border}`}}>
        {[['search',isEn?'Find doctors':'尋找醫生'],['book',isEn?'Book':'預約'],['payments',isEn?'Payments':'付款']].map(([k,l])=>(
          <div key={k} onClick={()=>setTab(k)} style={{flex:1,padding:'11px 8px',fontSize:'12px',fontWeight:500,color:tab===k?__theme.accent:C.textSub,textAlign:'center',borderBottom:`2px solid ${tab===k?__theme.accent:'transparent'}`,cursor:'pointer'}}>{l}</div>
        ))}
      </div>
      {tab==='search'&&<>
        <SecLabel>{isEn?'Near you':'附近'}</SecLabel>
        {sortedDoctors.map((doc,i)=>(
          <Card key={i}>
            <div style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'flex-start'}}>
              <div style={{width:48,height:48,borderRadius:'12px',background:__theme.accentLight,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'18px',fontWeight:600,color:__theme.accent,flexShrink:0}}>{doc.init}</div>
              <div style={{flex:1}}>
                {/* Headline is the doctor's name for a real, partnered practitioner -
                    or the clinic's name for any non-partnered listing, since
                    individual non-partnered doctor profiles aren't shown at all. */}
                <div style={{fontSize:'14px',fontWeight:500}}>{!isEn && doc.nameTc ? doc.nameTc : doc.name}</div>
                {doc.noNamedDoctor
                  ? (doc.specialties?.length>0 && <div style={{fontSize:'12px',color:__theme.accent,fontWeight:500}}>{doc.specialties.map(s=>dt(s)).join(', ')}</div>)
                  : <div style={{fontSize:'12px',color:__theme.accent,fontWeight:500}}>{dt(doc.spec)}</div>}
                {!doc.noNamedDoctor && <div style={{fontSize:'12px',color:C.textSub}}>{!isEn && doc.clinicTc ? doc.clinicTc : dt(doc.clinic)}{doc.district?` · ${doc.district}`:''}{doc.distanceKm!=null?` · ${doc.distanceKm.toFixed(1)}km`:''}</div>}
                {doc.noNamedDoctor && <div style={{fontSize:'12px',color:C.textSub}}>{doc.district?doc.district:''}{doc.distanceKm!=null?` · ${doc.distanceKm.toFixed(1)}km`:''}</div>}
                {doc.address&&<div onClick={(e)=>{e.stopPropagation(); const q = (doc.lat&&doc.lng) ? `${doc.lat},${doc.lng}` : encodeURIComponent(doc.address); window.open(`https://www.google.com/maps/search/?api=1&query=${q}`,'_blank')}} style={{fontSize:'11px',color:__theme.accent,marginTop:'2px',cursor:'pointer',textDecoration:'underline'}}>{!isEn && doc.addressTc ? doc.addressTc : doc.address}</div>}
                {(doc.feeMin||doc.languages||doc.registrationNumber)&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>
                  {doc.feeMin&&`HK$${doc.feeMin}-${doc.feeMax||doc.feeMin}`}
                  {doc.languages&&doc.languages.length>0&&`${doc.feeMin?' · ':''}${doc.languages.join(', ')}`}
                  {doc.registrationNumber&&` · MCHK ${doc.registrationNumber}`}
                </div>}
                {doc.videoConsultEnabled&&<div style={{fontSize:'10px',color:C.blue,fontWeight:600,marginTop:'4px'}}>{'◈ '}{isEn?'Video consultation available':'提供視像診症'}</div>}
                {(doc.schemes||[]).length>0&&<div style={{display:'flex',gap:'8px',marginTop:'4px',alignItems:'center',flexWrap:'wrap'}}>
                  {(doc.schemes||[]).map(s=>(
                    <span key={s} style={{fontSize:'10px',background:C.card,color:C.textMuted,padding:'2px 8px',borderRadius:'20px',fontWeight:500}}>{schemeLabel(s)}</span>
                  ))}
                </div>}
              </div>
            </div>
            {/* The CTA itself is the only status signal now - no separate
                "verified"/"unverified" badge. A patient sees exactly one of
                two real, functional differences: book online now, or call
                the clinic directly - nothing framed as endorsement. */}
            <div style={{borderTop:`0.5px solid ${C.border}`,padding:'10px 16px',display:'flex',gap:'8px'}}>
              {doc.isPartnered
                ? <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>handleBookClick(doc, 'in-person')}>{isEn?'Book Appointment':'預約診症'}</Btn>
                : doc.phone
                  ? <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>window.location.href=`tel:${doc.phone}`}>{'\u260e'} {isEn?'Call Clinic':'致電診所'}</Btn>
                  : doc.email
                    ? <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>window.location.href=`mailto:${doc.email}`}>{'\u2709'} {isEn?'Email Clinic':'電郵診所'}</Btn>
                    : <Btn style={{flex:1,fontSize:'12px'}} disabled>{isEn?'No contact info':'無聯絡資料'}</Btn>}
            </div>
          </Card>
        ))}
        <div style={{margin:'12px 16px 20px',fontSize:'11px',color:C.textMuted,lineHeight:1.5,textAlign:'center'}}>
          {isEn
            ? 'Directory listings and technical integrations do not constitute a medical endorsement or recommendation of any practitioner.'
            : '目錄列表及技術整合並不構成對任何醫護人員的醫療認可或推薦。'}
        </div>
      </>}
      {tab==='book'&&!activeDoctor&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'Select a doctor first to book an appointment.':'請先選擇醫生以預約。'}</div>}
      {tab==='book'&&activeDoctor&&<>
        <SecLabel>{isEn?'New appointment':'新預約'}</SecLabel>
        <Card style={{padding:'14px 16px',display:'flex',gap:'10px',alignItems:'center'}}>
          <div style={{width:28,height:28,borderRadius:'50%',background:__theme.accentLight,color:__theme.accent,fontSize:'13px',fontWeight:600,display:'flex',alignItems:'center',justifyContent:'center'}}>✓</div>
          <div><div style={{fontSize:'14px',fontWeight:500}}>{activeDoctor.name}</div><div style={{fontSize:'12px',color:C.textSub}}>{dt(activeDoctor.spec)} · {dt(activeDoctor.clinic)}</div></div>
        </Card>

        {/* Was gated behind doc.videoAvail, a field nothing in the app
            ever populated - so this toggle, and any way to book a video
            consultation at all, was permanently dead. Real gate now:
            video consultation is a paid, annual, per-clinic feature - only
            shown when this doctor's own institution has actually paid for
            it and it hasn't lapsed (see the practice manager's Video
            Consultations settings card). */}
        {activeDoctor.videoConsultEnabled&&<Card style={{padding:'14px 16px'}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px'}}>{isEn?'Consultation type':'診症方式'}</div>
          <div style={{display:'flex',gap:'8px'}}>
            {[['in-person',isEn?'In-person':'親身診症'],['video',isEn?'Video call':'視像診症']].map(([k,l])=>(
              <div key={k} onClick={()=>setConsultType(k)} style={{flex:1,padding:'10px',borderRadius:'8px',textAlign:'center',fontSize:'12px',fontWeight:500,cursor:'pointer',background:consultType===k?__theme.accent:C.card,color:consultType===k?'#fff':C.text}}>{l}</div>
            ))}
          </div>
        </Card>}

        <Card>
          <div style={{padding:'14px 16px',display:'flex',gap:'10px',alignItems:'center'}}><div style={{width:28,height:28,borderRadius:'50%',background:__theme.accent,color:'#fff',fontSize:'13px',fontWeight:600,display:'flex',alignItems:'center',justifyContent:'center'}}>2</div><div style={{fontSize:'14px',fontWeight:500}}>{isEn?'Date & time':'日期與時間'}</div></div>
          <div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}>
            <div style={{display:'flex',gap:'8px',overflowX:'auto',marginBottom:'12px'}}>
              {DAYS.map(({label,date,fullDate})=>{
                const isSel = fullDate.toDateString()===selDay.toDateString()
                return (
                <div key={fullDate.toISOString()} onClick={()=>setSelDay(fullDate)} style={{flexShrink:0,textAlign:'center',padding:'8px 14px',borderRadius:'10px',background:isSel?__theme.accent:C.card,color:isSel?'#fff':C.text,cursor:'pointer',border:`0.5px solid ${isSel?__theme.accent:C.border}`}}>
                  <div style={{fontSize:'10px',opacity:0.8}}>{label}</div><div style={{fontSize:'16px',fontWeight:600}}>{date}</div>
                </div>
                )
              })}
            </div>
            {slotsLoading&&<div style={{textAlign:'center',padding:'20px',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading availability…':'載入可預約時段…'}</div>}
            {!slotsLoading&&slotsLoadError&&<div style={{textAlign:'center',padding:'20px'}}>
              <div style={{fontSize:'12px',color:C.red,marginBottom:'8px'}}>{slotsLoadError}</div>
              <Btn style={{fontSize:'12px'}} onClick={()=>loadAvailability(activeDoctor, selDay)}>{isEn?'Retry':'重試'}</Btn>
            </div>}
            {!slotsLoading&&!slotsLoadError&&dayClosed&&<div style={{textAlign:'center',padding:'20px',fontSize:'12px',color:C.textMuted}}>{isEn?`${activeDoctor.name} isn't available on this day.`:`${activeDoctor.name}此日不應診。`}</div>}
            {!slotsLoading&&!slotsLoadError&&!dayClosed&&availableSlots.length===0&&<div style={{textAlign:'center',padding:'20px',fontSize:'12px',color:C.textMuted}}>{isEn?'No slots left for this day - try another date.':'此日已無可預約時段,請選擇其他日期。'}</div>}
            {!slotsLoading&&!dayClosed&&availableSlots.length>0&&<div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:'8px'}}>
              {availableSlots.map(time=>{const s=time===selTime;return(
                <div key={time} onClick={()=>setSelTime(time)} style={{border:`0.5px solid ${s?__theme.accent:C.border}`,borderRadius:'8px',padding:'8px',textAlign:'center',fontSize:'12px',fontWeight:500,cursor:'pointer',background:s?__theme.accent:C.card,color:s?'#fff':C.text}}>{time}</div>
              )})}
            </div>}
          </div>
        </Card>
        <Card>
          <div style={{padding:'14px 16px',display:'flex',gap:'10px',alignItems:'center'}}><div style={{width:28,height:28,borderRadius:'50%',background:__theme.accent,color:'#fff',fontSize:'13px',fontWeight:600,display:'flex',alignItems:'center',justifyContent:'center'}}>3</div><div style={{fontSize:'14px',fontWeight:500}}>{isEn?'Language':'語言'}</div></div>
          <div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}><div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'8px'}}>
            {['廣東話','English','普通話','日本語'].map(l=>(
              <div key={l} onClick={()=>setSelLang(l)} style={{border:`0.5px solid ${selLang===l?__theme.accent:C.border}`,borderRadius:'8px',padding:'10px',textAlign:'center',fontSize:'13px',fontWeight:500,cursor:'pointer',background:selLang===l?__theme.accent:C.card,color:selLang===l?'#fff':C.text}}>{l}</div>
            ))}
          </div></div>
        </Card>
        <Card>
          <div style={{padding:'14px 16px',display:'flex',gap:'10px',alignItems:'center'}}><div style={{width:28,height:28,borderRadius:'50%',background:__theme.accent,color:'#fff',fontSize:'13px',fontWeight:600,display:'flex',alignItems:'center',justifyContent:'center'}}>4</div><div style={{fontSize:'14px',fontWeight:500}}>{isEn?'Intake form':'問診表'}</div></div>
          <div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'Reason for visit':'求診原因'}</div>
            <input value={reasonForVisit} onChange={e=>setReasonForVisit(e.target.value)} placeholder={isEn?'e.g. Persistent cough':'例如：持續咳嗽'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box'}}/>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'Symptoms':'症狀'}</div>
            <textarea value={symptoms} onChange={e=>setSymptoms(e.target.value)} rows={3} placeholder={isEn?"Describe what you're experiencing…":'描述您的症狀…'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box',resize:'none',fontFamily:'inherit'}}/>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'Current medications (optional)':'目前藥物（可選）'}</div>
            <input value={currentMeds} onChange={e=>setCurrentMeds(e.target.value)} placeholder={isEn?'e.g. Metformin 500mg':'例如：二甲雙胍 500mg'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box'}}/>

            <div style={{background:C.blueLight,borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'11px',color:C.navy,lineHeight:1.5}}>
              {(() => {
                const dayStart = new Date(selDay); dayStart.setHours(0,0,0,0)
                const dayEnd = new Date(selDay); dayEnd.setHours(23,59,59,999)
                const wStart = new Date(dayStart.getTime() - 12*60*60*1000)
                const wEnd = new Date(dayEnd.getTime() + 12*60*60*1000)
                const fmt = (d) => d.toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})
                return isEn
                  ? `Access window for this booking: ${fmt(wStart)} → ${fmt(wEnd)}`
                  : `此次預約的查閱時段：${fmt(wStart)} → ${fmt(wEnd)}`
              })()}
            </div>
            <div onClick={()=>setIntakeConsent(!intakeConsent)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'12px',background:intakeConsent?__theme.accentXLight:C.card,border:`0.5px solid ${intakeConsent?__theme.accent:C.border}`,borderRadius:'10px',cursor:'pointer'}}>
              <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${intakeConsent?__theme.accent:C.border}`,background:intakeConsent?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{intakeConsent?'\u2713':''}</div>
              <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>
                {isEn
                  ? 'I consent to a 48-hour data access window around this appointment: 12 hours before, the full day of the appointment, and 12 hours after. My treating doctor can only access my relevant records during this window - access ends automatically outside it.'
                  : '我同意一個48小時的資料查閱時段：預約前12小時、預約當日全日、以及預約後12小時。主診醫生只能在此時段內查閱我的相關記錄，時段以外將自動停止查閱。'}
              </div>
            </div>
            {intakeError&&<div style={{fontSize:'12px',color:C.red,marginTop:'10px'}}>{intakeError}</div>}
          </div>
        </Card>
        <Card>
          <div style={{padding:'14px 16px',display:'flex',gap:'10px',alignItems:'center'}}><div style={{width:28,height:28,borderRadius:'50%',background:__theme.accent,color:'#fff',fontSize:'13px',fontWeight:600,display:'flex',alignItems:'center',justifyContent:'center'}}>5</div><div style={{fontSize:'14px',fontWeight:500}}>{isEn?'Confirm appointment':'確認預約'}</div></div>
          <div style={{borderTop:`0.5px solid ${C.border}`,padding:'14px 16px'}}>
            {/* No fee/payment breakdown here - it was a fabricated fixed
                HK$380/AIA-covers-$300/you-pay-$80 line shown to every
                patient regardless of their real doctor's fee or their
                actual insurer, if any. Billing happens for real at the
                clinic after the visit, not here. */}
            <div style={{background:__theme.accentXLight,borderRadius:'10px',padding:'14px',marginBottom:'12px'}}>
              {[[isEn?'Doctor':'醫生',activeDoctor.name],[isEn?'Type':'診症方式',consultType==='video'?(isEn?'Video call':'視像診症'):(isEn?'In-person':'親身診症')],[isEn?'Date':'日期',`${selDay.toLocaleDateString('en-HK',{weekday:'short',day:'numeric',month:'short'})} · ${selTime}`],[isEn?'Language':'語言',selLang]].map(([l,v],i,arr)=>(
                <div key={l} style={{display:'flex',justifyContent:'space-between',padding:'4px 0',fontSize:'13px'}}><span style={{color:__theme.accent,fontWeight:500}}>{l}</span><span style={{fontWeight:i===arr.length-1?700:400}}>{v}</span></div>
              ))}
            </div>
            <div onClick={()=>setWhatsappReminder(!whatsappReminder)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:C.card,borderRadius:'10px',marginBottom:'12px',cursor:'pointer'}}>
              <div style={{width:34,height:18,borderRadius:20,background:whatsappReminder?__theme.accent:C.border,position:'relative',flexShrink:0}}>
                <div style={{position:'absolute',top:2,left:whatsappReminder?16:2,width:14,height:14,borderRadius:'50%',background:'#fff',transition:'left 0.2s'}}/>
              </div>
              <div style={{flex:1}}>
                <div style={{fontSize:'13px',fontWeight:500}}>{isEn?'WhatsApp reminders':'WhatsApp提醒'}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{isEn?'Get appointment reminders via WhatsApp':'透過WhatsApp接收預約提醒'}</div>
              </div>
              <span style={{fontSize:'18px',color:'#25D366'}}>◈</span>
            </div>
            {!intakeConsent&&<div style={{fontSize:'11px',color:C.amber,marginBottom:'10px',textAlign:'center'}}>{isEn?"Booking will proceed, but the clinic won't be able to see your past records for this visit":'預約仍會繼續，但診所將無法查看您此次就診的過往記錄'}</div>}
            <Btn variant="primary" style={{width:'100%'}} onClick={handleConfirmBooking} disabled={intakeSaving}>{intakeSaving?(isEn?'Confirming…':'確認中…'):(isEn?'Confirm appointment':'確認預約')}</Btn>
          </div>
        </Card>
        {booked&&<div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:200,display:'flex',alignItems:'center',justifyContent:'center'}}>
          <div style={{background:C.cream,borderRadius:'20px',width:'90%',maxWidth:380,padding:'32px 24px',textAlign:'center'}}>
            <div style={{fontSize:'40px',marginBottom:'12px'}}>✓</div>
            <div style={{fontSize:'18px',fontWeight:700,marginBottom:'8px'}}>{isEn?'Appointment confirmed':'預約已確認'}</div>
            <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>{activeDoctor.name} · {selDay.toLocaleDateString('en-HK',{weekday:'short',day:'numeric',month:'short'})} at {selTime}</div>
            {consultType==='video'&&<div style={{background:C.blueLight,borderRadius:'10px',padding:'12px 14px',marginBottom:'14px',fontSize:'12px',color:C.navy,lineHeight:1.6,textAlign:'left'}}>
              {'◈ '}{isEn
                ? "This is a video consultation. You don't need to do anything now - when it's time, your doctor will call you right here in Medsa and it'll ring like an incoming call. You can also open Calendar and tap this appointment to join yourself."
                : '這是一次視像診症。您現在無需任何操作 - 到時間醫生會直接在Medsa內致電您，會像來電一樣響鈴。您亦可在「日曆」中點選此預約自行加入。'}
            </div>}
            <Btn variant="primary" style={{width:'100%'}} onClick={()=>setBooked(false)}>Done</Btn>
          </div>
        </div>}
      </>}
      {tab==='payments'&&<>
        <SecLabel>{isEn?'Outstanding':'待付款'}</SecLabel>
        {claimsLoading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'Loading...':'載入中...'}</div>}
        {!claimsLoading&&outstandingClaims.length===0&&<div style={{textAlign:'center',padding:'30px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No outstanding balance.':'沒有未付款項。'}</div>}
        {outstandingClaims.map(c=>{
          const owed = (c.deductible_applied||0) + (c.patient_copay_amount||0)
          return (
          <Card key={c.id} style={{padding:'14px 16px',marginBottom:'8px'}}>
            <div style={{display:'flex',justifyContent:'space-between',marginBottom:'8px'}}><div style={{fontSize:'14px',fontWeight:500}}>{c.insurance_plans?.company_name||'Claim'} — {new Date(c.submitted_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</div><Badge text={`Due HK$${owed.toFixed(2)}`} type="due"/></div>
            {[['Consultation fee',`HK$${(c.amount||0).toFixed(2)}`],[`${c.insurance_plans?.company_name||'Insurer'} covered`,`−HK$${(c.insurer_covered_amount||0).toFixed(2)}`],['Balance',`HK$${owed.toFixed(2)}`]].map(([l,v])=><div key={l} style={{display:'flex',justifyContent:'space-between',fontSize:'12px',padding:'3px 0'}}><span style={{color:C.textSub}}>{l}</span><span style={{fontWeight:500}}>{v}</span></div>)}
            <div style={{display:'flex',gap:'8px',marginTop:'12px'}}>
              <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>alert(`${c.claim_ref}\n${isEn?'Consultation fee':'診金'}: HK$${(c.amount||0).toFixed(2)}\n${isEn?'Insurer covered':'保險公司支付'}: HK$${(c.insurer_covered_amount||0).toFixed(2)}\n${isEn?'Balance due':'應付餘額'}: HK$${owed.toFixed(2)}`)}>Receipt</Btn>
              <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>alert(isEn?'Online payment is not yet available - please pay at the clinic.':'網上付款暫未開通，請於診所付款。')}>{isEn?`Pay HK$${owed.toFixed(2)}`:`付款 HK$${owed.toFixed(2)}`}</Btn>
            </div>
          </Card>
          )
        })}
        <SecLabel>{isEn?'Recent payments':'最近付款'}</SecLabel>
        {[{title:'Ruttonjee Hospital — Feb 18',amount:'HK$1,200',status:'Paid',type:'ok'},{title:'Matilda International — May 3',amount:'HK$680',status:'Refund pending',type:'due'}].map((p,i)=>(
          <Card key={i} style={{padding:'14px 16px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div><div style={{fontSize:'13px',fontWeight:500}}>{p.title}</div></div>
            <div style={{textAlign:'right'}}><div style={{fontSize:'14px',fontWeight:600,color:__theme.accent}}>{p.amount}</div><Badge text={p.status} type={p.type}/></div>
          </Card>
        ))}
      </>}
    </div>
  )
}

// Generates evenly-spaced reminder times across a day from a start time
// and an interval - e.g. start 08:00, every 6h -> 08:00, 14:00, 20:00,
// 02:00. Wraps past midnight on purpose, same as a real "every N hours"
// dosing schedule does.
function generateIntervalTimes(startTime, intervalHours) {
  if (!startTime || !intervalHours) return []
  const [h,m] = startTime.split(':').map(Number)
  const startMin = h*60+m
  const count = Math.max(1, Math.round(24/intervalHours))
  const times = []
  for (let i=0;i<count;i++) {
    const mins = (startMin + i*intervalHours*60) % (24*60)
    times.push(`${String(Math.floor(mins/60)).padStart(2,'0')}:${String(mins%60).padStart(2,'0')}`)
  }
  return times.sort()
}

// Real multi-time reminders, not just one fixed alarm - a patient on an
// interval schedule (e.g. every 4h) needs several reminders a day, not
// one. Auto-generates them from the prescription's own dosing rule when
// there is one, but manual add/remove always works regardless of mode -
// the generated set is just a starting point, not a constraint.
function MedAlarmCard({ medId, med, schedule, dosingMode, intervalHours, defaultOn, defaultTimes, defaultStartTime, isEn, onRemoved }) {
  const __theme = useContext(ThemeContext)
  const [on,setOn]=useState(defaultOn)
  const [times,setTimes]=useState(defaultTimes&&defaultTimes.length>0?defaultTimes:['08:00'])
  const [startTime,setStartTime]=useState(defaultStartTime||'08:00')
  const [newTime,setNewTime]=useState('')
  const [saving,setSaving]=useState(false)

  async function toggleAlarm() {
    const newOn = !on
    setOn(newOn)
    setSaving(true)
    await supabase.from('medications').update({ alarm_enabled: newOn, alarm_time: newOn ? (times[0]||null) : null }).eq('id', medId)
    setSaving(false)
  }
  // Real gap from your feedback: the only control here was the on/off
  // toggle - turning it off cleared alarm_time but left the card itself
  // showing (nothing here ever called the parent's reload), and there
  // was no way to actually remove a reminder outright. This clears
  // every alarm field and tells the parent to re-fetch so the card
  // disappears immediately, same as how a finished medication's
  // reminder now auto-disappears below.
  async function removeReminder() {
    setSaving(true)
    await supabase.from('medications').update({ alarm_enabled:false, alarm_time:null, alarm_times:[] }).eq('id', medId)
    setSaving(false)
    onRemoved?.()
  }
  async function persist(newTimes) {
    setSaving(true)
    await supabase.from('medications').update({ alarm_times: newTimes, alarm_time: newTimes[0]||null }).eq('id', medId)
    setSaving(false)
  }
  async function useIntervalRule() {
    const generated = generateIntervalTimes(startTime, intervalHours)
    setTimes(generated)
    setSaving(true)
    await supabase.from('medications').update({ alarm_times: generated, alarm_start_time: startTime, alarm_time: generated[0]||null }).eq('id', medId)
    setSaving(false)
  }
  function addManualTime() {
    if (!newTime || times.includes(newTime)) return
    const updated = [...times, newTime].sort()
    setTimes(updated); setNewTime('')
    persist(updated)
  }
  function removeTime(tm) {
    const updated = times.filter(x=>x!==tm)
    setTimes(updated)
    persist(updated)
  }

  return (
    <Card style={{padding:'14px 16px'}}>
      <div style={{display:'flex',gap:'12px',alignItems:'center',marginBottom:on?'12px':'0'}}>
        <div style={{width:36,height:36,borderRadius:'10px',background:C.brownLight,display:'flex',alignItems:'center',justifyContent:'center',color:C.brown,fontSize:'18px'}}>◉</div>
        <div style={{flex:1}}><div style={{fontSize:'13px',fontWeight:500}}>{med}</div><div style={{fontSize:'11px',color:C.textSub}}>{schedule}</div></div>
        <div onClick={toggleAlarm} style={{width:34,height:18,borderRadius:20,background:on?__theme.accent:C.border,cursor:saving?'wait':'pointer',position:'relative',transition:'background 0.2s',flexShrink:0,opacity:saving?0.6:1}}><div style={{position:'absolute',top:2,left:on?16:2,width:14,height:14,borderRadius:'50%',background:'#fff',transition:'left 0.2s'}}/></div>
        <span onClick={removeReminder} title={isEn?'Remove this reminder':'移除此提醒'} style={{cursor:saving?'wait':'pointer',color:C.textMuted,fontSize:'18px',fontWeight:700,flexShrink:0,lineHeight:1,padding:'0 2px'}}>×</span>
      </div>
      {on&&<div style={{paddingTop:'10px',borderTop:`0.5px solid ${C.border}`}}>
        {dosingMode==='interval'&&intervalHours>0&&<div style={{marginBottom:'10px'}}>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{isEn?`Prescribed every ${intervalHours}h - start from:`:`處方每${intervalHours}小時一次 - 開始時間：`}</div>
          <div style={{display:'flex',gap:'8px'}}>
            <input type="time" value={startTime} onChange={e=>setStartTime(e.target.value)} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'6px 10px',fontSize:'13px',background:C.beige,outline:'none'}}/>
            <button onClick={useIntervalRule} disabled={saving} style={{flex:1,padding:'6px 10px',background:__theme.accent,color:'#fff',border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>{isEn?`Use this - ${Math.max(1,Math.round(24/intervalHours))} reminders/day`:`使用 - 每日${Math.max(1,Math.round(24/intervalHours))}次提醒`}</button>
          </div>
        </div>}
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{isEn?'Reminder times':'提醒時間'}</div>
        <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'8px'}}>
          {times.map(tm=>(
            <div key={tm} style={{padding:'5px 10px',borderRadius:'16px',fontSize:'12px',background:__theme.accentLight,color:__theme.accent,display:'flex',alignItems:'center',gap:'6px'}}>
              {tm}<span onClick={()=>removeTime(tm)} style={{cursor:'pointer',fontWeight:700}}>×</span>
            </div>
          ))}
          {times.length===0&&<span style={{fontSize:'11px',color:C.textMuted}}>{isEn?'No reminder times set':'未設定提醒時間'}</span>}
        </div>
        <div style={{display:'flex',gap:'8px'}}>
          <input type="time" value={newTime} onChange={e=>setNewTime(e.target.value)} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'6px 10px',fontSize:'13px',background:C.beige,outline:'none'}}/>
          <button onClick={addManualTime} disabled={!newTime} style={{padding:'6px 14px',background:C.card,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ {isEn?'Add':'新增'}</button>
        </div>
      </div>}
    </Card>
  )
}

function CalendarScreen({ isEn, appointments=[], medications=[], records=[], patient, onCancelled, onReload, onViewRecord }) {
  const __theme = useContext(ThemeContext)
  // Same pattern as KidsGrowthScreen/EditProfileScreen's own isReadOnly -
  // real gap found live-testing: a permanently-locked (19+, pending_
  // deletion_at set) profile could still book/cancel appointments, add
  // reminders and add/delete calendar events, since nothing here checked
  // this at all. "GO GLOBAL" - swept every patient-facing screen with a
  // write path, not just the two you happened to find.
  const isReadOnly = !!patient?.pending_deletion_at
  const [addReminderOpen,setAddReminderOpen]=useState(false)
  const [addingReminderId,setAddingReminderId]=useState(null)

  // Real request: sync Calendar to the patient's own phone/Calendar app,
  // not just view it inside Medsa. A subscribed feed URL (same shape as
  // emergency_card_token's public, token-authenticated read-only link)
  // keeps itself current automatically - a reschedule or a newly added
  // event just shows up next time the device polls it, unlike a one-off
  // exported file the patient would have to re-download by hand.
  const [syncOpen,setSyncOpen]=useState(false)
  const [feedToken,setFeedToken]=useState(patient?.calendar_feed_token||null)
  const [creatingToken,setCreatingToken]=useState(false)
  useEffect(() => { setFeedToken(patient?.calendar_feed_token||null) }, [patient?.calendar_feed_token])
  async function openSync() {
    setSyncOpen(true)
    if (feedToken || !patient?.id) return
    setCreatingToken(true)
    const token = crypto.randomUUID().replace(/-/g,'')
    await supabase.from('patients').update({ calendar_feed_token: token }).eq('id', patient.id)
    setFeedToken(token)
    setCreatingToken(false)
    onReload?.()
  }
  const feedUrl = (typeof window!=='undefined' && feedToken) ? `${window.location.origin}/api/public/calendar_feed?t=${feedToken}` : null
  const activeMedications = medications.filter(isMedicationActive)
  const withoutAlarm = activeMedications.filter(m=>!m.alarm_enabled)
  const activeMedsWithAlarm = activeMedications.filter(m=>m.alarm_enabled||m.alarm_time)

  // Real gap from your feedback: Calendar had no way to manually add an
  // appointment or event at all - the only "+" button here only ever
  // enabled an alarm on a medication that already existed. This table
  // also now covers what MCHC appointments used to live in their own
  // table for (kids_mchc_appointments, removed) - they were never
  // actually connected to anything, just a date typed in by hand, so
  // there was no real reason to keep them separate from any other
  // manually-added event. A quick "MCHC appointment" add still lives in
  // Growth & feeding for convenience; it writes here now too.
  const [calendarEvents,setCalendarEvents]=useState([])
  function loadCalendarEvents() {
    if (!patient?.id) { setCalendarEvents([]); return }
    supabase.from('patient_calendar_events').select('*').eq('patient_id', patient.id).then(({data})=>setCalendarEvents(data||[]))
  }
  useEffect(loadCalendarEvents, [patient?.id])
  const allAppointments = [...appointments, ...calendarEvents.map(e => ({
    id: `event-${e.id}`, scheduled_at: e.event_at, status: 'confirmed',
    doctor_name: null, appointment_type: e.title,
    institutions: e.note ? { name: e.note } : null,
    patient_pays: 0, consult_type: null, _manual: true, _manualId: e.id,
  }))]
  async function deleteCalendarEvent(id) {
    if (isReadOnly) return
    await supabase.from('patient_calendar_events').delete().eq('id', id)
    loadCalendarEvents()
  }

  // A patient previously had no way to cancel a booking from the app at
  // all - this screen only ever displayed appointments, with no click
  // handler on the card. Cancelling here is a real status flip (same
  // 'cancelled' status ClinicOps itself uses), which is also what
  // automatically frees the slot back up: every availability check
  // (this app's own booking flow and ClinicOps's) already excludes
  // cancelled appointments, so nothing extra is needed to "reopen" it.
  const [activeAppt,setActiveAppt]=useState(null)
  const [cancelling,setCancelling]=useState(false)

  // Best match for a completed appointment's consultation record.
  // appointment_id (set going forward - see ClinicOpsApp's consultation
  // save) is exact; older rows written before that column existed fall
  // back to same Hong Kong day + same patient, since medical_records has
  // no other link back to the appointment that produced it.
  function findRecordForAppt(appt) {
    const byId = records.find(r => r.appointment_id === appt.id)
    if (byId) return byId
    return records.find(r => r.date_of_record && isSameHkDay(new Date(`${r.date_of_record}T12:00:00+08:00`), new Date(appt.scheduled_at)))
  }
  const [cancelledMsg,setCancelledMsg]=useState(null)

  async function handleCancelAppointment(appt) {
    if (isReadOnly) return
    setCancelling(true)
    const { error } = await supabase.from('appointments').update({ status: 'cancelled' }).eq('id', appt.id)
    // If this appointment was already checked in, cancelling it left the
    // queue ticket itself untouched - the patient kept showing as
    // waiting/being seen on both the front desk board and their own
    // queue banner here, even though the visit was just called off.
    if (!error) {
      await supabase.from('clinic_queue').update({ status: 'no_show' })
        .eq('appointment_id', appt.id).in('status', ['waiting','serving'])
    }
    setCancelling(false)
    if (error) { setCancelledMsg(isEn?`Could not cancel: ${error.message}`:`無法取消：${error.message}`); return }
    setActiveAppt(null)
    setCancelledMsg(isEn?'Appointment cancelled.':'預約已取消。')
    setTimeout(()=>setCancelledMsg(null), 4000)
    onCancelled?.()
    // Best-effort, same opt-in/no-op-safe pattern as the booking
    // confirmation email/SMS - never blocks the cancellation itself,
    // which already succeeded above.
    const wantsEmail = patient?.notify_email !== false && patient?.email
    const wantsSms = patient?.notify_sms !== false && patient?.phone
    if (wantsEmail || wantsSms) {
      fetch('/api/appointments/notify_cancellation', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          email: wantsEmail ? patient.email : null,
          phone: wantsSms ? patient.phone : null,
          patientName: patient.full_name,
          doctorName: appt.doctor_name, scheduledAt: appt.scheduled_at,
        }),
      }).catch(()=>{})
    }
  }

  async function handleAddReminder(m) {
    if (isReadOnly) return
    setAddingReminderId(m.id)
    await supabase.from('medications').update({ alarm_enabled: true, alarm_time: '08:00', alarm_times: ['08:00'] }).eq('id', m.id)
    setAddingReminderId(null)
    setAddReminderOpen(false)
    // The medications list is a prop from the parent's own fetch - it
    // never refreshed after this write, so the medication just enabled
    // stayed showing as "no reminder yet" (its cached alarm_enabled was
    // still false) regardless of dosing_mode/interval_hours already
    // being correct underneath - closing and reopening this panel alone
    // never actually re-fetched anything.
    onReload?.()
  }
  // "Today" for the calendar defaults to Hong Kong's today, not the
  // device's - same root cause and same fix as the booking day-picker
  // (see DAYS above): hkParts reads the real HK calendar date, then the
  // local Date constructor makes every later local getter (.getDate(),
  // .getMonth(), isSameDay's comparisons) return that HK date back
  // regardless of the device's own timezone.
  const todayHkForCalendar = hkParts(new Date())
  const [viewMonth,setViewMonth]=useState(() => new Date(todayHkForCalendar.year, todayHkForCalendar.month-1, 1))
  const [selectedDate,setSelectedDate]=useState(() => new Date(todayHkForCalendar.year, todayHkForCalendar.month-1, todayHkForCalendar.day))

  function changeMonth(delta) {
    setViewMonth(prev => { const d=new Date(prev); d.setMonth(d.getMonth()+delta); return d })
  }

  const monthLabel = viewMonth.toLocaleDateString(isEn?'en-HK':'zh-HK',{month:'long',year:'numeric'})
  const firstWeekday = (viewMonth.getDay()+6)%7 // Monday-first grid
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth()+1, 0).getDate()
  const today = new Date(todayHkForCalendar.year, todayHkForCalendar.month-1, todayHkForCalendar.day)
  const isSameDay = (a,b) => a.getFullYear()===b.getFullYear() && a.getMonth()===b.getMonth() && a.getDate()===b.getDate()

  // Days that have something scheduled - marked with a dot, pulled from
  // real appointment data when available. Hong Kong day, not the
  // device's local calendar day (hkParts, same reason todayHkForCalendar
  // above uses it) - an HKT-morning appointment could otherwise land its
  // dot on the wrong day for a patient browsing from outside Hong Kong.
  const markedDays = new Set(allAppointments.filter(a=>{
    const p = hkParts(new Date(a.scheduled_at))
    return p.year===viewMonth.getFullYear() && p.month-1===viewMonth.getMonth()
  }).map(a=>hkParts(new Date(a.scheduled_at)).day))

  // Real gap from your feedback: no way to manually add an appointment
  // or event at all. Simple form - title, date/time, optional note -
  // defaults to whatever day is currently selected on the calendar.
  const [addEventOpen,setAddEventOpen]=useState(false)
  const [eventForm,setEventForm]=useState(null)
  const [savingEvent,setSavingEvent]=useState(false)
  function openAddEvent() {
    const d = selectedDate
    setEventForm({ title:'', date:`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`, time:'09:00', note:'' })
    setAddEventOpen(true)
  }
  async function saveEvent() {
    if (!eventForm?.title?.trim() || !patient?.id || isReadOnly) return
    setSavingEvent(true)
    const eventAt = hkWallTimeToUTC(...eventForm.date.split('-').map(Number), ...eventForm.time.split(':').map(Number))
    await supabase.from('patient_calendar_events').insert({ patient_id: patient.id, title: eventForm.title.trim(), event_at: eventAt.toISOString(), note: eventForm.note.trim()||null })
    setSavingEvent(false)
    setAddEventOpen(false)
    loadCalendarEvents()
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      <div style={{background:C.cream,border:`0.5px solid ${C.border}`,margin:'16px 16px 0',borderRadius:'14px',padding:'16px'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'12px'}}>
          <span style={{fontSize:'15px',fontWeight:600}}>{monthLabel}</span>
          <div style={{display:'flex',gap:'8px'}}>
            <button onClick={()=>changeMonth(-1)} style={{background:C.card,border:'none',borderRadius:'50%',width:28,height:28,cursor:'pointer',fontSize:'14px'}}>‹</button>
            <button onClick={()=>changeMonth(1)} style={{background:C.card,border:'none',borderRadius:'50%',width:28,height:28,cursor:'pointer',fontSize:'14px'}}>›</button>
          </div>
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:'4px',marginBottom:'8px'}}>
          {(isEn?['M','T','W','T','F','S','S']:['一','二','三','四','五','六','日']).map((d,i)=><div key={i} style={{textAlign:'center',fontSize:'11px',color:C.textMuted,fontWeight:600}}>{d}</div>)}
        </div>
        <div style={{display:'grid',gridTemplateColumns:'repeat(7,1fr)',gap:'4px'}}>
          {Array.from({length:firstWeekday}).map((_,i)=><div key={`pad-${i}`}/>)}
          {Array.from({length:daysInMonth},(_, i)=>i+1).map(d=>{
            const cellDate = new Date(viewMonth.getFullYear(), viewMonth.getMonth(), d)
            const isToday = isSameDay(cellDate, today)
            const isSelected = isSameDay(cellDate, selectedDate)
            const hasEvent = markedDays.has(d)
            return (
              <div key={d} onClick={()=>setSelectedDate(cellDate)} style={{textAlign:'center',fontSize:'13px',padding:'6px 2px',borderRadius:'50%',cursor:'pointer',background:isSelected?__theme.accent:isToday?__theme.accentLight:'transparent',color:isSelected?'#fff':hasEvent?__theme.accent:C.text,fontWeight:isSelected||isToday?600:400}}>
                {d}
                {hasEvent&&!isSelected&&<div style={{width:4,height:4,borderRadius:'50%',background:__theme.accent,margin:'2px auto 0'}}/>}
              </div>
            )
          })}
        </div>
      </div>
      <div style={{padding:'12px 16px 0'}}>
        {!syncOpen
          ? <div onClick={openSync} style={{fontSize:'12px',color:__theme.accent,fontWeight:600,cursor:'pointer',display:'flex',alignItems:'center',gap:'6px'}}><span>📲</span>{isEn?'Sync to your phone\'s calendar':'同步至手機日曆'}</div>
          : <Card style={{padding:'14px 16px'}}>
              <div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{isEn?"Sync to your phone's calendar":'同步至手機日曆'}</div>
              <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Subscribe once and this calendar stays current on your phone automatically - new appointments, reschedules, and events you add here all show up without you having to re-export anything.":'一次訂閱後,此日曆將自動於手機上保持最新 - 新預約、改期及您在此新增的事項都會自動顯示,毋須重新匯出。'}</div>
              {creatingToken&&<div style={{fontSize:'12px',color:C.textMuted,padding:'8px 0'}}>{isEn?'Setting up…':'設定中…'}</div>}
              {feedUrl&&<>
                <a href={feedUrl.replace(/^https?:/,'webcal:')} style={{display:'block',textAlign:'center',width:'100%',boxSizing:'border-box',padding:'10px',background:__theme.accent,color:'#fff',borderRadius:'8px',fontSize:'13px',fontWeight:600,textDecoration:'none',marginBottom:'8px'}}>{isEn?'Subscribe (iPhone / Mac)':'訂閱（iPhone / Mac）'}</a>
                <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
                  <input readOnly value={feedUrl} onClick={e=>e.target.select()} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'11px',color:C.textSub}}/>
                  <Btn onClick={()=>navigator.clipboard?.writeText(feedUrl)}>{isEn?'Copy':'複製'}</Btn>
                </div>
                <div style={{fontSize:'10.5px',color:C.textMuted,lineHeight:1.5}}>{isEn?'Android / Google Calendar / Outlook: copy the link above, then use "Add calendar → From URL" in your calendar app.':'Android / Google日曆 / Outlook：複製上方連結,然後於您的日曆應用程式中使用「新增日曆→透過URL」功能。'}</div>
              </>}
              <Btn style={{width:'100%',marginTop:'10px'}} onClick={()=>setSyncOpen(false)}>{isEn?'Close':'關閉'}</Btn>
            </Card>}
      </div>
      <SecLabel>{isSameDay(selectedDate,today) ? (isEn?"Today's appointments":'今天的預約') : selectedDate.toLocaleDateString(isEn?'en-HK':'zh-HK',{weekday:'long',day:'numeric',month:'long'})}</SecLabel>
      {cancelledMsg&&<div style={{margin:'0 16px 10px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accent}`,borderRadius:'10px',padding:'10px 14px',fontSize:'12px',color:__theme.accent}}>{'✓'} {cancelledMsg}</div>}
      {isReadOnly&&<div style={{margin:'0 16px 10px',padding:'10px 14px',background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'10px',fontSize:'12px',color:C.red}}>{isEn?'This profile is permanently read-only - nothing here can be added, changed or cancelled.':'此檔案已永久設為唯讀 - 無法新增、更改或取消任何內容。'}</div>}
      <div style={{padding:'0 16px 12px'}}>
        {!addEventOpen
          ? <Btn style={{width:'100%'}} onClick={openAddEvent} disabled={isReadOnly}>+ {isEn?'Add event':'新增事項'}</Btn>
          : <Card style={{padding:'14px'}}>
              <input value={eventForm.title} onChange={e=>setEventForm({...eventForm,title:e.target.value})} placeholder={isEn?'Title (e.g. Dentist, school meeting)':'標題（例如：牙科、家長會）'} style={{width:'100%',padding:'9px 10px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
              <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
                <input type="date" value={eventForm.date} onChange={e=>setEventForm({...eventForm,date:e.target.value})} style={{flex:1,padding:'9px 10px',fontSize:'13px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
                <input type="time" value={eventForm.time} onChange={e=>setEventForm({...eventForm,time:e.target.value})} style={{flex:1,padding:'9px 10px',fontSize:'13px',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
              </div>
              <input value={eventForm.note} onChange={e=>setEventForm({...eventForm,note:e.target.value})} placeholder={isEn?'Note (optional)':'備註（選填）'} style={{width:'100%',padding:'9px 10px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px'}}/>
              <div style={{display:'flex',gap:'8px'}}>
                <Btn style={{flex:1}} onClick={()=>setAddEventOpen(false)}>{isEn?'Cancel':'取消'}</Btn>
                <Btn variant="primary" style={{flex:1}} disabled={savingEvent||!eventForm.title.trim()} onClick={saveEvent}>{savingEvent?(isEn?'Saving…':'儲存中…'):(isEn?'Save':'儲存')}</Btn>
              </div>
            </Card>}
      </div>
      {(() => {
        // A real rundown of the selected day - not a global "upcoming"
        // feed. Includes completed and past appointments for that day
        // (crossed out, not hidden) since a patient tapping today's date
        // wants to see everything that happened today, not just what's
        // still ahead. Cancelled ones stay excluded - there's nothing to
        // show for a visit that didn't happen. Tap any date on the
        // calendar above to see that day's own rundown.
        // isSameHkDay, not the local-only isSameDay above - scheduled_at
        // is a real UTC instant, and comparing it against the clicked
        // calendar tile using the device's own local calendar date put an
        // appointment on the wrong day for anyone browsing outside Hong
        // Kong (an HKT-morning appointment can fall on the previous local
        // calendar day several timezones west).
        const dayAppts = allAppointments.filter(a => a.status!=='cancelled' && isSameHkDay(new Date(a.scheduled_at), selectedDate))
          .sort((a,b)=>new Date(a.scheduled_at)-new Date(b.scheduled_at))
        if (dayAppts.length===0) return <div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No appointments this day.':'這天沒有預約。'}</div>
        return dayAppts.map((appt,i)=>{
          const dt = new Date(appt.scheduled_at)
          const timeStr = dt.toLocaleTimeString('en-HK',{hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})
          const drName = appt.practitioners?.full_name ? 'Dr '+appt.practitioners.full_name.split(',')[0] : (appt.doctor_name || appt.appointment_type)
          const isDone = appt.status==='completed'
          return(
            <Card key={i} onClick={()=>setActiveAppt(appt)} style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'center',cursor:'pointer',opacity:isDone?0.65:1}}>
              <div style={{width:40,height:40,borderRadius:'12px',background:isDone?C.card:__theme.accentLight,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'20px',color:isDone?C.textMuted:__theme.accent,flexShrink:0}}>{isDone?'✓':'◎'}</div>
              <div style={{flex:1}}>
                <div style={{fontSize:'14px',fontWeight:500,textDecoration:isDone?'line-through':'none',color:isDone?C.textMuted:C.text}}>{drName}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{appt.institutions?.name||'—'}</div>
                <span style={{fontSize:'10px',background:isDone?C.card:appt.status==='confirmed'?__theme.accentLight:C.amberLight,color:isDone?C.textMuted:appt.status==='confirmed'?__theme.accent:C.amber,padding:'1px 8px',borderRadius:'20px',fontWeight:500}}>{appt.status}</span>
              </div>
              <div style={{textAlign:'right',flexShrink:0}}>
                <div style={{fontSize:'12px',fontWeight:600}}>{timeStr}</div>
                {appt.patient_pays>0&&<div style={{fontSize:'11px',color:C.amber}}>HK${appt.patient_pays} due</div>}
              </div>
              <span style={{color:C.textMuted,fontSize:'16px'}}>{'›'}</span>
            </Card>
          )
        })
      })()}
      {activeAppt&&<div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}} onClick={()=>setActiveAppt(null)}>
        <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'16px',width:'100%',maxWidth:380,margin:'0 16px',padding:'24px'}}>
          <div style={{fontSize:'16px',fontWeight:700,marginBottom:'6px'}}>{activeAppt.practitioners?.full_name ? 'Dr '+activeAppt.practitioners.full_name.split(',')[0] : (activeAppt.doctor_name || activeAppt.appointment_type)}</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px'}}>{new Date(activeAppt.scheduled_at).toLocaleString('en-HK',{dateStyle:'full',timeStyle:'short',timeZone:'Asia/Hong_Kong'})}</div>
          {activeAppt.status==='completed'&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'10px'}}>{'✓'} {isEn?'This visit is complete.':'此診症已完成。'}</div>}
          {activeAppt.status==='completed'&&(() => {
            const rec = findRecordForAppt(activeAppt)
            // Goes straight to the Records tab with this exact record open
            // and its real PDF triggered - not a second, simplified
            // knockoff view living here in Calendar. Records is the one
            // real source for a consultation's PDF (same document a
            // clinic would download for it), so "view the record" means
            // landing there, not reading a duplicate summary inline.
            return rec
              ? <Btn variant="primary" style={{width:'100%',marginBottom:'8px'}} onClick={()=>{onViewRecord?.(rec.id);setActiveAppt(null)}}>{isEn?'View record':'查看記錄'}</Btn>
              : <div style={{fontSize:'11px',color:C.textMuted,fontStyle:'italic',marginBottom:'10px'}}>{isEn?'No consultation record on file yet.':'暫無此次診症的記錄。'}</div>
          })()}
          {activeAppt._manual&&<>
            {activeAppt.institutions?.name&&<div style={{fontSize:'13px',color:C.text,background:C.card,borderRadius:'10px',padding:'10px 12px',marginBottom:'14px',lineHeight:1.5}}>{activeAppt.institutions.name}</div>}
            <Btn variant="danger" style={{width:'100%'}} disabled={isReadOnly} onClick={async()=>{await deleteCalendarEvent(activeAppt._manualId);setActiveAppt(null)}}>{isEn?'Delete event':'刪除事項'}</Btn>
          </>}
          {!activeAppt._manual&&activeAppt.status!=='completed'&&activeAppt.consult_type==='video'&&<Btn variant="primary" style={{width:'100%',marginBottom:'8px'}} onClick={()=>joinPatientVideoCall(patient?.full_name, patient?.medsa_id)}>{isEn?'Join video call':'加入視像通話'}</Btn>}
          {!activeAppt._manual&&activeAppt.status!=='completed'&&<Btn variant="danger" style={{width:'100%'}} disabled={cancelling||isReadOnly} onClick={()=>handleCancelAppointment(activeAppt)}>{cancelling?(isEn?'Cancelling…':'取消中…'):(isEn?'Cancel appointment':'取消預約')}</Btn>}
          <Btn style={{width:'100%',marginTop:'8px'}} onClick={()=>setActiveAppt(null)}>{isEn?'Close':'關閉'}</Btn>
        </div>
      </div>}
      <SecLabel>{isEn?'Medication alarms':'用藥鬧鐘'}</SecLabel>
      {/* Real gap from your feedback: a reminder stayed showing forever
          even after the medication's own prescribed course had ended -
          this screen never used isMedicationActive (the same helper
          "Active prescriptions" already filters by elsewhere), so an
          expired course's alarm just kept appearing. */}
      {activeMedsWithAlarm.length>0 ? activeMedsWithAlarm.map((m,i)=>(
        <MedAlarmCard key={i} medId={m.id} med={`${m.medication_name} ${m.dosage||''}`.trim()} schedule={m.frequency||'As prescribed'} dosingMode={m.dosing_mode} intervalHours={m.interval_hours} defaultOn={m.alarm_enabled||false} defaultTimes={(m.alarm_times&&m.alarm_times.length>0)?m.alarm_times:(m.alarm_time?[m.alarm_time.slice(0,5)]:['08:00'])} defaultStartTime={m.alarm_start_time?.slice(0,5)||'08:00'} isEn={isEn} onRemoved={onReload}/>
      )) : <div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No medication reminders yet.':'暫無用藥提醒。'}</div>}
      {!addReminderOpen&&<div style={{padding:'0 16px 16px'}}><Btn variant="primary" style={{width:'100%'}} onClick={()=>setAddReminderOpen(true)}>+ {isEn?'Add reminder':'新增提醒'}</Btn></div>}
      {addReminderOpen&&<div style={{padding:'0 16px 16px'}}>
        <Card style={{padding:'14px'}}>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>{isEn?'Choose a medication':'選擇藥物'}</div>
          {withoutAlarm.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>{isEn?'All your medications already have a reminder.':'您的所有藥物都已設有提醒。'}</div>}
          {withoutAlarm.map(m=>(
            <div key={m.id} onClick={()=>addingReminderId?null:handleAddReminder(m)} style={{padding:'10px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'13px',cursor:'pointer',display:'flex',justifyContent:'space-between'}}>
              <span>{m.medication_name} {m.dosage||''}</span>
              <span style={{color:__theme.accent,fontSize:'11px'}}>{addingReminderId===m.id?(isEn?'Adding...':'新增中...'):(isEn?'+ Add':'+ 新增')}</span>
            </div>
          ))}
          <Btn style={{width:'100%',marginTop:'10px'}} onClick={()=>setAddReminderOpen(false)}>{isEn?'Close':'關閉'}</Btn>
        </Card>
      </div>}
    </div>
  )
}

// ── MY INQUIRIES TAB ─────────────────────────────────────────────────────────
// Same inquiry_messages thread the agent side (AgentApp.jsx) reads and
// writes - not a separate system. If the patient wants a different
// agent, this just releases the claim (clears claimed_by_agent_id) so
// the inquiry re-enters the same first-come-first-served pool for
// another agent to pick up, rather than routing through Medsa Admin.
// A message's attachment is either an old-style public URL (agent-side
// uploads, and anything sent before this existed) or a reference to a
// medical_record_attachments row (everything the patient sends now,
// below) - that bucket is private by design, so viewing it means a
// fresh signed URL each time, same pattern as "Your uploads" already
// uses, never a permanent public link to a medical document.
function InquiryMessageAttachment({ m }) {
  const __theme = useContext(ThemeContext)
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
    return <span onClick={openLinkedRecord} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer'}}>{'📎'} {opening?'Opening…':(m.attachment_name||'Attachment')}</span>
  }
  if (m.attachment_url) {
    return <a href={m.attachment_url} target="_blank" rel="noreferrer" style={{fontSize:'12px',color:__theme.accent}}>{'📎'} {m.attachment_name||'Attachment'}</a>
  }
  return null
}

function PatientInquiryThread({ inquiry, patientName, patientId, isReadOnly=false }) {
  const __theme = useContext(ThemeContext)
  const [messages,setMessages]=useState([])
  const [loading,setLoading]=useState(true)
  const [body,setBody]=useState('')
  const [sending,setSending]=useState(false)
  const [attachment,setAttachment]=useState(null) // {recordId, name}
  const [uploading,setUploading]=useState(false)
  const [uploadError,setUploadError]=useState(null)
  const [pickerOpen,setPickerOpen]=useState(false)
  const [myFiles,setMyFiles]=useState([])
  const [loadingMyFiles,setLoadingMyFiles]=useState(false)

  async function load() {
    const { data } = await supabase.from('inquiry_messages').select('*').eq('inquiry_id', inquiry.id).order('created_at',{ascending:true})
    setMessages(data||[])
    setLoading(false)
    // Opening the thread is what "reading" it means here - clears the
    // unread badge on the message board the moment the patient actually
    // sees the conversation, same as the doctor-messages thread already does.
    const unreadIds = (data||[]).filter(m=>!m.read_by_patient).map(m=>m.id)
    if (unreadIds.length>0) await supabase.from('inquiry_messages').update({ read_by_patient: true }).in('id', unreadIds)
  }
  useEffect(() => { load() }, [inquiry.id])

  // Real gap this closes: an underwriter's "Request report" had no way
  // for the patient to actually hand over a document in response -
  // only a plain upload, every time, even when the exact file they'd
  // send (a past receipt, a doctor's letter already on file) was
  // already sitting in their own profile. Picking one of those just
  // references the existing medical_record_attachments row - uploading
  // fresh here lands in that same profile list too (same pattern as
  // "Your uploads" elsewhere), unverified until an insurer actually
  // confirms it against something real (see the claim-approval flow).
  async function openPicker() {
    setPickerOpen(o=>!o)
    if (!pickerOpen && myFiles.length===0) {
      setLoadingMyFiles(true)
      const { data } = await supabase.from('medical_record_attachments').select('*').eq('patient_id', patientId).order('uploaded_at',{ascending:false})
      setMyFiles(data||[])
      setLoadingMyFiles(false)
    }
  }
  function pickExistingFile(f) {
    setAttachment({ recordId: f.id, name: f.file_name })
    setPickerOpen(false)
  }

  async function handleFile(file) {
    if (isReadOnly) return
    setUploading(true)
    setUploadError(null)
    const path = `${patientId}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (error) { setUploadError(error.message); setUploading(false); return }
    const { data: rec, error: insErr } = await supabase.from('medical_record_attachments').insert({
      patient_id: patientId, category: 'underwriting', file_url: path, file_name: file.name, verification_status: 'unverified',
    }).select().maybeSingle()
    if (insErr || !rec) { setUploadError(insErr?.message||'Could not save this file.'); setUploading(false); return }
    setAttachment({ recordId: rec.id, name: file.name })
    setUploading(false)
  }

  async function handleSend() {
    if ((!body.trim() && !attachment) || isReadOnly) return
    setSending(true)
    await supabase.from('inquiry_messages').insert({
      inquiry_id: inquiry.id, sender_type: 'patient', sender_name: patientName,
      body: body.trim()||null, attachment_record_id: attachment?.recordId||null, attachment_name: attachment?.name||null,
      read_by_patient: true, read_by_agent: false,
    })
    setBody(''); setAttachment(null); setSending(false)
    load()
  }

  return (
    <div style={{marginTop:'10px',borderTop:`0.5px solid ${C.border}`,paddingTop:'10px'}}>
      {loading&&<div style={{fontSize:'12px',color:C.textMuted}}>Loading messages…</div>}
      {!loading&&messages.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginBottom:'8px'}}>No messages yet.</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'10px',maxHeight:260,overflowY:'auto'}}>
        {messages.map(m=>(
          <div key={m.id} style={{alignSelf:m.sender_type==='patient'?'flex-end':'flex-start',maxWidth:'80%',background:m.sender_type==='patient'?__theme.accentLight:C.card,borderRadius:'8px',padding:'8px 10px'}}>
            <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'2px'}}>{m.sender_name||(m.sender_type==='patient'?'You':m.sender_type==='underwriter'?'Underwriter':'Agent')} · {new Date(m.created_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</div>
            {m.body&&<div style={{fontSize:'13px'}}>{m.body}</div>}
            <InquiryMessageAttachment m={m}/>
          </div>
        ))}
      </div>
      <textarea value={body} onChange={e=>setBody(e.target.value)} placeholder="Type a message..." rows={2} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'13px',boxSizing:'border-box',marginBottom:'6px',fontFamily:'inherit'}}/>
      {pickerOpen&&<div style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',marginBottom:'6px',maxHeight:160,overflowY:'auto'}}>
        {loadingMyFiles&&<div style={{fontSize:'11px',color:C.textMuted}}>Loading your files…</div>}
        {!loadingMyFiles&&myFiles.length===0&&<div style={{fontSize:'11px',color:C.textMuted}}>No files in your profile yet - upload one instead.</div>}
        {myFiles.map(f=>(
          <div key={f.id} onClick={()=>pickExistingFile(f)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'6px 4px',cursor:'pointer',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
            <span>{f.file_name}</span>
            <span style={{fontSize:'10px',padding:'1px 7px',borderRadius:'20px',fontWeight:600,background:f.verification_status==='verified'?__theme.accentLight:C.card,color:f.verification_status==='verified'?__theme.accent:C.textMuted}}>{f.verification_status==='verified'?'Verified':'Unverified'}</span>
          </div>
        ))}
      </div>}
      <div style={{display:'flex',gap:'6px',alignItems:'center',flexWrap:'wrap'}}>
        <label style={{fontSize:'11px',color:C.textSub,cursor:'pointer',padding:'8px 10px',border:`0.5px solid ${C.border}`,borderRadius:'6px'}}>
          {uploading?'Uploading…':(attachment?`✓ ${attachment.name}`:'Upload file')}
          <input type="file" style={{display:'none'}} onChange={e=>e.target.files[0]&&handleFile(e.target.files[0])}/>
        </label>
        <Btn style={{fontSize:'11px',padding:'8px 10px'}} onClick={openPicker}>{pickerOpen?'Hide my files':'Choose from my files'}</Btn>
        <Btn style={{flex:1}} onClick={handleSend} disabled={sending||uploading}>{sending?'Sending…':'Send'}</Btn>
      </div>
      {uploadError&&<div style={{fontSize:'11px',color:C.red,marginTop:'6px'}}>Attachment failed: {uploadError}</div>}
    </div>
  )
}

// The one place a patient can come back to an 'auto' inquiry days later -
// suitabilityResults in the Compare Plans tab is session-only state, so
// without this, a case that gets approved by an underwriter after the
// patient has closed the app had nowhere to ever be bought (aq2-14: the
// patient can proceed straight to billing from a pending-approval item
// here, not just in the same session they declared).
// aq2-08/aq2-13 - a decline is never a dead end. System-matched
// alternatives (never an agent's judgment - see find_alternative_plans.js),
// labeled same-insurer vs. cross-insurer, plus the fallback to a real agent.
function AlternativePlansPanel({ isEn, inquiryId, onViewPlan }) {
  const [loaded,setLoaded]=useState(false)
  const [alternatives,setAlternatives]=useState([])
  const [loading,setLoading]=useState(false)

  async function load() {
    setLoading(true)
    const res = await fetch('/api/patient/find_alternative_plans', {
      method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ inquiryId }),
    })
    const data = await res.json()
    setAlternatives(data.alternatives||[])
    setLoading(false)
    setLoaded(true)
  }

  if (!loaded) return <Btn style={{width:'100%',marginTop:'10px',fontSize:'12px'}} disabled={loading} onClick={load}>{loading?(isEn?'Looking…':'搜尋中…'):(isEn?'See other plans that might work':'查看其他合適計劃')}</Btn>

  return (
    <div style={{marginTop:'10px'}}>
      {alternatives.length===0
        ? <div style={{fontSize:'11px',color:C.textMuted}}>{isEn?'No matching alternative found automatically - talking to an agent is your best next step.':'未能自動找到合適的替代計劃 - 建議聯絡代理跟進。'}</div>
        // Real gap found live-testing: these were inert text - tapping one
        // did nothing (and this copy of the panel wasn't even wired up
        // when the same fix landed on the plan-page one, since it's a
        // separate component used here in My Inquiries).
        : alternatives.map(a=>(
          <div key={a.planId} onClick={()=>onViewPlan&&onViewPlan(a.planId)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'8px 10px',background:'#fff',borderRadius:'8px',marginBottom:'6px',cursor:onViewPlan?'pointer':'default'}}>
            <div>
              <div style={{fontSize:'12px',fontWeight:600}}>{a.planName}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>{a.companyName}{a.sameInsurer?(isEn?' · same insurer':' · 同一保險公司'):(isEn?' · different insurer':' · 不同保險公司')}{a.quotedPremium!=null?` · HK$${a.quotedPremium}/mo`:''}</div>
            </div>
            {onViewPlan&&<span style={{fontSize:'11px',color:C.textMuted}}>{isEn?'View →':'查看 →'}</span>}
          </div>
        ))}
    </div>
  )
}

function AutoInquiryPurchasePanel({ isEn, inquiry, patient, onPurchased }) {
  const __theme = useContext(ThemeContext)
  const [open,setOpen]=useState(false)
  const [wardClass,setWardClass]=useState('')
  const [paymentFrequency,setPaymentFrequency]=useState('monthly')
  const [declarationAck,setDeclarationAck]=useState(false)
  const [termsModalOpen,setTermsModalOpen]=useState(false)
  const [purchasing,setPurchasing]=useState(false)
  const [error,setError]=useState(null)

  async function handlePurchase() {
    if (!declarationAck || patient?.pending_deletion_at) return
    setPurchasing(true); setError(null)
    try {
      const res = await fetch('/api/patient/complete_auto_purchase', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({
          inquiryId: inquiry.id, patientId: patient.id, planId: inquiry.plan_id,
          wardClass: wardClass || null, paymentFrequency, healthDeclarationAcknowledged: declarationAck,
        }),
      })
      const data = await res.json()
      if (data.status === 'REDIRECT' && data.checkoutUrl) { window.location.href = data.checkoutUrl; return }
      if (data.status !== 'OK') { setError(data.message || 'Could not complete the purchase.'); return }
      onPurchased()
    } finally {
      setPurchasing(false)
    }
  }

  if (!open) return <Btn variant="primary" style={{width:'100%',marginTop:'10px',fontSize:'12px'}} disabled={!!patient?.pending_deletion_at} onClick={()=>setOpen(true)}>{isEn?'Proceed to buy':'繼續購買'}</Btn>

  return (
    <div style={{marginTop:'10px',background:'#fff',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'12px'}}>
      {/* Real gap found live-testing: this confirm-and-pay step never
          showed a price anywhere, even though one was already quoted and
          on file - a patient was asked to "Confirm & activate" blind.
          Ward class is a real price lever (private can run 2-3x general),
          so the number here updates live as it's picked, before
          confirming - not revealed only after. */}
      {inquiry.quoted_premium_hkd_by_ward
        ? <div style={{fontSize:'16px',fontWeight:700,color:C.navy,marginBottom:'10px'}}>{isEn?'Estimated':'預計'} HK${inquiry.quoted_premium_hkd_by_ward[wardClass||'general']}/mo</div>
        : inquiry.quoted_premium_hkd!=null&&<div style={{fontSize:'16px',fontWeight:700,color:C.navy,marginBottom:'10px'}}>{isEn?'Estimated':'預計'} HK${inquiry.quoted_premium_hkd}/mo</div>}
      <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
        <select value={wardClass} onChange={e=>setWardClass(e.target.value)} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'12px'}}>
          <option value="">{isEn?'Ward class (General)':'病房等級(普通)'}</option>
          <option value="general">{isEn?'General ward':'普通病房'}</option>
          <option value="semi_private">{isEn?'Semi-private':'半私家'}</option>
          <option value="private">{isEn?'Private':'私家'}</option>
        </select>
        <select value={paymentFrequency} onChange={e=>setPaymentFrequency(e.target.value)} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px',fontSize:'12px'}}>
          <option value="monthly">{isEn?'Pay monthly':'每月繳付'}</option>
          <option value="annual">{isEn?'Pay annually':'每年繳付'}</option>
        </select>
      </div>
      {declarationAck
        ? <div style={{fontSize:'11px',color:__theme.accent,fontWeight:600,marginBottom:'10px'}}>✓ {isEn?'Health declaration & terms reviewed and accepted.':'已審閱並接受健康聲明及條款。'}</div>
        : <Btn style={{width:'100%',marginBottom:'10px',fontSize:'12px'}} onClick={()=>setTermsModalOpen(true)}>{isEn?'Review & accept health declaration':'審閱並接受健康聲明'}</Btn>}
      <TermsAgreementModal open={termsModalOpen} onClose={()=>setTermsModalOpen(false)} isEn={isEn}
        planName={inquiry.insurance_plans?.plan_name} companyName={inquiry.insurance_plans?.company_name}
        declaredConditions={inquiry.declared_conditions||[]}
        waitingPeriodDays={inquiry.insurance_plans?.waiting_period_days} preExistingConditionPolicy={inquiry.insurance_plans?.pre_existing_condition_policy}
        additionalTerms={inquiry.insurance_plans?.additional_terms}
        onAccept={()=>{setDeclarationAck(true);setTermsModalOpen(false)}}/>
      {error&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{error}</div>}
      <div style={{display:'flex',gap:'8px'}}>
        <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setOpen(false)}>{isEn?'Cancel':'取消'}</Btn>
        <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={purchasing||!declarationAck} onClick={handlePurchase}>{purchasing?(isEn?'Confirming…':'確認中…'):(isEn?'Confirm & checkout':'確認並結賬')}</Btn>
      </div>
    </div>
  )
}

function MyInquiriesTab({ isEn, patient={}, onViewPlan, initialExpandedId=null, onConsumeDeepLink }) {
  const __theme = useContext(ThemeContext)
  const [inquiries,setInquiries]=useState([])
  const [loading,setLoading]=useState(true)
  const [expandedId,setExpandedId]=useState(null)
  const [switching,setSwitching]=useState(null)
  const [showAllInquiries,setShowAllInquiries]=useState(false)
  // Kept separate from the initialExpandedId prop, which the parent
  // clears (via onConsumeDeepLink) right after this fires - the ring
  // highlight below needs to survive that, not vanish the instant the
  // deep link is consumed.
  const [justLinkedId,setJustLinkedId]=useState(null)

  // Arriving here via the home screen's "message about your application"
  // tap (or an unread badge) - jump straight to that inquiry's card.
  // Real gap found live-testing: this used to force showAllInquiries
  // open, which dumped every past declaration for every plan into view
  // at once - with "a lot of inquiries for the same plan" all showing
  // the same plan/company header, there was no way to tell which one the
  // link actually meant. Fixed at the declutter list itself (see
  // visibleInquiries above) to add only this one inquiry as an
  // exception, never the whole hidden set - so this effect now only
  // needs to expand it and scroll it into view, not blow open the list.
  useEffect(() => {
    if (!initialExpandedId || loading) return
    if (!inquiries.find(i=>i.id===initialExpandedId)) return
    setExpandedId(initialExpandedId)
    setJustLinkedId(initialExpandedId)
    onConsumeDeepLink && onConsumeDeepLink()
    setTimeout(() => {
      document.querySelector(`[data-inquiry-id="${initialExpandedId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 50)
  }, [initialExpandedId, loading, inquiries])

  async function load() {
    if (!patient?.id) { setLoading(false); return }
    const { data } = await supabase.from('plan_inquiries')
      .select('*, insurance_plans(plan_name, company_name, waiting_period_days, pre_existing_condition_policy, additional_terms), agents:claimed_by_agent_id(full_name)')
      .eq('patient_id', patient.id).neq('status', 'withdrawn').order('created_at',{ascending:false})
    setInquiries(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [patient?.id])

  async function handleRequestSwitch(i) {
    if (patient?.pending_deletion_at) return
    setSwitching(i.id)
    await supabase.from('plan_inquiries').update({
      claimed_by_agent_id: null, claimed_at: null, switch_requested_at: new Date().toISOString(),
    }).eq('id', i.id)
    setSwitching(null)
    load()
  }

  // A patient's own request, not resolved by an agent/insurer - clears
  // claimed_by_agent_id/response_due_at too, so it drops off that
  // agent's claimed-inquiries list immediately rather than sitting
  // there as a lead nobody's actually working any more. Soft status
  // (not deleted) so there's still a real record if an agent already
  // spent time on it; withdrawn ones are excluded from load() below so
  // they don't clutter the patient's own list once gone.
  const [withdrawingId,setWithdrawingId]=useState(null)
  async function handleWithdrawInquiry(i) {
    if (patient?.pending_deletion_at) return
    setWithdrawingId(i.id)
    await supabase.from('plan_inquiries').update({
      status: 'withdrawn', claimed_by_agent_id: null, claimed_at: null, response_due_at: null,
    }).eq('id', i.id)
    setWithdrawingId(null)
    load()
  }

  // Real gap found live-testing: re-declaring against the same plan
  // several times left every past attempt stacked in this list forever,
  // with no simple, predictable rule for which one was "the" result for
  // that plan. match_plan_suitability.js now blocks the duplicate at the
  // source instead (amends the one open, non-converted inquiry in place
  // rather than inserting a new row every time) - a pending underwriter
  // case can no longer get silently buried by a newer declaration the
  // way it could before, because there's only ever one open row per
  // plan to begin with. That means the declutter rule here can go back
  // to the simple, obviously-correct one: inquiries already arrive
  // newest-first, so the first one seen per plan_id IS the newest -
  // always the latest quote result, in real chronological order.
  const shownIdPerPlan = new Map()
  for (const i of inquiries) {
    if (!shownIdPerPlan.has(i.plan_id)) shownIdPerPlan.set(i.plan_id, i.id)
  }
  // Real gap found live-testing: the message-board deep link forced
  // showAllInquiries open to guarantee the targeted inquiry was in the
  // list - but that dumped every past declaration for every plan at
  // once, so "a lot of inquiries for the same plan" with identical
  // headers made it impossible to tell which one the link actually
  // meant. The fix is narrower: add ONLY the specific deep-linked
  // inquiry as an exception to the declutter, never the whole hidden set.
  // Real gap: an inquiry whose health declaration had already expired
  // (declaration_expires_at, 30 days - match_plan_suitability.js) still
  // counted as "the one to show" for its plan under the per-plan declutter
  // above, so an old, no-longer-actionable card could sit in the default
  // view indefinitely - part of why the tab felt crowded. A pending case
  // or the deep-linked target always stays visible regardless.
  const isExpired = i => i.declaration_expires_at && new Date(i.declaration_expires_at) < new Date() && i.underwriter_status !== 'pending' && i.status !== 'converted'
  const visibleInquiries = showAllInquiries ? inquiries : inquiries.filter(i => (shownIdPerPlan.get(i.plan_id) === i.id && !isExpired(i)) || i.id === initialExpandedId)
  const hiddenCount = inquiries.length - visibleInquiries.length

  return (
    <div style={{padding:'16px'}}>
      {loading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'Loading...':'載入中...'}</div>}
      {!loading&&inquiries.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No plan inquiries yet - ask about a plan from Compare plans.':'暫無計劃查詢 - 請於「比較計劃」查詢。'}</div>}
      <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
        {visibleInquiries.map(i=>{
          // A patient's real return path to a flagged/pending 'auto'
          // inquiry (aq2-14) - suitabilityResults in Compare Plans is
          // session-only, so this is the only place a case that got
          // decided after the patient closed the app can be found again.
          const isAuto = i.mode === 'auto'
          const isPurchased = i.status === 'converted'
          const isDeclined = i.suitability_verdict === 'declined'
          const isPending = i.underwriter_status === 'pending'
          const isApprovedToBuy = !isDeclined && !isPending
          return (
          <Card key={i.id} data-inquiry-id={i.id} onClick={()=>setExpandedId(expandedId===i.id?null:i.id)} style={i.id===justLinkedId?{boxShadow:`0 0 0 2px ${__theme.accent}`}:undefined}>
            <div style={{padding:'14px 16px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
                <div>
                  <div style={{fontSize:'14px',fontWeight:500}}>{i.insurance_plans?.plan_name}</div>
                  <div style={{fontSize:'12px',color:C.textSub}}>{i.insurance_plans?.company_name}</div>
                  {/* Real gap found live-testing: several inquiries for
                      the same plan render with an identical header - with
                      more than one visible at once there was no way to
                      tell them apart. A submission date makes each one
                      distinguishable at a glance. */}
                  <div style={{fontSize:'10px',color:C.textMuted,marginTop:'2px'}}>{new Date(i.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>
                  {i.declaration_expires_at&&<div style={{fontSize:'10px',color:isExpired(i)?C.red:C.textMuted,marginTop:'1px'}}>{isExpired(i)?(isEn?'Declaration expired ':'申報已過期 '):(isEn?'Declaration valid until ':'申報有效期至 ')}{new Date(i.declaration_expires_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</div>}
                </div>
                {isAuto
                  ? <div style={{textAlign:'right',flexShrink:0}}>
                      <span style={{fontSize:'11px',fontWeight:500,padding:'4px 10px',borderRadius:'20px',whiteSpace:'nowrap',background:isPurchased?__theme.accentLight:isDeclined?C.redLight:isPending?C.amberLight:__theme.accentLight,color:isPurchased?__theme.accent:isDeclined?C.red:isPending?C.amber:__theme.accent}}>
                        {isPurchased?(isEn?'✓ Purchased':'✓ 已購買'):isDeclined?(isEn?'✕ Declined':'✕ 已拒絕'):isPending?(isEn?'⚠ Pending approval':'⚠ 待批核'):(isEn?'✓ Approved':'✓ 已批核')}
                      </span>
                      {/* Real gap found live-testing: a clean/approved case
                          never showed its price anywhere on this card - only
                          buried in the expanded summary sentence - so a
                          patient deciding whether to tap in and buy had no
                          price to go on. */}
                      {!isDeclined&&i.quoted_premium_hkd!=null&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>HK${i.quoted_premium_hkd}/mo</div>}
                    </div>
                  : (i.agents?.full_name
                    ? <span style={{fontSize:'11px',background:__theme.accentLight,color:__theme.accent,padding:'4px 10px',borderRadius:'20px',fontWeight:500}}>{isEn?'Agent':'代理'}: {i.agents.full_name}</span>
                    : <span style={{fontSize:'11px',background:C.amberLight,color:C.amber,padding:'4px 10px',borderRadius:'20px',fontWeight:500}}>{isEn?'Waiting for an agent':'等待代理'}</span>)}
              </div>
              {expandedId===i.id&&<div onClick={e=>e.stopPropagation()}>
                {isAuto ? (
                  <>
                    <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,marginTop:'10px'}}>{i.suitability_summary}</div>
                    {isPending&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'6px'}}>{isEn?'An underwriter usually decides within 2-3 business days - check back here any time.':'核保員一般於2-3個工作天內作出決定 - 可隨時回來查看。'}</div>}
                    {/* Real gap found live-testing: an underwriter's "Request
                        report" was a one-way field with no patient-facing
                        surface at all - a patient asked for more detail
                        just saw "Pending". A static banner fixed visibility
                        but not the actual ask: "it should be a bubble for
                        chat, or a way to select/send medical history or
                        upload a document." It's now the same real
                        inquiry_messages thread + upload PatientInquiryThread
                        already gives an agent-mode inquiry (decide.js seeds
                        the underwriter's request into this same thread) -
                        an uploaded file is only ever on file, never
                        auto-validated, same as any document an underwriter
                        reviews themselves in a real application. */}
                    {isPending&&i.requested_report_note&&<div style={{marginTop:'8px'}}>
                      <div style={{fontWeight:600,fontSize:'12px',color:C.text}}>{isEn?'Your underwriter has asked for more detail':'核保員要求更多資料'}</div>
                      <PatientInquiryThread inquiry={i} patientName={patient.full_name} patientId={patient.id} isReadOnly={!!patient?.pending_deletion_at}/>
                    </div>}
                    {isDeclined&&i.underwriter_decision_reason&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'6px'}}>{i.underwriter_decision_reason}</div>}
                    {isDeclined&&<AlternativePlansPanel isEn={isEn} inquiryId={i.id} onViewPlan={onViewPlan}/>}
                    {isApprovedToBuy&&!isPurchased&&<AutoInquiryPurchasePanel isEn={isEn} inquiry={i} patient={patient} onPurchased={load}/>}
                  </>
                ) : (i.agents?.full_name
                  ? <>
                    <PatientInquiryThread inquiry={i} patientName={patient.full_name} patientId={patient.id} isReadOnly={!!patient?.pending_deletion_at}/>
                    <div onClick={()=>handleRequestSwitch(i)} style={{fontSize:'12px',color:C.textMuted,textAlign:'center',cursor:'pointer',marginTop:'10px'}}>{switching===i.id?(isEn?'Requesting...':'請求中...'):(isEn?'Request a different agent':'請求更換代理')}</div>
                  </>
                  : <div style={{fontSize:'12px',color:C.textMuted,marginTop:'10px'}}>{isEn?'An agent will claim this inquiry and reach out shortly.':'代理將認領此查詢並盡快聯繫您。'}</div>)}
                {!isPurchased&&<div onClick={()=>handleWithdrawInquiry(i)} style={{fontSize:'12px',color:C.red,textAlign:'center',cursor:'pointer',marginTop:'10px'}}>{withdrawingId===i.id?(isEn?'Withdrawing...':'撤回中...'):(isEn?'Withdraw this inquiry':'撤回此查詢')}</div>}
              </div>}
            </div>
          </Card>
        )})}
        {!showAllInquiries&&hiddenCount>0&&<div onClick={()=>setShowAllInquiries(true)} style={{textAlign:'center',fontSize:'12px',color:C.textMuted,cursor:'pointer',padding:'8px',textDecoration:'underline'}}>{isEn?`Show ${hiddenCount} earlier inquir${hiddenCount===1?'y':'ies'}`:`顯示${hiddenCount}個較早的查詢`}</div>}
        {showAllInquiries&&hiddenCount>0&&<div onClick={()=>setShowAllInquiries(false)} style={{textAlign:'center',fontSize:'12px',color:C.textMuted,cursor:'pointer',padding:'8px',textDecoration:'underline'}}>{isEn?'Hide earlier inquiries':'隱藏較早的查詢'}</div>}
      </div>
    </div>
  )
}

// ── DOCUMENT PREP TAB ────────────────────────────────────────────────────────
// Real gap: a patient facing an insurer's pre-authorization or application
// form (GOP request, a specific claim, whatever) had no way to assemble the
// right documents in one place before sending them off manually. This isn't
// claims adjudication or a live insurer connection - no API exists for
// either yet - it's a checklist: name what's needed, attach what's already
// on file or upload what isn't, see what's still missing. Works standalone
// today; if/when a real insurer or partner connection exists later, this is
// the exact shape that would feed it.
const DOC_PREP_PRESETS = [
  'Policy ID / membership card', 'Referral letter', 'Diagnosis / medical report',
  'Lab result', 'Receipt / invoice', 'Prescription',
  'NIPT / T21 screening report', '20-week structural ultrasound', 'OGTT glucose result',
  'GBS swab result', 'Antenatal history card',
]
function DocumentPrepTab({ isEn, patient={}, records=[] }) {
  const [bundles,setBundles]=useState([])
  const [loading,setLoading]=useState(true)
  const [creating,setCreating]=useState(false)
  const [openBundleId,setOpenBundleId]=useState(null)

  async function loadBundles() {
    if (!patient?.id) { setLoading(false); return }
    setLoading(true)
    const { data } = await supabase.from('document_prep_bundles').select('*').eq('patient_id', patient.id).order('created_at',{ascending:false})
    setBundles(data||[])
    setLoading(false)
  }
  useEffect(() => { loadBundles() }, [patient?.id])

  const openBundle = bundles.find(b=>b.id===openBundleId) || null

  function completeness(b) {
    const items = b.items||[]
    if (items.length===0) return { done:0, total:0 }
    return { done: items.filter(i=>i.attachment_id).length, total: items.length }
  }

  async function updateBundleItems(bundleId, newItems) {
    if (patient?.pending_deletion_at) return
    const allReady = newItems.length>0 && newItems.every(i=>i.attachment_id)
    const { data } = await supabase.from('document_prep_bundles')
      .update({ items: newItems, status: allReady?'ready':'in_progress', updated_at: new Date().toISOString() })
      .eq('id', bundleId).select().maybeSingle()
    if (data) setBundles(prev => prev.map(b=>b.id===bundleId?data:b))
  }
  async function deleteBundle(bundleId) {
    if (patient?.pending_deletion_at) return
    await supabase.from('document_prep_bundles').delete().eq('id', bundleId)
    setBundles(prev => prev.filter(b=>b.id!==bundleId))
  }

  if (openBundle) return <DocumentPrepBundleDetail isEn={isEn} patient={patient} records={records} bundle={openBundle} onBack={()=>setOpenBundleId(null)} onItemsChange={newItems=>updateBundleItems(openBundle.id, newItems)}/>

  return (
    <div>
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.navy,lineHeight:1.6}}>
        ◈ {isEn
          ? "Build a checklist of what an insurer needs (a pre-authorization, an application, anything else), then attach what you already have on file or upload what's missing."
          : '為保險公司所需的文件建立清單(預先授權、申請或其他),然後附上已存檔的文件或上傳缺少的文件。'}
      </div>

      <SecLabel>{isEn?'Document bundles':'文件組合'}</SecLabel>
      {loading&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'16px'}}>{isEn?'Loading…':'載入中…'}</div>}
      {!loading&&bundles.length===0&&!creating&&<div style={{margin:'0 16px',textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'20px 0'}}>{isEn?'No document bundles yet.':'暫無文件組合。'}</div>}
      {!loading&&bundles.map(b=>{
        const { done, total } = completeness(b)
        return (
          <Card key={b.id} style={{padding:'14px 16px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div style={{flex:1,cursor:'pointer'}} onClick={()=>setOpenBundleId(b.id)}>
                <div style={{fontSize:'13px',fontWeight:600}}>{b.title}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{b.insurer_name||(isEn?'No insurer named':'未指定保險公司')}</div>
              </div>
              <Badge text={b.status==='ready'?(isEn?'Ready':'已就緒'):`${done}/${total}`} type={b.status==='ready'?'ok':'due'}/>
              <span onClick={()=>deleteBundle(b.id)} style={{marginLeft:'10px',fontSize:'13px',color:C.textMuted,cursor:'pointer'}}>✕</span>
            </div>
          </Card>
        )
      })}

      {!creating
        ? <div style={{padding:'0 16px 20px'}}><Btn style={{width:'100%'}} disabled={!!patient?.pending_deletion_at} onClick={()=>setCreating(true)}>+ {isEn?'New document bundle':'新增文件組合'}</Btn></div>
        : <NewDocumentBundleForm isEn={isEn} patient={patient} onCancel={()=>setCreating(false)} onCreated={b=>{setCreating(false);setBundles(prev=>[b,...prev]);setOpenBundleId(b.id)}}/>}
    </div>
  )
}

function NewDocumentBundleForm({ isEn, patient, onCancel, onCreated }) {
  const __theme = useContext(ThemeContext)
  const [title,setTitle]=useState('')
  const [insurerName,setInsurerName]=useState('')
  const [selectedPresets,setSelectedPresets]=useState(new Set())
  const [customItem,setCustomItem]=useState('')
  const [customItems,setCustomItems]=useState([])
  const [sourceFormFile,setSourceFormFile]=useState(null)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)
  const [suggesting,setSuggesting]=useState(false)
  const [suggestError,setSuggestError]=useState(null)

  function togglePreset(label) {
    setSelectedPresets(prev => { const next = new Set(prev); next.has(label)?next.delete(label):next.add(label); return next })
  }
  function addCustom() {
    const v = customItem.trim()
    if (!v || customItems.includes(v)) return
    setCustomItems(prev => [...prev, v])
    setCustomItem('')
  }

  // Real request: the patient already uploads the insurer's own form here
  // (sourceFormFile) - have Claude read it and propose what it actually
  // asks for, same propose-don't-auto-apply pattern as parse_plan_
  // document.js and parse_medication_label.js. Proposed items just land
  // in customItems (editable/removable like anything typed by hand) -
  // nothing is created until the patient taps Create.
  async function suggestItemsFromForm() {
    if (!sourceFormFile) return
    setSuggesting(true); setSuggestError(null)
    try {
      const isPdf = sourceFormFile.type === 'application/pdf'
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(sourceFormFile)
      })
      const res = await fetch('/api/patient/suggest_doc_prep_items', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ fileBase64: base64, mediaType: sourceFormFile.type, isPdf, patientId: patient.id }),
      })
      const data = await res.json()
      if (!res.ok) { setSuggestError(data.error || (isEn?'Could not read this document.':'無法讀取此文件。')); setSuggesting(false); return }
      const newOnes = (data.items||[]).filter(label => !selectedPresets.has(label) && !customItems.includes(label))
      setCustomItems(prev => [...prev, ...newOnes])
      if (newOnes.length===0) setSuggestError(isEn?"Didn't find anything new to add - check the preset chips above or add items manually.":'沒有找到新項目 - 請查看上方預設選項或自行新增。')
    } catch {
      setSuggestError(isEn?'Could not reach the server - try again.':'無法連接伺服器,請重試。')
    }
    setSuggesting(false)
  }

  async function handleCreate() {
    const labels = [...selectedPresets, ...customItems]
    if (!title.trim() || labels.length===0 || !patient?.id || patient?.pending_deletion_at) return
    setSaving(true); setError(null)
    // The insurer's own form/instructions, kept as a reference alongside
    // the checklist it's for - not parsed, just attached so the patient
    // (or whoever eventually submits this) can check the bundle against
    // what the form actually asks for.
    let sourceFormAttachmentId = null
    if (sourceFormFile) {
      const path = `${patient.medsa_id || patient.id}/docprep-form-${Date.now()}-${sourceFormFile.name}`
      const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, sourceFormFile)
      if (upErr) { setError(upErr.message); setSaving(false); return }
      const { data: formAtt, error: attErr } = await supabase.from('medical_record_attachments').insert({
        patient_id: patient.id, category: 'claim_document', file_url: path, file_name: sourceFormFile.name, verification_status: 'unverified',
      }).select().maybeSingle()
      if (attErr) { setError(attErr.message); setSaving(false); return }
      sourceFormAttachmentId = formAtt?.id || null
    }
    const items = labels.map(label => ({ label, attachment_id: null }))
    const { data, error: insErr } = await supabase.from('document_prep_bundles').insert({
      patient_id: patient.id, title: title.trim(), insurer_name: insurerName.trim()||null, items,
      source_form_attachment_id: sourceFormAttachmentId,
    }).select().maybeSingle()
    if (insErr) { setError(insErr.message); setSaving(false); return }
    onCreated(data)
  }

  return (
    <Card style={{margin:'0 16px 20px',padding:'16px'}}>
      <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'4px'}}>{isEn?'What is this for?':'此組合用途'}</div>
      <input value={title} onChange={e=>setTitle(e.target.value)} placeholder={isEn?'e.g. AIA pre-authorization request':'例如:AIA預先授權申請'} style={{width:'100%',border:`1px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'10px'}}/>
      <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'4px'}}>{isEn?'Insurer (optional)':'保險公司(可選)'}</div>
      <input value={insurerName} onChange={e=>setInsurerName(e.target.value)} placeholder={isEn?'e.g. AIA':'例如:AIA'} style={{width:'100%',border:`1px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'14px'}}/>

      <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'4px'}}>{isEn?"The insurer's form or instructions (optional)":'保險公司表格或指示(可選)'}</div>
      <label style={{display:'block'}}>
        <div style={{textAlign:'left',border:`1px dashed ${C.border}`,borderRadius:'8px',padding:'10px 12px',cursor:'pointer',fontSize:'12px',color:sourceFormFile?C.text:C.textMuted,marginBottom:'14px'}}>
          {sourceFormFile ? `📄 ${sourceFormFile.name}` : (isEn?'+ Attach the form/letter you received, if any':'+ 附上收到的表格或信件(如有)')}
        </div>
        <input type="file" style={{display:'none'}} onChange={e=>{const f=e.target.files?.[0]; if(f) {setSourceFormFile(f); setSuggestError(null)}}}/>
      </label>
      {sourceFormFile&&<div onClick={suggesting?undefined:suggestItemsFromForm} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:suggesting?'wait':'pointer',marginTop:'-8px',marginBottom:'14px'}}>{suggesting?(isEn?'Reading form…':'讀取表格中…'):(isEn?'✨ Suggest items from this form':'✨ 從此表格建議項目')}</div>}
      {suggestError&&<div style={{fontSize:'11px',color:C.red,marginTop:'-8px',marginBottom:'14px'}}>{suggestError}</div>}

      <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'What documents are needed?':'需要哪些文件?'}</div>
      <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
        {DOC_PREP_PRESETS.map(label=>(
          <div key={label} onClick={()=>togglePreset(label)} style={{padding:'6px 10px',borderRadius:'16px',fontSize:'11px',cursor:'pointer',background:selectedPresets.has(label)?__theme.accent:C.beige,color:selectedPresets.has(label)?'#fff':C.textSub}}>{label}</div>
        ))}
      </div>
      {customItems.length>0&&<div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
        {customItems.map(label=>(
          <div key={label} style={{padding:'6px 10px',borderRadius:'16px',fontSize:'11px',background:C.navy,color:'#fff',display:'flex',alignItems:'center',gap:'6px'}}>
            {label}<span onClick={()=>setCustomItems(prev=>prev.filter(l=>l!==label))} style={{cursor:'pointer',fontWeight:700}}>×</span>
          </div>
        ))}
      </div>}
      <div style={{display:'flex',gap:'6px',marginBottom:'14px'}}>
        <input value={customItem} onChange={e=>setCustomItem(e.target.value)} onKeyDown={e=>e.key==='Enter'&&(e.preventDefault(),addCustom())} placeholder={isEn?'Other document (type your own)':'其他文件(自行輸入)'} style={{flex:1,border:`1px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12px',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        <button onClick={addCustom} disabled={!customItem.trim()} style={{padding:'0 14px',background:C.beige,border:'none',borderRadius:'8px',fontSize:'12px',cursor:'pointer'}}>+ {isEn?'Add':'新增'}</button>
      </div>

      {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'8px'}}>{error}</div>}
      <div style={{display:'flex',gap:'8px'}}>
        <Btn style={{flex:1}} onClick={onCancel}>{isEn?'Cancel':'取消'}</Btn>
        <Btn variant="primary" style={{flex:1}} disabled={saving||!title.trim()||(selectedPresets.size===0&&customItems.length===0)} onClick={handleCreate}>{saving?(isEn?'Creating…':'建立中…'):(isEn?'Create':'建立')}</Btn>
      </div>
    </Card>
  )
}

function DocumentPrepBundleDetail({ isEn, patient, records=[], bundle, onBack, onItemsChange }) {
  const [attachments,setAttachments]=useState([])
  const [pickerForIdx,setPickerForIdx]=useState(null)
  const [visitPickerForIdx,setVisitPickerForIdx]=useState(null)
  const [uploading,setUploading]=useState(false)
  const [attachingVisit,setAttachingVisit]=useState(false)
  const [exporting,setExporting]=useState(false)

  // Same real-visit filter ClaimsTab uses ("visits with real receipt/
  // diagnosis data") - a visit already on file at a Medsa-connected
  // clinic, so there's a real record/receipt to turn into an attachment
  // instead of asking the patient to photograph or re-type it.
  const visitsWithData = records.filter(r => r.total_fee!=null || r.diagnosis)

  async function loadAttachments() {
    if (!patient?.id) return
    const { data } = await supabase.from('medical_record_attachments')
      .select('id, category, file_name, uploaded_at').eq('patient_id', patient.id).order('uploaded_at',{ascending:false})
    setAttachments(data||[])
  }
  useEffect(() => { loadAttachments() }, [patient?.id])

  // Real gap this closes: the only way to attach something here was a
  // manual upload or picking a previously-uploaded file - a visit already
  // captured by a Medsa-connected clinic (real diagnosis/ICD-10/itemized
  // bill, same data ClaimsTab submits a claim from) had no path into a
  // bundle at all, forcing the patient to screenshot/retype their own
  // clinic's own record. Generates a one-page record/receipt PDF straight
  // from that real data (same drawPdfRecordCard used by every other
  // export on this screen) and stores it as a normal attachment, so it
  // flows through the existing merge-export below unchanged. Marked
  // verified (not 'unverified', unlike every upload path here) since
  // Medsa generated it directly from its own first-party record, not a
  // patient-provided photo/file.
  async function attachVisitRecord(idx, visit) {
    if (attachingVisit || patient?.pending_deletion_at) return
    setAttachingVisit(true)
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const NAVY = [26,42,74]
    const institutionName = visit.institutions?.name || (isEn?'Medsa-connected clinic':'Medsa聯網診所')
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''}`
    drawPdfHeader(doc, pageWidth, subtitle, NAVY)
    drawPdfRecordCard(doc, 40, pageWidth, pageHeight, {
      title: isEn?'Clinic visit record':'診所就診記錄', subtitle, accentColor: NAVY,
      dateInstitution: `${visit.date_of_record||''} · ${institutionName}`,
      details: [
        [isEn?'Diagnosis':'診斷', visit.diagnosis || '—'],
        [isEn?'ICD-10 code':'ICD-10代碼', visit.icd10_code || '—'],
        [isEn?'Doctor':'醫生', visit.doctor_name || '—'],
        [isEn?'Total billed':'總收費', visit.total_fee!=null ? `HK$${visit.total_fee}` : '—'],
      ],
    })
    drawPdfFooter(doc, pageWidth, pageHeight)

    const blob = doc.output('blob')
    const fileName = `Visit-record-${visit.date_of_record||'unknown'}.pdf`
    const path = `${patient.medsa_id || patient.id}/docprep-visit-${visit.id}-${Date.now()}.pdf`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, blob)
    if (upErr) { setAttachingVisit(false); return }
    const { data: newAtt } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'claim_document', file_url: path, file_name: fileName,
      verification_status: 'verified',
    }).select().maybeSingle()
    setAttachingVisit(false)
    setVisitPickerForIdx(null)
    if (newAtt) { await loadAttachments(); setItemAttachment(idx, newAtt.id) }
  }

  function setItemAttachment(idx, attachmentId) {
    const next = (bundle.items||[]).map((it,i)=> i===idx ? { ...it, attachment_id: attachmentId } : it)
    onItemsChange(next)
    setPickerForIdx(null)
  }

  async function uploadForItem(idx, file) {
    if (!file || !patient?.id || patient?.pending_deletion_at) return
    setUploading(true)
    const path = `${patient.medsa_id || patient.id}/docprep-${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (upErr) { setUploading(false); return }
    const { data: newAtt } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'claim_document', file_url: path, file_name: file.name, verification_status: 'unverified',
    }).select().maybeSingle()
    setUploading(false)
    if (newAtt) { await loadAttachments(); setItemAttachment(idx, newAtt.id) }
  }

  async function viewAttachment(attachmentId) {
    const att = attachments.find(a=>a.id===attachmentId)
    if (!att) return
    const { data: full } = await supabase.from('medical_record_attachments').select('file_url').eq('id', attachmentId).maybeSingle()
    if (!full?.file_url) return
    const { data } = await supabase.storage.from('patient-uploaded-records').createSignedUrl(full.file_url, 300)
    if (data?.signedUrl) window.open(data.signedUrl, '_blank')
  }

  // Real request: you don't want a checklist pointing at Records, you
  // want the actual attached files combined into one PDF, ready to send -
  // same idea as a GP's referral pack. Builds a cover sheet with jsPDF
  // (same look as every other export here), then uses pdf-lib to glue
  // on each attached file: a real PDF has its pages copied in directly,
  // an image becomes its own page. Available any time, not gated to
  // "Ready" - whatever's attached goes in, and the cover sheet lists
  // what's still missing so the export itself says what's incomplete
  // rather than silently pretending it's everything.
  async function downloadBundleExport() {
    setExporting(true)
    const NAVY = [26,42,74]
    const [{ jsPDF }, { PDFDocument }] = await Promise.all([import('jspdf'), import('pdf-lib')])
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Document Bundle`
    drawPdfHeader(doc, pageWidth, subtitle, NAVY)
    let y = 40
    const missing = items.filter(it=>!it.attachment_id)
    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: bundle.title, subtitle, accentColor: NAVY,
      dateInstitution: bundle.insurer_name ? `For ${bundle.insurer_name}` : 'No insurer named',
      details: items.map(it => [it.label, it.attachment_id ? (attachments.find(a=>a.id===it.attachment_id)?.file_name || 'Attached') : 'MISSING - not yet attached, not included below']),
    })
    if (missing.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Still missing', subtitle, accentColor: NAVY,
      dateInstitution: 'This export only includes what was attached when it was generated',
      details: missing.map(it => [it.label, 'Not attached yet']),
    })
    drawPdfFooter(doc, pageWidth, pageHeight)

    const merged = await PDFDocument.load(doc.output('arraybuffer'))
    const skipped = []
    for (const it of items) {
      if (!it.attachment_id) continue
      const att = attachments.find(a=>a.id===it.attachment_id)
      const { data: full } = await supabase.from('medical_record_attachments').select('file_url').eq('id', it.attachment_id).maybeSingle()
      if (!full?.file_url) { skipped.push(it.label); continue }
      const { data: signed } = await supabase.storage.from('patient-uploaded-records').createSignedUrl(full.file_url, 300)
      if (!signed?.signedUrl) { skipped.push(it.label); continue }
      try {
        const bytes = await (await fetch(signed.signedUrl)).arrayBuffer()
        const ext = (att?.file_name||'').toLowerCase().split('.').pop()
        if (ext === 'pdf') {
          const src = await PDFDocument.load(bytes)
          const pages = await merged.copyPages(src, src.getPageIndices())
          pages.forEach(p => merged.addPage(p))
        } else if (['jpg','jpeg','png'].includes(ext)) {
          const img = ext === 'png' ? await merged.embedPng(bytes) : await merged.embedJpg(bytes)
          const page = merged.addPage([img.width, img.height])
          page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height })
        } else {
          skipped.push(it.label)
        }
      } catch {
        skipped.push(it.label)
      }
    }
    if (skipped.length>0) {
      alert(isEn
        ? `Combined everything else - couldn't include: ${skipped.join(', ')} (not a PDF or image). Open those separately in Medsa Records.`
        : `已合併其餘文件 - 無法合併:${skipped.join('、')}(非PDF或圖片格式)。請在醫療記錄中另行查看。`)
    }
    const mergedBytes = await merged.save()
    const blob = new Blob([mergedBytes], { type: 'application/pdf' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Document-Bundle-${bundle.title.replace(/[^a-z0-9]+/gi,'-')}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExporting(false)
  }

  const items = bundle.items||[]
  const done = items.filter(i=>i.attachment_id).length

  return (
    <div>
      <div style={{padding:'16px 16px 0'}}>
        <span onClick={onBack} style={{fontSize:'12px',color:C.textMuted,cursor:'pointer'}}>← {isEn?'Back':'返回'}</span>
      </div>
      <div style={{padding:'10px 16px 0'}}>
        <div style={{fontSize:'17px',fontWeight:700}}>{bundle.title}</div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'4px'}}>{bundle.insurer_name||(isEn?'No insurer named':'未指定保險公司')} · {done}/{items.length} {isEn?'attached':'已附上'}</div>
        {bundle.source_form_attachment_id&&<span onClick={()=>viewAttachment(bundle.source_form_attachment_id)} style={{fontSize:'12px',color:C.navy,cursor:'pointer'}}>📄 {isEn?"View the insurer's form you uploaded":'查看已上傳的保險公司表格'} →</span>}
        {done>0&&<div onClick={exporting?undefined:downloadBundleExport} style={{marginTop:'8px',fontSize:'12px',fontWeight:600,color:C.navy,cursor:exporting?'wait':'pointer',textDecoration:'underline'}}>{exporting?(isEn?'Combining…':'合併中…'):(isEn?`⬇ Export combined PDF${done<items.length?` (${done}/${items.length} attached)`:''}`:`⬇ 匯出合併PDF${done<items.length?`(已附上${done}/${items.length})`:''}`)}</div>}
      </div>

      {items.map((item,idx)=>(
        <Card key={idx} style={{margin:'10px 16px 0',padding:'12px 14px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:item.attachment_id||pickerForIdx===idx?'10px':0}}>
            <div style={{fontSize:'13px',fontWeight:500}}>{item.label}</div>
            {item.attachment_id
              ? <Badge text={isEn?'Attached':'已附上'} type="ok"/>
              : <Badge text={isEn?'Missing':'缺少'} type="due"/>}
          </div>
          {item.attachment_id && <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <span onClick={()=>viewAttachment(item.attachment_id)} style={{fontSize:'12px',color:C.navy,cursor:'pointer'}}>📄 {attachments.find(a=>a.id===item.attachment_id)?.file_name||(isEn?'View file':'查看文件')}</span>
            <span onClick={()=>setItemAttachment(idx,null)} style={{fontSize:'11px',color:C.textMuted,cursor:'pointer'}}>{isEn?'Remove':'移除'}</span>
          </div>}
          {!item.attachment_id && pickerForIdx!==idx && visitPickerForIdx!==idx && <div style={{display:'flex',gap:'8px'}}>
            {visitsWithData.length>0&&<Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setVisitPickerForIdx(idx)}>{isEn?'Use a visit record':'使用就診記錄'}</Btn>}
            <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>setPickerForIdx(idx)}>{isEn?'Choose existing':'選擇已有文件'}</Btn>
            <label style={{flex:1}}>
              <div style={{textAlign:'center',border:`1px dashed ${C.border}`,borderRadius:'10px',padding:'9px',cursor:uploading?'default':'pointer',fontSize:'12px',fontWeight:500,opacity:uploading?0.6:1}}>{uploading?(isEn?'Uploading…':'上傳中…'):(isEn?'+ Upload':'+ 上傳')}</div>
              <input type="file" style={{display:'none'}} disabled={uploading} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) uploadForItem(idx,f)}}/>
            </label>
          </div>}
          {visitPickerForIdx===idx && <div style={{marginTop:'6px'}}>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'Generates a real record from this visit - no upload needed.':'從此就診記錄直接生成真實文件 - 無需上傳。'}</div>
            {visitsWithData.map(v=>(
              <div key={v.id} onClick={()=>attachVisitRecord(idx,v)} style={{padding:'8px 0',borderBottom:`0.5px solid ${C.border}`,cursor:attachingVisit?'wait':'pointer',fontSize:'12px'}}>
                {v.date_of_record||''} · {v.institutions?.name||(isEn?'Clinic':'診所')}{v.diagnosis?` - ${v.diagnosis}`:''}
              </div>
            ))}
            <span onClick={()=>!attachingVisit&&setVisitPickerForIdx(null)} style={{fontSize:'11px',color:C.textMuted,cursor:'pointer',display:'block',marginTop:'6px'}}>{attachingVisit?(isEn?'Generating…':'生成中…'):(isEn?'Cancel':'取消')}</span>
          </div>}
          {pickerForIdx===idx && <div style={{marginTop:'6px'}}>
            {attachments.length===0
              ? <div style={{fontSize:'12px',color:C.textMuted,fontStyle:'italic'}}>{isEn?'No files on file yet - upload one instead.':'暫無已存檔文件 - 請改為上傳。'}</div>
              : attachments.map(a=>(
                <div key={a.id} onClick={()=>setItemAttachment(idx,a.id)} style={{padding:'8px 0',borderBottom:`0.5px solid ${C.border}`,cursor:'pointer',fontSize:'12px'}}>{a.file_name||a.category}</div>
              ))}
            <span onClick={()=>setPickerForIdx(null)} style={{fontSize:'11px',color:C.textMuted,cursor:'pointer',display:'block',marginTop:'6px'}}>{isEn?'Cancel':'取消'}</span>
          </div>}
        </Card>
      ))}

      <div style={{margin:'16px 16px 20px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.amber,lineHeight:1.6}}>
        ⚠ {isEn
          ? 'This organizes your own documents for you to send yourself - Medsa does not submit this to any insurer automatically yet.'
          : '此功能僅為您整理文件,供您自行發送 - Medsa目前尚未自動將文件提交予任何保險公司。'}
      </div>
    </div>
  )
}

// ── CLAIMS TAB ───────────────────────────────────────────────────────────────
// Two real submission paths:
// 1) A visit already on file at a Medsa-connected clinic - receipt and
//    diagnosis are already real structured data (medical_records), so
//    submitting is just picking the visit and confirming the amount.
// 2) An out-of-network receipt - genuinely nothing on file, so the
//    patient uploads it directly, right here, and can name the clinic
//    so it's checked against clinics Medsa already knows about (network
//    partners, TPA-registered clinics, HK-government-registered
//    clinics) - the same trust check the TPA portal itself runs, just
//    initiated from the patient's side instead of the clinic's.
function ClaimsTab({ isEn, claims=[], patient={}, records=[], activePolicy=null, heldPolicies=[] }) {
  const __theme = useContext(ThemeContext)
  const hasLiveClaims = claims.length > 0
  const [claimSearch,setClaimSearch]=useState('')
  const [claimPlanFilter,setClaimPlanFilter]=useState('')
  // Real gap this closes: with claims now syncing automatically from
  // every submission path (ClinicOps, TPA portal, patient upload), a
  // patient holding more than one policy had no way to find one claim,
  // or narrow the list down to just one plan, without scrolling past
  // everything else.
  const claimPlanOptions = [...new Map(claims.filter(c=>c.insurance_plans).map(c=>[c.plan_id, c.insurance_plans.plan_name])).entries()]
  const visibleClaims = claims.filter(c => {
    if (claimPlanFilter && c.plan_id !== claimPlanFilter) return false
    const q = claimSearch.trim().toLowerCase()
    if (!q) return true
    return [c.claim_ref, c.institutions?.name, c.insurance_plans?.plan_name, c.claim_type].filter(Boolean).some(s => s.toLowerCase().includes(q))
  })

  const [attachments,setAttachments]=useState([])
  const [uploadingReceipt,setUploadingReceipt]=useState(false)
  const [uploadError,setUploadError]=useState(null)

  // Every claim already on file for this patient, keyed by id, so a
  // visit already claimed under one plan can still show that plan's
  // name instead of just vanishing - and so submitting the SAME visit
  // again under a DIFFERENT plan (coordination of benefits between two
  // insurers) is a warned choice, not a silent duplicate.
  const [existingClaimsById,setExistingClaimsById]=useState({})
  useEffect(() => {
    const claimIds = [...new Set(records.map(r=>r.insurance_claim_id).filter(Boolean))]
    if (claimIds.length===0) { setExistingClaimsById({}); return }
    supabase.from('insurance_claims').select('id, plan_id, amount, insurer_covered_amount, insurance_plans(plan_name)').in('id', claimIds)
      .then(({data}) => setExistingClaimsById(Object.fromEntries((data||[]).map(c=>[c.id,c]))))
  }, [records])

  const [selectedVisitId,setSelectedVisitId]=useState('')
  const [visitPlanId,setVisitPlanId]=useState(activePolicy?.plan_id || '')
  const [visitAmount,setVisitAmount]=useState('')
  const [visitSubmitting,setVisitSubmitting]=useState(false)
  const [visitSubmitError,setVisitSubmitError]=useState(null)
  const [visitSubmitSuccess,setVisitSubmitSuccess]=useState(null)

  const [manualSelectedIds,setManualSelectedIds]=useState(new Set())
  // Real gap found live-testing: this list used to render every document
  // inline, always expanded - with several files on file (a receipt, an
  // ID scan, a maternal summary...) it just added to "this whole page is
  // messy." Collapsed behind a real dropdown now, closed by default.
  const [docsOpen,setDocsOpen]=useState(false)
  const [manualAmount,setManualAmount]=useState('')
  const [manualServiceDate,setManualServiceDate]=useState('')
  const [manualClinicName,setManualClinicName]=useState('')
  const [manualClinicCheck,setManualClinicCheck]=useState(null) // null=not checked, 'checking', {verified,label}
  const [manualPlanId,setManualPlanId]=useState(activePolicy?.plan_id || '')
  const [manualSubmitting,setManualSubmitting]=useState(false)
  const [manualSubmitError,setManualSubmitError]=useState(null)
  const [manualSubmitSuccess,setManualSubmitSuccess]=useState(null)
  // Real gap found live-testing: a rejected claim just dead-ended - no
  // reason shown (rejection_reason was always on the row, just never
  // read anywhere in this file), and no path back in other than
  // starting completely from scratch. Per your call, this isn't a
  // message/attach-file thread with the approver (nobody's actually
  // going to review a chat message there) - it's a real resubmission:
  // jump the patient straight to the out-of-network form (the one that
  // always works regardless of how the original claim was filed), with
  // the rejection reason kept visible as a reminder of what to fix.
  const [resubmitReminder,setResubmitReminder]=useState(null) // {claimRef, reason}
  const manualFormRef = useRef(null)
  function handleResubmit(c) {
    setResubmitReminder({ claimRef: c.claim_ref, reason: c.rejection_reason })
    if (c.plan_id) setManualPlanId(c.plan_id)
    manualSubmitSuccess && setManualSubmitSuccess(null)
    setTimeout(() => manualFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
  }

  async function loadAttachments() {
    if (!patient?.id) return
    // Excludes is_government_record uploads - a record sourced from a
    // real Hospital Authority/Department of Health facility (the patient
    // exported it themselves from their own eHealth HK account and
    // uploaded it for continuity of care) was never a receipt for
    // something paid out of pocket, so there's no claim to build from it.
    const { data } = await supabase.from('medical_record_attachments')
      .select('id, category, file_name, uploaded_at, insurance_claim_id, insurance_claims(status)').eq('patient_id', patient.id)
      .eq('is_government_record', false).order('uploaded_at',{ascending:false})
    // Real gap found live-testing: a document attached to a REJECTED
    // claim used to be permanently excluded here (insurance_claim_id
    // not null, filtered out at the query itself) - meaning the exact
    // file you'd actually want to resubmit, right after that claim got
    // rejected, was invisible. Only a claim that's still pending/settled/
    // approved actually "holds" its attachment that way; a rejected
    // one releases it back to the pool.
    setAttachments((data||[]).filter(a => !a.insurance_claim_id || a.insurance_claims?.status === 'rejected'))
  }
  useEffect(() => { loadAttachments() }, [patient?.id])

  // Visits with real receipt/diagnosis data - shown regardless of prior
  // claim status now (the dropdown itself explains why an already-claimed
  // one needs care), rather than silently disappearing once claimed.
  const visitsWithData = records.filter(r => r.total_fee!=null || r.diagnosis)
  const selectedVisit = records.find(r=>r.id===selectedVisitId) || null
  const selectedVisitExistingClaim = selectedVisit?.insurance_claim_id ? existingClaimsById[selectedVisit.insurance_claim_id] : null
  // A true duplicate only when the SAME plan is picked again - a
  // different plan than the one already on the claim is a real,
  // legitimate coordination-of-benefits submission to a second insurer,
  // not a duplicate, so it's warned rather than blocked.
  const isDuplicateForSelectedPlan = selectedVisitExistingClaim && selectedVisitExistingClaim.plan_id === visitPlanId
  // Real coordination-of-benefits rule this was missing: a second
  // insurer only ever owes what the FIRST one left unpaid on the same
  // bill, never the full amount again - otherwise claiming the same
  // visit against two policies pays out more than the visit actually
  // cost. This isn't something that varies by policy wording the way
  // waiting periods or deductibles do - every indemnity health policy's
  // "other insurance" clause works this way, so it's applied here
  // unconditionally rather than as a per-plan setting.
  const isCoordinationClaim = selectedVisitExistingClaim && !isDuplicateForSelectedPlan
  const billTotal = visitAmount.trim() ? Number(visitAmount) : (selectedVisit?.total_fee ?? 0)
  const alreadyCoveredByFirstInsurer = selectedVisitExistingClaim?.insurer_covered_amount ?? 0
  const coordinationCappedAmount = isCoordinationClaim ? Math.max(0, billTotal - alreadyCoveredByFirstInsurer) : billTotal
  // Real timely-filing rule this was missing: a claim for a visit that
  // happened long ago should be flagged, not quietly accepted as if it
  // were submitted the same week - real plans almost universally require
  // filing within a set window of the service date (often ~90 days).
  // Platform default, same idea as the deductible/copay defaults in
  // lib/insuranceAdapter.js - not yet a per-plan setting.
  const CLAIM_FILING_DEADLINE_DAYS = 90
  const visitDaysOld = selectedVisit?.date_of_record ? Math.floor((Date.now() - new Date(selectedVisit.date_of_record).getTime()) / (1000*60*60*24)) : null
  const visitPastFilingDeadline = visitDaysOld != null && visitDaysOld > CLAIM_FILING_DEADLINE_DAYS

  function pickVisit(id) {
    setSelectedVisitId(id)
    setVisitSubmitSuccess(null); setVisitSubmitError(null)
    const v = records.find(r=>r.id===id)
    setVisitAmount(v?.total_fee!=null ? String(v.total_fee) : '')
  }

  async function handleSubmitFromVisit() {
    if (!selectedVisit || !visitPlanId || !patient?.id || isDuplicateForSelectedPlan || patient?.pending_deletion_at) return
    if (visitPastFilingDeadline) { setVisitSubmitError(`This visit was ${visitDaysOld} days ago - past the ${CLAIM_FILING_DEADLINE_DAYS}-day filing window, so it can't be submitted here. Contact the insurer directly if you believe an exception applies.`); return }
    setVisitSubmitting(true); setVisitSubmitError(null)
    const claimRef = `CLM-${Date.now().toString(36).toUpperCase()}`
    const { data: newClaim, error: claimErr } = await supabase.from('insurance_claims').insert({
      claim_ref: claimRef, patient_id: patient.id, plan_id: visitPlanId,
      claim_type: selectedVisit.record_type || 'outpatient',
      // Coordination of benefits: a second insurer on the same visit only
      // ever owes what the first left unpaid, never the full bill again.
      amount: coordinationCappedAmount,
      service_date: selectedVisit.date_of_record || null,
      status: 'pending_review', submitted_at: new Date().toISOString(),
      source_type: 'patient_unverified_upload', verification_flag: 'patient_unverified_receipt',
      institution_id: selectedVisit.institution_id || null,
    }).select().maybeSingle()
    if (claimErr) { setVisitSubmitError(claimErr.message); setVisitSubmitting(false); return }
    // Only overwrites the visit's OWN claim link when this is its first
    // claim - a second claim under a different plan (coordination of
    // benefits) is real, but medical_records can only point at one claim
    // at a time, so the newest one wins for "what does Records show."
    await supabase.from('medical_records').update({ insurance_claim_id: newClaim.id }).eq('id', selectedVisit.id)
    setVisitSubmitSuccess(claimRef)
    setVisitSubmitting(false)
  }

  // Real upload, right on this screen - no more "go upload it somewhere
  // else first."
  async function handleUploadReceipt(file) {
    if (!file || !patient?.id || patient?.pending_deletion_at) return
    setUploadingReceipt(true); setUploadError(null)
    const path = `${patient.medsa_id || patient.id}/claim-${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (upErr) { setUploadError(upErr.message); setUploadingReceipt(false); return }
    const { data: newAtt, error: insErr } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: 'claim_document', file_url: path, file_name: file.name,
      verification_status: 'unverified',
    }).select().maybeSingle()
    if (insErr) { setUploadError(insErr.message); setUploadingReceipt(false); return }
    await loadAttachments()
    if (newAtt) setManualSelectedIds(prev => new Set(prev).add(newAtt.id))
    setUploadingReceipt(false)
  }

  function toggleManualAttachment(id) {
    setManualSelectedIds(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })
  }

  // Same trust check the TPA portal's own onboarding runs, just against
  // what the patient typed instead of what a clinic registered with -
  // a name that matches a real Medsa-network clinic, a TPA-registered
  // clinic, or an HK-government-registered clinic (business registration/
  // ORPHF) is a real signal for the reviewer, not just the patient's word.
  async function checkClinicName(name) {
    const q = name.trim()
    if (!q) { setManualClinicCheck(null); return }
    setManualClinicCheck('checking')
    const [{data:inst},{data:ext},{data:ver}] = await Promise.all([
      supabase.from('institutions').select('id, name').ilike('name', `%${q}%`).limit(1),
      supabase.from('external_clinics').select('id, clinic_name').eq('status','active').ilike('clinic_name', `%${q}%`).limit(1),
      supabase.from('verified_clinics').select('id, clinic_name_declared').or(`clinic_name_declared.ilike.%${q}%,clinic_name_matched_br.ilike.%${q}%`).limit(1),
    ])
    if (inst?.length) setManualClinicCheck({verified:true, label:'Matches a Medsa-network clinic'})
    else if (ext?.length) setManualClinicCheck({verified:true, label:'Matches a TPA-registered clinic'})
    else if (ver?.length) setManualClinicCheck({verified:true, label:'Matches an HK-government-registered clinic'})
    else setManualClinicCheck({verified:false, label:'Not found in our clinic records'})
  }

  async function handleSubmitManualClaim() {
    if (!manualPlanId || manualSelectedIds.size===0 || !patient?.id || patient?.pending_deletion_at) return
    // Same filing-window rule as the visit-based path above - this form
    // has no linked visit record to read a date from, so it asks for one
    // directly instead of silently skipping the check.
    if (manualServiceDate) {
      const daysOld = Math.floor((Date.now() - new Date(manualServiceDate).getTime()) / (1000*60*60*24))
      if (daysOld > CLAIM_FILING_DEADLINE_DAYS) { setManualSubmitError(`That date was ${daysOld} days ago - past the ${CLAIM_FILING_DEADLINE_DAYS}-day filing window. Contact the insurer directly if you believe an exception applies.`); return }
    }
    setManualSubmitting(true); setManualSubmitError(null)
    const claimRef = `CLM-${Date.now().toString(36).toUpperCase()}`
    const { data: newClaim, error: claimErr } = await supabase.from('insurance_claims').insert({
      claim_ref: claimRef, patient_id: patient.id, plan_id: manualPlanId,
      claim_type: 'outpatient', amount: manualAmount.trim() ? Number(manualAmount) : null,
      service_date: manualServiceDate || null,
      status: 'pending_review', submitted_at: new Date().toISOString(),
      source_type: 'patient_unverified_upload', verification_flag: 'patient_unverified_receipt',
      claimed_clinic_name: manualClinicName.trim() || null,
      claimed_clinic_verified: manualClinicCheck?.verified ?? null,
    }).select().maybeSingle()
    if (claimErr) { setManualSubmitError(claimErr.message); setManualSubmitting(false); return }
    const ids = Array.from(manualSelectedIds)
    const { error: linkErr } = await supabase.from('medical_record_attachments').update({ insurance_claim_id: newClaim.id }).in('id', ids)
    if (linkErr) { setManualSubmitError(linkErr.message); setManualSubmitting(false); return }
    await loadAttachments()
    setManualSelectedIds(new Set()); setManualAmount(''); setManualServiceDate(''); setManualClinicName(''); setManualClinicCheck(null)
    setManualSubmitSuccess(claimRef)
    setManualSubmitting(false)
    setResubmitReminder(null)
  }

  return (
    <div>
      {/* Real claims already sync automatically the moment a clinic on
          Medsa (or the direct insurer API) adjudicates one. */}
      <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.navy,lineHeight:1.6}}>
        ◈ Claims submitted through a Medsa-connected clinic sync here automatically - status updates and approvals reflect what your insurer has decided. You can also submit a claim yourself below.
      </div>

      <SecLabel>{isEn?'Claims':'索賠'}</SecLabel>
      {hasLiveClaims&&<div style={{margin:'0 16px 10px',display:'flex',gap:'8px'}}>
        <input value={claimSearch} onChange={e=>setClaimSearch(e.target.value)} placeholder={isEn?'Search claims…':'搜尋索償…'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:'#fff',outline:'none',fontFamily:'inherit',boxSizing:'border-box'}}/>
        {claimPlanOptions.length>1&&<select value={claimPlanFilter} onChange={e=>setClaimPlanFilter(e.target.value)} style={{border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 10px',fontSize:'12px',background:'#fff',outline:'none',fontFamily:'inherit',flexShrink:0,maxWidth:'40%'}}>
          <option value="">{isEn?'All plans':'所有計劃'}</option>
          {claimPlanOptions.map(([planId,name])=><option key={planId} value={planId}>{name}</option>)}
        </select>}
      </div>}
      {!hasLiveClaims&&<div style={{margin:'0 16px 8px',textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'20px 0'}}>{isEn?'No claims yet.':'暫無索償記錄。'}</div>}
      {hasLiveClaims&&visibleClaims.length===0&&<div style={{margin:'0 16px 8px',textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'20px 0'}}>{isEn?'No claims match your search.':'沒有符合搜尋的索償。'}</div>}
      {hasLiveClaims && visibleClaims.map((c,i)=>{
        const statusType = c.status==='approved'||c.status==='settled'?'ok':c.status==='rejected'?'full':'due'
        const date = new Date(c.submitted_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})
        const covered = c.insurer_covered_amount ?? c.plan_covers ?? 0
        return(
          <Card key={i} style={{padding:'14px 16px'}}>
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div>
                <div style={{fontSize:'13px',fontWeight:500}}>{c.claim_ref}{c.institutions?.name?` · ${c.institutions.name}`:''}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{[c.insurance_plans?.plan_name||c.insurance_plans?.company_name, c.claim_type].filter(Boolean).join(' · ')}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>Submitted {date}</div>
              </div>
              <div style={{textAlign:'right'}}>
                <div style={{fontSize:'14px',fontWeight:600,color:__theme.accent}}>HK${covered.toLocaleString()}</div>
                <Badge text={c.status.charAt(0).toUpperCase()+c.status.slice(1)} type={statusType}/>
              </div>
            </div>
            {c.verification_flag==='patient_unverified_receipt'&&<div style={{fontSize:'11px',color:C.amber,marginTop:'6px'}}>{isEn?'Submitted by you - your insurer verifies this independently.':'由您提交 - 您的保險公司將自行核實此索償。'}</div>}
            {c.status==='rejected'&&c.rejection_reason&&<div style={{marginTop:'8px',background:C.redLight,borderRadius:'8px',padding:'8px 10px',fontSize:'11px',color:C.red}}>{c.rejection_reason}</div>}
            {c.status==='rejected'&&<div onClick={()=>handleResubmit(c)} style={{marginTop:'8px',fontSize:'11px',color:__theme.accent,fontWeight:600,cursor:'pointer'}}>↻ {isEn?'Resubmit this claim':'重新提交此索償'}</div>}
          </Card>
        )
      })}

      {!activePolicy&&<div style={{margin:'16px 16px 0',fontSize:'12px',color:C.textMuted,fontStyle:'italic'}}>{isEn?'Add your policy above first - a claim needs a policy to submit against.':'請先在上方新增您的保單 - 索償需要對應保單。'}</div>}

      {/* Path 1: a visit Medsa already has real data for. The headline
          action on this tab - a highlighted card, not a plain section,
          since this covers the common case (a Medsa-network visit) with
          nothing to upload at all. */}
      {/* Real gap found live-testing: this card was hardcoded navy/blue
          regardless of theme, while Path 2 right below it already used
          the real __theme accent - on a Bump (pink) profile the two
          looked like they belonged to different apps. Same accent
          family now, gradient direction reversed from Path 2's so
          they're still visually distinguishable as two different flows. */}
      {activePolicy&&<div style={{margin:'16px 16px 0',background:`linear-gradient(135deg,${__theme.accentMid} 0%,${__theme.accent} 100%)`,borderRadius:'16px',padding:'18px',color:'#fff'}}>
        <div style={{fontSize:'15px',fontWeight:700,marginBottom:'4px'}}>{isEn?'Submit a claim from a visit on file':'從已存檔的診症提交索償'}</div>
        <div style={{fontSize:'12px',fontWeight:600,opacity:1,marginBottom:'14px',lineHeight:1.5}}>{isEn?'For a visit at a Medsa-connected clinic - the receipt and diagnosis are already on file, nothing to upload.':'適用於在Medsa診所的診症 - 收據及診斷已存檔,無需上傳任何文件。'}</div>

        {visitsWithData.length===0
          ? <div style={{fontSize:'12px',opacity:0.8,fontStyle:'italic'}}>{isEn?'No visits on file yet.':'暫無已存檔的診症記錄。'}</div>
          : <select value={selectedVisitId} onChange={e=>pickVisit(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'11px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:selectedVisitId?'12px':0,background:'#fff',color:C.text}}>
              <option value="">{isEn?'Select a visit…':'選擇診症…'}</option>
              {visitsWithData.map(v=>{
                const claimed = v.insurance_claim_id ? existingClaimsById[v.insurance_claim_id] : null
                const label = `${v.date_of_record?new Date(v.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} · ${v.diagnosis||v.title||'Visit'}${v.total_fee!=null?` · HK$${v.total_fee}`:''}${claimed?` · already claimed (${claimed.insurance_plans?.plan_name||'a plan'})`:''}`
                return <option key={v.id} value={v.id}>{label}</option>
              })}
            </select>}

        {selectedVisit&&<div style={{background:'rgba(255,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
          {selectedVisit.icd10_code&&<div style={{fontSize:'11px',opacity:0.8,marginBottom:'8px'}}>ICD-10: {selectedVisit.icd10_code}</div>}

          {heldPolicies.length>1
            ? <>
                <div style={{fontSize:'11px',fontWeight:600,opacity:0.95,marginBottom:'4px'}}>{isEn?'Bill against which policy?':'向哪份保單提交?'}</div>
                <select value={visitPlanId} onChange={e=>setVisitPlanId(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'10px',background:'#fff',color:C.text}}>
                  {heldPolicies.map(p=><option key={p.id} value={p.plan_id}>{p.plan_name}</option>)}
                </select>
              </>
            : <div style={{fontSize:'12px',opacity:0.85,marginBottom:'10px'}}>{isEn?`Submitting against ${activePolicy.plan_name}`:`提交至 ${activePolicy.plan_name}`}</div>}

          {selectedVisitExistingClaim&&(isDuplicateForSelectedPlan
            ? <div style={{background:'rgba(255,255,255,0.2)',borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'12px'}}>{'⚠'} {isEn?`Already claimed against ${selectedVisitExistingClaim.insurance_plans?.plan_name||'this plan'} - can't submit the same visit twice under the same plan.`:`此診症已向${selectedVisitExistingClaim.insurance_plans?.plan_name||'此計劃'}提交索償 - 不能就同一計劃重複提交。`}</div>
            : <div style={{background:'rgba(255,255,255,0.2)',borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'12px'}}>{'◇'} {isEn?`Already claimed against ${selectedVisitExistingClaim.insurance_plans?.plan_name||'another plan'} - that insurer already covered HK$${alreadyCoveredByFirstInsurer}, so this one can only claim the remaining HK$${coordinationCappedAmount} of the bill, never the full amount again.`:`此診症已向${selectedVisitExistingClaim.insurance_plans?.plan_name||'另一計劃'}提交索償 - 該保險公司已支付HK$${alreadyCoveredByFirstInsurer},故此次只可就餘下的HK$${coordinationCappedAmount}提出索償,不可重複索取全額。`}</div>)}
          {visitPastFilingDeadline&&<div style={{background:'rgba(255,255,255,0.2)',borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',fontSize:'12px'}}>{'⚠'} {isEn?`This visit was ${visitDaysOld} days ago - past the ${CLAIM_FILING_DEADLINE_DAYS}-day filing window most plans allow. Contact the insurer directly if you believe an exception applies.`:`此診症已過去${visitDaysOld}天 - 超出大部分計劃的${CLAIM_FILING_DEADLINE_DAYS}天提交期限。如認為適用例外情況,請直接聯絡保險公司。`}</div>}

          <input value={visitAmount} onChange={e=>setVisitAmount(e.target.value)} type="number" placeholder={isEn?'Amount you’re claiming, HK$':'索償金額(港幣)'} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'10px',background:'#fff',color:C.text}}/>
          {visitSubmitError&&<div style={{fontSize:'12px',color:'#ffb3b3',marginBottom:'8px'}}>{visitSubmitError}</div>}
          {visitSubmitSuccess
            ? <div style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',fontSize:'12px',color:__theme.accent,fontWeight:600}}>✓ {isEn?`Submitted as ${visitSubmitSuccess}. Your insurer will verify it independently.`:`已提交,索償編號 ${visitSubmitSuccess}。您的保險公司將自行核實。`}</div>
            : <Btn variant="primary" style={{width:'100%',background:'#fff',color:__theme.accent}} disabled={visitSubmitting||isDuplicateForSelectedPlan||visitPastFilingDeadline} onClick={handleSubmitFromVisit}>{visitSubmitting?(isEn?'Submitting…':'提交中…'):(isEn?'Submit this visit as a claim':'提交此診症索償')}</Btn>}
        </div>}
      </div>}

      {/* Path 2: genuinely out-of-network. Same headline-card treatment as
          Path 1 above (colored background, white content box for the
          form) - a plain white Card sitting right under a bold gradient
          one read as "the real option and the afterthought," when both
          are equally legitimate, equally common ways to submit a claim.
          Gradient direction reversed from Path 1's (both now the real
          theme accent, not a hardcoded navy) keeps the two visually
          distinguishable as different flows without one outranking the
          other. */}
      {/* Real gap found live-testing: "Fixing CLM-X: {reason}" above the
          generic upload form presumed every rejection is a document
          problem this form can fix - a reason like "wrong amount" or
          "policy lapsed" has nothing to do with a receipt, and framing
          it that way read as the app telling the patient something
          false about their own case. Neutral framing now: the reason is
          just shown as context for whatever you resubmit, with an
          explicit out if this form genuinely isn't the right fix. */}
      {resubmitReminder&&<div style={{margin:'16px 16px 0',background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',fontWeight:500,color:C.red,lineHeight:1.6}}>
        <strong>{isEn?`${resubmitReminder.claimRef} was rejected:`:`${resubmitReminder.claimRef} 已被拒絕:`}</strong> {resubmitReminder.reason}
        <div style={{marginTop:'4px',opacity:0.85}}>{isEn?'Resubmit below once you\'ve addressed this - if it isn\'t a document issue, contact your agent or insurer directly instead.':'處理後請於下方重新提交 - 若非文件問題,請直接聯絡您的代理人或保險公司。'}</div>
      </div>}
      {/* Real gap found live-testing: "Submit an out-of-network receipt"
          was too narrow a name for what this form actually does - it's
          also the generic resubmission path (which could be fixing
          anything, not just a receipt) and it already lets you reuse
          something already in My Documents, not just upload fresh. Also
          reordered: your existing documents first (the likely answer
          when you're already holding files from an earlier attempt),
          upload-new second, clinic name moved down and marked optional
          since it only matters for an off-network visit - this whole
          section used to read as one undifferentiated block, now it's
          three labeled steps. */}
      {activePolicy&&<div ref={manualFormRef} style={{margin:'16px 16px 0',background:`linear-gradient(135deg,${__theme.accent} 0%,${__theme.accentMid} 100%)`,borderRadius:'16px',padding:'18px',color:'#fff'}}>
        <div style={{fontSize:'15px',fontWeight:700,marginBottom:'4px'}}>{isEn?'Submit supporting documents':'提交支持文件'}</div>
        <div style={{fontSize:'12px',fontWeight:600,marginBottom:'14px',lineHeight:1.5}}>{isEn
          ?'A receipt, diagnosis letter, or anything else your claim needs - from a clinic not on Medsa, or already sitting in My Documents.'
          :'收據、診斷證明,或您的索償所需的任何文件 - 來自非Medsa診所,或已存於「我的文件」中。'}</div>

        <div style={{background:'rgba(255,255,255,0.12)',borderRadius:'10px',padding:'14px'}}>
          <div style={{fontSize:'11px',fontWeight:700,marginBottom:'6px'}}>{isEn?'1. Submit from your documents, or upload a file':'1. 從您的文件提交,或上傳新文件'}</div>
          {attachments.length===0
            ? <div style={{fontSize:'12px',opacity:0.85,marginBottom:'10px'}}>{isEn?'Nothing available yet - upload below instead.':'暫無可用文件 - 請於下方上傳。'}</div>
            : <>
              <div onClick={()=>setDocsOpen(o=>!o)} style={{display:'flex',justifyContent:'space-between',alignItems:'center',background:'#fff',borderRadius:'8px',padding:'10px 12px',cursor:'pointer',marginBottom:docsOpen?'6px':'0'}}>
                <span style={{fontSize:'13px',color:C.text,fontWeight:500}}>{manualSelectedIds.size>0?(isEn?`${manualSelectedIds.size} selected`:`已選${manualSelectedIds.size}項`):(isEn?`Choose from ${attachments.length} document${attachments.length>1?'s':''}`:`從${attachments.length}份文件中選擇`)}</span>
                <span style={{color:__theme.accent,fontSize:'12px'}}>{docsOpen?'▲':'▼'}</span>
              </div>
              {docsOpen&&<div style={{background:'#fff',borderRadius:'8px',padding:'4px 10px',maxHeight:'220px',overflowY:'auto'}}>
                {attachments.map(a=>(
                  <div key={a.id} onClick={()=>toggleManualAttachment(a.id)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:`0.5px solid ${C.border}`,cursor:'pointer'}}>
                    <div style={{width:18,height:18,borderRadius:'5px',border:`1.5px solid ${manualSelectedIds.has(a.id)?__theme.accent:C.border}`,background:manualSelectedIds.has(a.id)?__theme.accent:'transparent',color:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'12px',flexShrink:0,fontWeight:700}}>{manualSelectedIds.has(a.id)?'✓':''}</div>
                    <div style={{fontSize:'13px',fontWeight:500,color:C.text}}>{a.file_name||a.category}</div>
                  </div>
                ))}
              </div>}
            </>}

          <label style={{display:'block',textAlign:'center',border:'1.5px dashed rgba(255,255,255,0.7)',borderRadius:'10px',padding:'16px',cursor:uploadingReceipt?'default':'pointer',margin:'10px 0 4px',fontSize:'13px',fontWeight:700,opacity:uploadingReceipt?0.6:1}}>
            {uploadingReceipt?(isEn?'Uploading…':'上傳中…'):(isEn?'+ Or upload a new file':'+ 或上傳新文件')}
            <input type="file" style={{display:'none'}} disabled={uploadingReceipt} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) handleUploadReceipt(f)}}/>
          </label>
          {uploadError&&<div style={{fontSize:'12px',color:'#ffb3b3',marginBottom:'8px'}}>{uploadError}</div>}

          <div style={{fontSize:'11px',fontWeight:700,margin:'14px 0 6px'}}>{isEn?'2. Details':'2. 詳情'}</div>
          <div style={{fontSize:'11px',fontWeight:600,opacity:0.95,marginBottom:'4px'}}>{isEn?'Clinic name (only if from a clinic not on Medsa)':'診所名稱(僅適用於非Medsa診所)'}</div>
          <input value={manualClinicName} onChange={e=>setManualClinicName(e.target.value)} onBlur={()=>checkClinicName(manualClinicName)} placeholder={isEn?'e.g. Matilda International Hospital (optional)':'例如:明德國際醫院(可留空)'} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'4px',background:'#fff',color:C.text}}/>
          {manualClinicCheck==='checking'&&<div style={{fontSize:'11px',opacity:0.85,marginBottom:'10px'}}>{isEn?'Checking…':'檢查中…'}</div>}
          {manualClinicCheck&&manualClinicCheck!=='checking'&&<div style={{fontSize:'11px',fontWeight:manualClinicCheck.verified?700:500,marginBottom:'10px'}}>{manualClinicCheck.verified?'✓':'◇'} {manualClinicCheck.label}</div>}

          {heldPolicies.length>1&&<>
            <div style={{fontSize:'11px',fontWeight:600,opacity:0.95,margin:'10px 0 4px'}}>{isEn?'Bill against which policy?':'向哪份保單提交?'}</div>
            <select value={manualPlanId} onChange={e=>setManualPlanId(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',background:'#fff',color:C.text}}>
              {heldPolicies.map(p=><option key={p.id} value={p.plan_id}>{p.plan_name}</option>)}
            </select>
          </>}

          <div style={{fontSize:'11px',fontWeight:600,opacity:0.95,margin:'10px 0 4px'}}>{isEn?'Date of service':'診症日期'}</div>
          <input value={manualServiceDate} onChange={e=>setManualServiceDate(e.target.value)} type="date" max={new Date().toISOString().slice(0,10)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'10px',background:'#fff',color:C.text}}/>
          <input value={manualAmount} onChange={e=>setManualAmount(e.target.value)} type="number" placeholder={isEn?'Amount you’re claiming, HK$ (optional)':'索償金額(港幣,可留空)'} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',outline:'none',fontFamily:'inherit',boxSizing:'border-box',margin:'10px 0',background:'#fff',color:C.text}}/>
          {manualSubmitError&&<div style={{fontSize:'12px',color:'#ffb3b3',marginBottom:'8px'}}>{manualSubmitError}</div>}
          {manualSubmitSuccess
            ? <div style={{background:'#fff',borderRadius:'8px',padding:'10px 12px',fontSize:'12px',color:__theme.accent,fontWeight:600}}>✓ {isEn?`Submitted as ${manualSubmitSuccess}. Your insurer will verify it independently.`:`已提交,索償編號 ${manualSubmitSuccess}。您的保險公司將自行核實。`}</div>
            : <Btn variant="primary" style={{width:'100%',background:'#fff',color:__theme.accent}} disabled={manualSelectedIds.size===0||manualSubmitting} onClick={handleSubmitManualClaim}>{manualSubmitting?(isEn?'Submitting…':'提交中…'):(isEn?'Submit for insurer review':'提交予保險公司審核')}</Btn>}
        </div>
      </div>}

      {/* Medsa disclaimer */}
      <div style={{margin:'12px 16px 16px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.amber,lineHeight:1.6}}>
        ⚠ <strong>{isEn?'Important:':'重要提示:'}</strong> {isEn
          ? 'Medsa flags what you submit and passes it to your insurer - it never verifies the receipt or calculates a payout itself. Requirements vary by insurer and plan; when in doubt, contact your assigned agent or insurer directly before submitting.'
          : 'Medsa會標記您提交的內容並轉交您的保險公司 - Medsa本身不會核實收據或計算賠付金額。要求因保險公司及計劃而異;如有疑問,請於提交前直接聯絡您的代理人或保險公司。'}
      </div>
    </div>
  )
}

// ── COMMUNITY FORUM ─────────────────────────────────────────────────────────
// Anonymous product discussion - every patient here has already gone
// through real ID verification for their portfolio, so posting still
// ties to a real patient_id for moderation, but only a stable pseudonym
// (generated once, reused forever) ever shows on screen.
//
// One thread per product, search-first creation - same pattern already
// used in claim-clinic.jsx (search before you can create, so an exact
// match never gets duplicated). For a near-miss that isn't an exact
// match ("Panadol" vs "Panadol Extra"), the new thread still gets
// created - never blocked - but a forum_duplicate_flags row goes to a
// Medsa employee to confirm/merge in content-manager.jsx. No auto-merge.

// A blocklist check, not a content-moderation model - catches plain
// profanity in English and common Cantonese/Chinese slurs, not clever
// misspellings or context-dependent abuse. That gap is exactly what the
// existing per-post "Report" button and the moderation queue in
// medsa-admin.jsx are there to cover.
const FORUM_BLOCKED_WORDS = ['fuck','shit','bitch','asshole','cunt','faggot','retard','nigger','diu','7up','on9','on show','sei9','sei lo','屌','X你','仆街','冚家鏟','戇鳩','傻鳩','9up']

function containsProfanity(text) {
  const lower = (text||'').toLowerCase()
  return FORUM_BLOCKED_WORDS.some(w => lower.includes(w.toLowerCase()))
}

const FORUM_FILLER_WORDS = new Set(['extra','strength','tablets','tablet','capsules','capsule','caps','softgel','softgels','mg','ml','plus','the','a','an'])

function normalizeProductName(name) {
  return (name||'').toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/)
    .filter(w=>w && !FORUM_FILLER_WORDS.has(w) && !/^\d+$/.test(w)).sort().join(' ')
}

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
  if (wordsA.size===0 || wordsB.size===0) return 0
  const intersection = [...wordsA].filter(w=>wordsB.has(w)).length
  const union = new Set([...wordsA,...wordsB]).size
  const jaccard = intersection/union
  // Word-overlap alone misses a typo-duplicate like "panadol" vs
  // "panadoll" - zero shared whole words, but one extra letter. A
  // character-level distance on the full normalized string catches
  // this; taking the max with Jaccard means neither check has to carry
  // cases the other handles better.
  const dist = levenshtein(a, b)
  const charSim = 1 - dist / Math.max(a.length, b.length, 1)
  return Math.max(jaccard, charSim)
}

async function getOrCreateForumIdentity(patientId) {
  const { data: existing } = await supabase.from('forum_identities').select('pseudonym').eq('patient_id', patientId).maybeSingle()
  if (existing) return existing.pseudonym
  const ADJ = ['Calm','Bright','Steady','Quiet','Gentle','Curious','Hopeful','Patient','Kind','Wise']
  const NOUN = ['Panda','Maple','River','Harbor','Lotus','Cedar','Falcon','Willow','Comet','Orchid']
  const pseudonym = `${ADJ[Math.floor(Math.random()*ADJ.length)]} ${NOUN[Math.floor(Math.random()*NOUN.length)]} ${Math.floor(100+Math.random()*900)}`
  const { data: inserted, error } = await supabase.from('forum_identities').insert({ patient_id: patientId, pseudonym }).select('pseudonym').maybeSingle()
  // A unique-constraint collision on pseudonym is rare but possible -
  // whoever lost the race just re-reads the winning row rather than
  // erroring out.
  if (error) {
    const { data: winner } = await supabase.from('forum_identities').select('pseudonym').eq('patient_id', patientId).maybeSingle()
    return winner?.pseudonym || pseudonym
  }
  return inserted?.pseudonym || pseudonym
}

function ForumScreen({ isEn, patient={} }) {
  const __theme = useContext(ThemeContext)
  const [view,setView]=useState('list') // list | thread
  const [search,setSearch]=useState('')
  const [products,setProducts]=useState([])
  const [loading,setLoading]=useState(true)
  const [activeProduct,setActiveProduct]=useState(null)
  const [posts,setPosts]=useState([])
  const [postBody,setPostBody]=useState('')
  const [posting,setPosting]=useState(false)
  const [patientId,setPatientId]=useState(null)
  const [creating,setCreating]=useState(false)
  const [postRating,setPostRating]=useState(null)
  const [postError,setPostError]=useState(null)
  // Kids commerce/brand affiliates - your call: same model as this
  // existing sponsorship system, not a separate affiliate-link/click-
  // tracking build. 'category' is admin-set (see medsa-admin's Forum
  // tab), this is just the patient-facing filter on top of it.
  const [categoryFilter,setCategoryFilter]=useState('')

  useEffect(() => {
    async function resolvePatient() {
      if (!patient?.medsa_id) return
      const { data } = await supabase.from('patients').select('id').eq('medsa_id', patient.medsa_id).maybeSingle()
      setPatientId(data?.id || null)
    }
    resolvePatient()
  }, [patient?.medsa_id])

  async function loadProducts() {
    setLoading(true)
    // Same mechanism as insurance plan sponsorship now (sponsored +
    // sponsored_until inline fields, not a separate brand-entity table) -
    // sponsored still floats to the top, but only while actually within
    // its paid window, same real-expiry check used for plans.
    const { data } = await supabase.from('forum_products').select('*').order('sponsored',{ascending:false}).order('post_count',{ascending:false})
    setProducts(data||[])
    setLoading(false)
  }
  const todayStr = new Date().toISOString().slice(0,10)
  const isProductSponsored = p => p.sponsored && p.sponsored_until && p.sponsored_until >= todayStr
  useEffect(() => { loadProducts() }, [])

  const searchNorm = normalizeProductName(search)
  const byCategory = categoryFilter ? products.filter(p=>p.category===categoryFilter) : products
  const matches = search.trim() ? byCategory.filter(p=>p.canonical_name.toLowerCase().includes(search.toLowerCase().trim())) : byCategory

  async function handleOpenThread(product) {
    setActiveProduct(product)
    setView('thread')
    const { data } = await supabase.from('forum_posts').select('*').eq('product_id', product.id).order('created_at')
    setPosts(data||[])
    // Each entry is its own timestamped note, never overwritten - the
    // compose box always starts blank for a new note. The star rating
    // still carries forward as a starting point (most people aren't
    // changing their rating with every update), but only applies once
    // they actually submit.
    const mine = (data||[]).filter(p=>p.patient_id===patientId)
    setPostBody('')
    setPostRating(mine.length>0 ? mine[mine.length-1].rating||null : null)
  }

  async function handleCreateProduct() {
    if (!search.trim() || !patientId) return
    if (containsProfanity(search)) { setPostError(isEn?'Please remove inappropriate language from the product name.':'請移除產品名稱中的不當用語。'); return }
    setPostError(null)
    setCreating(true)
    const normalized = searchNorm
    // Likely-duplicate check - flags for review, never blocks creation.
    let bestMatch = null, bestScore = 0
    for (const p of products) {
      const score = nameSimilarity(normalized, p.normalized_name)
      if (score > bestScore) { bestScore = score; bestMatch = p }
    }
    const { data: newProduct, error } = await supabase.from('forum_products').insert({
      canonical_name: search.trim(), normalized_name: normalized, created_by_patient_id: patientId,
    }).select().maybeSingle()
    setCreating(false)
    if (error || !newProduct) return
    if (bestMatch && bestScore >= 0.5) {
      await supabase.from('forum_duplicate_flags').insert({
        product_id_a: newProduct.id, product_id_b: bestMatch.id,
        similarity_reason: `${Math.round(bestScore*100)}% word overlap: "${newProduct.canonical_name}" vs "${bestMatch.canonical_name}"`,
      })
    }
    setSearch('')
    await loadProducts()
    handleOpenThread(newProduct)
  }

  async function handlePost() {
    if (!postBody.trim() || !activeProduct || !patientId) return
    if (containsProfanity(postBody)) { setPostError(isEn?'Please remove inappropriate language before posting.':'請移除不當用語後再發佈。'); return }
    setPostError(null)
    setPosting(true)
    // Always a new, timestamped entry - never overwrites a prior one.
    // If this patient already has entries here, this one is grouped
    // under their first (thread_root_id), and the rating aggregate
    // moves by the difference from whatever their most recent rating
    // was, so their own updates don't get double-counted.
    const mine = posts.filter(p=>p.patient_id===patientId)
    const rootId = mine.length>0 ? (mine[0].thread_root_id || mine[0].id) : null
    const pseudonym = mine.length>0 ? mine[0].pseudonym : await getOrCreateForumIdentity(patientId)

    await supabase.from('forum_posts').insert({
      product_id: activeProduct.id, patient_id: patientId, pseudonym, body: postBody.trim(),
      rating: postRating || null, thread_root_id: rootId,
    })

    const oldRating = mine.length>0 ? (mine[mine.length-1].rating||0) : 0
    const newRating = postRating || 0
    const ratingCountDelta = (oldRating>0?1:0) !== (newRating>0?1:0) ? (newRating>0?1:-1) : 0
    const updatedFields = {
      post_count: (activeProduct.post_count||0)+1,
      rating_sum: (activeProduct.rating_sum||0) - oldRating + newRating,
      rating_count: (activeProduct.rating_count||0) + ratingCountDelta,
    }
    await supabase.from('forum_products').update(updatedFields).eq('id', activeProduct.id)
    setActiveProduct(prev=>({...prev, ...updatedFields}))

    setPostBody('')
    setPosting(false)
    const { data } = await supabase.from('forum_posts').select('*').eq('product_id', activeProduct.id).order('created_at')
    setPosts(data||[])
  }

  async function handleReport(post) {
    await supabase.from('forum_posts').update({ flagged_for_review: true }).eq('id', post.id)
    setPosts(prev=>prev.map(p=>p.id===post.id?{...p,flagged_for_review:true}:p))
  }

  if (view==='thread'&&activeProduct) return (
    <div>
      <div style={{padding:'16px',display:'flex',alignItems:'center',gap:'10px'}}>
        <div onClick={()=>setView('list')} style={{fontSize:'12px',color:__theme.accent,cursor:'pointer'}}>{isEn?'← All discussions':'← 所有討論'}</div>
      </div>
      <div style={{padding:'0 16px 10px'}}>
        {activeProduct.image_url&&<img src={activeProduct.image_url} alt="" style={{width:'100%',height:140,objectFit:'cover',borderRadius:'12px',marginBottom:'12px'}}/>}
        <div style={{fontSize:'17px',fontWeight:700}}>{activeProduct.canonical_name}</div>
        {isProductSponsored(activeProduct)&&<div style={{display:'flex',alignItems:'center',gap:'8px',marginTop:'6px',padding:'8px 10px',background:C.amberLight,borderRadius:'10px'}}>
          {activeProduct.sponsor_thumbnail_url
            ? <img src={activeProduct.sponsor_thumbnail_url} alt="" style={{width:26,height:26,borderRadius:'50%',objectFit:'cover',flexShrink:0}}/>
            : <div style={{width:26,height:26,borderRadius:'50%',background:'#fff',flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:C.amber,fontWeight:700}}>{'◇'}</div>}
          <div style={{minWidth:0}}>
            <div style={{fontSize:'11px',color:C.amber,fontWeight:600}}>{isEn?'Sponsored by':'贊助商'} {activeProduct.sponsor_name||(isEn?'a Medsa partner':'Medsa合作夥伴')}</div>
            {activeProduct.sponsor_description&&<div style={{fontSize:'10.5px',color:C.textSub,marginTop:'1px'}}>{activeProduct.sponsor_description}</div>}
          </div>
        </div>}
        {activeProduct.rating_count>0&&<div style={{fontSize:'12px',color:'#d4a017',marginTop:'4px'}}>{'★'.repeat(Math.round(activeProduct.rating_sum/activeProduct.rating_count))}{'☆'.repeat(5-Math.round(activeProduct.rating_sum/activeProduct.rating_count))} <span style={{color:C.textMuted}}>{(activeProduct.rating_sum/activeProduct.rating_count).toFixed(1)} ({activeProduct.rating_count})</span></div>}
        <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{posts.length} {isEn?'posts · posted anonymously, verified accounts only':'則貼文 · 匿名發佈，僅限已驗證帳戶'}</div>
      </div>
      <div style={{padding:'0 16px'}}>
        {posts.length===0&&<div style={{textAlign:'center',padding:'30px 0',color:C.textMuted,fontSize:'13px'}}>{isEn?'No posts yet - be the first to share.':'尚無貼文 - 成為第一個分享的人。'}</div>}
        {(() => {
          // Group into one block per reviewer, in the order each first
          // posted - every later entry from the same patient is a new,
          // timestamped note under their own heading, never a silent
          // overwrite of an earlier one.
          const seen = new Set(), groups = []
          for (const p of posts) {
            if (seen.has(p.patient_id)) continue
            seen.add(p.patient_id)
            groups.push({ patientId: p.patient_id, pseudonym: p.pseudonym, entries: posts.filter(x=>x.patient_id===p.patient_id) })
          }
          return groups.map(g => {
            const isMine = g.patientId===patientId
            return (
              <Card key={g.patientId} style={{padding:'14px 16px',marginBottom:'8px'}}>
                <div style={{fontSize:'12px',fontWeight:700,color:C.textSub,marginBottom:'8px'}}>{g.pseudonym}{isMine?` · ${isEn?'You':'您'}`:''}</div>
                {g.entries.map((p,i) => (
                  <div key={p.id} style={{marginBottom:i<g.entries.length-1?'12px':0,paddingBottom:i<g.entries.length-1?'12px':0,borderBottom:i<g.entries.length-1?`0.5px solid ${C.border}`:'none'}}>
                    <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'4px'}}>
                      <span style={{fontSize:'10px',color:C.textMuted}}>{i===0?(isEn?'Original':'原始評論'):(isEn?'Update':'更新')} · {new Date(p.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</span>
                    </div>
                    {p.rating&&<div style={{fontSize:'12px',color:'#d4a017',marginBottom:'4px'}}>{'★'.repeat(p.rating)}{'☆'.repeat(5-p.rating)}</div>}
                    <div style={{fontSize:'13px',color:C.text,lineHeight:1.6}}>{p.body}</div>
                    {!isMine&&!p.flagged_for_review&&<div onClick={()=>handleReport(p)} style={{fontSize:'10px',color:C.textMuted,marginTop:'6px',cursor:'pointer'}}>{isEn?'Report':'檢舉'}</div>}
                    {!isMine&&p.flagged_for_review&&<div style={{fontSize:'10px',color:C.amber,marginTop:'6px'}}>{isEn?'Reported - under review':'已檢舉 - 審核中'}</div>}
                  </div>
                ))}
              </Card>
            )
          })
        })()}
      </div>
      <div style={{padding:'12px 16px 24px'}}>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{isEn?'Rate this product (optional):':'為此產品評分（可選）：'}</div>
        <div style={{display:'flex',gap:'6px',marginBottom:'10px'}}>
          {[1,2,3,4,5].map(n=><div key={n} onClick={()=>setPostRating(postRating===n?null:n)} style={{fontSize:'22px',cursor:'pointer',opacity:postRating&&postRating>=n?1:0.25}}>★</div>)}
        </div>
        <textarea value={postBody} onChange={e=>setPostBody(e.target.value)} rows={3} placeholder={posts.some(p=>p.patient_id===patientId)?(isEn?'Add an update to your review...':'為您的評論新增更新...'):(isEn?'Share your experience, anonymously...':'匿名分享您的經驗...')} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'8px',fontFamily:'inherit',resize:'none'}}/>
        {postError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'8px'}}>{postError}</div>}
        <Btn variant="primary" style={{width:'100%'}} onClick={handlePost} disabled={posting||!postBody.trim()}>
          {posting?(isEn?'Posting...':'發佈中...'):(posts.some(p=>p.patient_id===patientId)?(isEn?'Add update':'新增更新'):(isEn?'Post your review':'發佈評論'))}
        </Btn>
      </div>
    </div>
  )

  return (
    <div>
      <div style={{padding:'16px'}}>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>{isEn?'Discuss supplements and healthcare products with other verified Medsa patients - anonymously.':'與其他已驗證的Medsa患者匿名討論保健品和醫療產品。'}</div>
        <input value={search} onChange={e=>setSearch(e.target.value)} placeholder={isEn?'Search a product to discuss...':'搜尋想討論的產品...'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'10px'}}/>
        <div style={{display:'flex',gap:'6px',flexWrap:'wrap'}}>
          {[['','All'],['baby_kids',isEn?'Baby & Kids':'嬰幼兒'],['maternity',isEn?'Maternity':'孕婦用品']].map(([v,l])=>(
            <div key={v} onClick={()=>setCategoryFilter(v)} style={{padding:'6px 12px',borderRadius:'16px',fontSize:'12px',cursor:'pointer',border:`1px solid ${categoryFilter===v?__theme.accent:C.border}`,background:categoryFilter===v?__theme.accentXLight:'#fff',color:categoryFilter===v?__theme.accent:C.textSub}}>{l}</div>
          ))}
        </div>
        {!loading&&products.length===0&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'8px'}}>{isEn?'Nothing here yet - try searching something like "Vitamin C" or "Fish Oil" to start the first discussion.':'暫時未有內容 - 試試搜尋「維他命C」或「魚油」開始第一個討論。'}</div>}
      </div>
      <div style={{padding:'0 16px'}}>
        {loading&&<div style={{textAlign:'center',color:C.textMuted,fontSize:'13px',padding:'20px'}}>{isEn?'Loading...':'載入中...'}</div>}
        {!loading&&matches.map(p=>(
          <Card key={p.id} onClick={()=>handleOpenThread(p)} style={{padding:'14px 16px',marginBottom:'8px',cursor:'pointer',display:'flex',justifyContent:'space-between',alignItems:'center',gap:'12px'}}>
            {p.image_url&&<img src={p.image_url} alt="" style={{width:44,height:44,objectFit:'cover',borderRadius:'8px',flexShrink:0}}/>}
            <div style={{flex:1}}>
              <div style={{fontSize:'13px',fontWeight:600}}>{p.canonical_name}</div>
              {isProductSponsored(p)&&<div style={{display:'flex',alignItems:'center',gap:'4px',marginTop:'2px'}}>
                {p.sponsor_thumbnail_url&&<img src={p.sponsor_thumbnail_url} alt="" style={{width:14,height:14,borderRadius:'50%',objectFit:'cover'}}/>}
                <span style={{fontSize:'10px',color:C.amber,fontWeight:600}}>{isEn?'Sponsored by':'贊助商'} {p.sponsor_name||(isEn?'a Medsa partner':'Medsa合作夥伴')}</span>
              </div>}
              {p.rating_count>0&&<div style={{fontSize:'11px',color:'#d4a017',marginTop:'2px'}}>{'★'} {(p.rating_sum/p.rating_count).toFixed(1)} <span style={{color:C.textMuted}}>({p.rating_count})</span></div>}
            </div>
            <span style={{fontSize:'11px',color:C.textMuted,flexShrink:0}}>{p.post_count||0} {isEn?'posts':'貼文'}</span>
          </Card>
        ))}
        {!loading&&search.trim()&&matches.every(p=>p.canonical_name.toLowerCase()!==search.toLowerCase().trim())&&(
          <Card onClick={handleCreateProduct} style={{padding:'14px 16px',cursor:'pointer',border:`1px dashed ${__theme.accent}`,background:'transparent'}}>
            <div style={{fontSize:'13px',fontWeight:600,color:__theme.accent}}>{creating?(isEn?'Starting...':'建立中...'):`${isEn?'Start a new discussion for':'開始新討論：'} "${search.trim()}"`}</div>
          </Card>
        )}
        {postError&&<div style={{fontSize:'12px',color:C.red,marginTop:'8px'}}>{postError}</div>}
      </div>
    </div>
  )
}

function InsuranceScreen({ isEn, claims=[], patient={}, records=[], deepLinkInquiryId=null, onConsumeInquiryDeepLink }) {
  const __theme = useContext(ThemeContext)
  // Same pattern as KidsGrowthScreen/EditProfileScreen/CalendarScreen's
  // own isReadOnly - real gap found live-testing: a permanently-locked
  // profile could still submit feedback, link/unlink plans, request a
  // renewal or cancellation, free-look cancel, and sign a contract, since
  // nothing here checked this at all.
  const isReadOnly = !!patient?.pending_deletion_at
  const hasLiveClaims = claims.length > 0
  const [tab,setTab]=useState('coverage')
  // Jumping straight to a specific inquiry's conversation from the home
  // screen's message board - switching tabs is this screen's job,
  // MyInquiriesTab itself expands the right card once its own list loads.
  useEffect(() => { if (deepLinkInquiryId) setTab('inquiries') }, [deepLinkInquiryId])
  const [viewingPlanIndex,setViewingPlanIndex]=useState(null)
  const [anonRating,setAnonRating]=useState(null)
  const [feedbackText,setFeedbackText]=useState('')
  const [feedbackSubmitted,setFeedbackSubmitted]=useState(false)
  const [feedbackSubmitting,setFeedbackSubmitting]=useState(false)
  const [worksWithAgents,setWorksWithAgents]=useState([])
  const [worksWithAgentsLoading,setWorksWithAgentsLoading]=useState(true)
  const [selectedFeedbackAgentId,setSelectedFeedbackAgentId]=useState(null)

  // Only an agent this patient has a real policy with (any status - past
  // or present) is eligible to be rated. Rating requires having actually
  // worked with them, same principle as a verified purchase review.
  useEffect(() => {
    async function loadWorksWithAgents() {
      const medsaId = patient?.medsa_id
      if (!medsaId) { setWorksWithAgentsLoading(false); return }
      const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
      if (!patientRow) { setWorksWithAgentsLoading(false); return }
      const { data } = await supabase.from('agent_policies').select('agent_id, agents(id, name)').eq('patient_id', patientRow.id)
      const distinct = Object.values((data||[]).reduce((acc,row)=>{
        if (row.agents) acc[row.agent_id] = row.agents
        return acc
      }, {}))
      setWorksWithAgents(distinct)
      setWorksWithAgentsLoading(false)
    }
    loadWorksWithAgents()
  }, [patient?.medsa_id])

  // Real save - no patient_id stored, matching the "never stored" promise
  // already shown in the form's copy. Eligibility (has this patient
  // actually worked with this agent) is checked before this ever runs,
  // not enforced by the insert itself.
  async function handleSubmitFeedback() {
    if (!anonRating || !selectedFeedbackAgentId) return
    setFeedbackSubmitting(true)
    await supabase.from('agent_feedback').insert({
      agent_id: selectedFeedbackAgentId, rating: anonRating, comment: feedbackText.trim()||null,
    })
    setFeedbackSubmitting(false)
    setFeedbackSubmitted(true)
  }
  const [activePolicy,setActivePolicy]=useState(null)
  // Real gap found live-testing (UX audit item 3): "where do I stand on
  // insurance" had no single answer - the Home tile badge, My Inquiries,
  // and Policy on file each showed a different slice with no one place
  // that just says "here's everything." This summary (+ localJumpId,
  // combined with the deep-link prop below) is that one place - tapping
  // a pending/unread row jumps straight into My Inquiries with that
  // exact inquiry already open, the same mechanism the home screen's
  // message board already uses.
  const [coverageSummary,setCoverageSummary]=useState({ pendingCount:0, unreadCount:0, firstPendingId:null })
  const [localJumpId,setLocalJumpId]=useState(null)
  async function loadCoverageSummary() {
    const medsaId = patient?.medsa_id
    if (!medsaId) return
    const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
    if (!patientRow) return
    const { data: inquiries } = await supabase.from('plan_inquiries').select('id, underwriter_status, status')
      .eq('patient_id', patientRow.id).neq('status', 'converted').neq('status', 'superseded')
    const pending = (inquiries||[]).filter(i=>i.underwriter_status==='pending')
    const ids = (inquiries||[]).map(i=>i.id)
    let unreadCount = 0
    if (ids.length>0) {
      const { count } = await supabase.from('inquiry_messages').select('id',{count:'exact',head:true}).in('inquiry_id', ids).eq('read_by_patient', false)
      unreadCount = count || 0
    }
    setCoverageSummary({ pendingCount: pending.length, unreadCount, firstPendingId: pending[0]?.id || null })
  }
  useEffect(() => { loadCoverageSummary() }, [patient?.medsa_id])
  const [heldPolicies,setHeldPolicies]=useState([]) // every held policy, not just the one shown up top - a patient can hold more than one, and ClaimsTab needs all of them to let the patient pick which to bill
  const [lapsedPolicies,setLapsedPolicies]=useState([]) // a monthly self-serve policy whose recurring premium stopped clearing - shown separately so it doesn't just silently vanish
  // Compact-by-default: once "Policy on file" could show several real
  // cards (see comment below), a full card per policy made the list too
  // long to scan. Only one expands at a time, collapsed by default.
  const [expandedPolicyId,setExpandedPolicyId]=useState(null)
  const [policyLoading,setPolicyLoading]=useState(true)
  const [renewalRequested,setRenewalRequested]=useState(false)
  const [companyLogos,setCompanyLogos]=useState({}) // company_name -> logo_url, for the held-policy cards

  async function loadPolicy() {
    const medsaId = patient?.medsa_id
    if (!medsaId) { setPolicyLoading(false); return }
    const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
    if (!patientRow) { setPolicyLoading(false); return }
    const { data: all } = await supabase.from('agent_policies').select('*, institutions(name), insurance_plans(billing_model, company_name, logo_url)').eq('patient_id', patientRow.id).in('status',['active','renewal_in_progress']).eq('underwriter_status','approved').order('renewal_date',{ascending:true})
    setHeldPolicies(all||[])
    const data = (all||[])[0]
    setActivePolicy(data||null)
    setRenewalRequested(!!data?.patient_requested_renewal_at)
    setPolicyLoading(false)
    // Real life: a monthly-billed self-serve policy whose recurring
    // premium stopped clearing doesn't just vanish once it lapses - the
    // patient needs to actually see that it ended and why, not have it
    // silently disappear from "Policy on file" with no explanation.
    const { data: lapsed } = await supabase.from('agent_policies').select('id, plan_name, lapsed_at, stripe_subscription_id, insurance_plans(company_name)').eq('patient_id', patientRow.id).eq('status','lapsed').order('lapsed_at',{ascending:false})
    setLapsedPolicies(lapsed||[])
    const companyNames = [...new Set((all||[]).map(p=>p.insurance_plans?.company_name).filter(Boolean))]
    if (companyNames.length>0) {
      const { data: companies } = await supabase.from('insurance_companies').select('name, logo_url').in('name', companyNames)
      setCompanyLogos(Object.fromEntries((companies||[]).filter(c=>c.logo_url).map(c=>[c.name, c.logo_url])))
    }
  }
  useEffect(() => {
    loadPolicy()
    const interval = setInterval(loadPolicy, 30000) // keep renewal status live without a manual reload
    return () => clearInterval(interval)
  }, [patient?.medsa_id])

  // Self-serve link to a plan the patient already holds outside Medsa's
  // own marketplace flow - the "Compare plans" tab below only ever
  // surfaces plans that agreed to be sold/matched on Medsa
  // (self_serve_only:false or sponsored), by design (see
  // CoverageRulesManager's own comment on the same scope decision). A
  // patient holding a TPA-claims-only insurer's policy has no other way
  // to get it linked for real claims processing short of a clinic front
  // desk doing it during a visit's billing step - this is that same
  // agent_policies insert, just reachable from the patient's own side,
  // for a policy that's genuinely already theirs (not a purchase).
  const [showLinkForm,setShowLinkForm]=useState(false)
  const [linkSearch,setLinkSearch]=useState('')
  const [linkResults,setLinkResults]=useState([])
  const [linkSearching,setLinkSearching]=useState(false)
  const [linkSelectedPlan,setLinkSelectedPlan]=useState(null)
  const [linkPolicyNumber,setLinkPolicyNumber]=useState('')
  const [linking,setLinking]=useState(false)
  const [linkError,setLinkError]=useState(null)

  async function searchLinkPlans(q) {
    setLinkSearch(q)
    if (!q.trim()) { setLinkResults([]); return }
    setLinkSearching(true)
    const { data } = await supabase.from('insurance_plans').select('id, plan_name, company_name, self_serve_only')
      .eq('status','active').or(`plan_name.ilike.%${q.trim()}%,company_name.ilike.%${q.trim()}%`).limit(15)
    setLinkResults(data||[])
    setLinkSearching(false)
  }

  async function handleLinkPlan() {
    if (!linkSelectedPlan || isReadOnly) return
    // Policy number is required, not optional - a patient could otherwise
    // save a plan with nothing to actually identify their policy, then
    // reasonably believe they're "linked" when there's no real proof on
    // file at all. It's also exactly what a roster/API-verified insurer's
    // claim check needs to have anything to check against later.
    if (!linkPolicyNumber.trim()) { setLinkError(isEn?'Enter your policy number.':'請輸入您的保單編號。'); return }
    setLinking(true); setLinkError(null)
    const medsaId = patient?.medsa_id
    const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
    if (!patientRow) { setLinkError(isEn?'Could not find your patient record.':'找不到您的病人記錄。'); setLinking(false); return }
    // Real gap found live-testing: this never set institution_id, so a
    // patient's self-linked policy could never show up in that insurer's
    // own Policy roster (InsuranceApp.jsx's PolicyRosterScreen), even
    // when the insurer is a real partner with a live portal.
    const { data: companyRow } = await supabase.from('insurance_companies').select('institution_ref_id').eq('name', linkSelectedPlan.company_name).maybeSingle()
    const { error } = await supabase.from('agent_policies').insert({
      patient_id: patientRow.id, plan_id: linkSelectedPlan.id, plan_name: linkSelectedPlan.plan_name,
      institution_id: companyRow?.institution_ref_id || null,
      policy_number: linkPolicyNumber.trim(), status: 'active', start_date: new Date().toISOString().slice(0,10),
    })
    setLinking(false)
    if (error) { setLinkError(error.message); return }
    setShowLinkForm(false); setLinkSearch(''); setLinkResults([]); setLinkSelectedPlan(null); setLinkPolicyNumber('')
    loadPolicy()
  }

  async function handleRequestRenewal(policy) {
    const target = policy || activePolicy
    if (!target || isReadOnly) return
    setRenewalRequested(true)
    await supabase.from('agent_policies').update({ patient_requested_renewal_at: new Date().toISOString() }).eq('id', target.id)
    loadPolicy()
  }

  // Cancellation is a request, not a self-service instant action - HK's
  // Insurance Authority only guarantees a full refund within a 21-day
  // cooling-off/free-look period from when the policy took effect; after
  // that, cancelling requires 30 days' notice, and an agent needs to
  // actually process it with the insurer either way. This just records
  // the request and which window applies, for the agent to act on.
  const [cancelTargetId,setCancelTargetId]=useState(null)
  const [cancelling,setCancelling]=useState(false)
  function cancellationWindow(policy) {
    const startedAt = policy?.start_date || policy?.created_at
    if (!startedAt) return { withinFreeLook: false, daysInto: null }
    const daysInto = Math.floor((Date.now() - new Date(startedAt).getTime()) / (1000*60*60*24))
    return { withinFreeLook: daysInto <= 21, daysInto }
  }
  async function handleRequestCancellation(policy) {
    if (isReadOnly) return
    setCancelling(true)
    await supabase.from('agent_policies').update({ cancellation_requested_at: new Date().toISOString() }).eq('id', policy.id)
    setCancelling(false)
    setCancelTargetId(null)
    loadPolicy()
  }
  // Free-look is the policyholder's unconditional right, so it shouldn't
  // wait on an agent the way a normal (past-21-day) cancellation genuinely
  // needs to - this refunds a real Stripe charge directly and cancels on
  // the spot when there's one on file, instead of just recording a request.
  const [freeLookError,setFreeLookError]=useState(null)
  async function handleFreeLookCancel(policy) {
    if (isReadOnly) return
    setCancelling(true); setFreeLookError(null)
    try {
      const res = await fetch('/api/patient/cancel_free_look', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ policyId: policy.id, patientId: patient.id }),
      })
      const data = await res.json()
      if (data.status !== 'OK') { setFreeLookError(data.message || 'Could not cancel this policy.'); setCancelling(false); return }
      setCancelTargetId(null)
      loadPolicy()
    } finally {
      setCancelling(false)
    }
  }
  // A self-linked policy (see handleLinkPlan) was never sold through
  // Medsa and has no agent attached - agent_id is null. Real gap found
  // live-testing: the agent-mediated cancellation flow below silently
  // went nowhere for one of these, since there's no agent to receive
  // it. Medsa has no standing with that insurer for a policy it never
  // sold, so "cancelling" it here can only ever mean removing Medsa's
  // own record of it, not actually cancelling coverage - the patient
  // still has to contact that insurer directly for that.
  async function handleRemoveSelfLinkedPolicy(policy) {
    if (isReadOnly) return
    setCancelling(true)
    await supabase.from('agent_policies').update({ status: 'removed' }).eq('id', policy.id)
    setCancelling(false)
    setCancelTargetId(null)
    loadPolicy()
  }
  function renderCancelAction(policy, light) {
    const textColor = light ? 'rgba(255,255,255,0.85)' : C.textMuted
    const isSelfLinked = !policy.agent_id
    if (policy.cancellation_requested_at) {
      return <div style={{marginTop:'10px',fontSize:'11px',color:textColor}}>{isEn?'✓ Cancellation requested - your agent will confirm once processed.':'✓ 已請求取消 - 代理人處理後將確認。'}</div>
    }
    if (cancelTargetId !== policy.id) {
      return <div onClick={()=>setCancelTargetId(policy.id)} style={{marginTop:'10px',fontSize:'11px',color:light?'rgba(255,255,255,0.7)':C.textMuted,textDecoration:'underline',cursor:'pointer'}}>{isSelfLinked?(isEn?'Remove this policy from my file':'從我的檔案中移除此保單'):(isEn?'Request cancellation':'請求取消保單')}</div>
    }
    if (isSelfLinked) {
      return (
        <div style={{marginTop:'10px',background:light?'rgba(255,255,255,0.15)':C.beige,borderRadius:'8px',padding:'10px 12px',fontSize:'11px',lineHeight:1.5,color:textColor}}>
          {isEn?"This just removes Medsa's own record of the policy - it was never sold through Medsa, so we can't cancel your actual coverage. Contact the insurer directly for that.":'此操作僅移除Medsa存檔的保單記錄 - 此保單並非透過Medsa銷售,故我們無法取消您的實際保障,請直接聯絡保險公司處理。'}
          <div style={{display:'flex',gap:'8px',marginTop:'8px'}}>
            <Btn style={{flex:1,fontSize:'11px',padding:'6px 10px',...(light?{background:'rgba(255,255,255,0.15)',color:'#fff',border:'0.5px solid rgba(255,255,255,0.3)'}:{})}} onClick={()=>setCancelTargetId(null)}>{isEn?'Never mind':'不用了'}</Btn>
            <Btn variant="primary" style={{flex:1,fontSize:'11px',padding:'6px 10px'}} disabled={cancelling} onClick={()=>handleRemoveSelfLinkedPolicy(policy)}>{cancelling?(isEn?'Removing…':'移除中…'):(isEn?'Remove it':'移除')}</Btn>
          </div>
        </div>
      )
    }
    const { withinFreeLook, daysInto } = cancellationWindow(policy)
    const hasStripePayment = !!(policy.stripe_subscription_id || policy.stripe_checkout_session_id)
    return (
      <div style={{marginTop:'10px',background:light?'rgba(255,255,255,0.15)':C.beige,borderRadius:'8px',padding:'10px 12px',fontSize:'11px',lineHeight:1.5,color:textColor}}>
        {withinFreeLook
          ? (isEn?`You're within the 21-day cooling-off period (day ${daysInto ?? 0}) - cancelling now qualifies for a full premium refund${hasStripePayment?', issued right away':' - your agent will arrange it with the insurer, since this wasn\'t paid through Medsa'}.`:`您仍在21天冷靜期內(第${daysInto ?? 0}天)- 現在取消可獲全額保費退還${hasStripePayment?',並即時處理':' - 由於並非透過Medsa付款,代理人將與保險公司安排退款'}。`)
          : (isEn?"You're past the 21-day cooling-off period, so cancellation needs 30 days' notice and isn't instant - your agent will confirm the effective date with the insurer.":'您已超過21天冷靜期,取消保單需提前30天通知,並非即時生效 - 代理人將與保險公司確認生效日期。')}
        {freeLookError&&<div style={{marginTop:'8px',color:light?'#ffb3b3':C.red}}>{freeLookError}</div>}
        <div style={{display:'flex',gap:'8px',marginTop:'8px'}}>
          <Btn style={{flex:1,fontSize:'11px',padding:'6px 10px',...(light?{background:'rgba(255,255,255,0.15)',color:'#fff',border:'0.5px solid rgba(255,255,255,0.3)'}:{})}} onClick={()=>setCancelTargetId(null)}>{isEn?'Never mind':'不用了'}</Btn>
          <Btn variant="primary" style={{flex:1,fontSize:'11px',padding:'6px 10px'}} disabled={cancelling} onClick={()=>withinFreeLook&&hasStripePayment?handleFreeLookCancel(policy):handleRequestCancellation(policy)}>{cancelling?(isEn?'Processing…':'處理中…'):(withinFreeLook&&hasStripePayment?(isEn?'Cancel & refund now':'立即取消並退款'):(isEn?'Confirm request':'確認請求'))}</Btn>
        </div>
      </div>
    )
  }

  // Real gap this closes: previously only ever acted on activePolicy
  // (heldPolicies[0]) - fine while a contract-sign step only ever
  // happened during a renewal (rare, one policy at a time in practice),
  // but now every newly-issued policy can carry one too, so signing the
  // wrong held policy's contract was a real risk once more than one is
  // ever awaiting signature at once.
  async function handleSignContract(policy) {
    const target = policy || activePolicy
    if (!target || isReadOnly) return
    const signedAt = new Date().toISOString()
    await supabase.from('agent_policies').update({ patient_signed_at: signedAt }).eq('id', target.id)
    loadPolicy()
  }

  const [viewError,setViewError]=useState(null)
  async function handleViewContract(policy) {
    const target = policy || activePolicy
    if (!target?.contract_file_path) return
    setViewError(null)
    const { data, error } = await supabase.storage.from('policy-contracts').createSignedUrl(target.contract_file_path, 300) // link valid 5 minutes
    if (error || !data?.signedUrl) { setViewError('Could not open the contract - ask your agent to check the upload.'); return }
    window.open(data.signedUrl, '_blank')
  }

  const [plans,setPlans]=useState([])
  const [plansLoading,setPlansLoading]=useState(true)
  // Real gap found live-testing: Plans is one tab inside this always-
  // mounted screen (switching tabs never remounts it), and the load
  // effect below only ever depended on patient.medsa_id - so a plan an
  // insurer just edited on their own portal never showed here without a
  // full page reload, even after navigating away and back to this tab.
  const [plansRefreshKey,setPlansRefreshKey]=useState(0)
  const [planSearch,setPlanSearch]=useState('')
  const [patientConditions,setPatientConditions]=useState([])
  // "Find me a plan" (aq2-09) - the guided entry point, matching your
  // original design intent: one declaration up front, matched
  // recommendations back, instead of browsing every plan blind.
  const [findPlanOpen,setFindPlanOpen]=useState(false)
  const [findPlanConditions,setFindPlanConditions]=useState([])
  const [findPlanLoading,setFindPlanLoading]=useState(false)
  const [findPlanResults,setFindPlanResults]=useState(null)
  // Compare (new, per your call) - browsing and matching are both
  // optional; this is a third, separate optional action, picking a few
  // plans to see side by side rather than opening each one's own page.
  const [compareIds,setCompareIds]=useState([])
  const [compareOpen,setCompareOpen]=useState(false)
  function toggleCompare(id) {
    setCompareIds(ids => ids.includes(id) ? ids.filter(x=>x!==id) : ids.length>=4 ? ids : [...ids, id])
  }
  // Real gap: this is a conditional return inside the same mounted
  // screen, not a tab switch, so the app's single shared scroll
  // container (data-app-scroll-root) kept whatever scroll position the
  // plan-browsing list was at - the table could open off-screen below
  // the fold with nothing visibly different having happened.
  useEffect(() => {
    if (compareOpen) document.querySelector('[data-app-scroll-root]')?.scrollTo({ top: 0 })
  }, [compareOpen])

  useEffect(() => {
    async function loadPlansAndMatch() {
      setPlansLoading(true)
      const medsaId = patient?.medsa_id
      let conditionNames = []
      if (medsaId) {
        const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
        if (patientRow) {
          const { data: conds } = await supabase.from('conditions').select('condition_name').eq('patient_id', patientRow.id).eq('active', true)
          conditionNames = (conds||[]).map(c => c.condition_name?.toLowerCase()).filter(Boolean)
        }
      }
      setPatientConditions(conditionNames)
      // self_serve_only excludes TPA-claims-only insurers' plans from
      // general browsing - they registered coverage rules for claims
      // processing, never agreed to be sold on Medsa's marketplace. The
      // one carved-out exception is a plan they've explicitly paid to
      // promote (sponsored:true) - that's a deliberate, priced placement,
      // same as a partnered insurer's sponsored listing.
      const { data: realPlans } = await supabase.from('insurance_plans').select('*, insurance_plan_pricing_tiers(*)').eq('status','active').or('self_serve_only.eq.false,sponsored.eq.true')

      // Real gap found live-testing: a sponsored, TPA-only insurer's plan
      // (noTiersAtAll below) still sent the patient through the full
      // "Quote immediately"/"Talk to an agent" declaration flow even
      // though Medsa has no real sellable relationship for it at all -
      // no pricing tiers, no agents onboarded for that company, nothing
      // for an agent-mode inquiry to ever be claimed by. The only honest
      // next step for one of these is the insurer's own real contact -
      // same company_name join every other screen already uses.
      const companyNames = [...new Set((realPlans||[]).map(p=>p.company_name).filter(Boolean))]
      const { data: companyContacts } = companyNames.length>0
        ? await supabase.from('insurance_companies').select('name, contact_email, contact_phone').in('name', companyNames)
        : { data: [] }
      const contactByCompany = Object.fromEntries((companyContacts||[]).map(c=>[c.name, c]))

      // Real age from the patient's actual date of birth - this is what
      // determines which tier's price actually applies to them.
      const patientAge = patient?.date_of_birth
        ? Math.floor((Date.now() - new Date(patient.date_of_birth).getTime()) / (365.25*24*60*60*1000))
        : null
      const todayStr = new Date().toISOString().slice(0,10)

      const mapped = (realPlans||[])
        // A lapsed sponsorship (sponsored_until in the past) shouldn't keep
        // a self-serve plan visible - the .or() above can only filter on
        // the raw sponsored flag, not the date, so re-check the expiry here.
        .filter(p => !p.self_serve_only || (p.sponsored && p.sponsored_until && p.sponsored_until >= todayStr))
        .map(p => {
        const coveredLower = (p.covered_conditions||[]).map(c=>c.toLowerCase())
        // Real matching: does the patient have a condition this plan explicitly
        // covers? This is deterministic overlap-checking, not AI - see chat.
        const matchedConditions = conditionNames.filter(c => coveredLower.some(cov => cov.includes(c) || c.includes(cov)))
        // Plain suitability filter, built per your call: no declaration
        // wizard, no flagged-for-a-human state - just the patient's own
        // conditions already on file, read against the insurer's own
        // stated terms (insurer_flags, pre_existing_condition_policy),
        // same deterministic text-match style as matchedConditions
        // above. Never a judgment call Medsa makes - purely "does this
        // match what the insurer themselves published." Null when the
        // patient has nothing on file to check in the first place.
        let suitability = null
        if (conditionNames.length > 0) {
          const insurerFlagsLower = (p.insurer_flags||[]).map(f=>f.toLowerCase())
          const flaggedConditions = conditionNames.filter(c => insurerFlagsLower.some(f => f.includes(c) || c.includes(f)))
          const unmatchedConditions = conditionNames.filter(c => !matchedConditions.includes(c))
          if (flaggedConditions.length > 0) {
            suitability = { verdict:'check', reason: `This insurer flags "${flaggedConditions[0]}" for review before buying` }
          } else if (p.pre_existing_condition_policy==='excluded' && unmatchedConditions.length>0) {
            suitability = { verdict:'check', reason: `This plan excludes pre-existing conditions, and "${unmatchedConditions[0]}" isn't in its covered list` }
          } else {
            suitability = { verdict:'suitable', reason: 'Matches the conditions you have on file' }
          }
        }
        const tiers = p.insurance_plan_pricing_tiers || []
        const myTier = patientAge!=null ? tiers.find(t => patientAge>=t.age_min && patientAge<=t.age_max) : null
        return {
          id: p.id, name: p.plan_name, company: p.company_name, type: p.plan_type,
          price: myTier ? myTier.monthly_premium : null,
          limit: myTier ? myTier.annual_limit : null,
          priceUnavailable: !myTier,
          // A self-serve/Coverage-Rules plan (a TPA-tier insurer's, never
          // sold on the marketplace) has zero pricing tiers on principle -
          // it will NEVER have a price here, for any patient of any age.
          // "No pricing for your age" told every patient this was an
          // age-tier gap specific to them, when it's really "Medsa
          // doesn't sell this plan at all, sponsored or not."
          noTiersAtAll: tiers.length===0,
          sponsored: p.sponsored && p.sponsored_until && p.sponsored_until >= todayStr,
          sponsorDescription: p.sponsor_description||null, sponsorThumbnailUrl: p.sponsor_thumbnail_url||null,
          criteria: p.covered_conditions||[], covers: p.covered_categories||[],
          matchedConditions, isMatched: matchedConditions.length > 0, suitability,
          deductibleLabel: p.deductible_label || null,
          waitingPeriodDays: p.waiting_period_days ?? null,
          preExistingConditionPolicy: p.pre_existing_condition_policy || null,
          additionalTerms: p.additional_terms || null,
          companyContactEmail: contactByCompany[p.company_name]?.contact_email || null,
          companyContactPhone: contactByCompany[p.company_name]?.contact_phone || null,
          // The insurer's own uploaded brochure/T&Cs (policy-contracts
          // bucket) - was collected via PlanManager but never surfaced to
          // the patient anywhere. Rather than Medsa writing and
          // maintaining its own copy of each plan's full legal detail,
          // link out to the insurer's real document for that - keep only
          // a short comparable summary in Medsa's own UI.
          policyDocumentPath: p.policy_document_path || null,
          keyBenefits: p.key_benefits || null,
          patientFacingDescription: p.patient_facing_description || null,
        }
      })
      // Real bug this fixes: every insurer-facing screen (Sponsored
      // Listings, the self-serve Promote tab) promises a sponsored plan
      // "priority placement in patient searches" - what an insurer is
      // actually paying HK$3,000/month for - but this sort never once
      // checked the sponsored flag, only isMatched. A sponsored-but-
      // unmatched plan landed wherever the database happened to return
      // it, mixed in with everything else, same as if nothing was ever
      // paid for. Sponsored now wins first (that's the paid placement),
      // matched breaks ties within each group second.
      mapped.sort((a,b) => {
        if (a.sponsored !== b.sponsored) return b.sponsored ? 1 : -1
        return (b.isMatched?1:0) - (a.isMatched?1:0)
      })
      // Per your call - a plan with no real pricing tiers has no
      // sellable relationship with Medsa at all (noTiersAtAll above), so
      // it shouldn't be listed to browse/compare/search in the first
      // place, not shown and then redirected to the insurer's own
      // contact once opened. Kept filterable by patientConditions etc.
      // above since that logic still runs the same either way.
      setPlans(mapped.filter(p => !p.noTiersAtAll))
      setPlansLoading(false)
    }
    loadPlansAndMatch()
  }, [patient?.medsa_id, plansRefreshKey])

  // These plan terms were never translated at all - shown in English
  // regardless of selected language. Rather than restructure the whole
  // plans array, this translates the known phrases at render time.
  const PLAN_TERM_ZH = {
    'Comprehensive':'全面型','Hospital focus':'住院為主','Premium + travel':'尊尚 + 旅遊','Critical illness':'危疾',
    'Covers diabetes management':'涵蓋糖尿病管理','Includes outpatient visits':'包括門診就診','Includes lab tests':'包括化驗檢查',
    'Hospitalisation-focused':'以住院為主','Lower monthly cost':'每月費用較低','Limited outpatient coverage':'門診保障有限',
    'Includes travel emergency cover':'包括旅遊緊急保障','Includes mental health':'包括精神健康','Higher monthly cost':'每月費用較高',
    'Lump sum on diagnosis':'確診後一筆過賠償','57 covered conditions':'保障57種疾病','Add-on, not standalone':'附加保障,非獨立計劃',
    'Hospitalisation':'住院','Outpatient':'門診','Specialist':'專科','Labs & imaging':'化驗與影像檢查','Dental (basic)':'牙科(基本)',
    'Surgery':'手術','Travel emergency':'旅遊緊急','Mental health':'精神健康','Critical illness lump sum':'危疾一筆過賠償',
  }
  function pt(term) { return isEn ? term : (PLAN_TERM_ZH[term] || term) }

  // Real search, not just a decorative box - filters the same real plan
  // list above by name, company, type, or covered category/condition, so
  // "search all plans" broadens what's visible beyond just the
  // health-matched set instead of doing nothing when typed into.
  const planSearchLower = planSearch.trim().toLowerCase()
  const visiblePlans = planSearchLower
    ? plans.filter(p => [p.name, p.company, p.type, ...(p.covers||[]), ...(p.criteria||[])].some(s => (s||'').toLowerCase().includes(planSearchLower)))
    : plans

  // Real gap found live-testing: a declined plan's "see other plans that
  // might work" list was pure text - tapping an alternative did nothing,
  // since PlanDetailPage had no way to open a DIFFERENT plan's own page
  // from inside itself. Clears any active search first so the index
  // below (into the unfiltered list) lines up.
  function viewPlanById(planId) {
    setPlanSearch('')
    const idx = plans.findIndex(p => p.id === planId)
    if (idx >= 0) setViewingPlanIndex(idx)
  }

  // Real rebuild: tapping a plan now opens its OWN full page
  // (PlanDetailFlow.jsx) - a real multi-step health declaration
  // (consent + a structured questionnaire modeled on a real insurer's
  // actual application, not a chip-picker) instead of expanding a small
  // form inline on the list card. This short-circuits the whole tab
  // view, same as navigating to a different page would.
  if (viewingPlanIndex != null && visiblePlans[viewingPlanIndex]) {
    return <PlanDetailPage plan={visiblePlans[viewingPlanIndex]} patient={patient} isEn={isEn} heldPolicies={heldPolicies} onBack={()=>{setViewingPlanIndex(null);loadPolicy()}} onViewPlan={viewPlanById}/>
  }

  // Compare (new) - a plain side-by-side table, built from the exact
  // same mapped plan objects the browse cards already show (same price/
  // deductible/categories), not a separate recomputation. Capped at 4
  // plans via toggleCompare so the table stays legible on a phone.
  if (compareOpen) {
    const comparePlans = plans.filter(p => compareIds.includes(p.id))
    return (
      <div style={{minHeight:'100vh',background:C.beige}}>
        <div style={{padding:'16px',borderBottom:`1px solid ${C.border}`,background:'#fff',position:'sticky',top:0,zIndex:5,display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <Btn variant="ghost" onClick={()=>setCompareOpen(false)}>← {isEn?'Back to plans':'返回計劃'}</Btn>
          <div style={{fontSize:'13px',fontWeight:600}}>{isEn?'Compare plans':'比較計劃'}</div>
        </div>
        <div style={{padding:'16px',overflowX:'auto'}}>
          <table style={{borderCollapse:'collapse',minWidth:comparePlans.length*150+100}}>
            <tbody>
              <tr>
                <td style={{padding:'8px'}}></td>
                {comparePlans.map(p=>(
                  <td key={p.id} style={{padding:'8px',minWidth:'150px',verticalAlign:'top'}}>
                    <div style={{fontSize:'13px',fontWeight:700}}>{p.name}</div>
                    <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{p.company}</div>
                    <span onClick={()=>toggleCompare(p.id)} style={{fontSize:'11px',color:C.red,cursor:'pointer'}}>{isEn?'Remove':'移除'}</span>
                  </td>
                ))}
              </tr>
              {[[isEn?'Type':'類型','type'],[isEn?'Deductible':'自付額','deductibleLabel'],[isEn?'Price':'價格','price_fmt'],[isEn?'Annual limit':'年度限額','limit_fmt'],[isEn?'Covers':'保障範圍','covers_fmt']].map(([label,key])=>(
                <tr key={key} style={{borderTop:`1px solid ${C.border}`}}>
                  <td style={{padding:'8px',fontSize:'11px',color:C.textMuted,fontWeight:600,whiteSpace:'nowrap'}}>{label}</td>
                  {comparePlans.map(p=>{
                    let val
                    if (key==='price_fmt') val = p.priceUnavailable ? '—' : `HK$${p.price}/mo`
                    else if (key==='limit_fmt') val = p.priceUnavailable ? '—' : `HK$${p.limit}`
                    else if (key==='covers_fmt') val = (p.covers||[]).join(', ') || '—'
                    else val = p[key] || '—'
                    return <td key={p.id} style={{padding:'8px',fontSize:'12px',color:C.text}}>{val}</td>
                  })}
                </tr>
              ))}
              <tr style={{borderTop:`1px solid ${C.border}`}}>
                <td></td>
                {comparePlans.map(p=>(
                  <td key={p.id} style={{padding:'8px'}}>
                    <Btn variant="primary" style={{fontSize:'11px',padding:'6px 10px'}} onClick={()=>{setCompareOpen(false);viewPlanById(p.id)}}>{isEn?'View →':'查看 →'}</Btn>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  return (
    <div style={{background:C.beige,flex:1}}>
      {/* Active plan banner - real data from agent_policies */}
      {policyLoading&&<div style={{margin:'16px 16px 0',textAlign:'center',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading your plan...':'載入您的計劃中...'}</div>}
      {!policyLoading&&!activePolicy&&<div style={{margin:'16px 16px 0',background:C.card,borderRadius:'16px',padding:'20px',textAlign:'center',fontSize:'13px',color:C.textMuted}}>No active plan on file yet. Inquire about a plan below to get started.</div>}

      {/* Tabs - moved above the policy detail cards below per your call:
          "policy on file" shouldn't sit above every tab regardless of
          which one's selected, it belongs inside its own Your coverage
          tab alongside the summary that already lived there. Restyled
          per your feedback ("so office like, not interactive enough")
          to the same icon + filled-pill treatment as the Bump/Kids
          sub-tabs, instead of plain underlined text. */}
      <div style={{display:'flex',gap:'6px',margin:'0 16px 14px',padding:'4px',background:C.card,borderRadius:'12px',overflowX:'auto'}}>
        {[['coverage','shield',isEn?'Coverage':'保障'],['plans','search',isEn?'Plans':'計劃'],['inquiries','community',isEn?'Inquiries':'查詢'],['claims','claims',isEn?'Claims':'索賠'],['documents','records',isEn?'Documents':'文件'],['agents','badge',isEn?'Agents':'代理']].map(([k,iconName,l])=>(
          <div key={k} onClick={()=>setTab(k)} style={{flex:'1 0 auto',minWidth:'58px',textAlign:'center',padding:'8px 4px',borderRadius:'9px',fontSize:'10.5px',fontWeight:600,cursor:'pointer',background:tab===k?__theme.accent:'transparent',color:tab===k?'#fff':C.textSub,transition:'background .12s,color .12s'}}>
            <Icon name={iconName} size={15} style={{display:'block',margin:'0 auto 3px'}}/>{l}
          </div>
        ))}
      </div>

      {tab==='coverage'&&<>
      {/* cc-03: moved to right under the tabs, per your call - this used
          to sit after every policy card, so on a long coverage tab it was
          easy to scroll straight past the one thing that actually needs a
          tap (an unread message, a pending review) before ever seeing it.
          Now it's the first thing shown, before any policy detail. */}
      {(coverageSummary.pendingCount>0||coverageSummary.unreadCount>0)&&<div style={{margin:'0 16px 10px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'14px',padding:'6px 16px'}}>
        {coverageSummary.pendingCount>0&&<div onClick={()=>{setLocalJumpId(coverageSummary.firstPendingId);setTab('inquiries')}} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 0',borderBottom:coverageSummary.unreadCount>0?`0.5px solid ${__theme.accentLight}`:'none',cursor:'pointer'}}>
          <div style={{fontSize:'12px',color:C.amber,fontWeight:600}}>⚠ {coverageSummary.pendingCount} {isEn?'pending underwriter review':'等待核保'}</div>
          <span style={{color:C.textMuted,fontSize:'14px'}}>›</span>
        </div>}
        {coverageSummary.unreadCount>0&&<div onClick={()=>{setLocalJumpId(coverageSummary.firstPendingId);setTab('inquiries')}} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 0',cursor:'pointer'}}>
          <div style={{fontSize:'12px',color:C.textSub}}>{coverageSummary.unreadCount} {isEn?'unread message(s)':'則未讀訊息'}</div>
          <span style={{color:__theme.accent,fontSize:'11px',fontWeight:600}}>{isEn?'See all →':'查看全部 →'}</span>
        </div>}
      </div>}
      {/* Real gap this closes: "too long" was still true after the first
          compacting pass - each card repeated its own "Policy on file"
          label, and 16px of top margin per card added up fast with
          several held policies. One shared label now, tighter spacing
          between cards, no repeated label per row. */}
      {/* Real life: once a monthly self-serve policy's recurring premium
          genuinely stops clearing (Stripe's own retries exhausted),
          coverage actually ends - reinstating isn't a billing fix, it
          needs a fresh application. Shown plainly rather than letting
          the policy just disappear with no trace. */}
      {!policyLoading&&lapsedPolicies.length>0&&<div style={{margin:'0 16px 10px'}}>
        {/* Two different real causes land on the same status='lapsed' row
            - a self-serve monthly card payment that stopped clearing
            (stripe_subscription_id set), or an agent-written policy whose
            renewal simply never finished in time (policy_renewal_
            lifecycle.js). Real bug found this round: this banner always
            showed the card-payment wording regardless of which actually
            happened - confusing/wrong for a renewal that was never about
            a card at all. Deliberately plain either way, no mention of
            the grace period that led here - nothing here should read as
            "you still have time," only "this ended, apply again." */}
        {lapsedPolicies.map(p=><div key={p.id} style={{background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'6px'}}>
          <div style={{fontSize:'12px',fontWeight:600,color:C.red}}>{isEn?`${p.plan_name} - coverage ended`:`${p.plan_name} - 保障已終止`}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{p.stripe_subscription_id
            ? (isEn?`Your card payment couldn't be collected and coverage lapsed on ${new Date(p.lapsed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}. To get covered again, you'll need to apply and be screened as a new application.`:`信用卡付款未能成功扣取,保障已於${new Date(p.lapsed_at).toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}終止。如需重新投保,須以新申請重新辦理。`)
            : (isEn?`This policy's renewal wasn't completed in time and coverage ended on ${new Date(p.lapsed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}. To get covered again, you'll need to apply and be screened as a new application.`:`此保單未能及時完成續保,保障已於${new Date(p.lapsed_at).toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}終止。如需重新投保,須以新申請重新辦理。`)}</div>
        </div>)}
      </div>}
      {!policyLoading&&heldPolicies.length>0&&<SecLabel>{isEn?'Policy on file':'已存檔保單'}</SecLabel>}
      {/* Was a horizontally-scrolling row of fixed-width tiles - made sense
          when this sat in a cramped strip above every tab, but inside its
          own dedicated Your coverage tab there's no reason to hide a
          policy off to the side. Full-width stacked cards instead. */}
      {!policyLoading&&heldPolicies.length>0&&<div style={{display:'flex',flexDirection:'column',gap:'10px',padding:'0 16px 8px'}}>
      {/* A policy linked via "I already have insurance" below (self-serve,
          out-of-network) has no premium/renewal_date - it was never sold
          through Medsa, just recorded so claims can process. The full
          premium/renewal card below assumes a Medsa-issued policy, so a
          self-linked one gets its own simpler card instead. */}
      {heldPolicies.filter(p=>p.premium==null).map(policy=>{
        const expanded = expandedPolicyId===policy.id
        const logoUrl = policy.insurance_plans?.logo_url || companyLogos[policy.insurance_plans?.company_name]
        return (
        <div key={policy.id} style={{width:'100%',boxSizing:'border-box',background:'#fff',borderLeft:`3px solid ${__theme.accent}`,border:`0.5px solid ${C.border}`,borderRadius:'12px',overflow:'hidden'}}>
          <div onClick={()=>setExpandedPolicyId(expanded?null:policy.id)} style={{padding:'10px 14px',display:'flex',alignItems:'center',gap:'10px',cursor:'pointer'}}>
            {logoUrl
              ? <img src={logoUrl} alt="" style={{width:'22px',height:'22px',objectFit:'contain',borderRadius:'5px',flexShrink:0,background:'#fff',border:`0.5px solid ${C.border}`}}/>
              : <div style={{width:'22px',height:'22px',borderRadius:'5px',background:__theme.accentXLight,flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',fontWeight:700,color:__theme.accent}}>{(policy.insurance_plans?.company_name||'?')[0]}</div>}
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:'13px',fontWeight:700,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{policy.plan_name}</div>
            </div>
            <span style={{fontSize:'10px',color:C.textMuted,flexShrink:0}}>{expanded?(isEn?'Hide ▲':'收起 ▲'):(isEn?'Details ▼':'詳情 ▼')}</span>
          </div>
          {expanded&&<div style={{padding:'0 14px 14px'}}>
            {policy.policy_number&&<div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{isEn?'Policy #':'保單編號'} {policy.policy_number}</div>}
            {/* Real gap this closes: nothing on this screen ever told a
                patient whether their own plan bills the clinic directly or
                requires them to pay in full and claim it back - the single
                biggest thing that changes what happens at checkout. */}
            <div style={{fontSize:'11px',fontWeight:600,marginTop:'8px',color:policy.insurance_plans?.billing_model==='reimbursement'?C.amber:__theme.accent}}>
              {policy.insurance_plans?.billing_model==='reimbursement'
                ? (isEn?'Reimbursement plan - you pay in full at the clinic, then claim it back':'自付墊款計劃 - 您需於診所全額付款,其後自行申請索償')
                : (isEn?'Direct billing - your clinic bills this plan, you pay only the copay':'直接賬單計劃 - 診所直接向此計劃收費,您只需支付自付額')}
            </div>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'6px',lineHeight:1.5}}>{isEn?'Added by you - this lets a Medsa clinic process claims against it. It\'s not a Medsa-sold plan, so there\'s no premium or renewal to track here.':'由您自行新增 - 讓Medsa診所可根據此保單處理索償。此保單並非由Medsa銷售,故此處不會顯示保費或續保資料。'}</div>
            {renderCancelAction(policy, false)}
          </div>}
        </div>
        )
      })}
      {/* Real gap found live-testing: this used to only ever render
          activePolicy (heldPolicies[0]) - a patient holding more than one
          real Medsa-sold policy only ever saw the first. Now renders
          every held policy of this kind as its own card. */}
      {heldPolicies.filter(p=>p.premium!=null).map(policy=>{
        const daysLeft = Math.ceil((new Date(policy.renewal_date).getTime() - Date.now()) / (1000*60*60*24))
        const inProgress = policy.status==='renewal_in_progress'
        // Not renewal-gated any more - a freshly-issued policy (agent-
        // sold, contract already on file at issuance) needs the exact
        // same sign step a renewal does, not just a renewal in progress.
        const readyToSign = !!policy.contract_ready_at && !policy.patient_signed_at
        const waitingOnAgent = inProgress && !policy.contract_ready_at
        const activePolicy = policy
        const expanded = expandedPolicyId===policy.id
        // A short status word for the collapsed row - so a policy that
        // needs the patient's attention (sign, renewal in progress) is
        // visible without expanding, but everything else stays compact.
        const statusLabel = readyToSign ? (isEn?'Sign required':'需要簽署')
          : waitingOnAgent ? (isEn?'Renewal in progress':'續保處理中')
          : (isEn?'Active':'生效中')
        const logoUrl = activePolicy.insurance_plans?.logo_url || companyLogos[activePolicy.insurance_plans?.company_name]
        return (
        <div key={policy.id} style={{width:'100%',boxSizing:'border-box',background:`linear-gradient(135deg,${__theme.accent} 0%,${__theme.accentMid} 100%)`,borderRadius:'12px',overflow:'hidden',color:'#fff'}}>
          <div onClick={()=>setExpandedPolicyId(expanded?null:policy.id)} style={{padding:'10px 14px',display:'flex',alignItems:'center',gap:'10px',cursor:'pointer'}}>
            {logoUrl
              ? <img src={logoUrl} alt="" style={{width:'22px',height:'22px',objectFit:'contain',borderRadius:'5px',flexShrink:0,background:'#fff'}}/>
              : <div style={{width:'22px',height:'22px',borderRadius:'5px',background:'rgba(255,255,255,0.15)',flexShrink:0,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',fontWeight:700}}>{(activePolicy.insurance_plans?.company_name||'?')[0]}</div>}
            <div style={{flex:1,minWidth:0}}>
              <div style={{fontSize:'10px',opacity:0.7,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{activePolicy.plan_name}</div>
              <div style={{display:'flex',alignItems:'baseline',gap:'8px',marginTop:'2px'}}>
                <div style={{fontSize:'15px',fontWeight:700}}>HK${activePolicy.premium}/mo</div>
              </div>
              <div style={{fontSize:'11px',fontWeight:600,padding:'2px 8px',borderRadius:'20px',background:readyToSign?'rgba(255,200,0,0.25)':'rgba(255,255,255,0.15)',display:'inline-block',marginTop:'4px'}}>{statusLabel}</div>
              {/* Real gap this closes: a policy bought via a real Stripe
                  charge and one billed directly by the insurer (no money
                  through Medsa at all) used to render identically here -
                  no way to tell, from this card, whether a payment
                  actually happened on Medsa's side. */}
              {activePolicy.amount_paid_hkd!=null&&<div style={{fontSize:'10px',opacity:0.8,marginTop:'2px'}}>{isEn?`✓ Paid by card - HK$${activePolicy.amount_paid_hkd}`:`✓ 已透過信用卡付款 - HK$${activePolicy.amount_paid_hkd}`}</div>}
              {/* Real life: a missed recurring premium doesn't lapse
                  coverage instantly - there's a grace period while
                  Stripe keeps retrying the card. This is that warning,
                  not a "coverage already ended" notice (see
                  lapsedPolicies below for that). */}
              {activePolicy.payment_past_due_since&&<div style={{fontSize:'10px',fontWeight:700,color:'#ffd966',marginTop:'2px'}}>{isEn?'⚠ Card payment failed - update your card to avoid losing coverage':'⚠ 卡片付款失敗 - 請更新付款方式以免失去保障'}</div>}
            </div>
            <span style={{fontSize:'10px',opacity:0.8,flexShrink:0}}>{expanded?(isEn?'Hide ▲':'收起 ▲'):(isEn?'Details ▼':'詳情 ▼')}</span>
          </div>
          {expanded&&<div style={{padding:'0 14px 14px'}}>
          <div style={{fontSize:'12px',opacity:0.8}}>{isEn?`Renews ${new Date(activePolicy.renewal_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:`續保日期 ${new Date(activePolicy.renewal_date).toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}`}</div>
          <div style={{fontSize:'11px',fontWeight:600,marginTop:'8px',opacity:0.9}}>
            {activePolicy.insurance_plans?.billing_model==='reimbursement'
              ? (isEn?'⚠ Reimbursement plan - you pay in full at the clinic, then claim it back':'⚠ 自付墊款計劃 - 您需於診所全額付款,其後自行申請索償')
              : (isEn?'✓ Direct billing - your clinic bills this plan, you pay only the copay':'✓ 直接賬單計劃 - 診所直接向此計劃收費,您只需支付自付額')}
          </div>
          {/* Real gap: commission was computed throughout the
              agent/insurer/admin screens but never disclosed to the
              patient who actually pays for the policy - added per your
              call. The real figure, not a generic line, since this
              policy is already issued and the amount is on file. */}
          {activePolicy.broker_commission_hkd!=null&&<div style={{fontSize:'11px',opacity:0.8,marginTop:'6px'}}>{isEn?`This policy includes an agent commission of HK$${activePolicy.broker_commission_hkd}, paid by the insurer - never added to your premium.`:`此保單包含HK$${activePolicy.broker_commission_hkd}的代理佣金,由保險公司支付 - 不會加入您的保費。`}</div>}
          {/* Industry-standard protection most policies carry (an
              "incontestable clause") - after 2 years of continuous cover,
              an insurer can no longer void the whole policy over an
              honest (non-fraudulent) mistake on the original application;
              only outright fraud stays contestable forever. */}
          {activePolicy.start_date&&(() => {
            const contestableUntil = new Date(activePolicy.start_date); contestableUntil.setFullYear(contestableUntil.getFullYear()+2)
            const stillContestable = Date.now() < contestableUntil.getTime()
            return <div style={{fontSize:'11px',opacity:0.75,marginTop:'6px'}}>{stillContestable
              ? (isEn?`Contestable for an honest non-disclosure until ${contestableUntil.toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - after that, only outright fraud can void this policy.`:`如申請時有誠實的遺漏,保險公司可於${contestableUntil.toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}前就此爭議 - 之後僅欺詐行為可令保單失效。`)
              : (isEn?'Past its 2-year contestability period - only outright fraud can void this policy now.':'已超過2年可爭議期 - 現時僅欺詐行為可令保單失效。')}</div>
          })()}

          {waitingOnAgent&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'10px 12px',fontSize:'12px',lineHeight:1.5}}>
            {'\u25c7'} {isEn?`Your agent is preparing your renewal with ${activePolicy.institutions?.name||'your insurer'}.`:'您的代理人正在為您準備續保。'}
          </div>}

          {readyToSign&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'12px 14px'}}>
            <div style={{fontSize:'12px',fontWeight:600,marginBottom:'8px'}}>{isEn?'Your new contract is ready':'您的新合約已準備就緒'}</div>
            <div style={{fontSize:'11px',opacity:0.85,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Review the document below, then confirm once you're ready to sign.":'請先查閱以下文件，準備好後確認簽署。'}</div>
            {viewError&&<div style={{fontSize:'11px',color:'#ffb3b3',marginBottom:'10px'}}>{viewError}</div>}
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1,background:'rgba(255,255,255,0.15)',color:'#fff',border:'0.5px solid rgba(255,255,255,0.3)',fontSize:'12px'}} onClick={()=>handleViewContract(policy)}>{isEn?'View contract':'查看合約'}</Btn>
              <Btn variant="primary" style={{flex:1,background:'#fff',color:__theme.accent,fontSize:'12px'}} onClick={()=>handleSignContract(policy)}>{isEn?"I've reviewed and signed":'我已檢閱並簽署'}</Btn>
            </div>
          </div>}

          {activePolicy.patient_signed_at&&inProgress&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'10px 12px',fontSize:'12px'}}>
            ✓ {isEn?'Signed — your agent will confirm the renewal shortly.':'已簽署 — 代理人將盡快確認續保。'}
          </div>}

          {!inProgress&&<div style={{display:'flex',gap:'16px',marginTop:'14px',alignItems:'center'}}>
            <div><div style={{fontSize:'11px',opacity:0.7}}>{isEn?'Days left':'剩餘天數'}</div><div style={{fontSize:'16px',fontWeight:600}}>{daysLeft>=0?daysLeft:'Overdue'}</div></div>
            <div style={{flex:1}}/>
            {daysLeft<=45&&(policy.patient_requested_renewal_at
              ?<div style={{fontSize:'11px',background:'rgba(255,255,255,0.2)',padding:'6px 12px',borderRadius:'20px'}}>✓ {isEn?'Renewal requested':'已請求續保'}</div>
              :<Btn variant="primary" style={{fontSize:'11px',padding:'8px 14px',background:'#fff',color:__theme.accent}} onClick={()=>handleRequestRenewal(policy)}>{isEn?'Request renewal':'請求續保'}</Btn>)}
          </div>}
          {!inProgress&&renderCancelAction(policy, true)}
          </div>}
        </div>
        )
      })}
      </div>}

      {/* Self-serve link to a plan already held outside Medsa's own
          marketplace - see comment on handleLinkPlan above. Always
          offered, not just when there's no active policy, since a
          patient can hold more than one real policy. */}
      <div style={{margin:'10px 16px 0'}}>
        {!showLinkForm&&<div onClick={()=>setShowLinkForm(true)} style={{background:C.card,border:`0.5px dashed ${C.border}`,borderRadius:'14px',padding:'14px 16px',textAlign:'center',fontSize:'12px',color:__theme.accent,fontWeight:600,cursor:'pointer'}}>+ {isEn?'Already insured elsewhere? Add your policy':'已在其他地方投保?新增您的保單'}</div>}
        {showLinkForm&&<Card style={{margin:0,padding:'16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{isEn?'Add a policy you already hold':'新增您已持有的保單'}</div>
          <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>{isEn?'For an insurer not sold through Medsa (e.g. a TPA-claims-only plan) - this just records it so a Medsa clinic can process claims against it, nothing is purchased.':'適用於並非透過Medsa銷售的保險公司(例如僅處理索償的TPA計劃)- 此操作僅作記錄,以便Medsa診所可根據此保單處理索償,並非購買計劃。'}</div>
          {!linkSelectedPlan&&<>
            <input value={linkSearch} onChange={e=>searchLinkPlans(e.target.value)} placeholder={isEn?'Search insurer or plan name':'搜尋保險公司或計劃名稱'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'8px'}}/>
            {linkSearching&&<div style={{fontSize:'11px',color:C.textMuted,padding:'6px 0'}}>{isEn?'Searching…':'搜尋中…'}</div>}
            {!linkSearching&&linkSearch.trim()&&linkResults.length===0&&<div style={{fontSize:'11px',color:C.textMuted,padding:'6px 0'}}>{isEn?'No matching plan found.':'找不到相符的計劃。'}</div>}
            {linkResults.map(p=>(
              <div key={p.id} onClick={()=>setLinkSelectedPlan(p)} style={{padding:'9px 10px',borderRadius:'8px',cursor:'pointer',fontSize:'12px',background:C.beige,marginBottom:'6px'}}>
                <div style={{fontWeight:600}}>{p.plan_name}</div>
                <div style={{color:C.textMuted,fontSize:'11px'}}>{p.company_name}</div>
              </div>
            ))}
          </>}
          {linkSelectedPlan&&<>
            <div style={{background:C.beige,borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
              <div><div style={{fontSize:'12px',fontWeight:600}}>{linkSelectedPlan.plan_name}</div><div style={{fontSize:'11px',color:C.textMuted}}>{linkSelectedPlan.company_name}</div></div>
              <span onClick={()=>setLinkSelectedPlan(null)} style={{fontSize:'11px',color:__theme.accent,cursor:'pointer'}}>{isEn?'Change':'更改'}</span>
            </div>
            <input value={linkPolicyNumber} onChange={e=>setLinkPolicyNumber(e.target.value)} placeholder={isEn?'Your policy number (required)':'保單編號(必填)'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',boxSizing:'border-box',marginBottom:'10px'}}/>
          </>}
          {linkError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{linkError}</div>}
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>{setShowLinkForm(false);setLinkSearch('');setLinkResults([]);setLinkSelectedPlan(null);setLinkPolicyNumber('');setLinkError(null)}}>{isEn?'Cancel':'取消'}</Btn>
            <Btn variant="primary" style={{flex:1}} onClick={handleLinkPlan} disabled={!linkSelectedPlan||!linkPolicyNumber.trim()||linking}>{linking?(isEn?'Adding…':'新增中…'):(isEn?'Add policy':'新增保單')}</Btn>
          </div>
        </Card>}
      </div>

      {/* Pending-review/unread quick links - the only part of the old
          "Where you stand" summary that wasn't already redundant with the
          detailed policy cards just above (those already show each
          policy's own status in full). No coverage and nothing pending -
          a real empty state instead of nothing at all. */}
      {heldPolicies.length===0&&lapsedPolicies.length===0&&coverageSummary.pendingCount===0&&coverageSummary.unreadCount===0&&<div style={{margin:'0 16px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'14px',padding:'20px 16px',textAlign:'center',fontSize:'12px',color:C.textSub}}>{isEn?'No coverage on file yet - browse Compare plans, or add a policy you already hold above.':'暫無保障記錄 - 可瀏覽比較計劃,或於上方新增您已持有的保單。'}</div>}
      </>}

      {/* ── PLANS & COMPARISON ── */}
      {tab==='plans'&&<>
        <div style={{display:'flex',justifyContent:'flex-end',margin:'16px 16px 0'}}>
          <div onClick={()=>setPlansRefreshKey(k=>k+1)} style={{fontSize:'11px',color:__theme.accent,cursor:'pointer'}}>{plansLoading?'Refreshing…':'↻ Refresh plans'}</div>
        </div>
        {/* How Medsa connects patients to insurers — neutral comparison, not advice */}
        <div style={{margin:'10px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'14px 16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.navy,marginBottom:'6px'}}>◈ {isEn?'How Medsa connects you to insurers':'Medsa如何連接您與保險公司'}</div>
          <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.7}}>
            {isEn
              ? 'Medsa is designed to filter plans against your verified health records once insurers have signed on — for now, this shows a general comparison across available plans, not a personalised match. No questionnaires, no cold calls. This is a neutral comparison, not personal advice; you decide what fits. When you inquire, your details are forwarded directly to the insurer or a licensed intermediary. Once insurers integrate with Medsa, personalised filtering, agent assignment, claims, and status updates will all work automatically — one place for everything health.'
              : 'Medsa的設計目標是在保險公司完成系統整合後,根據您已核實的健康記錄篩選方案——目前顯示的是各方案的一般比較,並非個人化配對。無需填寫問卷,亦無需接聽推銷電話。這是中立的比較,並非個人建議;最終選擇由您決定。當您提出查詢後,您的資料將直接轉發予保險公司或持牌中介人。一旦保險公司與Medsa完成系統整合,個人化篩選、代理人分配、索償及狀態更新將自動運作——所有健康相關事務,一站式處理。'}
          </div>
        </div>

        <div style={{margin:'10px 16px 0',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'14px',padding:'14px 16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:__theme.accent,marginBottom:'4px'}}>◈ {isEn?'Plan comparison, not advice':'方案比較,並非建議'}</div>
          <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>{isEn?'Plans are filtered against your verified health records and shown with the criteria they meet. Medsa doesn’t rank plans or tell you which is "best" — that’s a decision for you or a licensed agent. Sponsored plans are clearly labelled and filtered the same way as any other plan.':'方案根據您已核實的健康記錄篩選,並列明其符合的條件。Medsa不會為方案排名,亦不會告知何者「最佳」——此決定應由您或持牌代理人作出。贊助方案會清楚標示,並與其他方案採用相同的篩選方式。'}</div>
        </div>

        {/* "Find me a plan" (aq2-09) - guided entry matching the original
            design intent: declare once, consent to screening, get matched
            recommendations up front instead of browsing every plan blind.
            Patients are still welcome to browse the full list below either
            way - this is an addition, not a gate. */}
        <div style={{margin:'10px 16px 0'}}>
          {!findPlanOpen
            ? <Btn variant="primary" style={{width:'100%'}} onClick={()=>setFindPlanOpen(true)}>✨ {isEn?'Find me a plan':'為我配對方案'}</Btn>
            : <Card style={{padding:'16px'}}>
                <div style={{fontSize:'13px',fontWeight:600,marginBottom:'10px'}}>{isEn?'Find me a plan':'為我配對方案'}</div>
                {!findPlanResults ? <>
                  {/* Was its own re-asked-every-time checkbox (default off);
                      now reflects the standing Settings preference instead
                      (default on, see EditProfileScreen) - one line here
                      rather than asking again on every search. */}
                  <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>
                    {patient.history_matching_enabled !== false
                      ? (isEn?'Your visit history on this platform will be checked against every plan\'s coverage, as set in your Settings.':'您在平台上的就診記錄將與各方案的保障範圍核對，設定見您的Settings。')
                      : (isEn?'Visit history is off in your Settings - matching will only use what you select below.':'您的Settings已關閉就診記錄配對 - 配對只會根據下方所選項目。')}
                  </div>
                  <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{isEn?'Do any of these apply to you?':'以下是否適用於您?'}</div>
                  <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'14px'}}>
                    {[...new Set(plans.flatMap(p=>p.criteria||[]))].slice(0,20).concat(['Smoker','Heavy alcohol use','High-risk occupation or hobby','Family history of a serious condition']).map(c=>(
                      <span key={c} onClick={()=>setFindPlanConditions(prev=>prev.includes(c)?prev.filter(x=>x!==c):[...prev,c])} style={{fontSize:'11px',padding:'5px 10px',borderRadius:'20px',cursor:'pointer',background:findPlanConditions.includes(c)?__theme.accent:C.card,color:findPlanConditions.includes(c)?'#fff':C.textSub,border:`0.5px solid ${findPlanConditions.includes(c)?__theme.accent:C.border}`}}>{c}</span>
                    ))}
                  </div>
                  <div style={{display:'flex',gap:'8px'}}>
                    <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>{setFindPlanOpen(false);setFindPlanConditions([])}}>{isEn?'Cancel':'取消'}</Btn>
                    <Btn variant="primary" style={{flex:1,fontSize:'12px'}} disabled={findPlanLoading} onClick={async()=>{
                      setFindPlanLoading(true)
                      const res = await fetch('/api/patient/find_me_a_plan', {
                        method:'POST', headers:{'Content-Type':'application/json'},
                        body: JSON.stringify({ patientId: patient.id, declaredConditions: findPlanConditions, consentHistoryShared: patient.history_matching_enabled !== false }),
                      })
                      const data = await res.json()
                      setFindPlanResults(data.matches||[])
                      setFindPlanLoading(false)
                    }}>{findPlanLoading?(isEn?'Matching…':'配對中…'):(isEn?'Show my matches':'顯示配對結果')}</Btn>
                  </div>
                </> : <>
                  {findPlanResults.length===0
                    ? <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'12px'}}>{isEn?'No automated match right now - browse the full list below, or talk to an agent from any plan.':'暫時未有自動配對結果 - 可瀏覽下方完整列表,或聯絡任何方案的代理。'}</div>
                    : <div style={{marginBottom:'12px'}}>
                        {findPlanResults.map(m=>{
                          const idx = plans.findIndex(p=>p.id===m.planId)
                          return (
                            <div key={m.planId} style={{display:'flex',justifyContent:'space-between',alignItems:'center',padding:'10px 12px',background:C.beige,borderRadius:'8px',marginBottom:'6px'}}>
                              <div>
                                <div style={{fontSize:'12px',fontWeight:600}}>{m.planName}</div>
                                <div style={{fontSize:'11px',color:C.textMuted}}>{m.companyName}{m.quotedPremium!=null?` · HK$${m.quotedPremium}/mo`:''}</div>
                              </div>
                              {/* Confirmed dead code found & removed this round: this
                                  used to open an inline declaration form that no
                                  longer exists (and, it turned out, never actually
                                  rendered even before removal) - a result here now
                                  goes straight to the plan's own real page, same as
                                  every other "view a specific plan" entry point. */}
                              {idx>=0&&<Btn style={{fontSize:'11px',padding:'6px 12px'}} onClick={()=>{
                                viewPlanById(m.planId)
                                setFindPlanOpen(false); setFindPlanResults(null)
                              }}>{isEn?'View':'查看'}</Btn>}
                            </div>
                          )
                        })}
                      </div>}
                  <Btn style={{width:'100%',fontSize:'12px'}} onClick={()=>{setFindPlanResults(null)}}>{isEn?'Start over':'重新開始'}</Btn>
                </>}
              </Card>}
        </div>

        <SecLabel>{isEn?'Plans matching your profile':'符合您狀況的計劃'}</SecLabel>
        {plansLoading&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'12px'}}>{isEn?'Loading plans…':'載入計劃中…'}</div>}
        {!plansLoading&&plans.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'12px'}}>{isEn?'No plans available yet.':'暫無可用計劃。'}</div>}
        {!plansLoading&&plans.length>0&&visiblePlans.length===0&&<div style={{textAlign:'center',padding:'20px',color:C.textMuted,fontSize:'12px'}}>{isEn?`No plans match "${planSearch}".`:`沒有符合「${planSearch}」的計劃。`}</div>}
        {!plansLoading&&visiblePlans.map((plan,i)=>(
          <Card key={i} style={{padding:'14px 16px'}}>
            {plan.sponsored&&plan.sponsorThumbnailUrl&&<img src={plan.sponsorThumbnailUrl} alt="" style={{width:'100%',height:100,objectFit:'cover',borderRadius:'10px',marginBottom:'10px'}}/>}
            <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'8px'}}>
              <div style={{flex:1}}>
                <div style={{display:'flex',alignItems:'center',gap:'6px',marginBottom:'4px'}}>
                  {plan.isMatched&&<span style={{fontSize:'10px',background:__theme.accentLight,color:__theme.accent,padding:'1px 7px',borderRadius:'20px',fontWeight:600}}>{isEn?'Matches your records':'符合您的記錄'}</span>}
                  {plan.sponsored&&<span style={{fontSize:'10px',background:C.amberLight,color:C.amber,padding:'1px 7px',borderRadius:'20px',fontWeight:600}}>{isEn?'Sponsored':'贊助'}</span>}
                  <span style={{fontSize:'10px',background:C.card,color:C.textSub,padding:'1px 7px',borderRadius:'20px'}}>{pt(plan.type)}</span>
                </div>
                <div style={{fontSize:'15px',fontWeight:700}}>{plan.name}</div>
                <div style={{fontSize:'12px',color:C.textSub}}>{plan.company}</div>
                {plan.suitability&&<div style={{fontSize:'11px',color:plan.suitability.verdict==='suitable'?C.green:C.amber,marginTop:'3px'}}>{plan.suitability.verdict==='suitable'?'✓ ':'⚠ '}{plan.suitability.reason}</div>}
              </div>
              <div style={{textAlign:'right',flexShrink:0}}>
                {plan.priceUnavailable
                  ? <div style={{fontSize:'11px',color:C.textMuted}}>{plan.noTiersAtAll
                      ? (isEn?'Not sold through Medsa - contact the insurer directly':'Medsa不銷售此計劃 - 請直接聯絡保險公司')
                      : (isEn?'No pricing for your age':'無您年齡的價格')}</div>
                  : <>
                      <div style={{fontSize:'14px',fontWeight:700,color:C.navy}}>HK${plan.price}{isEn?'/mo':'/月'}</div>
                      <div style={{fontSize:'11px',color:C.textMuted}}>{isEn?'Annual limit':'年度限額'}: HK${plan.limit}</div>
                    </>}
              </div>
            </div>
            {plan.sponsored&&plan.sponsorDescription&&<div style={{fontSize:'12px',color:C.text,marginBottom:'10px',lineHeight:1.5}}>{plan.sponsorDescription}</div>}
            {/* Objective criteria met - no ranking, no score */}
            <div style={{display:'flex',flexWrap:'wrap',gap:'6px',marginBottom:'10px'}}>
              {plan.criteria.map(c=><span key={c} style={{fontSize:'11px',background:C.card,color:C.textSub,padding:'3px 10px',borderRadius:'20px'}}>{pt(c)}</span>)}
            </div>
            {/* Real rebuild: this card is now just for browsing/comparing -
                declaring and quoting happens on the plan's own dedicated
                page (PlanDetailFlow.jsx), opened by "View plan" below.
                Everything that used to live inline here (the consent+
                condition-chip form, the result card, the inline buy
                panel) moved there as a real multi-step flow. Held-plan
                and requires-agent messaging still shown here since
                they're about browsing, not declaring. Tapping the card
                goes straight to the plan's own page - no separate
                "see details" step first. */}
            {heldPolicies.some(hp=>hp.plan_id===plan.id)
              ? <div style={{background:C.beige,borderRadius:'8px',padding:'10px 12px',fontSize:'11px',color:C.textSub,lineHeight:1.5,marginBottom:'10px'}}>{isEn?'✓ You already hold this plan.':'✓ 您已持有此計劃。'}</div>
              : <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'6px',lineHeight:1.4}}>{isEn?`${plan.company} takes inquiries for this plan through an agent.`:`${plan.company}透過代理接受此計劃的查詢。`}</div>}
            <div style={{display:'flex',gap:'8px'}}>
              <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>setViewingPlanIndex(i)}>View plan →</Btn>
              {/* Compare (new) - a third optional action alongside
                  browsing and the AI match above: pick a few plans, see
                  them side by side, instead of opening each one's own
                  page. Capped at 4 so the table stays legible. */}
              <Btn style={{flexShrink:0,fontSize:'12px',padding:'0 12px',background:compareIds.includes(plan.id)?__theme.accent:undefined,color:compareIds.includes(plan.id)?'#fff':undefined}} onClick={()=>toggleCompare(plan.id)}>{compareIds.includes(plan.id)?(isEn?'✓ Comparing':'✓ 已加入比較'):(isEn?'+ Compare':'+ 比較')}</Btn>
            </div>
          </Card>
        ))}
        {/* Floating bar only while 2+ plans are picked - comparing just
            one is the same as viewing its own page. */}
        {compareIds.length>=2&&<div style={{position:'sticky',bottom:'70px',zIndex:5,margin:'10px 16px',background:C.navy,borderRadius:'12px',padding:'12px 16px',display:'flex',justifyContent:'space-between',alignItems:'center',boxShadow:'0 4px 16px rgba(0,0,0,0.2)'}}>
          <div style={{fontSize:'12px',color:'#fff',fontWeight:600}}>{isEn?`${compareIds.length} plans selected`:`已選擇${compareIds.length}個計劃`}</div>
          <div style={{display:'flex',gap:'8px'}}>
            <span onClick={()=>setCompareIds([])} style={{fontSize:'12px',color:'rgba(255,255,255,0.7)',cursor:'pointer',padding:'6px 4px'}}>{isEn?'Clear':'清除'}</span>
            <Btn variant="primary" style={{fontSize:'12px',padding:'7px 14px'}} onClick={()=>setCompareOpen(true)}>{isEn?'Compare':'比較'}</Btn>
          </div>
        </div>}

        {/* Search all plans */}
        <SecLabel>{isEn?'Search all plans':'搜尋所有計劃'}</SecLabel>
        <div style={{padding:'0 16px 10px'}}>
          <div style={{position:'relative',display:'flex',alignItems:'center'}}>
            <span style={{position:'absolute',left:'10px',fontSize:'16px',color:__theme.accent}}>◎</span>
            <input value={planSearch} onChange={e=>setPlanSearch(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'10px 12px 10px 34px',fontSize:'13px',background:C.cream,outline:'none',fontFamily:'inherit'}} placeholder={isEn?'Search e.g. dental, travel, critical illness…':'按關鍵字搜尋…'}/>
          </div>
        </div>
        <div style={{padding:'0 16px 16px'}}>
          <div style={{background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.brown,lineHeight:1.6}}>
            ◇ {isEn
              ? "Sponsored plans are clearly labelled and filtered the same way as any other plan — sponsorship never changes what's shown. This is a comparison tool, not financial advice. Medsa earns a referral fee from insurers or licensed intermediaries for enquiries sent through this screen."
              : '贊助方案會清楚標示,並與其他方案採用相同的篩選方式——贊助狀態不會影響顯示內容。此為比較工具,並非財務建議。Medsa會就透過此頁面發出的查詢,向保險公司或持牌中介人收取轉介費用。'}
          </div>
        </div>
      </>}

      {/* ── MY INQUIRIES ── */}
      {tab==='inquiries'&&<MyInquiriesTab isEn={isEn} patient={patient} onViewPlan={viewPlanById} initialExpandedId={deepLinkInquiryId||localJumpId} onConsumeDeepLink={()=>{onConsumeInquiryDeepLink&&onConsumeInquiryDeepLink();setLocalJumpId(null)}}/>}

      {/* ── CLAIMS ── */}
      {tab==='claims'&&<ClaimsTab isEn={isEn} claims={claims} patient={patient} records={records} activePolicy={activePolicy} heldPolicies={heldPolicies}/>}

      {/* ── DOCUMENT PREP ── */}
      {tab==='documents'&&<DocumentPrepTab isEn={isEn} patient={patient} records={records}/>}

      {/* ── AGENT RATINGS ── */}
      {tab==='agents'&&<>
        <div style={{margin:'16px 16px 0',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'14px 16px'}}>
          <div style={{fontSize:'13px',fontWeight:600,color:C.navy,marginBottom:'6px'}}>◈ Agent ratings — coming with insurer integration</div>
          <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.7}}>
            Once your insurer integrates with Medsa, verified agents will appear here with ratings, languages, specialties, and availability. You will be able to browse, choose, and switch agents directly. All ratings are anonymous and based on verified interactions only.
          </div>
        </div>

        {/* Anonymous feedback explainer */}
        <SecLabel>{isEn?'How feedback works':'如何提交評價'}</SecLabel>
        <Card style={{padding:'14px 16px'}}>
          {[
            {icon:'◎',title:'Anonymous by default',body:'Your name is never attached to ratings or comments. Agents and insurers cannot identify who left feedback.'},
            {icon:'◈',title:'Verified interactions only',body:'You can only rate an agent after a confirmed interaction — prevents fake reviews.'},
            {icon:'◇',title:'Separate from complaints',body:'Ratings are public and anonymous. Formal complaints are named, private, and go to the insurer and Medsa support.'},
          ].map((item,i,arr)=>(
            <div key={i} style={{display:'flex',gap:'12px',padding:'10px 0',borderBottom:i<arr.length-1?`0.5px solid ${C.border}`:'none'}}>
              <span style={{fontSize:'18px',color:__theme.accent,flexShrink:0}}>{item.icon}</span>
              <div><div style={{fontSize:'13px',fontWeight:500,marginBottom:'3px'}}>{item.title}</div><div style={{fontSize:'12px',color:C.textSub,lineHeight:1.5}}>{item.body}</div></div>
            </div>
          ))}
        </Card>

        {/* Preview of what agent ratings will look like */}
        <SecLabel>{isEn?'Preview — agent ratings once live':'預覽 — 代理人評分上線後'}</SecLabel>
        <div style={{margin:'0 16px',background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'14px',padding:'16px',opacity:0.6}}>
          <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'12px',textAlign:'center',fontStyle:'italic'}}>This is a preview — agent profiles will be verified and live once your insurer integrates with Medsa</div>
          {[
            {init:'張',name:'Agent A',company:'AIA',rating:4.9,reviews:62,spec:'Health + critical illness',langs:['廣東話','English'],avail:'Available'},
            {init:'李',name:'Agent B',company:'Prudential',rating:4.8,reviews:41,spec:'Family & travel plans',langs:['English','普通話'],avail:'Busy'},
          ].map((a,i)=>(
            <div key={i} style={{display:'flex',gap:'12px',alignItems:'center',padding:'10px 0',borderTop:i>0?`0.5px solid ${C.border}`:'none'}}>
              <div style={{width:40,height:40,borderRadius:'10px',background:__theme.accentLight,color:__theme.accent,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'16px',fontWeight:600,flexShrink:0}}>{a.init}</div>
              <div style={{flex:1}}>
                <div style={{fontSize:'13px',fontWeight:500}}>{a.name}</div>
                <div style={{fontSize:'11px',color:C.textSub}}>{a.company} · {a.spec}</div>
                <div style={{fontSize:'12px',color:'#d4a017'}}>{'★'.repeat(Math.round(a.rating))} <span style={{fontSize:'11px',color:C.textMuted}}>{a.rating} ({a.reviews})</span></div>
                <div style={{display:'flex',gap:'4px',marginTop:'4px',flexWrap:'wrap'}}>
                  {a.langs.map(l=><span key={l} style={{fontSize:'10px',background:__theme.accentLight,color:__theme.accent,padding:'1px 7px',borderRadius:'20px'}}>{l}</span>)}
                  <span style={{fontSize:'10px',background:a.avail==='Available'?__theme.accentLight:C.amberLight,color:a.avail==='Available'?__theme.accent:C.amber,padding:'1px 7px',borderRadius:'20px'}}>{a.avail}</span>
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Anonymous feedback form — available now for patients who have interacted */}
        <SecLabel>{isEn?'Leave anonymous feedback':'留下匿名評價'}</SecLabel>
        <Card style={{padding:'16px'}}>
          {worksWithAgentsLoading&&<div style={{textAlign:'center',padding:'10px',color:C.textMuted,fontSize:'12px'}}>Loading…</div>}
          {!worksWithAgentsLoading&&!feedbackSubmitted&&worksWithAgents.length===0&&
            <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.5,textAlign:'center',padding:'10px 0'}}>You haven't worked with an agent through Medsa yet - feedback opens up once you have a real policy with one.</div>}
          {!worksWithAgentsLoading&&!feedbackSubmitted&&worksWithAgents.length>0&&<>
            <div style={{fontSize:'13px',color:C.textSub,marginBottom:'12px',lineHeight:1.5}}>Had a recent interaction with an agent through Medsa? Leave anonymous feedback — your identity will never be revealed.</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>Which agent?</div>
            <div style={{display:'flex',flexDirection:'column',gap:'6px',marginBottom:'12px'}}>
              {worksWithAgents.map(a=>(
                <div key={a.id} onClick={()=>setSelectedFeedbackAgentId(a.id)} style={{padding:'10px 12px',borderRadius:'8px',border:`1.5px solid ${selectedFeedbackAgentId===a.id?__theme.accent:C.border}`,background:selectedFeedbackAgentId===a.id?__theme.accentXLight:C.cream,cursor:'pointer',fontSize:'13px',fontWeight:selectedFeedbackAgentId===a.id?600:400}}>{a.name}</div>
              ))}
            </div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'8px'}}>Your rating:</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
              {[1,2,3,4,5].map(n=><div key={n} onClick={()=>setAnonRating(n)} style={{flex:1,textAlign:'center',fontSize:'24px',cursor:'pointer',opacity:anonRating&&anonRating>=n?1:0.25}}>★</div>)}
            </div>
            <textarea value={feedbackText} onChange={e=>setFeedbackText(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px',fontSize:'13px',background:C.beige,outline:'none',fontFamily:'inherit',resize:'none',marginBottom:'10px'}} rows={3} placeholder="Optional comment — anonymous, never attributed to you…"/>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>◇ Your name and account details are never stored with this feedback.</div>
            <Btn variant="primary" style={{width:'100%'}} disabled={!anonRating||!selectedFeedbackAgentId||feedbackSubmitting} onClick={handleSubmitFeedback}>{feedbackSubmitting?'Submitting…':'Submit anonymously'}</Btn>
          </>}
          {feedbackSubmitted&&<>
            <div style={{textAlign:'center',padding:'16px 0'}}>
              <div style={{fontSize:'28px',marginBottom:'10px'}}>✓</div>
              <div style={{fontSize:'14px',fontWeight:600,color:__theme.accent,marginBottom:'6px'}}>Feedback submitted anonymously</div>
              <div style={{fontSize:'12px',color:C.textSub,lineHeight:1.6}}>Thank you. Your feedback helps other patients make informed choices. It will appear on the agent's public profile once insurer integration is live.</div>
            </div>
          </>}
        </Card>

        {/* Complaint vs feedback distinction */}
        <div style={{margin:'0 16px 16px',background:C.brownLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',padding:'12px 14px',fontSize:'12px',color:C.brown,lineHeight:1.6}}>
          ◇ <strong>Feedback is anonymous and public.</strong> If you need to raise a formal complaint about an agent or insurer, use the Help section — complaints are named, private, and directed to Medsa support and the relevant insurer.
        </div>
      </>}
    </div>
  )
}

// Real WHO Child Growth Standards percentile curves (3rd/15th/50th/85th/97th)
// as five thin reference lines - the familiar shape of an actual printed
// growth chart, not a shaded band - with the child's own measurements as
// the one accent-colored series on top. No preterm correction (see
// lib/whoGrowth.js) - every percentile here assumes a full-term birth.
function WhoGrowthChart({ logs, valueKey, indicator, sex, dobISO, unit, accentColor, isEn }) {
  const points = logs.filter(g=>g[valueKey]!=null).map(g=>({ ageDays: ageDaysBetween(dobISO, g.recorded_at), value: g[valueKey] }))
  if (!sex) return <div style={{fontSize:'11px',color:C.textMuted,padding:'16px 0',textAlign:'center'}}>{isEn?"Set this profile's sex (Account Settings) to see the WHO percentile chart.":'請在帳戶設定中設定性別以查看WHO生長百分比圖。'}</div>
  if (points.length===0) return <div style={{fontSize:'11px',color:C.textMuted,padding:'16px 0',textAlign:'center'}}>{isEn?'No entries yet':'暫無記錄'}</div>

  const todayAgeDays = ageDaysBetween(dobISO, new Date().toISOString().slice(0,10))
  const maxAgeDays = Math.max(todayAgeDays, ...points.map(p=>p.ageDays), 30)
  const bands = percentileBands(indicator, sex, maxAgeDays, 24)

  const W=300, H=150, padL=4, padR=26, padT=10, padB=18
  const allVals = [...bands.flatMap(b=>[b.p3,b.p97]), ...points.map(p=>p.value)]
  const minV = Math.min(...allVals), maxV = Math.max(...allVals)
  const vRange = (maxV-minV) || 1
  const sx = ageDays => padL + (ageDays/maxAgeDays)*(W-padL-padR)
  const sy = v => H-padB - ((v-minV)/vRange)*(H-padT-padB)

  const bandLine = key => bands.map((b,i)=>`${i===0?'M':'L'}${sx(b.ageDays)},${sy(b[key])}`).join(' ')
  const childPath = points.map((p,i)=>`${i===0?'M':'L'}${sx(p.ageDays)},${sy(p.value)}`).join(' ')
  const monthGridlines = [0,6,12,24,36,48,60].filter(m=>m*30.44<=maxAgeDays)

  return (
    <svg width="100%" height={H+14} viewBox={`0 0 ${W} ${H+14}`} preserveAspectRatio="none">
      {monthGridlines.map(m=>{
        const x = sx(m*30.44)
        return <g key={m}><line x1={x} y1={padT} x2={x} y2={H-padB} stroke={C.border} strokeWidth="1"/><text x={x} y={H+10} fontSize="8" fill={C.textMuted} textAnchor="middle">{m}mo</text></g>
      })}
      {['p3','p15','p50','p85','p97'].map(key=>(
        <g key={key}>
          <path d={bandLine(key)} fill="none" stroke={C.border} strokeWidth="1"/>
          <text x={W-padR+3} y={sy(bands[bands.length-1][key])+3} fontSize="7.5" fill={C.textMuted}>{key.slice(1)}</text>
        </g>
      ))}
      <path d={childPath} fill="none" stroke={accentColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
      {points.map((p,i)=><circle key={i} cx={sx(p.ageDays)} cy={sy(p.value)} r="4" fill={accentColor} stroke="#fff" strokeWidth="2"/>)}
      <text x={padL} y={padT-2} fontSize="8" fill={C.textMuted}>{Math.round(maxV*10)/10}{unit}</text>
      <text x={padL} y={H-padB+8} fontSize="8" fill={C.textMuted}>{Math.round(minV*10)/10}{unit}</text>
    </svg>
  )
}

const FEEDING_TYPES = [
  { value: 'breast', label: { en: 'Breast', zh: '母乳' } },
  { value: 'formula', label: { en: 'Formula', zh: '配方奶' } },
  { value: 'solid', label: { en: 'Solid food', zh: '固體食物' } },
]

// Growth + feeding tracking, framed as Medsa's digital equivalent of the
// Hong Kong Maternal & Child Health Centre "Blue Book" - that booklet's
// own three pillars are growth charts, feeding/development notes, and
// vaccination records. Vaccinations already live in RecordsScreen (the
// "History, vaccinations, share" tile) - this screen covers the other
// two and links across rather than duplicating that part.
// The real Hong Kong Department of Health (MCHC "Blue Book") milestone
// table, as given directly - not sourced from memory or guessed, so none
// of the WHO-growth-chart sourcing caution applies here. Domain labels
// match the DoH's own three categories.
const MILESTONES = [
  { key:'m02-motor', ageBand:{en:'0–2 Months',zh:'0–2個月'}, domain:{en:'Gross / Fine Motor Skills',zh:'大肌肉/小肌肉動作'}, en:'Holds head up briefly when on tummy; opens hands.', zh:'俯臥時能短暫抬頭;會張開手掌。' },
  { key:'m02-lang', ageBand:{en:'0–2 Months',zh:'0–2個月'}, domain:{en:'Hearing, Language & Vision',zh:'聽覺、語言與視覺'}, en:'Startles at loud noises; tracks objects with eyes; coos.', zh:'對大聲響有驚嚇反應;眼睛能追視物件;會發出咕咕聲。' },
  { key:'m02-social', ageBand:{en:'0–2 Months',zh:'0–2個月'}, domain:{en:'Social & Self-Care',zh:'社交與自理'}, en:'Smiles at primary caregivers (social smile).', zh:'會對主要照顧者微笑(社交性微笑)。' },

  { key:'m46-motor', ageBand:{en:'4–6 Months',zh:'4–6個月'}, domain:{en:'Gross / Fine Motor Skills',zh:'大肌肉/小肌肉動作'}, en:'Rolls over (front-to-back); reaches out and grasps objects with both hands.', zh:'會翻身(俯臥轉仰臥);會伸手並用雙手抓取物件。' },
  { key:'m46-lang', ageBand:{en:'4–6 Months',zh:'4–6個月'}, domain:{en:'Hearing, Language & Vision',zh:'聽覺、語言與視覺'}, en:'Turns head toward sounds; babble sounds ("ba-ba", "ma-ma").', zh:'會轉頭尋找聲源;發出"爸爸"、"媽媽"等疊音。' },
  { key:'m46-social', ageBand:{en:'4–6 Months',zh:'4–6個月'}, domain:{en:'Social & Self-Care',zh:'社交與自理'}, en:'Recognizes familiar faces; responds to own name.', zh:'認得熟悉的面孔;對自己的名字有反應。' },

  { key:'m912-motor', ageBand:{en:'9–12 Months',zh:'9–12個月'}, domain:{en:'Gross / Fine Motor Skills',zh:'大肌肉/小肌肉動作'}, en:'Sits unsupported; pulls self up to stand; uses pincer grasp (thumb and index finger).', zh:'能獨立坐穩;會拉扶站立;會用拇指和食指捏取物件。' },
  { key:'m912-lang', ageBand:{en:'9–12 Months',zh:'9–12個月'}, domain:{en:'Hearing, Language & Vision',zh:'聽覺、語言與視覺'}, en:'Understands simple words like "No" or "Bye-Bye"; says 1–2 simple words.', zh:'明白簡單字詞如"不"或"再見";會說1-2個簡單字詞。' },
  { key:'m912-social', ageBand:{en:'9–12 Months',zh:'9–12個月'}, domain:{en:'Social & Self-Care',zh:'社交與自理'}, en:'Waves goodbye; plays simple games like Peek-a-boo.', zh:'會揮手說再見;會玩簡單遊戲如躲貓貓。' },

  { key:'m1824-motor', ageBand:{en:'18–24 Months',zh:'18–24個月'}, domain:{en:'Gross / Fine Motor Skills',zh:'大肌肉/小肌肉動作'}, en:'Walks independently; kicks a ball; scribbles spontaneously.', zh:'能獨立行走;會踢球;會自發塗畫。' },
  { key:'m1824-lang', ageBand:{en:'18–24 Months',zh:'18–24個月'}, domain:{en:'Hearing, Language & Vision',zh:'聽覺、語言與視覺'}, en:'Uses 10+ words; points to objects/body parts when named; combines 2 words.', zh:'會說10個以上字詞;被問及會指出物件/身體部位;能組合2個字詞。' },
  { key:'m1824-social', ageBand:{en:'18–24 Months',zh:'18–24個月'}, domain:{en:'Social & Self-Care',zh:'社交與自理'}, en:'Uses a spoon/cup; imitates adult actions; shows independence.', zh:'會使用匙羹/杯子;會模仿大人動作;表現獨立性。' },

  { key:'m35y-motor', ageBand:{en:'3–5 Years',zh:'3–5歲'}, domain:{en:'Gross / Fine Motor Skills',zh:'大肌肉/小肌肉動作'}, en:'Runs smoothly, hops, stands on one foot; holds a pencil with a tripod grip.', zh:'能順暢跑動、單腳跳、單腳站立;能以三指握筆。' },
  { key:'m35y-lang', ageBand:{en:'3–5 Years',zh:'3–5歲'}, domain:{en:'Hearing, Language & Vision',zh:'聽覺、語言與視覺'}, en:'Speaks in full sentences; answers "Who/What/Where" questions clearly.', zh:'能說出完整句子;能清楚回答"誰/什麼/哪裡"等問題。' },
  { key:'m35y-social', ageBand:{en:'3–5 Years',zh:'3–5歲'}, domain:{en:'Social & Self-Care',zh:'社交與自理'}, en:'Dresses self; engages in cooperative group play; toilet trained.', zh:'能自行穿衣;能參與群體合作遊戲;已完成大小便訓練。' },
]
const MILESTONE_AGE_BANDS = [...new Set(MILESTONES.map(m=>m.ageBand.en))]

// gp-01 - primary (baby) tooth eruption tracker, ranges per the ADA's
// own MouthHealthy eruption chart (cross-checked against multiple
// pediatric dental sources for consistency, same "verified range, not
// guessed" rule as the growth percentiles and HKCIP schedule above).
// Grouped by tooth type rather than all 20 individual teeth - the left
// and right of a pair typically erupt within days of each other, and
// that's how a parent actually notices it, not clinical left/right
// charting. Framed as "typical," not a deadline - timing varies widely
// and isn't itself a sign of a problem.
// Redone per your call: 20 individually-tracked teeth (not 10 types
// mirrored into a paired visual), matching a real numbered dental chart
// - each tooth is its own tap target with its own record, left and
// right are genuinely separate, not two copies of one state. Typical
// eruption ranges are still per TYPE (a real eruption chart doesn't
// differentiate left vs right timing), just applied to both sides.
// Redone to actually trace your reference image, not approximate it:
// Redrawn to trace the user's reference chart directly (an open
// horseshoe per arch, not a closed oval - both arches are the SAME
// shape, just mirrored top/bottom): front teeth meet at the outer
// center (top of the upper arch, bottom of the lower arch) and the
// row sweeps down both sides to the molars, which sit at the open
// ends nearest the gap between the two arches. Three shape families -
// a teardrop "incisor" (with a small gumline crease, like the
// reference), a plain oval "canine", and a rounded square "molar"
// with an X-shaped fissure crack - and a pink gum band traced behind
// the row, same as the reference. Translucent fill (not a bare
// outline) before erupted, so an un-erupted tooth still reads as
// "there, just not in yet" rather than looking broken. Months fields
// back the opacity ramp once the first tooth is logged: a tooth with
// no individual record of its own fades toward full opacity as the
// child's age moves through its own typical ADA eruption window,
// instead of the whole set jumping to full opacity on one tap.
const TOOTH_TYPE_INFO = [
  { type:'central-incisor', en:'Central incisor', zh:'中切牙', upperTypical:'8–12 months', lowerTypical:'6–10 months', upperMonths:[8,12], lowerMonths:[6,10], shape:'incisor', w:18 },
  { type:'lateral-incisor', en:'Lateral incisor', zh:'側切牙', upperTypical:'9–13 months', lowerTypical:'10–16 months', upperMonths:[9,13], lowerMonths:[10,16], shape:'incisor', w:18 },
  { type:'canine', en:'Canine', zh:'犬齒', upperTypical:'16–22 months', lowerTypical:'17–23 months', upperMonths:[16,22], lowerMonths:[17,23], shape:'canine', w:19 },
  { type:'first-molar', en:'First molar', zh:'第一乳臼齒', upperTypical:'13–19 months', lowerTypical:'14–18 months', upperMonths:[13,19], lowerMonths:[14,18], shape:'molar', w:22 },
  { type:'second-molar', en:'Second molar', zh:'第二乳臼齒', upperTypical:'25–33 months', lowerTypical:'23–31 months', upperMonths:[25,33], lowerMonths:[23,31], shape:'molar', w:24 },
]
const TOOTH_TYPE_ORDER = TOOTH_TYPE_INFO.map(t=>t.type)
const TOOTH_TYPE_WIDTH = Object.fromEntries(TOOTH_TYPE_INFO.map(t=>[t.type,t.w]))
// Cumulative angle from each tooth's own width, so every tooth touches
// the next with no arbitrary gap - never hand-tuned degrees that can
// drift out of sync with the widths above.
const TOOTH_AVG_RADIUS = 70
const TOOTH_TYPE_ARC_DEGREES = (() => {
  const out = {}
  let cum = 0
  for (const t of TOOTH_TYPE_INFO) {
    const halfDeg = (t.w / TOOTH_AVG_RADIUS) * (180/Math.PI) / 2
    cum += halfDeg
    out[t.type] = cum
    cum += halfDeg
  }
  return out
})()
const TEETH = ['upper','lower'].flatMap(arch => ['left','right'].flatMap(side => TOOTH_TYPE_INFO.map(info => ({
  key: `${arch}-${side}-${info.type}`,
  en: `${side==='left'?'Left':'Right'} ${arch} ${info.en.toLowerCase()}`,
  zh: `${arch==='upper'?'上顎':'下顎'}${side==='left'?'左':'右'}${info.zh}`,
  typical: arch==='upper' ? info.upperTypical : info.lowerTypical,
  months: arch==='upper' ? info.upperMonths : info.lowerMonths,
  type: info.type, shape: info.shape,
}))))

// bb-01 - the real Hong Kong Childhood Immunisation Programme (HKCIP)
// schedule, transcribed verbatim from the user's own copy: "Updated
// schedule of the Hong Kong Childhood Immunisation Programme (HKCIP)
// recommended by the Scientific Committee on Vaccine Preventable
// Diseases of the Centre for Health Protection, Department of Health
// (as of 9 October 2024)". ageMonths is only set for the clean,
// birthday-math bands (Newborn through 18 months) - the Primary 1/5/6
// bands depend on Hong Kong school-year placement rules, not a fixed
// age in months, so those are left without a computed "due" date rather
// than guessing at school-year cutoff logic.
const HKCIP_SCHEDULE = [
  { ageMonths:0, ageLabel:{en:'Newborn',zh:'出生時'}, doses:[
    { key:'bcg', vaccine:{en:'B.C.G. Vaccine',zh:'卡介苗'}, dose:{en:'',zh:''} },
    { key:'hepb1', vaccine:{en:'Hepatitis B Vaccine',zh:'乙型肝炎疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
  ]},
  { ageMonths:1, ageLabel:{en:'1 month',zh:'1個月'}, doses:[
    { key:'hepb2', vaccine:{en:'Hepatitis B Vaccine',zh:'乙型肝炎疫苗'}, dose:{en:'Second dose',zh:'第二劑'} },
  ]},
  { ageMonths:2, ageLabel:{en:'2 months',zh:'2個月'}, doses:[
    { key:'dtapipv1', vaccine:{en:'DTaP-IPV Vaccine',zh:'白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
    { key:'pcv15-1', vaccine:{en:'15-valent Pneumococcal Conjugate Vaccine (PCV15)',zh:'15價肺炎球菌結合疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
  ]},
  { ageMonths:4, ageLabel:{en:'4 months',zh:'4個月'}, doses:[
    { key:'dtapipv2', vaccine:{en:'DTaP-IPV Vaccine',zh:'白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'Second dose',zh:'第二劑'} },
    { key:'pcv15-2', vaccine:{en:'15-valent Pneumococcal Conjugate Vaccine (PCV15)',zh:'15價肺炎球菌結合疫苗'}, dose:{en:'Second dose',zh:'第二劑'} },
  ]},
  { ageMonths:6, ageLabel:{en:'6 months',zh:'6個月'}, doses:[
    { key:'dtapipv3', vaccine:{en:'DTaP-IPV Vaccine',zh:'白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'Third dose',zh:'第三劑'} },
    { key:'hepb3', vaccine:{en:'Hepatitis B Vaccine',zh:'乙型肝炎疫苗'}, dose:{en:'Third dose',zh:'第三劑'} },
  ]},
  { ageMonths:12, ageLabel:{en:'12 months',zh:'12個月'}, doses:[
    { key:'mmr1', vaccine:{en:'MMR Vaccine (Measles, Mumps & Rubella)',zh:'麻疹、腮腺炎及德國麻疹混合疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
    { key:'pcv15-booster', vaccine:{en:'15-valent Pneumococcal Conjugate Vaccine (PCV15)',zh:'15價肺炎球菌結合疫苗'}, dose:{en:'Booster dose',zh:'加強劑'} },
    { key:'varicella1', vaccine:{en:'Varicella Vaccine',zh:'水痘疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
  ]},
  { ageMonths:18, ageLabel:{en:'18 months',zh:'18個月'}, doses:[
    { key:'dtapipv-booster', vaccine:{en:'DTaP-IPV Vaccine',zh:'白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'Booster dose',zh:'加強劑'} },
    { key:'mmrv2', vaccine:{en:'MMRV Vaccine (Measles, Mumps, Rubella & Varicella)',zh:'麻疹、腮腺炎、德國麻疹及水痘混合疫苗'}, dose:{en:'Second dose - children born on or after 1.7.2018, given at MCHC. Children born 1.1.2013-30.6.2018 instead receive this in Primary 1 via the School Immunisation Team.',zh:'第二劑 - 2018年7月1日或以後出生的兒童於母嬰健康院接種。2013年1月1日至2018年6月30日出生的兒童則於小學一年級由學校免疫注射小組接種。'} },
  ]},
  { ageMonths:null, ageLabel:{en:'Primary 1',zh:'小學一年級'}, doses:[
    { key:'dtapipv-p1', vaccine:{en:'DTaP-IPV Vaccine',zh:'白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'Booster dose',zh:'加強劑'} },
  ]},
  { ageMonths:null, ageLabel:{en:'Primary 5',zh:'小學五年級'}, doses:[
    { key:'hpv1', vaccine:{en:'9-valent Human Papillomavirus (HPV) Vaccine',zh:'9價人類乳頭瘤病毒疫苗'}, dose:{en:'First dose',zh:'第一劑'} },
  ]},
  { ageMonths:null, ageLabel:{en:'Primary 6',zh:'小學六年級'}, doses:[
    { key:'dtipv-p6', vaccine:{en:'Diphtheria (reduced dose), Tetanus, acellular Pertussis (reduced dose) & Inactivated Poliovirus Vaccine',zh:'低劇量白喉、破傷風、無細胞百日咳及不活化小兒麻痺混合疫苗'}, dose:{en:'Booster dose',zh:'加強劑'} },
    { key:'hpv2', vaccine:{en:'9-valent HPV Vaccine',zh:'9價人類乳頭瘤病毒疫苗'}, dose:{en:'Second dose',zh:'第二劑'} },
  ]},
]

// kp-06 - cow's milk-related symptom awareness checklist. Scoring
// criteria transcribed verbatim from the real published instrument you
// supplied as a PDF (Vandenplas et al., "Cow's Milk related Symptom
// Score: the update," submitted 2022) - not approximated, not from
// memory, same sourcing rule as the HKCIP schedule/EPDS text. Earlier
// research (Oct 21) found the original "detection engine" idea
// shouldn't be built at all - diagnosing a cow's milk allergy needs a
// supervised elimination diet + oral food challenge, which no amount of
// correlating logged data can substitute for. This stays a plain
// awareness/scoring checklist instead: it computes the same total score
// the source instrument defines, but never names a suspected condition,
// never correlates it against this patient's own other logged entries,
// and the interpretation text never goes further than the source's own
// two published bands - always "discuss with your doctor," never a
// verdict. Deliberately not branded with the source's own trademarked
// tool name/logo in the UI - the clinical scoring criteria are a
// published, citable methodology; the name and page layout belong to
// their publisher.
const MILK_SYMPTOM_OPTIONS = {
  crying: [
    { value:0, en:'≤1 hour/day', zh:'每天≤1小時' },
    { value:1, en:'1 to 1.5 hours/day', zh:'每天1至1.5小時' },
    { value:2, en:'1.5 to 2 hours/day', zh:'每天1.5至2小時' },
    { value:3, en:'2 to 3 hours/day', zh:'每天2至3小時' },
    { value:4, en:'3 to 4 hours/day', zh:'每天3至4小時' },
    { value:5, en:'4 to 5 hours/day', zh:'每天4至5小時' },
    { value:6, en:'≥5 hours/day', zh:'每天≥5小時' },
  ],
  regurgitation: [
    { value:0, en:'0 to 2 episodes/day', zh:'每天0至2次' },
    { value:1, en:'3 to 5 episodes, each under 5ml', zh:'3至5次,每次少於5毫升' },
    { value:2, en:'More than 5 episodes, each over 5ml', zh:'超過5次,每次超過5毫升' },
    { value:3, en:'More than 5 episodes (about half the feed) in under half of feeds', zh:'超過5次(約半份餵食量),少於一半餵食次數' },
    { value:4, en:'Continuous small regurgitations, 30+ min after each feed', zh:'每次餵食後持續少量溢奶,超過30分鐘' },
    { value:5, en:'Half to a full feed regurgitated, in at least half of feeds', zh:'至少一半餵食次數中,溢出半份至全份奶量' },
    { value:6, en:'A full feed regurgitated after every feeding', zh:'每次餵食後完全溢出' },
  ],
  stools: [
    { value:'formed', score:0, en:'Formed stools', zh:'成形大便' },
    { value:'hard', score:4, en:'Hard stools', zh:'硬便' },
    { value:'loose', score:4, en:'Loose stools', zh:'稀便' },
    { value:'watery', score:6, en:'Watery stools', zh:'水狀大便' },
  ],
  eczemaRegion: [
    { value:0, en:'Absent', zh:'沒有' },
    { value:1, en:'Mild', zh:'輕微' },
    { value:2, en:'Moderate', zh:'中度' },
    { value:3, en:'Severe', zh:'嚴重' },
  ],
  respiratory: [
    { value:0, en:'No respiratory symptoms', zh:'沒有呼吸道症狀' },
    { value:1, en:'Slight symptoms', zh:'輕微症狀' },
    { value:2, en:'Mild symptoms', zh:'輕度症狀' },
    { value:3, en:'Severe symptoms', zh:'嚴重症狀' },
  ],
}

function KidsGrowthScreen({ isEn, patient={}, onNav, onPatientUpdated }) {
  const __theme = useContext(ThemeContext)
  const [kidsTab,setKidsTab]=useState('growth')
  const [growthLogs,setGrowthLogs]=useState([])
  const [feedingLogs,setFeedingLogs]=useState([])
  const [milestoneChecks,setMilestoneChecks]=useState([])
  const [loading,setLoading]=useState(true)
  const [gForm,setGForm]=useState({ recordedAt: new Date().toISOString().slice(0,10), weightKg:'', heightCm:'', headCm:'' })
  const [fForm,setFForm]=useState({ type:'breast', amountMl:'', durationMin:'', note:'' })
  const [saving,setSaving]=useState(false)
  const [mchcForm,setMchcForm]=useState({ appointmentAt:'', note:'' })
  const [mchcJustAdded,setMchcJustAdded]=useState(false)
  const [symptomLogs,setSymptomLogs]=useState([])
  const [symptomForm,setSymptomForm]=useState({ temperatureC:'', symptoms:'', medicationGiven:'' })
  const [exportingSymptomPdf,setExportingSymptomPdf]=useState(false)
  const [diaperLogs,setDiaperLogs]=useState([])
  const [diaperNote,setDiaperNote]=useState('')
  const [scanningDiaperLabel,setScanningDiaperLabel]=useState(false)
  const [diaperLabelNotice,setDiaperLabelNotice]=useState(null) // {type:'flag'|'clear'|'error', text}
  const [scanningFeedLabel,setScanningFeedLabel]=useState(false)
  const [feedLabelNotice,setFeedLabelNotice]=useState(null)
  const [exportingErPdf,setExportingErPdf]=useState(false)
  const [scanningLabel,setScanningLabel]=useState(false)
  const [labelScanError,setLabelScanError]=useState('')
  const [labelScanFilled,setLabelScanFilled]=useState(false)
  const [sleepLogs,setSleepLogs]=useState([])
  const [sleepForm,setSleepForm]=useState({ sleepType:'nap' })
  const [sleepSession,setSleepSession]=useState(null) // {startedAt, sleepType} while a sleep is in progress
  const [sleepTick,setSleepTick]=useState(0) // forces a re-render every 30s so the live elapsed time moves
  const [immunizationChecks,setImmunizationChecks]=useState([])
  const [teethLog,setTeethLog]=useState([])
  const [selectedTooth,setSelectedTooth]=useState(null)
  const [milkChecks,setMilkChecks]=useState([])
  const [milkForm,setMilkForm]=useState({ crying:'', regurgitation:'', stools:'', eczemaHeadNeck:'', eczemaArmsLegs:'', urticaria:'', respiratory:'' })

  // Same flash fix as BumpHealthScreen - only the first load shows the
  // full "Loading…" screen, not every reload after an add/delete.
  async function load(isInitial=false) {
    if (!patient?.id) { setLoading(false); return }
    if (isInitial) setLoading(true)
    const [{ data: g }, { data: f }, { data: m }, { data: sym }, { data: diaper }, { data: sleep }, { data: imm }, { data: teeth }, { data: milk }] = await Promise.all([
      supabase.from('kids_growth_logs').select('*').eq('patient_id', patient.id).order('recorded_at',{ascending:true}),
      supabase.from('kids_feeding_logs').select('*').eq('patient_id', patient.id).order('fed_at',{ascending:false}).limit(30),
      supabase.from('kids_milestone_checks').select('*').eq('patient_id', patient.id),
      supabase.from('kids_symptom_logs').select('*').eq('patient_id', patient.id).order('recorded_at',{ascending:false}).limit(30),
      supabase.from('kids_diaper_logs').select('*').eq('patient_id', patient.id).order('logged_at',{ascending:false}).limit(30),
      supabase.from('kids_sleep_logs').select('*').eq('patient_id', patient.id).order('started_at',{ascending:false}).limit(30),
      supabase.from('kids_immunization_checks').select('*').eq('patient_id', patient.id),
      supabase.from('kids_teeth_log').select('*').eq('patient_id', patient.id),
      supabase.from('kids_milk_symptom_checks').select('*').eq('patient_id', patient.id).order('created_at',{ascending:false}).limit(10),
    ])
    setGrowthLogs(g||[])
    setFeedingLogs(f||[])
    setMilestoneChecks(m||[])
    setSymptomLogs(sym||[])
    setDiaperLogs(diaper||[])
    setSleepLogs(sleep||[])
    setImmunizationChecks(imm||[])
    setTeethLog(teeth||[])
    setMilkChecks(milk||[])
    setLoading(false)
  }
  useEffect(() => { load(true) }, [patient?.id])

  // bb-01 - the real HKCIP schedule you supplied, as a manual checklist
  // (not auto-matched against the generic vaccinations table - see the
  // migration note for why).
  async function toggleImmunizationDose(key) {
    if (isReadOnly) return
    const existing = immunizationChecks.find(c=>c.dose_key===key)
    if (existing) {
      await supabase.from('kids_immunization_checks').delete().eq('id', existing.id)
    } else {
      await supabase.from('kids_immunization_checks').insert({ patient_id: patient.id, dose_key: key })
    }
    load()
  }
  const ageInMonths = patient.date_of_birth ? (Date.now() - new Date(patient.date_of_birth)) / (1000*60*60*24*30.44) : null

  // Growth journal transition - the WHO percentile data this app bundles
  // (who-growth-standards) is the 0-5y WHO Child Growth Standards, not
  // the separate 5-19y WHO Growth Reference this app doesn't have.
  // growthPercentile() already silently clamps any age past 5 to the
  // 5-year boundary, which is just wrong, not "close enough" - so past
  // that point this screen stops showing percentile bands at all and
  // becomes a plain lifelong log instead (still logging height/weight
  // the whole way to adulthood, just without a misleading number).
  const ageDaysNow = patient.date_of_birth ? ageDaysBetween(patient.date_of_birth, new Date().toISOString().slice(0,10)) : null
  const pastWhoRange = ageDaysNow!=null && ageDaysNow > WHO_MAX_AGE_DAYS
  // Permanent read-only, your call - never auto-deleted. This flips true
  // once an admin has flagged this profile overdue (pending_deletion_at
  // set via medsa-admin's Adult Transfers sweep) AND the 30-day grace
  // window on that flag has passed - same condition medsa-admin's own
  // pastGraceWindow() checks, just read-only instead of delete-eligible.
  // Every write function below checks this first and no-ops if true;
  // the only way out is one of the 3 actions on Home's banner (transfer/
  // convert/export), none of which live in this component anymore.
  const isReadOnly = !!patient.pending_deletion_at // Per your call: the 30-day grace window after flagging is gone - locking now happens at 19 (a full year past 18), which is already a long warning period on its own, so read-only applies the moment pending_deletion_at is set, no further wait.
  const [showGrowthConfetti,setShowGrowthConfetti] = useState(false)
  useEffect(() => {
    if (pastWhoRange && patient.id && !patient.growth_journal_transition_seen_at) {
      setShowGrowthConfetti(true)
      supabase.from('patients').update({ growth_journal_transition_seen_at: new Date().toISOString() }).eq('id', patient.id).then(()=>onPatientUpdated&&onPatientUpdated())
    }
  }, [pastWhoRange, patient.id])
  const dueImmunizationBand = ageInMonths!=null ? HKCIP_SCHEDULE.find(band => band.ageMonths!=null && ageInMonths >= band.ageMonths && band.doses.some(d=>!immunizationChecks.some(c=>c.dose_key===d.key))) : null

  // Sleep log - the clearest gap against every benchmarked baby tracker
  // (BabyCenter, Ovia Parenting, etc.), which all log sleep alongside
  // feeding/diaper as a core entry. A live start/stop session, same
  // pattern as the kick counter (bump_kick_logs) - a parent starting this
  // the moment the baby falls asleep doesn't have to remember or re-enter
  // a time later, and the duration is computed automatically rather than
  // typed in.
  function startSleepSession() { if (isReadOnly) return; setSleepSession({ startedAt:new Date(), sleepType:sleepForm.sleepType }) }
  async function finishSleepSession() {
    if (!sleepSession || !patient?.id || isReadOnly) return
    setSaving(true)
    await supabase.from('kids_sleep_logs').insert({
      patient_id: patient.id,
      started_at: sleepSession.startedAt.toISOString(),
      ended_at: new Date().toISOString(),
      sleep_type: sleepSession.sleepType,
    })
    setSleepSession(null)
    await load(); setSaving(false)
  }
  async function deleteSleepLog(id) { if (isReadOnly) return; await supabase.from('kids_sleep_logs').delete().eq('id', id); load() }
  useEffect(() => {
    if (!sleepSession) return
    const interval = setInterval(() => setSleepTick(t=>t+1), 30000)
    return () => clearInterval(interval)
  }, [sleepSession])

  async function addDiaperLog(diaperType) {
    if (!patient?.id || isReadOnly) return
    await supabase.from('kids_diaper_logs').insert({ patient_id: patient.id, diaper_type: diaperType, note: diaperNote.trim()||null })
    setDiaperNote(''); setDiaperLabelNotice(null)
    load()
  }
  async function deleteDiaperLog(id) { if (isReadOnly) return; await supabase.from('kids_diaper_logs').delete().eq('id', id); load() }

  // Formula/diaper brand changes are exactly the kind of thing worth
  // flagging - a new formula or diaper brand can introduce an allergen
  // that wasn't a factor before. Reuses the same scan_ingredient_label
  // endpoint the Ingredient scan screen uses (same subscriber gate, same
  // check against this patient's own allergies/G6PD conditions on
  // file) rather than building a second OCR path - the note field is
  // then where the flag (or the all-clear) actually lands, right next
  // to the log entry it's about.
  async function scanProductLabelForAllergies(file) {
    if (!file || !patient?.id) return { error: isEn?'No patient selected.':'未選擇病人。' }
    try {
      const fileBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const res = await fetch('/api/patient/scan_ingredient_label', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ fileBase64, mediaType: file.type, patientId: patient.id }),
      })
      const json = await res.json()
      if (!res.ok) return { error: json.error || (isEn?'Could not read this label.':'無法讀取此標籤。') }
      return { flags: json.flags||[] }
    } catch {
      return { error: isEn?'Could not reach the server - try again.':'無法連接伺服器,請重試。' }
    }
  }
  function flagsToNoteText(flags) {
    return flags.map(f=>`⚠ ${f.ingredient} (${f.detail})`).join('; ')
  }
  async function handleScanFeedLabel(file) {
    if (!file) return
    setScanningFeedLabel(true); setFeedLabelNotice(null)
    const result = await scanProductLabelForAllergies(file)
    if (result.error) setFeedLabelNotice({ type:'error', text: result.error })
    else if (result.flags.length>0) {
      const flagText = flagsToNoteText(result.flags)
      setFForm(f => ({ ...f, note: f.note ? `${f.note} ${flagText}` : flagText }))
      setFeedLabelNotice({ type:'flag', text: isEn?'Flagged against what\'s on file - added to the note below.':'已對照檔案資料並標記 - 已加入下方備註。' })
    } else {
      setFeedLabelNotice({ type:'clear', text: isEn?'No conflicts found against what\'s on file.':'未發現與檔案資料衝突。' })
    }
    setScanningFeedLabel(false)
  }
  async function handleScanDiaperLabel(file) {
    if (!file) return
    setScanningDiaperLabel(true); setDiaperLabelNotice(null)
    const result = await scanProductLabelForAllergies(file)
    if (result.error) setDiaperLabelNotice({ type:'error', text: result.error })
    else if (result.flags.length>0) {
      const flagText = flagsToNoteText(result.flags)
      setDiaperNote(n => n ? `${n} ${flagText}` : flagText)
      setDiaperLabelNotice({ type:'flag', text: isEn?'Flagged against what\'s on file - added to the note below.':'已對照檔案資料並標記 - 已加入下方備註。' })
    } else {
      setDiaperLabelNotice({ type:'clear', text: isEn?'No conflicts found against what\'s on file.':'未發現與檔案資料衝突。' })
    }
    setScanningDiaperLabel(false)
  }

  // kp-05 - pediatric ER prep package: the same export mechanism as kp-04,
  // just a tighter 24-hour window and pulling in feeding + diaper output
  // too, since that's what an ER/urgent-care intake actually asks a
  // parent for ("when did they last eat/drink/wet a diaper") on top of
  // the fever/medication picture kp-04 already covers.
  async function downloadErPrepPackage() {
    if (!patient?.id) return
    setExportingErPdf(true)
    const YELLOW = [232,164,0]
    const cutoff = Date.now() - 24*60*60*1000
    const recentSymptoms = symptomLogs.filter(s => new Date(s.recorded_at).getTime() > cutoff)
    const recentFeeds = feedingLogs.filter(f => new Date(f.fed_at).getTime() > cutoff)
    const recentDiapers = diaperLogs.filter(d => new Date(d.logged_at).getTime() > cutoff)
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · ER / Urgent Care Prep - Last 24 Hours`
    drawPdfHeader(doc, pageWidth, subtitle, YELLOW)
    let y = 40

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Fever & medication (last 24h)', subtitle, accentColor: YELLOW,
      dateInstitution: `${patient.date_of_birth?`DOB ${new Date(patient.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} · `:''}Generated ${new Date().toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}`,
      details: recentSymptoms.length>0
        ? [...recentSymptoms].reverse().map(s=>[
            new Date(s.recorded_at).toLocaleString('en-HK',{hour:'2-digit',minute:'2-digit'}),
            [[s.temperature_c!=null?`${s.temperature_c}°C`:null, s.symptoms].filter(Boolean).join(' · ') || '—', s.medication_given].filter(Boolean).join('\n'),
          ])
        : [['No entries in the last 24 hours', '—']],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Feeding (last 24h)', subtitle, accentColor: YELLOW,
      dateInstitution: `${recentFeeds.length} feeding${recentFeeds.length===1?'':'s'} logged`,
      details: recentFeeds.length>0
        ? [...recentFeeds].reverse().map(f=>{
            const t = FEEDING_TYPES.find(t=>t.value===f.feeding_type)
            return [new Date(f.fed_at).toLocaleString('en-HK',{hour:'2-digit',minute:'2-digit'}), `${t?t.label.en:f.feeding_type}${f.amount_ml!=null?` · ${f.amount_ml}ml`:''}`]
          })
        : [['No feedings logged', '—']],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Diaper output (last 24h)', subtitle, accentColor: YELLOW,
      dateInstitution: `${recentDiapers.length} change${recentDiapers.length===1?'':'s'} logged`,
      details: recentDiapers.length>0
        ? [...recentDiapers].reverse().map(d=>[new Date(d.logged_at).toLocaleString('en-HK',{hour:'2-digit',minute:'2-digit'}), d.diaper_type||'—'])
        : [['No diaper changes logged', '—']],
    })

    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Kids-ER-Prep-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingErPdf(false)
  }

  // kp-04 - fever/symptom log a parent keeps at home, with a one-click
  // "doctor packet" PDF export of the recent entries for a private
  // pediatric visit. "Recent" = last 14 days, same cutoff a doctor would
  // actually want context on for an acute visit.
  async function addSymptomLog() {
    if (!patient?.id || isReadOnly || (!symptomForm.temperatureC && !symptomForm.symptoms)) return
    setSaving(true)
    await supabase.from('kids_symptom_logs').insert({
      patient_id: patient.id,
      temperature_c: symptomForm.temperatureC?Number(symptomForm.temperatureC):null,
      symptoms: symptomForm.symptoms||null,
      medication_given: symptomForm.medicationGiven||null,
    })
    setSymptomForm({ temperatureC:'', symptoms:'', medicationGiven:'' })
    await load(); setSaving(false)
  }
  async function deleteSymptomLog(id) { if (isReadOnly) return; await supabase.from('kids_symptom_logs').delete().eq('id', id); load() }

  const milkFormComplete = ['crying','regurgitation','stools','eczemaHeadNeck','eczemaArmsLegs','urticaria','respiratory'].every(k=>milkForm[k]!=='')
  async function saveMilkCheck() {
    if (!patient?.id || isReadOnly || !milkFormComplete || saving) return
    setSaving(true)
    const stoolOpt = MILK_SYMPTOM_OPTIONS.stools.find(o=>o.value===milkForm.stools)
    const scores = {
      crying_score: Number(milkForm.crying),
      regurgitation_score: Number(milkForm.regurgitation),
      stools_score: stoolOpt ? stoolOpt.score : 0,
      eczema_headneck_score: Number(milkForm.eczemaHeadNeck),
      eczema_armslegs_score: Number(milkForm.eczemaArmsLegs),
      urticaria_flag: milkForm.urticaria === 'yes',
      respiratory_score: Number(milkForm.respiratory),
    }
    const total = scores.crying_score + scores.regurgitation_score + scores.stools_score
      + scores.eczema_headneck_score + scores.eczema_armslegs_score + (scores.urticaria_flag?6:0) + scores.respiratory_score
    await supabase.from('kids_milk_symptom_checks').insert({ patient_id: patient.id, ...scores, total_score: total })
    setMilkForm({ crying:'', regurgitation:'', stools:'', eczemaHeadNeck:'', eczemaArmsLegs:'', urticaria:'', respiratory:'' })
    await load(); setSaving(false)
  }
  async function deleteMilkCheck(id) { if (isReadOnly) return; await supabase.from('kids_milk_symptom_checks').delete().eq('id', id); load() }

  // kp-02 - AI OCR for a photographed medication label, so "medication
  // given" doesn't have to be typed by hand. Only ever fills the text
  // field for the parent to review/edit before saving - never written to
  // the database directly, same posture as parse_plan_document.js.
  async function scanMedicationLabel(file) {
    if (!file) return
    setScanningLabel(true); setLabelScanError(''); setLabelScanFilled(false)
    try {
      const imageBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const res = await fetch('/api/kids/parse_medication_label', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64, mediaType: file.type }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Could not read this label')
      setSymptomForm(f => ({ ...f, medicationGiven: json.medicationText || f.medicationGiven }))
      setLabelScanFilled(true)
    } catch (e) {
      setLabelScanError(e.message)
    } finally {
      setScanningLabel(false)
    }
  }
  async function downloadDoctorPacket() {
    if (!patient?.id) return
    setExportingSymptomPdf(true)
    const YELLOW = [232,164,0]
    const recent = symptomLogs.filter(s => new Date(s.recorded_at).getTime() > Date.now() - 14*24*60*60*1000)
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Doctor Packet - Symptom & Fever Log`
    drawPdfHeader(doc, pageWidth, subtitle, YELLOW)
    let y = 40
    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Symptom & fever log (last 14 days)', subtitle, accentColor: YELLOW,
      dateInstitution: `${patient.date_of_birth?`DOB ${new Date(patient.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} · `:''}Generated ${new Date().toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`,
      details: recent.length>0
        ? [...recent].reverse().map(s=>[
            new Date(s.recorded_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),
            [[s.temperature_c!=null?`${s.temperature_c}°C`:null, s.symptoms].filter(Boolean).join(' · ') || '—', s.medication_given].filter(Boolean).join('\n'),
          ])
        : [['No entries in the last 14 days', '—']],
    })
    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Kids-Doctor-Packet-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingSymptomPdf(false)
  }

  // bb-02 - MCHC (Maternal and Child Health Centre) appointment reminders.
  // MCHC booking is a separate HK government system with no integration
  // here, so this was always just a parent-entered date, same as any
  // other manually-tracked reminder - it used to live in its own table
  // with its own add/view/delete UI, but since it's never actually
  // connected to anything, there was no real reason to keep it separate
  // from Calendar's generic "+ Add event" (patient_calendar_events).
  // This quick-add stays here for convenience (you're already looking
  // at immunisations/MCHC-adjacent stuff on this screen), writing
  // straight into that same shared table; Calendar is now the one place
  // to view, edit, or delete it afterward.
  async function addMchcAppointment() {
    if (!patient?.id || isReadOnly || !mchcForm.appointmentAt) return
    setSaving(true)
    // mchcForm.appointmentAt is a <input type="datetime-local"> value
    // ("YYYY-MM-DDTHH:MM") with no timezone of its own - `new Date(...)` on
    // that string is interpreted in the DEVICE's local timezone, the exact
    // root cause the appointment-booking time bug traced back to (see
    // lib/hkTime.js). An MCHC visit is a Hong Kong wall-clock time
    // regardless of what timezone the phone entering it happens to be set
    // to, so this goes through hkWallTimeToUTC like every other
    // date+time picked in this app.
    const [datePart, timePart] = mchcForm.appointmentAt.split('T')
    const [year, month, day] = datePart.split('-').map(Number)
    const [hour, minute] = (timePart||'00:00').split(':').map(Number)
    const appointmentAtUTC = hkWallTimeToUTC(year, month, day, hour, minute)
    await supabase.from('patient_calendar_events').insert({ patient_id: patient.id, title: isEn?'MCHC appointment':'母嬰健康院預約', event_at: appointmentAtUTC.toISOString(), note: mchcForm.note||null })
    setMchcForm({ appointmentAt:'', note:'' })
    setMchcJustAdded(true)
    setSaving(false)
  }

  async function toggleMilestone(key) {
    if (isReadOnly) return
    const existing = milestoneChecks.find(m=>m.milestone_key===key)
    if (existing) {
      await supabase.from('kids_milestone_checks').delete().eq('id', existing.id)
    } else {
      await supabase.from('kids_milestone_checks').insert({ patient_id: patient.id, milestone_key: key, achieved_at: new Date().toISOString().slice(0,10) })
    }
    await load()
  }

  // Simplified again per your call: logging every one of 20 teeth
  // erupting individually isn't how a parent actually tracks this - you
  // only really notice the FIRST tooth coming in, then the rest of the
  // set follows over the next couple years without anyone logging each
  // one by date. So eruption is now ONE milestone (which tooth, which
  // date) that's only ever recorded for whichever tooth you tap first;
  // from then on every tooth in TEETH displays as erupted by default
  // (hasAnyEruption below), with no row of its own needed. Falling out
  // is still tracked per-tooth, same as before, since that genuinely
  // does happen one at a time over years and is worth a real per-tooth
  // date - tapping a tooth once eruption has started logs ITS fall-out,
  // inserting a row for it if it never got one from the eruption step.
  // (loose_at stays in the DB, frozen not dropped - this sandbox's DROP
  // COLUMN hangs - just unused from here on.)
  const hasAnyEruption = teethLog.some(l=>l.erupted_at)
  const firstEruption = teethLog.filter(l=>l.erupted_at).sort((a,b)=>a.erupted_at.localeCompare(b.erupted_at))[0] || null
  const allFallenOut = hasAnyEruption && TEETH.every(t => teethLog.find(l=>l.tooth_key===t.key)?.lost_at)
  const [showTeethConfetti,setShowTeethConfetti] = useState(false)
  useEffect(() => {
    if (allFallenOut && patient.id && !patient.teeth_journey_complete_seen_at) {
      setShowTeethConfetti(true)
      supabase.from('patients').update({ teeth_journey_complete_seen_at: new Date().toISOString() }).eq('id', patient.id).then(()=>onPatientUpdated&&onPatientUpdated())
    }
  }, [allFallenOut, patient.id])
  const TOOTH_BASELINE_OPACITY = 0.18
  // A tooth with its own logged erupted_at is confirmed - full opacity,
  // no ramp. Any other tooth, once eruption has started, fades in
  // toward full opacity as the child's real age moves through that
  // tooth's own typical ADA window, rather than jumping straight to
  // "in" the instant any one tooth is confirmed.
  function toothOpacity(t, logged) {
    if (logged?.erupted_at) return 1
    if (!hasAnyEruption) return TOOTH_BASELINE_OPACITY
    if (ageInMonths==null || !t.months) return 1
    const [minM,maxM] = t.months
    const frac = (ageInMonths - minM) / (maxM - minM)
    return Math.min(1, Math.max(TOOTH_BASELINE_OPACITY, frac))
  }
  async function setToothStage(key, stage, dateStr) {
    if (isReadOnly) return
    const existing = teethLog.find(t=>t.tooth_key===key)
    const col = stage==='erupted' ? 'erupted_at' : 'lost_at'
    if (!existing) {
      await supabase.from('kids_teeth_log').insert({ patient_id: patient.id, tooth_key: key, [col]: dateStr })
    } else {
      await supabase.from('kids_teeth_log').update({ [col]: dateStr }).eq('id', existing.id)
    }
    await load()
  }
  // Undoing the first-tooth record resets eruption entirely (the whole
  // set goes back to "not in yet," since that one row is what triggers
  // it) - undoing a fall-out either clears just that date, or if the row
  // only ever existed for the fall-out (the common case now), removes
  // the row outright so nothing empty lingers.
  async function clearToothStage(key, stage) {
    if (isReadOnly) return
    const existing = teethLog.find(t=>t.tooth_key===key)
    if (!existing) return
    if (stage==='erupted') { await supabase.from('kids_teeth_log').delete().eq('id', existing.id) }
    else if (existing.erupted_at) { await supabase.from('kids_teeth_log').update({ lost_at:null }).eq('id', existing.id) }
    else { await supabase.from('kids_teeth_log').delete().eq('id', existing.id) }
    await load()
  }
  // Before any eruption is logged, tapping ANY tooth logs IT as the
  // first one through. Once eruption has started, tapping a
  // not-yet-fallen-out tooth logs its fall-out date instead.
  function handleToothTap(key) {
    setSelectedTooth(key)
    const today = new Date().toISOString().slice(0,10)
    if (!hasAnyEruption) { setToothStage(key,'erupted',today); return }
    const logged = teethLog.find(l=>l.tooth_key===key)
    if (!logged?.lost_at) setToothStage(key,'lost',today)
  }

  const [exportingPdf,setExportingPdf]=useState(false)
  // bb-04 - one PDF combining the two things a kindergarten/nursery
  // enrollment form actually asks for: proof of immunization and a
  // developmental summary. Vaccinations already exist generically in
  // Records; this is the first place that reads them specifically for
  // this child rather than the parent's own history.
  async function downloadEnrollmentSummary() {
    if (!patient?.id) return
    setExportingPdf(true)
    const { data: vacc } = await supabase.from('vaccinations').select('*').eq('patient_id', patient.id).order('date_given',{ascending:true})
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Kindergarten/Nursery Enrollment Summary`
    drawPdfHeader(doc, pageWidth, subtitle)
    let y = 40

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Immunization record',
      dateInstitution: `${patient.date_of_birth?`DOB ${new Date(patient.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} · `:''}As of ${new Date().toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`,
      details: (vacc||[]).length>0
        ? vacc.map(v=>[`${v.vaccine_name}${v.dose_label?` (${v.dose_label})`:v.dose_number?` (dose ${v.dose_number})`:''}`, v.date_given ? new Date(v.date_given).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}) + (v.institution?` · ${v.institution}`:'') : (v.status||'—')])
        : [['No vaccinations on file yet', '—']],
      subtitle,
    })

    for (const band of MILESTONE_AGE_BANDS) {
      const bandMilestones = MILESTONES.filter(m=>m.ageBand.en===band)
      const achievedCount = bandMilestones.filter(m=>milestoneChecks.some(c=>c.milestone_key===m.key)).length
      y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
        title: `Developmental milestones - ${band}`,
        dateInstitution: `${achievedCount}/${bandMilestones.length} achieved (HK DoH/MCHC standard)`,
        details: bandMilestones.map(m=>[m.domain.en, (milestoneChecks.some(c=>c.milestone_key===m.key)?'✓ ':'— ') + m.en]),
        subtitle,
      })
    }
    drawPdfFooter(doc, pageWidth, pageHeight)

    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Kids-Enrollment-Summary-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingPdf(false)
  }

  async function addGrowthLog() {
    if (!patient?.id || isReadOnly || !gForm.recordedAt) return
    setSaving(true)
    await supabase.from('kids_growth_logs').insert({
      patient_id: patient.id, recorded_at: gForm.recordedAt,
      weight_kg: gForm.weightKg?Number(gForm.weightKg):null,
      height_cm: gForm.heightCm?Number(gForm.heightCm):null,
      head_circumference_cm: gForm.headCm?Number(gForm.headCm):null,
    })
    setGForm({ recordedAt: new Date().toISOString().slice(0,10), weightKg:'', heightCm:'', headCm:'' })
    await load()
    setSaving(false)
  }
  async function deleteGrowthLog(id) { if (isReadOnly) return; await supabase.from('kids_growth_logs').delete().eq('id', id); load() }

  async function addFeedingLog() {
    if (!patient?.id || isReadOnly) return
    setSaving(true)
    await supabase.from('kids_feeding_logs').insert({
      patient_id: patient.id, feeding_type: fForm.type,
      amount_ml: fForm.amountMl?Number(fForm.amountMl):null,
      duration_min: fForm.durationMin?Number(fForm.durationMin):null,
      note: fForm.note||null,
    })
    setFForm({ type:'breast', amountMl:'', durationMin:'', note:'' })
    setFeedLabelNotice(null)
    await load()
    setSaving(false)
  }
  async function deleteFeedingLog(id) { if (isReadOnly) return; await supabase.from('kids_feeding_logs').delete().eq('id', id); load() }

  // General record-keeping, not login - HK residents first register for
  // an HKID around age 11, well before the earliest adult-transfer
  // conversation at 16, and the number itself never changes afterward
  // (a renewal around 18 just reissues the same number on a new card).
  // Having it on file early is useful on its own for doctor check-ins;
  // it's also what later speeds up the actual transfer-to-own-account
  // claim at 18, since the number's already here rather than typed in
  // fresh at that point.
  const [hkidInput,setHkidInput]=useState(patient.hkid||'')
  const [savingHkid,setSavingHkid]=useState(false)
  async function saveHkid() {
    if (isReadOnly) return
    setSavingHkid(true)
    await supabase.from('patients').update({ hkid: hkidInput||null }).eq('id', patient.id)
    setSavingHkid(false)
    onPatientUpdated && onPatientUpdated()
  }
  const [settingSex,setSettingSex]=useState(false)
  async function setSex(sex) {
    if (isReadOnly) return
    setSettingSex(true)
    await supabase.from('patients').update({ sex }).eq('id', patient.id)
    setSettingSex(false)
    onPatientUpdated && onPatientUpdated()
  }

  const todayStr = new Date().toISOString().slice(0,10)
  const todaysFeedings = feedingLogs.filter(f=>f.fed_at?.slice(0,10)===todayStr)
  const todaysMl = todaysFeedings.filter(f=>f.amount_ml!=null).reduce((s,f)=>s+Number(f.amount_ml),0)
  // Daily digest - pulls together feeding/diaper/sleep/symptoms into one
  // glance, since those are currently four separate cards with no at-a-
  // glance view, unlike the dashboard every benchmarked baby tracker has.
  const todaysDiapers = diaperLogs.filter(d=>d.logged_at?.slice(0,10)===todayStr)
  const todaysSleep = sleepLogs.filter(s=>s.started_at?.slice(0,10)===todayStr || s.ended_at?.slice(0,10)===todayStr)
  const todaysSleepMinutes = todaysSleep.reduce((sum,s)=>sum+Math.round((new Date(s.ended_at)-new Date(s.started_at))/60000), 0)
  const todaysSymptomCount = symptomLogs.filter(s=>s.recorded_at?.slice(0,10)===todayStr).length

  if (loading) return <div style={{padding:'40px',textAlign:'center',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div>

  return (
    <div style={{padding:'0 16px 24px'}}>
      <div style={{margin:'16px 0',padding:'14px 16px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'12px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:__theme.accent,marginBottom:'4px'}}>{isEn?'Growth, feeding & health record':'生長、餵養及健康記錄'}</div>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6}}>{isEn?"Medsa's digital equivalent of the MCHC Blue Book's growth and feeding pages. Vaccinations are tracked separately in":'Medsa的數碼版母嬰健康院「健康記錄手冊」生長及餵養頁面。疫苗記錄請見'} <span onClick={()=>onNav&&onNav('records')} style={{color:__theme.accent,textDecoration:'underline',cursor:'pointer'}}>{isEn?'Medical records':'醫療記錄'}</span>{isEn?'.':'。'}</div>
      </div>

      <SecLabel>{isEn?"Today at a glance":'今日概覽'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:'10px'}}>
          <div style={{background:__theme.accentXLight,borderRadius:'10px',padding:'10px 12px'}}>
            <div style={{fontSize:'17px',fontWeight:700,color:__theme.accent}}>{todaysFeedings.length}</div>
            <div style={{fontSize:'10.5px',color:C.textSub}}>{isEn?`feeding${todaysFeedings.length===1?'':'s'}${todaysMl?` · ${todaysMl}ml`:''}`:`次餵養${todaysMl?` · ${todaysMl}ml`:''}`}</div>
          </div>
          <div style={{background:__theme.accentXLight,borderRadius:'10px',padding:'10px 12px'}}>
            <div style={{fontSize:'17px',fontWeight:700,color:__theme.accent}}>{todaysDiapers.length}</div>
            <div style={{fontSize:'10.5px',color:C.textSub}}>{isEn?'diaper changes':'次換尿布'}</div>
          </div>
          <div style={{background:__theme.accentXLight,borderRadius:'10px',padding:'10px 12px'}}>
            <div style={{fontSize:'17px',fontWeight:700,color:__theme.accent}}>{todaysSleepMinutes<=0?'—':todaysSleepMinutes<60?`${todaysSleepMinutes}m`:`${Math.floor(todaysSleepMinutes/60)}h${todaysSleepMinutes%60?` ${todaysSleepMinutes%60}m`:''}`}</div>
            <div style={{fontSize:'10.5px',color:C.textSub}}>{isEn?`sleep, ${todaysSleep.length} session${todaysSleep.length===1?'':'s'}`:`睡眠, ${todaysSleep.length}次`}</div>
          </div>
          <div style={{background:todaysSymptomCount>0?C.amberLight:__theme.accentXLight,borderRadius:'10px',padding:'10px 12px'}}>
            <div style={{fontSize:'17px',fontWeight:700,color:todaysSymptomCount>0?C.amber:__theme.accent}}>{todaysSymptomCount}</div>
            <div style={{fontSize:'10.5px',color:C.textSub}}>{isEn?`symptom entr${todaysSymptomCount===1?'y':'ies'}`:'次症狀記錄'}</div>
          </div>
        </div>
      </Card>

      {isReadOnly&&<div style={{margin:'0 0 16px',padding:'12px 14px',background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'10px'}}>
        <div style={{fontSize:'12px',color:C.red,fontWeight:700,marginBottom:'4px'}}>{isEn?'This profile is permanently read-only':'此檔案現為永久唯讀'}</div>
        <div style={{fontSize:'11px',color:C.textSub,lineHeight:1.5}}>{isEn?"It's over a year past 18 with no choice made, so new entries can't be added here. Nothing is deleted - every past record stays exactly as it is. Transfer it to their own account, convert it to a Guardian dependent, or export a keepsake record from the banner on Home to unlock it again.":'此檔案已超過18歲一年,但仍未作任何選擇,故無法新增記錄。所有過往記錄將完整保留,不會被刪除。請於主頁橫幅中選擇轉移為本人帳戶、轉為Guardian受養人,或匯出紀念記錄,以重新解鎖。'}</div>
      </div>}

      {!patient.sex&&<div style={{margin:'0 0 16px',padding:'12px 14px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px'}}>
        <div style={{fontSize:'12px',color:C.amber,fontWeight:600,marginBottom:'8px'}}>{isEn?"Set this profile's sex to see the WHO growth percentile chart - the reference curves differ by sex.":'請設定此檔案的性別以查看WHO生長百分比圖 - 參考曲線因性別而異。'}</div>
        <div style={{display:'flex',gap:'8px'}}>
          <Btn style={{flex:1}} disabled={settingSex} onClick={()=>setSex('male')}>{isEn?'Male':'男'}</Btn>
          <Btn style={{flex:1}} disabled={settingSex} onClick={()=>setSex('female')}>{isEn?'Female':'女'}</Btn>
        </div>
      </div>}

      {dueImmunizationBand&&<div style={{margin:'0 0 16px',padding:'12px 14px',background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px'}}>
        <div style={{fontSize:'12px',color:C.amber,fontWeight:700}}>{isEn?`Immunisation due: ${dueImmunizationBand.ageLabel.en}`:`疫苗接種提醒：${dueImmunizationBand.ageLabel.zh}`}</div>
        <div style={{fontSize:'11.5px',color:C.textSub,marginTop:'3px'}}>{isEn?'See the HKCIP schedule below.':'請參閱下方HKCIP疫苗接種時間表。'}</div>
      </div>}

      {/* Same sub-tab treatment as the Bump pregnancy log - this screen had
          grown into eight stacked sections on one long scroll. The digest
          and alert banners above stay outside the tabs since they're an
          at-a-glance overview, not one section's job. */}
      <div style={{display:'flex',gap:'6px',margin:'0 0 16px',padding:'4px',background:C.card,borderRadius:'10px'}}>
        {[{value:'growth',en:'Growth',zh:'生長'},{value:'daily',en:'Feeding & care',zh:'餵養與照護'},{value:'health',en:'Health',zh:'健康'},{value:'milestones',en:'Immunisations & milestones',zh:'疫苗與里程碑'}].map(t=>(
          <div key={t.value} onClick={()=>setKidsTab(t.value)} style={{flex:1,textAlign:'center',padding:'8px 4px',borderRadius:'8px',fontSize:'11.5px',fontWeight:600,cursor:'pointer',background:kidsTab===t.value?__theme.accent:'transparent',color:kidsTab===t.value?'#fff':C.textSub}}>{isEn?t.en:t.zh}</div>
        ))}
      </div>

      {kidsTab==='health'&&<>
      <SecLabel>{isEn?'HKID':'身份證號碼'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Optional, for general record-keeping (doctor check-ins etc.) - most children register for one around age 11. Having it on file now also speeds up transferring this profile to their own account later.":'非必填,作一般記錄之用(如求診登記等)- 大部分兒童約11歲開始登記身份證。現在記錄下來,亦有助日後將此檔案轉移至其本人帳戶。'}</div>
        <div style={{display:'flex',gap:'8px'}}>
          <input value={hkidInput} onChange={e=>setHkidInput(e.target.value)} placeholder={isEn?'HKID':'身份證號碼'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <Btn variant="primary" disabled={savingHkid||hkidInput===(patient.hkid||'')} onClick={saveHkid}>{savingHkid?(isEn?'Saving…':'儲存中…'):(isEn?'Save':'儲存')}</Btn>
        </div>
      </Card>

      <SecLabel>{isEn?'MCHC appointments':'母嬰健康院預約'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Medsa doesn't book MCHC visits - enter a date here after booking with the centre and it's added straight to your Calendar, where you can view, edit, or remove it afterwards.":'Medsa並不代為預約母嬰健康院 - 預約後在此輸入日期,將直接加入您的日曆,日後可在日曆中查看、編輯或移除。'}</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
          <input type="datetime-local" value={mchcForm.appointmentAt} onChange={e=>{setMchcForm({...mchcForm,appointmentAt:e.target.value});setMchcJustAdded(false)}} style={{flex:'1 1 170px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input value={mchcForm.note} onChange={e=>{setMchcForm({...mchcForm,note:e.target.value});setMchcJustAdded(false)}} placeholder={isEn?'Note (optional)':'備註(可選)'} style={{flex:'1 1 120px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||!mchcForm.appointmentAt} onClick={addMchcAppointment}>{isEn?'Add to Calendar':'加入日曆'}</Btn>
        {mchcJustAdded&&<div style={{fontSize:'11.5px',color:__theme.accent,marginTop:'10px'}}>{isEn?'✓ Added - view it from the Calendar tab.':'✓ 已新增 - 可於日曆頁面查看。'}</div>}
      </Card>

      <SecLabel>{isEn?'Symptom & fever log':'症狀及發燒記錄'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Keep a quick log while your child is unwell, then export it as a doctor packet for the visit.":'孩子不適時快速記錄,就診前匯出為醫生摘要。'}</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
          <input type="number" step="0.1" value={symptomForm.temperatureC} onChange={e=>setSymptomForm({...symptomForm,temperatureC:e.target.value})} placeholder={isEn?'Temp (°C, optional)':'體溫(°C,可選)'} style={{flex:'1 1 110px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input value={symptomForm.medicationGiven} onChange={e=>{setSymptomForm({...symptomForm,medicationGiven:e.target.value}); setLabelScanFilled(false)}} placeholder={isEn?'Medication given (optional)':'已給藥物(可選)'} style={{flex:'1 1 140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <label style={{display:'flex',alignItems:'center',justifyContent:'center',width:40,height:36,flexShrink:0,background:scanningLabel?C.border:__theme.accent,borderRadius:'8px',cursor:scanningLabel?'wait':'pointer',fontSize:'16px'}} title={isEn?'Scan medication label':'掃描藥物標籤'}>
            <input type="file" accept="image/*" capture="environment" style={{display:'none'}} disabled={scanningLabel} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) scanMedicationLabel(f)}}/>
            📷
          </label>
        </div>
        <div style={{fontSize:'10.5px',color:C.textMuted,marginBottom:'10px'}}>{isEn?'Tap 📷 above to photograph a label instead of typing it.':'點擊上方📷拍攝標籤代替手動輸入。'}</div>
        {scanningLabel&&<div style={{fontSize:'11px',color:__theme.accent,marginBottom:'8px'}}>{isEn?'Reading label…':'讀取標籤中…'}</div>}
        {labelScanFilled&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px'}}>{isEn?'Filled in from the label photo - review before saving.':'已從標籤相片填入 - 請核對後儲存。'}</div>}
        {labelScanError&&<div style={{fontSize:'11px',color:C.red,marginBottom:'8px'}}>{labelScanError}</div>}
        <textarea value={symptomForm.symptoms} onChange={e=>setSymptomForm({...symptomForm,symptoms:e.target.value})} rows={2} placeholder={isEn?'Symptoms (e.g. cough, runny nose, poor appetite)':'症狀(如咳嗽、流鼻水、食慾不振)'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',marginBottom:'10px',resize:'none',fontFamily:'inherit'}}/>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||(!symptomForm.temperatureC&&!symptomForm.symptoms)} onClick={addSymptomLog}>{isEn?'Add entry':'新增記錄'}</Btn>
        <div onClick={exportingSymptomPdf?undefined:downloadDoctorPacket} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginTop:'12px',cursor:exportingSymptomPdf?'wait':'pointer',textDecoration:'underline'}}>{exportingSymptomPdf?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export doctor packet PDF (last 14 days)':'⬇ 匯出醫生摘要PDF(過去14天)')}</div>
        <div onClick={exportingErPdf?undefined:downloadErPrepPackage} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginTop:'6px',cursor:exportingErPdf?'wait':'pointer',textDecoration:'underline'}}>{exportingErPdf?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export ER / urgent care prep PDF (last 24 hours)':'⬇ 匯出急症室準備PDF(過去24小時)')}</div>
        <div style={{marginTop:'12px'}}>
          {symptomLogs.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No symptom entries on file.':'暫無症狀記錄。'}</div>}
          {symptomLogs.map(s=>(
            <div key={s.id} style={{display:'flex',alignItems:'flex-start',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
              <span style={{color:C.textMuted,width:100,flexShrink:0}}>{new Date(s.recorded_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}</span>
              <span style={{flex:1}}>
                <div>{[s.temperature_c!=null?`${s.temperature_c}°C`:null, s.symptoms].filter(Boolean).join(' · ')||'—'}</div>
                {s.medication_given&&<div style={{color:C.textSub,marginTop:'1px'}}>{s.medication_given}</div>}
              </span>
              <span onClick={()=>deleteSymptomLog(s.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
            </div>
          ))}
        </div>
      </Card>

      {ageInMonths!=null&&ageInMonths<12&&<>
      <SecLabel>{isEn?"Cow's milk symptom awareness checklist":'牛奶相關症狀意識清單'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'8px',lineHeight:1.5}}>{isEn?"A scoring tool for infants under 1, from a real published clinical instrument (Vandenplas et al., 2022) - not a diagnosis, and this app never names a suspected condition from it. If several symptoms apply, the result is simply a prompt to discuss with your doctor.":'適用於1歲以下嬰兒的評分工具,源自真實已發表的臨床工具(Vandenplas et al., 2022) - 並非診斷,本應用程式不會據此判斷任何疑似病症。若多項符合,結果僅為建議諮詢醫生的提示。'}</div>
        <div style={{fontSize:'11px',color:C.red,fontWeight:600,marginBottom:'12px',lineHeight:1.5,padding:'8px 10px',background:C.redLight||'#fdecec',borderRadius:'8px'}}>{isEn?"Not for severe/life-threatening symptoms (e.g. anaphylaxis) - seek emergency care immediately. Failure to thrive or blood in the stool also needs urgent medical review, not this checklist.":'不適用於嚴重/危及生命的症狀(如過敏性休克) - 請立即就醫。生長遲緩或大便帶血同樣需要緊急求醫,而非使用此清單。'}</div>

        {[
          { key:'crying', label:{en:'Crying (no obvious cause, ≥1 week)',zh:'哭鬧(無明顯原因,持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.crying },
          { key:'regurgitation', label:{en:'Regurgitation (≥1 week)',zh:'吐奶(持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.regurgitation },
          { key:'stools', label:{en:'Stools (≥1 week)',zh:'大便狀況(持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.stools },
          { key:'eczemaHeadNeck', label:{en:'Eczema - head/neck/trunk (≥1 week)',zh:'濕疹 - 頭頸軀幹(持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.eczemaRegion },
          { key:'eczemaArmsLegs', label:{en:'Eczema - arms/hands/legs/feet (≥1 week)',zh:'濕疹 - 手腳(持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.eczemaRegion },
          { key:'respiratory', label:{en:'Respiratory symptoms (≥1 week)',zh:'呼吸道症狀(持續≥1週)'}, options:MILK_SYMPTOM_OPTIONS.respiratory },
        ].map(f=>(
          <div key={f.key} style={{marginBottom:'10px'}}>
            <div style={{fontSize:'11.5px',fontWeight:600,marginBottom:'4px'}}>{isEn?f.label.en:f.label.zh}</div>
            <select value={milkForm[f.key]} onChange={e=>setMilkForm({...milkForm,[f.key]:e.target.value})} disabled={isReadOnly} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12.5px',background:'#fff'}}>
              <option value="">{isEn?'Select…':'請選擇…'}</option>
              {f.options.map(o=><option key={o.value} value={o.value}>{isEn?o.en:o.zh}</option>)}
            </select>
          </div>
        ))}
        <div style={{marginBottom:'10px'}}>
          <div style={{fontSize:'11.5px',fontWeight:600,marginBottom:'4px'}}>{isEn?'Acute urticaria (hives) and/or angioedema':'急性蕁麻疹(風疹)及/或血管性水腫'}</div>
          <select value={milkForm.urticaria} onChange={e=>setMilkForm({...milkForm,urticaria:e.target.value})} disabled={isReadOnly} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'12.5px',background:'#fff'}}>
            <option value="">{isEn?'Select…':'請選擇…'}</option>
            <option value="no">{isEn?'No':'沒有'}</option>
            <option value="yes">{isEn?'Yes':'有'}</option>
          </select>
        </div>

        <Btn variant="primary" style={{width:'100%'}} disabled={saving||isReadOnly||!milkFormComplete} onClick={saveMilkCheck}>{isEn?'Save & score':'儲存並計分'}</Btn>

        <div style={{marginTop:'12px'}}>
          {milkChecks.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No checks on file yet.':'暫無記錄。'}</div>}
          {milkChecks.map(m=>{
            const band = m.total_score < 6 ? (isEn?'Symptoms are not likely related to cow\'s milk - look for other causes.':'症狀相信與牛奶無關 - 建議尋找其他原因。')
              : m.total_score >= 10 ? (isEn?'May be suggestive of cow\'s milk-related symptoms - worth discussing with your doctor.':'可能提示與牛奶相關症狀 - 建議諮詢醫生。')
              : (isEn?'Source instrument gives no specific guidance in this range - mention it at your next visit if you\'re concerned.':'來源工具對此分數範圍未有特定指引 - 如有疑慮可於下次就診時提及。')
            return (
              <div key={m.id} style={{padding:'8px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
                  <span style={{fontWeight:700}}>{isEn?'Total score':'總分'}: {m.total_score}</span>
                  <span style={{display:'flex',alignItems:'center',gap:'8px'}}>
                    <span style={{color:C.textMuted,fontSize:'11px'}}>{new Date(m.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</span>
                    <span onClick={()=>deleteMilkCheck(m.id)} style={{color:C.textMuted,cursor:'pointer'}}>✕</span>
                  </span>
                </div>
                <div style={{color:C.textSub,marginTop:'2px'}}>{band}</div>
              </div>
            )
          })}
        </div>
      </Card>
      </>}
      </>}

      {kidsTab==='daily'&&<>
      <SecLabel>{isEn?'Diaper log':'尿布記錄'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Why this matters: a sudden drop in wet diapers (possible dehydration) or diarrhea is one of the first things an ER doctor or nurse asks about - tap here as it happens so you have an exact answer, not a guess, under stress.":'為何重要：排尿突然減少(可能脫水)或腹瀉,是急症室醫護最先詢問的事項之一 - 事發時輕觸記錄,緊急時刻就有確實答案,而非憑印象猜測。'}</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={diaperNote} onChange={e=>{setDiaperNote(e.target.value); setDiaperLabelNotice(null)}} placeholder={isEn?'Note - e.g. switched diaper brand (optional)':'備註 - 例如換了尿布牌子(可選)'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <label style={{display:'flex',alignItems:'center',justifyContent:'center',width:40,height:36,flexShrink:0,background:scanningDiaperLabel?C.border:__theme.accent,borderRadius:'8px',cursor:scanningDiaperLabel?'wait':'pointer',fontSize:'16px'}} title={isEn?'Scan diaper/product label for allergy conflicts':'掃描尿布/產品標籤以對照過敏'}>
            <input type="file" accept="image/*" capture="environment" style={{display:'none'}} disabled={scanningDiaperLabel} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) handleScanDiaperLabel(f)}}/>
            📷
          </label>
        </div>
        {scanningDiaperLabel&&<div style={{fontSize:'11px',color:__theme.accent,marginBottom:'8px'}}>{isEn?'Reading label…':'讀取標籤中…'}</div>}
        {diaperLabelNotice&&<div style={{fontSize:'11px',color:diaperLabelNotice.type==='error'?C.red:diaperLabelNotice.type==='flag'?C.amber:__theme.accent,marginBottom:'8px'}}>{diaperLabelNotice.text}</div>}
        <div style={{display:'flex',gap:'8px',marginBottom:'12px'}}>
          <div onClick={()=>addDiaperLog('wet')} style={{flex:1,textAlign:'center',padding:'10px',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',background:C.cream,border:`0.5px solid ${C.border}`}}>{isEn?'💧 Wet':'💧 濕'}</div>
          <div onClick={()=>addDiaperLog('dirty')} style={{flex:1,textAlign:'center',padding:'10px',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',background:C.cream,border:`0.5px solid ${C.border}`}}>{isEn?'💩 Dirty':'💩 大便'}</div>
          <div onClick={()=>addDiaperLog('both')} style={{flex:1,textAlign:'center',padding:'10px',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',background:C.cream,border:`0.5px solid ${C.border}`}}>{isEn?'Both':'兩者'}</div>
        </div>
        <div>
          {diaperLogs.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No diaper changes logged yet.':'暫無尿布記錄。'}</div>}
          {diaperLogs.slice(0,10).map(d=>(
            <div key={d.id} style={{display:'flex',alignItems:'flex-start',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
              <span style={{color:C.textMuted,width:100,flexShrink:0}}>{new Date(d.logged_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}</span>
              <span style={{flex:1}}><span style={{textTransform:'capitalize'}}>{d.diaper_type}</span>{d.note&&<div style={{fontSize:'11px',color:C.textSub,marginTop:'2px'}}>{d.note}</div>}</span>
              <span onClick={()=>deleteDiaperLog(d.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
            </div>
          ))}
        </div>
      </Card>

      <SecLabel>{isEn?'Sleep log':'睡眠記錄'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        {!sleepSession&&<>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?'Start when baby falls asleep, stop when they wake - the duration is calculated for you.':'寶寶入睡時按開始,醒來時按停止 - 系統會自動計算睡眠時長。'}</div>
          <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
            {[{value:'nap',en:'Nap',zh:'小睡'},{value:'night',en:'Night sleep',zh:'夜間睡眠'}].map(t=>(
              <div key={t.value} onClick={()=>setSleepForm({...sleepForm,sleepType:t.value})} style={{flex:1,textAlign:'center',padding:'9px',borderRadius:'8px',fontSize:'12px',fontWeight:500,cursor:'pointer',background:sleepForm.sleepType===t.value?__theme.accent:C.card,color:sleepForm.sleepType===t.value?'#fff':C.text}}>{isEn?t.en:t.zh}</div>
            ))}
          </div>
          <Btn variant="primary" style={{width:'100%'}} onClick={startSleepSession}>{isEn?'Start sleep':'開始睡眠'}</Btn>
        </>}
        {sleepSession&&<div style={{textAlign:'center',padding:'16px 0'}}>
          <div style={{fontSize:'30px',fontWeight:700,color:__theme.accent}}>{Math.round((Date.now()-sleepSession.startedAt)/60000)}<span style={{fontSize:'14px',fontWeight:500}}>{isEn?' min':'分鐘'}</span></div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'14px'}}>{isEn?`${sleepSession.sleepType==='nap'?'Nap':'Night sleep'} started ${sleepSession.startedAt.toLocaleTimeString('en-HK',{hour:'2-digit',minute:'2-digit'})}`:`${sleepSession.sleepType==='nap'?'小睡':'夜間睡眠'}開始於${sleepSession.startedAt.toLocaleTimeString('en-HK',{hour:'2-digit',minute:'2-digit'})}`}</div>
          <Btn variant="primary" style={{width:'100%'}} disabled={saving} onClick={finishSleepSession}>{isEn?'Wake up / stop':'醒來 / 停止'}</Btn>
        </div>}
        <div style={{marginTop:'12px'}}>
          {sleepLogs.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No sleep logged yet.':'暫無睡眠記錄。'}</div>}
          {sleepLogs.map(s=>{
            const minutes = Math.round((new Date(s.ended_at)-new Date(s.started_at))/60000)
            return (
              <div key={s.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                <span style={{color:C.textMuted,width:100,flexShrink:0}}>{new Date(s.started_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}</span>
                <span style={{flex:1}}>{s.sleep_type==='night'?(isEn?'Night sleep':'夜間睡眠'):(isEn?'Nap':'小睡')} · {minutes>=60?`${Math.floor(minutes/60)}h${minutes%60?` ${minutes%60}m`:''}`:`${minutes}m`}</span>
                <span onClick={()=>deleteSleepLog(s.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
              </div>
            )
          })}
        </div>
      </Card>
      </>}

      {kidsTab==='growth'&&<>
      {showGrowthConfetti && <Confetti onDone={()=>setShowGrowthConfetti(false)}/>}
      <SecLabel>{isEn?(pastWhoRange?'Growth journal':'Growth'):(pastWhoRange?'生長日誌':'生長')}</SecLabel>
      {showGrowthConfetti && <div style={{margin:'0 0 10px',padding:'12px 14px',background:C.greenXLight,borderRadius:'10px',fontSize:'12px',color:__theme.accent,fontWeight:600,lineHeight:1.5,textAlign:'center'}}>{isEn?"🎉 Past the WHO 0-5 reference range - this becomes a lifelong growth journal from here. Every weight and height you've already logged carries over, and you can keep logging for as long as you want."+'':'🎉 已超出WHO 0至5歲參考範圍 - 由此起成為終身生長日誌。所有已記錄的體重及身高將會保留,您可以持續記錄下去。'}</div>}
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
          <input type="date" value={gForm.recordedAt} max={todayStr} onChange={e=>setGForm({...gForm,recordedAt:e.target.value})} style={{flex:'1 1 120px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input type="number" value={gForm.weightKg} onChange={e=>setGForm({...gForm,weightKg:e.target.value})} placeholder={isEn?'Weight (kg)':'體重(kg)'} style={{flex:'1 1 90px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input type="number" value={gForm.heightCm} onChange={e=>setGForm({...gForm,heightCm:e.target.value})} placeholder={isEn?'Height (cm)':'身高(cm)'} style={{flex:'1 1 90px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          {!pastWhoRange && <input type="number" value={gForm.headCm} onChange={e=>setGForm({...gForm,headCm:e.target.value})} placeholder={isEn?'Head circ. (cm, optional)':'頭圍(cm,可選)'} style={{flex:'1 1 120px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>}
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||(!gForm.weightKg&&!gForm.heightCm&&!gForm.headCm)} onClick={addGrowthLog}>{isEn?'Add entry':'新增記錄'}</Btn>

        {growthLogs.length>0&&<>
          {!pastWhoRange && <>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'16px',marginBottom:'2px'}}>{isEn?'Weight-for-age (WHO percentiles)':'年齡體重(WHO百分比)'}</div>
            <WhoGrowthChart logs={growthLogs} valueKey="weight_kg" indicator="wfa" sex={patient.sex} dobISO={patient.date_of_birth} unit="kg" accentColor={__theme.accent} isEn={isEn}/>
            <div style={{fontSize:'11px',color:C.textMuted,marginTop:'10px',marginBottom:'2px'}}>{isEn?'Length/height-for-age (WHO percentiles)':'年齡身高(WHO百分比)'}</div>
            <WhoGrowthChart logs={growthLogs} valueKey="height_cm" indicator="lhfa" sex={patient.sex} dobISO={patient.date_of_birth} unit="cm" accentColor={C.blue} isEn={isEn}/>
            <div style={{fontSize:'10px',color:C.textMuted,marginTop:'6px',lineHeight:1.5}}>{isEn?'Reference curves assume a full-term birth - no preterm correction applied.':'參考曲線假設足月出生,未作早產矯正。'}</div>
          </>}
          {pastWhoRange && <div style={{fontSize:'10.5px',color:C.textMuted,marginTop:'16px',marginBottom:'4px',lineHeight:1.5}}>{isEn?'No percentile reference past age 5 - just the numbers, logged for as long as you keep going.':'5歲後不設百分比參考 - 僅記錄數值,可持續記錄。'}</div>}
          <div style={{marginTop:pastWhoRange?'6px':'14px'}}>
            {[...growthLogs].reverse().map(g=>{
              const ageDays = patient.date_of_birth ? ageDaysBetween(patient.date_of_birth, g.recorded_at) : null
              const inRange = ageDays!=null && ageDays <= WHO_MAX_AGE_DAYS
              const wResult = (inRange && patient.sex && g.weight_kg!=null) ? growthPercentile('wfa', g.weight_kg, patient.sex, ageDays) : null
              const hResult = (inRange && patient.sex && g.height_cm!=null) ? growthPercentile('lhfa', g.height_cm, patient.sex, ageDays) : null
              return (
                <div key={g.id} style={{padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                  <div style={{display:'flex',alignItems:'center',gap:'10px'}}>
                    <span style={{color:C.textMuted,width:80,flexShrink:0}}>{g.recorded_at}</span>
                    <span style={{flex:1}}>{g.weight_kg!=null?`${g.weight_kg}kg`:''}{g.height_cm!=null?`  ·  ${g.height_cm}cm`:''}{g.head_circumference_cm!=null?`  ·  ${isEn?'head':'頭圍'} ${g.head_circumference_cm}cm`:''}</span>
                    <span onClick={()=>deleteGrowthLog(g.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
                  </div>
                  {(wResult||hResult)&&<div style={{marginLeft:90,fontSize:'10.5px',color:__theme.accent,marginTop:'2px'}}>
                    {wResult&&(isEn?`Weight: ${Math.round(wResult.percentile)}th percentile`:`體重:第${Math.round(wResult.percentile)}百分位`)}
                    {wResult&&hResult?'  ·  ':''}
                    {hResult&&(isEn?`Height: ${Math.round(hResult.percentile)}th percentile`:`身高:第${Math.round(hResult.percentile)}百分位`)}
                  </div>}
                </div>
              )
            })}
          </div>
        </>}
      </Card>

      <SecLabel>{isEn?(allFallenOut?'Teeth journal':'Teeth'):(allFallenOut?'牙齒日誌':'牙齒')}</SecLabel>
      {showTeethConfetti && <Confetti onDone={()=>setShowTeethConfetti(false)}/>}
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
      {allFallenOut ? (() => {
        const complete = TEETH.map(t=>({t,logged:teethLog.find(l=>l.tooth_key===t.key)})).sort((a,b)=>a.logged.lost_at.localeCompare(b.logged.lost_at))
        const firstToothName = firstEruption ? TEETH.find(t=>t.key===firstEruption.tooth_key) : null
        return (
          <>
            <div style={{padding:'12px 14px',background:C.greenXLight,borderRadius:'10px',fontSize:'12px',color:__theme.accent,fontWeight:600,textAlign:'center',marginBottom:'14px',lineHeight:1.5}}>{isEn?'🎉 Congratulations - every primary tooth has come in and gone. This card is now a permanent record of the whole journey.':'🎉 恭喜 - 所有乳齒已完成萌出及脫落。此卡片現為整個過程的永久記錄。'}</div>
            {firstEruption && <div style={{fontSize:'12px',color:C.text,marginBottom:'10px'}}><strong>{isEn?'First tooth: ':'第一顆萌出:'}</strong>{firstToothName?(isEn?firstToothName.en:firstToothName.zh):firstEruption.tooth_key} · {firstEruption.erupted_at}</div>}
            <div style={{fontSize:'10.5px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.4px',color:C.textMuted,marginBottom:'6px'}}>{isEn?'Fell out, in order':'脫落順序'}</div>
            {complete.map(({t,logged})=>(
              <div key={t.key} style={{display:'flex',alignItems:'center',gap:'8px',padding:'5px 0',borderBottom:`0.5px solid ${C.border}`}}>
                <span style={{flex:1,fontSize:'12px',color:C.text}}>{isEn?t.en:t.zh}</span>
                <span style={{fontSize:'11px',color:C.textMuted}}>{logged.lost_at}</span>
              </div>
            ))}
          </>
        )
      })() : <>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>
          {!hasAnyEruption
            ? (isEn?"Tap whichever tooth comes in first, and log the date - from then on the rest of the set fades in on its own, following the typical eruption timeline for each tooth, same as how eruption actually gets noticed in real life.":'輕按第一顆萌出的牙齒並記錄日期 - 其後整組牙齒將按各自的一般萌出時間逐漸顯示,正如現實中家長一般只會留意第一顆萌牙的時間。')
            : (isEn?"Tap a tooth to log it falling out, with the real date - keep going, one by one, as each one actually comes out.":'輕按牙齒以記錄脫落及實際日期 - 可逐一記錄每顆牙齒實際脫落的情況。')}
        </div>
        <svg viewBox="0 -12 220 324" style={{width:'100%',maxWidth:220,display:'block',margin:'0 auto 10px'}}>
          {['upper','lower'].map(arch => {
            const ecx = 110, erx = 78, ery = 72, ecy = arch==='upper' ? 80 : 220
            const maxDeg = TOOTH_TYPE_ARC_DEGREES['second-molar'] + 10
            let d = ''
            for (let deg=-maxDeg; deg<=maxDeg; deg+=4) {
              const phi = deg*Math.PI/180
              const gx = ecx + erx*Math.sin(phi)
              const gy = arch==='upper' ? ecy - ery*Math.cos(phi) : ecy + ery*Math.cos(phi)
              d += (d?'L':'M') + gx.toFixed(1) + ',' + gy.toFixed(1) + ' '
            }
            return <path key={arch} d={d} fill="none" stroke="#f4b9cb" strokeWidth={30} strokeLinecap="round"/>
          })}
          {TEETH.map(t => {
            const [arch, side] = t.key.split('-')
            const logged = teethLog.find(l=>l.tooth_key===t.key)
            const w = TOOTH_TYPE_WIDTH[t.type]
            const h = t.shape==='molar' ? w : w*1.3
            const ecx = 110, erx = 78, ery = 72, ecy = arch==='upper' ? 80 : 220
            const thetaDeg = TOOTH_TYPE_ARC_DEGREES[t.type]
            const sideSign = side==='right' ? 1 : -1
            const phiDeg = sideSign*thetaDeg
            const phi = phiDeg*Math.PI/180
            const cx = ecx + erx*Math.sin(phi)
            const cy = arch==='upper' ? ecy - ery*Math.cos(phi) : ecy + ery*Math.cos(phi)
            const rotation = arch==='upper' ? phiDeg : 180 - phiDeg
            const selected = selectedTooth===t.key
            // "Taken off" - no tooth shape at all once it's fallen out,
            // just a visible dashed gap so there's still something to
            // tap (view the date, remove it) without it reading as
            // "not erupted yet."
            if (logged?.lost_at) {
              return <ellipse key={t.key} cx={cx} cy={cy} rx={w/2-1} ry={3.5} transform={`rotate(${rotation} ${cx} ${cy})`}
                fill="none" stroke={selected?__theme.accent:'#c99bb5'} strokeWidth={selected?1.75:1.25} strokeDasharray="2,2"
                onClick={()=>setSelectedTooth(t.key)} style={{cursor:'pointer'}}/>
            }
            // Translucent, not a faint outline - opacity on the whole
            // group (fill AND stroke together), ramping continuously
            // from a bare-visible baseline up to fully opaque, rather
            // than two flat on/off states.
            const groupOpacity = toothOpacity(t, logged)
            const PURPLE = '#5B2A8C'
            const stroke = selected ? __theme.accent : PURPLE
            const strokeW = selected ? 2.2 : 1.6
            return (
              <g key={t.key} opacity={groupOpacity} transform={`translate(${cx},${cy}) rotate(${rotation})`} onClick={()=>handleToothTap(t.key)} style={{cursor:'pointer'}}>
                {t.shape==='molar'
                  ? <>
                      <rect x={-w/2} y={-h/2} width={w} height={h} rx={w*0.24} fill="#fff" stroke={stroke} strokeWidth={strokeW}/>
                      <line x1={-w*0.26} y1={-h*0.26} x2={w*0.26} y2={h*0.26} stroke={stroke} strokeWidth={strokeW*0.6}/>
                      <line x1={w*0.26} y1={-h*0.26} x2={-w*0.26} y2={h*0.26} stroke={stroke} strokeWidth={strokeW*0.6}/>
                    </>
                  : (() => {
                      const bulge = t.shape==='incisor' ? 0.42 : 0.46
                      const waistY = t.shape==='incisor' ? -h*0.05 : -h*0.15
                      const shoulderY = t.shape==='incisor' ? h*0.12 : h*0.08
                      const bottomCurve = t.shape==='incisor' ? 0.25 : 0.28
                      const d = `M0,${-h/2} C${w*bulge},${-h/2} ${w/2},${waistY} ${w/2},${shoulderY} C${w/2},${h*0.42} ${w*bottomCurve},${h/2} 0,${h/2} C${-w*bottomCurve},${h/2} ${-w/2},${h*0.42} ${-w/2},${shoulderY} C${-w/2},${waistY} ${-w*bulge},${-h/2} 0,${-h/2} Z`
                      return <>
                        <path d={d} fill="#fff" stroke={stroke} strokeWidth={strokeW} strokeLinejoin="round"/>
                        {t.shape==='incisor' && <path d={`M${-w*0.22},${-h*0.26} Q0,${-h*0.38} ${w*0.22},${-h*0.26}`} fill="none" stroke={stroke} strokeWidth={strokeW*0.55}/>}
                      </>
                    })()}
              </g>
            )
          })}
        </svg>
        {selectedTooth ? (() => {
          const t = TEETH.find(tt=>tt.key===selectedTooth)
          const logged = teethLog.find(l=>l.tooth_key===selectedTooth)
          const isFirstToothRecord = !!logged?.erupted_at
          return (
            <div style={{background:C.cream,borderRadius:'10px',padding:'12px 14px'}}>
              <div style={{fontSize:'13px',fontWeight:600,textDecoration:logged?.lost_at?'line-through':'none',textDecorationColor:C.textMuted}}>{isEn?t.en:t.zh}</div>
              <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'8px'}}>{isEn?`Typical eruption: ${t.typical}`:`一般萌出時間:${t.typical}`}</div>
              {isFirstToothRecord && (
                <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'4px'}}>
                  <span style={{fontSize:'11px',width:84,color:C.textSub,flexShrink:0}}>{isEn?'First tooth, on:':'第一顆萌出於:'}</span>
                  <input type="date" value={logged.erupted_at} onChange={e=>setToothStage(selectedTooth,'erupted',e.target.value)} style={{fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'3px 6px',width:108}}/>
                  <span onClick={()=>clearToothStage(selectedTooth,'erupted')} title={isEn?'Remove - resets the whole set back to not-erupted':'移除 - 整組牙齒將回復為未萌出'} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
                </div>
              )}
              {!isFirstToothRecord && !hasAnyEruption && (
                <div style={{fontSize:'11px',color:C.textMuted}}>{isEn?'Tap this tooth to log it as the first one through.':'輕按此牙齒,記錄為第一顆萌出的牙齒。'}</div>
              )}
              {!isFirstToothRecord && hasAnyEruption && !logged?.lost_at && (
                <div style={{fontSize:'11px',color:C.textMuted}}>{isEn?"Following the typical eruption timeline for this tooth - fades in on its own, no need to log it individually. Tap again to log it falling out instead.":'此牙齒按一般萌出時間逐漸顯示,毋須個別記錄。再次輕按則可記錄脫落。'}</div>
              )}
              {logged?.lost_at && (
                <div style={{display:'flex',alignItems:'center',gap:'8px',marginTop:isFirstToothRecord?'4px':0}}>
                  <span style={{fontSize:'11px',width:84,color:C.textSub,flexShrink:0}}>{isEn?'Fell out:':'脫落於:'}</span>
                  <input type="date" value={logged.lost_at} onChange={e=>setToothStage(selectedTooth,'lost',e.target.value)} style={{fontSize:'11px',border:`0.5px solid ${C.border}`,borderRadius:'6px',padding:'3px 6px',width:108}}/>
                  <span onClick={()=>clearToothStage(selectedTooth,'lost')} title={isEn?'Remove - tooth goes back to erupted':'移除 - 牙齒將回復為已萌出'} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
                </div>
              )}
            </div>
          )
        })() : <div style={{fontSize:'11px',color:C.textMuted,textAlign:'center'}}>{isEn?'Tap a tooth above to log it.':'輕按上方牙齒以記錄。'}</div>}
        {(() => {
          const fallenOut = TEETH.map(t=>({t,logged:teethLog.find(l=>l.tooth_key===t.key)})).filter(r=>r.logged?.lost_at).sort((a,b)=>a.logged.lost_at.localeCompare(b.logged.lost_at))
          if (fallenOut.length===0) return null
          return (
            <div style={{marginTop:'12px',paddingTop:'10px',borderTop:`0.5px solid ${C.border}`}}>
              <div style={{fontSize:'10.5px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.4px',color:C.textMuted,marginBottom:'6px'}}>{isEn?`Fallen out (${fallenOut.length}/${TEETH.length})`:`已脫落(${fallenOut.length}/${TEETH.length})`}</div>
              {fallenOut.map(({t,logged})=>(
                <div key={t.key} onClick={()=>setSelectedTooth(t.key)} style={{display:'flex',alignItems:'center',gap:'8px',padding:'4px 0',cursor:'pointer'}}>
                  <span style={{flex:1,fontSize:'11.5px',color:C.text}}>{isEn?t.en:t.zh}</span>
                  <span style={{fontSize:'11px',color:C.textMuted}}>{logged.lost_at}</span>
                </div>
              ))}
            </div>
          )
        })()}
      </>}
      </Card>
      </>}

      {kidsTab==='daily'&&<>
      <SecLabel>{isEn?'Feeding (milk) log':'餵養(奶量)記錄'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          {FEEDING_TYPES.map(t=>(
            <div key={t.value} onClick={()=>setFForm({...fForm,type:t.value})} style={{flex:1,textAlign:'center',padding:'9px',borderRadius:'8px',fontSize:'12px',fontWeight:500,cursor:'pointer',background:fForm.type===t.value?__theme.accent:C.card,color:fForm.type===t.value?'#fff':C.text}}>{isEn?t.label.en:t.label.zh}</div>
          ))}
        </div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          {fForm.type!=='solid'&&<input type="number" value={fForm.amountMl} onChange={e=>setFForm({...fForm,amountMl:e.target.value})} placeholder={isEn?'Amount (ml, optional)':'份量(ml,可選)'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>}
          {fForm.type==='breast'&&<input type="number" value={fForm.durationMin} onChange={e=>setFForm({...fForm,durationMin:e.target.value})} placeholder={isEn?'Minutes (optional)':'分鐘(可選)'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>}
        </div>
        <div style={{display:'flex',gap:'8px',marginBottom:'8px'}}>
          <input value={fForm.note} onChange={e=>{setFForm({...fForm,note:e.target.value}); setFeedLabelNotice(null)}} placeholder={isEn?'Note - e.g. switched formula brand (optional)':'備註 - 例如換了奶粉牌子(可選)'} style={{flex:1,boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          {fForm.type!=='breast'&&<label style={{display:'flex',alignItems:'center',justifyContent:'center',width:40,height:36,flexShrink:0,background:scanningFeedLabel?C.border:__theme.accent,borderRadius:'8px',cursor:scanningFeedLabel?'wait':'pointer',fontSize:'16px'}} title={isEn?'Scan formula/food label for allergy conflicts':'掃描奶粉/食物標籤以對照過敏'}>
            <input type="file" accept="image/*" capture="environment" style={{display:'none'}} disabled={scanningFeedLabel} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) handleScanFeedLabel(f)}}/>
            📷
          </label>}
        </div>
        {scanningFeedLabel&&<div style={{fontSize:'11px',color:__theme.accent,marginBottom:'8px'}}>{isEn?'Reading label…':'讀取標籤中…'}</div>}
        {feedLabelNotice&&<div style={{fontSize:'11px',color:feedLabelNotice.type==='error'?C.red:feedLabelNotice.type==='flag'?C.amber:__theme.accent,marginBottom:'8px'}}>{feedLabelNotice.text}</div>}
        <Btn variant="primary" style={{width:'100%'}} disabled={saving} onClick={addFeedingLog}>{isEn?'Log feeding':'記錄餵養'}</Btn>

        <div style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginTop:'16px',marginBottom:'6px'}}>{isEn?`Today - ${todaysFeedings.length} feeding${todaysFeedings.length===1?'':'s'}${todaysMl?`, ${todaysMl}ml`:''}`:`今天 - ${todaysFeedings.length}次餵養${todaysMl?`, ${todaysMl}ml`:''}`}</div>
        {feedingLogs.map(f=>{
          const t = FEEDING_TYPES.find(t=>t.value===f.feeding_type)
          return (
            <div key={f.id} style={{display:'flex',alignItems:'flex-start',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
              <span style={{color:C.textMuted,width:100,flexShrink:0}}>{new Date(f.fed_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'Asia/Hong_Kong'})}</span>
              <span style={{flex:1}}>
                <div>{t?(isEn?t.label.en:t.label.zh):f.feeding_type}{f.amount_ml!=null?` · ${f.amount_ml}ml`:''}{f.duration_min!=null?` · ${f.duration_min}min`:''}</div>
                {f.note&&<div style={{color:C.textSub,marginTop:'1px'}}>{f.note}</div>}
              </span>
              <span onClick={()=>deleteFeedingLog(f.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
            </div>
          )
        })}
      </Card>
      </>}

      {kidsTab==='milestones'&&<>
      <SecLabel>{isEn?'HKCIP immunisation schedule':'HKCIP疫苗接種時間表'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?'Hong Kong Childhood Immunisation Programme, as recommended by the Scientific Committee on Vaccine Preventable Diseases, Centre for Health Protection, Department of Health (as of 9 Oct 2024). Check off each dose once given.':'香港兒童免疫接種計劃,由衞生防護中心疫苗可預防疾病科學委員會建議(截至2024年10月9日)。每劑接種後請勾選。'}</div>
        <div style={{fontSize:'11px',color:C.amber,fontWeight:600,marginBottom:'12px',lineHeight:1.5,padding:'8px 10px',background:C.amberLight,borderRadius:'8px'}}>{isEn?"This checklist is for your own tracking and prepping only - it is not the official record. Ask your doctor or clinic to upload the official immunisation record to Medical records.":'此清單僅供您個人追蹤及準備之用,並非官方記錄。請要求醫生或診所將官方疫苗接種記錄上載至醫療記錄。'}</div>
        {HKCIP_SCHEDULE.map(band=>{
          const checkedCount = band.doses.filter(d=>immunizationChecks.some(c=>c.dose_key===d.key)).length
          return (
            <div key={band.ageLabel.en} style={{marginBottom:'14px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
                <div style={{fontSize:'12px',fontWeight:700,color:__theme.accent}}>{isEn?band.ageLabel.en:band.ageLabel.zh}</div>
                <div style={{fontSize:'10.5px',color:C.textMuted}}>{checkedCount}/{band.doses.length}</div>
              </div>
              {band.doses.map(d=>{
                const checked = immunizationChecks.some(c=>c.dose_key===d.key)
                return (
                  <div key={d.key} onClick={()=>toggleImmunizationDose(d.key)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'6px 0',cursor:'pointer'}}>
                    <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${checked?__theme.accent:C.border}`,background:checked?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{checked?'✓':''}</div>
                    <div style={{flex:1}}>
                      <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.4,textDecoration:checked?'line-through':'none',textDecorationColor:C.textMuted}}>{isEn?d.vaccine.en:d.vaccine.zh}{(isEn?d.dose.en:d.dose.zh)?` - ${isEn?d.dose.en:d.dose.zh}`:''}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        })}
      </Card>

      <SecLabel>{isEn?'Developmental milestones':'發展里程碑'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Hong Kong DoH / MCHC standard milestones, Birth to Primary 1. Every child is different - this isn't a race, just a record.":'香港衛生署/母嬰健康院標準發展里程碑,出生至小學一年級。每個孩子發展步伐不同,這並非競賽,只是記錄。'}</div>
        <div onClick={exportingPdf?undefined:downloadEnrollmentSummary} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,marginBottom:'14px',cursor:exportingPdf?'wait':'pointer',textDecoration:'underline'}}>{exportingPdf?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export enrollment summary (immunizations + milestones) PDF':'⬇ 匯出入學摘要(疫苗+里程碑)PDF')}</div>
        {MILESTONE_AGE_BANDS.map(band=>{
          const bandMilestones = MILESTONES.filter(m=>m.ageBand.en===band)
          const bandLabel = bandMilestones[0].ageBand
          const checkedCount = bandMilestones.filter(m=>milestoneChecks.some(c=>c.milestone_key===m.key)).length
          return (
            <div key={band} style={{marginBottom:'14px'}}>
              <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'6px'}}>
                <div style={{fontSize:'12px',fontWeight:700,color:__theme.accent}}>{isEn?bandLabel.en:bandLabel.zh}</div>
                <div style={{fontSize:'10.5px',color:C.textMuted}}>{checkedCount}/{bandMilestones.length}</div>
              </div>
              {bandMilestones.map(m=>{
                const checked = milestoneChecks.some(c=>c.milestone_key===m.key)
                return (
                  <div key={m.key} onClick={()=>toggleMilestone(m.key)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'6px 0',cursor:'pointer'}}>
                    <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${checked?__theme.accent:C.border}`,background:checked?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{checked?'✓':''}</div>
                    <div style={{flex:1}}>
                      <div style={{fontSize:'9.5px',fontWeight:600,color:C.textMuted,textTransform:'uppercase',letterSpacing:'0.3px'}}>{isEn?m.domain.en:m.domain.zh}</div>
                      <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.4,textDecoration:checked?'line-through':'none',textDecorationColor:C.textMuted}}>{isEn?m.en:m.zh}</div>
                    </div>
                  </div>
                )
              })}
            </div>
          )
        })}
      </Card>

      </>}
    </div>
  )
}

// Hospital bag checklist - a generic packing list, same kind of
// organizational (not clinical) content as the Document Prep checklists
// elsewhere in the app. No sourcing concern since nothing here is a
// medical claim, just what people typically bring.
const HOSPITAL_BAG_ITEMS = [
  { key:'id_docs', en:'ID, HKID, Medsa/insurance card, hospital admission paperwork', zh:'身份證、Medsa/保險卡、醫院入院文件' },
  { key:'maternal_notes', en:'Antenatal records / maternal health summary (see export above)', zh:'產前記錄／孕產健康摘要(見上方匯出)' },
  { key:'comfortable_clothes', en:'Comfortable going-home outfit, nursing bra, slippers, socks', zh:'舒適的出院衣物、哺乳胸圍、拖鞋、襪子' },
  { key:'toiletries', en:'Toiletries, hair tie, lip balm, phone charger', zh:'洗漱用品、髮帶、潤唇膏、充電器' },
  { key:'maternity_pads', en:'Maternity pads, disposable underwear', zh:'產褥墊、即棄內褲' },
  { key:'snacks_drinks', en:'Snacks and a water bottle for labor', zh:'分娩用小食及水樽' },
  { key:'baby_outfit', en:"Baby's going-home outfit, hat, swaddle/blanket", zh:'寶寶出院衣物、帽子、包被' },
  { key:'baby_car_seat', en:'Infant car seat arranged for the ride home', zh:'已安排嬰兒汽車座椅' },
  { key:'partner_bag', en:"Partner/support person's own change of clothes and charger", zh:'伴侶/陪產者的替換衣物及充電器' },
  { key:'entertainment', en:'Something to pass the time - book, earphones, playlist', zh:'消磨時間用品 - 書本、耳機、歌單' },
]
const MOOD_OPTIONS = [
  { value:'great', en:'🙂 Great', zh:'🙂 良好' },
  { value:'okay', en:'😐 Okay', zh:'😐 一般' },
  { value:'low', en:'😔 Low', zh:'😔 低落' },
  { value:'anxious', en:'😟 Anxious', zh:'😟 焦慮' },
]
const GLUCOSE_CONTEXTS = [
  { value:'fasting', en:'Fasting', zh:'空腹' },
  { value:'1hr_postprandial', en:'1hr after eating', zh:'餐後1小時' },
  { value:'2hr_postprandial', en:'2hr after eating', zh:'餐後2小時' },
]
// IADPSG (International Association of Diabetes and Pregnancy Study
// Groups, 2010) consensus cutoffs for a 75g oral glucose tolerance test -
// the one internationally standardized gestational-diabetes threshold
// set, by far the most widely adopted (HK public/private OBGYN practice
// commonly follows it too). Explicitly scoped to the 75g OGTT: an older
// 100g 3-hour test (Carpenter-Coustan) uses different numbers entirely,
// which is exactly why this was left unflagged until asked for - picking
// the wrong protocol's cutoff would be worse than no flag at all.
const GLUCOSE_IADPSG_MGDL = { fasting: 92, '1hr_postprandial': 180, '2hr_postprandial': 153 }
function isGlucoseFlagged(contextValue, mgdl) {
  const threshold = GLUCOSE_IADPSG_MGDL[contextValue]
  return threshold != null && mgdl != null && mgdl >= threshold
}
// bc-09 - gestational weight-gain guidance, Institute of Medicine (now
// National Academy of Medicine) 2009 report "Weight Gain During
// Pregnancy: Reexamining the Guidelines," the figures ACOG itself
// endorses and republishes (Committee Opinion 548). Singleton ranges
// are well-established and consistently reproduced across sources
// (MSD Manual, PMC6434527, JAMA Network Open). Converted to kg since
// the rest of this app is kg-based; original IOM figures are in lb.
// Twin ranges are explicitly marked "provisional" by IOM itself
// (derived from a single study) and secondary sources disagree
// slightly on the exact bounds - surfaced to the patient as a real
// caveat rather than presented with the same confidence as the
// singleton numbers, same "don't overstate a shaky source" rule as
// everywhere else in this app.
const WEIGHT_GAIN_RANGES_KG = {
  singleton: {
    underweight: { minKg:12.5, maxKg:18 },
    normal: { minKg:11.5, maxKg:16 },
    overweight: { minKg:7, maxKg:11.5 },
    obese: { minKg:5, maxKg:9 },
  },
  twin: {
    // IOM states no established range for underweight twin pregnancies.
    normal: { minKg:16.8, maxKg:24.5 },
    overweight: { minKg:14.1, maxKg:22.7 },
    obese: { minKg:11.3, maxKg:19.1 },
  },
}
function bmiCategory(weightKg, heightCm) {
  if (!weightKg || !heightCm) return null
  const bmi = weightKg / ((heightCm/100) ** 2)
  if (bmi < 18.5) return 'underweight'
  if (bmi < 25) return 'normal'
  if (bmi < 30) return 'overweight'
  return 'obese'
}
// "Fourth trimester" postpartum recovery topics - standard patient-
// education checklist items (what a 6-week postpartum visit typically
// covers), not a diagnosis or dosing instruction, so safe to author
// directly. The last item is a plain prompt, not the real EPDS
// screening instrument - see the note on bc-05 in the QA checklist for
// why that stays blocked until a verified source is on hand.
// bc-08 - Chinese postpartum confinement (坐月/月子) tool. Redesigned
// (Oct 29) per your call: Medsa stepping back from authoring the diet/
// herb-timing content itself (the old CONFINEMENT_PHASES weekly named-
// soup recipes and CONFINEMENT_HERBS' 生化湯/杜仲 dosing windows were
// exactly the kind of unverified medical-adjacent prescription you
// don't want Medsa entangled in giving, even though they were sourced -
// removed entirely, not just hidden). What's left is: (1) a "bring your
// own plan" free-text field - whatever her own nanny/TCM practitioner/
// dietitian actually told her, Medsa never generates or suggests this
// content, just gives her somewhere to keep it; (2) a daily tracker to
// log against it; (3) the reference material below that's genuinely
// safety fact or clearly-labelled cultural reference, not a recipe -
// the 42-day window, activity/wound/lochia monitoring, the myth-busting
// avoid-list, and the day-by-day cultural milestones.
const CONFINEMENT_AVOID = [
  { status:'refuted', en:'"No plain water, only herbal tea/soup" - modern medicine specifically disagrees: under-hydration raises the risk of UTIs and kidney stones. Drink normally; warm water is fine.', zh:'「不喝清水,只喝湯水/茶」- 現代醫學並不認同:水份不足會增加尿道感染及腎結石風險。應正常飲水,溫水即可。' },
  { status:'refuted', en:'捂月子 (bundling up in heavy layers/blankets to "sweat out the wind," windows shut) - this can cause dangerous dehydration or heatstroke, especially in Hong Kong\'s climate. Normal, comfortable clothing and ventilation are fine.', zh:'「捂月子」(穿蓋厚重衣物以「發汗驅風」,緊閉窗戶) - 可能引致脫水或中暑,在香港氣候下更危險。穿著舒適衣物並保持通風即可。' },
  { status:'refuted', en:'Alcohol-based cooking (rice wine, 燒酒) while breastfeeding - alcohol does transfer into breast milk. If used at all, it should be fully cooked off, not added raw, and not while nursing on demand.', zh:'哺乳期間使用酒類烹調(米酒、燒酒等) - 酒精確實會進入母乳。如需使用,必須完全煮至酒精揮發,並非生加,亦不宜在按需餵哺期間使用。' },
  { status:'cultural', en:'Cold & raw foods (salads, raw fruit/veg, ice water, cold desserts) - traditional belief that this stagnates digestion/circulation; not independently proven, but not known to be harmful either.', zh:'生冷食物(沙律、生果生菜、冰水、凍甜品) - 傳統認為會阻滞消化及氣血運行,未有獨立證據證實,但亦非已知有害。' },
  { status:'cultural', en:'Ginger and sesame oil used too early - several sources flag that these can delay wound healing if used before natural birth day 12 / C-section day 21; traditionally held back, not banned outright.', zh:'過早使用薑及麻油 - 多個來源指出,順產12天內、剖腹產21天內使用可能影響傷口癒合;傳統建議延後使用,並非完全禁止。' },
  { status:'cultural', en:'人參 (ginseng) specifically during confinement and while breastfeeding - unlike general tonics, this one is called out on its own: held to overstimulate uterine contraction too early and to suppress milk supply. Not independently proven, but specific enough to flag separately rather than lump in with "cooling/heating foods" in general.', zh:'坐月及哺乳期間使用人參 - 與一般補品不同,此項被特別獨立提出:認為會過早刺激子宮收縮及抑制奶量。未有獨立證據證實,但顧忌具體,故獨立列出,不歸入一般「寒涼/燥熱食物」。' },
  // Different in kind from the items above - not a traditional belief
  // being refuted or held as an unproven caution, but one traditional
  // confinement diets and modern postpartum nutrition actually agree
  // on, for overlapping but distinct reasons (digestion, fluid
  // retention, hemorrhoids made worse by pushing during vaginal birth).
  { status:'advised', en:'Excess oil, salt, and spicy food - traditional confinement diets avoid these, and modern postpartum nutrition agrees for its own reasons: less digestive burden, less fluid retention/edema, and less aggravation of postpartum hemorrhoids (common after vaginal delivery).', zh:'過多油份、鹽份及辛辣食物 - 傳統坐月飲食避免此類食物,現代產後營養學亦因應不同理由認同:減輕腸胃負擔、減少水腫,並避免加重產後痔瘡(順產後常見)。' },
]
// Added from real, cited sources on the 42-day core recovery window,
// activity/bathing timing, and the day-42 checkup convention (sources:
// shiuanti.com, derchen.com.tw, tinyanco.com.hk, a tsgh.ndmutsgh.edu.tw
// hospital patient-education page, and scribd-hosted HK/TW confinement
// references) - the 42-day figure is the clinical postpartum-recovery
// window (same window the 6-week checkup below is built around), distinct
// from "月子" colloquially meaning a 30-day month.
const CONFINEMENT_CORE_PERIOD_NOTE = {
  en: "The core physical recovery window is about 42 days, not the colloquial 30-day \"month\" (月子) - the uterus, cervix, and any tear/incision site take roughly 6 weeks to heal regardless of how the confinement itself is observed. Hong Kong and Taiwan hospitals schedule the standard postpartum checkup at day 42 for this reason, not day 30.",
  zh: "核心身體復原期約為42天,並非俗稱的30天「月子」- 子宮、子宮頸及任何撕裂/傷口位置,不論坐月安排如何,一般需約6週才能復原。因此香港及台灣醫院的標準產後檢查多安排在第42天,而非第30天。",
}
const CONFINEMENT_ACTIVITY_TIMING = [
  { key:'mobility',
    en:'Start getting up and walking a little within 6-12 hours after a vaginal birth (from around 12+ hours after a C-section, once cleared by your care team) - lying still longer than needed raises clot risk rather than helping recovery.',
    zh:'順產後6至12小時內應開始下床稍作走動;剖腹產則約12小時後(須經醫護確認可下床)。臥床過久並非有助復原,反而會增加血栓風險。' },
  { key:'bathing',
    en:'Showering (not a soaking bath) is generally fine from around week 2 for most people - a full bath is held off longer because the cervix is still closing and a soak raises infection risk. If there was a perineal tear, repair, or C-section incision, check timing with your own provider first.',
    zh:'對大部分人而言,約第2週起可淋浴(非浸浴)- 浸浴需延後較久,因子宮頸仍在閉合中,浸浴會增加感染風險。若有會陰撕裂、縫合或剖腹傷口,應先向醫護確認適合時間。' },
  { key:'wound_lochia',
    en:'Keep an eye on your wound (incision/perineal repair) and lochia (postpartum bleeding) as they heal - lochia normally fades from red to pink/brown to light/white over a few weeks. Fresh bright-red bleeding returning after it had slowed, a foul smell, fever, or a wound that\'s increasingly painful/swolling/discharging are not normal - contact your doctor.',
    zh:'留意傷口(剖腹傷口或會陰縫合)及惡露的復原情況 - 惡露一般會由鮮紅轉為粉/棕色,再轉為淡色/白色,歷時數週。若惡露減少後再次轉為鮮紅、有異味、發燒,或傷口持續疼痛/腫脹/有分泌物,均非正常現象,應聯絡醫生。' },
  { key:'heavy_lifting',
    en:"Avoid heavy lifting (anything heavier than carrying your own baby) for the first 4-6 weeks - too much intra-abdominal pressure before the pelvic floor and uterine ligaments have healed raises the risk of uterine prolapse.",
    zh:'首4至6週避免提重物(抱起嬰兒以外的重物)- 盤底肌肉及子宮韌帶尚未復原時承受過大腹腔壓力,會增加子宮脫垂風險。' },
]
// Not reproduced here (someone else's copyrighted work) - just what each
// one actually covers, so "I want to go deeper" has a real next step.
// Day-by-day milestones - the other half of bc-08 that was pinned as
// not-yet-built. Same posture as the rest of this feature: real, cited
// cultural practice, never medical guidance - and this genuinely varies
// by region/family more than the food phases above, so each entry says
// so rather than presenting one version as THE tradition (sources
// disagreed with each other on hair-shaving timing specifically).
// These are events for/about the BABY (first bath, hair-shaving, the
// full-month celebration) - distinct from the mother's own bathing/
// activity guidance in CONFINEMENT_ACTIVITY_TIMING above, a different
// subject under the same 坐月子 umbrella.
const CONFINEMENT_MILESTONES = [
  { key:'third_day',
    day:{en:'Day 3',zh:'第3天'},
    name:{en:'三朝禮 / 洗三 (Third-day ceremony)',zh:'三朝禮 / 洗三'},
    detail:{en:"Traditionally the baby's first ceremonial bath, often given by a midwife or elder rather than a parent - symbolic items (pomelo/longan leaves, a stone, a coin) sometimes go into the water for prosperity and a strong body. This is about the baby's bathing, not the mother's - see the showering guidance above for her own recovery timing.",zh:'傳統上為嬰兒首次的儀式性沐浴,多由產婆或長輩主持而非父母親自操刀 - 水中有時會放入柚葉、龍眼葉、石頭、銅錢等象徵物,寓意興旺及體壯。此項是關於嬰兒的沐浴,並非母親 - 母親自身的復原洗澡指引見上文。'} },
  { key:'hair_shave',
    day:{en:'Day 24, the full-month day, or day 40 - accounts differ',zh:'第24天、滿月當天或滿40天 - 各家說法不同'},
    name:{en:'剃頭 / 剃胎毛 (First haircut)',zh:'剃頭 / 剃胎毛'},
    detail:{en:"Shaving the baby's hair and eyebrows, symbolically clearing away \"old luck\" for new fortune. The cut hair is often kept, sometimes made into a keepsake brush or seal. Timing genuinely varies by family and region - some pick day 24, others the full-month day or day 40.",zh:'剃除嬰兒的頭髮及眉毛,象徵去除「舊運」,迎接新運。剃下的頭髮常被保留,有時製成胎毛筆或胎毛印章作紀念。各家各地做法確實不同 - 有人選第24天,有人選滿月當天或滿40天。'} },
  { key:'full_month',
    day:{en:'Day 30 - though many modern families now wait until day 60 ("double full month")',zh:'第30天 - 現代不少家庭延至第60天(雙滿月)'},
    name:{en:'滿月 / 彌月 (Full-month celebration)',zh:'滿月 / 彌月'},
    detail:{en:"Historically marked surviving the highest-risk early period, before modern medicine - celebrated with a banquet, thanking ancestors/deities, and sending out 油飯 (oiled rice) and red-dyed eggs to announce the news to family and friends. Many families now wait until day 60 instead, since confinement itself often runs longer than 30 days and a newborn's schedule is still unsettled at exactly one month.",zh:'古時代表嬰兒度過人生首個高風險階段,故設宴慶祝、祭拜祖先神明,並分送油飯及染紅雞蛋向親友報喜。現時不少家庭因坐月子時間已超過30天,加上滿月時嬰兒作息仍未穩定,而選擇延至第60天(雙滿月)舉行。'} },
]
// Visual metadata for the diary-page redesign of the milestones above -
// kept separate from CONFINEMENT_MILESTONES itself since estimateDay is
// only ever used to decide whether to show an upcoming-reminder ribbon,
// never shown as if it were a confirmed date (real timing genuinely
// varies by family, as each entry's own detail text already says) -
// the earliest day each entry itself cites.
const CONFINEMENT_MILESTONE_VISUALS = {
  third_day: { icon:'bath', accent:'#C9594A', accentSoft:'#F3DAD3', estimateDay:3 },
  hair_shave: { icon:'scissors', accent:'#7D8F6C', accentSoft:'#DEE6D4', estimateDay:24 },
  full_month: { icon:'moon', accent:'#B07D4F', accentSoft:'#EBDCC6', estimateDay:30 },
}
// Redrawn per your feedback that the old versions were ugly - these were
// trying to combine too many disconnected ideas in one shape (a peach
// with a leaf standing in for a bathing ceremony, a head-outline fused
// with a comb, a moon with a face and a floating egg). Each one now
// draws just the single clearest, most literal object for what the
// milestone is actually about - a wash basin for the first bath, a
// pair of scissors for the haircut (a comb read as architecture/columns
// at this size, scissors reads clearly), a moon with the traditional
// red egg sitting cleanly underneath it, not overlapping.
function MilestoneIllustration({ icon, accent, accentSoft }) {
  if (icon==='bath') return (
    <svg width="76" height="76" viewBox="0 0 120 120" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Bath illustration">
      <path d="M24 66 L96 66 C96 84 82 96 64 96 L56 96 C38 96 24 84 24 66 Z"/>
      <path d="M30 66 L30 42 C30 34 36 28 44 28"/>
      <path d="M40 78 C 46 82, 54 82, 60 78 C 66 82, 74 82, 80 78" strokeWidth="2.2" opacity="0.6"/>
      <circle cx="58" cy="18" r="2" fill={accent} stroke="none"/>
      <circle cx="70" cy="28" r="1.8" fill={accent} stroke="none"/>
      <circle cx="48" cy="14" r="1.4" fill={accent} stroke="none"/>
    </svg>
  )
  if (icon==='scissors') return (
    <svg width="76" height="76" viewBox="0 0 120 120" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Scissors illustration">
      <circle cx="32" cy="90" r="10"/>
      <circle cx="58" cy="90" r="10"/>
      <path d="M38 82 L65 55 L96 26"/>
      <path d="M52 82 L65 55 L96 90"/>
    </svg>
  )
  return (
    <svg width="76" height="76" viewBox="0 0 120 120" fill="none" stroke={accent} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" role="img" aria-label="Full moon celebration illustration">
      <circle cx="56" cy="46" r="28"/>
      <path d="M94 22 L97 29 L104 31 L97 33 L94 40 L91 33 L84 31 L91 29 Z" fill={accent} stroke="none"/>
      <circle cx="26" cy="24" r="2" fill={accent} stroke="none"/>
      <circle cx="20" cy="62" r="1.6" fill={accent} stroke="none"/>
      <ellipse cx="60" cy="96" rx="14" ry="18" fill={accentSoft} stroke={accent}/>
    </svg>
  )
}
// The postpartum "book" - cover + table of contents + chapters, wrapping
// every existing postpartum section (previously one long continuous
// scroll) in page-flip chrome instead. Six preset themes: the original 3
// reuse the exact accent colors the milestone pages already use, the 3
// added after your feedback (fairytale/dinosaur/galaxy) each carry their
// own cartoon default-cover icon below, not just a different color - and
// each theme now also carries the paper-texture/divider/dot colors that
// used to be hardcoded brown, so a non-brown theme like galaxy doesn't
// end up with brown ruled lines.
const JOURNAL_THEMES = {
  peach: { accent:'#C9594A', accentSoft:'#F3DAD3', paper:'#F7EFE2', ink:'#4A3B32', inkSoft:'#9C7456', ruleColor:'rgba(154,116,86,0.08)', marginColor:'rgba(201,140,122,0.35)', dotTrack:'#D9C9B4' },
  sage: { accent:'#7D8F6C', accentSoft:'#DEE6D4', paper:'#F2F1E8', ink:'#3E4538', inkSoft:'#7D8A6E', ruleColor:'rgba(125,143,108,0.1)', marginColor:'rgba(125,143,108,0.32)', dotTrack:'#D3DACB' },
  sand: { accent:'#B07D4F', accentSoft:'#EBDCC6', paper:'#F8F0E3', ink:'#4A3B2E', inkSoft:'#A1805A', ruleColor:'rgba(176,125,79,0.09)', marginColor:'rgba(176,125,79,0.32)', dotTrack:'#E3D2B8' },
  fairytale: { accent:'#5B7FC7', accentSoft:'#DCE6F7', paper:'#F3F6FC', ink:'#36406E', inkSoft:'#7A89B8', ruleColor:'rgba(91,127,199,0.09)', marginColor:'rgba(91,127,199,0.3)', dotTrack:'#CBD6EE' },
  dinosaur: { accent:'#5B8C3E', accentSoft:'#DCEBC7', paper:'#F3F6EA', ink:'#3E4A2A', inkSoft:'#79885E', ruleColor:'rgba(91,140,62,0.09)', marginColor:'rgba(91,140,62,0.3)', dotTrack:'#CEDFBA' },
  galaxy: { accent:'#8E7FC9', accentSoft:'#E8E3F7', paper:'#F5F3FB', ink:'#4A4570', inkSoft:'#8D86B3', ruleColor:'rgba(142,127,201,0.09)', marginColor:'rgba(142,127,201,0.3)', dotTrack:'#D9D3EF' },
}
function DefaultJournalCoverArt({ accent, themeKey, size=96 }) {
  const svgProps = { width:size, height:size, viewBox:'0 0 120 120', fill:'none', stroke:accent, strokeWidth:3, strokeLinecap:'round', strokeLinejoin:'round', role:'img', 'aria-label':'Journal cover illustration' }
  if (themeKey==='sage') return (
    <svg {...svgProps}>
      <path d="M60 102 L60 34"/>
      <path d="M60 58 C 40 58, 26 42, 26 24 C 44 24, 60 40, 60 58 Z"/>
      <path d="M60 74 C 82 74, 96 58, 96 40 C 78 40, 60 56, 60 74 Z"/>
    </svg>
  )
  if (themeKey==='sand') return (
    <svg {...svgProps}>
      <path d="M20 68 C 20 46, 38 30, 60 30 C 82 30, 100 46, 100 68"/>
      <path d="M24 82 Q 33 73, 42 82 T 60 82 T 78 82 T 96 82"/>
      <circle cx="60" cy="18" r="2" fill={accent} stroke="none"/>
    </svg>
  )
  if (themeKey==='fairytale') return (
    <svg {...svgProps}>
      <path d="M30 98 L34 54 L44 66 L50 36 L60 58 L70 36 L76 66 L86 54 L90 98 Z"/>
      <path d="M30 98 L90 98"/>
      <circle cx="60" cy="22" r="3" fill={accent} stroke="none"/>
      <circle cx="42" cy="32" r="1.8" fill={accent} stroke="none"/>
      <circle cx="78" cy="32" r="1.8" fill={accent} stroke="none"/>
    </svg>
  )
  if (themeKey==='dinosaur') return (
    <svg {...svgProps}>
      <path d="M18 90 C18 74, 27 65, 40 65 C40 50, 48 36, 62 30 C59 39, 61 46, 68 48 C84 51, 98 60, 99 76 C100 85, 95 90, 87 90 L87 100 L79 100 L79 91 L42 91 L42 100 L34 100 L34 90 Z"/>
      <path d="M62 30 L68 21 M66 38 L73 31 M71 45 L78 39"/>
      <circle cx="88" cy="74" r="1.8" fill={accent} stroke="none"/>
    </svg>
  )
  if (themeKey==='galaxy') return (
    <svg {...svgProps}>
      <path d="M74 20 C 54 20, 38 36, 38 56 C 38 76, 54 92, 74 92 C 60 92, 48 76, 48 56 C 48 36, 60 20, 74 20 Z"/>
      <path d="M26 34 L28 41 L35 43 L28 45 L26 52 L24 45 L17 43 L24 41 Z" fill={accent} stroke="none"/>
      <circle cx="90" cy="78" r="2.2" fill={accent} stroke="none"/>
      <circle cx="22" cy="76" r="1.6" fill={accent} stroke="none"/>
    </svg>
  )
  return (
    <svg {...svgProps}>
      <path d="M78 28 C 58 28, 44 46, 44 65 C 44 84, 58 100, 78 100 C 67 93, 58 80, 58 65 C 58 50, 67 35, 78 28 Z"/>
      <circle cx="30" cy="38" r="1.8" fill={accent} stroke="none"/>
      <circle cx="42" cy="24" r="1.8" fill={accent} stroke="none"/>
      <circle cx="22" cy="58" r="1.8" fill={accent} stroke="none"/>
      <circle cx="34" cy="80" r="1.8" fill={accent} stroke="none"/>
    </svg>
  )
}
// Redrawn per your feedback - the cover used to scatter the exact same
// sparkle shape around every theme, just recoloured, which isn't really
// "theme specific." Each theme now gets its own small motif scattered
// around the card instead: blossom petals for peach, leaf sprigs for
// sage, waves/a shell for sand, stars for fairytale, leaves for
// dinosaur, stars scattered like a night sky for galaxy.
function CoverDecorations({ themeKey, accent }) {
  const fillProps = { fill:accent, 'aria-hidden':'true' }
  const strokeProps = { fill:'none', stroke:accent, strokeWidth:2, strokeLinecap:'round', strokeLinejoin:'round', 'aria-hidden':'true' }
  if (themeKey==='sage') return (<>
    <svg width="20" height="20" viewBox="0 0 24 24" style={{position:'absolute',top:20,left:22,opacity:0.45}} {...fillProps}><path d="M12 20 C12 14 12 8 12 4 C 6 6 4 12 8 16 C 10 18 11 19 12 20 Z"/></svg>
    <svg width="14" height="14" viewBox="0 0 24 24" style={{position:'absolute',top:26,right:26,opacity:0.35}} {...fillProps}><path d="M12 20 C12 15 12 10 12 6 C17 8 18 13 15 16 C13 18 12 19 12 20 Z"/></svg>
    <svg width="11" height="11" viewBox="0 0 24 24" style={{position:'absolute',bottom:22,left:32,opacity:0.3}} {...fillProps}><path d="M12 20 C12 16 12 11 12 8 C 8 9 7 13 10 16 Z"/></svg>
  </>)
  if (themeKey==='sand') return (<>
    <svg width="28" height="14" viewBox="0 0 40 20" style={{position:'absolute',top:24,left:20,opacity:0.4}} {...strokeProps}><path d="M2 14 Q10 4 18 14 T34 14"/></svg>
    <svg width="16" height="16" viewBox="0 0 24 24" style={{position:'absolute',top:22,right:26,opacity:0.35}} {...strokeProps}><path d="M12 4 C6 4 4 10 6 15 C8 19 16 19 18 15 C20 10 18 4 12 4 Z"/><path d="M12 4 L12 19" strokeWidth="1.4"/></svg>
    <svg width="22" height="11" viewBox="0 0 40 20" style={{position:'absolute',bottom:22,left:28,opacity:0.3}} {...strokeProps}><path d="M2 14 Q10 4 18 14 T34 14"/></svg>
  </>)
  if (themeKey==='fairytale') return (<>
    <svg width="18" height="18" viewBox="0 0 24 24" style={{position:'absolute',top:18,left:22,opacity:0.5}} {...fillProps}><path d="M12 3 L13.8 9.3 L20 11 L13.8 12.7 L12 19 L10.2 12.7 L4 11 L10.2 9.3 Z"/></svg>
    <svg width="14" height="14" viewBox="0 0 24 24" style={{position:'absolute',top:24,right:26,opacity:0.4}} {...fillProps}><path d="M12 3 L13.8 9.3 L20 11 L13.8 12.7 L12 19 L10.2 12.7 L4 11 L10.2 9.3 Z"/></svg>
    <svg width="9" height="9" viewBox="0 0 24 24" style={{position:'absolute',bottom:22,left:30,opacity:0.3}} {...fillProps}><circle cx="12" cy="12" r="10"/></svg>
  </>)
  if (themeKey==='dinosaur') return (<>
    <svg width="20" height="20" viewBox="0 0 24 24" style={{position:'absolute',top:20,left:22,opacity:0.4}} {...fillProps}><path d="M12 20 C12 14 12 8 12 4 C 6 6 4 12 8 16 C 10 18 11 19 12 20 Z"/></svg>
    <svg width="16" height="16" viewBox="0 0 24 24" style={{position:'absolute',bottom:24,right:28,opacity:0.35}} {...fillProps}><ellipse cx="12" cy="17" rx="5" ry="4"/><ellipse cx="6" cy="8" rx="2" ry="2.6"/><ellipse cx="12" cy="5" rx="2" ry="2.6"/><ellipse cx="18" cy="8" rx="2" ry="2.6"/></svg>
    <svg width="12" height="12" viewBox="0 0 24 24" style={{position:'absolute',top:46,right:40,opacity:0.3}} {...fillProps}><path d="M12 20 C12 14 12 8 12 4 C 6 6 4 12 8 16 C 10 18 11 19 12 20 Z"/></svg>
  </>)
  if (themeKey==='galaxy') return (<>
    <svg width="16" height="16" viewBox="0 0 24 24" style={{position:'absolute',top:18,left:24,opacity:0.5}} {...fillProps}><path d="M12 3 L13.8 9.3 L20 11 L13.8 12.7 L12 19 L10.2 12.7 L4 11 L10.2 9.3 Z"/></svg>
    <svg width="9" height="9" viewBox="0 0 24 24" style={{position:'absolute',top:52,left:40,opacity:0.35}} {...fillProps}><circle cx="12" cy="12" r="10"/></svg>
    <svg width="11" height="11" viewBox="0 0 24 24" style={{position:'absolute',top:24,right:28,opacity:0.4}} {...fillProps}><circle cx="12" cy="12" r="10"/></svg>
    <svg width="6" height="6" viewBox="0 0 24 24" style={{position:'absolute',bottom:24,left:30,opacity:0.3}} {...fillProps}><circle cx="12" cy="12" r="10"/></svg>
    <svg width="7" height="7" viewBox="0 0 24 24" style={{position:'absolute',bottom:30,right:34,opacity:0.3}} {...fillProps}><circle cx="12" cy="12" r="10"/></svg>
  </>)
  // peach (default)
  return (<>
    <svg width="18" height="18" viewBox="0 0 24 24" style={{position:'absolute',top:20,left:24,opacity:0.4}} {...strokeProps}><path d="M12 4 C6 4 4 10 6 15 C8 19 16 19 18 15 C20 10 18 4 12 4 Z"/></svg>
    <svg width="12" height="12" viewBox="0 0 24 24" style={{position:'absolute',top:26,right:28,opacity:0.3}} {...strokeProps}><path d="M12 4 C6 4 4 10 6 15 C8 19 16 19 18 15 C20 10 18 4 12 4 Z"/></svg>
    <svg width="10" height="10" viewBox="0 0 24 24" style={{position:'absolute',bottom:22,left:32,opacity:0.3}} {...strokeProps}><path d="M12 4 C6 4 4 10 6 15 C8 19 16 19 18 15 C20 10 18 4 12 4 Z"/></svg>
  </>)
}
// The confinement guide chapter used to be one long scroll of text - split
// into its own mini flip-pages (same prev/next + dot pattern as the
// milestones chapter) with a simple cartoon badge per page, so it's not
// just a wall of words.
const CONFINEMENT_GUIDE_PAGES = [
  { key:'core', icon:'calendar', title:{en:'How long is the core recovery window?',zh:'核心復原期有多長?'} },
  { key:'activity', icon:'bath', title:{en:'Activity, bathing & monitoring',zh:'活動、沐浴及監察'} },
  { key:'avoid', icon:'avoid', title:{en:'To limit or avoid',zh:'需限制或避免'} },
  { key:'reading', icon:'book', title:{en:'Want to read more?',zh:'想了解更多?'} },
]
function GuideIllustration({ icon, accent, size=60 }) {
  const svgProps = { width:size, height:size, viewBox:'0 0 120 120', fill:'none', stroke:accent, strokeWidth:3, strokeLinecap:'round', strokeLinejoin:'round', role:'img', 'aria-hidden':'true' }
  if (icon==='bath') return (
    <svg {...svgProps}>
      <path d="M20 70 L100 70 C100 86 88 96 72 96 L48 96 C32 96 20 86 20 70 Z"/>
      <path d="M28 70 L28 46 C28 38 34 32 42 32"/>
      <path d="M60 24 C60 30 54 30 54 36 C54 42 60 42 60 48"/>
    </svg>
  )
  if (icon==='avoid') return (
    <svg {...svgProps}>
      <circle cx="60" cy="60" r="38"/>
      <line x1="34" y1="34" x2="86" y2="86"/>
    </svg>
  )
  if (icon==='book') return (
    <svg {...svgProps}>
      <path d="M60 34 C52 26 36 26 24 30 L24 92 C36 88 52 88 60 96 C68 88 84 88 96 92 L96 30 C84 26 68 26 60 34 Z"/>
      <line x1="60" y1="34" x2="60" y2="96"/>
    </svg>
  )
  return (
    <svg {...svgProps}>
      <rect x="24" y="30" width="72" height="66" rx="8"/>
      <line x1="24" y1="48" x2="96" y2="48"/>
      <line x1="42" y1="20" x2="42" y2="38"/>
      <line x1="78" y1="20" x2="78" y2="38"/>
      <circle cx="60" cy="70" r="12"/>
    </svg>
  )
}
const POSTPARTUM_CHAPTERS = [
  { key:'warnings', title:{en:'Urgent Warning Signs',zh:'緊急警號'} },
  { key:'epds', title:{en:'Mental Health Check-in',zh:'情緒健康檢視'} },
  { key:'checklist', title:{en:'Recovery Checklist',zh:'產後復原清單'} },
  { key:'plan', title:{en:'My Recovery Plan',zh:'我的調理方案'} },
  { key:'diary', title:{en:'Daily Diary',zh:'每日日記'} },
  { key:'guide', title:{en:'Confinement Guide',zh:'坐月指南'} },
  { key:'milestones', title:{en:"Baby's Milestone Days",zh:'寶寶的里程碑日子'} },
]
const CONFINEMENT_FURTHER_READING = [
  { title:'The First Forty Days', author:'Heng Ou', focus:{en:'A modern translation of confinement practice - keeps the recipes/soups/rest philosophy, drops the unscientific taboos (e.g. no showering).',zh:'將坐月傳統轉化為現代做法 - 保留湯水食療及休養理念,剔除無科學根據的禁忌(如不可洗澡)。'} },
  { title:'Real Food for Pregnancy', author:'Lily Nichols, RDN', focus:{en:'Clinical prenatal/postpartum nutrition, peer-reviewed - the science behind why warm, protein/collagen-rich foods support tissue repair.',zh:'具臨床及同行評審根據的孕產營養書 - 解釋溫熱、高蛋白/膠原質食物如何幫助組織修復的科學原理。'} },
  { title:'The Fourth Trimester', author:'Kimberly Ann Johnson', focus:{en:'Physical recovery (pelvic floor, hormones) combined with structured postpartum rest.',zh:'身體復原(盤底肌肉、荷爾蒙)與有系統的產後休養相結合。'} },
  { title:'Good Moms Have Scary Thoughts', author:'Karen Kleiman, MSW', focus:{en:'Postpartum anxiety/intrusive thoughts - widely recommended by perinatal therapists.',zh:'產後焦慮及侵入性想法 - 受產後治療師廣泛推薦。'} },
]
const POSTPARTUM_RECOVERY_ITEMS = [
  { key:'incision_healing', en:"Incision/perineal healing checked by a provider", zh:'傷口/會陰癒合情況已由醫護檢查' },
  { key:'bleeding_normal', en:'Postpartum bleeding (lochia) back to normal, nothing concerning', zh:'產後出血(惡露)已回復正常,無異常情況' },
  { key:'pelvic_floor', en:'Pelvic floor exercises started', zh:'已開始盤底肌肉訓練' },
  { key:'six_week_checkup', en:'6-week postpartum check-up completed', zh:'已完成產後6週檢查' },
  { key:'contraception', en:'Contraception plan discussed', zh:'已討論避孕計劃' },
  { key:'feeding_support', en:'Breastfeeding/feeding support arranged, if needed', zh:'如有需要,已安排餵哺支援' },
  { key:'rest_support', en:'Sleep & rest support from family/helper discussed', zh:'已與家人/傭工討論睡眠及休息支援' },
  { key:'mood_checkin', en:"Checked in on how you're feeling emotionally - if low mood, anxiety, or anything feels off lasts more than 2 weeks, contact your doctor", zh:'已檢視自己的情緒狀態 - 若情緒低落、焦慮或任何不適持續超過2週,請聯絡醫生' },
]
// bc-05 - the real Edinburgh Postnatal Depression Scale (EPDS), transcribed
// verbatim from the text the user supplied (a Perinatal Services BC
// distribution copy; original: Cox JL, Holden JM, Sagovsky R. "Detection of
// postnatal depression: development of the 10-item Edinburgh Postnatal
// Depression Scale." Br J Psychiatry. 1987;150:782-786. (c) The Royal College
// of Psychiatrists, reprinted with permission). Each option's point value is
// exactly as printed next to it - no re-deriving ascending/descending order,
// since getting that backwards on a self-harm item would be a real-harm bug,
// not a cosmetic one. For use 28-32 weeks antenatal and 6-8 weeks postpartum,
// per the instrument's own header - not gated to postpartum like the
// recovery checklist above. English only for now: a Chinese translation
// exists (the source page points to perinatalservicesbc.ca for one) but
// isn't in hand here, and this is exactly the kind of wording where an
// unverified machine translation of a validated instrument could shift
// what's actually being asked - not guessing it.
// bc-10 - urgent maternal warning signs, during pregnancy and up to a
// year postpartum. Real content, cross-referenced against several state
// health department reproductions of the same ACOG/AIM (Alliance for
// Innovation on Maternal Health) "Urgent Maternal Warning Signs"
// resource (Texas DSHS, Michigan MDHHS, Tennessee DOH, Boston Medical
// Center) - not ACOG's own copyrighted wording verbatim (their site
// wasn't reachable from this environment to pull exact text), but the
// same real symptom set every one of those independent reproductions
// agrees on. It's a single list, not tiered by urgency, with one
// instruction that applies to every item - corrects an earlier assumed
// "call 911 / call your doctor / mention at next visit" tiering that
// turned out not to be how the real source is actually structured.
const URGENT_WARNING_SIGNS = [
  { en:'Headache that is severe or does not go away', zh:'嚴重或持續不退的頭痛' },
  { en:'Dizziness or fainting', zh:'頭暈或暈厥' },
  { en:'Changes in vision', zh:'視力變化' },
  { en:'Fever over 38°C (100.4°F)', zh:'體溫超過38°C' },
  { en:'Trouble breathing', zh:'呼吸困難' },
  { en:'Chest pain or a fast or irregular heartbeat', zh:'胸痛或心跳過快/不規律' },
  { en:'Severe belly pain that does not go away', zh:'嚴重且持續不退的腹痛' },
  { en:'Severe nausea or vomiting', zh:'嚴重噁心或嘔吐' },
  { en:'Vaginal bleeding or fluid leaking, or foul-smelling discharge', zh:'陰道出血、漏液,或有異味的分泌物' },
  { en:'Swelling, redness, or pain in a leg or arm', zh:'腿部或手臂腫脹、發紅或疼痛' },
  { en:'Extreme swelling of your hands or face', zh:'手部或臉部嚴重腫脹' },
  { en:'Overwhelming tiredness', zh:'極度疲倦' },
  { en:'Thoughts of harming yourself or your baby', zh:'出現傷害自己或寶寶的想法' },
  { en:'Baby moving less than usual (during pregnancy)', zh:'胎動比平常減少(懷孕期間)' },
]
const EPDS_ITEMS = [
  { key:1, en:'I have been able to laugh and see the funny side of things', options:[
    {points:0, en:'As much as I always could'}, {points:1, en:'Not quite so much now'}, {points:2, en:'Definitely not so much now'}, {points:3, en:'Not at all'},
  ]},
  { key:2, en:'I have looked forward with enjoyment to things', options:[
    {points:0, en:'As much as I ever did'}, {points:1, en:'Rather less than I used to'}, {points:2, en:'Definitely less than I used to'}, {points:3, en:'Hardly at all'},
  ]},
  { key:3, en:'I have blamed myself unnecessarily when things went wrong', options:[
    {points:3, en:'Yes, most of the time'}, {points:2, en:'Yes, some of the time'}, {points:1, en:'Not very often'}, {points:0, en:'No, never'},
  ]},
  { key:4, en:'I have been anxious or worried for no good reason', options:[
    {points:0, en:'No, not at all'}, {points:1, en:'Hardly ever'}, {points:2, en:'Yes, sometimes'}, {points:3, en:'Yes, very often'},
  ]},
  { key:5, en:'I have felt scared or panicky for no very good reason', options:[
    {points:3, en:'Yes, quite a lot'}, {points:2, en:'Yes, sometimes'}, {points:1, en:'No, not much'}, {points:0, en:'No, not at all'},
  ]},
  { key:6, en:'Things have been getting on top of me', options:[
    {points:3, en:"Yes, most of the time I haven't been able to cope"}, {points:2, en:"Yes, sometimes I haven't been coping as well as usual"}, {points:1, en:'No, most of the time I have coped quite well'}, {points:0, en:'No, I have been coping as well as ever'},
  ]},
  { key:7, en:'I have been so unhappy that I have had difficulty sleeping', options:[
    {points:3, en:'Yes, most of the time'}, {points:2, en:'Yes, sometimes'}, {points:1, en:'Not very often'}, {points:0, en:'No, not at all'},
  ]},
  { key:8, en:'I have felt sad or miserable', options:[
    {points:3, en:'Yes, most of the time'}, {points:2, en:'Yes, quite often'}, {points:1, en:'Not very often'}, {points:0, en:'No, not at all'},
  ]},
  { key:9, en:'I have been so unhappy that I have been crying', options:[
    {points:3, en:'Yes, most of the time'}, {points:2, en:'Yes, quite often'}, {points:1, en:'Only occasionally'}, {points:0, en:'No, never'},
  ]},
  { key:10, en:'The thought of harming myself has occurred to me', options:[
    {points:3, en:'Yes, quite often'}, {points:2, en:'Sometimes'}, {points:1, en:'Hardly ever'}, {points:0, en:'Never'},
  ]},
]
// High-risk maternal monitoring (bm-03) - gestational diabetes glucose
// log with meal-tagging, pre-eclampsia BP tracking (flagged at the
// 140/90 mmHg threshold given directly in the feature doc), and
// kick-count sessions. Glucose is flagged against the IADPSG 75g-OGTT
// consensus cutoffs above - added on your explicit go-ahead, since the
// right cutoff depends on which test protocol was actually used and a
// wrong guess here would be worse than the no-flag default this shipped
// with originally.
function BumpHealthScreen({ isEn, patient={}, bumpSubscriptionId, initialTab, onSwitchBumpSubscription }) {
  const __theme = useContext(ThemeContext)
  // Real bug: this screen only ever showed whichever ONE bump pass it was
  // handed - a patient with a concurrent pregnancy AND an earlier still-
  // open postpartum pass had no reliable way to reach the other one's own
  // confinement guide/EPDS/recovery checklist, since that depended on
  // finding a specific banner elsewhere in Account Settings. Self-
  // contained now: this screen checks for itself whether another open
  // pass exists for this patient and surfaces a direct switch, wherever
  // it was opened from.
  const [otherBumpPass,setOtherBumpPass]=useState(null)
  useEffect(() => {
    if (!patient?.id) return
    supabase.from('bump_subscriptions').select('*').eq('patient_id',patient.id).is('graduated_at',null).then(({data}) => {
      const other = (data||[]).find(r => r.id !== bumpSubscriptionId)
      setOtherBumpPass(other || null)
    })
  }, [patient?.id, bumpSubscriptionId])
  // Real gap this closes: opening the OTHER (postpartum) pass via the
  // "Also finishing postpartum recovery" banner always landed on
  // Monitoring by default - the confinement guide/EPDS/recovery
  // checklist live on the Postpartum tab, so they were there, just not
  // where the patient tapping that banner would think to look first.
  const [bumpTab,setBumpTab]=useState(initialTab||'monitoring')
  const [bumpRow,setBumpRow]=useState(null)
  const [bpLogs,setBpLogs]=useState([])
  const [glucoseLogs,setGlucoseLogs]=useState([])
  const [weightLogs,setWeightLogs]=useState([])
  const [kickLogs,setKickLogs]=useState([])
  const [documents,setDocuments]=useState([])
  // Real OBGYN consultation notes (ClinicOpsApp.jsx's note_template='obgyn'
  // tag) - distinct from the logs above, which are the patient's own
  // readings, not the doctor's. bm-01's ledger was built pulling from the
  // Bump-specific tables only; this is the piece that was still missing -
  // see downloadMaternalSummary below.
  const [obgynNotes,setObgynNotes]=useState([])
  const [loading,setLoading]=useState(true)
  const [bpForm,setBpForm]=useState({systolic:'',diastolic:''})
  const [glucoseForm,setGlucoseForm]=useState({value:'',context:'fasting'})
  const [weightSetupForm,setWeightSetupForm]=useState({prePregWeightKg:'',prePregHeightCm:'',isTwin:false})
  const [savingWeightSetup,setSavingWeightSetup]=useState(false)
  const [weightLogForm,setWeightLogForm]=useState({weightKg:''})
  const [saving,setSaving]=useState(false)
  const [kickSession,setKickSession]=useState(null) // {startedAt, count} while a count is in progress
  const [exportingPdf,setExportingPdf]=useState(false)
  const [exportingHandoff,setExportingHandoff]=useState(false)
  const [allergies,setAllergies]=useState([])
  const [conditions,setConditions]=useState([])
  const [medications,setMedications]=useState([])
  const [recoveryChecks,setRecoveryChecks]=useState([])
  const [epdsScreens,setEpdsScreens]=useState([])
  const [epdsAnswers,setEpdsAnswers]=useState({})
  // Your request: the postpartum tab got long once the confinement guide
  // joined EPDS/recovery there too - collapsed behind a click rather than
  // always showing all 10 questions inline.
  const [epdsFormOpen,setEpdsFormOpen]=useState(false)
  const [epdsSaving,setEpdsSaving]=useState(false)
  const [epdsResult,setEpdsResult]=useState(null)
  const [activePolicy,setActivePolicy]=useState(null)
  const [exportingAdmission,setExportingAdmission]=useState(false)
  // Your call: this is the actual main point of recording everything
  // above - a mother picking what goes into her own keepsake, not a
  // clinical handoff document. Reuses the same data already loaded by
  // load() below (no new queries) and the same PDF helpers as the three
  // clinical exports above, just letting the patient choose the
  // sections instead of a fixed clinical set.
  const [journalExportOpen,setJournalExportOpen]=useState(false)
  const [journalSections,setJournalSections]=useState({ pregnancy:true, bp:true, glucose:true, kicks:true, biometry:true, recovery:true, epds:true, journal:true, birthPlan:true, obgynNotes:true, documents:true })
  const [exportingJournal,setExportingJournal]=useState(false)
  const [biometryLogs,setBiometryLogs]=useState([])
  const [biometryForm,setBiometryForm]=useState({ scanDate:'', efw:'' })
  // Tools tab - contraction timer, hospital bag checklist, birth plan
  // builder, mood/symptom journal. None of these need a verified medical
  // source (they're organizational tools / the patient's own words), so
  // unlike the clinical logs above they didn't wait on anything.
  const [contractionLogs,setContractionLogs]=useState([])
  const [contractionStart,setContractionStart]=useState(null) // Date while a contraction is being timed
  const [bagChecked,setBagChecked]=useState([])
  // Partner follow - the real gap versus Flo/Ovia found live-testing (see
  // pages/api/patient/create_bump_partner_invite.js for the full reasoning
  // on why the partner's own view stays deliberately narrow).
  const [partnerLinks,setPartnerLinks]=useState([])
  const [creatingPartnerInvite,setCreatingPartnerInvite]=useState(false)
  const [newPartnerInvite,setNewPartnerInvite]=useState(null)
  const [drugSafetyQuery,setDrugSafetyQuery]=useState('')
  const [birthPlanForm,setBirthPlanForm]=useState({ painRelief:'', companions:'', feeding:'', specialRequests:'' })
  const [birthPlanSaving,setBirthPlanSaving]=useState(false)
  const [birthPlanSaved,setBirthPlanSaved]=useState(false)
  const [journalEntries,setJournalEntries]=useState([])
  const [journalForm,setJournalForm]=useState({ text:'', mood:'' })
  const [journalSaving,setJournalSaving]=useState(false)
  // Confinement tool (bc-08 redesign) - "bring your own plan" free text
  // plus a daily tracker, replacing the removed CONFINEMENT_PHASES/
  // CONFINEMENT_HERBS recipe content.
  const [confinementPlanDraft,setConfinementPlanDraft]=useState('')
  const [confinementPlanSaving,setConfinementPlanSaving]=useState(false)
  const [confinementPlanSaved,setConfinementPlanSaved]=useState(false)
  const [milestonePage,setMilestonePage]=useState(0)
  const [guidePage,setGuidePage]=useState(0)
  // The postpartum book - defaults to the cover every time this tab is
  // entered (not remembered across visits), per your call.
  const [postpartumBookView,setPostpartumBookView]=useState('cover')
  const [diaryViewDate,setDiaryViewDate]=useState(()=>new Date().toISOString().slice(0,10))
  const [diaryDateLoading,setDiaryDateLoading]=useState(false)
  const [coverUploading,setCoverUploading]=useState(false)
  const [coverPhotoUrl,setCoverPhotoUrl]=useState(null)

  useEffect(() => {
    if (bumpTab==='postpartum') { setPostpartumBookView('cover'); setDiaryViewDate(new Date().toISOString().slice(0,10)); setGuidePage(0) }
  }, [bumpTab])

  useEffect(() => {
    if (!bumpRow?.journal_cover_photo_path) { setCoverPhotoUrl(null); return }
    supabase.storage.from('bump-journal-covers').createSignedUrl(bumpRow.journal_cover_photo_path, 3600).then(({data})=>setCoverPhotoUrl(data?.signedUrl||null))
  }, [bumpRow?.journal_cover_photo_path])

  // Loads whichever day is being viewed into the same confinementLogForm
  // the tracker always used - one shared form, just re-pointed at
  // whatever date the diary chapter's prev/next day arrows land on,
  // instead of always meaning "today."
  useEffect(() => {
    if (postpartumBookView!=='diary' || !bumpSubscriptionId) return
    let cancelled=false
    async function loadDay() {
      setDiaryDateLoading(true)
      const { data } = await supabase.from('confinement_daily_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).eq('log_date',diaryViewDate).maybeSingle()
      if (cancelled) return
      setConfinementLogForm(data ? {
        lochiaStatus: data.lochia_status||'', hydrationCups: data.hydration_cups!=null?String(data.hydration_cups):'',
        mood: data.mood||'', activityDone: !!data.activity_done, note: data.note||'',
      } : { lochiaStatus:'', hydrationCups:'', mood:'', activityDone:false, note:'' })
      setDiaryDateLoading(false)
    }
    loadDay()
    return () => { cancelled=true }
  }, [postpartumBookView, diaryViewDate, bumpSubscriptionId])

  async function handleCoverUpload(file) {
    if (!file || !bumpSubscriptionId) return
    setCoverUploading(true)
    const path = `${bumpSubscriptionId}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('bump-journal-covers').upload(path, file)
    if (!error) await supabase.from('bump_subscriptions').update({ journal_cover_photo_path: path }).eq('id', bumpSubscriptionId)
    await load()
    setCoverUploading(false)
  }
  async function setCoverTheme(theme) {
    await supabase.from('bump_subscriptions').update({ journal_cover_theme: theme }).eq('id', bumpSubscriptionId)
    await load()
  }
  function shiftDiaryDate(deltaDays) {
    const d = new Date(diaryViewDate+'T00:00:00')
    d.setDate(d.getDate()+deltaDays)
    const next = d.toISOString().slice(0,10)
    const todayStr = new Date().toISOString().slice(0,10)
    const earliestStr = bumpRow?.child_dob ? bumpRow.child_dob.slice(0,10) : null
    if (next > todayStr) return
    if (earliestStr && next < earliestStr) return
    setDiaryViewDate(next)
  }
  const [confinementLogs,setConfinementLogs]=useState([])
  const [confinementLogForm,setConfinementLogForm]=useState({ lochiaStatus:'', hydrationCups:'', mood:'', activityDone:false, note:'' })
  const [confinementLogSaving,setConfinementLogSaving]=useState(false)
  // 陪月 (confinement helper) directory - admin-managed listings, free to
  // list (see medsa-admin's new tab). Independent of bumpSubscriptionId's
  // own load() below since the helper list itself isn't pass-specific.
  const [confinementHelpers,setConfinementHelpers]=useState([])
  const [myConfinementInquiries,setMyConfinementInquiries]=useState([])
  const [inquiringHelper,setInquiringHelper]=useState(null)
  const [inquiryMessage,setInquiryMessage]=useState('')
  const [savingInquiry,setSavingInquiry]=useState(false)
  useEffect(() => {
    supabase.from('confinement_helpers').select('*').eq('status','active').order('display_name').then(({data})=>setConfinementHelpers(data||[]))
  }, [])
  async function loadMyConfinementInquiries() {
    if (!patient?.id) return
    const { data } = await supabase.from('confinement_inquiries').select('*, confinement_helpers(display_name)').eq('patient_id',patient.id).order('created_at',{ascending:false})
    setMyConfinementInquiries(data||[])
  }
  useEffect(() => { loadMyConfinementInquiries() }, [patient?.id])
  async function submitConfinementInquiry() {
    if (!inquiringHelper || !patient?.id) return
    setSavingInquiry(true)
    await supabase.from('confinement_inquiries').insert({
      patient_id: patient.id, helper_id: inquiringHelper.id, bump_subscription_id: bumpSubscriptionId||null,
      requested_start_date: bumpRow?.predicted_due_date || null,
      message: inquiryMessage.trim()||null,
    })
    setSavingInquiry(false); setInquiringHelper(null); setInquiryMessage('')
    await loadMyConfinementInquiries()
  }

  // Only the very first load shows the full "Loading…" screen - every
  // reload after adding/deleting an entry used to set loading=true again
  // too, which unmounted the whole screen for a frame and looked like a
  // flash/refresh glitch rather than a quiet background update.
  async function load(isInitial=false) {
    if (!bumpSubscriptionId) { setLoading(false); return }
    if (isInitial) setLoading(true)
    const [{data:sub},{data:bp},{data:g},{data:w},{data:k},{data:docs},{data:allergyRows},{data:condRows},{data:medRows},{data:recovery},{data:epds},{data:policies},{data:biometry},{data:contractions},{data:journal},{data:obgyn},{data:confinementLogRows}] = await Promise.all([
      supabase.from('bump_subscriptions').select('*').eq('id',bumpSubscriptionId).maybeSingle(),
      supabase.from('bump_bp_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('recorded_at',{ascending:false}).limit(30),
      supabase.from('bump_glucose_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('recorded_at',{ascending:false}).limit(30),
      supabase.from('bump_weight_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('recorded_at',{ascending:true}),
      supabase.from('bump_kick_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('started_at',{ascending:false}).limit(20),
      patient?.id ? supabase.from('medical_record_attachments').select('*').eq('patient_id',patient.id).in('category', BUMP_DOC_TYPES.map(t=>t.value)).order('uploaded_at',{ascending:false}) : Promise.resolve({data:[]}),
      patient?.id ? supabase.from('allergies').select('*').eq('patient_id',patient.id) : Promise.resolve({data:[]}),
      patient?.id ? supabase.from('conditions').select('*').eq('patient_id',patient.id).eq('active',true) : Promise.resolve({data:[]}),
      patient?.id ? supabase.from('medications').select('*').eq('patient_id',patient.id) : Promise.resolve({data:[]}),
      supabase.from('bump_recovery_checklist').select('*').eq('bump_subscription_id',bumpSubscriptionId),
      supabase.from('bump_epds_screens').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('completed_at',{ascending:false}),
      patient?.id ? supabase.from('agent_policies').select('*, insurance_plans(company_name)').eq('patient_id',patient.id).in('status',['active','renewal_in_progress']).eq('underwriter_status','approved').order('renewal_date',{ascending:true}).limit(1) : Promise.resolve({data:[]}),
      supabase.from('bump_fetal_biometry').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('scan_date',{ascending:false}),
      supabase.from('bump_contraction_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('started_at',{ascending:false}).limit(30),
      supabase.from('bump_journal_entries').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('created_at',{ascending:false}).limit(30),
      patient?.id ? supabase.from('medical_records').select('date_of_record, diagnosis, notes, icd10_code, institutions(name)').eq('patient_id',patient.id).eq('note_template','obgyn').order('date_of_record',{ascending:false}) : Promise.resolve({data:[]}),
      supabase.from('confinement_daily_logs').select('*').eq('bump_subscription_id',bumpSubscriptionId).order('log_date',{ascending:false}).limit(30),
    ])
    setBumpRow(sub||null)
    setConfinementLogs(confinementLogRows||[])
    if (isInitial) setConfinementPlanDraft(sub?.confinement_plan_text || '')
    setBpLogs(bp||[]); setGlucoseLogs(g||[]); setWeightLogs(w||[]); setKickLogs(k||[]); setDocuments(docs||[])
    setAllergies(allergyRows||[]); setConditions(condRows||[]); setMedications(medRows||[])
    setRecoveryChecks(recovery||[])
    setEpdsScreens(epds||[])
    setActivePolicy((policies||[])[0]||null)
    setBiometryLogs(biometry||[])
    setContractionLogs(contractions||[])
    setJournalEntries(journal||[])
    setObgynNotes(obgyn||[])
    setBagChecked(sub?.hospital_bag_checked||[])
    if (isInitial) setBirthPlanForm(sub?.birth_plan || { painRelief:'', companions:'', feeding:'', specialRequests:'' })
    if (isInitial) setWeightSetupForm({ prePregWeightKg: sub?.pre_pregnancy_weight_kg!=null?String(sub.pre_pregnancy_weight_kg):'', prePregHeightCm: sub?.pre_pregnancy_height_cm!=null?String(sub.pre_pregnancy_height_cm):'', isTwin: !!sub?.is_twin_pregnancy })
    if (bumpSubscriptionId) {
      const { data: links } = await supabase.from('bump_partner_links').select('*').eq('bump_subscription_id', bumpSubscriptionId).neq('status','revoked').order('created_at',{ascending:false})
      setPartnerLinks(links||[])
    }
    setLoading(false)
  }
  useEffect(() => { load(true) }, [bumpSubscriptionId])

  async function handleCreatePartnerInvite() {
    if (!bumpSubscriptionId || !patient?.id) return
    setCreatingPartnerInvite(true)
    const res = await fetch('/api/patient/create_bump_partner_invite', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ bumpSubscriptionId, patientId: patient.id }),
    })
    const data = await res.json()
    setCreatingPartnerInvite(false)
    if (data.status === 'OK') { setNewPartnerInvite(data.inviteCode); load() }
  }

  async function handleRevokePartnerLink(linkId) {
    await fetch('/api/patient/revoke_bump_partner', {
      method: 'POST', headers: {'Content-Type':'application/json'},
      body: JSON.stringify({ linkId, patientId: patient?.id }),
    })
    load()
  }

  // bc-03 (simplified, on your call) - just logs the estimated fetal
  // weight a patient's own ultrasound report already states, tracked
  // over time like every other Bump log. Dropped the Hadlock-formula
  // calculator (computing EFW from raw BPD/HC/AC/FL) - most patients'
  // own ultrasound machine already computes and prints this, so
  // recomputing it in Medsa solved a problem few patients actually have.
  async function addBiometry() {
    if (!bumpSubscriptionId || !biometryForm.scanDate || !biometryForm.efw) return
    setSaving(true)
    await supabase.from('bump_fetal_biometry').insert({
      bump_subscription_id: bumpSubscriptionId, scan_date: biometryForm.scanDate, efw_grams: Number(biometryForm.efw),
    })
    setBiometryForm({ scanDate:'', efw:'' })
    await load(); setSaving(false)
  }
  async function deleteBiometry(id) { await supabase.from('bump_fetal_biometry').delete().eq('id', id); load() }

  // gop-01 - the "1-click pre-admission packet" from the GOP feature doc.
  // "1-click" just means one export button compiling what's already on
  // file, same mechanism as bm-01/bm-02 - NOT the auto-submit-to-insurer
  // half of that idea (gop-02), which stays blocked on a real insurer/
  // hospital partnership that doesn't exist. This is the concise, walk-
  // into-L&D version: identity, blood type if on file, gestational age,
  // allergies/conditions/meds, insurance reference if a policy is on
  // file, and the antenatal documents - not the full BP/glucose log
  // (that's what bm-01's full ledger is for).
  async function downloadAdmissionPacket() {
    if (!bumpSubscriptionId) return
    setExportingAdmission(true)
    const PINK = [244,143,167]
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Hospital Pre-Admission Packet`
    drawPdfHeader(doc, pageWidth, subtitle, PINK)
    let y = 40

    const weeksUntilDue = bumpRow?.predicted_due_date ? Math.ceil((new Date(bumpRow.predicted_due_date) - new Date()) / (7*24*60*60*1000)) : null
    const gestationalWeek = weeksUntilDue!=null ? 40-weeksUntilDue : null

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Patient & pregnancy', subtitle, accentColor: PINK,
      dateInstitution: `Generated ${new Date().toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - for hospital admission ahead of delivery`,
      details: [
        ['Patient', `${patient.full_name||''} (${patient.medsa_id||''})`],
        ...(patient.date_of_birth ? [['Date of birth', new Date(patient.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
        ...(patient.blood_type ? [['Blood type', patient.blood_type]] : []),
        ...(gestationalWeek!=null ? [['Gestational age', `${Math.max(0,gestationalWeek)} weeks (estimated as of today)`]] : []),
        ...(bumpRow?.predicted_due_date ? [['Predicted due date', new Date(bumpRow.predicted_due_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
      ],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Allergies, conditions & medications', subtitle, accentColor: PINK,
      dateInstitution: 'As recorded on the patient\'s Medsa profile',
      details: [
        ['Known allergies', allergies.length>0 ? allergies.map(a=>a.allergen||a.name).filter(Boolean).join(', ') : 'None on file'],
        ['Active conditions', conditions.length>0 ? conditions.map(c=>c.condition_name).filter(Boolean).join(', ') : 'None on file'],
        ['Current medications', (() => { const live = medications.filter(isMedicationActive); return live.length>0 ? live.map(m=>m.name||m.medication_name).filter(Boolean).join(', ') : 'None on file' })()],
      ],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Insurance', subtitle, accentColor: PINK,
      dateInstitution: 'For admissions desk reference',
      details: activePolicy
        ? [
            ['Insurer', activePolicy.insurance_plans?.company_name || 'Not named'],
            ['Plan', activePolicy.plan_name || '—'],
            ...(activePolicy.policy_number ? [['Policy number', activePolicy.policy_number]] : []),
          ]
        : [['Policy on file', 'None - self-pay, or bring insurance card/details at admission']],
    })

    // Real gap found live-testing: the ONE export meant to walk into L&D
    // with had no OBGYN consultation notes at all, same gap as the
    // handoff summary and maternal health summary (see those header
    // comments) - the delivery team got the uploaded file list, never
    // the OBGYN's own diagnosis/ICD-10/notes.
    const admissionObgynEntries = [
      ...obgynNotes.map(n=>({
        sortKey: n.date_of_record ? new Date(n.date_of_record).getTime() : 0,
        label: `${n.date_of_record?new Date(n.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}${n.institutions?.name?` · ${n.institutions.name}`:''}`,
        body: [n.diagnosis, n.icd10_code?`ICD-10: ${n.icd10_code}`:null, n.notes].filter(Boolean).join('\n'),
      })),
      ...documents.map(d=>{
        const t = BUMP_DOC_TYPES.find(t=>t.value===d.category)
        return {
          sortKey: d.uploaded_at ? new Date(d.uploaded_at).getTime() : 0,
          label: `${d.uploaded_at?new Date(d.uploaded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} · Uploaded by patient`,
          body: `${t?t.label.en:d.category}: ${d.file_name}\n(File on account - see Account Settings to view it; not transcribed into this summary)`,
        }
      }),
    ].sort((a,b)=>b.sortKey-a.sortKey)

    if (admissionObgynEntries.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'OBGYN consultation notes & records', subtitle, accentColor: PINK,
      dateInstitution: `${admissionObgynEntries.length} entr${admissionObgynEntries.length===1?'y':'ies'} - from Medsa-connected clinic visits and documents the patient uploaded herself`,
      details: admissionObgynEntries.map(n=>[n.label, n.body]),
    })

    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Bump-Admission-Packet-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingAdmission(false)
  }

  // bc-05 - the real EPDS, now unblocked with the verbatim text you
  // supplied (see EPDS_ITEMS above for the sourcing note). Scored exactly
  // as printed on each option, summed across all 10 items (0-30). No
  // numeric "likely depression" cutoff is asserted here - the instrument
  // text you gave me doesn't print one, it only says to discuss answers
  // with a health care provider, so that's exactly what this does too.
  // Item 10 (self-harm) always gets an immediate safety callout on any
  // non-zero answer, regardless of total score - standard practice for
  // this instrument, and not something to wait on a total-score
  // threshold for.
  async function submitEpds() {
    if (EPDS_ITEMS.some(item => epdsAnswers[item.key]==null)) return
    setEpdsSaving(true)
    const responses = EPDS_ITEMS.map(item => epdsAnswers[item.key])
    const totalScore = responses.reduce((s,v)=>s+v, 0)
    const item10Flagged = epdsAnswers[10] > 0
    await supabase.from('bump_epds_screens').insert({
      bump_subscription_id: bumpSubscriptionId, responses, total_score: totalScore, item10_flagged: item10Flagged,
    })
    setEpdsResult({ totalScore, item10Flagged })
    setEpdsAnswers({})
    await load(); setEpdsSaving(false)
  }
  async function deleteEpdsScreen(id) { await supabase.from('bump_epds_screens').delete().eq('id', id); load() }

  // Postpartum "fourth trimester" recovery checklist - general patient-
  // education topics (not a diagnosis or dosing instruction), safe to
  // author directly, unlike the EPDS mental-health self-screen (bc-05)
  // which stays blocked pending the real validated instrument text.
  async function toggleRecoveryItem(key) {
    const existing = recoveryChecks.find(r=>r.item_key===key)
    if (existing) {
      await supabase.from('bump_recovery_checklist').delete().eq('id', existing.id)
    } else {
      await supabase.from('bump_recovery_checklist').insert({ bump_subscription_id: bumpSubscriptionId, item_key: key })
    }
    load()
  }

  // bm-01 - the "continuous maternal ledger" the feature doc describes:
  // one exportable PDF combining the pregnancy's own documents (already
  // uploaded under Account Settings) with everything logged on this
  // screen, for handing to an OBGYN or a public HA hospital at a visit.
  async function downloadMaternalSummary() {
    if (!bumpSubscriptionId) return
    setExportingPdf(true)
    const PINK = [244,143,167]
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Maternal Health Summary`
    drawPdfHeader(doc, pageWidth, subtitle, PINK)
    let y = 40

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Pregnancy', subtitle, accentColor: PINK,
      dateInstitution: bumpRow?.started_at ? `Medsa Bump started ${new Date(bumpRow.started_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}` : '',
      details: [
        ...(bumpRow?.predicted_due_date ? [['Predicted due date', new Date(bumpRow.predicted_due_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
        ...(bumpRow?.discovered_pregnant_at ? [['Discovered pregnant', new Date(bumpRow.discovered_pregnant_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
      ],
    })

    if (bpLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Blood pressure log', subtitle, accentColor: PINK,
      dateInstitution: `${bpLogs.length} reading${bpLogs.length===1?'':'s'} · readings at or above 140/90 mmHg are flagged`,
      details: [...bpLogs].reverse().map(b=>[
        new Date(b.recorded_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),
        `${b.systolic}/${b.diastolic} mmHg${(b.systolic>=140||b.diastolic>=90)?'\n⚠ Flagged (≥140/90)':''}`,
      ]),
    })

    if (glucoseLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Blood glucose log', subtitle, accentColor: PINK,
      dateInstitution: `${glucoseLogs.length} reading${glucoseLogs.length===1?'':'s'} · flagged against IADPSG 75g-OGTT consensus cutoffs (fasting ≥92, 1hr ≥180, 2hr ≥153 mg/dL)`,
      details: [...glucoseLogs].reverse().map(g=>{
        const ctx = GLUCOSE_CONTEXTS.find(c=>c.value===g.context)
        return [
          new Date(g.recorded_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}),
          `${g.glucose_mg_dl} mg/dL${ctx?` (${ctx.en})`:''}${isGlucoseFlagged(g.context,g.glucose_mg_dl)?'\n⚠ Flagged (IADPSG cutoff)':''}`,
        ]
      }),
    })

    if (kickLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Kick-count sessions', subtitle, accentColor: PINK,
      dateInstitution: `${kickLogs.length} session${kickLogs.length===1?'':'s'}`,
      details: [...kickLogs].reverse().map(k=>[new Date(k.started_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}), `${k.kick_count} kicks${k.ended_at?` over ${Math.round((new Date(k.ended_at)-new Date(k.started_at))/60000)} min`:''}`]),
    })

    // The one piece this ledger was missing: the doctor's own OBGYN
    // consultation notes (ClinicOpsApp.jsx's note_template='obgyn') -
    // distinct from everything above, which is the patient's own logged
    // readings - without this, "continuous maternal ledger" only ever
    // covered what the patient tracked herself, never what her OBGYN
    // actually recorded at each visit.
    // Real gap found live-testing: this card only ever pulled from a
    // Medsa-connected (ClinicOps) clinic's structured notes - a patient
    // seeing an OBGYN outside that network had the exact same kind of
    // visit (scan, specialist report, lab result) relegated to a generic
    // "Uploaded documents" list below with no OBGYN framing at all, as if
    // it weren't part of her pregnancy record. Every category a patient
    // can upload here under Bump IS an OBGYN-adjacent document (scan,
    // specialist report, checkup, lab result - see BUMP_DOC_TYPES), so
    // there's no real separate "uploaded documents" card to begin with -
    // this merges both sources into one real ledger, sorted newest
    // first, each entry labeled by where it actually came from.
    const obgynEntries = [
      ...obgynNotes.map(n=>({
        date: n.date_of_record, sortKey: n.date_of_record ? new Date(n.date_of_record).getTime() : 0,
        label: `${n.date_of_record?new Date(n.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}${n.institutions?.name?` · ${n.institutions.name}`:''}`,
        body: [n.diagnosis, n.icd10_code?`ICD-10: ${n.icd10_code}`:null, n.notes].filter(Boolean).join('\n'),
      })),
      ...documents.map(d=>{
        const t = BUMP_DOC_TYPES.find(t=>t.value===d.category)
        return {
          date: d.uploaded_at, sortKey: d.uploaded_at ? new Date(d.uploaded_at).getTime() : 0,
          label: `${d.uploaded_at?new Date(d.uploaded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} · Uploaded by patient`,
          body: `${t?t.label.en:d.category}: ${d.file_name}\n(File on account - see Account Settings to view it; not transcribed into this summary)`,
        }
      }),
    ].sort((a,b)=>b.sortKey-a.sortKey)

    if (obgynEntries.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'OBGYN consultation notes & records', subtitle, accentColor: PINK,
      dateInstitution: `${obgynEntries.length} entr${obgynEntries.length===1?'y':'ies'} - from Medsa-connected clinic visits and documents the patient uploaded herself`,
      details: obgynEntries.map(n=>[n.label, n.body]),
    })

    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Bump-Maternal-Summary-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingPdf(false)
  }

  // bm-02 - private↔public handoff formatting: a mother seeing a private
  // OBGYN who delivers at a public HA hospital needs a short, standardized
  // intake summary a doctor meeting her for the first time can actually use
  // - not the full chronological ledger bm-01 exports. Allergies/active
  // conditions/current medications come from the same tables every other
  // part of the app already uses, not anything Bump-specific.
  async function downloadHandoffSummary() {
    if (!bumpSubscriptionId) return
    setExportingHandoff(true)
    const PINK = [244,143,167]
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · Antenatal Handoff Summary`
    drawPdfHeader(doc, pageWidth, subtitle, PINK)
    let y = 40

    const weeksUntilDue = bumpRow?.predicted_due_date ? Math.ceil((new Date(bumpRow.predicted_due_date) - new Date()) / (7*24*60*60*1000)) : null
    const gestationalWeek = weeksUntilDue!=null ? 40-weeksUntilDue : null
    const lastBp = bpLogs[0]
    const flaggedBpCount = bpLogs.filter(b=>b.systolic>=140||b.diastolic>=90).length
    const lastGlucose = glucoseLogs[0]
    const flaggedGlucoseCount = glucoseLogs.filter(g=>isGlucoseFlagged(g.context,g.glucose_mg_dl)).length

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Patient & pregnancy', subtitle, accentColor: PINK,
      dateInstitution: `Summary generated ${new Date().toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})} - for handoff from a private OBGYN to a receiving hospital/clinic`,
      details: [
        ['Patient', `${patient.full_name||''} (${patient.medsa_id||''})`],
        ...(patient.date_of_birth ? [['Date of birth', new Date(patient.date_of_birth).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
        ...(gestationalWeek!=null ? [['Gestational age', `${Math.max(0,gestationalWeek)} weeks (estimated as of today)`]] : []),
        ...(bumpRow?.predicted_due_date ? [['Predicted due date', new Date(bumpRow.predicted_due_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
      ],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Allergies, conditions & medications', subtitle, accentColor: PINK,
      dateInstitution: 'As recorded on the patient\'s Medsa profile',
      details: [
        ['Known allergies', allergies.length>0 ? allergies.map(a=>a.allergen||a.name).filter(Boolean).join(', ') : 'None on file'],
        ['Active conditions', conditions.length>0 ? conditions.map(c=>c.condition_name).filter(Boolean).join(', ') : 'None on file'],
        ['Current medications', (() => { const live = medications.filter(isMedicationActive); return live.length>0 ? live.map(m=>m.name||m.medication_name).filter(Boolean).join(', ') : 'None on file' })()],
      ],
    })

    y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Monitoring summary', subtitle, accentColor: PINK,
      dateInstitution: `${bpLogs.length} BP reading${bpLogs.length===1?'':'s'} (${flaggedBpCount} at/above 140/90), ${glucoseLogs.length} glucose reading${glucoseLogs.length===1?'':'s'} (${flaggedGlucoseCount} at/above IADPSG cutoff)`,
      details: [
        ...(lastBp ? [['Most recent BP', `${lastBp.systolic}/${lastBp.diastolic} mmHg (${new Date(lastBp.recorded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})})${(lastBp.systolic>=140||lastBp.diastolic>=90)?'\n⚠ Flagged (≥140/90)':''}`]] : []),
        ...(lastGlucose ? [['Most recent glucose', `${lastGlucose.glucose_mg_dl} mg/dL (${new Date(lastGlucose.recorded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})})${isGlucoseFlagged(lastGlucose.context,lastGlucose.glucose_mg_dl)?'\n⚠ Flagged (IADPSG cutoff)':''}`]] : []),
        ...(kickLogs.length>0 ? [['Kick-count sessions logged', String(kickLogs.length)]] : []),
        ['Full readings log', 'See the attached maternal health summary export for every logged reading'],
      ],
    })

    // Real gap found live-testing: a handoff document FOR a receiving
    // hospital had no OBGYN consultation notes in it at all - just
    // uploaded-file names, with the actual diagnosis/ICD-10/notes a
    // ClinicOps-connected OBGYN recorded left out entirely. Same merge
    // as the maternal health summary export (see its header comment) -
    // every Bump document category is OBGYN-adjacent, so this is one
    // real card, not two disconnected ones.
    const handoffObgynEntries = [
      ...obgynNotes.map(n=>({
        sortKey: n.date_of_record ? new Date(n.date_of_record).getTime() : 0,
        label: `${n.date_of_record?new Date(n.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}${n.institutions?.name?` · ${n.institutions.name}`:''}`,
        body: [n.diagnosis, n.icd10_code?`ICD-10: ${n.icd10_code}`:null, n.notes].filter(Boolean).join('\n'),
      })),
      ...documents.map(d=>{
        const t = BUMP_DOC_TYPES.find(t=>t.value===d.category)
        return {
          sortKey: d.uploaded_at ? new Date(d.uploaded_at).getTime() : 0,
          label: `${d.uploaded_at?new Date(d.uploaded_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''} · Uploaded by patient`,
          body: `${t?t.label.en:d.category}: ${d.file_name}\n(File on account - see Account Settings to view it; not transcribed into this summary)`,
        }
      }),
    ].sort((a,b)=>b.sortKey-a.sortKey)

    if (handoffObgynEntries.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'OBGYN consultation notes & records', subtitle, accentColor: PINK,
      dateInstitution: `${handoffObgynEntries.length} entr${handoffObgynEntries.length===1?'y':'ies'} - from Medsa-connected clinic visits and documents the patient uploaded herself`,
      details: handoffObgynEntries.map(n=>[n.label, n.body]),
    })

    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Bump-Handoff-Summary-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingHandoff(false)
  }

  // Your call: the actual main point of recording everything this
  // screen tracks isn't a clinical handoff - it's letting the mother
  // keep it, on her own terms, choosing what goes in. Reuses the same
  // state already loaded above (no new queries) and the same PDF
  // helpers as the three clinical exports, just letting the patient
  // pick sections instead of a fixed clinical set.
  async function downloadJournalExport() {
    if (!bumpSubscriptionId) return
    setExportingJournal(true)
    const PINK = [244,143,167]
    const { jsPDF } = await import('jspdf')
    const doc = new jsPDF()
    const pageWidth = doc.internal.pageSize.getWidth()
    const pageHeight = doc.internal.pageSize.getHeight()
    const subtitle = `${patient.full_name||''} · ${patient.medsa_id||''} · My Pregnancy & Postpartum Journal`
    drawPdfHeader(doc, pageWidth, subtitle, PINK)
    let y = 40
    const s = journalSections

    if (s.pregnancy) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Pregnancy', subtitle, accentColor: PINK,
      dateInstitution: bumpRow?.started_at ? `Medsa Bump started ${new Date(bumpRow.started_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}` : '',
      details: [
        ...(bumpRow?.predicted_due_date ? [['Predicted due date', new Date(bumpRow.predicted_due_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})]] : []),
        ...(bumpRow?.child_dob ? [['Born', `${new Date(bumpRow.child_dob).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}${bumpRow.child_full_name?` - ${bumpRow.child_full_name}`:''}`]] : []),
      ],
    })

    if (s.bp && bpLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Blood pressure log', subtitle, accentColor: PINK,
      dateInstitution: `${bpLogs.length} reading${bpLogs.length===1?'':'s'}`,
      details: [...bpLogs].reverse().map(b=>[new Date(b.recorded_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}), `${b.systolic}/${b.diastolic} mmHg`]),
    })

    if (s.glucose && glucoseLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Blood glucose log', subtitle, accentColor: PINK,
      dateInstitution: `${glucoseLogs.length} reading${glucoseLogs.length===1?'':'s'}`,
      details: [...glucoseLogs].reverse().map(g=>{
        const ctx = GLUCOSE_CONTEXTS.find(c=>c.value===g.context)
        return [new Date(g.recorded_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}), `${g.glucose_mg_dl} mg/dL${ctx?` (${ctx.en})`:''}`]
      }),
    })

    if (s.kicks && kickLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Kick-count sessions', subtitle, accentColor: PINK,
      dateInstitution: `${kickLogs.length} session${kickLogs.length===1?'':'s'}`,
      details: [...kickLogs].reverse().map(k=>[new Date(k.started_at).toLocaleString('en-HK',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}), `${k.kick_count} kicks`]),
    })

    if (s.biometry && biometryLogs.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Ultrasound scans', subtitle, accentColor: PINK,
      dateInstitution: `${biometryLogs.length} scan${biometryLogs.length===1?'':'s'}`,
      details: [...biometryLogs].reverse().map(b=>[new Date(b.scan_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}), `Estimated weight: ${b.efw_grams}g`]),
    })

    if (s.recovery && recoveryChecks.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Postpartum recovery checklist', subtitle, accentColor: PINK,
      dateInstitution: `${recoveryChecks.length} of ${POSTPARTUM_RECOVERY_ITEMS.length} items addressed`,
      details: POSTPARTUM_RECOVERY_ITEMS.filter(item=>recoveryChecks.some(r=>r.item_key===item.key)).map(item=>['✓', item.en]),
    })

    if (s.epds && epdsScreens.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Mental health check-ins (EPDS)', subtitle, accentColor: PINK,
      dateInstitution: `${epdsScreens.length} check-in${epdsScreens.length===1?'':'s'}`,
      details: [...epdsScreens].reverse().map(e=>[new Date(e.completed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}), `${e.total_score} / 30${e.item10_flagged?' (self-harm item flagged - discussed with provider)':''}`]),
    })

    if (s.journal && journalEntries.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Mood & symptom journal', subtitle, accentColor: PINK,
      dateInstitution: `${journalEntries.length} entr${journalEntries.length===1?'y':'ies'} - your own words, kept as written`,
      details: [...journalEntries].reverse().map(j=>{
        const moodOpt = MOOD_OPTIONS.find(m=>m.value===j.mood)
        return [new Date(j.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})+(moodOpt?` (${moodOpt.en})`:''), j.entry_text]
      }),
    })

    if (s.birthPlan && Object.values(birthPlanForm).some(v=>v?.trim())) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Birth plan', subtitle, accentColor: PINK,
      dateInstitution: 'Your own preferences, as recorded',
      details: [
        ...(birthPlanForm.painRelief?.trim() ? [['Pain relief preferences', birthPlanForm.painRelief]] : []),
        ...(birthPlanForm.companions?.trim() ? [['Who you wanted in the room', birthPlanForm.companions]] : []),
        ...(birthPlanForm.feeding?.trim() ? [['Feeding intentions', birthPlanForm.feeding]] : []),
        ...(birthPlanForm.specialRequests?.trim() ? [['Other special requests', birthPlanForm.specialRequests]] : []),
      ],
    })

    // Real gap found live-testing: the patient could choose to include
    // "Uploaded documents" but had no way to include her own OBGYN's
    // consultation notes in her own keepsake journal - the one export
    // that's actually hers to shape was missing the one toggle she'd
    // most want for a doctor-recorded milestone.
    if (s.obgynNotes && obgynNotes.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'OBGYN consultation notes', subtitle, accentColor: PINK,
      dateInstitution: `${obgynNotes.length} visit${obgynNotes.length===1?'':'s'} on file from a Medsa-connected clinic`,
      details: obgynNotes.map(n=>[
        `${n.date_of_record?new Date(n.date_of_record).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'}):''}${n.institutions?.name?` · ${n.institutions.name}`:''}`,
        [n.diagnosis, n.icd10_code?`ICD-10: ${n.icd10_code}`:null, n.notes].filter(Boolean).join('\n'),
      ]),
    })

    if (s.documents && documents.length>0) y = drawPdfRecordCard(doc, y, pageWidth, pageHeight, {
      title: 'Uploaded documents', subtitle, accentColor: PINK,
      dateInstitution: `${documents.length} document${documents.length===1?'':'s'} - see Account Settings to view the actual files`,
      details: documents.map(d=>{
        const t = BUMP_DOC_TYPES.find(t=>t.value===d.category)
        return [t?t.label.en:d.category, d.file_name]
      }),
    })

    drawPdfFooter(doc, pageWidth, pageHeight)
    const blob = doc.output('blob')
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url; a.download = `Medsa-Bump-My-Journal-${patient.medsa_id||'export'}.pdf`
    document.body.appendChild(a); a.click(); document.body.removeChild(a)
    URL.revokeObjectURL(url)
    setExportingJournal(false); setJournalExportOpen(false)
  }

  async function addBp() {
    if (!bumpSubscriptionId || !bpForm.systolic || !bpForm.diastolic) return
    setSaving(true)
    await supabase.from('bump_bp_logs').insert({ bump_subscription_id:bumpSubscriptionId, systolic:Number(bpForm.systolic), diastolic:Number(bpForm.diastolic) })
    setBpForm({systolic:'',diastolic:''})
    await load(); setSaving(false)
  }
  async function deleteBp(id) { await supabase.from('bump_bp_logs').delete().eq('id', id); load() }

  async function saveWeightSetup() {
    if (!bumpSubscriptionId || !weightSetupForm.prePregWeightKg || !weightSetupForm.prePregHeightCm) return
    setSavingWeightSetup(true)
    await supabase.from('bump_subscriptions').update({
      pre_pregnancy_weight_kg: Number(weightSetupForm.prePregWeightKg),
      pre_pregnancy_height_cm: Number(weightSetupForm.prePregHeightCm),
      is_twin_pregnancy: weightSetupForm.isTwin,
    }).eq('id', bumpSubscriptionId)
    await load()
    setSavingWeightSetup(false)
  }
  async function addWeightLog() {
    if (!bumpSubscriptionId || !weightLogForm.weightKg) return
    setSaving(true)
    await supabase.from('bump_weight_logs').insert({ bump_subscription_id:bumpSubscriptionId, weight_kg:Number(weightLogForm.weightKg) })
    setWeightLogForm({weightKg:''})
    await load(); setSaving(false)
  }
  async function deleteWeightLog(id) { await supabase.from('bump_weight_logs').delete().eq('id', id); load() }

  async function addGlucose() {
    if (!bumpSubscriptionId || !glucoseForm.value) return
    setSaving(true)
    await supabase.from('bump_glucose_logs').insert({ bump_subscription_id:bumpSubscriptionId, glucose_mg_dl:Number(glucoseForm.value), context:glucoseForm.context })
    setGlucoseForm({value:'',context:'fasting'})
    await load(); setSaving(false)
  }
  async function deleteGlucose(id) { await supabase.from('bump_glucose_logs').delete().eq('id', id); load() }

  function startKickSession() { setKickSession({ startedAt:new Date(), count:0 }) }
  function addKick() { setKickSession(prev => prev ? {...prev, count:prev.count+1} : prev) }
  async function finishKickSession() {
    if (!kickSession || !bumpSubscriptionId) return
    await supabase.from('bump_kick_logs').insert({ bump_subscription_id:bumpSubscriptionId, started_at:kickSession.startedAt.toISOString(), ended_at:new Date().toISOString(), kick_count:kickSession.count })
    setKickSession(null)
    await load()
  }
  async function deleteKick(id) { await supabase.from('bump_kick_logs').delete().eq('id', id); load() }

  function startContraction() { setContractionStart(new Date()) }
  async function endContraction() {
    if (!contractionStart || !bumpSubscriptionId) return
    await supabase.from('bump_contraction_logs').insert({ bump_subscription_id:bumpSubscriptionId, started_at:contractionStart.toISOString(), ended_at:new Date().toISOString() })
    setContractionStart(null)
    await load()
  }
  async function deleteContraction(id) { await supabase.from('bump_contraction_logs').delete().eq('id', id); load() }

  async function toggleBagItem(key) {
    const next = bagChecked.includes(key) ? bagChecked.filter(k=>k!==key) : [...bagChecked, key]
    setBagChecked(next)
    if (bumpSubscriptionId) await supabase.from('bump_subscriptions').update({ hospital_bag_checked: next }).eq('id', bumpSubscriptionId)
  }

  async function saveBirthPlan() {
    if (!bumpSubscriptionId) return
    setBirthPlanSaving(true); setBirthPlanSaved(false)
    await supabase.from('bump_subscriptions').update({ birth_plan: birthPlanForm }).eq('id', bumpSubscriptionId)
    setBirthPlanSaving(false); setBirthPlanSaved(true)
  }

  async function addJournalEntry() {
    if (!journalForm.text.trim() || !bumpSubscriptionId) return
    setJournalSaving(true)
    await supabase.from('bump_journal_entries').insert({ bump_subscription_id:bumpSubscriptionId, entry_text:journalForm.text.trim(), mood:journalForm.mood||null })
    setJournalForm({ text:'', mood:'' })
    await load(); setJournalSaving(false)
  }
  async function deleteJournalEntry(id) { await supabase.from('bump_journal_entries').delete().eq('id', id); load() }

  // "Bring your own plan" - stored verbatim as the patient typed it, on
  // bump_subscriptions itself (one per pregnancy pass, same as birth_plan
  // above) rather than a separate table - there's only ever one current
  // plan per pass, not a log of entries.
  async function saveConfinementPlan() {
    if (!bumpSubscriptionId) return
    setConfinementPlanSaving(true)
    await supabase.from('bump_subscriptions').update({ confinement_plan_text: confinementPlanDraft||null }).eq('id', bumpSubscriptionId)
    setConfinementPlanSaving(false)
    setConfinementPlanSaved(true)
  }
  // Saves against whichever date the diary chapter is currently showing
  // (defaults to today, but the prev/next day arrows can point this at
  // any earlier postpartum day) - one shared form/save path for the
  // whole diary, not a separate "today only" flow.
  async function saveConfinementLog() {
    if (!bumpSubscriptionId) return
    setConfinementLogSaving(true)
    await supabase.from('confinement_daily_logs').upsert({
      bump_subscription_id: bumpSubscriptionId, log_date: diaryViewDate,
      lochia_status: confinementLogForm.lochiaStatus||null,
      hydration_cups: confinementLogForm.hydrationCups ? Number(confinementLogForm.hydrationCups) : null,
      mood: confinementLogForm.mood||null,
      activity_done: confinementLogForm.activityDone,
      note: confinementLogForm.note||null,
    }, { onConflict: 'bump_subscription_id,log_date' })
    await load(); setConfinementLogSaving(false)
  }
  async function deleteConfinementLog(id) { await supabase.from('confinement_daily_logs').delete().eq('id', id); load() }
  async function clearDiaryDay() {
    const existing = confinementLogs.find(l=>l.log_date===diaryViewDate)
    if (!existing) { setConfinementLogForm({ lochiaStatus:'', hydrationCups:'', mood:'', activityDone:false, note:'' }); return }
    setConfinementLogSaving(true)
    await deleteConfinementLog(existing.id)
    setConfinementLogForm({ lochiaStatus:'', hydrationCups:'', mood:'', activityDone:false, note:'' })
    setConfinementLogSaving(false)
  }

  if (loading) return <div style={{padding:'40px',textAlign:'center',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div>

  return (
    <div style={{padding:'0 16px 24px'}}>
      {otherBumpPass&&<div onClick={()=>{onSwitchBumpSubscription&&onSwitchBumpSubscription(otherBumpPass.id); setBumpTab(otherBumpPass.child_dob?'postpartum':'monitoring')}} style={{margin:'16px 0 0',padding:'12px 14px',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'12px',cursor:onSwitchBumpSubscription?'pointer':'default',display:'flex',alignItems:'center',gap:'10px'}}>
        <div style={{flex:1,fontSize:'12px',color:C.navy,lineHeight:1.5}}>{otherBumpPass.child_dob
          ? (isEn?`Also viewing: switch to the postpartum recovery log (incl. confinement guide) for ${otherBumpPass.child_full_name||'your other baby'}, born ${new Date(otherBumpPass.child_dob).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}`:`同時查看:切換至另一寶寶(${otherBumpPass.child_full_name||''})的產後復原記錄(包括坐月指南),出生於${new Date(otherBumpPass.child_dob).toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}`)
          : (isEn?"Also viewing: switch to your current pregnancy's own log":'同時查看:切換至您目前懷孕的記錄')}</div>
        {onSwitchBumpSubscription&&<span style={{color:C.navy,fontSize:'18px'}}>›</span>}
      </div>}
      <div style={{margin:'16px 0',padding:'14px 16px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'12px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:__theme.accent,marginBottom:'4px'}}>{isEn?'Pregnancy health log':'孕期健康記錄'}</div>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6,marginBottom:'10px'}}>{isEn?'For high-risk monitoring your OBGYN has asked you to track - not a substitute for a scheduled check-up.':'用於記錄您的婦產科醫生要求監察的數據 - 並非取代既定的檢查。'}</div>
        <div onClick={exportingPdf?undefined:downloadMaternalSummary} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:exportingPdf?'wait':'pointer',textDecoration:'underline'}}>{exportingPdf?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export maternal health summary PDF':'⬇ 匯出孕產健康摘要PDF')}</div>
        <div onClick={exportingHandoff?undefined:downloadHandoffSummary} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:exportingHandoff?'wait':'pointer',textDecoration:'underline',marginTop:'6px'}}>{exportingHandoff?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export handoff summary for a new doctor/hospital':'⬇ 匯出轉介摘要（供新醫生／醫院使用）')}</div>
        <div onClick={exportingAdmission?undefined:downloadAdmissionPacket} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:exportingAdmission?'wait':'pointer',textDecoration:'underline',marginTop:'6px'}}>{exportingAdmission?(isEn?'Generating…':'生成中…'):(isEn?'⬇ Export hospital pre-admission packet':'⬇ 匯出醫院入院前摘要')}</div>
        <div onClick={()=>setJournalExportOpen(true)} style={{fontSize:'12px',fontWeight:700,color:__theme.accent,cursor:'pointer',textDecoration:'underline',marginTop:'10px',paddingTop:'10px',borderTop:`0.5px solid ${__theme.accentLight}`}}>{isEn?'📖 Export your own keepsake journal':'📖 匯出個人紀念日記'}</div>
      </div>

      {journalExportOpen&&<div onClick={()=>setJournalExportOpen(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:420,width:'100%',maxHeight:'80vh',overflowY:'auto'}}>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?'Your keepsake journal':'您的個人紀念日記'}</div>
          <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'14px',lineHeight:1.5}}>{isEn?"This is yours to keep, not a clinical document - choose what you want included.":'這是屬於您自己的記錄,並非臨床文件 - 請選擇想包含的內容。'}</div>
          {[
            {key:'pregnancy',en:'Pregnancy details (due date, birth)',zh:'孕期資料(預產期、出生日期)'},
            {key:'bp',en:'Blood pressure log',zh:'血壓記錄'},
            {key:'glucose',en:'Blood glucose log',zh:'血糖記錄'},
            {key:'kicks',en:'Kick-count sessions',zh:'胎動計算記錄'},
            {key:'biometry',en:'Ultrasound scans',zh:'超聲波記錄'},
            {key:'recovery',en:'Postpartum recovery checklist',zh:'產後復原清單'},
            {key:'epds',en:'Mental health check-ins',zh:'情緒健康檢視'},
            {key:'journal',en:'Mood & symptom journal entries',zh:'情緒及症狀日記'},
            {key:'birthPlan',en:'Birth plan',zh:'分娩計劃'},
            {key:'obgynNotes',en:"OBGYN consultation notes",zh:'婦產科醫生會診記錄'},
            {key:'documents',en:'Uploaded documents (list only)',zh:'已上傳文件(僅列表)'},
          ].map(opt=>(
            <div key={opt.key} onClick={()=>setJournalSections(prev=>({...prev,[opt.key]:!prev[opt.key]}))} style={{display:'flex',gap:'10px',alignItems:'center',padding:'7px 0',cursor:'pointer'}}>
              <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${journalSections[opt.key]?__theme.accent:C.border}`,background:journalSections[opt.key]?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0}}>{journalSections[opt.key]?'✓':''}</div>
              <div style={{fontSize:'13px',color:C.text}}>{isEn?opt.en:opt.zh}</div>
            </div>
          ))}
          <div style={{display:'flex',gap:'8px',marginTop:'16px'}}>
            <Btn style={{flex:1}} onClick={()=>setJournalExportOpen(false)}>{isEn?'Cancel':'取消'}</Btn>
            <Btn variant="primary" style={{flex:1}} disabled={exportingJournal||!Object.values(journalSections).some(Boolean)} onClick={downloadJournalExport}>{exportingJournal?(isEn?'Generating…':'生成中…'):(isEn?'Export PDF':'匯出PDF')}</Btn>
          </div>
        </div>
      </div>}

      {/* This screen had grown into one long scroll through every section
          at once - split into sub-tabs instead of adding a second nav
          level on top of it. The export links and identity card above
          stay outside the tabs since they apply regardless of which
          section you're looking at. */}
      <div style={{display:'flex',gap:'6px',margin:'0 0 16px',padding:'4px',background:C.card,borderRadius:'10px'}}>
        {[{value:'monitoring',en:'Monitoring',zh:'監測'},{value:'growth',en:'Growth & scans',zh:'生長與超聲波'},{value:'tools',en:'Tools',zh:'工具'},{value:'postpartum',en:'Postpartum',zh:'產後'}].map(t=>(
          <div key={t.value} onClick={()=>setBumpTab(t.value)} style={{flex:1,textAlign:'center',padding:'8px',borderRadius:'8px',fontSize:'12px',fontWeight:600,cursor:'pointer',background:bumpTab===t.value?__theme.accent:'transparent',color:bumpTab===t.value?'#fff':C.textSub}}>{isEn?t.en:t.zh}</div>
        ))}
      </div>

      {bumpTab==='postpartum'&&(()=>{
        const theme = JOURNAL_THEMES[bumpRow?.journal_cover_theme||'peach']
        const chapterIndex = POSTPARTUM_CHAPTERS.findIndex(c=>c.key===postpartumBookView)
        function flipChapter(delta) {
          const n = POSTPARTUM_CHAPTERS.length
          const idx = (chapterIndex+delta+n)%n
          setPostpartumBookView(POSTPARTUM_CHAPTERS[idx].key)
        }

        // ── Cover ──────────────────────────────────────────────────────
        if (postpartumBookView==='cover') return (
          <div style={{position:'relative',overflow:'hidden',background:theme.paper,fontFamily:"'Patrick Hand',cursive",color:theme.ink,borderRadius:'14px',marginBottom:'16px',padding:'36px 24px 28px',textAlign:'center'}}>
            <Head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Patrick+Hand&display=swap"/></Head>
            <CoverDecorations themeKey={bumpRow?.journal_cover_theme||'peach'} accent={theme.accent}/>
            <div style={{width:150,height:150,borderRadius:'50%',background:theme.accentSoft,display:'flex',alignItems:'center',justifyContent:'center',margin:'0 auto 20px',overflow:'hidden',position:'relative'}}>
              {coverPhotoUrl
                ? <img src={coverPhotoUrl} alt="" style={{width:'100%',height:'100%',objectFit:'cover'}}/>
                : <DefaultJournalCoverArt accent={theme.accent} themeKey={bumpRow?.journal_cover_theme||'peach'}/>}
            </div>
            <label style={{display:'inline-block',fontSize:'13px',color:theme.inkSoft,textDecoration:'underline',cursor:'pointer',marginBottom:'20px'}}>
              {coverUploading?(isEn?'Uploading…':'上傳中…'):(coverPhotoUrl?(isEn?'Change photo':'更換照片'):(isEn?'Add your own photo':'新增您的照片'))}
              <input type="file" accept="image/*" style={{display:'none'}} onChange={e=>e.target.files?.[0]&&handleCoverUpload(e.target.files[0])}/>
            </label>
            <div style={{fontSize:'28px',color:theme.ink,marginBottom:'4px'}}>{isEn?'My Postpartum Journal':'我的產後日記'}</div>
            <div style={{fontSize:'15px',color:theme.inkSoft,marginBottom:'26px'}}>{bumpRow?.child_full_name||(isEn?"Baby's first weeks":'寶寶的頭幾週')}</div>
            <div style={{display:'flex',flexWrap:'wrap',justifyContent:'center',gap:'10px',marginBottom:'24px'}}>
              {Object.entries(JOURNAL_THEMES).map(([key,t])=>(
                <div key={key} onClick={()=>setCoverTheme(key)} aria-label={key} style={{width:36,height:36,borderRadius:'50%',background:t.accentSoft,display:'flex',alignItems:'center',justifyContent:'center',cursor:'pointer',border:(bumpRow?.journal_cover_theme||'peach')===key?`2.5px solid ${theme.ink}`:'2.5px solid transparent',boxSizing:'border-box'}}>
                  <DefaultJournalCoverArt accent={t.accent} themeKey={key} size={18}/>
                </div>
              ))}
            </div>
            <button onClick={()=>setPostpartumBookView('toc')} style={{all:'unset',cursor:'pointer',background:theme.accent,color:'#fff',padding:'12px 32px',borderRadius:'999px',fontSize:'17px',fontFamily:"'Patrick Hand',cursive"}}>{isEn?'Open ▸':'打開 ▸'}</button>
            <div style={{fontSize:'11px',color:theme.inkSoft,marginTop:'18px',lineHeight:1.5,opacity:0.85,fontFamily:'system-ui, sans-serif'}}>{isEn?'General guidance only, not medical advice - always check anything important with your own doctor.':'僅供一般參考,並非醫療建議 - 任何重要事項請諮詢您的醫生。'}</div>
          </div>
        )

        // ── Table of contents ─────────────────────────────────────────
        if (postpartumBookView==='toc') return (
          <div style={{position:'relative',overflow:'hidden',background:theme.paper,fontFamily:"'Patrick Hand',cursive",color:theme.ink,borderRadius:'14px',marginBottom:'16px',padding:'22px 20px'}}>
            <Head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Patrick+Hand&display=swap"/></Head>
            <div onClick={()=>setPostpartumBookView('cover')} style={{display:'inline-flex',alignItems:'center',gap:'6px',fontSize:'14px',color:theme.inkSoft,cursor:'pointer',marginBottom:'18px'}}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6 L9 12 L15 18"/></svg>
              {isEn?'Cover':'封面'}
            </div>
            <div style={{fontSize:'24px',marginBottom:'16px'}}>{isEn?'Contents':'目錄'}</div>
            {POSTPARTUM_CHAPTERS.map((c,i)=>(
              <div key={c.key} onClick={()=>setPostpartumBookView(c.key)} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'13px 2px',borderBottom:i<POSTPARTUM_CHAPTERS.length-1?`1px dashed ${theme.marginColor}`:'none',cursor:'pointer'}}>
                <span style={{fontSize:'19px'}}>{isEn?c.title.en:c.title.zh}</span>
                <span style={{color:theme.inkSoft}}>▸</span>
              </div>
            ))}
            <div style={{fontSize:'11px',color:theme.inkSoft,marginTop:'14px',lineHeight:1.5,opacity:0.85,fontFamily:'system-ui, sans-serif'}}>{isEn?'General guidance only, not medical advice.':'僅供一般參考,並非醫療建議。'}</div>
          </div>
        )

        // ── One chapter ────────────────────────────────────────────────
        const chapterTitle = POSTPARTUM_CHAPTERS[chapterIndex]?.title
        return (
          <div style={{position:'relative',overflow:'hidden',background:theme.paper,fontFamily:"'Patrick Hand',cursive",color:theme.ink,borderRadius:'14px',marginBottom:'16px'}}>
            <Head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Patrick+Hand&display=swap"/></Head>
            <div style={{position:'absolute',inset:0,backgroundImage:`repeating-linear-gradient(to bottom, transparent, transparent 35px, ${theme.ruleColor} 35px, ${theme.ruleColor} 36px)`,pointerEvents:'none'}}/>
            <div style={{position:'absolute',left:34,top:0,bottom:0,width:1,background:theme.marginColor,pointerEvents:'none'}}/>
            <div style={{position:'relative',padding:'18px 18px 18px 40px'}}>
              <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'14px'}}>
                <div onClick={()=>setPostpartumBookView('cover')} style={{display:'inline-flex',alignItems:'center',gap:'5px',fontSize:'13px',color:theme.inkSoft,cursor:'pointer'}}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9"/></svg>
                  {isEn?'Cover':'封面'}
                </div>
                <div onClick={()=>setPostpartumBookView('toc')} style={{display:'inline-flex',alignItems:'center',gap:'5px',fontSize:'13px',color:theme.inkSoft,cursor:'pointer'}}>
                  {isEn?'Contents':'目錄'}
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><line x1="4" y1="7" x2="20" y2="7"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="17" x2="20" y2="17"/></svg>
                </div>
              </div>
              <div style={{fontSize:'22px',color:theme.accent,marginBottom:'16px'}}>{isEn?chapterTitle?.en:chapterTitle?.zh}</div>

              {postpartumBookView==='warnings'&&<div style={{fontFamily:'inherit'}}>
                <div style={{background:'#fff',border:`1px solid ${C.red}`,borderRadius:'10px',padding:'14px 16px'}}>
                  <div style={{fontSize:'13px',fontWeight:700,color:C.red,marginBottom:'8px',lineHeight:1.6,fontFamily:'system-ui, sans-serif'}}>{isEn?"If you have any of these, contact your provider immediately. If you can't reach them, go to the ER or call 999 - don't wait. Applies during pregnancy and up to a year after birth.":'若出現以下任何情況,請立即聯絡您的醫護人員。如無法聯絡,請前往急症室或致電999 - 切勿等待。適用於懷孕期間及產後一年內。'}</div>
                  {URGENT_WARNING_SIGNS.map((s,i)=>(
                    <div key={i} style={{display:'flex',gap:'8px',alignItems:'flex-start',padding:'5px 0'}}>
                      <span style={{color:C.red,fontSize:'13px',marginTop:'1px'}}>●</span>
                      <span style={{fontSize:'14px',color:theme.ink,lineHeight:1.4}}>{isEn?s.en:s.zh}</span>
                    </div>
                  ))}
                  <div style={{fontSize:'11px',color:theme.inkSoft,marginTop:'10px',lineHeight:1.5,fontFamily:'system-ui, sans-serif'}}>{isEn?"Not an exhaustive list - if something feels wrong and isn't here, contact your provider anyway. Based on ACOG/AIM's Urgent Maternal Warning Signs resource.":'此清單並非詳盡無遺 - 若感覺不適但未列於上述項目,仍應聯絡您的醫護人員。內容參考ACOG/AIM的緊急孕產警號資源。'}</div>
                </div>
              </div>}

              {postpartumBookView==='epds'&&<div style={{fontFamily:'inherit'}}>
                <div style={{fontSize:'13px',color:theme.inkSoft,marginBottom:'14px',lineHeight:1.5}}>{isEn?'The Edinburgh Postnatal Depression Scale, meant for use at 28-32 weeks of pregnancy and again at 6-8 weeks postpartum. This is a screening tool to discuss with your health care provider - not a diagnosis. English only for now. © The Royal College of Psychiatrists, from Cox, Holden & Sagovsky (1987), reprinted with permission.':'愛丁堡產後抑鬱量表,建議於懷孕28-32週及產後6-8週使用。此為篩查工具,用於與您的醫護人員討論 - 並非診斷。暫時僅提供英文版本。© The Royal College of Psychiatrists,出自Cox, Holden & Sagovsky (1987),已獲授權轉載。'}</div>

                {epdsResult&&<div style={{margin:'0 0 14px',padding:'12px 14px',background:epdsResult.item10Flagged?C.redLight:'#fff',border:`0.5px solid ${epdsResult.item10Flagged?C.red:theme.accent}`,borderRadius:'10px'}}>
                  <div style={{fontSize:'14px',fontWeight:700,color:epdsResult.item10Flagged?C.red:theme.accent,fontFamily:'system-ui, sans-serif'}}>{isEn?`Score: ${epdsResult.totalScore} / 30`:`分數：${epdsResult.totalScore} / 30`}</div>
                  <div style={{fontSize:'12px',color:theme.inkSoft,marginTop:'4px',lineHeight:1.6,fontFamily:'system-ui, sans-serif'}}>{isEn?'Talk about your answers to these questions with your health care provider.':'請與您的醫護人員討論您的答案。'}</div>
                  {epdsResult.item10Flagged&&<div style={{fontSize:'12px',color:C.red,fontWeight:600,marginTop:'8px',lineHeight:1.6,fontFamily:'system-ui, sans-serif'}}>{isEn?"You answered that thoughts of harming yourself have occurred to you. Please talk to someone now - contact your OBGYN, midwife, or GP today, or if you're in immediate danger, call 999 or go to your nearest A&E.":'您回答曾出現傷害自己的想法。請立即向人求助 - 今天聯絡您的婦產科醫生、助產士或家庭醫生,若有即時危險,請致電999或前往最近的急症室。'}</div>}
                </div>}

                {!epdsResult&&!epdsFormOpen&&<Btn variant="primary" style={{width:'100%'}} onClick={()=>setEpdsFormOpen(true)}>{isEn?'Start the check-in (10 questions) ▸':'開始檢視（10個問題） ▸'}</Btn>}
                {!epdsResult&&epdsFormOpen&&<div style={{fontFamily:'system-ui, sans-serif'}}>
                  {EPDS_ITEMS.map(item=>(
                    <div key={item.key} style={{marginBottom:'14px'}}>
                      <div style={{fontSize:'12.5px',fontWeight:600,color:C.text,marginBottom:'6px'}}>{item.key}. {item.en}</div>
                      {item.options.map((opt,i)=>(
                        <div key={i} onClick={()=>setEpdsAnswers({...epdsAnswers,[item.key]:opt.points})} style={{display:'flex',alignItems:'center',gap:'8px',padding:'5px 0',cursor:'pointer'}}>
                          <div style={{width:16,height:16,borderRadius:'50%',border:`1.5px solid ${epdsAnswers[item.key]===opt.points?theme.accent:C.border}`,background:epdsAnswers[item.key]===opt.points?theme.accent:'#fff',flexShrink:0}}/>
                          <div style={{fontSize:'12.5px',color:C.text}}>{opt.en}</div>
                        </div>
                      ))}
                    </div>
                  ))}
                  <Btn variant="primary" style={{width:'100%'}} disabled={epdsSaving||EPDS_ITEMS.some(item=>epdsAnswers[item.key]==null)} onClick={submitEpds}>{epdsSaving?(isEn?'Saving…':'儲存中…'):(isEn?'See my score':'查看分數')}</Btn>
                  <Btn style={{width:'100%',marginTop:'8px'}} onClick={()=>setEpdsFormOpen(false)}>{isEn?'Collapse':'收起'}</Btn>
                </div>}
                {epdsResult&&<Btn style={{width:'100%',marginTop:'4px'}} onClick={()=>{setEpdsResult(null);setEpdsFormOpen(false)}}>{isEn?'Take it again':'重新進行'}</Btn>}

                {epdsScreens.length>0&&<div style={{marginTop:'16px',fontFamily:'system-ui, sans-serif'}}>
                  <div style={{fontSize:'10px',color:theme.inkSoft,marginBottom:'6px',textTransform:'uppercase',letterSpacing:'0.5px'}}>{isEn?'Past check-ins':'過往記錄'}</div>
                  {epdsScreens.map(e=>(
                    <div key={e.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                      <span style={{color:theme.inkSoft,width:100,flexShrink:0}}>{new Date(e.completed_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</span>
                      <span style={{flex:1,fontWeight:e.item10_flagged?700:400,color:e.item10_flagged?C.red:C.text}}>{e.total_score} / 30{e.item10_flagged?(isEn?' ⚠ self-harm item flagged':' ⚠ 已標示傷害自己項目'):''}</span>
                      <span onClick={()=>deleteEpdsScreen(e.id)} style={{color:theme.inkSoft,cursor:'pointer',fontSize:'13px'}}>✕</span>
                    </div>
                  ))}
                </div>}
              </div>}

              {postpartumBookView==='checklist'&&<div style={{fontFamily:'inherit'}}>
                {!bumpRow?.child_dob
                  ? <div style={{fontSize:'15px',lineHeight:1.5}}>
                      {otherBumpPass?.child_dob
                        ? <span onClick={()=>onSwitchBumpSubscription&&onSwitchBumpSubscription(otherBumpPass.id)} style={{textDecoration:'underline',cursor:onSwitchBumpSubscription?'pointer':'default'}}>{isEn?`This checklist is under ${otherBumpPass.child_full_name||'your other baby'}'s own pass, not this pregnancy's. Tap to switch.`:`此清單屬於${otherBumpPass.child_full_name||'另一寶寶'}的產後記錄,並非此次懷孕。點按切換。`}</span>
                        : (isEn?"This checklist unlocks once baby's born.":'寶寶出生後即可使用此清單。')}
                    </div>
                  : <>
                      <div style={{fontSize:'13px',color:theme.inkSoft,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Based on WHO's 2022 postnatal care guideline and ACOG's \"Fourth Trimester\" recommendation - contact with a provider within 3 weeks, a comprehensive check by 12 weeks, covering physical, feeding, and emotional wellbeing. Check off what's been addressed; the last item is a feelings check-in, not a clinical depression screen.":'根據世衛2022年產後護理指引及美國婦產科學會「第四孕期」建議 - 產後3週內應與醫護聯繫,並於12週內完成全面檢查,涵蓋身體、餵養及情緒健康。請勾選已處理項目;最後一項為情緒自我檢視,並非臨床抑鬱症篩查。'}</div>
                      {POSTPARTUM_RECOVERY_ITEMS.map(item=>{
                        const checked = recoveryChecks.some(r=>r.item_key===item.key)
                        return (
                          <div key={item.key} onClick={()=>toggleRecoveryItem(item.key)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'7px 0',cursor:'pointer'}}>
                            <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${checked?theme.accent:C.border}`,background:checked?theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{checked?'✓':''}</div>
                            <div style={{fontSize:'15px',color:theme.ink,lineHeight:1.4,textDecoration:checked?'line-through':'none',textDecorationColor:theme.inkSoft}}>{isEn?item.en:item.zh}</div>
                          </div>
                        )
                      })}
                    </>}
              </div>}

              {postpartumBookView==='plan'&&<div style={{fontFamily:'inherit'}}>
                <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'14px',fontSize:'12px',color:C.amber,lineHeight:1.5,fontFamily:'system-ui, sans-serif'}}>
                  {isEn?"Medsa doesn't author a confinement diet/herb plan for you - that's exactly the kind of unverified medical-adjacent advice we don't want to give. Bring whatever plan your own nanny, TCM practitioner, or dietitian gave you below.":'Medsa不會為你編寫坐月飲食/中藥調理方案 - 這正是我們不想提供的未經證實的醫療相關建議。請在下方輸入你自己的陪月、中醫師或營養師給你的方案。'}
                </div>
                <div style={{fontSize:'13px',color:theme.inkSoft,marginBottom:'8px',lineHeight:1.5}}>{isEn?"Whatever your nanny/practitioner/dietitian actually told you - paste or type it here just to keep it in one place. Entirely yours; Medsa doesn't read this to generate advice.":'無論你的陪月/中醫師/營養師跟你說了什麼 - 貼上或輸入於此,方便集中保存。內容完全屬於你,Medsa不會據此生成任何建議。'}</div>
                <textarea value={confinementPlanDraft} onChange={e=>{setConfinementPlanDraft(e.target.value);setConfinementPlanSaved(false)}} rows={7} placeholder={isEn?"e.g. Week 1: light congee, no cold drinks. Week 2: lactation soups 3x/week…":'例如:第1週:清淡粥水,忌凍飲。第2週:每週3次通乳湯水…'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${theme.marginColor}`,borderRadius:'8px',padding:'10px 12px',fontSize:'17px',fontFamily:'inherit',resize:'vertical',marginBottom:'10px',background:'#fff'}}/>
                <Btn variant="primary" style={{width:'100%'}} onClick={saveConfinementPlan} disabled={confinementPlanSaving}>{confinementPlanSaving?(isEn?'Saving…':'儲存中…'):confinementPlanSaved?(isEn?'✓ Saved':'✓ 已儲存'):(isEn?'Save':'儲存')}</Btn>
              </div>}

              {postpartumBookView==='diary'&&(()=>{
                const dayNumber = bumpRow?.child_dob ? Math.floor((new Date(diaryViewDate) - new Date(bumpRow.child_dob.slice(0,10)))/(1000*60*60*24))+1 : null
                const todayStr = new Date().toISOString().slice(0,10)
                const earliestStr = bumpRow?.child_dob ? bumpRow.child_dob.slice(0,10) : null
                // Real gap from your feedback: milestone days (三朝禮/剃頭/滿月)
                // only ever showed up on their own separate chapter - landing
                // on the diary entry for that specific day showed nothing.
                // estimateDay is still just the earliest-cited soft estimate
                // (see CONFINEMENT_MILESTONE_VISUALS), so this only lights up
                // on that one specific day, worded as "may be" not a fact.
                // Exact-day-only turned out too easy to miss entirely while
                // testing (you'd have to land on literally day 3/24/30 out
                // of the whole diary) - so days leading up to one now also
                // get a lighter "coming up" version, same 14-day lead the
                // Milestones chapter's own reminder ribbon already uses.
                const milestoneIdxToday = bumpRow?.child_dob ? CONFINEMENT_MILESTONES.findIndex(m=>CONFINEMENT_MILESTONE_VISUALS[m.key].estimateDay===dayNumber) : -1
                const milestoneToday = milestoneIdxToday>=0 ? CONFINEMENT_MILESTONES[milestoneIdxToday] : null
                const milestoneIdxUpcoming = (!milestoneToday&&dayNumber!=null) ? CONFINEMENT_MILESTONES.findIndex(m=>{
                  const d = CONFINEMENT_MILESTONE_VISUALS[m.key].estimateDay-dayNumber
                  return d>0&&d<=14
                }) : -1
                const milestoneUpcoming = milestoneIdxUpcoming>=0 ? CONFINEMENT_MILESTONES[milestoneIdxUpcoming] : null
                return (
                  <div>
                    <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:'14px'}}>
                      <button onClick={()=>shiftDiaryDate(-1)} disabled={earliestStr!=null&&diaryViewDate<=earliestStr} aria-label={isEn?'Previous day':'前一天'} style={{all:'unset',cursor:(earliestStr!=null&&diaryViewDate<=earliestStr)?'default':'pointer',opacity:(earliestStr!=null&&diaryViewDate<=earliestStr)?0.3:1,width:36,height:36,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6 L9 12 L15 18"/></svg>
                      </button>
                      <div style={{textAlign:'center'}}>
                        <div style={{fontSize:'16px',color:theme.inkSoft}}>{new Date(diaryViewDate+'T00:00:00').toLocaleDateString(isEn?'en-HK':'zh-HK',{weekday:'long',day:'numeric',month:'long'})}</div>
                        {dayNumber!=null&&dayNumber>=1&&<div style={{fontSize:'12px',color:theme.inkSoft,opacity:0.8}}>{isEn?`Day ${dayNumber} postpartum`:`產後第${dayNumber}天`}</div>}
                        {diaryViewDate===todayStr&&<div style={{fontSize:'11px',color:theme.accent,fontWeight:700,marginTop:'2px'}}>{isEn?'TODAY':'今天'}</div>}
                      </div>
                      <button onClick={()=>shiftDiaryDate(1)} disabled={diaryViewDate>=todayStr} aria-label={isEn?'Next day':'後一天'} style={{all:'unset',cursor:diaryViewDate>=todayStr?'default':'pointer',opacity:diaryViewDate>=todayStr?0.3:1,width:36,height:36,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6 L15 12 L9 18"/></svg>
                      </button>
                    </div>
                    {milestoneToday&&(()=>{
                      const v = CONFINEMENT_MILESTONE_VISUALS[milestoneToday.key]
                      return (
                        <div onClick={()=>{setMilestonePage(milestoneIdxToday);setPostpartumBookView('milestones')}} style={{display:'flex',alignItems:'center',gap:'10px',background:v.accentSoft,border:`1.5px dashed ${v.accent}`,borderRadius:'10px',padding:'9px 12px',marginBottom:'12px',cursor:'pointer'}}>
                          <div style={{width:38,height:38,borderRadius:'50%',background:'#fff',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,overflow:'hidden'}}>
                            <MilestoneIllustration icon={v.icon} accent={v.accent} accentSoft={v.accentSoft}/>
                          </div>
                          <div style={{flex:1,fontSize:'14px',color:theme.ink,lineHeight:1.3}}>{isEn?`Today may be ${milestoneToday.name.en.split(' (')[0]} - tap to read more`:`今天可能是${milestoneToday.name.zh} - 點按了解更多`}</div>
                          <span style={{color:v.accent,fontSize:'16px',flexShrink:0}}>›</span>
                        </div>
                      )
                    })()}
                    {milestoneUpcoming&&(()=>{
                      const v = CONFINEMENT_MILESTONE_VISUALS[milestoneUpcoming.key]
                      const daysAway = v.estimateDay-dayNumber
                      return (
                        <div onClick={()=>{setMilestonePage(milestoneIdxUpcoming);setPostpartumBookView('milestones')}} style={{display:'flex',alignItems:'center',gap:'8px',background:v.accentSoft,borderRadius:'10px',padding:'7px 12px',marginBottom:'12px',cursor:'pointer',opacity:0.8}}>
                          <div style={{width:26,height:26,borderRadius:'50%',background:'#fff',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0,overflow:'hidden'}}>
                            <MilestoneIllustration icon={v.icon} accent={v.accent} accentSoft={v.accentSoft}/>
                          </div>
                          <div style={{flex:1,fontSize:'12.5px',color:theme.ink}}>{isEn?`${milestoneUpcoming.name.en.split(' (')[0]} - around ${daysAway} day${daysAway===1?'':'s'} away`:`${milestoneUpcoming.name.zh} - 約${daysAway}天後`}</div>
                          <span style={{color:v.accent,fontSize:'14px',flexShrink:0}}>›</span>
                        </div>
                      )
                    })()}
                    {/* Real bug from your feedback: swapping this whole form
                        out for a tiny "Loading…" line every time the prev/
                        next day arrow fired collapsed the chapter's height
                        for a moment, which reads as the page jumping to the
                        top. Keeping the form mounted (just dimmed/disabled
                        while its own day's data loads) keeps the height -
                        and the scroll position - stable across every click. */}
                    <div style={{fontFamily:'system-ui, sans-serif',opacity:diaryDateLoading?0.4:1,pointerEvents:diaryDateLoading?'none':'auto',transition:'opacity .15s'}}>
                          <div style={{display:'flex',gap:'8px',marginBottom:'8px',flexWrap:'wrap'}}>
                            <select value={confinementLogForm.lochiaStatus} onChange={e=>setConfinementLogForm({...confinementLogForm,lochiaStatus:e.target.value})} style={{flex:'1 1 140px',border:`0.5px solid ${theme.marginColor}`,borderRadius:'8px',padding:'9px 10px',fontSize:'12.5px',background:'#fff'}}>
                              <option value="">{isEn?'Lochia…':'惡露…'}</option>
                              <option value="red">{isEn?'Red':'鮮紅'}</option>
                              <option value="pink_brown">{isEn?'Pink/brown':'粉/棕色'}</option>
                              <option value="light_white">{isEn?'Light/white':'淡色/白色'}</option>
                              <option value="concerning">{isEn?'⚠ Fresh red returning / foul smell / fever':'⚠ 再次轉鮮紅/有異味/發燒'}</option>
                            </select>
                            <input type="number" min="0" value={confinementLogForm.hydrationCups} onChange={e=>setConfinementLogForm({...confinementLogForm,hydrationCups:e.target.value})} placeholder={isEn?'Cups of water':'飲水杯數'} style={{flex:'1 1 100px',border:`0.5px solid ${theme.marginColor}`,borderRadius:'8px',padding:'9px 10px',fontSize:'12.5px'}}/>
                          </div>
                          {confinementLogForm.lochiaStatus==='concerning'&&<div style={{background:C.redLight,border:`0.5px solid ${C.red}`,borderRadius:'8px',padding:'8px 10px',marginBottom:'8px',fontSize:'11px',color:C.red,lineHeight:1.5}}>{isEn?'This is not normal - contact your doctor.':'此情況並不正常 - 請聯絡醫生。'}</div>}
                          <div style={{display:'flex',gap:'6px',marginBottom:'8px'}}>
                            {MOOD_OPTIONS.map(m=>(
                              <div key={m.value} onClick={()=>setConfinementLogForm({...confinementLogForm,mood:m.value})} style={{flex:1,textAlign:'center',padding:'7px 2px',borderRadius:'8px',fontSize:'11px',cursor:'pointer',background:confinementLogForm.mood===m.value?theme.accent:'#fff',color:confinementLogForm.mood===m.value?'#fff':C.textSub,border:`0.5px solid ${theme.marginColor}`}}>{isEn?m.en:m.zh}</div>
                            ))}
                          </div>
                          <div onClick={()=>setConfinementLogForm({...confinementLogForm,activityDone:!confinementLogForm.activityDone})} style={{display:'flex',alignItems:'center',gap:'10px',padding:'9px 2px',cursor:'pointer',marginBottom:'8px'}}>
                            <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${confinementLogForm.activityDone?theme.accent:C.border}`,background:confinementLogForm.activityDone?theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0}}>{confinementLogForm.activityDone?'✓':''}</div>
                            <span style={{fontSize:'12.5px',color:C.text}}>{isEn?'Got up and moved a little today':'今日有起床稍作活動'}</span>
                          </div>
                          <div style={{fontSize:'11px',color:theme.inkSoft,marginBottom:'4px',textTransform:'uppercase',letterSpacing:'0.4px'}}>{isEn?"Today's entry":'今日記事'}</div>
                          <textarea value={confinementLogForm.note} onChange={e=>setConfinementLogForm({...confinementLogForm,note:e.target.value})} rows={4} placeholder={isEn?'How did today go?':'今天過得如何？'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${theme.marginColor}`,borderRadius:'8px',padding:'9px 12px',fontSize:'17px',fontFamily:"'Patrick Hand',cursive",marginBottom:'10px',background:'#fff',color:theme.ink}}/>
                          <div style={{display:'flex',gap:'8px'}}>
                            <Btn variant="primary" style={{flex:1}} onClick={saveConfinementLog} disabled={confinementLogSaving}>{confinementLogSaving?(isEn?'Saving…':'儲存中…'):(isEn?'Save this day':'儲存')}</Btn>
                            <Btn style={{flex:1}} onClick={clearDiaryDay} disabled={confinementLogSaving}>{isEn?'Clear':'清除'}</Btn>
                          </div>
                        </div>
                  </div>
                )
              })()}

              {postpartumBookView==='guide'&&(()=>{
                const g = CONFINEMENT_GUIDE_PAGES[guidePage]
                return (
                  <div>
                    {guidePage===0&&<div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'14px',fontSize:'12px',color:C.amber,lineHeight:1.5,fontFamily:'system-ui, sans-serif'}}>
                      {isEn?'Real sourced safety fact or clearly-labelled cultural practice - not medical guidance, and these genuinely vary a lot by family and region.':'均為有根據的安全資訊或清楚標示的傳統習俗 - 並非醫療指引,各家各地做法差異頗大。'}
                    </div>}
                    <div style={{display:'flex',justifyContent:'center',marginBottom:'14px'}}>
                      <div style={{width:88,height:88,borderRadius:'50%',background:theme.accentSoft,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <GuideIllustration icon={g.icon} accent={theme.accent}/>
                      </div>
                    </div>
                    <div style={{fontSize:'19px',color:theme.accent,textAlign:'center',marginBottom:'16px'}}>{isEn?g.title.en:g.title.zh}</div>
                    <div style={{fontFamily:'system-ui, sans-serif'}}>
                      {g.key==='core'&&<div style={{fontSize:'14px',lineHeight:1.6,color:theme.ink}}>{isEn?CONFINEMENT_CORE_PERIOD_NOTE.en:CONFINEMENT_CORE_PERIOD_NOTE.zh}</div>}
                      {g.key==='activity'&&CONFINEMENT_ACTIVITY_TIMING.map((a,i)=>(
                        <div key={a.key} style={{padding:'8px 0',fontSize:'14px',lineHeight:1.55,color:theme.ink,borderBottom:i<CONFINEMENT_ACTIVITY_TIMING.length-1?`0.5px dashed ${theme.marginColor}`:'none'}}>{isEn?a.en:a.zh}</div>
                      ))}
                      {g.key==='avoid'&&CONFINEMENT_AVOID.map((a,i)=>{
                        const tag = {refuted:{en:'Refuted',zh:'已被否定',color:C.red,bg:C.redLight},cultural:{en:'Cultural',zh:'傳統習俗',color:C.amber,bg:C.amberLight},advised:{en:'Advised',zh:'建議',color:C.green,bg:C.greenLight}}[a.status]
                        return (
                          <div key={i} style={{padding:'8px 0',borderBottom:i<CONFINEMENT_AVOID.length-1?`0.5px dashed ${theme.marginColor}`:'none'}}>
                            <span style={{fontSize:'9.5px',fontWeight:700,textTransform:'uppercase',letterSpacing:'0.4px',padding:'2px 7px',borderRadius:'10px',background:tag.bg,color:tag.color,marginRight:'6px',fontFamily:'system-ui, sans-serif'}}>{isEn?tag.en:tag.zh}</span>
                            <span style={{fontSize:'14px',lineHeight:1.5,color:theme.ink}}>{isEn?a.en:a.zh}</span>
                          </div>
                        )
                      })}
                      {g.key==='reading'&&CONFINEMENT_FURTHER_READING.map((b,i)=>(
                        <div key={i} style={{padding:'8px 0',borderBottom:i<CONFINEMENT_FURTHER_READING.length-1?`0.5px dashed ${theme.marginColor}`:'none'}}>
                          <div style={{fontSize:'13px',fontWeight:600,color:theme.ink}}>{b.title} <span style={{fontWeight:400,color:theme.inkSoft}}>— {b.author}</span></div>
                          <div style={{fontSize:'12px',color:theme.inkSoft,marginTop:'3px',lineHeight:1.5}}>{isEn?b.focus.en:b.focus.zh}</div>
                        </div>
                      ))}
                    </div>
                    <div style={{marginTop:'20px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                      <button onClick={()=>setGuidePage((guidePage-1+CONFINEMENT_GUIDE_PAGES.length)%CONFINEMENT_GUIDE_PAGES.length)} aria-label={isEn?'Previous page':'上一頁'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6 L9 12 L15 18"/></svg>
                      </button>
                      <div style={{display:'flex',gap:'7px'}}>
                        {CONFINEMENT_GUIDE_PAGES.map((gg,i)=>(
                          <div key={gg.key} style={{width:i===guidePage?16:6,height:6,borderRadius:'999px',background:i===guidePage?theme.accent:theme.dotTrack,transition:'background .2s,width .2s'}}/>
                        ))}
                      </div>
                      <button onClick={()=>setGuidePage((guidePage+1)%CONFINEMENT_GUIDE_PAGES.length)} aria-label={isEn?'Next page':'下一頁'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6 L15 12 L9 18"/></svg>
                      </button>
                    </div>
                  </div>
                )
              })()}

              {postpartumBookView==='milestones'&&(()=>{
                const m = CONFINEMENT_MILESTONES[milestonePage]
                const v = CONFINEMENT_MILESTONE_VISUALS[m.key]
                const daysSinceBirth = bumpRow?.child_dob ? Math.floor((Date.now()-new Date(bumpRow.child_dob))/(1000*60*60*24)) : null
                const daysUntil = daysSinceBirth!=null ? v.estimateDay-daysSinceBirth : null
                const showReminder = daysUntil!=null && daysUntil>0 && daysUntil<=14
                return (
                  <div>
                    {showReminder&&<div style={{background:v.accentSoft,border:`1.5px dashed ${v.accent}`,borderRadius:'10px',padding:'10px 14px',display:'flex',alignItems:'flex-start',gap:'10px',marginBottom:'16px'}}>
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={v.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{flexShrink:0,marginTop:2}} aria-hidden="true"><path d="M12 2 L12 8"/><path d="M7 8 L17 8 L19 14 L5 14 Z"/><path d="M12 14 L12 22"/></svg>
                      <div style={{fontSize:'15px',lineHeight:1.35}}>{isEn
                        ? <>{'Around '}<strong>{daysUntil} day{daysUntil===1?'':'s'}</strong>{' away - '}{m.name.en}{'. Worth keeping in mind (exact timing varies by family).'}</>
                        : <>{'約'}<strong>{daysUntil}天</strong>{'後 - '}{m.name.zh}{'。可記在心上(確實時間因各家而異)。'}</>}</div>
                    </div>}
                    <div style={{marginBottom:'4px',fontSize:'15px',color:theme.inkSoft}}>{isEn?m.day.en:m.day.zh}</div>
                    <div style={{fontSize:'20px',color:v.accent,marginBottom:'18px'}}>{isEn?m.name.en:m.name.zh}</div>
                    <div style={{display:'flex',justifyContent:'center',marginBottom:'18px'}}>
                      <div style={{width:120,height:120,borderRadius:'50%',background:v.accentSoft,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <MilestoneIllustration icon={v.icon} accent={v.accent} accentSoft={v.accentSoft}/>
                      </div>
                    </div>
                    <div style={{fontSize:'19px',lineHeight:1.55}}>{isEn?m.detail.en:m.detail.zh}</div>
                    <div style={{marginTop:'16px',display:'inline-flex',alignItems:'center',gap:'6px',fontSize:'13px',color:theme.inkSoft,border:`1px solid ${theme.marginColor}`,borderRadius:'999px',padding:'4px 12px'}}>
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5l3 2"/></svg>
                      {isEn?'Cultural tradition, not medical guidance':'傳統習俗,並非醫療指引'}
                    </div>
                    <div style={{marginTop:'18px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                      <button onClick={()=>setMilestonePage((milestonePage-1+CONFINEMENT_MILESTONES.length)%CONFINEMENT_MILESTONES.length)} aria-label={isEn?'Previous entry':'上一頁'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6 L9 12 L15 18"/></svg>
                      </button>
                      <div style={{display:'flex',gap:'7px'}}>
                        {CONFINEMENT_MILESTONES.map((mm,i)=>(
                          <div key={mm.key} style={{width:i===milestonePage?20:7,height:7,borderRadius:'999px',background:i===milestonePage?v.accent:theme.dotTrack,transition:'background .2s,width .2s'}}/>
                        ))}
                      </div>
                      <button onClick={()=>setMilestonePage((milestonePage+1)%CONFINEMENT_MILESTONES.length)} aria-label={isEn?'Next entry':'下一頁'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6 L15 12 L9 18"/></svg>
                      </button>
                    </div>
                  </div>
                )
              })()}

              {postpartumBookView!=='diary'&&postpartumBookView!=='milestones'&&postpartumBookView!=='guide'&&<div style={{marginTop:'22px',display:'flex',alignItems:'center',justifyContent:'space-between'}}>
                <button onClick={()=>flipChapter(-1)} aria-label={isEn?'Previous chapter':'上一章'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M15 6 L9 12 L15 18"/></svg>
                </button>
                <div style={{display:'flex',gap:'5px'}}>
                  {POSTPARTUM_CHAPTERS.map((c,i)=>(
                    <div key={c.key} style={{width:i===chapterIndex?16:6,height:6,borderRadius:'999px',background:i===chapterIndex?theme.accent:theme.dotTrack,transition:'background .2s,width .2s'}}/>
                  ))}
                </div>
                <button onClick={()=>flipChapter(1)} aria-label={isEn?'Next chapter':'下一章'} style={{all:'unset',cursor:'pointer',width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={theme.inkSoft} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6 L15 12 L9 18"/></svg>
                </button>
              </div>}
            </div>
          </div>
        )
      })()}

      {bumpTab==='monitoring'&&<>
      <SecLabel>{isEn?'Weight gain':'體重增長'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        {!bumpRow?.pre_pregnancy_weight_kg ? (
          <>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Enter your pre-pregnancy weight and height once, so later entries can be checked against real guidance for your BMI category.":'請輸入您的孕前體重及身高(只需一次),日後記錄便可根據您的BMI類別對照實際指引。'}</div>
            <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
              <input type="number" value={weightSetupForm.prePregWeightKg} onChange={e=>setWeightSetupForm({...weightSetupForm,prePregWeightKg:e.target.value})} placeholder={isEn?'Pre-pregnancy weight (kg)':'孕前體重 (kg)'} style={{flex:'1 1 140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
              <input type="number" value={weightSetupForm.prePregHeightCm} onChange={e=>setWeightSetupForm({...weightSetupForm,prePregHeightCm:e.target.value})} placeholder={isEn?'Height (cm)':'身高 (cm)'} style={{flex:'1 1 140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
            </div>
            <div onClick={()=>setWeightSetupForm({...weightSetupForm,isTwin:!weightSetupForm.isTwin})} style={{display:'flex',alignItems:'center',gap:'8px',cursor:'pointer',marginBottom:'12px'}}>
              <div style={{width:16,height:16,borderRadius:'4px',border:`1.5px solid ${weightSetupForm.isTwin?__theme.accent:C.border}`,background:weightSetupForm.isTwin?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'10px',color:'#fff',flexShrink:0}}>{weightSetupForm.isTwin?'✓':''}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>{isEn?'This is a twin pregnancy':'這是雙胞胎妊娠'}</div>
            </div>
            <Btn variant="primary" style={{width:'100%'}} disabled={savingWeightSetup||!weightSetupForm.prePregWeightKg||!weightSetupForm.prePregHeightCm} onClick={saveWeightSetup}>{savingWeightSetup?(isEn?'Saving…':'儲存中…'):(isEn?'Save':'儲存')}</Btn>
          </>
        ) : (() => {
          const category = bmiCategory(bumpRow.pre_pregnancy_weight_kg, bumpRow.pre_pregnancy_height_cm)
          const range = category ? WEIGHT_GAIN_RANGES_KG[bumpRow.is_twin_pregnancy?'twin':'singleton'][category] : null
          const latest = weightLogs.length>0 ? weightLogs[weightLogs.length-1] : null
          const gained = latest ? (latest.weight_kg - bumpRow.pre_pregnancy_weight_kg) : null
          const status = (gained!=null && range) ? (gained<range.minKg?'below':gained>range.maxKg?'above':'within') : null
          return (
            <>
              <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?`Pre-pregnancy: ${bumpRow.pre_pregnancy_weight_kg}kg at ${bumpRow.pre_pregnancy_height_cm}cm${category?` (${category} BMI category)`:''}.`:`孕前:${bumpRow.pre_pregnancy_weight_kg}kg,身高${bumpRow.pre_pregnancy_height_cm}cm${category?`(BMI類別:${category})`:''}。`}</div>
              {range ? (
                <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.6}}>{isEn
                  ? `Guidance (IOM/ACOG${bumpRow.is_twin_pregnancy?', twin - provisional, ranges vary across sources':''}): total gain of ${range.minKg}–${range.maxKg}kg for your BMI category.`
                  : `建議(IOM/ACOG${bumpRow.is_twin_pregnancy?',雙胞胎 - 暫定,各來源數字略有差異':''}):您的BMI類別建議總增重${range.minKg}–${range.maxKg}kg。`}</div>
              ) : bumpRow.is_twin_pregnancy && category==='underweight' ? (
                <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px'}}>{isEn?'No established weight-gain range for underweight twin pregnancies - ask your OBGYN directly.':'暫無雙胞胎體重過輕孕婦的既定增重範圍 - 請直接諮詢婦產科醫生。'}</div>
              ) : null}
              {gained!=null && <div style={{fontSize:'13px',fontWeight:700,marginBottom:'10px',color:status==='above'||status==='below'?C.amber:C.text}}>{isEn?`Gained so far: ${gained.toFixed(1)}kg`:`目前累計增重:${gained.toFixed(1)}kg`}{status==='above'?(isEn?' ⚠ above guidance':' ⚠ 高於建議'):status==='below'?(isEn?' ⚠ below guidance':' ⚠ 低於建議'):''}</div>}
              <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
                <input type="number" value={weightLogForm.weightKg} onChange={e=>setWeightLogForm({weightKg:e.target.value})} placeholder={isEn?'Current weight (kg)':'目前體重 (kg)'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
                <Btn variant="primary" disabled={saving||!weightLogForm.weightKg} onClick={addWeightLog}>{isEn?'Add':'新增'}</Btn>
              </div>
              <div>
                {[...weightLogs].reverse().map(w=>(
                  <div key={w.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                    <span style={{color:C.textMuted,width:120,flexShrink:0}}>{new Date(w.recorded_at).toLocaleDateString('en-HK',{month:'short',day:'numeric',year:'numeric'})}</span>
                    <span style={{flex:1}}>{w.weight_kg}kg</span>
                    <span onClick={()=>deleteWeightLog(w.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
                  </div>
                ))}
              </div>
            </>
          )
        })()}
      </Card>

      <SecLabel>{isEn?'Blood pressure':'血壓'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          <input type="number" value={bpForm.systolic} onChange={e=>setBpForm({...bpForm,systolic:e.target.value})} placeholder={isEn?'Systolic':'收縮壓'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input type="number" value={bpForm.diastolic} onChange={e=>setBpForm({...bpForm,diastolic:e.target.value})} placeholder={isEn?'Diastolic':'舒張壓'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||!bpForm.systolic||!bpForm.diastolic} onClick={addBp}>{isEn?'Add reading':'新增讀數'}</Btn>
        <div style={{marginTop:'12px'}}>
          {bpLogs.map(b=>{
            const flagged = b.systolic>=140 || b.diastolic>=90
            return (
              <div key={b.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                <span style={{color:C.textMuted,width:120,flexShrink:0}}>{new Date(b.recorded_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
                <span style={{flex:1,fontWeight:flagged?700:400,color:flagged?C.red:C.text}}>{b.systolic}/{b.diastolic} mmHg{flagged?(isEn?'  ⚠ at or above 140/90':'  ⚠ 達或超過140/90'):''}</span>
                <span onClick={()=>deleteBp(b.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
              </div>
            )
          })}
        </div>
      </Card>

      <SecLabel>{isEn?'Blood glucose':'血糖'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'10.5px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?'Readings at or above the IADPSG 75g-OGTT consensus cutoffs are flagged (fasting ≥92, 1hr ≥180, 2hr ≥153 mg/dL) - if your OBGYN used a different test, ask them directly rather than relying on this flag.':'達到或超過IADPSG 75克口服葡萄糖耐量測試共識標準的讀數會被標示(空腹≥92、餐後1小時≥180、餐後2小時≥153 mg/dL) - 若您的婦產科醫生採用不同測試,請直接向醫生查詢,毋須依賴此標示。'}</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          <input type="number" value={glucoseForm.value} onChange={e=>setGlucoseForm({...glucoseForm,value:e.target.value})} placeholder={isEn?'mg/dL':'mg/dL'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <select value={glucoseForm.context} onChange={e=>setGlucoseForm({...glucoseForm,context:e.target.value})} style={{flex:1.3,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',background:'#fff'}}>
            {GLUCOSE_CONTEXTS.map(c=><option key={c.value} value={c.value}>{isEn?c.en:c.zh}</option>)}
          </select>
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||!glucoseForm.value} onClick={addGlucose}>{isEn?'Add reading':'新增讀數'}</Btn>
        <div style={{marginTop:'12px'}}>
          {glucoseLogs.map(g=>{
            const ctx = GLUCOSE_CONTEXTS.find(c=>c.value===g.context)
            const flagged = isGlucoseFlagged(g.context, g.glucose_mg_dl)
            return (
              <div key={g.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                <span style={{color:C.textMuted,width:120,flexShrink:0}}>{new Date(g.recorded_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
                <span style={{flex:1,fontWeight:flagged?700:400,color:flagged?C.red:C.text}}>{g.glucose_mg_dl} mg/dL{ctx?` · ${isEn?ctx.en:ctx.zh}`:''}{flagged?(isEn?'  ⚠ at or above IADPSG cutoff':'  ⚠ 達或超過IADPSG標準'):''}</span>
                <span onClick={()=>deleteGlucose(g.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
              </div>
            )
          })}
        </div>
      </Card>

      <SecLabel>{isEn?'Kick counts':'胎動次數'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        {!kickSession&&<Btn variant="primary" style={{width:'100%'}} onClick={startKickSession}>{isEn?'Start counting':'開始計算'}</Btn>}
        {kickSession&&<>
          <div style={{textAlign:'center',padding:'16px 0'}}>
            <div style={{fontSize:'36px',fontWeight:700,color:__theme.accent}}>{kickSession.count}</div>
            <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'14px'}}>{isEn?`Started ${kickSession.startedAt.toLocaleTimeString('en-HK',{hour:'2-digit',minute:'2-digit'})}`:`開始於${kickSession.startedAt.toLocaleTimeString('en-HK',{hour:'2-digit',minute:'2-digit'})}`}</div>
            <div style={{display:'flex',gap:'10px'}}>
              <Btn variant="primary" style={{flex:2,fontSize:'16px',padding:'16px'}} onClick={addKick}>{isEn?'+ Kick':'+ 胎動'}</Btn>
              <Btn style={{flex:1}} onClick={finishKickSession}>{isEn?'Done':'完成'}</Btn>
            </div>
          </div>
        </>}
        <div style={{marginTop:'12px'}}>
          {kickLogs.map(k=>(
            <div key={k.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
              <span style={{color:C.textMuted,width:120,flexShrink:0}}>{new Date(k.started_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
              <span style={{flex:1}}>{isEn?`${k.kick_count} kicks`:`${k.kick_count}次胎動`}{k.ended_at?` · ${Math.round((new Date(k.ended_at)-new Date(k.started_at))/60000)}min`:''}</span>
              <span onClick={()=>deleteKick(k.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
            </div>
          ))}
        </div>
      </Card>
      </>}

      {bumpTab==='growth'&&<>
      <SecLabel>{isEn?'Fetal growth (ultrasound)':'胎兒生長（超聲波）'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"After an ultrasound scan, enter the estimated fetal weight your doctor's report gives you, to keep one running record across your pregnancy.":'超聲波檢查後,輸入醫生報告上的估計胎兒體重,以保留整個孕期的連續記錄。'}</div>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px',flexWrap:'wrap'}}>
          <input type="date" value={biometryForm.scanDate} max={new Date().toISOString().slice(0,10)} onChange={e=>setBiometryForm({...biometryForm,scanDate:e.target.value})} style={{flex:'1 1 140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input type="number" value={biometryForm.efw} onChange={e=>setBiometryForm({...biometryForm,efw:e.target.value})} placeholder={isEn?'Estimated weight (g)':'估計體重 (克)'} style={{flex:'1 1 140px',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||!biometryForm.scanDate||!biometryForm.efw} onClick={addBiometry}>{isEn?'Add scan':'新增記錄'}</Btn>
        <div style={{marginTop:'12px'}}>
          {biometryLogs.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No scans logged yet.':'暫無超聲波記錄。'}</div>}
          {biometryLogs.map(b=>(
            <div key={b.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
              <span style={{color:C.textMuted,width:90,flexShrink:0}}>{new Date(b.scan_date).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</span>
              <span style={{flex:1}}>{b.efw_grams}g</span>
              <span onClick={()=>deleteBiometry(b.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
            </div>
          ))}
        </div>
      </Card>
      </>}

      {bumpTab==='tools'&&<>
      <SecLabel>{isEn?'Invite your partner to follow along':'邀請伴侶一起追蹤'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"They'll only see the due-date countdown and how far along you are - never your BP/glucose logs, OBGYN notes, or uploaded documents.":'對方只能看到預產期倒數及目前孕週,不會看到您的血壓/血糖記錄、婦產科筆記或已上傳文件。'}</div>
        {partnerLinks.length===0&&!newPartnerInvite&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'6px 0 10px'}}>{isEn?'No one following yet.':'暫無人追蹤。'}</div>}
        {partnerLinks.map(l=>(
          <div key={l.id} style={{display:'flex',alignItems:'center',justifyContent:'space-between',padding:'8px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12.5px'}}>
            <div>
              <div>{l.status==='active'?(l.partner_name||(isEn?'Partner':'伴侶')):(isEn?'Invite pending':'邀請待接受')}</div>
              {l.status==='pending'&&<div style={{fontSize:'11px',color:C.textMuted}}>{isEn?'Code: ':'代碼: '}{l.invite_code}</div>}
            </div>
            <span onClick={()=>handleRevokePartnerLink(l.id)} style={{color:C.red,cursor:'pointer',fontSize:'12px'}}>{isEn?'Remove':'移除'}</span>
          </div>
        ))}
        {newPartnerInvite&&<div style={{marginTop:'10px',background:C.beige,borderRadius:'8px',padding:'12px',fontSize:'13px',textAlign:'center'}}>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>{isEn?'Share this code with your partner':'請把此代碼分享給您的伴侶'}</div>
          <div style={{fontSize:'18px',fontWeight:700,letterSpacing:'2px'}}>{newPartnerInvite}</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>{isEn?'They enter it at medsa.health/bump-partner':'對方可於 medsa.health/bump-partner 輸入此代碼'}</div>
        </div>}
        <Btn variant="primary" style={{width:'100%',marginTop:'12px'}} disabled={creatingPartnerInvite} onClick={handleCreatePartnerInvite}>{creatingPartnerInvite?(isEn?'Creating…':'建立中…'):(isEn?'+ New invite code':'+ 建立新邀請代碼')}</Btn>
      </Card>

      <SecLabel>{isEn?'Medication & supplement safety check':'藥物及保健品安全查詢'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Reference data only, not a safety verdict - always confirm with your own doctor or pharmacist before starting or stopping anything. A name not found here hasn't been checked, not confirmed safe.":'僅供參考,並非安全判斷 - 開始或停止使用任何藥物/保健品前,請務必先諮詢您的醫生或藥劑師。如查詢不到結果,代表尚未收錄,並非代表安全。'}</div>
        <input value={drugSafetyQuery} onChange={e=>setDrugSafetyQuery(e.target.value)} placeholder={isEn?'Search a medication or supplement name…':'搜尋藥物或保健品名稱…'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 11px',fontSize:'13px',marginBottom:'4px'}}/>
        {drugSafetyQuery.trim().length>0 && (() => {
          const results = searchPregnancyDrugSafety(drugSafetyQuery)
          if (results.length===0) return <div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'14px 0'}}>{isEn?'No entry found for that name.':'找不到相關記錄。'}</div>
          return results.map((d,i)=>(
            <div key={i} style={{marginTop:'12px',padding:'10px 0',borderTop:`0.5px solid ${C.border}`}}>
              <div style={{fontSize:'13px',fontWeight:700,color:__theme.accent,marginBottom:'2px'}}>{d.name}</div>
              <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'8px'}}>{d.category}</div>
              <div style={{fontSize:'11.5px',color:C.text,lineHeight:1.5,marginBottom:'6px'}}><strong>{isEn?'Trimester 1: ':'第一孕期:'}</strong>{d.trimester1}</div>
              <div style={{fontSize:'11.5px',color:C.text,lineHeight:1.5,marginBottom:'6px'}}><strong>{isEn?'Trimester 2 & 3: ':'第二及第三孕期:'}</strong>{d.trimester2and3}</div>
              <div style={{fontSize:'11.5px',color:C.text,lineHeight:1.5,marginBottom:'6px'}}><strong>{isEn?'Breastfeeding: ':'哺乳期間:'}</strong>{d.breastfeeding}</div>
              <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.5}}><strong>{isEn?'Summary: ':'摘要:'}</strong>{d.summary}</div>
            </div>
          ))
        })()}
      </Card>

      <SecLabel>{isEn?'Contraction timer':'宮縮計時器'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        {!contractionStart&&<Btn variant="primary" style={{width:'100%'}} onClick={startContraction}>{isEn?'Start contraction':'開始記錄宮縮'}</Btn>}
        {contractionStart&&<Btn variant="primary" style={{width:'100%'}} onClick={endContraction}>{isEn?'End contraction':'結束記錄'}</Btn>}
        <div style={{marginTop:'12px'}}>
          {contractionLogs.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'No contractions logged yet.':'暫無宮縮記錄。'}</div>}
          {contractionLogs.map((c,i)=>{
            const durationSec = c.ended_at ? Math.round((new Date(c.ended_at)-new Date(c.started_at))/1000) : null
            const prev = contractionLogs[i+1]
            const intervalMin = prev ? Math.round((new Date(c.started_at)-new Date(prev.started_at))/60000) : null
            return (
              <div key={c.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
                <span style={{color:C.textMuted,width:120,flexShrink:0}}>{new Date(c.started_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}</span>
                <span style={{flex:1}}>{durationSec!=null?(isEn?`${durationSec}s`:`${durationSec}秒`):(isEn?'in progress':'進行中')}{intervalMin!=null?(isEn?` · ${intervalMin}min since last`:` · 距上次${intervalMin}分鐘`):''}</span>
                <span onClick={()=>deleteContraction(c.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
              </div>
            )
          })}
        </div>
      </Card>

      <SecLabel>{isEn?'Hospital bag checklist':'入院袋清單'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        {HOSPITAL_BAG_ITEMS.map(item=>{
          const checked = bagChecked.includes(item.key)
          return (
            <div key={item.key} onClick={()=>toggleBagItem(item.key)} style={{display:'flex',gap:'10px',alignItems:'flex-start',padding:'6px 0',cursor:'pointer'}}>
              <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${checked?__theme.accent:C.border}`,background:checked?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{checked?'✓':''}</div>
              <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.4,textDecoration:checked?'line-through':'none',textDecorationColor:C.textMuted}}>{isEn?item.en:item.zh}</div>
            </div>
          )
        })}
      </Card>

      <SecLabel>{isEn?'Birth plan':'分娩計劃'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Your own preferences to bring up with your care team - not medical advice, just a record of what you'd like.":'您想與醫護團隊討論的個人偏好 - 並非醫療建議,僅記錄您的意願。'}</div>
        {[
          { key:'painRelief', en:'Pain relief preferences', zh:'止痛方式偏好' },
          { key:'companions', en:'Who you want in the room', zh:'想陪產的人' },
          { key:'feeding', en:'Feeding intentions', zh:'餵養意願' },
          { key:'specialRequests', en:'Other special requests', zh:'其他特別要求' },
        ].map(f=>(
          <div key={f.key} style={{marginBottom:'10px'}}>
            <div style={{fontSize:'11.5px',fontWeight:600,color:C.textSub,marginBottom:'4px'}}>{isEn?f.en:f.zh}</div>
            <textarea value={birthPlanForm[f.key]||''} onChange={e=>{setBirthPlanForm({...birthPlanForm,[f.key]:e.target.value}); setBirthPlanSaved(false)}} rows={2} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',fontFamily:'inherit',resize:'vertical'}}/>
          </div>
        ))}
        <Btn variant="primary" style={{width:'100%'}} disabled={birthPlanSaving} onClick={saveBirthPlan}>{birthPlanSaving?(isEn?'Saving…':'儲存中…'):birthPlanSaved?(isEn?'Saved ✓':'已儲存 ✓'):(isEn?'Save birth plan':'儲存分娩計劃')}</Btn>
      </Card>

      <SecLabel>{isEn?'Mood & symptom journal':'情緒及症狀日記'}</SecLabel>
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{display:'flex',gap:'6px',marginBottom:'10px',flexWrap:'wrap'}}>
          {MOOD_OPTIONS.map(m=>(
            <div key={m.value} onClick={()=>setJournalForm({...journalForm,mood:journalForm.mood===m.value?'':m.value})} style={{padding:'6px 10px',borderRadius:'16px',fontSize:'12px',cursor:'pointer',border:`1px solid ${journalForm.mood===m.value?__theme.accent:C.border}`,background:journalForm.mood===m.value?__theme.accentXLight:'#fff',color:journalForm.mood===m.value?__theme.accent:C.textSub}}>{isEn?m.en:m.zh}</div>
          ))}
        </div>
        <textarea value={journalForm.text} onChange={e=>setJournalForm({...journalForm,text:e.target.value})} placeholder={isEn?'How are you feeling today? Anything you want to remember or mention at your next check-up…':'今天感覺如何？有什麼想記下或在下次檢查時提及的…'} rows={3} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',fontFamily:'inherit',resize:'vertical',marginBottom:'10px'}}/>
        <Btn variant="primary" style={{width:'100%'}} disabled={journalSaving||!journalForm.text.trim()} onClick={addJournalEntry}>{journalSaving?(isEn?'Saving…':'儲存中…'):(isEn?'Add entry':'新增記錄')}</Btn>
        <div style={{marginTop:'12px'}}>
          {journalEntries.map(j=>{
            const moodOpt = MOOD_OPTIONS.find(m=>m.value===j.mood)
            return (
              <div key={j.id} style={{padding:'8px 0',borderBottom:`0.5px solid ${C.border}`}}>
                <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'3px'}}>
                  <span style={{fontSize:'11px',color:C.textMuted,flex:1}}>{new Date(j.created_at).toLocaleString('en-HK',{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})}{moodOpt?` · ${isEn?moodOpt.en:moodOpt.zh}`:''}</span>
                  <span onClick={()=>deleteJournalEntry(j.id)} style={{color:C.textMuted,cursor:'pointer',fontSize:'13px'}}>✕</span>
                </div>
                <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.5,whiteSpace:'pre-wrap'}}>{j.entry_text}</div>
              </div>
            )
          })}
        </div>
      </Card>

      {/* 陪月 (confinement helper) directory - frozen per your call (Oct
          27): going forward we're not venturing into the confinement-
          nanny space at all (Parachute already covers that market in
          HK), so this curated-directory tab - a smaller, different thing
          from a booking marketplace but still in that space - comes out
          of the UI too, not just the never-built marketplace idea. Code/
          state below kept, not deleted, matching the rest of this
          session's archival convention. */}
      {false && <>
      <SecLabel>{isEn?'Confinement help (陪月)':'陪月服務'}</SecLabel>
      <div style={{margin:'0 0 10px',padding:'10px 14px',background:C.navyLight,border:`0.5px solid ${C.border}`,borderRadius:'10px',fontSize:'11px',color:C.navy,lineHeight:1.5}}>
        {isEn?"Medsa introduces you to a helper - the arrangement (salary, deposit, hours) is agreed and paid directly between you and them, same as hiring any domestic helper under HK law. Medsa doesn't hold any of that money.":'Medsa負責為您配對陪月員 - 薪酬、按金、工作時數等安排,由您與對方直接商議及支付,與聘請任何家務助理一樣,受香港法例規範。Medsa不會經手任何款項。'}
      </div>
      {confinementHelpers.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'12px 0'}}>{isEn?'No helpers listed yet - check back soon.':'暫無陪月員資料,請稍後再查看。'}</div>}
      {confinementHelpers.map(h=>(
        <Card key={h.id} style={{padding:'12px 14px',marginBottom:'8px'}}>
          <div style={{display:'flex',justifyContent:'space-between',alignItems:'flex-start',marginBottom:'4px'}}>
            <div style={{fontSize:'13px',fontWeight:700,color:C.text}}>{h.display_name}</div>
            {h.rate_hkd&&<div style={{fontSize:'12px',fontWeight:600,color:__theme.accent}}>HK${h.rate_hkd}/{isEn?h.rate_unit:({month:'月',day:'日',hour:'時'})[h.rate_unit]}</div>}
          </div>
          <div style={{fontSize:'11.5px',color:C.textSub,marginBottom:'4px'}}>{({live_in:isEn?'Live-in':'住家',day_8hr:isEn?'8hr/day':'每日8小時',hourly:isEn?'Hourly':'時薪'})[h.service_type]}{h.years_experience?` · ${h.years_experience}${isEn?'y experience':'年經驗'}`:''}{h.babies_cared_for_count?` · ${h.babies_cared_for_count}${isEn?' babies cared for':'名寶寶經驗'}`:''}</div>
          {h.languages?.length>0&&<div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>{h.languages.join(', ')}</div>}
          {h.bio&&<div style={{fontSize:'11.5px',color:C.text,lineHeight:1.5,marginBottom:'8px'}}>{h.bio}</div>}
          <Btn style={{width:'100%'}} onClick={()=>{setInquiringHelper(h);setInquiryMessage('')}}>{isEn?'Send inquiry':'發送查詢'}</Btn>
        </Card>
      ))}

      {inquiringHelper&&<div onClick={()=>setInquiringHelper(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:400,width:'100%'}}>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?`Inquire with ${inquiringHelper.display_name}`:`向${inquiringHelper.display_name}發送查詢`}</div>
          <div style={{fontSize:'11.5px',color:C.textMuted,marginBottom:'12px',lineHeight:1.5}}>{isEn?"Medsa passes this on and follows up - this doesn't book or pay anyone yet.":'Medsa會轉交此查詢並跟進 - 此操作並不涉及預訂或付款。'}</div>
          <textarea value={inquiryMessage} onChange={e=>setInquiryMessage(e.target.value)} placeholder={isEn?'Anything you want to mention (dates, questions)…':'想提及的事項(日期、問題等)…'} rows={3} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',fontFamily:'inherit',resize:'vertical',marginBottom:'12px'}}/>
          <div style={{display:'flex',gap:'8px'}}>
            <Btn style={{flex:1}} onClick={()=>setInquiringHelper(null)}>{isEn?'Cancel':'取消'}</Btn>
            <Btn variant="primary" style={{flex:1}} disabled={savingInquiry} onClick={submitConfinementInquiry}>{savingInquiry?(isEn?'Sending…':'傳送中…'):(isEn?'Send':'傳送')}</Btn>
          </div>
        </div>
      </div>}

      {myConfinementInquiries.length>0&&<div style={{marginTop:'10px'}}>
        <div style={{fontSize:'10px',color:C.textMuted,marginBottom:'6px',textTransform:'uppercase',letterSpacing:'0.5px'}}>{isEn?'Your inquiries':'您的查詢記錄'}</div>
        {myConfinementInquiries.map(inq=>(
          <div key={inq.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'7px 0',borderBottom:`0.5px solid ${C.border}`,fontSize:'12px'}}>
            <span style={{flex:1}}>{inq.confinement_helpers?.display_name||'—'}</span>
            <span style={{fontSize:'10px',padding:'3px 9px',borderRadius:'20px',fontWeight:600,background:inq.status==='confirmed'||inq.status==='completed'?C.greenLight:inq.status==='cancelled'?C.card:C.amberLight,color:inq.status==='confirmed'||inq.status==='completed'?C.green:inq.status==='cancelled'?C.textMuted:C.amber}}>{inq.status}</span>
          </div>
        ))}
      </div>}
      </>}
      </>}
    </div>
  )
}

// bc-04 - due-date "birth club" cohorts, scoped down from the original
// brief: a real discussion space grouped by predicted due-date month,
// since the existing Community tab (forum_products/forum_posts) is a
// product-review board keyed by product name, not a general discussion
// space, and doesn't fit this. ✅ The "verified badge for a participating
// lactation consultant or midwife" half is now built too - see
// medsa-admin's "Verified Pros" tab (VerifiedProsTab) for the admin-side
// grant/revoke workflow; posts/replies read the badge straight off the
// poster's own patients row. Posts show a stable,
// anonymous per-poster handle rather than the patient's real name, same
// "anonymously" framing as the product Community tab.
// Report reasons kept short and generic on purpose - this is a flag for a
// human to review, not a classifier input, so "why" only needs to be
// specific enough to triage, not exhaustive.
const COHORT_REPORT_REASONS = [
  { value:'harmful', en:'Harmful or abusive', zh:'有害或冒犯內容' },
  { value:'spam', en:'Spam or advertising', zh:'垃圾訊息或廣告' },
  { value:'other', en:'Other', zh:'其他' },
]
function BumpCohortScreen({ isEn, patient={} }) {
  const __theme = useContext(ThemeContext)
  const [cohortKey,setCohortKey]=useState(undefined) // undefined = loading, null = no due date on file
  const [posts,setPosts]=useState([])
  const [loading,setLoading]=useState(true)
  const [newPost,setNewPost]=useState('')
  const [saving,setSaving]=useState(false)
  const [openReplies,setOpenReplies]=useState({}) // postId -> replies array
  const [replyDrafts,setReplyDrafts]=useState({})
  // Reporting (bc-04 follow-up) - no moderation queue/admin review screen
  // exists for this yet, so this is deliberately self-moderating rather
  // than a report that silently goes nowhere: once 3 different people
  // report the same post/reply, it's hidden from the cohort for everyone,
  // not just the reporter. reportingTarget holds {kind:'post'|'reply',
  // postId, replyId} while the reason picker for one post/reply is open.
  const [reportingTarget,setReportingTarget]=useState(null)

  function pseudonym(patientId) {
    return (isEn?'Parent ·':'家長 ·') + (patientId||'').replace(/-/g,'').slice(-4).toUpperCase()
  }

  async function load(isInitial=false) {
    if (isInitial) setLoading(true)
    const { data: sub } = await supabase.from('bump_subscriptions').select('predicted_due_date').eq('patient_id',patient.id).is('graduated_at',null).order('created_at',{ascending:false}).limit(1).maybeSingle()
    const key = sub?.predicted_due_date ? sub.predicted_due_date.slice(0,7) : null
    setCohortKey(key)
    if (key) {
      const { data } = await supabase.from('bump_cohort_posts').select('*, patients(is_verified_perinatal_professional, verified_professional_title)').eq('cohort_key',key).is('hidden_at',null).order('created_at',{ascending:false}).limit(50)
      setPosts(data||[])
    }
    setLoading(false)
  }
  useEffect(() => { load(true) }, [patient?.id])

  async function addPost() {
    if (!newPost.trim() || !cohortKey) return
    setSaving(true)
    await supabase.from('bump_cohort_posts').insert({ cohort_key: cohortKey, patient_id: patient.id, body: newPost.trim() })
    setNewPost('')
    await load(); setSaving(false)
  }
  async function deletePost(id) { await supabase.from('bump_cohort_posts').delete().eq('id', id); load() }

  async function loadReplies(postId) {
    const { data } = await supabase.from('bump_cohort_replies').select('*, patients(is_verified_perinatal_professional, verified_professional_title)').eq('post_id',postId).is('hidden_at',null).order('created_at',{ascending:true})
    setOpenReplies(prev => ({ ...prev, [postId]: data||[] }))
  }
  async function toggleReplies(postId) {
    if (openReplies[postId]) { setOpenReplies(prev => { const next={...prev}; delete next[postId]; return next }) ; return }
    loadReplies(postId)
  }
  async function addReply(postId) {
    const text = (replyDrafts[postId]||'').trim()
    if (!text) return
    await supabase.from('bump_cohort_replies').insert({ post_id: postId, patient_id: patient.id, body: text })
    setReplyDrafts(prev => ({ ...prev, [postId]: '' }))
    loadReplies(postId)
  }
  async function deleteReply(postId, id) {
    await supabase.from('bump_cohort_replies').delete().eq('id', id)
    loadReplies(postId)
  }

  // Reports from 3 distinct people auto-hide the post/reply for everyone -
  // see reportingTarget's comment above for why. The unique index on
  // (post_id/reply_id, reporter_patient_id) stops one person inflating
  // their own report into the threshold, so a duplicate insert is expected
  // and just ignored rather than surfaced as an error.
  async function submitReport(reason) {
    const target = reportingTarget
    if (!target) return
    const row = target.kind==='post'
      ? { post_id: target.postId, reporter_patient_id: patient.id, reason }
      : { reply_id: target.replyId, reporter_patient_id: patient.id, reason }
    await supabase.from('bump_cohort_reports').insert(row)
    const { count } = target.kind==='post'
      ? await supabase.from('bump_cohort_reports').select('id',{count:'exact',head:true}).eq('post_id',target.postId)
      : await supabase.from('bump_cohort_reports').select('id',{count:'exact',head:true}).eq('reply_id',target.replyId)
    if ((count||0) >= 3) {
      if (target.kind==='post') await supabase.from('bump_cohort_posts').update({hidden_at:new Date().toISOString()}).eq('id',target.postId)
      else await supabase.from('bump_cohort_replies').update({hidden_at:new Date().toISOString()}).eq('id',target.replyId)
    }
    setReportingTarget(null)
    if (target.kind==='post') setPosts(prev => prev.filter(p=>p.id!==target.postId))
    else setOpenReplies(prev => ({ ...prev, [target.postId]: (prev[target.postId]||[]).filter(r=>r.id!==target.replyId) }))
  }

  if (loading) return <div style={{padding:'40px',textAlign:'center',fontSize:'12px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div>

  if (!cohortKey) return (
    <div style={{padding:'0 16px 24px'}}>
      <div style={{margin:'16px 0',padding:'14px 16px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'12px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:__theme.accent,marginBottom:'4px'}}>{isEn?'Birth club':'待產小組'}</div>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6}}>{isEn?"Set a predicted due date from Account Settings to join your birth-month cohort.":'請於帳戶設定中輸入預產期,以加入您的待產月份小組。'}</div>
      </div>
    </div>
  )

  const cohortLabel = new Date(cohortKey+'-01T00:00:00Z').toLocaleDateString(isEn?'en-HK':'zh-HK',{month:'long',year:'numeric',timeZone:'UTC'})

  return (
    <div style={{padding:'0 16px 24px'}}>
      <div style={{margin:'16px 0',padding:'14px 16px',background:__theme.accentXLight,border:`0.5px solid ${__theme.accentLight}`,borderRadius:'12px'}}>
        <div style={{fontSize:'13px',fontWeight:700,color:__theme.accent,marginBottom:'4px'}}>{isEn?`${cohortLabel} birth club`:`${cohortLabel}待產小組`}</div>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6}}>{isEn?'Everyone due the same month as you, posting anonymously - no real names shown.':'與您同月預產的其他家長,匿名發帖 - 不會顯示真實姓名。'}</div>
      </div>

      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <textarea value={newPost} onChange={e=>setNewPost(e.target.value)} rows={3} placeholder={isEn?"Ask a question or share something with your cohort…":'向您的小組提問或分享…'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'10px',resize:'none',fontFamily:'inherit'}}/>
        <Btn variant="primary" style={{width:'100%'}} disabled={saving||!newPost.trim()} onClick={addPost}>{isEn?'Post':'發帖'}</Btn>
      </Card>

      {posts.length===0&&<div style={{textAlign:'center',padding:'40px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No posts yet - be the first in your cohort.':'暫無發帖 - 成為小組第一位發帖者。'}</div>}
      {posts.map(p=>(
        <Card key={p.id} style={{padding:'14px 16px',marginBottom:'10px'}}>
          <div style={{display:'flex',alignItems:'center',gap:'8px',marginBottom:'6px'}}>
            <span style={{fontSize:'11px',fontWeight:700,color:__theme.accent}}>{pseudonym(p.patient_id)}</span>
            {p.patients?.is_verified_perinatal_professional&&<span style={{fontSize:'9px',fontWeight:700,padding:'2px 7px',borderRadius:'10px',background:C.greenLight,color:C.green}}>✓ {p.patients.verified_professional_title||(isEn?'Verified professional':'認證專業人員')}</span>}
            <span style={{fontSize:'10px',color:C.textMuted}}>{new Date(p.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</span>
            {p.patient_id===patient.id
              ? <span onClick={()=>deletePost(p.id)} style={{marginLeft:'auto',fontSize:'12px',color:C.textMuted,cursor:'pointer'}}>✕</span>
              : <span onClick={()=>setReportingTarget({kind:'post',postId:p.id})} style={{marginLeft:'auto',fontSize:'10.5px',color:C.textMuted,cursor:'pointer'}}>{isEn?'⚑ Report':'⚑ 舉報'}</span>}
          </div>
          <div style={{fontSize:'13px',color:C.text,lineHeight:1.5,whiteSpace:'pre-wrap'}}>{p.body}</div>
          {reportingTarget?.kind==='post'&&reportingTarget.postId===p.id&&<div style={{marginTop:'8px',padding:'10px',background:C.beige,borderRadius:'8px'}}>
            <div style={{fontSize:'11px',fontWeight:600,color:C.text,marginBottom:'6px'}}>{isEn?'Why are you reporting this post?':'您為何舉報此貼文?'}</div>
            {COHORT_REPORT_REASONS.map(r=>(
              <div key={r.value} onClick={()=>submitReport(r.value)} style={{fontSize:'12px',color:__theme.accent,padding:'5px 0',cursor:'pointer'}}>{isEn?r.en:r.zh}</div>
            ))}
            <div onClick={()=>setReportingTarget(null)} style={{fontSize:'11px',color:C.textMuted,marginTop:'4px',cursor:'pointer'}}>{isEn?'Cancel':'取消'}</div>
          </div>}
          <div onClick={()=>toggleReplies(p.id)} style={{fontSize:'11px',fontWeight:600,color:__theme.accent,marginTop:'8px',cursor:'pointer'}}>{openReplies[p.id]?(isEn?'Hide replies':'隱藏回覆'):(isEn?'Reply / view replies':'回覆／查看回覆')}</div>
          {openReplies[p.id]&&<div style={{marginTop:'8px',paddingTop:'8px',borderTop:`0.5px solid ${C.border}`}}>
            {openReplies[p.id].map(r=>(
              <div key={r.id} style={{marginBottom:'8px'}}>
                <div style={{display:'flex',alignItems:'center',gap:'8px'}}>
                  <span style={{fontSize:'10.5px',fontWeight:700,color:__theme.accent}}>{pseudonym(r.patient_id)}</span>
                  {r.patients?.is_verified_perinatal_professional&&<span style={{fontSize:'8.5px',fontWeight:700,padding:'2px 6px',borderRadius:'10px',background:C.greenLight,color:C.green}}>✓ {r.patients.verified_professional_title||(isEn?'Verified':'認證')}</span>}
                  <span style={{fontSize:'9.5px',color:C.textMuted}}>{new Date(r.created_at).toLocaleDateString('en-HK',{day:'numeric',month:'short'})}</span>
                  {r.patient_id===patient.id
                    ? <span onClick={()=>deleteReply(p.id,r.id)} style={{marginLeft:'auto',fontSize:'11px',color:C.textMuted,cursor:'pointer'}}>✕</span>
                    : <span onClick={()=>setReportingTarget({kind:'reply',postId:p.id,replyId:r.id})} style={{marginLeft:'auto',fontSize:'10px',color:C.textMuted,cursor:'pointer'}}>{isEn?'⚑ Report':'⚑ 舉報'}</span>}
                </div>
                <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.4,marginTop:'2px',whiteSpace:'pre-wrap'}}>{r.body}</div>
                {reportingTarget?.kind==='reply'&&reportingTarget.replyId===r.id&&<div style={{marginTop:'6px',padding:'8px',background:C.beige,borderRadius:'8px'}}>
                  <div style={{fontSize:'10.5px',fontWeight:600,color:C.text,marginBottom:'5px'}}>{isEn?'Why are you reporting this reply?':'您為何舉報此回覆?'}</div>
                  {COHORT_REPORT_REASONS.map(rr=>(
                    <div key={rr.value} onClick={()=>submitReport(rr.value)} style={{fontSize:'11.5px',color:__theme.accent,padding:'4px 0',cursor:'pointer'}}>{isEn?rr.en:rr.zh}</div>
                  ))}
                  <div onClick={()=>setReportingTarget(null)} style={{fontSize:'10.5px',color:C.textMuted,marginTop:'3px',cursor:'pointer'}}>{isEn?'Cancel':'取消'}</div>
                </div>}
              </div>
            ))}
            <div style={{display:'flex',gap:'6px',marginTop:'6px'}}>
              <input value={replyDrafts[p.id]||''} onChange={e=>setReplyDrafts(prev=>({...prev,[p.id]:e.target.value}))} placeholder={isEn?'Write a reply…':'輸入回覆…'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'7px 10px',fontSize:'12px'}}/>
              <Btn style={{flexShrink:0,padding:'7px 14px',fontSize:'12px'}} disabled={!(replyDrafts[p.id]||'').trim()} onClick={()=>addReply(p.id)}>{isEn?'Send':'傳送'}</Btn>
            </div>
          </div>}
        </Card>
      ))}
    </div>
  )
}

function PrescriptionsScreen({ isEn, medications=[], onNav, patient={}, onReload }) {
  const __theme = useContext(ThemeContext)
  const [drugInfoFor,setDrugInfoFor]=useState(null) // holds {name, effects, intake_info, precautions} | 'loading' | 'none'
  const [drugSearch,setDrugSearch]=useState('')
  const [drugSearchResults,setDrugSearchResults]=useState([])
  // Same permanently-read-only guard every other self-entry feature in
  // this app uses (KidsGrowthScreen, allergies, etc.) - an adult-transfer
  // profile over a year past 18 with no choice made can't add new data.
  const isReadOnly = !!patient.pending_deletion_at // Per your call: the 30-day grace window after flagging is gone - locking now happens at 19 (a full year past 18), which is already a long warning period on its own, so read-only applies the moment pending_deletion_at is set, no further wait.
  // Real request: let ANY patient log their own supplements/OTC stuff
  // they're taking, not just something gated behind a paid tier - there
  // was no self-entry here at all before, only clinic-prescribed rows.
  // Reuses the medications table (so the existing Calendar reminder/
  // alarm system just works for these too) with reported_by distinguishing
  // them, same pattern as self-reported allergies/family history elsewhere.
  const [suppForm,setSuppForm]=useState({ name:'', dosage:'', frequency:'' })
  const [savingSupp,setSavingSupp]=useState(false)
  async function addSupplement() {
    if (!suppForm.name.trim() || !patient?.id || isReadOnly) return
    setSavingSupp(true)
    await supabase.from('medications').insert({
      patient_id: patient.id, medication_name: suppForm.name.trim(), dosage: suppForm.dosage.trim()||null,
      frequency: suppForm.frequency.trim()||null, reported_by:'patient_reported', active:true,
    })
    setSuppForm({ name:'', dosage:'', frequency:'' })
    setSavingSupp(false)
    onReload?.()
  }
  async function deleteSupplement(id) {
    if (isReadOnly) return
    await supabase.from('medications').delete().eq('id', id)
    onReload?.()
  }
  // Clinic-prescribed rows aren't the patient's own data to hard-delete
  // (it's a real clinical record a doctor may still want to see) - this
  // just flips the same `active` flag isMedicationActive already checks,
  // so it drops out of "Active medications" the same way a course
  // finishing on its own end_date already does.
  async function markMedicationDone(id) {
    if (isReadOnly) return
    await supabase.from('medications').update({ active: false }).eq('id', id)
    onReload?.()
  }

  async function searchDrugRef(term) {
    if (!term.trim()) { setDrugSearchResults([]); return }
    const { data } = await supabase.from('drug_reference').select('*').ilike('drug_name', `%${term}%`).limit(10)
    setDrugSearchResults(data || [])
  }

  async function showDrugInfo(m) {
    setDrugInfoFor('loading')
    const { data } = await supabase.from('drug_reference').select('*')
      .eq('drug_name', m.medication_name).eq('medicine_type', m.medicine_type||'western').maybeSingle()
    setDrugInfoFor(data || 'none')
  }

  // Refills are no longer their own concept - a patient wanting more of a
  // medication just books a normal consultation, same as any other visit.
  // This replaces the old request/approve/deny flow (which charged a
  // standalone HK$150) with a direct hand-off to Find Care, where a real
  // appointment gets booked against the doctor's actual schedule.
  // Real bug found live-testing: this list never checked end_date/active,
  // so a medication kept showing as "Active" forever after its prescribed
  // course actually ended. isMedicationActive is the same check now used
  // in the Bump admission/handoff PDF exports, so "active medications"
  // means the same thing everywhere in the app.
  const liveMedications = medications.filter(isMedicationActive)
  const hasLiveMeds = liveMedications.length > 0
  return (
    <div style={{background:C.beige,flex:1}}>
      <SecLabel>{isEn?'Active medications & supplements':'目前藥物及保健品'}</SecLabel>
      {(hasLiveMeds ? liveMedications.map((m,idx)=>({
        raw:m,
        name:`${m.medication_name} ${m.dosage||''}`.trim(),
        dose:m.frequency||'As prescribed',
        dr:m.prescribed_by||'—',
        refills:`${m.institution||''} · ${m.start_date?'Since '+new Date(m.start_date).toLocaleDateString('en-HK',{month:'short',year:'numeric'}):''}`.trim().replace(/^·\s*/,''),
        icon:['◉','◈','◇','◎','▣'][idx%5],
        bg:[__theme.accentLight,C.brownLight,C.amberLight,C.blueLight,__theme.accentLight][idx%5],
      })) : []).map((rx,i)=>(
        <Card key={i}>
          <div style={{padding:'14px 16px',display:'flex',gap:'12px',alignItems:'flex-start'}}>
            <div style={{width:40,height:40,borderRadius:'12px',background:rx.bg,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'20px',color:__theme.accent,flexShrink:0}}>{rx.icon}</div>
            <div style={{flex:1}}>
              <div style={{display:'flex',alignItems:'center',gap:'6px'}}>
                <div style={{fontSize:'14px',fontWeight:500}}>{rx.name}</div>
                {rx.raw.reported_by==='patient_reported'&&<span style={{fontSize:'9px',padding:'1px 6px',borderRadius:'20px',background:'rgba(212,160,23,0.15)',color:C.amber,fontWeight:600,flexShrink:0}}>{isEn?'Self-reported':'自行申報'}</span>}
              </div>
              <div style={{fontSize:'12px',color:C.textSub,marginTop:'2px'}}>{rx.dose}</div>
              {rx.raw.reported_by!=='patient_reported'&&<div style={{fontSize:'11px',color:__theme.accent,marginTop:'4px'}}>{rx.dr}</div>}
              <div style={{fontSize:'11px',color:C.textMuted,marginTop:'2px'}}>{rx.refills}</div>
            </div>
          </div>
          <div style={{borderTop:`0.5px solid ${C.border}`,padding:'10px 16px',display:'flex',gap:'8px'}}>
            <Btn style={{flex:1,fontSize:'12px'}} onClick={()=>showDrugInfo(rx.raw)}>{isEn?'Drug info':'藥物資訊'}</Btn>
            {rx.raw.reported_by==='patient_reported'
              ? <Btn variant="danger" style={{flex:1,fontSize:'12px'}} disabled={isReadOnly} onClick={()=>deleteSupplement(rx.raw.id)}>{isEn?'Remove':'移除'}</Btn>
              : <Btn variant="primary" style={{flex:1,fontSize:'12px'}} onClick={()=>onNav?.('doctors')}>{isEn?'Book a consultation':'預約診症'}</Btn>}
          </div>
          {rx.raw.reported_by!=='patient_reported'&&(
            <div style={{borderTop:`0.5px solid ${C.border}`,padding:'8px 16px',textAlign:'center'}}>
              <span onClick={()=>!isReadOnly&&markMedicationDone(rx.raw.id)} style={{fontSize:'11px',color:isReadOnly?C.textMuted:C.red,cursor:isReadOnly?'default':'pointer'}}>{isEn?'Mark as finished / no longer taking':'標記為已完成／不再服用'}</span>
            </div>
          )}
        </Card>
      ))}
      {!hasLiveMeds&&<div style={{textAlign:'center',padding:'20px 20px',color:C.textMuted,fontSize:'13px'}}>{isEn?'No active medications or supplements on file.':'暫無目前藥物或保健品記錄。'}</div>}
      <Card style={{padding:'14px 16px',marginBottom:'16px'}}>
        <div style={{fontSize:'13px',fontWeight:600,marginBottom:'6px'}}>{isEn?'+ Add a supplement or medication':'+ 新增保健品或藥物'}</div>
        <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Track anything you're taking on your own - vitamins, supplements, over-the-counter medication - even if it wasn't prescribed here. Open to every patient, self-reported and labelled as such wherever it shows.":'記錄您自行服用的任何產品 - 維他命、保健品、非處方藥物 - 即使並非由此處方。所有患者均可使用,並會於所有顯示位置標示為自行申報。'}</div>
        <input value={suppForm.name} onChange={e=>setSuppForm({...suppForm,name:e.target.value})} placeholder={isEn?'Name (e.g. Vitamin D, Fish Oil)':'名稱（如維他命D、魚油）'} style={{width:'100%',boxSizing:'border-box',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px',marginBottom:'8px'}}/>
        <div style={{display:'flex',gap:'8px',marginBottom:'10px'}}>
          <input value={suppForm.dosage} onChange={e=>setSuppForm({...suppForm,dosage:e.target.value})} placeholder={isEn?'Dosage (optional)':'劑量（選填）'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
          <input value={suppForm.frequency} onChange={e=>setSuppForm({...suppForm,frequency:e.target.value})} placeholder={isEn?'Frequency (optional)':'頻率（選填）'} style={{flex:1,border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'8px 10px',fontSize:'13px'}}/>
        </div>
        <Btn variant="primary" style={{width:'100%'}} disabled={savingSupp||!suppForm.name.trim()||isReadOnly} onClick={addSupplement}>{savingSupp?(isEn?'Saving…':'儲存中…'):(isEn?'Add':'新增')}</Btn>
      </Card>
      <SecLabel>{isEn?'Drug reference':'藥物參考'}</SecLabel>
      <Card style={{padding:'14px 16px'}}>
        <div style={{position:'relative',display:'flex',alignItems:'center'}}>
          <span style={{position:'absolute',left:'10px',fontSize:'16px',color:__theme.accent}}>◎</span>
          <input value={drugSearch} onChange={e=>{setDrugSearch(e.target.value);searchDrugRef(e.target.value)}} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px 10px 34px',fontSize:'13px',background:C.beige,outline:'none'}} placeholder={isEn?'Search any drug name…':'搜尋任何藥物名稱…'}/>
        </div>
        <div style={{fontSize:'12px',color:C.textSub,marginTop:'10px'}}>{isEn?'Check dosage guidance, intake instructions, and precautions on file.':'查看已記錄的劑量指引、服用方法及注意事項。'}</div>
        {drugSearchResults.map(d=>(
          <div key={d.id} onClick={()=>setDrugInfoFor(d)} style={{padding:'8px 0',borderTop:`0.5px solid ${C.border}`,fontSize:'13px',cursor:'pointer'}}>{d.drug_name}</div>
        ))}
        {drugSearch&&drugSearchResults.length===0&&<div style={{fontSize:'12px',color:C.textMuted,marginTop:'8px'}}>{isEn?'No reference on file for this drug yet.':'此藥物暫無記錄。'}</div>}
      </Card>
      {drugInfoFor&&<div onClick={()=>setDrugInfoFor(null)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',width:'90%',maxWidth:360,padding:'20px'}}>
          {drugInfoFor==='loading'&&<div style={{textAlign:'center',fontSize:'13px',color:C.textMuted,padding:'20px'}}>{isEn?'Loading...':'載入中...'}</div>}
          {drugInfoFor==='none'&&<div style={{textAlign:'center',fontSize:'13px',color:C.textMuted,padding:'20px'}}>{isEn?'No reference on file for this drug yet.':'此藥物暫無記錄。'}</div>}
          {drugInfoFor&&typeof drugInfoFor==='object'&&<>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'12px'}}>{drugInfoFor.drug_name}</div>
            {drugInfoFor.effects&&<div style={{marginBottom:'10px'}}><div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,textTransform:'uppercase'}}>{isEn?'Effects':'作用'}</div><div style={{fontSize:'13px'}}>{drugInfoFor.effects}</div></div>}
            {drugInfoFor.intake_info&&<div style={{marginBottom:'10px'}}><div style={{fontSize:'11px',fontWeight:600,color:C.textMuted,textTransform:'uppercase'}}>{isEn?'How to take':'服用方法'}</div><div style={{fontSize:'13px'}}>{drugInfoFor.intake_info}</div></div>}
            {drugInfoFor.precautions&&<div><div style={{fontSize:'11px',fontWeight:600,color:C.red,textTransform:'uppercase'}}>{isEn?'Precautions':'注意事項'}</div><div style={{fontSize:'13px'}}>{drugInfoFor.precautions}</div></div>}
          </>}
          <Btn style={{width:'100%',marginTop:'16px'}} onClick={()=>setDrugInfoFor(null)}>{isEn?'Close':'關閉'}</Btn>
        </div>
      </div>}
    </div>
  )
}

function EditProfileScreen({ isEn, patient={}, onSaved, onSignOut, onViewBumpHealth }) {
  const __theme = useContext(ThemeContext)
  // Same pattern as every other screen swept this round - guards the
  // actual record-content writes here (contact, allergies, family
  // history), not the account-level actions (notification prefs, death
  // preference, close-account request) which stay reachable regardless.
  const isReadOnly = !!patient?.pending_deletion_at

  const [uploadingPhoto,setUploadingPhoto]=useState(false)
  async function handlePhotoUpload(file) {
    if (!file || !patient?.id || isReadOnly) return
    setUploadingPhoto(true)
    const path = `${patient.id}/${Date.now()}-${file.name}`
    const { error } = await supabase.storage.from('patient-profile-photos').upload(path, file)
    if (!error) {
      const { data } = supabase.storage.from('patient-profile-photos').getPublicUrl(path)
      await supabase.from('patients').update({ photo_url: data.publicUrl }).eq('id', patient.id)
      onSaved?.()
    }
    setUploadingPhoto(false)
  }
  async function handleRemovePhoto() {
    if (isReadOnly) return
    await supabase.from('patients').update({ photo_url: null }).eq('id', patient.id)
    onSaved?.()
  }

  // Real gap found live-testing: AdultTransferBanner's "Export keepsake
  // record" is the ONLY way to ever see a childhood growth/teeth/
  // immunisation history again, and it disappears the moment a transfer
  // or convert decision is made - permanently, since that banner's own
  // "show" condition goes false right then. The data itself is never
  // touched by either action, so it's never actually gone, just
  // unreachable. Shown here permanently instead, for ANY patient with
  // such history on file - not gated on current account_type/
  // dependent_relationship, since someone who transferred years ago is
  // exactly who'd want this.
  const [hasChildKeepsake,setHasChildKeepsake]=useState(false)
  const [exportingChildKeepsake,setExportingChildKeepsake]=useState(false)
  useEffect(() => {
    if (!patient?.id) return
    Promise.all([
      supabase.from('kids_growth_logs').select('id',{count:'exact',head:true}).eq('patient_id', patient.id),
      supabase.from('kids_teeth_log').select('id',{count:'exact',head:true}).eq('patient_id', patient.id),
      supabase.from('kids_immunization_checks').select('id',{count:'exact',head:true}).eq('patient_id', patient.id),
    ]).then(([g,t,i]) => setHasChildKeepsake((g.count||0)>0 || (t.count||0)>0 || (i.count||0)>0))
  }, [patient?.id])
  async function handleExportChildKeepsake() {
    setExportingChildKeepsake(true)
    await exportChildHealthKeepsakePdf(patient)
    setExportingChildKeepsake(false)
  }
  const [contact,setContact]=useState({
    name: patient.emergency_contact_name||'', rel: patient.emergency_contact_rel||'', phone: patient.emergency_contact_phone||'',
  })
  const [savingContact,setSavingContact]=useState(false)
  const [contactSaved,setContactSaved]=useState(false)

  // Defaults to on for email (matches every confirmation this app
  // already sends real email for elsewhere - forgot-password OTP,
  // sponsor submissions). SMS has no provider connected yet (would
  // need Twilio or similar) so it stays off and disabled rather than
  // offering a toggle that can't actually do anything.
  const [notifyEmail,setNotifyEmail]=useState(patient.notify_email !== false)
  const [savingNotify,setSavingNotify]=useState(false)
  async function handleToggleNotifyEmail() {
    const next = !notifyEmail
    setNotifyEmail(next)
    setSavingNotify(true)
    await supabase.from('patients').update({ notify_email: next }).eq('id', patient.id)
    setSavingNotify(false)
    onSaved?.()
  }

  // Real request: "in case someone died, which happens" - a standing
  // instruction left on file now, not something that fires on its own
  // (Medsa has no way to detect a death). A family member/executor still
  // has to contact Medsa with proof for this to actually be carried out -
  // this just removes the ambiguity of what the patient would have
  // wanted, instead of leaving it to be guessed at the worst possible
  // time. Unset by default - no preference is its own valid state, not
  // defaulted to either option.
  const [deathPref,setDeathPref]=useState(patient.death_preference||null)
  const [savingDeathPref,setSavingDeathPref]=useState(false)
  async function handleSetDeathPref(pref) {
    const next = deathPref===pref ? null : pref
    setDeathPref(next)
    setSavingDeathPref(true)
    await supabase.from('patients').update({ death_preference: next }).eq('id', patient.id)
    setSavingDeathPref(false)
    onSaved?.()
  }

  // Real request, separate from the "if I die" preference above - a
  // LIVING patient closing their own account right now, for any reason.
  // This only ever files a request (account_action_requests) - it does
  // NOT delete or archive anything itself. Medsa staff review the reason
  // and actually carry it out manually; "so we have the data and we can
  // still process it" was the explicit point of capturing a reason here,
  // not auto-executing something this irreversible unattended.
  const CLOSE_ACCOUNT_REASONS = [
    ['switching', { en:'Switching to another app/provider', zh:'轉用其他應用程式/服務提供者' }],
    ['privacy', { en:'Privacy concerns', zh:'私隱疑慮' }],
    ['not_needed', { en:'No longer need the service', zh:'不再需要此服務' }],
    ['too_complicated', { en:'Too complicated to use', zh:'使用過於複雜' }],
    ['other', { en:'Other', zh:'其他' }],
  ]
  const [closeAccountOpen,setCloseAccountOpen]=useState(false)
  const [closeAccountType,setCloseAccountType]=useState('delete') // delete | readonly_pdf
  const [closeAccountReason,setCloseAccountReason]=useState(null)
  const [closeAccountOther,setCloseAccountOther]=useState('')
  const [closeAccountHkid,setCloseAccountHkid]=useState('')
  const [closeAccountSaving,setCloseAccountSaving]=useState(false)
  const [closeAccountDone,setCloseAccountDone]=useState(false)
  const closeAccountConfirmValue = (patient.hkid||'').trim()
  async function submitCloseAccountRequest() {
    setCloseAccountSaving(true)
    await supabase.from('account_action_requests').insert({
      patient_id: patient.id, request_type: closeAccountType,
      reason: closeAccountReason, reason_other: closeAccountReason==='other' ? closeAccountOther.trim() : null,
    })
    setCloseAccountSaving(false)
    setCloseAccountDone(true)
  }

  // Default on for everyone (patients table default), one standing
  // setting instead of a checkbox re-asked on every single plan
  // declaration - PlanDetailFlow.jsx and the "Find me a plan" flow both
  // now read this instead of showing their own consent checkbox. Off
  // never hides any plan from a patient - it only stops the matching
  // engine from folding their on-platform visit history into the
  // suitability check, so matching falls back to declared answers alone.
  const [historyMatchingEnabled,setHistoryMatchingEnabled]=useState(patient.history_matching_enabled !== false)
  const [savingHistoryMatching,setSavingHistoryMatching]=useState(false)
  async function handleToggleHistoryMatching() {
    const next = !historyMatchingEnabled
    setHistoryMatchingEnabled(next)
    setSavingHistoryMatching(true)
    await supabase.from('patients').update({ history_matching_enabled: next }).eq('id', patient.id)
    setSavingHistoryMatching(false)
    onSaved?.()
  }

  const [myAllergies,setMyAllergies]=useState([])
  const [loadingAllergies,setLoadingAllergies]=useState(true)
  const [newAllergen,setNewAllergen]=useState('')
  const [newSeverity,setNewSeverity]=useState('')
  const [savingAllergy,setSavingAllergy]=useState(false)

  async function loadMyAllergies() {
    if (!patient.id) return
    setLoadingAllergies(true)
    const { data } = await supabase.from('allergies').select('*').eq('patient_id', patient.id)
    setMyAllergies(data||[])
    setLoadingAllergies(false)
  }
  useEffect(() => { loadMyAllergies() }, [patient.id])

  // Display-tiering, per your call: resolved and mild/non-critical
  // conditions (the "had flu once" kind) shouldn't dominate this list
  // next to something active and serious - tucked behind an explicit
  // expand instead, with a note that they're not gone, just out of the
  // way (same principle the retention-period idea was going for, without
  // the irreversible part). Anything active AND moderate/severe/critical
  // stays visible by default. Deletion is real (actually removes the
  // row) - conditions have no reported_by/source column the way
  // allergies do, so unlike allergies this offers Remove on every entry,
  // not just self-reported ones.
  const [myConditions,setMyConditions]=useState([])
  const [loadingConditions,setLoadingConditions]=useState(true)
  const [conditionSearch,setConditionSearch]=useState('')
  const [showTuckedConditions,setShowTuckedConditions]=useState(false)
  async function loadMyConditions() {
    if (!patient.id) return
    setLoadingConditions(true)
    const { data } = await supabase.from('conditions').select('*').eq('patient_id', patient.id).order('diagnosed_year',{ascending:false})
    setMyConditions(data||[])
    setLoadingConditions(false)
  }
  useEffect(() => { loadMyConditions() }, [patient.id])
  async function handleRemoveCondition(id) {
    if (isReadOnly) return
    await supabase.from('conditions').delete().eq('id', id)
    loadMyConditions()
    onSaved?.()
  }
  const isTuckedCondition = c => c.active===false || (c.severity==='mild' && !c.is_critical)
  const conditionSearchMatch = conditionSearch.trim().toLowerCase()
  const visibleConditions = conditionSearchMatch
    ? myConditions.filter(c=>(c.condition_name||'').toLowerCase().includes(conditionSearchMatch))
    : myConditions.filter(c=>!isTuckedCondition(c))
  const tuckedConditions = myConditions.filter(isTuckedCondition)

  async function handleSaveContact() {
    if (isReadOnly) return
    setSavingContact(true)
    await supabase.from('patients').update({
      emergency_contact_name: contact.name||null,
      emergency_contact_rel: contact.rel||null,
      emergency_contact_phone: contact.phone||null,
    }).eq('id', patient.id)
    setSavingContact(false)
    setContactSaved(true)
    onSaved?.()
  }

  async function handleAddAllergy() {
    if (!newAllergen.trim() || isReadOnly) return
    setSavingAllergy(true)
    await supabase.from('allergies').insert({
      patient_id: patient.id, allergen: newAllergen, severity: newSeverity||null,
      reported_by: 'patient_reported',
    })
    setNewAllergen(''); setNewSeverity('')
    setSavingAllergy(false)
    loadMyAllergies()
    onSaved?.()
  }

  async function handleRemoveAllergy(id) {
    if (isReadOnly) return
    await supabase.from('allergies').delete().eq('id', id)
    loadMyAllergies()
    onSaved?.()
  }

  // Import from a document - per your call, this records straight to
  // the digital record, no review/approve step. Still only ever the
  // allergens the document actually states as positive/confirmed (the
  // API already filters out negative/untested ones) - reported_by:
  // 'document_scan' keeps it distinguishable from hand-typed entries
  // and from real clinical confirmation everywhere it's shown (My
  // allergies, the emergency card, the public /emergency page), and the
  // patient can still remove anything that was misread.
  const [allergyImportBusy,setAllergyImportBusy]=useState(false)
  const [allergyImportError,setAllergyImportError]=useState(null)
  const [allergyImportAdded,setAllergyImportAdded]=useState(null)

  async function handleAllergyImportFile(file) {
    if (!file || isReadOnly) return
    setAllergyImportBusy(true); setAllergyImportError(null); setAllergyImportAdded(null)
    try {
      const fileBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result.split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      const res = await fetch('/api/patient/extract_allergies', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ fileBase64, mediaType: file.type }),
      })
      const data = await res.json()
      if (!res.ok) { setAllergyImportError(data.error || (isEn?'Could not read this document.':'無法讀取此文件。')); setAllergyImportBusy(false); return }
      if (!data.allergies || data.allergies.length === 0) {
        setAllergyImportError(data.issue || (isEn?'No confirmed allergens found on this document.':'此文件未發現已確認的過敏原。'))
        setAllergyImportBusy(false); return
      }
      await supabase.from('allergies').insert(data.allergies.map(a => ({
        patient_id: patient.id, allergen: a.allergen, severity: a.severity||null,
        reported_by: 'document_scan',
      })))
      setAllergyImportAdded(data.allergies.map(a=>a.allergen))
      loadMyAllergies()
      onSaved?.()
    } catch {
      setAllergyImportError(isEn?'Could not reach the server - try again.':'無法連接伺服器,請重試。')
    }
    setAllergyImportBusy(false)
  }

  // Family history - your request: so emergency/clinic staff have a real
  // factor to weigh against presenting symptoms (e.g. a parent's early
  // heart disease matters a lot if this patient shows up with chest
  // pain), not something that exists anywhere today. Same self-reported
  // framing and table shape as My allergies above - patient's own words,
  // never a clinical judgment on our end.
  const [familyHistory,setFamilyHistory]=useState([])
  const [loadingFamilyHistory,setLoadingFamilyHistory]=useState(true)
  const [newFhRelationship,setNewFhRelationship]=useState('')
  const [newFhCondition,setNewFhCondition]=useState('')
  const [newFhNotes,setNewFhNotes]=useState('')
  const [savingFh,setSavingFh]=useState(false)

  async function loadFamilyHistory() {
    if (!patient.id) return
    setLoadingFamilyHistory(true)
    const { data } = await supabase.from('family_history').select('*').eq('patient_id', patient.id).order('created_at',{ascending:false})
    setFamilyHistory(data||[])
    setLoadingFamilyHistory(false)
  }
  useEffect(() => { loadFamilyHistory() }, [patient.id])

  async function handleAddFamilyHistory() {
    if (!newFhRelationship.trim() || !newFhCondition.trim() || isReadOnly) return
    setSavingFh(true)
    await supabase.from('family_history').insert({
      patient_id: patient.id, relationship: newFhRelationship.trim(), condition_name: newFhCondition.trim(), notes: newFhNotes.trim()||null,
    })
    setNewFhRelationship(''); setNewFhCondition(''); setNewFhNotes('')
    setSavingFh(false)
    loadFamilyHistory()
    onSaved?.()
  }
  async function handleRemoveFamilyHistory(id) {
    if (isReadOnly) return
    await supabase.from('family_history').delete().eq('id', id)
    loadFamilyHistory()
    onSaved?.()
  }

  return (
    <div style={{background:C.beige,flex:1,padding:'0 16px 24px'}}>
      <SecLabel>{isEn?'Profile photo':'個人照片'}</SecLabel>
      <Card style={{padding:'16px',marginBottom:'20px',display:'flex',alignItems:'center',gap:'14px'}}>
        {patient.photo_url
          ? <img src={patient.photo_url} alt="" style={{width:56,height:56,borderRadius:'50%',objectFit:'cover',flexShrink:0}}/>
          : <div style={{width:56,height:56,borderRadius:'50%',background:__theme.accentLight,color:__theme.accent,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:'20px',flexShrink:0}}>{(patient.preferred_name||patient.full_name||'?')[0]}</div>}
        <div style={{flex:1,display:'flex',gap:'8px',flexWrap:'wrap'}}>
          <label style={{fontSize:'12px',fontWeight:600,color:__theme.accent,border:`0.5px solid ${__theme.accent}`,borderRadius:'8px',padding:'8px 12px',cursor:isReadOnly?'default':'pointer',opacity:isReadOnly||uploadingPhoto?0.5:1}}>
            {uploadingPhoto?(isEn?'Uploading…':'上傳中…'):patient.photo_url?(isEn?'Change photo':'更改照片'):(isEn?'Add photo':'新增照片')}
            <input type="file" accept="image/*" disabled={isReadOnly||uploadingPhoto} onChange={e=>e.target.files?.[0]&&handlePhotoUpload(e.target.files[0])} style={{display:'none'}}/>
          </label>
          {patient.photo_url&&<Btn disabled={isReadOnly} onClick={handleRemovePhoto} style={{fontSize:'12px',padding:'8px 12px'}}>{isEn?'Remove':'移除'}</Btn>}
        </div>
      </Card>
      {hasChildKeepsake&&<>
        <SecLabel>{isEn?'Childhood health record':'兒童健康記錄'}</SecLabel>
        <Card style={{padding:'16px',marginBottom:'20px'}}>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Growth, teeth and immunisation history from when this was a Kids profile - still on file, and permanently reachable here regardless of a transfer/conversion decision since.":'此檔案曾為兒童檔案時的生長、牙齒及疫苗記錄 - 資料仍存檔,並且不論日後轉移或轉換,均可於此永久查閱。'}</div>
          <Btn style={{width:'100%'}} disabled={exportingChildKeepsake} onClick={handleExportChildKeepsake}>{exportingChildKeepsake?(isEn?'Exporting…':'匯出中…'):(isEn?'📖 Download childhood health record':'📖 下載兒童健康記錄')}</Btn>
        </Card>
      </>}
      <SecLabel>{isEn?'Emergency contact':'緊急聯絡人'}</SecLabel>
      <Card style={{padding:'16px',marginBottom:'20px'}}>
        <input value={contact.name} onChange={e=>{setContact({...contact,name:e.target.value});setContactSaved(false)}} placeholder={isEn?'Name':'姓名'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
        <input value={contact.rel} onChange={e=>{setContact({...contact,rel:e.target.value});setContactSaved(false)}} placeholder={isEn?'Relationship (e.g. Mother)':'關係（例如：母親）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
        <input value={contact.phone} onChange={e=>{setContact({...contact,phone:e.target.value});setContactSaved(false)}} placeholder={isEn?'Phone number':'電話號碼'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'12px',boxSizing:'border-box'}}/>
        <Btn variant="primary" style={{width:'100%'}} onClick={handleSaveContact} disabled={savingContact}>{savingContact?'Saving…':contactSaved?'✓ Saved':(isEn?'Save':'儲存')}</Btn>
      </Card>

      <SecLabel>{isEn?'Notifications':'通知'}</SecLabel>
      <Card style={{padding:'16px',marginBottom:'20px'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:'12px'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:500}}>{isEn?'Email confirmations':'電郵確認'}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{isEn?'Booking confirmations and updates sent to your email':'預約確認及更新將發送至您的電郵'}</div>
          </div>
          <Toggle checked={notifyEmail} onChange={handleToggleNotifyEmail} disabled={savingNotify}/>
        </div>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center',opacity:0.5}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:500}}>{isEn?'Text (SMS) confirmations':'短訊確認'}</div>
            <div style={{fontSize:'11px',color:C.textSub}}>{isEn?'Not connected yet - coming once Medsa has an SMS provider':'尚未連接 - Medsa 接入短訊服務後開放'}</div>
          </div>
          <Toggle checked={false} onChange={()=>{}} disabled/>
        </div>
      </Card>

      <SecLabel>{isEn?'Plan matching':'方案配對'}</SecLabel>
      <Card style={{padding:'16px',marginBottom:'20px'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:500}}>{isEn?'Use my visit history to help match plans':'使用我的就診記錄協助配對方案'}</div>
            <div style={{fontSize:'11px',color:C.textSub,lineHeight:1.5}}>{isEn?"On by default. When on, your own on-platform visit history is folded into checking which plans suit you - it can only ever flag something for an underwriter to double check, never auto-decline you on its own. Off, matching uses only what you declare yourself. Either way, no insurer or agent ever sees your raw visit history - only the verdict it produces.":'預設開啟。開啟時，您在平台上的就診記錄會用於核對哪些方案適合您 - 最多只會標記予核保員再次核實，絕不會據此自動拒保。關閉後，配對只會根據您自行申報的內容。無論開關，保險公司或代理均不會看到您的原始就診記錄 - 只會看到配對結果。'}</div>
          </div>
          <Toggle checked={historyMatchingEnabled} onChange={handleToggleHistoryMatching} disabled={savingHistoryMatching}/>
        </div>
      </Card>

      <MedsaBumpSection isEn={isEn} patient={patient} onViewBumpHealth={onViewBumpHealth}/>

      <SecLabel>{isEn?'My allergies':'我的過敏'}</SecLabel>
      <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'12px',fontSize:'11px',color:C.amber,lineHeight:1.5}}>
        {isEn?"Allergies you add here are self-reported by you, not confirmed by a clinician - they're clearly labelled as such wherever shown, including on your emergency card.":'您在此新增的過敏為自行申報，並非由醫護人員確認 - 於所有顯示位置（包括緊急卡）均會清楚標示。'}
      </div>
      {loadingAllergies&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'10px'}}>{isEn?'Loading…':'載入中…'}</div>}

      <Card style={{padding:'14px',marginBottom:'12px'}}>
        <div style={{fontSize:'12.5px',fontWeight:500,marginBottom:'6px'}}>{isEn?'Import from a document':'從文件匯入'}</div>
        <div style={{fontSize:'11px',color:C.textSub,marginBottom:'10px',lineHeight:1.5}}>{isEn?"Upload a photo of an allergy test result or clinic letter - confirmed allergens found on it are recorded straight to your record.":'上傳過敏測試報告或診所信件的照片 - 文件上已確認的過敏原將直接記錄到您的記錄中。'}</div>
        <input type="file" accept="image/*" disabled={allergyImportBusy} onChange={e=>handleAllergyImportFile(e.target.files?.[0]||null)} style={{width:'100%',fontSize:'12px'}}/>
        {allergyImportBusy&&<div style={{fontSize:'11.5px',color:C.textMuted,marginTop:'8px'}}>{isEn?'Reading document…':'正在讀取文件…'}</div>}
        {allergyImportError&&<div style={{fontSize:'11.5px',color:C.red,marginTop:'8px'}}>{allergyImportError}</div>}
        {allergyImportAdded&&<div style={{fontSize:'11.5px',color:__theme.accent,marginTop:'8px'}}>{isEn?`Added: ${allergyImportAdded.join(', ')}`:`已新增：${allergyImportAdded.join('、')}`}</div>}
      </Card>

      {!loadingAllergies&&myAllergies.map(a=>(
        <Card key={a.id} style={{padding:'10px 14px',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:600}}>{a.allergen}{a.severity?` — ${a.severity}`:''}</div>
            <span style={{fontSize:'10px',padding:'1px 7px',borderRadius:'20px',background:a.reported_by==='patient_reported'||a.reported_by==='document_scan'?C.amberLight:__theme.accentLight,color:a.reported_by==='patient_reported'||a.reported_by==='document_scan'?C.amber:__theme.accent,fontWeight:600}}>
              {a.reported_by==='patient_reported'?(isEn?'Self-reported':'自行申報'):a.reported_by==='document_scan'?(isEn?'From a document':'來自文件'):(isEn?'Clinically confirmed':'臨床確認')}
            </span>
          </div>
          {(a.reported_by==='patient_reported'||a.reported_by==='document_scan')&&<span onClick={()=>handleRemoveAllergy(a.id)} style={{fontSize:'12px',color:C.red,cursor:'pointer'}}>{isEn?'Remove':'移除'}</span>}
        </Card>
      ))}
      <Card style={{padding:'14px',marginTop:'10px'}}>
        <input value={newAllergen} onChange={e=>setNewAllergen(e.target.value)} placeholder={isEn?'Allergen (e.g. Penicillin)':'過敏原（例如：青黴素）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
        <input value={newSeverity} onChange={e=>setNewSeverity(e.target.value)} placeholder={isEn?'Severity (optional, e.g. Severe)':'嚴重程度（選填，例如：嚴重）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}/>
        <Btn variant="primary" style={{width:'100%'}} onClick={handleAddAllergy} disabled={savingAllergy||!newAllergen.trim()}>{savingAllergy?'Adding…':(isEn?'+ Add allergy':'+ 新增過敏')}</Btn>
      </Card>

      <SecLabel>{isEn?'Conditions':'病況'}</SecLabel>
      {loadingConditions&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'10px'}}>{isEn?'Loading…':'載入中…'}</div>}
      {!loadingConditions&&myConditions.length===0&&<div style={{fontSize:'12px',color:C.textMuted,padding:'4px 0 12px'}}>{isEn?'Nothing on file yet.':'暫無記錄。'}</div>}
      {!loadingConditions&&myConditions.length>0&&<>
        <input value={conditionSearch} onChange={e=>setConditionSearch(e.target.value)} placeholder={isEn?'Search conditions':'搜尋病況'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}/>
        {visibleConditions.map(c=>(
          <Card key={c.id} style={{padding:'10px 14px',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div>
              <div style={{fontSize:'13px',fontWeight:600}}>{c.condition_name}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>{[c.diagnosed_year,c.severity,c.active?(isEn?'active':'現患'):(isEn?'resolved':'已康復')].filter(Boolean).join(' · ')}</div>
            </div>
            <span onClick={()=>handleRemoveCondition(c.id)} style={{fontSize:'12px',color:C.red,cursor:'pointer'}}>{isEn?'Remove':'移除'}</span>
          </Card>
        ))}
        {!conditionSearchMatch&&tuckedConditions.length>0&&(showTuckedConditions ? tuckedConditions.map(c=>(
          <Card key={c.id} style={{padding:'10px 14px',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'center'}}>
            <div>
              <div style={{fontSize:'13px',fontWeight:600}}>{c.condition_name}</div>
              <div style={{fontSize:'11px',color:C.textMuted}}>{[c.diagnosed_year,c.severity,c.active?(isEn?'active':'現患'):(isEn?'resolved':'已康復')].filter(Boolean).join(' · ')}</div>
            </div>
            <span onClick={()=>handleRemoveCondition(c.id)} style={{fontSize:'12px',color:C.red,cursor:'pointer'}}>{isEn?'Remove':'移除'}</span>
          </Card>
        )) : (
          <div onClick={()=>setShowTuckedConditions(true)} style={{fontSize:'11.5px',color:C.textMuted,padding:'8px 2px',cursor:'pointer',lineHeight:1.5}}>
            {isEn?`${tuckedConditions.length} resolved or minor condition${tuckedConditions.length===1?'':'s'} tucked away, not deleted - tap here to show them, or search above to find one by name.`:`${tuckedConditions.length}項已康復或輕微病況已收合，並未刪除 - 點擊顯示，或於上方搜尋名稱。`}
          </div>
        ))}
      </>}

      <SecLabel>{isEn?'Family medical history':'家族病史'}</SecLabel>
      <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'10px 14px',marginBottom:'12px',fontSize:'11px',color:C.amber,lineHeight:1.5}}>
        {isEn?"Self-reported, same as allergies above - not confirmed by a clinician. Helps emergency or clinic staff weigh risk factors (e.g. a parent's early heart disease) alongside your own symptoms, not a diagnosis.":'自行申報，與上方過敏相同 - 並非由醫護人員確認。有助急症或診所人員在評估您的症狀時考慮風險因素（例如父母早年患有心臟病），並非診斷。'}
      </div>
      {loadingFamilyHistory&&<div style={{textAlign:'center',fontSize:'12px',color:C.textMuted,padding:'10px'}}>{isEn?'Loading…':'載入中…'}</div>}
      {!loadingFamilyHistory&&familyHistory.length===0&&<div style={{fontSize:'12px',color:C.textMuted,textAlign:'center',padding:'8px 0'}}>{isEn?'Nothing on file yet.':'暫無記錄。'}</div>}
      {!loadingFamilyHistory&&familyHistory.map(fh=>(
        <Card key={fh.id} style={{padding:'10px 14px',marginBottom:'6px',display:'flex',justifyContent:'space-between',alignItems:'flex-start'}}>
          <div>
            <div style={{fontSize:'13px',fontWeight:600}}>{fh.relationship} - {fh.condition_name}</div>
            {fh.notes&&<div style={{fontSize:'11.5px',color:C.textSub,marginTop:'2px'}}>{fh.notes}</div>}
          </div>
          <span onClick={()=>handleRemoveFamilyHistory(fh.id)} style={{fontSize:'12px',color:C.red,cursor:'pointer',flexShrink:0,marginLeft:'10px'}}>{isEn?'Remove':'移除'}</span>
        </Card>
      ))}
      <Card style={{padding:'14px',marginTop:'10px'}}>
        <input value={newFhRelationship} onChange={e=>setNewFhRelationship(e.target.value)} placeholder={isEn?'Relationship (e.g. Mother, Father, Sibling)':'關係（例如：母親、父親、兄弟姊妹）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
        <input value={newFhCondition} onChange={e=>setNewFhCondition(e.target.value)} placeholder={isEn?'Condition (e.g. Heart disease, Diabetes)':'病況（例如：心臟病、糖尿病）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'8px',boxSizing:'border-box'}}/>
        <input value={newFhNotes} onChange={e=>setNewFhNotes(e.target.value)} placeholder={isEn?'Notes (optional, e.g. age of onset)':'備註（選填，例如：發病年齡）'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'10px',boxSizing:'border-box'}}/>
        <Btn variant="primary" style={{width:'100%'}} onClick={handleAddFamilyHistory} disabled={savingFh||!newFhRelationship.trim()||!newFhCondition.trim()}>{savingFh?'Adding…':(isEn?'+ Add family history':'+ 新增家族病史')}</Btn>
      </Card>

      <SecLabel>{isEn?'If something happens to me':'萬一我發生不測'}</SecLabel>
      <div style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'12px'}}>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6,marginBottom:'12px'}}>{isEn?"Tell Medsa what you'd want done with your profile if you pass away, so it's on file rather than guessed at a hard time. This only sets your preference - it doesn't happen automatically. A family member or executor would still need to contact Medsa directly with proof (e.g. a death certificate) for either option to actually be carried out.":'請告訴Medsa,萬一您不幸離世,您希望如何處理您的個人檔案,以便有記錄可循,而非在艱難時刻才作猜測。這僅是設定您的意願 - 並不會自動執行。家人或遺囑執行人仍需直接聯絡Medsa並提供證明(例如死亡證明書),方可執行任何一個選項。'}</div>
        {[['delete',isEn?'Delete my profile entirely':'完全刪除我的檔案'],['readonly_archive',isEn?'Keep a permanent read-only record':'保留永久唯讀記錄']].map(([k,l])=>(
          <div key={k} onClick={()=>handleSetDeathPref(k)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px',borderRadius:'8px',cursor:'pointer',background:deathPref===k?__theme.accentLight:C.beige,marginBottom:'8px'}}>
            <div style={{width:'16px',height:'16px',borderRadius:'50%',border:`2px solid ${deathPref===k?__theme.accent:C.border}`,background:deathPref===k?__theme.accent:'transparent',flexShrink:0}}/>
            <span style={{fontSize:'13px',fontWeight:deathPref===k?600:400}}>{l}</span>
          </div>
        ))}
        {deathPref&&<div style={{fontSize:'11px',color:C.textMuted,marginTop:'4px'}}>{isEn?'Tap your selection again to clear it.':'再次點擊您的選擇以清除。'}{savingDeathPref?(isEn?' Saving…':' 儲存中…'):''}</div>}
      </div>

      <SecLabel>{isEn?'Close my account':'關閉我的帳戶'}</SecLabel>
      <div style={{background:C.card,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'14px',marginBottom:'12px'}}>
        <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6,marginBottom:'12px'}}>{isEn?"Not because of a death - if you'd simply rather stop using Medsa. This files a request for Medsa to review, it doesn't happen instantly.":'並非因為離世 - 若您只是想停止使用Medsa。這會提交一項請求供Medsa審核,並非即時生效。'}</div>
        <Btn style={{color:C.red,borderColor:C.red,width:'100%'}} onClick={()=>setCloseAccountOpen(true)}>{isEn?'Request to delete or archive my account':'要求刪除或封存我的帳戶'}</Btn>
      </div>

      {closeAccountOpen&&<div onClick={()=>{setCloseAccountOpen(false);setCloseAccountDone(false)}} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
        <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'14px',padding:'20px',maxWidth:400,width:'100%',maxHeight:'85vh',overflowY:'auto'}}>
          {closeAccountDone ? <>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>{isEn?'Request sent':'請求已送出'}</div>
            <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'16px',lineHeight:1.5}}>{isEn?"Medsa will review this and follow up - nothing on your account has changed yet.":'Medsa將審核此請求並跟進 - 您的帳戶目前尚未有任何變動。'}</div>
            <Btn variant="primary" style={{width:'100%'}} onClick={()=>{setCloseAccountOpen(false);setCloseAccountDone(false);setCloseAccountReason(null);setCloseAccountOther('');setCloseAccountHkid('')}}>{isEn?'Done':'完成'}</Btn>
          </> : <>
            <div style={{fontSize:'15px',fontWeight:700,marginBottom:'12px'}}>{isEn?'Request to delete or archive my account':'要求刪除或封存我的帳戶'}</div>
            <div style={{fontSize:'11px',color:C.textSub,marginBottom:'6px'}}>{isEn?'What would you like?':'您希望如何處理?'}</div>
            {[['delete',isEn?'Delete my account entirely':'完全刪除我的帳戶'],['readonly_pdf',isEn?'Turn it into a permanent read-only PDF':'轉為永久唯讀PDF']].map(([k,l])=>(
              <div key={k} onClick={()=>setCloseAccountType(k)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'9px',borderRadius:'8px',cursor:'pointer',background:closeAccountType===k?__theme.accentLight:C.beige,marginBottom:'6px'}}>
                <div style={{width:'14px',height:'14px',borderRadius:'50%',border:`2px solid ${closeAccountType===k?__theme.accent:C.border}`,background:closeAccountType===k?__theme.accent:'transparent',flexShrink:0}}/>
                <span style={{fontSize:'12.5px'}}>{l}</span>
              </div>
            ))}
            <div style={{fontSize:'11px',color:C.textSub,margin:'12px 0 6px'}}>{isEn?'Why? (helps us process this correctly)':'原因?(有助我們正確處理此請求)'}</div>
            {CLOSE_ACCOUNT_REASONS.map(([k,l])=>(
              <div key={k} onClick={()=>setCloseAccountReason(k)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'9px',borderRadius:'8px',cursor:'pointer',background:closeAccountReason===k?__theme.accentLight:C.beige,marginBottom:'6px'}}>
                <div style={{width:'14px',height:'14px',borderRadius:'50%',border:`2px solid ${closeAccountReason===k?__theme.accent:C.border}`,background:closeAccountReason===k?__theme.accent:'transparent',flexShrink:0}}/>
                <span style={{fontSize:'12.5px'}}>{isEn?l.en:l.zh}</span>
              </div>
            ))}
            {closeAccountReason==='other'&&<textarea value={closeAccountOther} onChange={e=>setCloseAccountOther(e.target.value)} rows={2} placeholder={isEn?'Tell us more (optional)':'請詳述(選填)'} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'9px 12px',fontSize:'13px',marginTop:'4px',marginBottom:'4px',boxSizing:'border-box',fontFamily:'inherit',resize:'vertical'}}/>}
            <div style={{fontSize:'11px',color:C.textSub,margin:'12px 0 6px',lineHeight:1.5}}>{isEn?`Type your HKID${closeAccountConfirmValue?'':' - none on file, so type your full name instead'} to confirm:`:`輸入您的身份證號碼${closeAccountConfirmValue?'':'(檔案中沒有記錄,請輸入全名代替)'}以確認:`}</div>
            <input value={closeAccountHkid} onChange={e=>setCloseAccountHkid(e.target.value)} placeholder={closeAccountConfirmValue||patient.full_name||''} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'14px',marginBottom:'14px',boxSizing:'border-box'}}/>
            <div style={{display:'flex',gap:'8px'}}>
              <Btn style={{flex:1}} onClick={()=>{setCloseAccountOpen(false);setCloseAccountReason(null);setCloseAccountOther('');setCloseAccountHkid('')}}>{isEn?'Cancel':'取消'}</Btn>
              <Btn style={{flex:1,background:C.red,color:'#fff',borderColor:C.red}} disabled={closeAccountSaving||!closeAccountReason||(closeAccountReason==='other'&&!closeAccountOther.trim())||closeAccountHkid.trim()!==(closeAccountConfirmValue||(patient.full_name||'').trim())} onClick={submitCloseAccountRequest}>{closeAccountSaving?(isEn?'Sending…':'傳送中…'):(isEn?'Send request':'送出請求')}</Btn>
            </div>
          </>}
        </div>
      </div>}

      {onSignOut&&<div style={{margin:'24px 16px 0',textAlign:'center'}}>
        <span onClick={onSignOut} style={{fontSize:'13px',color:C.red,cursor:'pointer'}}>{isEn?'Sign out':'登出'}</span>
      </div>}
    </div>
  )
}

// ── MEDSA BUMP (account settings entry point) ──────────────────────────────
// Pink, per the brand note. Lives under Account Settings, pays directly to
// Medsa via Stripe (this is Medsa's own revenue - not an insurance premium,
// which is bank transfer between agent/insurer and out of scope here), and
// starts right away on payment, during pregnancy rather than after birth -
// predicted due date and how far along the patient is are collected up
// front so there's something to track against immediately.
// Your call - a flat "upload a check-up" pile made a specialist report
// (an OB-GYN ultrasound, a referral from a cardiologist for a high-risk
// pregnancy, etc.) indistinguishable from a routine check-up. Stored as a
// distinct medical_record_attachments.category value per type - that
// column already exists and is already used this way (birth_certificate,
// dependent_relationship_doc), so this is just more values on the same
// mechanism, not a schema change.
const BUMP_DOC_TYPES = [
  { value: 'bump_general_checkup', label: { en: 'General check-up', zh: '一般檢查' } },
  { value: 'bump_scan', label: { en: 'Ultrasound / scan', zh: '超聲波/掃描' } },
  { value: 'bump_specialist_report', label: { en: 'Specialist report / referral', zh: '專科報告/轉介' } },
  { value: 'bump_lab_result', label: { en: 'Lab result', zh: '化驗結果' } },
]

// Weekly "baby is about the size of a ___" card - pure fun content, no
// clinical stakes (unlike the WHO growth charts, getting a comparison
// slightly off has zero health consequence), same convention every major
// pregnancy app uses. Text + an emoji instead of a real 3D/illustrated
// asset - see the checklist note this came from: that gets most of the
// engagement value without a licensed art pipeline Medsa doesn't have.
const WEEKLY_SIZE_COMPARISONS = {
  4:{emoji:'🌱',en:'a poppy seed',zh:'一顆罌粟籽'}, 5:{emoji:'🌱',en:'a sesame seed',zh:'一顆芝麻'},
  6:{emoji:'🫘',en:'a lentil',zh:'一顆扁豆'}, 7:{emoji:'🫐',en:'a blueberry',zh:'一顆藍莓'},
  8:{emoji:'🍓',en:'a raspberry',zh:'一顆紅莓'}, 9:{emoji:'🍇',en:'a grape',zh:'一顆葡萄'},
  10:{emoji:'🍊',en:'a kumquat',zh:'一顆金橘'}, 11:{emoji:'🍇',en:'a fig',zh:'一顆無花果'},
  12:{emoji:'🍋',en:'a lime',zh:'一顆青檬'}, 13:{emoji:'🍋',en:'a lemon',zh:'一顆檸檬'},
  14:{emoji:'🍑',en:'a peach',zh:'一顆桃子'}, 15:{emoji:'🍎',en:'an apple',zh:'一顆蘋果'},
  16:{emoji:'🥑',en:'an avocado',zh:'一顆牛油果'}, 17:{emoji:'🥔',en:'a turnip',zh:'一顆蕪菁'},
  18:{emoji:'🫑',en:'a bell pepper',zh:'一個甜椒'}, 19:{emoji:'🍅',en:'a tomato',zh:'一顆番茄'},
  20:{emoji:'🍌',en:'a banana',zh:'一條香蕉'}, 21:{emoji:'🥕',en:'a carrot',zh:'一條紅蘿蔔'},
  22:{emoji:'🥭',en:'a papaya',zh:'一個木瓜'}, 23:{emoji:'🍈',en:'a grapefruit',zh:'一個葡萄柚'},
  24:{emoji:'🌽',en:'an ear of corn',zh:'一條玉米'}, 25:{emoji:'🥦',en:'a head of cauliflower',zh:'一個椰菜花'},
  26:{emoji:'🥬',en:'a head of lettuce',zh:'一個生菜'}, 27:{emoji:'🥥',en:'a rutabaga',zh:'一顆蕪菁甘藍'},
  28:{emoji:'🍆',en:'an eggplant',zh:'一條茄子'}, 29:{emoji:'🎃',en:'a butternut squash',zh:'一個南瓜'},
  30:{emoji:'🥬',en:'a cabbage',zh:'一個椰菜'}, 31:{emoji:'🥥',en:'a coconut',zh:'一個椰子'},
  32:{emoji:'🥥',en:'a jicama',zh:'一個涼薯'}, 33:{emoji:'🍍',en:'a pineapple',zh:'一個菠蘿'},
  34:{emoji:'🍈',en:'a cantaloupe',zh:'一個哈密瓜'}, 35:{emoji:'🍈',en:'a honeydew melon',zh:'一個蜜瓜'},
  36:{emoji:'🥬',en:'a head of romaine lettuce',zh:'一個羅馬生菜'}, 37:{emoji:'🥬',en:'a bunch of swiss chard',zh:'一束瑞士菜'},
  38:{emoji:'🥬',en:'a leek',zh:'一條韭蔥'}, 39:{emoji:'🍉',en:'a mini watermelon',zh:'一個小西瓜'},
  40:{emoji:'🎃',en:'a small pumpkin',zh:'一個小南瓜'},
}
function weeklySizeComparison(gestationalWeek) {
  const w = Math.max(4, Math.min(40, Math.round(gestationalWeek)))
  return WEEKLY_SIZE_COMPARISONS[w]
}

function MedsaBumpSection({ isEn, patient, onViewBumpHealth }) {
  const [activeBump,setActiveBump]=useState(undefined) // undefined=loading, null=none, object=the CURRENT PREGNANCY row (child_dob not yet set)
  const [openPostpartumBump,setOpenPostpartumBump]=useState(null) // a separate, still-open (<12mo) postpartum row from an EARLIER child - can coexist with activeBump if pregnant again before the last one closed
  const [startingNewPregnancy,setStartingNewPregnancy]=useState(false) // shows the intake form even while openPostpartumBump is still open
  const [dueDate,setDueDate]=useState('')
  const [weeksNow,setWeeksNow]=useState('')
  const [discoveredAt,setDiscoveredAt]=useState('')
  const [checkupFiles,setCheckupFiles]=useState([])
  const [docType,setDocType]=useState('bump_general_checkup')
  const [uploading,setUploading]=useState(false)
  const [starting,setStarting]=useState(false)
  const [error,setError]=useState(null)
  const [recordingBirth,setRecordingBirth]=useState(false)
  const [birthForm,setBirthForm]=useState({dob:'',fullName:''})
  const [savingBirth,setSavingBirth]=useState(false)
  const [birthDobError,setBirthDobError]=useState(false)
  const twoYearsAgoStr = (() => { const d=new Date(); d.setFullYear(d.getFullYear()-2); return d.toISOString().slice(0,10) })()
  const [graduationNotice,setGraduationNotice]=useState(null) // holds the new Kids profile just created, if graduation just ran
  const [showWhatsIncluded,setShowWhatsIncluded]=useState(false)

  // Checkout verification on return (session_id from Stripe, webhook
  // confirmed unreliable elsewhere in this app) now happens once at the
  // PatientApp root, the moment the page loads back from Stripe - not
  // here. This section only ever mounts once the patient navigates into
  // Account Settings, which could be well after that redirect (React
  // state resets to the Home screen on that fresh page load), so the old
  // approach of verifying here meant a real payment could sit
  // unconfirmed until they happened to click back into this exact
  // screen. Simple mount-time load is enough now - by the time this
  // renders, the root has already verified and written the real row.
  // Real gap found live-testing: this used to fetch only the single most
  // recent non-graduated row, so a patient still within the 12-month
  // postpartum window of one baby had NO way to even start tracking a new
  // pregnancy - the intake form only ever rendered when there was zero
  // open Bump row at all. Pregnant again before that window closes is a
  // real, unremarkable case, not an edge case to ignore. Now fetches every
  // open row and splits them: at most one can ever lack a child_dob (the
  // CURRENT pregnancy, if any - you can't be newly pregnant while still
  // pregnant), and separately, a still-open postpartum row from an earlier
  // birth can coexist with it until its own 12 months run out.
  async function loadBump() {
    if (!patient?.id) { setActiveBump(null); setOpenPostpartumBump(null); return }
    const { data: rows } = await supabase.from('bump_subscriptions').select('*').eq('patient_id', patient.id).is('graduated_at', null).order('created_at',{ascending:false})
    for (const row of (rows||[])) {
      if (row.child_dob && !row.child_graduated_at) { await graduateChildToKids(row); return }
    }
    let stillOpen = []
    for (const row of (rows||[])) {
      if (row.child_dob) {
        const monthsSinceBirth = (Date.now() - new Date(row.child_dob)) / (1000*60*60*24*30.44)
        if (monthsSinceBirth >= 12) { await closeBumpPass(row); return }
      }
      stillOpen.push(row)
    }
    const pregnancyRow = stillOpen.find(r => !r.child_dob) || null
    const postpartumRow = stillOpen.find(r => r.child_dob) || null
    // activeBump keeps its original single-row meaning (whatever the main
    // card should show: the current pregnancy if there is one, else a
    // still-open postpartum pass, exactly as before). openPostpartumBump
    // is only ever set in the one case that's actually new - a fresh
    // pregnancy started before the PREVIOUS one's 12-month postpartum
    // window closed - so the existing postpartum pass doesn't just
    // silently disappear from view once a new pregnancy takes over the
    // main card.
    setActiveBump(pregnancyRow || postpartumRow || null)
    setOpenPostpartumBump(pregnancyRow && postpartumRow ? postpartumRow : null)
    if (pregnancyRow) setStartingNewPregnancy(false)
  }
  useEffect(() => { loadBump() }, [patient?.id])

  // Forks the baby's own Medsa Kids profile - now fires immediately once
  // a birth is recorded, not waiting 12 months. Sets child_graduated_at
  // only; graduated_at (the whole Bump pass closing) is separate, see
  // closeBumpPass below.
  async function graduateChildToKids(bump) {
    const medsaId = 'MDS-' + Math.floor(10000+Math.random()*89999) + '-HK'
    const { data: child } = await supabase.from('patients').insert({
      medsa_id: medsaId, full_name: bump.child_full_name || (isEn?'Baby':'寶寶'), date_of_birth: bump.child_dob,
      account_type: 'kids', parent_patient_id: patient.id, registration_path: 'bump_graduation', dependent_relationship: 'child',
    }).select().maybeSingle()
    if (child) {
      await supabase.from('bump_subscriptions').update({ child_graduated_at: new Date().toISOString(), graduated_child_patient_id: child.id }).eq('id', bump.id)
      await supabase.from('dependent_guardians').insert({ dependent_patient_id: child.id, guardian_patient_id: patient.id, is_primary: true, relationship: 'child' })
      setGraduationNotice(child)
    }
    await loadBump()
  }

  // Closes the Bump pass itself, 12 months after birth - the end of the
  // postpartum window this pass tracks the mother's own recovery through.
  // The child graduated separately, immediately at birth (see above).
  async function closeBumpPass(bump) {
    await supabase.from('bump_subscriptions').update({ graduated_at: new Date().toISOString() }).eq('id', bump.id)
    await loadBump()
  }

  // Real bug found live-testing: the date input had a `max` (no future
  // birthdays) but no floor, so a mistyped/short year (e.g. "0006" instead
  // of "2026") sailed straight through as a valid date. Downstream,
  // monthsSinceBirth treats that as ~2000 years postpartum and instantly
  // fires the 12-month pass closure - silently locking the parent out of
  // Bump with no error shown. Guarding here, not just the input's `min`,
  // since this field is also reachable without the picker.
  function recordBirth() {
    if (!activeBump?.id || !birthForm.dob) return
    const dob = new Date(birthForm.dob)
    const twoYearsAgo = new Date(); twoYearsAgo.setFullYear(twoYearsAgo.getFullYear()-2)
    if (dob < twoYearsAgo || dob > new Date()) { setBirthDobError(true); return }
    setBirthDobError(false)
    return (async () => {
      setSavingBirth(true)
      await supabase.from('bump_subscriptions').update({ child_dob: birthForm.dob, child_full_name: birthForm.fullName||null }).eq('id', activeBump.id)
      setSavingBirth(false); setRecordingBirth(false)
      await loadBump()
    })()
  }

  async function uploadCheckup(file) {
    if (!file || !patient?.id) return
    setUploading(true)
    const path = `${patient.medsa_id || patient.id}/bump-checkup-${Date.now()}-${file.name}`
    const { error: upErr } = await supabase.storage.from('patient-uploaded-records').upload(path, file)
    if (upErr) { setUploading(false); return }
    const { data: newAtt } = await supabase.from('medical_record_attachments').insert({
      patient_id: patient.id, category: docType, file_url: path, file_name: file.name, verification_status: 'unverified',
    }).select().maybeSingle()
    setUploading(false)
    if (newAtt) setCheckupFiles(prev => [...prev, newAtt])
  }

  async function handleStart() {
    setStarting(true); setError(null)
    try {
      const res = await fetch('/api/patient/create_bump_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ patientId: patient.id, predictedDueDate: dueDate||null, gestationalWeeksAtSignup: weeksNow?Number(weeksNow):null, discoveredPregnantAt: discoveredAt||null }),
      })
      const data = await res.json()
      if (data.status==='CREATED' && data.paymentUrl) { window.location.href = data.paymentUrl; return }
      setError(data.message || (isEn?'Could not start checkout.':'無法啟動付款程序。'))
    } catch {
      setError(isEn?'Could not reach the server - try again.':'無法連接伺服器,請重試。')
    }
    setStarting(false)
  }

  // Real feedback: "Medsa Bump" was a small grey label floating above the
  // card, same treatment as every other section - but Bump is the one
  // thing on this screen with its own brand color, so it should look like
  // it, not blend in. A bold gradient card with a real white title inside
  // (same shape as the Home screen's hero card) instead of a plain pale
  // card with a tiny grey heading above it.
  const bumpGradient = 'linear-gradient(135deg,#F48FB1 0%,#F8BBD0 100%)'

  const graduationBanner = graduationNotice && (
    <div style={{margin:'0 0 16px',padding:'14px 16px',background:'#FFF3CD',border:'0.5px solid #FEF3E2',borderRadius:'10px'}}>
      <div style={{fontSize:'13px',fontWeight:700,color:'#B8860B',marginBottom:'4px'}}>🎉 {isEn?`${graduationNotice.full_name} just graduated to Medsa Kids!`:`${graduationNotice.full_name}已轉入Medsa Kids!`}</div>
      <div style={{fontSize:'11.5px',color:C.textSub,lineHeight:1.6}}>{isEn?"Their own profile (growth, feeding, records) is ready - switch to it from your profile icon. Your Bump pass stays open for your own postpartum recovery tracking for the next 12 months.":'他們的個人檔案(生長、餵養、記錄)已就緒 - 可從個人圖示切換。您的Medsa Bump將繼續用於追蹤您未來12個月的產後復原狀況。'}</div>
    </div>
  )

  // Real gap found live-testing: nowhere in the app actually laid out
  // what Medsa Bump includes beyond the one-line pitch above the intake
  // form - no in-app page describing the feature set or the full price
  // breakdown. This is an in-app info panel, not a link out to anything
  // external, and lists only what's actually built (no marketing copy
  // for something that doesn't exist yet).
  const whatsIncludedLink = (
    <div onClick={()=>setShowWhatsIncluded(true)} style={{fontSize:'11.5px',color:'#fff',textDecoration:'underline',cursor:'pointer',marginBottom:'10px'}}>{isEn?"ⓘ What's included in Medsa Bump?":'ⓘ Medsa Bump包含什麼?'}</div>
  )
  const whatsIncludedModal = showWhatsIncluded && (
    <div onClick={()=>setShowWhatsIncluded(false)} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',width:'100%',maxWidth:380,maxHeight:'80vh',overflowY:'auto',padding:'20px'}}>
        <div style={{fontSize:'16px',fontWeight:700,marginBottom:'4px',color:'#F48FB1'}}>Medsa Bump</div>
        <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'14px'}}>{isEn?'HK$888 one-time · HK$710.40 if you\'ve used it before (20% loyalty discount) · a card processing fee is added at Stripe checkout':'一次性HK$888 · 曾使用過則為HK$710.40(20%忠誠折扣) · Stripe付款時會加收信用卡手續費'}</div>
        {[
          { h: isEn?'Pregnancy':'孕期', items: isEn?['Due date, weeks pregnant, discovery date on file','Weekly "baby is the size of ___" card','Blood pressure log, flagged at/above 140/90 mmHg','Blood glucose log, flagged against real IADPSG cutoffs','Kick-count sessions (live start/stop timer)','Fetal growth (EFW) log from your own scan reports','Upload check-up documents as you go']:['記錄預產期、現時懷孕週數、發現懷孕日期','每週「寶寶有多大」卡片','血壓記錄,達140/90 mmHg或以上會標示','血糖記錄,按真實IADPSG標準標示','胎動次數記錄(即時開始/停止計時)','根據您的超聲波報告記錄胎兒體重','隨時上傳檢查文件'] },
          { h: isEn?'Birth & postpartum':'分娩與產後', items: isEn?['Baby gets their own Medsa Kids profile the moment you record the birth','Your own Bump pass stays open for 12 months postpartum','Postpartum recovery checklist (6-week check-up topics)','EPDS mental health self-screen, with an immediate safety callout if needed','Pregnant again before that window closes? Start a new pass without losing the old one']:['記錄出生後,寶寶立即擁有自己的Medsa Kids檔案','您的Bump將持續追蹤產後12個月','產後復原清單(6週檢查項目)','EPDS情緒健康自我檢視,如有需要會即時顯示安全提示','若在此期間再次懷孕,可開始新的追蹤而不失去舊有記錄'] },
          { h: isEn?'Community & documents':'社群與文件', items: isEn?['Birth Club - anonymous due-month peer group','Export: maternal health summary PDF','Export: antenatal handoff summary for a new doctor/hospital','Export: hospital pre-admission packet']:['待產小組 - 匿名同月預產家長群組','匯出:孕產健康摘要PDF','匯出:供新醫生/醫院使用的轉介摘要','匯出:醫院入院前摘要'] },
        ].map(section => (
          <div key={section.h} style={{marginBottom:'14px'}}>
            <div style={{fontSize:'12px',fontWeight:700,color:C.text,marginBottom:'6px'}}>{section.h}</div>
            {section.items.map(li => (
              <div key={li} style={{fontSize:'12px',color:C.textSub,lineHeight:1.6,paddingLeft:'14px',position:'relative',marginBottom:'3px'}}><span style={{position:'absolute',left:0}}>·</span>{li}</div>
            ))}
          </div>
        ))}
        <Btn style={{width:'100%',marginTop:'4px'}} onClick={()=>setShowWhatsIncluded(false)}>{isEn?'Close':'關閉'}</Btn>
      </div>
    </div>
  )

  if (activeBump===undefined) return (
    <Card style={{padding:'16px',marginBottom:'20px'}}><div style={{fontSize:'12px',color:C.textMuted}}>{isEn?'Loading…':'載入中…'}</div></Card>
  )

  if (activeBump && !startingNewPregnancy) {
    // 40 weeks is the standard due-date convention - computed fresh from
    // predicted_due_date rather than carried forward from gestational_
    // weeks_at_signup, so it stays current regardless of how long ago
    // Bump was actually started.
    const weeksUntilDue = activeBump.predicted_due_date ? Math.ceil((new Date(activeBump.predicted_due_date) - new Date()) / (7*24*60*60*1000)) : null
    const gestationalWeek = weeksUntilDue!=null ? 40-weeksUntilDue : null
    const sizeComparison = gestationalWeek!=null ? weeklySizeComparison(gestationalWeek) : null
    const monthsOld = activeBump.child_dob ? Math.floor((Date.now() - new Date(activeBump.child_dob)) / (1000*60*60*24*30.44)) : null
    return (<>
    {graduationBanner}
    <Card style={{padding:'20px',marginBottom:'20px',background:bumpGradient,border:'none'}}>
      <div style={{fontSize:'19px',fontWeight:700,color:'#fff',marginBottom:'2px'}}>Medsa Bump</div>
      <div style={{fontSize:'13px',fontWeight:700,color:'#fff',opacity:0.95,marginBottom:'10px'}}>{isEn?'Active':'已啟用'}</div>
      <div style={{fontSize:'12px',color:'rgba(255,255,255,0.85)',lineHeight:1.6}}>
        {isEn?'Started':'開始於'} {new Date(activeBump.started_at).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}
        {!activeBump.child_dob&&activeBump.predicted_due_date&&<><br/>{isEn?'Predicted due date':'預產期'}: {new Date(activeBump.predicted_due_date).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}</>}
        {activeBump.child_dob&&<><br/>{isEn?'Born':'出生於'} {new Date(activeBump.child_dob).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}{activeBump.child_full_name?` (${activeBump.child_full_name})`:''}</>}
      </div>

      {!activeBump.child_dob&&sizeComparison&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.2)',borderRadius:'10px',padding:'12px 14px',display:'flex',alignItems:'center',gap:'10px'}}>
        <span style={{fontSize:'26px'}}>{sizeComparison.emoji}</span>
        <div>
          <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)'}}>{isEn?`Week ${gestationalWeek}`:`第${gestationalWeek}週`}</div>
          <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{isEn?`Your baby is about the size of ${sizeComparison.en}`:`您的寶寶現時大約是${sizeComparison.zh}的大小`}</div>
        </div>
      </div>}

      {/* Pregnant again before the PREVIOUS baby's own 12-month postpartum
          window closed - openPostpartumBump is only ever set in exactly
          this case (see loadBump). That earlier pass keeps running its
          own recovery checklist/EPDS on its own timer, untouched by this
          new pregnancy - this is just making sure it doesn't go invisible
          the moment a new pregnancy takes over the main card. */}
      {/* Real bug found live-testing: this claimed the earlier pass's
          recovery checklist/EPDS/confinement guide "stay available," but
          there was no actual way to reach them - BumpHealthScreen only
          ever bound to whichever ONE bump pass checkBumpActive resolves
          to (always the current pregnancy over a concurrent postpartum
          one). Now clickable, opening that specific pass's own health
          log via onViewBumpHealth's override. */}
      {openPostpartumBump&&<div onClick={()=>onViewBumpHealth&&onViewBumpHealth(openPostpartumBump.id)} style={{marginTop:'14px',background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'12px 14px',cursor:onViewBumpHealth?'pointer':'default'}}>
        <div style={{display:'flex',justifyContent:'space-between',alignItems:'center'}}>
          <div style={{fontSize:'12px',fontWeight:600,color:'#fff'}}>{isEn?"Also finishing postpartum recovery from your last pregnancy":'同時完成上一胎的產後復原'}</div>
          {onViewBumpHealth&&<span style={{color:'#fff',fontSize:'16px'}}>›</span>}
        </div>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{isEn?`Born ${new Date(openPostpartumBump.child_dob).toLocaleDateString('en-HK',{day:'numeric',month:'short',year:'numeric'})}${openPostpartumBump.child_full_name?` (${openPostpartumBump.child_full_name})`:''} - tap to open that recovery checklist, EPDS, and confinement guide, running on their own 12-month timer independent of this pregnancy.`:`出生於${new Date(openPostpartumBump.child_dob).toLocaleDateString('zh-HK',{day:'numeric',month:'short',year:'numeric'})}${openPostpartumBump.child_full_name?`(${openPostpartumBump.child_full_name})`:''} - 點按以開啟其產後復原清單、EPDS及坐月指南,按其獨立的產後12個月繼續提供,不受此次懷孕影響。`}</div>
      </div>}

      {/* Postpartum (4th trimester) state - the real gap found building
          this: nothing ever actually recorded a birth, so child_dob sat
          unused and the 12-month graduation this depends on could never
          fire. This is that missing step. */}
      {!activeBump.child_dob&&!recordingBirth&&<div onClick={()=>setRecordingBirth(true)} style={{marginTop:'14px',fontSize:'12px',color:'#fff',textDecoration:'underline',cursor:'pointer'}}>{isEn?'👶 Baby arrived? Record the birth':'👶 寶寶已出生?記錄出生資料'}</div>}
      {!activeBump.child_dob&&recordingBirth&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'14px'}}>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?"Baby's date of birth":'寶寶出生日期'}</div>
        <input type="date" value={birthForm.dob} min={twoYearsAgoStr} max={new Date().toISOString().slice(0,10)} onChange={e=>{setBirthForm({...birthForm,dob:e.target.value}); setBirthDobError(false)}} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'10px',background:'#fff'}}/>
        {birthDobError&&<div style={{fontSize:'11px',color:'#fff',background:'rgba(200,0,0,0.3)',borderRadius:'6px',padding:'7px 10px',marginBottom:'10px'}}>{isEn?"That doesn't look like a valid birth date - please check the year.":'出生日期看來不正確 - 請檢查年份。'}</div>}
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?"Baby's full name (optional, can add later)":'寶寶全名(可選,可稍後補充)'}</div>
        <input value={birthForm.fullName} onChange={e=>setBirthForm({...birthForm,fullName:e.target.value})} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'10px',background:'#fff'}}/>
        <Btn style={{width:'100%',background:'#fff',color:'#F48FB1'}} disabled={savingBirth||!birthForm.dob} onClick={recordBirth}>{savingBirth?(isEn?'Saving…':'儲存中…'):(isEn?'Save':'儲存')}</Btn>
      </div>}
      {activeBump.child_dob&&monthsOld!=null&&<div style={{marginTop:'14px',background:'rgba(255,255,255,0.2)',borderRadius:'10px',padding:'12px 14px'}}>
        <div style={{fontSize:'13px',fontWeight:600,color:'#fff'}}>{isEn?`${monthsOld} month${monthsOld===1?'':'s'} postpartum`:`產後${monthsOld}個月`}</div>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginTop:'2px'}}>{isEn?`Their own Medsa Kids profile is already set up. This Bump pass stays open for your own recovery tracking until 12 months postpartum${monthsOld<12?` - ${12-monthsOld} to go`:''}.`:`寶寶的Medsa Kids個人檔案已設立。此Medsa Bump將持續追蹤您的產後復原狀況,直至產後12個月${monthsOld<12?` - 還差${12-monthsOld}個月`:''}。`}</div>
      </div>}
      {/* Real gap found live-testing: this card used to be the ONLY thing
          shown once postpartum - there was no way to even start tracking
          a new pregnancy while still inside the previous one's 12-month
          window, even though getting pregnant again in that window is
          entirely normal. This reveals the same intake form used for a
          first pregnancy (see openPostpartumBump above for how the old
          pass's own recovery tools keep running once a new one exists). */}
      {activeBump.child_dob&&<div onClick={()=>setStartingNewPregnancy(true)} style={{marginTop:'14px',fontSize:'12px',color:'#fff',textDecoration:'underline',cursor:'pointer'}}>{isEn?'🤰 Pregnant again? Start tracking a new pregnancy':'🤰 再次懷孕?開始追蹤新孕期'}</div>}
      <div onClick={()=>setShowWhatsIncluded(true)} style={{marginTop:'10px',fontSize:'11.5px',color:'rgba(255,255,255,0.85)',textDecoration:'underline',cursor:'pointer'}}>{isEn?"ⓘ What's included":'ⓘ 包含內容'}</div>
    </Card>
    {whatsIncludedModal}
    </>)}

  return (<>
    {graduationBanner}
    {startingNewPregnancy&&<div onClick={()=>setStartingNewPregnancy(false)} style={{margin:'0 0 12px',fontSize:'12px',color:'#F48FB1',textDecoration:'underline',cursor:'pointer'}}>{isEn?'← Back':'← 返回'}</div>}
    <Card style={{padding:'20px',marginBottom:'20px',background:bumpGradient,border:'none'}}>
      <div style={{fontSize:'19px',fontWeight:700,color:'#fff',marginBottom:'10px'}}>Medsa Bump</div>
      {startingNewPregnancy&&activeBump&&<div style={{fontSize:'11.5px',color:'#fff',background:'rgba(255,255,255,0.2)',borderRadius:'8px',padding:'10px 12px',marginBottom:'10px',lineHeight:1.5}}>{isEn?"Starting a new pregnancy pass - your current postpartum recovery tracking stays open separately, on its own 12-month timer.":'開始新的孕期追蹤 - 您目前的產後復原追蹤將按其獨立的12個月繼續進行,不受影響。'}</div>}
      <div style={{fontSize:'12px',color:'rgba(255,255,255,0.9)',lineHeight:1.6,marginBottom:'8px'}}>
        {isEn?"Maternal care tracking through pregnancy and 12 months postpartum - your baby gets their own Medsa Kids profile right at birth.":'由懷孕期至產後12個月的孕產照護追蹤 - 寶寶出生後將立即擁有自己的Medsa Kids個人檔案。'}
      </div>
      {/* Real gap: the actual Stripe charge is the quoted price grossed up
          to cover the card processing fee (see lib/paymentFees.js) - the
          patient was never told this anywhere before reaching Stripe's own
          checkout page, where a non-round total (e.g. HK$921.69 for a
          quoted HK$888) looked like an unexplained discrepancy rather than
          a disclosed fee. */}
      <div style={{fontSize:'12px',color:'#fff',fontWeight:600,marginBottom:'2px'}}>{isEn?'HK$888 one-time':'一次性HK$888'}</div>
      <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',lineHeight:1.5,marginBottom:'10px'}}>
        {isEn?"HK$710.40 automatically if you've used Medsa Bump before. A card processing fee is added at checkout, so the total shown on the payment page will be slightly higher - that's expected, not an extra charge.":'如曾使用Medsa Bump,將自動收取HK$710.40。付款頁面會額外加上信用卡手續費,因此總金額會略高 - 這是正常現象,並非額外收費。'}
      </div>
      {whatsIncludedLink}
      <div style={{background:'rgba(255,255,255,0.15)',borderRadius:'10px',padding:'14px'}}>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?'Predicted due date':'預產期'}</div>
        <input type="date" value={dueDate} onChange={e=>setDueDate(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'10px',background:'#fff'}}/>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?'How many weeks pregnant are you now? (optional)':'現時懷孕多少週?(可選)'}</div>
        <input type="number" value={weeksNow} onChange={e=>setWeeksNow(e.target.value)} placeholder={isEn?'e.g. 12':'例如:12'} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'10px',background:'#fff'}}/>
        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?'When did you find out you were pregnant? (optional)':'您何時發現懷孕?(可選)'}</div>
        <input type="date" value={discoveredAt} onChange={e=>setDiscoveredAt(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'12px',background:'#fff'}}/>

        <div style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',marginBottom:'4px'}}>{isEn?'Upload any existing check-ups (optional)':'上傳現有檢查報告(可選)'}</div>
        <select value={docType} onChange={e=>setDocType(e.target.value)} style={{width:'100%',border:'none',borderRadius:'8px',padding:'9px 12px',fontSize:'13px',boxSizing:'border-box',marginBottom:'8px',background:'#fff'}}>
          {BUMP_DOC_TYPES.map(t=><option key={t.value} value={t.value}>{isEn?t.label.en:t.label.zh}</option>)}
        </select>
        <label style={{display:'block'}}>
          <div style={{textAlign:'center',border:'1px dashed rgba(255,255,255,0.5)',borderRadius:'8px',padding:'10px',cursor:uploading?'default':'pointer',fontSize:'12px',opacity:uploading?0.6:1,marginBottom:'8px',color:'#fff'}}>{uploading?(isEn?'Uploading…':'上傳中…'):(isEn?'+ Upload this document':'+ 上傳此文件')}</div>
          <input type="file" style={{display:'none'}} disabled={uploading} onChange={e=>{const f=e.target.files?.[0]; e.target.value=''; if(f) uploadCheckup(f)}}/>
        </label>
        {checkupFiles.length>0&&<div style={{marginBottom:'12px'}}>
          {checkupFiles.map(f=>{
            const t = BUMP_DOC_TYPES.find(t=>t.value===f.category)
            return <div key={f.id} style={{fontSize:'11px',color:'rgba(255,255,255,0.85)',padding:'4px 0'}}>📄 {f.file_name}{t?` — ${isEn?t.label.en:t.label.zh}`:''}</div>
          })}
        </div>}

        {error&&<div style={{fontSize:'12px',color:'#ffcdd2',marginBottom:'8px'}}>{error}</div>}
        <Btn style={{width:'100%',background:'#fff',color:'#F48FB1'}} disabled={starting} onClick={handleStart}>{starting?(isEn?'Starting…':'啟動中…'):(isEn?'Start Medsa Bump':'開始 Medsa Bump')}</Btn>
      </div>
    </Card>
    {whatsIncludedModal}
  </>)
}

// ── SIGN-UP GATE — two paths into Medsa ──────────────────────────────────────
// Path A: a clinic already created a placeholder profile (CSV import or
// manual registration). A claim code sent only to the phone/email the
// CLINIC already had on file proves the real patient is claiming it.
// Path B: no institution record exists yet. Since there's no prior anchor,
// this requires document + liveness verification instead.
function LoginFlow({ onBack, onComplete }) {
  const __theme = useContext(ThemeContext)
  const [hkid,setHkid]=useState('')
  const [phone,setPhone]=useState('')
  const [error,setError]=useState(null)
  const [checking,setChecking]=useState(false)

  async function handleLogin() {
    setChecking(true)
    setError(null)
    // A real account is either claimed (came from a clinic record) or
    // self-registered - self-registered accounts never set claimed_at,
    // so filtering on that alone (as this used to) meant someone who
    // registered directly could never log back in at all.
    const { data, error: qErr } = await supabase.from('patients').select('*')
      .eq('hkid', hkid).eq('phone', phone)
      .or('claimed_at.not.is.null,registration_path.eq.self_registered')
      .maybeSingle()
    setChecking(false)
    if (qErr || !data) { setError('No account matches that HKID and phone number.'); return }
    onComplete(data)
  }

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div onClick={onBack} style={{fontSize:'13px',color:__theme.accent,cursor:'pointer',marginBottom:'16px'}}>{'\u2190'} Back</div>
        <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Log back in</div>
        <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'20px',lineHeight:1.5}}>{'\u25c7'} This checks your HKID and phone against your claimed record - a real production version would use a proper password or SMS one-time code instead of this alone.</div>
        <input value={hkid} onChange={e=>setHkid(e.target.value)} placeholder="HKID" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'10px',boxSizing:'border-box'}}/>
        <input value={phone} onChange={e=>setPhone(e.target.value)} placeholder="Phone number on file" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'11px 14px',fontSize:'14px',marginBottom:'16px',boxSizing:'border-box'}}/>
        {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'12px'}}>{error}</div>}
        <Btn variant="primary" style={{width:'100%'}} onClick={handleLogin} disabled={checking||!hkid||!phone}>{checking?'Checking…':'Log in'}</Btn>
      </div>
    </div>
  )
}

// ── PROFILE SWITCHER (Instagram-style) ──────────────────────────────────────
// Clicking your own profile icon shows every profile switchable from this
// login: yourself plus any dependent linked under you (patients.
// parent_patient_id) - a child, parent, elderly relative, or anyone else
// you're the caretaker of, all stored the same way (account_type still
// says 'kids' under the hood; dependent_relationship is what actually
// says who they are). Switching just re-points signedInPatient at a
// different real row - everything downstream already keys off its id, no
// separate "active profile" concept needed. The managing adult is derived
// from whichever profile is currently active (itself, if it's the top-
// level account, or its parent_patient_id if it's a dependent), so this
// works correctly even mid-session as a different profile.
function ProfileSwitcherModal({ open, onClose, activePatient, onSwitch, onAddChild, onOpenSettings, onOpenEmergency }) {
  const __theme = useContext(ThemeContext)
  const [profiles,setProfiles]=useState([])
  const [managingAdult,setManagingAdult]=useState(null)
  const [loading,setLoading]=useState(true)
  const [subscribing,setSubscribing]=useState(false)
  const [subscribeError,setSubscribeError]=useState(null)
  const [inviteFor,setInviteFor]=useState(null) // the dependent patient row being invited-to, or null
  const [manageFor,setManageFor]=useState(null) // the dependent patient row whose guardians are being viewed, or null
  const [redeemOpen,setRedeemOpen]=useState(false)

  useEffect(() => {
    if (!open || !activePatient?.id) return
    let cancelled = false
    async function load() {
      setLoading(true)
      const adultId = activePatient.account_type==='kids' ? activePatient.parent_patient_id : activePatient.id
      // Multi-guardian access (Oct 22) - a dependent reaches this adult's
      // switcher either the original way (patients.parent_patient_id,
      // untouched) or via dependent_guardians, for a SECOND caregiver who
      // joined an existing child's profile through an invite code rather
      // than creating their own duplicate. Both lists are merged and
      // de-duped below - a primary guardian's own kids already appear in
      // dependent_guardians too (backfilled + written on every create),
      // but reading via parent_patient_id as well keeps this correct even
      // for a row that predates that table for any reason.
      const [{ data: adult }, { data: kids }, { data: viaInvite }] = await Promise.all([
        supabase.from('patients').select('*').eq('id', adultId).maybeSingle(),
        supabase.from('patients').select('*').eq('parent_patient_id', adultId).order('created_at',{ascending:true}),
        supabase.from('dependent_guardians').select('patients:dependent_patient_id(*)').eq('guardian_patient_id', adultId).eq('is_primary', false),
      ])
      if (cancelled) return
      setManagingAdult(adult||null)
      const invited = (viaInvite||[]).map(r=>r.patients).filter(Boolean)
      const seen = new Set()
      const merged = [adult, ...(kids||[]), ...invited].filter(p => p && !seen.has(p.id) && seen.add(p.id))
      setProfiles(merged)
      setLoading(false)
    }
    load()
    return () => { cancelled = true }
  }, [open, activePatient?.id])

  if (!open) return null
  // Real-time check, not just "was Guardian active when this kid was
  // added" - a lapsed subscription actually locks access to any kid
  // beyond the first free one, re-checked every time this opens (see
  // guardianEffectivePaidCount, which computes active+expiry itself).
  // Real gap found live-testing, fixed per your call: this used to be a
  // plain boolean (ANY active subscription = unlimited further
  // dependents, never checking how many were actually paid for) - once
  // past the free first one, a lapsed/never-upgraded subscription let
  // every further dependent through for free forever, with the per-head
  // pricing never actually enforced. A second real bug found right
  // after shipping that fix: guardian_paid_profile_count is null for
  // any subscription that was already active before this column started
  // being set at checkout - that used to be read as "never subscribed"
  // (defaulting to 1), wrongly treating a guardian with a REAL active
  // subscription as having only the free first dependent.
  // guardianEffectivePaidCount tells "never subscribed" (1) apart from
  // "active, just never recounted" (4, the base package) correctly.
  const { paidCount: freeCount, needsPackage: needsPackagePurchase } = guardianEffectivePaidCount(managingAdult)
  // Index 0 is always the adult, free. Index 1 (the first linked
  // dependent) is free too. Anything beyond that needs the real paid
  // count to actually cover it, checked precisely, not just "is there
  // any subscription at all."
  const isLocked = (idx) => idx > freeCount
  const canAddFree = profiles.length <= freeCount
  // Display-only hint, computed from what's already loaded - the real
  // discount decision happens server-side in create_guardian_checkout.js
  // off the same two columns, never trusted from here.
  const disabilityDiscountEligible = profiles.some(p => p.is_disabled && p.disability_proof_attachment_id)

  async function handleSubscribeGuardian() {
    if (!managingAdult?.id) return
    setSubscribing(true); setSubscribeError(null)
    try {
      const res = await fetch('/api/patient/create_guardian_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ patientId: managingAdult.id }),
      })
      const data = await res.json()
      if (data.status==='CREATED' && data.paymentUrl) { window.location.href = data.paymentUrl; return }
      if (data.status === 'UPGRADED') {
        // Already subscribed - the extra head was added to the existing
        // subscription directly (prorated, invoiced immediately), no
        // checkout redirect. Patch the paid count locally so the profile
        // that was locked unlocks right away, without a full reload.
        setManagingAdult(a => a ? { ...a, guardian_paid_profile_count: 4 + data.extraHeads } : a)
        setSubscribing(false)
        return
      }
      setSubscribeError(data.message || 'Could not start checkout.')
    } catch {
      setSubscribeError('Could not reach the server - try again.')
    }
    setSubscribing(false)
  }

  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',zIndex:50,display:'flex',alignItems:'flex-end'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'20px 20px 0 0',padding:'20px 16px 24px',width:'100%',maxWidth:440,margin:'0 auto',maxHeight:'70vh',overflowY:'auto'}}>
        <div style={{width:36,height:4,background:C.border,borderRadius:2,margin:'0 auto 16px'}}/>
        <div style={{fontSize:'15px',fontWeight:700,marginBottom:'14px'}}>Switch profile</div>
        {loading&&<div style={{fontSize:'12px',color:C.textMuted,padding:'12px'}}>Loading…</div>}
        {!loading&&profiles.map((p,idx)=>{
          // Fixed colors, not __theme - this row is about whose profile it
          // IS, not which theme happens to be active for whoever you're
          // currently viewing. A kid dependent reads as yellow (a kid
          // always follows a parent, so no separate "dependent" signal is
          // needed - yellow alone is different enough from green); any
          // OTHER dependent (parent, elderly, disabled) reads as blue,
          // per your call.
          const isDependentRow = !!p.parent_patient_id
          const isKidRow = isDependentRow && (p.dependent_relationship==null || p.dependent_relationship==='child')
          const locked = isLocked(idx)
          const relLabel = DEPENDENT_RELATIONSHIPS.find(r=>r.value===p.dependent_relationship)?.label || 'Dependent'
          return (
            <div key={p.id} onClick={()=>{ if (locked) { handleSubscribeGuardian(); return } onSwitch(p);onClose()}} style={{display:'flex',alignItems:'center',gap:'12px',padding:'10px 6px',cursor:'pointer',background:p.id===activePatient.id?__theme.accentXLight:'transparent',borderRadius:'10px',opacity:locked?0.55:1}}>
              {p.photo_url
                ? <img src={p.photo_url} alt="" style={{width:40,height:40,borderRadius:'50%',objectFit:'cover',flexShrink:0}}/>
                : <div style={{width:40,height:40,borderRadius:'50%',background:isKidRow?'#FFF3CD':isDependentRow?'#DCEBFA':C.greenLight,display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:'15px',color:isKidRow?'#E8A400':isDependentRow?'#2E7BC4':C.green,flexShrink:0}}>{(p.preferred_name||p.full_name||'?')[0]}</div>}
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:'14px',fontWeight:600,whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis'}}>{p.preferred_name||p.full_name}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>{locked?'Locked - needs Medsa Guardian':isDependentRow?relLabel:'You'}</div>
              </div>
              {/* Multi-guardian (Oct 22) - any guardian who can see this
                  dependent can invite another caregiver into it, same way
                  any of them already has full access once added - no
                  granular permission tiers exist elsewhere in this app
                  for dependents, so this doesn't invent one either. */}
              {!locked&&isDependentRow&&<span onClick={e=>{e.stopPropagation();setInviteFor(p)}} style={{fontSize:'11px',color:__theme.accent,fontWeight:600,flexShrink:0,padding:'4px 8px'}}>Invite</span>}
              {!locked&&isDependentRow&&<span onClick={e=>{e.stopPropagation();setManageFor(p)}} style={{fontSize:'11px',color:C.textMuted,fontWeight:600,flexShrink:0,padding:'4px 8px'}}>Guardians</span>}
              {locked ? <span style={{fontSize:'14px',flexShrink:0}}>🔒</span> : p.id===activePatient.id&&<span style={{color:__theme.accent,fontSize:'16px',flexShrink:0}}>✓</span>}
            </div>
          )
        })}
        {subscribeError&&<div style={{fontSize:'12px',color:C.red,margin:'8px 6px 0'}}>{subscribeError}</div>}

        {/* Real gap reported live-testing: Account Settings (where Medsa
            Bump lives) and the Emergency card were only reachable by
            scrolling Home's own menu list - the profile icon only ever
            switched between profiles, so it wasn't the one place to find
            everything about your own account the way an Instagram-style
            icon implies. Both now live right here too. */}
        <div style={{borderTop:`0.5px solid ${C.border}`,margin:'14px 0 6px'}}/>
        <div onClick={()=>{onOpenSettings&&onOpenSettings()}} style={{display:'flex',alignItems:'center',gap:'12px',padding:'10px 6px',cursor:'pointer'}}>
          <div style={{width:40,height:40,borderRadius:'50%',background:C.border,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'16px',flexShrink:0}}>⚙</div>
          <div style={{fontSize:'14px',fontWeight:600}}>Account settings</div>
        </div>
        <div onClick={()=>{onOpenEmergency&&onOpenEmergency()}} style={{display:'flex',alignItems:'center',gap:'12px',padding:'10px 6px',cursor:'pointer'}}>
          <div style={{width:40,height:40,borderRadius:'50%',background:C.amberLight,display:'flex',alignItems:'center',justifyContent:'center',fontSize:'16px',flexShrink:0}}>🚨</div>
          <div style={{fontSize:'14px',fontWeight:600}}>Emergency card</div>
        </div>

        <div style={{marginTop:'12px'}}>
          {canAddFree
            ? <Btn style={{width:'100%'}} onClick={()=>{onAddChild(managingAdult,false);onClose()}}>+ Add a dependent profile</Btn>
            : <>
                {disabilityDiscountEligible&&<div style={{fontSize:'11px',color:C.green,textAlign:'center',marginBottom:'6px'}}>50% disability discount applies to this account</div>}
                <Btn variant="primary" style={{width:'100%'}} disabled={subscribing} onClick={handleSubscribeGuardian}>{subscribing?'Starting…':needsPackagePurchase?'Subscribe to Medsa Guardian to manage more':'Add this profile to your Guardian plan (+HK$320/yr)'}</Btn>
              </>}
          <div onClick={()=>setRedeemOpen(true)} style={{textAlign:'center',fontSize:'12px',color:__theme.accent,fontWeight:600,marginTop:'10px',cursor:'pointer'}}>I have a caregiver invite link</div>
        </div>
      </div>
      {inviteFor&&<InviteGuardianModal dependent={inviteFor} guardianId={managingAdult?.id} onClose={()=>setInviteFor(null)}/>}
      {manageFor&&<ManageGuardiansModal dependent={manageFor} viewerPatientId={managingAdult?.id} onClose={()=>{setManageFor(null);onClose()}}/>}
      {redeemOpen&&<RequestDependentAccessFlow guardianId={managingAdult?.id} guardianName={managingAdult?.full_name} initialToken={null} onClose={()=>setRedeemOpen(false)} onRedeemed={()=>{setRedeemOpen(false);onClose()}}/>}
    </div>
  )
}

// Multi-guardian access (Oct 22) - the existing guardian's side: generate
// a short code tied to this one dependent, share it with whoever should
// also have access (the other parent, a grandparent helping out). No
// document verification on the new guardian - they're vouched for by
// someone who already has legitimate access, same trust model as the
// clinic claim_code pattern used for adult profiles.
function InviteGuardianModal({ dependent, guardianId, onClose }) {
  const __theme = useContext(ThemeContext)
  const [link,setLink]=useState(null)
  const [creating,setCreating]=useState(false)
  const [error,setError]=useState(null)
  const [copied,setCopied]=useState(false)

  // Two-stage handshake (Oct 23) - this link alone never grants access.
  // Whoever opens it still has to request access (generating a short
  // confirmation code sent straight to YOU, not them), and you relay
  // that code yourself, your own channel and judgment, or deny the
  // request outright. See the Home-screen "Caregiver access requests"
  // banner for your side of this.
  async function generate() {
    if (!guardianId || !dependent?.id) return
    setCreating(true); setError(null)
    const token = Math.random().toString(36).slice(2,10) + Math.random().toString(36).slice(2,10)
    const { error: insErr } = await supabase.from('dependent_invite_codes').insert({
      dependent_patient_id: dependent.id, link_token: token, created_by_guardian_id: guardianId,
      status: 'pending_link', expires_at: new Date(Date.now() + 30*24*60*60*1000).toISOString(),
    })
    setCreating(false)
    if (insErr) { setError('Could not create an invite link - try again.'); return }
    setLink(token)
  }
  useEffect(() => { generate() }, [])

  const shareUrl = link && typeof window!=='undefined' ? `${window.location.origin}/patient?invite=${link}` : ''
  function copyLink() {
    if (!shareUrl) return
    navigator.clipboard?.writeText(shareUrl).then(()=>{ setCopied(true); setTimeout(()=>setCopied(false), 2000) }).catch(()=>{})
  }

  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',zIndex:60,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'24px',width:'100%',maxWidth:360,textAlign:'center'}}>
        <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Invite a caregiver for {dependent.preferred_name||dependent.full_name}</div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px',lineHeight:1.5}}>Share this link at your own discretion - opening it only lets someone REQUEST access. You'll see who's asking and a code to confirm it, and you decide whether to hand it over.</div>
        {creating&&<div style={{fontSize:'12px',color:C.textMuted}}>Generating…</div>}
        {error&&<div style={{fontSize:'12px',color:C.red}}>{error}</div>}
        {shareUrl&&<>
          <div style={{fontSize:'11px',wordBreak:'break-all',color:__theme.accent,background:__theme.accentLight,borderRadius:'10px',padding:'12px',marginBottom:'10px',fontFamily:'monospace'}}>{shareUrl}</div>
          <div onClick={copyLink} style={{fontSize:'12px',fontWeight:600,color:__theme.accent,cursor:'pointer',marginBottom:'18px'}}>{copied?'Copied':'Copy link'}</div>
          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'18px'}}>Link stays open for 30 days - each access request still needs your approval.</div>
        </>}
        <Btn style={{width:'100%'}} onClick={onClose}>Done</Btn>
      </div>
    </div>
  )
}

// New guardian's side of the two-stage handshake (Oct 23) - opening an
// invite link only requests access; it never grants it by itself. The
// existing guardian sees the request in real time (Home screen banner)
// and relays a confirmation code out of band if they recognise who's
// asking - entering that code here is what actually completes access.
function RequestDependentAccessFlow({ guardianId, guardianName, initialToken, onClose, onRedeemed }) {
  const [stage,setStage]=useState(initialToken ? 'confirm' : 'enter_link') // enter_link | confirm | requested | enter_code | success | denied
  const [linkInput,setLinkInput]=useState('')
  const [invite,setInvite]=useState(null)
  const [codeInput,setCodeInput]=useState('')
  const [checking,setChecking]=useState(false)
  const [error,setError]=useState(null)

  function extractToken(raw) {
    const trimmed = raw.trim()
    const match = trimmed.match(/invite=([a-z0-9]+)/i)
    return match ? match[1] : trimmed
  }

  async function lookupInvite(token) {
    setChecking(true); setError(null)
    const { data, error: qErr } = await supabase.from('dependent_invite_codes')
      .select('*, patients:dependent_patient_id(full_name, preferred_name)').eq('link_token', token).maybeSingle()
    setChecking(false)
    if (qErr || !data) { setError("That link doesn't match any invite. Double-check it with whoever shared it."); setStage('enter_link'); return }
    if (new Date(data.expires_at) < new Date()) { setError('This invite link has expired - ask for a new one.'); setStage('enter_link'); return }
    if (data.created_by_guardian_id === guardianId) { setError('This is your own invite link - share it with someone else instead.'); setStage('enter_link'); return }
    setInvite(data)
    setStage('confirm')
  }

  useEffect(() => { if (initialToken) lookupInvite(initialToken) }, [initialToken])

  async function handleRequestAccess() {
    if (!invite || !guardianId) return
    setChecking(true); setError(null)
    const genCode = Math.floor(100000 + Math.random()*900000).toString()
    const { error: updErr } = await supabase.from('dependent_invite_codes').update({
      status: 'requested', claim_requested_at: new Date().toISOString(),
      claim_requested_by_name: guardianName || 'Someone', claim_requested_by_guardian_id: guardianId,
      confirmation_code: genCode, code_expires_at: new Date(Date.now() + 30*60*1000).toISOString(),
    }).eq('id', invite.id).eq('status', 'pending_link') // only from pending_link - can't re-request over an already-live request
    setChecking(false)
    if (updErr) { setError('Could not send the request - it may already be in progress. Try again shortly.'); return }
    setStage('requested')
  }

  async function handleEnterCode() {
    setChecking(true); setError(null)
    const { data, error: qErr } = await supabase.from('dependent_invite_codes').select('*').eq('id', invite.id).maybeSingle()
    setChecking(false)
    if (qErr || !data) { setError('Something went wrong - try again.'); return }
    if (data.status === 'denied') { setStage('denied'); return }
    if (data.status === 'approved') { setError('This request was already completed.'); return }
    if (!data.confirmation_code || data.confirmation_code !== codeInput.trim()) { setError("That code doesn't match. Check it with whoever is sharing it with you."); return }
    if (new Date(data.code_expires_at) < new Date()) { setError('This code has expired - ask the existing guardian to let you request access again.'); return }

    const { error: linkErr } = await supabase.from('dependent_guardians').insert({
      dependent_patient_id: data.dependent_patient_id, guardian_patient_id: guardianId, is_primary: false,
    })
    if (linkErr) { setError(linkErr.code === '23505' ? 'You already have access to this profile.' : 'Could not complete this - try again.'); return }
    await supabase.from('dependent_invite_codes').update({ status: 'approved', used_at: new Date().toISOString(), used_by_guardian_id: guardianId }).eq('id', data.id)
    setStage('success')
  }

  const dependentName = invite?.patients?.preferred_name || invite?.patients?.full_name || 'this profile'

  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',zIndex:60,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'24px',width:'100%',maxWidth:360,textAlign:'center'}}>
        {stage==='enter_link'&&<>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Enter a caregiver invite link</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>Someone already managing a profile shared a link with you - paste it below to request access.</div>
          <input value={linkInput} onChange={e=>setLinkInput(e.target.value)} placeholder="Paste the invite link" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'13px',marginBottom:'14px',boxSizing:'border-box'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} disabled={checking||!linkInput.trim()} onClick={()=>lookupInvite(extractToken(linkInput))}>{checking?'Checking…':'Continue'}</Btn>
        </>}

        {stage==='confirm'&&invite&&<>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Request access to {dependentName}'s profile?</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px',lineHeight:1.5}}>This doesn't grant access yet - the existing guardian will see your request and decide whether to share a confirmation code with you.</div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} disabled={checking} onClick={handleRequestAccess}>{checking?'Sending…':'Request access'}</Btn>
        </>}

        {stage==='requested'&&<>
          <div style={{fontSize:'28px',marginBottom:'8px'}}>{'◇'}</div>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'8px'}}>Request sent</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px',lineHeight:1.5}}>The existing guardian has been notified. Once they share a code with you, enter it below - this screen won't stay open, so come back here from "I have a caregiver invite link" when you have it.</div>
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setStage('enter_code')}>I have the code</Btn>
        </>}

        {stage==='enter_code'&&<>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'6px'}}>Enter the confirmation code</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>Whoever shared the invite link should give you this separately.</div>
          <input value={codeInput} onChange={e=>setCodeInput(e.target.value)} placeholder="6-digit code" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'18px',letterSpacing:'3px',textAlign:'center',marginBottom:'14px',boxSizing:'border-box'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} disabled={checking||codeInput.trim().length<6} onClick={handleEnterCode}>{checking?'Checking…':'Confirm & get access'}</Btn>
        </>}

        {stage==='success'&&<>
          <div style={{fontSize:'28px',marginBottom:'8px'}}>{'✓'}</div>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'8px'}}>You now have access to {dependentName}</div>
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>onRedeemed&&onRedeemed()}>Done</Btn>
        </>}

        {stage==='denied'&&<>
          <div style={{fontSize:'15px',fontWeight:700,marginBottom:'8px'}}>This request was denied</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px',lineHeight:1.5}}>The existing guardian didn't approve this request. If you believe this is a mistake, reach out to them directly.</div>
          <Btn style={{width:'100%'}} onClick={onClose}>Close</Btn>
        </>}
      </div>
    </div>
  )
}

// Revoking guardian access (Oct 23, your call) - only the profile's
// PRIMARY guardian can remove someone else; any guardian can remove
// themselves. Keeps a single clear point of authority rather than
// guardians being able to lock each other out.
function ManageGuardiansModal({ dependent, viewerPatientId, onClose }) {
  const __theme = useContext(ThemeContext)
  const [guardians,setGuardians]=useState([])
  const [loading,setLoading]=useState(true)
  const [error,setError]=useState(null)

  async function load() {
    setLoading(true)
    const { data } = await supabase.from('dependent_guardians')
      .select('*, patients:guardian_patient_id(full_name, preferred_name)')
      .eq('dependent_patient_id', dependent.id).order('is_primary',{ascending:false}).order('added_at',{ascending:true})
    setGuardians(data||[])
    setLoading(false)
  }
  useEffect(() => { load() }, [dependent?.id])

  const viewerRow = guardians.find(g=>g.guardian_patient_id===viewerPatientId)
  const viewerIsPrimary = !!viewerRow?.is_primary

  async function handleRemove(row) {
    setError(null)
    const { error: delErr } = await supabase.from('dependent_guardians').delete().eq('id', row.id)
    if (delErr) { setError('Could not remove - try again.'); return }
    if (row.guardian_patient_id === viewerPatientId) { onClose(); return } // left themselves - nothing left to show
    load()
  }

  return (
    <div onClick={onClose} style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.4)',zIndex:60,display:'flex',alignItems:'center',justifyContent:'center',padding:'20px'}}>
      <div onClick={e=>e.stopPropagation()} style={{background:'#fff',borderRadius:'16px',padding:'24px',width:'100%',maxWidth:360}}>
        <div style={{fontSize:'15px',fontWeight:700,marginBottom:'14px'}}>Guardians for {dependent.preferred_name||dependent.full_name}</div>
        {loading&&<div style={{fontSize:'12px',color:C.textMuted}}>Loading…</div>}
        {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'10px'}}>{error}</div>}
        {!loading&&guardians.map(g=>{
          const isSelf = g.guardian_patient_id === viewerPatientId
          const canRemove = isSelf ? !g.is_primary : viewerIsPrimary
          return (
            <div key={g.id} style={{display:'flex',alignItems:'center',gap:'10px',padding:'8px 0',borderBottom:`0.5px solid ${C.border}`}}>
              <div style={{flex:1,minWidth:0}}>
                <div style={{fontSize:'13px',fontWeight:600}}>{g.patients?.preferred_name||g.patients?.full_name}{isSelf?' (you)':''}</div>
                <div style={{fontSize:'11px',color:C.textMuted}}>{g.is_primary?'Primary guardian':'Guardian'}</div>
              </div>
              {canRemove&&<span onClick={()=>handleRemove(g)} style={{fontSize:'12px',fontWeight:600,color:C.red,cursor:'pointer'}}>{isSelf?'Leave':'Revoke'}</span>}
            </div>
          )
        })}
        <Btn style={{width:'100%',marginTop:'16px'}} onClick={onClose}>Close</Btn>
      </div>
    </div>
  )
}
// Reuses AccountFlow's step-by-step visual shape, but not its HKID +
// selfie identity verification - that exists to prove a STRANGER with no
// prior anchor really is who they claim, which doesn't apply here: the
// parent creating this is already signed in, and the child usually has no
// HKID yet anyway (HK doesn't require one until around age 11). A birth
// certificate upload is the real equivalent proof for this case instead.
// Guardian was never meant to be "kids only" - your call: it's anyone
// you're the caretaker of (a child, but just as much a parent, an elderly
// relative, or a person with a disability). account_type stays 'kids' in
// the DB either way (that's just the locking/avatar mechanism, untouched),
// but the relationship picked here drives copy, the document label, and
// is stored on dependent_relationship purely for display.
const DEPENDENT_RELATIONSHIPS = [
  { value: 'child', label: 'Child', docLabel: 'Birth certificate', docNoun: 'child' },
  { value: 'parent', label: 'Parent', docLabel: 'ID or proof of relationship', docNoun: 'parent' },
  { value: 'elderly', label: 'Elderly relative', docLabel: 'ID or proof of relationship', docNoun: 'relative' },
  { value: 'disabled', label: 'Person with a disability', docLabel: 'ID or proof of relationship', docNoun: 'dependent' },
  { value: 'other', label: 'Other dependent', docLabel: 'ID or proof of relationship', docNoun: 'dependent' },
]

function CreateKidsProfileFlow({ parentPatient, onBack, onComplete }) {
  const __theme = useContext(ThemeContext)
  const [relationship,setRelationship]=useState('child')
  const [form,setForm]=useState({fullName:'',dob:'',sex:''})
  const [certFile,setCertFile]=useState(null)
  // Hard block per your call: if this would push the real dependent
  // count past what's actually paid for, this stops BEFORE creating the
  // row rather than letting it through - null until checked, then either
  // false or {depCount, paidCount} if blocked.
  const [guardianBlock,setGuardianBlock]=useState(null)
  const [startingGuardianCheckout,setStartingGuardianCheckout]=useState(false)
  async function handlePayForExtraDependent() {
    setStartingGuardianCheckout(true)
    try {
      const res = await fetch('/api/patient/create_guardian_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({ patientId: parentPatient.id }),
      })
      const data = await res.json()
      if (data.status === 'CREATED' && data.paymentUrl) { window.location.href = data.paymentUrl; return }
      if (data.status === 'UPGRADED') {
        // Already subscribed - the extra head(s) were just added to the existing
        // subscription (prorated, invoiced immediately), no checkout redirect needed.
        // Retry creating the profile - it'll pass the paid-count check now.
        setStartingGuardianCheckout(false)
        setGuardianBlock(null)
        await handleSubmit()
        return
      }
      setGuardianBlock(b => ({ ...b, error: data.message || 'Could not start checkout.' }))
    } finally {
      setStartingGuardianCheckout(false)
    }
  }
  // Real gap from your feedback: "disabled" used to only exist as its own
  // relationship category, with no way to flag a CHILD (or parent, etc.)
  // who's also disabled without mis-labeling their relationship just to
  // reach the discount. A separate declaration, available on every new
  // profile regardless of relationship - the Guardian discount checks
  // this flag, not the relationship picker. Proof is required (not
  // optional like the relationship doc above) since this one gates real
  // money off a subscription.
  const [isDisabled,setIsDisabled]=useState(false)
  const [disabilityProofFile,setDisabilityProofFile]=useState(null)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)
  const rel = DEPENDENT_RELATIONSHIPS.find(r=>r.value===relationship) || DEPENDENT_RELATIONSHIPS[0]

  async function handleSubmit() {
    if (relationship==='child' && !certFile) { setError('Birth certificate is required for a child profile.'); return }
    setSaving(true); setError(null)
    try {
      const [{ data: guardian }, { count: depCount }] = await Promise.all([
        supabase.from('patients').select('guardian_paid_profile_count, guardian_subscription_active, guardian_subscription_expires_at').eq('id', parentPatient.id).maybeSingle(),
        supabase.from('patients').select('id', { count: 'exact', head: true }).eq('parent_patient_id', parentPatient.id),
      ])
      const { paidCount, needsPackage } = guardianEffectivePaidCount(guardian)
      if ((depCount||0) >= GUARDIAN_MAX_DEPENDENTS) {
        setSaving(false)
        setError(`This Guardian account already has ${GUARDIAN_MAX_DEPENDENTS} dependents, the maximum allowed on one account.`)
        return
      }
      if ((depCount||0)+1 > paidCount) {
        setSaving(false)
        setGuardianBlock({ depCount: (depCount||0)+1, paidCount, needsPackage })
        return
      }
      const medsaId = 'MDS-' + Math.floor(10000+Math.random()*89999) + '-HK'
      const { data: child, error: insErr } = await supabase.from('patients').insert({
        medsa_id: medsaId, full_name: form.fullName, date_of_birth: form.dob, sex: form.sex||null,
        account_type: 'kids', parent_patient_id: parentPatient.id, registration_path: 'guardian_created',
        dependent_relationship: relationship, is_disabled: isDisabled,
      }).select().maybeSingle()
      if (insErr) throw insErr
      // Multi-guardian access (Oct 22) - the creator always becomes the
      // primary guardian here. A SECOND caregiver (e.g. the other parent,
      // or a grandparent helping out) gets added later via an invite
      // code (see InviteGuardianModal/RequestDependentAccessFlow below), not by
      // creating their own separate profile for the same child.
      await supabase.from('dependent_guardians').insert({
        dependent_patient_id: child.id, guardian_patient_id: parentPatient.id,
        is_primary: true, relationship,
      })
      if (certFile) {
        const path = `${medsaId}/dependent-doc-${Date.now()}-${certFile.name}`
        // Real bug found live-testing: this upload's result was never
        // checked, so a failed upload (missing bucket, size limit, etc)
        // still went on to insert the attachment row and mark the child's
        // birth_certificate_attachment_id as set - a "successful" record
        // with no actual file behind it. Now it throws into the same
        // catch block as every other step here instead of pretending.
        const { error: upErr } = await supabase.storage.from('id-verification').upload(path, certFile)
        if (upErr) throw new Error(`Could not upload the certificate - ${upErr.message}`)
        const { data: att } = await supabase.from('medical_record_attachments').insert({
          patient_id: child.id, category: relationship==='child' ? 'birth_certificate' : 'dependent_relationship_doc', file_url: path, file_name: certFile.name, verification_status: 'unverified',
        }).select().maybeSingle()
        if (att) await supabase.from('patients').update({ birth_certificate_attachment_id: att.id }).eq('id', child.id)
      }
      if (isDisabled && disabilityProofFile) {
        const path = `${medsaId}/disability-proof-${Date.now()}-${disabilityProofFile.name}`
        const { error: upErr } = await supabase.storage.from('id-verification').upload(path, disabilityProofFile)
        if (upErr) throw new Error(`Could not upload the disability proof - ${upErr.message}`)
        const { data: att } = await supabase.from('medical_record_attachments').insert({
          patient_id: child.id, category: 'disability_proof', file_url: path, file_name: disabilityProofFile.name, verification_status: 'unverified',
        }).select().maybeSingle()
        if (att) await supabase.from('patients').update({ disability_proof_attachment_id: att.id }).eq('id', child.id)
      }
      onComplete(child)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  if (guardianBlock) return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div onClick={onBack} style={{fontSize:'13px',color:__theme.accent,cursor:'pointer',marginBottom:'20px'}}>← Back</div>
        <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>{guardianBlock.needsPackage?'This needs a Medsa Guardian subscription first':'This Guardian plan needs an extra profile first'}</div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>{guardianBlock.needsPackage
          ? "Only your first dependent is free - managing more than one needs the Medsa Guardian package (up to 4 profiles)."
          : `This would be profile #${guardianBlock.depCount} under this account, but only ${guardianBlock.paidCount} are currently paid for. Add this profile to the plan first (+HK$320/yr) before creating it.`}</div>
        {guardianBlock.error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{guardianBlock.error}</div>}
        <div style={{display:'flex',gap:'8px'}}>
          <Btn style={{flex:1}} onClick={()=>setGuardianBlock(null)}>Not now</Btn>
          <Btn variant="primary" style={{flex:1}} disabled={startingGuardianCheckout} onClick={handlePayForExtraDependent}>{startingGuardianCheckout?'Starting…':'Add & pay'}</Btn>
        </div>
      </div>
    </div>
  )

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        <div onClick={onBack} style={{fontSize:'13px',color:__theme.accent,cursor:'pointer',marginBottom:'20px'}}>← Back</div>
        <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Add a dependent profile</div>
        <div style={{fontSize:'13px',color:C.textSub,marginBottom:'14px',lineHeight:1.5}}>Medsa Guardian covers anyone you're the caretaker of - a child, a parent, an elderly relative, or someone with a disability.</div>
        <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'6px'}}>Relationship</div>
        <select value={relationship} onChange={e=>setRelationship(e.target.value)} style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box',marginBottom:'14px',background:'#fff'}}>
          {DEPENDENT_RELATIONSHIPS.map(r=><option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <div style={{display:'flex',flexDirection:'column',gap:'10px',marginBottom:'14px'}}>
          <input value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})} placeholder={`${rel.label}'s full name`} style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
          <input value={form.dob} onChange={e=>setForm({...form,dob:e.target.value})} type="date" max={new Date().toISOString().slice(0,10)} placeholder="Date of birth" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
          <select value={form.sex} onChange={e=>setForm({...form,sex:e.target.value})} style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box',background:'#fff'}}>
            <option value="">{relationship==='child'?'Sex (needed for WHO growth charts)':'Sex (optional)'}</option>
            <option value="male">Male</option>
            <option value="female">Female</option>
          </select>
        </div>
        {/* Birth certificate is now required for a child profile - it's
            the one document this app ever anchors a dependent's identity
            to before they have their own HKID (see HkidReminderBanner),
            so "optional, add later" left that identity check unverified
            indefinitely for exactly the profiles that need it most. Every
            other relationship's doc stays optional, unchanged. */}
        <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'6px'}}>{rel.docLabel}{relationship==='child'?' (required)':' (optional, can add later)'}</div>
        <input type="file" accept="image/*,application/pdf" onChange={e=>setCertFile(e.target.files[0])} style={{width:'100%',marginBottom:'20px'}}/>

        <div onClick={()=>setIsDisabled(d=>!d)} style={{display:'flex',alignItems:'flex-start',gap:'10px',cursor:'pointer',marginBottom:isDisabled?'10px':'20px'}}>
          <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${isDisabled?__theme.accent:C.border}`,background:isDisabled?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{isDisabled?'✓':''}</div>
          <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.5}}>This dependent has a disability <span style={{color:C.textMuted}}>(qualifies this account for 50% off Medsa Guardian - proof required)</span></div>
        </div>
        {isDisabled&&<div style={{marginBottom:'20px'}}>
          <div style={{fontSize:'12px',color:C.textMuted,marginBottom:'6px'}}>Proof of disability (required for the discount)</div>
          <input type="file" accept="image/*,application/pdf" onChange={e=>setDisabilityProofFile(e.target.files[0])} style={{width:'100%'}}/>
        </div>}

        {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
        <Btn variant="primary" style={{width:'100%'}} onClick={handleSubmit} disabled={saving||!form.fullName||!form.dob||(relationship==='child'&&(!form.sex||!certFile))||(isDisabled&&!disabilityProofFile)}>{saving?'Creating…':'Create profile'}</Btn>
      </div>
    </div>
  )
}

function SignUpGate({ onComplete, onSkipDemo }) {
  const [mode,setMode]=useState(null) // null | 'account'

  if (!mode) return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380,textAlign:'center'}}>
        <MedsaLogo height={28}/>
        <div style={{fontSize:'14px',color:C.textSub,margin:'16px 0 28px'}}>Get started with your health passport</div>
        <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
          <Card onClick={()=>setMode('login')} style={{padding:'18px',textAlign:'left'}}>
            <div style={{fontSize:'14px',fontWeight:600,marginBottom:'4px'}}>I've already got an account</div>
            <div style={{fontSize:'12px',color:C.textSub}}>Log back in with your HKID and phone number</div>
          </Card>
          <Card onClick={()=>setMode('account')} style={{padding:'18px',textAlign:'left'}}>
            <div style={{fontSize:'14px',fontWeight:600,marginBottom:'4px'}}>Create an account</div>
            <div style={{fontSize:'12px',color:C.textSub}}>Whether or not a clinic already has your record - one flow either way</div>
          </Card>
        </div>
        {onSkipDemo&&<div onClick={onSkipDemo} style={{marginTop:'20px',fontSize:'12px',color:C.textMuted,cursor:'pointer'}}>View demo instead →</div>}
      </div>
    </div>
  )

  if (mode==='login') return <LoginFlow onBack={()=>setMode(null)} onComplete={onComplete}/>
  return <AccountFlow onBack={()=>setMode(null)} onComplete={onComplete}/>
}

// Every real table that references patient_id - if a new one gets added
// later, it needs adding here too, or its rows would be silently orphaned
// (left pointing at a deleted duplicate) rather than merged. Shared by
// AccountFlow's claim branch, same table list ClaimProfileFlow used to
// carry on its own before the two flows merged.
const PATIENT_LINKED_TABLES = [
  'medical_records','conditions','allergies','medications','appointments',
  'agent_policies','appointment_intake','clinic_queue','insurance_claims',
  'order_escalations','patient_messages','patient_share_links',
  'surgery_bookings','transactions','treatment_plans','verbal_orders',
]

// Replaces the old ClaimProfileFlow + SelfRegisterFlow split (your call,
// Oct 22 - "I don't know why there are two flows"). One real-identity
// pipeline for everyone: pick a verification method, enter basic info,
// verify, confirm a contact method with a code - the system figures out
// on its own whether this activates a clinic-created record (the old
// "claim" case), requests recovery of an existing self-registered one,
// or creates a new one, rather than making the person pre-sort
// themselves into the right door.
//
// Two verification methods:
// - iAM Smart (gated by IAM_SMART_ENABLED in lib/featureFlags.js - off
//   until the DPO/Cyberport Sandbox registration is in hand, a business
//   step only the account owner can do). Once live, this is the fast
//   path: biometric auth IS the liveness proof, e-ME auto-fills name/
//   DOB/gender/contact, no separate HKID photo or selfie needed.
// - Manual (HKID photo + selfie): real liveness/face-match needs a paid
//   KYC vendor that isn't contracted yet, so this is reviewed by Medsa
//   staff for now, same honest gap as the old flow had - not a step
//   back, just not yet automated.
//
// The old claim_code (a secret a clinic had to text out separately) is
// retired as a requirement: once real HKID + document + selfie
// verification is mandatory for everyone, that's already stronger proof
// of identity than a shared code ever was. A clinic-issued code still on
// an old unclaimed record is simply ignored, not required.
function AccountFlow({ onBack, onComplete }) {
  const __theme = useContext(ThemeContext)
  const [step,setStep]=useState('method') // method | iam_smart_pending | form | id_upload | selfie | otp | pending
  const [form,setForm]=useState({fullName:'',dob:'',hkid:'',phone:'',email:''})
  const [isDisabled,setIsDisabled]=useState(false)
  const [idFile,setIdFile]=useState(null)
  const [selfieFile,setSelfieFile]=useState(null)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState(null)
  const [checkingHkid,setCheckingHkid]=useState(false)
  // null | {patientId, kind:'claim'} | {patientId, kind:'recovery'}
  // 'claim' = an unclaimed clinic-created record (used to need
  // ClaimProfileFlow's separate door + a claim_code). 'recovery' = an
  // already-claimed/self-registered account (the old SelfRegisterFlow
  // "recovery" case). Both now discovered the same way, from the same
  // form, rather than requiring the person to already know which applies.
  const [matched,setMatched]=useState(null)
  const [otpChannel,setOtpChannel]=useState(null) // 'sms' | 'email'
  const [otpSentCode,setOtpSentCode]=useState(null) // demo-visible, no live SMS/email provider yet
  const [otpInput,setOtpInput]=useState('')
  const [otpError,setOtpError]=useState(null)
  const [otpSending,setOtpSending]=useState(false)
  const [otpVerifying,setOtpVerifying]=useState(false)
  const [claimResult,setClaimResult]=useState(null) // the record once a claim finishes, before onComplete

  async function handleContinueFromForm() {
    setCheckingHkid(true)
    setError(null)
    const hkidValue = form.hkid.trim()
    const [{ data: unclaimed }, { data: existing }] = await Promise.all([
      supabase.from('patients').select('id').eq('hkid', hkidValue).is('claimed_at', null).not('registration_path','is',null).limit(1).maybeSingle(),
      supabase.from('patients').select('id').eq('hkid', hkidValue).or('claimed_at.not.is.null,registration_path.eq.self_registered').limit(1).maybeSingle(),
    ])
    setCheckingHkid(false)
    if (unclaimed) setMatched({ patientId: unclaimed.id, kind:'claim' })
    else if (existing) setMatched({ patientId: existing.id, kind:'recovery' })
    else setMatched(null)
    setStep('id_upload')
  }

  async function sendOtp() {
    const contact = otpChannel==='email' ? form.email.trim() : form.phone.trim()
    if (!contact) return
    setOtpSending(true); setOtpError(null)
    const genCode = Math.floor(100000 + Math.random()*900000).toString()
    const { error: insErr } = await supabase.from('patient_signup_otps').insert({
      contact, channel: otpChannel, code: genCode,
      expires_at: new Date(Date.now() + 10*60*1000).toISOString(),
    })
    setOtpSending(false)
    if (insErr) { setOtpError('Could not send a code - try again.'); return }
    setOtpSentCode(genCode) // no live SMS/email provider connected yet - same honest gap as send_clinic_otp.js
  }

  async function verifyOtp() {
    const contact = otpChannel==='email' ? form.email.trim() : form.phone.trim()
    setOtpVerifying(true); setOtpError(null)
    const { data, error: qErr } = await supabase.from('patient_signup_otps').select('*')
      .eq('contact', contact).eq('code', otpInput.trim()).is('verified_at', null)
      .order('created_at',{ascending:false}).limit(1).maybeSingle()
    if (qErr || !data) { setOtpVerifying(false); setOtpError('That code doesn\'t match. Check it and try again.'); return }
    if (new Date(data.expires_at) < new Date()) { setOtpVerifying(false); setOtpError('This code has expired - request a new one.'); return }
    await supabase.from('patient_signup_otps').update({ verified_at: new Date().toISOString() }).eq('id', data.id)
    setOtpVerifying(false)
    await finishSubmit()
  }

  async function finishSubmit() {
    setSaving(true)
    setError(null)
    try {
      const idFolder = matched ? `${matched.kind}-${matched.patientId}` : ('MDS-' + Math.floor(10000+Math.random()*89999) + '-HK')
      let idPath = null, selfiePath = null
      if (idFile) {
        idPath = `${idFolder}/id-${Date.now()}-${idFile.name}`
        const { error: upErr } = await supabase.storage.from('id-verification').upload(idPath, idFile)
        if (upErr) throw new Error(`Could not upload your ID document - ${upErr.message}`)
      }
      if (selfieFile) {
        selfiePath = `${idFolder}/selfie-${Date.now()}-${selfieFile.name}`
        const { error: upErr } = await supabase.storage.from('id-verification').upload(selfiePath, selfieFile)
        if (upErr) throw new Error(`Could not upload your selfie - ${upErr.message}`)
      }

      if (matched?.kind === 'claim') {
        // Stronger proof than the old claim_code ever was (real HKID +
        // document + selfie + confirmed contact, not just a shared
        // secret), so the clinic's claim_code is no longer required -
        // just overwritten/ignored if one was still sitting on the row.
        await supabase.from('patients').update({
          registration_path: 'claimed', claimed_at: new Date().toISOString(), claim_code: null,
          phone: form.phone.trim() || null, email: form.email.trim() || null,
          identity_verification_method: 'manual_pending', contact_verified_at: new Date().toISOString(),
          id_document_path: idPath, selfie_verification_path: selfiePath, is_disabled: isDisabled,
        }).eq('id', matched.patientId)
        // Any other row sharing this HKID is the same real person,
        // registered separately at a different institution before ever
        // claiming - gather it into the one real profile.
        const { data: duplicates } = await supabase.from('patients').select('id')
          .eq('hkid', form.hkid.trim()).neq('id', matched.patientId).is('claimed_at', null)
        for (const dup of (duplicates||[])) {
          for (const table of PATIENT_LINKED_TABLES) {
            await supabase.from(table).update({ patient_id: matched.patientId }).eq('patient_id', dup.id)
          }
          await supabase.from('patients').delete().eq('id', dup.id)
        }
        const { data: claimed } = await supabase.from('patients').select('*').eq('id', matched.patientId).maybeSingle()
        setSaving(false)
        setClaimResult({ record: claimed, mergedCount: (duplicates||[]).length })
        setStep('pending')
        return
      }

      if (matched?.kind === 'recovery') {
        // Doesn't touch the existing account at all yet - a human has to
        // actually compare this against what's on file and approve it
        // first (see medsa-admin's Account Recovery tab). Never signs
        // them into the existing account here.
        const { error: recErr } = await supabase.from('account_recovery_requests').insert({
          patient_id: matched.patientId, hkid: form.hkid.trim(), new_phone: form.phone.trim() || null,
          id_document_path: idPath, selfie_verification_path: selfiePath, status: 'pending',
        })
        if (recErr) throw recErr
        setSaving(false)
        setStep('pending')
        return
      }

      const medsaId = idFolder
      const { data, error: insErr } = await supabase.from('patients').insert({
        medsa_id: medsaId,
        full_name: form.fullName,
        date_of_birth: form.dob,
        hkid: form.hkid,
        phone: form.phone.trim() || null,
        email: form.email.trim() || null,
        registration_path: 'self_registered',
        id_verification_status: 'pending',
        identity_verification_method: 'manual_pending',
        contact_verified_at: new Date().toISOString(),
        id_document_path: idPath,
        selfie_verification_path: selfiePath,
        is_disabled: isDisabled,
      }).select().single()
      // 23505 is the backstop database constraint catching a race the
      // check in handleContinueFromForm can't - two signups for the
      // same HKID at the exact same moment.
      if (insErr?.code === '23505') { setError('You already have a Medsa account under this HKID. Go back and log in.'); setSaving(false); return }
      if (insErr) throw insErr
      setSaving(false)
      setStep('pending')
      setTimeout(()=>onComplete(data), 2500) // demo only - real flow waits for actual verification result
    } catch (e) {
      setSaving(false)
      setError(e.message)
    }
  }

  return (
    <div style={{minHeight:'100vh',background:C.beige,display:'flex',alignItems:'center',justifyContent:'center',padding:'40px 20px'}}>
      <div style={{width:'100%',maxWidth:380}}>
        {step!=='pending'&&<div onClick={step==='method'?onBack:()=>setStep('method')} style={{fontSize:'13px',color:__theme.accent,cursor:'pointer',marginBottom:'20px'}}>← Back</div>}

        {step==='method'&&<>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Verify your identity</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>This protects your medical information - whether this activates a clinic's existing record for you or creates a new one, you'll go through the same real check either way.</div>
          <div style={{display:'flex',flexDirection:'column',gap:'10px'}}>
            <Card onClick={()=>setStep(IAM_SMART_ENABLED ? 'iam_smart_redirect' : 'iam_smart_pending')} style={{padding:'18px',textAlign:'left',opacity:IAM_SMART_ENABLED?1:0.7}}>
              <div style={{fontSize:'14px',fontWeight:600,marginBottom:'4px'}}>Continue with iAM Smart{!IAM_SMART_ENABLED&&<span style={{fontWeight:400,color:C.textMuted}}> - coming soon</span>}</div>
              <div style={{fontSize:'12px',color:C.textSub}}>Hong Kong's government digital ID - fastest, no separate photo/selfie needed</div>
            </Card>
            <Card onClick={()=>setStep('form')} style={{padding:'18px',textAlign:'left'}}>
              <div style={{fontSize:'14px',fontWeight:600,marginBottom:'4px'}}>Verify with ID documents</div>
              <div style={{fontSize:'12px',color:C.textSub}}>A photo of your HKID and a selfie</div>
            </Card>
          </div>
        </>}

        {step==='iam_smart_pending'&&<div style={{textAlign:'center'}}>
          <div style={{fontSize:'36px',marginBottom:'12px'}}>&#9671;</div>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>iAM Smart isn't connected yet</div>
          <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6,marginBottom:'20px'}}>Medsa is working on this - for now, please verify with your ID documents instead. It's just as secure, one extra step.</div>
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setStep('form')}>Verify with ID documents</Btn>
        </div>}

        {/* Unreachable while IAM_SMART_ENABLED is false (see the Card
            above) - placeholder for the real OAuth 2.0 redirect once the
            DPO/Cyberport Sandbox registration is in hand and a real
            client ID/endpoints are wired in. The callback would land
            back here with e-ME's name/DOB/gender/contact already
            verified, skipping straight to the HKID-match check (same
            handleContinueFromForm logic) with no document photo or
            selfie needed - the biometric auth that just happened is
            already the liveness proof. */}
        {step==='iam_smart_redirect'&&<div style={{textAlign:'center'}}>
          <div style={{fontSize:'13px',color:C.textMuted}}>Redirecting to iAM Smart…</div>
        </div>}

        {step==='form'&&<>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Your details</div>
          <div style={{display:'flex',flexDirection:'column',gap:'10px',marginBottom:'20px'}}>
            <input value={form.fullName} onChange={e=>setForm({...form,fullName:e.target.value})} placeholder="Full name (as on ID)" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
            <input value={form.dob} onChange={e=>setForm({...form,dob:e.target.value})} placeholder="Date of birth (YYYY-MM-DD)" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
            <input value={form.hkid} onChange={e=>setForm({...form,hkid:e.target.value})} placeholder="HKID" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
            <input value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})} placeholder="Phone number" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
            <input value={form.email} onChange={e=>setForm({...form,email:e.target.value})} placeholder="Email (optional, for the confirmation code)" style={{border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'14px',boxSizing:'border-box'}}/>
          </div>
          <div onClick={()=>setIsDisabled(d=>!d)} style={{display:'flex',alignItems:'flex-start',gap:'10px',cursor:'pointer',marginBottom:'20px'}}>
            <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${isDisabled?__theme.accent:C.border}`,background:isDisabled?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0,marginTop:'1px'}}>{isDisabled?'✓':''}</div>
            <div style={{fontSize:'12.5px',color:C.text,lineHeight:1.5}}>I have a disability <span style={{color:C.textMuted}}>(for your records only - this doesn't change anything about your account)</span></div>
          </div>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={handleContinueFromForm} disabled={checkingHkid||!form.fullName||!form.dob||!form.hkid||!form.phone}>{checkingHkid?'Checking…':'Continue'}</Btn>
        </>}

        {step==='id_upload'&&<>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>{matched?.kind==='claim'?'A clinic already has your record':matched?.kind==='recovery'?'Verify identity':'Upload your ID'}</div>
          {matched?.kind==='claim'&&<div style={{background:C.blueLight,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',color:C.textSub,lineHeight:1.5}}>This HKID matches a record a clinic already created for you. Verifying below activates it under your own login - your health record is immediately portable across any Medsa-connected clinic.</div>}
          {matched?.kind==='recovery'&&<div style={{background:C.blueLight,border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'12px',color:C.textSub,lineHeight:1.5}}>This HKID already has a Medsa account. We'll compare your ID/selfie against what's on file and, once approved, update the phone number on that account to the one you entered - you won't get a new account.</div>}
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>A clear photo of your HKID card, both sides if possible.</div>
          <input type="file" accept="image/*" onChange={e=>setIdFile(e.target.files[0])} style={{width:'100%',marginBottom:'20px'}}/>
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>setStep('selfie')} disabled={!idFile}>Continue</Btn>
        </>}

        {step==='selfie'&&<>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Take a selfie</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>This confirms the person {matched?.kind==='recovery'?'recovering this account':matched?.kind==='claim'?'activating this record':'registering'} matches the ID provided.</div>
          <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'16px',fontSize:'11px',color:C.amber,lineHeight:1.5}}>
            &#9671; Real liveness/anti-spoofing matching needs a connected verification vendor - not contracted yet, so this step captures the photo and {matched?'a Medsa staff member reviews it against the original':'is reviewed by Medsa staff for now'}.
          </div>
          <input type="file" accept="image/*" capture="user" onChange={e=>setSelfieFile(e.target.files[0])} style={{width:'100%',marginBottom:'20px'}}/>
          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>{setOtpChannel(form.email.trim()?'email':'sms');setStep('otp')}} disabled={!selfieFile}>Continue</Btn>
        </>}

        {step==='otp'&&<>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'6px'}}>Confirm it's really you</div>
          <div style={{fontSize:'13px',color:C.textSub,marginBottom:'16px',lineHeight:1.5}}>One last step - we'll send a code to confirm you actually own this contact method.</div>
          {(form.phone.trim()&&form.email.trim())&&<div style={{display:'flex',gap:'8px',marginBottom:'14px'}}>
            <Btn style={{flex:1,...(otpChannel==='sms'?{background:__theme.accent,color:'#fff'}:{})}} onClick={()=>{setOtpChannel('sms');setOtpSentCode(null)}}>Text</Btn>
            <Btn style={{flex:1,...(otpChannel==='email'?{background:__theme.accent,color:'#fff'}:{})}} onClick={()=>{setOtpChannel('email');setOtpSentCode(null)}}>Email</Btn>
          </div>}
          {!otpSentCode&&<Btn variant="primary" style={{width:'100%',marginBottom:'14px'}} disabled={otpSending} onClick={sendOtp}>{otpSending?'Sending…':`Send code to my ${otpChannel==='email'?'email':'phone'}`}</Btn>}
          {otpSentCode&&<>
            <div style={{background:C.amberLight,border:`0.5px solid ${C.amber}`,borderRadius:'10px',padding:'12px 14px',marginBottom:'14px',fontSize:'11px',color:C.amber,lineHeight:1.5}}>
              &#9671; No live SMS/email provider connected yet - your code is <strong>{otpSentCode}</strong>, shown here instead of actually sent.
            </div>
            <input value={otpInput} onChange={e=>setOtpInput(e.target.value)} placeholder="6-digit code" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'10px',padding:'12px 14px',fontSize:'18px',letterSpacing:'3px',textAlign:'center',marginBottom:'14px',boxSizing:'border-box'}}/>
            {otpError&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{otpError}</div>}
            <Btn variant="primary" style={{width:'100%'}} disabled={otpVerifying||saving||otpInput.trim().length<6} onClick={verifyOtp}>{otpVerifying||saving?'Confirming…':'Confirm & finish'}</Btn>
          </>}
        </>}

        {step==='pending'&&matched?.kind==='claim'&&claimResult&&<div style={{textAlign:'center'}}>
          <div style={{fontSize:'36px',marginBottom:'12px'}}>{'✓'}</div>
          <div style={{fontSize:'18px',fontWeight:700,marginBottom:'8px'}}>Profile claimed</div>
          {claimResult.mergedCount>0
            ? <div style={{fontSize:'13px',color:C.textSub,marginBottom:'24px',lineHeight:1.5}}>We also found {claimResult.mergedCount} other record{claimResult.mergedCount>1?'s':''} under your HKID from other visits before you claimed - everything's been gathered into this one profile.</div>
            : <div style={{fontSize:'13px',color:C.textSub,marginBottom:'24px',lineHeight:1.5}}>Your health record is now yours - portable across any Medsa-connected clinic.</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={()=>onComplete(claimResult.record)}>Continue</Btn>
        </div>}
        {step==='pending'&&matched?.kind==='recovery'&&<div style={{textAlign:'center'}}>
          <div style={{fontSize:'36px',marginBottom:'12px'}}>&#9671;</div>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>Recovery request submitted</div>
          <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6,marginBottom:'20px'}}>A Medsa staff member will compare this against your account's original ID and selfie. Once approved, you'll be able to log in with your new phone number.</div>
          <Btn variant="primary" style={{width:'100%'}} onClick={onBack}>Back to start</Btn>
        </div>}
        {step==='pending'&&!matched&&<div style={{textAlign:'center'}}>
          <div style={{fontSize:'36px',marginBottom:'12px'}}>&#9671;</div>
          <div style={{fontSize:'17px',fontWeight:700,marginBottom:'8px'}}>Verification submitted</div>
          <div style={{fontSize:'13px',color:C.textSub,lineHeight:1.6}}>Your documents are being reviewed. This usually takes a short while - continuing to your account now for this demo.</div>
        </div>}
      </div>
    </div>
  )
}

// ── SHARE FOR THIS VISIT — expiring, consent-scoped code for a non-Medsa clinic ──
// The permanent QR still works instantly for participating clinics. This is
// the separate mechanism for a clinic with no Medsa system at all: the
// patient picks exactly what to disclose for this specific visit, generates
// a short code with an expiry, and hands it to the clinic themselves - the
// clinic then enters it on a public, non-authenticated page to view (and
// download) just that tier of information.
function ExternalRequestModal({ request, records=[], onDone }) {
  const __theme = useContext(ThemeContext)
  const [selectedIds, setSelectedIds] = useState(new Set())
  const [submitting, setSubmitting] = useState(false)

  if (!request) return null

  function toggle(id) {
    setSelectedIds(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next })
  }

  async function handleSend() {
    setSubmitting(true)
    await supabase.from('external_share_requests').update({
      status: 'fulfilled', bundled_record_ids: Array.from(selectedIds), responded_at: new Date().toISOString(),
    }).eq('id', request.id)
    setSubmitting(false)
    onDone()
  }

  async function handleDecline() {
    setSubmitting(true)
    await supabase.from('external_share_requests').update({ status: 'declined', responded_at: new Date().toISOString() }).eq('id', request.id)
    setSubmitting(false)
    onDone()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}}>
      <div style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'24px',maxHeight:'85vh',overflowY:'auto'}}>
        <div style={{fontSize:'16px',fontWeight:700,marginBottom:'6px'}}>{request.clinic_name} is requesting your records</div>
        <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px'}}>Registration: {request.clinic_registration_number}. Choose what to share.</div>
        <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'18px',maxHeight:280,overflowY:'auto'}}>
          {records.map(r=>(
            <div key={r.id} onClick={()=>toggle(r.id)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:C.card,borderRadius:'8px',cursor:'pointer'}}>
              <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${selectedIds.has(r.id)?__theme.accent:C.border}`,background:selectedIds.has(r.id)?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0}}>{selectedIds.has(r.id)?'\u2713':''}</div>
              <div style={{fontSize:'13px'}}>{r.title} - {r.date_of_record}</div>
            </div>
          ))}
          {records.length===0&&<div style={{fontSize:'12px',color:C.textMuted}}>No records on file to share.</div>}
        </div>
        <div style={{display:'flex',gap:'8px'}}>
          <button onClick={handleDecline} disabled={submitting} style={{flex:1,padding:'12px',background:C.card,border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer'}}>Decline</button>
          <button onClick={handleSend} disabled={submitting||selectedIds.size===0} style={{flex:1,padding:'12px',background:__theme.accent,color:'#fff',border:'none',borderRadius:'10px',fontWeight:600,cursor:'pointer',opacity:selectedIds.size===0?0.5:1}}>{submitting?'Sending...':'Send'}</button>
        </div>
      </div>
    </div>
  )
}

function ShareForVisitModal({ open, onClose, patient, recordIds=null }) {
  const __theme = useContext(ThemeContext)
  const [tiers,setTiers]=useState({ allergies:true, conditions:true, medications:true, vaccinations:false, fullHistory:false })
  const [reason,setReason]=useState('')
  const [expiryMinutes,setExpiryMinutes]=useState(60)
  const [saving,setSaving]=useState(false)
  const [generatedCode,setGeneratedCode]=useState(null)
  const [error,setError]=useState(null)

  if (!open) return null

  function toggleTier(key) { setTiers({...tiers,[key]:!tiers[key]}) }

  async function handleGenerate() {
    setSaving(true)
    setError(null)
    try {
      const medsaId = patient?.medsa_id
      const { data: patientRow } = await supabase.from('patients').select('id').eq('medsa_id', medsaId).maybeSingle()
      if (!patientRow) throw new Error('Could not find your profile - try again in a moment.')

      const code = Math.random().toString(36).slice(2,8).toUpperCase()
      const expiresAt = new Date(Date.now() + expiryMinutes*60*1000).toISOString()

      const { error: insErr } = await supabase.from('patient_share_links').insert({
        patient_id: patientRow.id,
        code,
        include_allergies: tiers.allergies,
        include_conditions: tiers.conditions,
        include_medications: tiers.medications,
        include_vaccinations: tiers.vaccinations,
        include_full_history: tiers.fullHistory,
        reason_note: reason || null,
        expires_at: expiresAt,
        record_ids: recordIds && recordIds.length>0 ? recordIds : null,
      })
      if (insErr) throw insErr
      setGeneratedCode(code)
    } catch (e) {
      setError(e.message)
    } finally {
      setSaving(false)
    }
  }

  function handleClose() {
    setGeneratedCode(null); setReason(''); setError(null)
    onClose()
  }

  return (
    <div style={{position:'fixed',inset:0,background:'rgba(0,0,0,0.5)',zIndex:300,display:'flex',alignItems:'flex-end',justifyContent:'center'}} onClick={handleClose}>
      <div onClick={e=>e.stopPropagation()} style={{background:C.cream,borderRadius:'20px 20px 0 0',width:'100%',maxWidth:440,padding:'24px',maxHeight:'85vh',overflowY:'auto'}}>
        {!generatedCode ? <>
          <div style={{fontSize:'16px',fontWeight:700,marginBottom:'6px'}}>Share for this visit</div>
          <div style={{fontSize:'12px',color:C.textSub,marginBottom:'18px',lineHeight:1.5}}>For a clinic that doesn't use Medsa. Choose what to share - a routine visit needs less than something like a vaccination.</div>

          {recordIds?.length>0 ? (
            <div style={{background:__theme.accentXLight,border:`0.5px solid ${__theme.accent}`,borderRadius:'8px',padding:'12px 14px',marginBottom:'16px',fontSize:'13px',color:__theme.accent}}>Sharing {recordIds.length} selected record{recordIds.length>1?'s':''}.</div>
          ) : (
          <div style={{display:'flex',flexDirection:'column',gap:'8px',marginBottom:'16px'}}>
            {[
              {key:'allergies',label:'Allergies'},
              {key:'conditions',label:'Active conditions'},
              {key:'medications',label:'Current medications'},
              {key:'vaccinations',label:'Vaccination history'},
              {key:'fullHistory',label:'Full medical history'},
            ].map(item=>(
              <div key={item.key} onClick={()=>toggleTier(item.key)} style={{display:'flex',alignItems:'center',gap:'10px',padding:'10px 12px',background:C.card,borderRadius:'8px',cursor:'pointer'}}>
                <div style={{width:18,height:18,borderRadius:'4px',border:`1.5px solid ${tiers[item.key]?__theme.accent:C.border}`,background:tiers[item.key]?__theme.accent:'#fff',display:'flex',alignItems:'center',justifyContent:'center',fontSize:'11px',color:'#fff',flexShrink:0}}>{tiers[item.key]?'\u2713':''}</div>
                <span style={{fontSize:'13px'}}>{item.label}</span>
              </div>
            ))}
          </div>
          )}

          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'4px'}}>What's this visit for? (optional, for your own reference)</div>
          <input value={reason} onChange={e=>setReason(e.target.value)} placeholder="e.g. Flu vaccination" style={{width:'100%',border:`0.5px solid ${C.border}`,borderRadius:'8px',padding:'10px 12px',fontSize:'13px',marginBottom:'16px',boxSizing:'border-box'}}/>

          <div style={{fontSize:'11px',color:C.textMuted,marginBottom:'6px'}}>Code expires after</div>
          <div style={{display:'flex',gap:'8px',marginBottom:'20px'}}>
            {[[30,'30 min'],[60,'1 hour'],[240,'4 hours']].map(([mins,label])=>(
              <div key={mins} onClick={()=>setExpiryMinutes(mins)} style={{flex:1,padding:'9px',borderRadius:'8px',textAlign:'center',fontSize:'12px',cursor:'pointer',background:expiryMinutes===mins?__theme.accent:C.card,color:expiryMinutes===mins?'#fff':C.textSub}}>{label}</div>
            ))}
          </div>

          {error&&<div style={{fontSize:'12px',color:C.red,marginBottom:'14px'}}>{error}</div>}
          <Btn variant="primary" style={{width:'100%'}} onClick={handleGenerate} disabled={saving}>{saving?'Generating...':'Generate code'}</Btn>
        </> : <>
          <div style={{textAlign:'center'}}>
            <div style={{fontSize:'13px',color:C.textSub,marginBottom:'10px'}}>Give this code to the clinic, or have them scan this</div>
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(`https://medsa.health/share?code=${generatedCode}`)}`}
              alt="QR code to redeem this share code" width={200} height={200}
              style={{marginBottom:'14px',borderRadius:'8px'}}
            />
            <div style={{fontSize:'32px',fontWeight:700,letterSpacing:'4px',color:__theme.accent,marginBottom:'10px'}}>{generatedCode}</div>
            <div style={{fontSize:'12px',color:C.textSub,marginBottom:'20px',lineHeight:1.5}}>Valid for {expiryMinutes>=60?`${expiryMinutes/60} hour(s)`:`${expiryMinutes} minutes`}. They'll enter it at medsa.health/share to view and download what you've chosen to share.</div>
            <Btn variant="primary" style={{width:'100%'}} onClick={handleClose}>Done</Btn>
          </div>
        </>}
      </div>
    </div>
  )
}

export default function PatientApp({ liveData={} }) {
  // All hooks must be declared before any conditional return, unconditionally,
  // in the same order every render - otherwise React throws a hard crash the
  // moment the gate's shown/hidden state changes and the hook count differs
  // between renders. This was the actual cause of the sign-up gate crash.
  const [signedInPatient,setSignedInPatient]=useState(null)
  const [showGate,setShowGate]=useState(true)
  const [switcherOpen,setSwitcherOpen]=useState(false)
  const [creatingKid,setCreatingKid]=useState(null) // null | {parent, guardianRequired}
  // Real bug found live-testing: switching profile (parent <-> a Kids/
  // dependent profile) while on a screen specific to the OLD profile
  // (e.g. the Bump pregnancy log) left `screen` untouched - the app kept
  // rendering that same screen key under the new profile, just re-themed
  // to its color, since nothing here validates a screen key against the
  // profile actually signed in. Always landing on Home after a switch
  // sidesteps that rather than trying to maintain a per-profile allow-list.
  // Real bug found live-testing: switching back to the main (Bump)
  // account from a Kids/dependent profile still painted green for a
  // frame before flipping to pink, the same "theme resolves after an
  // async check" glitch bumpActive's own initial useState already works
  // around for a fresh page load - that seeding only ever runs once, on
  // mount, so it never covers switching patients mid-session. Reading
  // the same per-patient cache here covers that second path too.
  function switchToPatient(p) {
    setSignedInPatient(p)
    setScreen('home')
    if (typeof window!=='undefined') {
      window.localStorage.setItem('medsa_signed_in_patient_id', p.id)
      setBumpActive(window.localStorage.getItem(`medsa_bump_active_${p.id}`) === '1')
    }
  }
  const [checkingPersistedSignIn,setCheckingPersistedSignIn]=useState(true)
  // Lets an invite link (medsa.health/patient?invite=<token>) from
  // InviteGuardianModal route straight into RequestDependentAccessFlow
  // once a real signed-in patient exists - works whether that's someone
  // already logged in, or a brand-new person who has to go through
  // SignUpGate/AccountFlow first, since this is read once on mount and
  // only consumed once signedInPatient is actually set.
  const [pendingInviteToken,setPendingInviteToken]=useState(null)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const invite = params.get('invite')
    if (invite) {
      setPendingInviteToken(invite)
      params.delete('invite')
      const rest = params.toString()
      window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : ''))
    }
  }, [])

  // Don't trust liveData.patient as proof someone's really signed in - it
  // can be populated with static demo data by the page wrapper regardless
  // of actual auth state. Real sign-in is tracked here, persisted across
  // reloads, and re-fetched fresh from Supabase rather than reused stale.
  useEffect(() => {
    const persistedId = typeof window!=='undefined' ? window.localStorage.getItem('medsa_signed_in_patient_id') : null
    if (!persistedId) { setCheckingPersistedSignIn(false); return }
    supabase.from('patients').select('*').eq('id', persistedId).maybeSingle().then(({data}) => {
      if (data) { setSignedInPatient(data); setShowGate(false) }
      setCheckingPersistedSignIn(false)
    })
  }, [])

  const [screen,setScreen]=useState('home')
  // Bell icon badge - Home already computes the one real combined count
  // (undismissed alerts + unread doctor/insurance messages), it just
  // reports it up here so the number is visible from every screen. Home
  // itself now stays mounted (just hidden) behind every other screen
  // instead of unmounting, so this count and the panel below both stay
  // live regardless of which screen is actually showing - it used to
  // only refresh again once you scrolled back to Home.
  const [notificationCount,setNotificationCount]=useState(0)
  const [notifOpen,setNotifOpen]=useState(false)
  // Calendar's "View record" deep-links into Records: land on the real
  // record (expanded, real PDF triggered) instead of a second, weaker
  // summary living inside Calendar itself.
  const [deepLinkRecordId,setDeepLinkRecordId]=useState(null)
  const [deepLinkInquiryId,setDeepLinkInquiryId]=useState(null)
  const [lang,setLang]=useState('en') // 'en' | 'zh-TW' | 'zh-CN'
  const isEn = lang==='en' // kept so every existing isEn?'EN':'Traditional' string throughout this file works unchanged
  const [emergencyOpen,setEmergencyOpen]=useState(false)
  const [shareOpen,setShareOpen]=useState(false)
  const [pendingExternalRequest,setPendingExternalRequest]=useState(null)
  const [shareRecordIds,setShareRecordIds]=useState(null)

  const [realPatientData,setRealPatientData]=useState(null) // null = not fetched yet, object = real fetched data
  const [autoPurchaseNotice,setAutoPurchaseNotice]=useState(null)

  // Real bug found live-testing: the self-serve Stripe path for an
  // automated purchase only ever created the policy from the
  // checkout.session.completed webhook, which is confirmed not firing in
  // this environment (same root cause already fixed for subscriptions
  // and sponsorships) - a real payment completed, redirected back here,
  // and the plan just never showed up under "Policy on file." Verifies
  // the real Stripe session directly instead, same pattern as those.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sessionId = params.get('session_id')
    if (params.get('auto_purchase') === '1' && sessionId) {
      fetch('/api/patient/verify_auto_purchase_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ sessionId }),
      }).then(r=>r.json()).then(data => {
        if (data.status === 'OK') { setAutoPurchaseNotice({ ok: true, text: 'Payment confirmed - your plan is now active, see "Policy on file".' }); setScreen('insurance') }
        else if (data.status === 'NOT_PAID') setAutoPurchaseNotice({ ok: false, text: `Payment didn't complete (status: ${data.paymentStatus}) - nothing was charged.` })
        else setAutoPurchaseNotice({ ok: false, text: data.message || 'Could not verify this payment - contact Medsa with your payment confirmation.' })
      }).catch(() => setAutoPurchaseNotice({ ok: false, text: 'Could not reach Medsa to verify this payment - contact Medsa with your payment confirmation.' }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('auto_purchase_cancelled') === '1') {
      setAutoPurchaseNotice({ ok: false, text: 'Checkout was cancelled - nothing was charged.' })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  // Same verify-on-return pattern as the auto-purchase effect above, for
  // Medsa Guardian - reuses autoPurchaseNotice as a generic top banner
  // rather than adding a near-duplicate piece of state just for this.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sessionId = params.get('session_id')
    if (params.get('guardian_started') === '1' && sessionId) {
      fetch('/api/patient/verify_guardian_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ sessionId }),
      }).then(r=>r.json()).then(data => {
        if (data.status === 'OK' && data.isActive) setAutoPurchaseNotice({ ok: true, text: 'Medsa Guardian is now active - you can manage more than one profile under this login.' })
        else setAutoPurchaseNotice({ ok: false, text: data.message || 'Could not verify this payment - contact Medsa with your payment confirmation.' })
      }).catch(() => setAutoPurchaseNotice({ ok: false, text: 'Could not reach Medsa to verify this payment - contact Medsa with your payment confirmation.' }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('guardian_cancelled') === '1') {
      setAutoPurchaseNotice({ ok: false, text: 'Checkout was cancelled - nothing was charged.' })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [])

  // Once we know who's really signed in, fetch everything fresh from
  // Supabase - conditions, allergies, medications, records, appointments,
  // claims, and vaccinations all previously came only from the static
  // liveData prop, which never reflected the actual signed-in patient
  // (same root cause as the identity bug, just for every other data
  // category too). Vaccinations was missing from this fetch entirely
  // until now, which is why RecordsScreen always fell back to a
  // hardcoded, identical vaccine list for every patient.
  // Pulled out of the effect below (and wrapped in useCallback) so the
  // home screen's pull-to-refresh can call the exact same fetch on
  // demand, instead of only refreshing its own local queue/messages
  // state and leaving records/appointments/claims/transactions stale -
  // that mismatch is why pull-to-refresh looked "fake."
  const loadRealData = useCallback(async () => {
    if (!signedInPatient?.id) return
    const [condRes, allergyRes, medRes, recRes, apptRes, claimRes, vaxRes, txnRes, fhRes, referralRes] = await Promise.all([
      supabase.from('conditions').select('*').eq('patient_id', signedInPatient.id).eq('active', true),
      supabase.from('allergies').select('*').eq('patient_id', signedInPatient.id),
      supabase.from('medications').select('*').eq('patient_id', signedInPatient.id),
      supabase.from('medical_records').select('*,institutions(name)').eq('patient_id', signedInPatient.id).order('date_of_record',{ascending:false}),
      supabase.from('appointments').select('*').eq('patient_id', signedInPatient.id).order('scheduled_at',{ascending:false}),
      // Real bug this fixes: this never joined institutions or
      // insurance_plans at all - the claims list card below reads
      // c.institutions?.name and c.insurance_plans?.plan_name, which
      // were always undefined regardless of the data, rendering as a
      // bare "—" for every single claim, clinic-submitted or not.
      supabase.from('insurance_claims').select('*, institutions(name), insurance_plans(plan_name, company_name)').eq('patient_id', signedInPatient.id).order('submitted_at',{ascending:false}),
      supabase.from('vaccinations').select('*').eq('patient_id', signedInPatient.id).order('administered_date',{ascending:true}),
      supabase.from('transactions').select('*').eq('patient_id', signedInPatient.id),
      supabase.from('family_history').select('*').eq('patient_id', signedInPatient.id).order('created_at',{ascending:false}),
      // Referrals never showed up under Records at all before - the
      // receiving doctor's own result (referral_consultations) lived only
      // in a separate table nothing on this side ever read, so the
      // referring visit and the outside result stayed two disconnected
      // things instead of one threaded record, same join ClinicOpsApp's
      // own staff-side consultation screen already does.
      supabase.from('referrals').select('*, referral_consultations(*)').eq('patient_id', signedInPatient.id).order('created_at',{ascending:false}),
    ])
    setRealPatientData({
      conditions: condRes.data||[], allergies: allergyRes.data||[], medications: medRes.data||[],
      // A record shouldn't appear to the patient until the visit is
      // actually paid for/billed - 'draft' and 'submitted' are still
      // in progress at the clinic. Anything else (including legacy
      // rows with no record_status at all) stays visible as before.
      records: (recRes.data||[]).filter(r => r.record_status !== 'draft' && r.record_status !== 'submitted'),
      appointments: apptRes.data||[], claims: claimRes.data||[],
      vaccinations: vaxRes.data||[], transactions: txnRes.data||[],
      familyHistory: fhRes.data||[], referrals: referralRes.data||[],
    })
  }, [signedInPatient?.id])

  useEffect(() => {
    if (!signedInPatient?.id) { setRealPatientData(null); return }
    loadRealData()
    // This only ever ran once, right after sign-in - a record billed
    // by a clinic minutes later (or any other change made outside this
    // session) never appeared anywhere in the app until a full
    // sign-out/sign-in, since nothing here was watching for it. Same
    // periodic-refresh pattern already used for the active policy and
    // external share requests below, just applied to everything this
    // fetch covers, on every screen - not just whichever one happened
    // to remount.
    const interval = setInterval(loadRealData, 15000)
    return () => clearInterval(interval)
  }, [signedInPatient?.id, loadRealData])

  // Real-time "doctor is calling" - subscribed for as long as a real
  // patient is signed in and the app is open, regardless of which screen
  // they're on, so it interrupts like an actual incoming call rather than
  // only being visible from Calendar. See lib/videoCallSignal.js.
  const [incomingCall,setIncomingCall]=useState(null)
  useEffect(() => {
    if (!signedInPatient?.medsa_id) return
    const unsubscribe = subscribeIncomingCalls(signedInPatient.medsa_id, (payload) => setIncomingCall(payload))
    return unsubscribe
  }, [signedInPatient?.medsa_id])

  // Computed and hooked before the early returns below (not after) -
  // every hook in this component must run on every render regardless of
  // gate/loading state, or React throws "rendered more hooks than
  // during the previous render" the moment that state changes (e.g. the
  // instant sign-up completes and the gate stops returning early).
  const patient = signedInPatient || liveData.patient || { full_name:'', preferred_name:'', medsa_id:'', date_of_birth:null, blood_type:null, emergency_card_active:false, emergency_card_token:null, emergency_contact_name:null, emergency_contact_rel:null, emergency_contact_phone:null, storage_tier:'essential' }
  // Single source of truth is the real patients.emergency_card_active
  // column now (see migration add_emergency_card_token) - this used to be
  // local-only state that defaulted to true and reset on every reload.
  const emergencyConsented = !!patient.emergency_card_active
  async function refetchSignedInPatient() {
    if (!signedInPatient?.id) return
    const { data } = await supabase.from('patients').select('*').eq('id', signedInPatient.id).maybeSingle()
    if (data) setSignedInPatient(data)
  }

  useEffect(() => {
    if (!patient?.id) return
    async function checkExternalRequests() {
      const { data } = await supabase.from('external_share_requests').select('*')
        .eq('patient_id', patient.id).eq('status', 'pending').eq('direction', 'download')
        .order('requested_at', { ascending: false }).limit(1).maybeSingle()
      setPendingExternalRequest(data || null)
    }
    checkExternalRequests()
    const interval = setInterval(checkExternalRequests, 8000)
    return () => clearInterval(interval)
  }, [patient?.id])

  // Real request: once Medsa Bump is active, the app's own accent color
  // (header, bottom nav) shifts to Bump's pink instead of the default
  // green - a visible, ambient reminder of which mode you're in, same
  // idea as Kids being yellow and Guardian being blue elsewhere. Scoped
  // to the shared chrome (header/nav), not every green pixel on every
  // screen - repainting literally everything risked looking broken
  // rather than branded.
  // Real glitch found live-testing: the pink theme only ever became true
  // once this Supabase check resolved, so every refresh painted green for
  // a frame first, then flashed to pink. Seeding from the same localStorage
  // cache the persisted-sign-in check already uses (keyed by patient id, so
  // it survives before `patient` itself has loaded) means a returning
  // Bump patient sees pink from the very first paint - this still verifies
  // against the real row right after, it just doesn't start from a wrong
  // guess.
  // "Still happening after a hard refresh" turned out to be a second,
  // independent path to the same symptom: the cache above only helps a
  // BROWSER that has already run checkBumpActive once before (so it has
  // something to read). Any time that's not true - a fresh browser
  // profile, cleared site data, incognito, a different device, or
  // genuinely the first sign-in ever - there's nothing cached, so this
  // used to start at `false` (green) and only became `true` once the
  // real Supabase check resolved, reproducing the exact same flash
  // through a path the SSR fix never touched. `null` now means
  // "genuinely don't know yet" instead of silently guessing `false` -
  // the render guard below holds off painting any themed chrome at all
  // until this resolves one way or the other, same as it already does
  // for the persisted-sign-in check. A brief blank beat is normal
  // loading; a colored flash that corrects itself looks like a bug.
  const [bumpActive,setBumpActive]=useState(() => {
    if (typeof window==='undefined') return null
    const persistedId = window.localStorage.getItem('medsa_signed_in_patient_id')
    if (!persistedId) return null
    const cached = window.localStorage.getItem(`medsa_bump_active_${persistedId}`)
    return cached===null ? null : cached==='1'
  })
  const [bumpSubscriptionId,setBumpSubscriptionId]=useState(null)
  // Real bug reported live-testing: pregnant again before the previous
  // baby's 12-month postpartum window closed, the "Also finishing
  // postpartum recovery..." banner in Account Settings claimed that
  // pass's recovery checklist/EPDS/confinement guide "stay available,"
  // but there was no way to actually reach them - BumpHealthScreen only
  // ever bound to the single root bumpSubscriptionId, which
  // checkBumpActive always resolves to the CURRENT pregnancy (no
  // child_dob) over a concurrent postpartum pass. This override lets a
  // specific pass's health log open regardless of which one
  // bumpSubscriptionId currently points at; cleared whenever leaving
  // that screen so the normal nav entries keep showing the active one.
  const [viewBumpOverrideId,setViewBumpOverrideId]=useState(null)
  useEffect(() => { if (screen!=='bumphealth') setViewBumpOverrideId(null) }, [screen])
  // Same priority as MedsaBumpSection.loadBump: if a current pregnancy row
  // exists, that's the one BumpHealthScreen's Monitoring/Growth tabs
  // should bind to, even when an earlier postpartum pass (pregnant again
  // before its 12-month window closed) is also still open.
  const checkBumpActive = useCallback(() => {
    // Real bug this closes: hooks all run every render regardless of the
    // later `if (checkingPersistedSignIn) return null` guard below, so
    // this fired on the very first render too - back when `patient` was
    // still the empty placeholder (no `.id` yet, before the persisted-
    // sign-in check resolves) - and its `!patient?.id` branch resolved
    // bumpActive to a confirmed `false` immediately. That's exactly the
    // green-before-pink flash again, just reached by a different route:
    // once the REAL signed-in patient loaded a moment later, bumpActive
    // was already "confirmed false," so the blank-render guard no longer
    // held it back, and green painted until the real (now correctly-
    // keyed) check caught up. Skipping entirely until we know who's
    // really signed in means bumpActive only ever resolves once, to the
    // right answer.
    if (checkingPersistedSignIn) return
    if (!patient?.id) { setBumpActive(false); setBumpSubscriptionId(null); return }
    supabase.from('bump_subscriptions').select('id, child_dob').eq('patient_id', patient.id).is('graduated_at', null).order('created_at',{ascending:false})
      .then(({data}) => {
        const rows = data || []
        const chosen = rows.find(r => !r.child_dob) || rows[0] || null
        const active = !!chosen
        setBumpActive(active)
        setBumpSubscriptionId(chosen?.id || null)
        if (typeof window!=='undefined') window.localStorage.setItem(`medsa_bump_active_${patient.id}`, active ? '1' : '0')
      })
  }, [patient?.id, checkingPersistedSignIn])
  useEffect(() => { checkBumpActive() }, [checkBumpActive])
  // Your call, refined: a kid always follows a parent anyway, so there's
  // no need to separately signal "this is a dependent" for them - yellow
  // on its own is different enough from green. Light green is reserved
  // for a NON-kid dependent (parent, elderly relative, person with a
  // disability) specifically to flag "not the main profile," since those
  // don't have the same obviously-a-kid visual cue a yellow theme gives.
  const isDependentProfile = !!patient?.parent_patient_id
  const isKidDependent = isDependentProfile && (patient?.dependent_relationship==null || patient?.dependent_relationship==='child')
  const isOtherDependent = isDependentProfile && !isKidDependent
  // Dependent-ness checked FIRST, not Bump - a dependent profile is never
  // pregnant, so pink has no business showing there even if bumpActive
  // somehow resolved true for that id. Only the main account can go pink.
  // Real bug found live-testing: #F48FB1/#F8BBD0 (Material pink 200/100)
  // were too light for white text on them to read well. First fix went
  // too far the other way (#C2255C read as a deep rose, not the baby
  // pink you actually wanted back) - this is the middle ground: still
  // recognizably the same soft baby pink, just a shade deeper than the
  // original two, with every white-text label on it now bold (see the
  // claims-tab and unread-banner changes) rather than leaning on color
  // alone for legibility.
  const themeAccent = isKidDependent ? '#E8A400' : isOtherDependent ? '#2E7BC4' : bumpActive ? '#DE6A93' : C.green
  const themeAccentMid = isKidDependent ? '#F5C242' : isOtherDependent ? '#6BA8DE' : bumpActive ? '#EC9FBB' : C.greenMid
  const themeAccentLight = isKidDependent ? '#FFF3CD' : isOtherDependent ? '#DCEBFA' : bumpActive ? '#FCE4EC' : C.greenLight
  const themeAccentXLight = isKidDependent ? '#FFFBF0' : isOtherDependent ? '#F0F7FD' : bumpActive ? '#FFF5F8' : C.greenXLight

  // Real bug found live-testing: Bump is only ever started from inside
  // Account Settings, but Stripe's redirect back lands on a fresh page
  // load - React state resets to the default Home screen, not back on
  // Account Settings. Verification used to live entirely inside
  // MedsaBumpSection, which never even mounts until the patient manually
  // navigates back there - so a payment could sit unverified (header
  // staying green, "still active" status unconfirmed) until they
  // happened to click into Account Settings again. Same root-level
  // verify-on-return pattern already used for Guardian/auto-purchase
  // above fixes this: it runs the instant the page loads, regardless of
  // which screen ends up showing.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const sessionId = params.get('session_id')
    if (params.get('bump_started') === '1' && sessionId) {
      fetch('/api/patient/verify_bump_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ sessionId }),
      }).then(r=>r.json()).then(data => {
        if (data.status === 'OK') { setAutoPurchaseNotice({ ok: true, text: 'Payment confirmed - Medsa Bump is now active.' }); checkBumpActive() }
        else setAutoPurchaseNotice({ ok: false, text: data.message || 'Could not verify this payment - contact Medsa with your payment confirmation.' })
      }).catch(() => setAutoPurchaseNotice({ ok: false, text: 'Could not reach Medsa to verify this payment - contact Medsa with your payment confirmation.' }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('bump_cancelled') === '1') {
      setAutoPurchaseNotice({ ok: false, text: 'Checkout was cancelled - nothing was charged.' })
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('physical_card_started') === '1' && sessionId) {
      fetch('/api/patient/verify_physical_card_checkout', {
        method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({ sessionId }),
      }).then(r=>r.json()).then(data => {
        if (data.status === 'OK') setAutoPurchaseNotice({ ok: true, text: 'Payment confirmed - your physical card will be printed and posted shortly.' })
        else setAutoPurchaseNotice({ ok: false, text: data.message || 'Could not verify this payment - contact Medsa with your payment confirmation.' })
      }).catch(() => setAutoPurchaseNotice({ ok: false, text: 'Could not reach Medsa to verify this payment - contact Medsa with your payment confirmation.' }))
      window.history.replaceState({}, '', window.location.pathname)
    } else if (params.get('physical_card_cancelled') === '1') {
      setAutoPurchaseNotice({ ok: false, text: 'Checkout was cancelled - nothing was charged.' })
      window.history.replaceState({}, '', window.location.pathname)
    }
  }, [checkBumpActive])

  if (checkingPersistedSignIn || bumpActive===null) return null

  if (showGate && !signedInPatient) {
    return <SignUpGate onComplete={(p)=>{
      setSignedInPatient(p); setShowGate(false)
      if (typeof window!=='undefined') window.localStorage.setItem('medsa_signed_in_patient_id', p.id)
    }} onSkipDemo={()=>setShowGate(false)}/>
  }

  if (creatingKid) {
    return <CreateKidsProfileFlow parentPatient={creatingKid.parent} guardianRequired={creatingKid.guardianRequired}
      onBack={()=>setCreatingKid(null)}
      onComplete={(child)=>{ setCreatingKid(null); switchToPatient(child) }}/>
  }

  if (pendingInviteToken && signedInPatient) {
    return <RequestDependentAccessFlow guardianId={signedInPatient.id} guardianName={signedInPatient.full_name}
      initialToken={pendingInviteToken}
      onClose={()=>setPendingInviteToken(null)} onRedeemed={()=>setPendingInviteToken(null)}/>
  }

  const liveRecords = signedInPatient ? (realPatientData?.records||[]) : (liveData.records || [])
  const liveReferrals = signedInPatient ? (realPatientData?.referrals||[]) : []
  const liveTransactions = signedInPatient ? (realPatientData?.transactions||[]) : []
  const liveConditions = signedInPatient ? (realPatientData?.conditions||[]) : (liveData.conditions || [])
  const liveAllergies = signedInPatient ? (realPatientData?.allergies||[]) : (liveData.allergies || [])
  const liveMedications = signedInPatient ? (realPatientData?.medications||[]) : (liveData.medications || [])
  const liveFamilyHistory = signedInPatient ? (realPatientData?.familyHistory||[]) : (liveData.familyHistory || [])
  // Previously never checked signedInPatient at all, unlike every other
  // liveXxx variable here - meaning a real signed-in patient always fell
  // through to liveData.vaccinations (empty, since real sign-in doesn't
  // populate that prop), and RecordsScreen compensated with a hardcoded
  // fake vaccine list. Now consistent with the rest of this block.
  const liveVaccinations = signedInPatient ? (realPatientData?.vaccinations||[]) : (liveData.vaccinations || [])
  const liveAppointments = signedInPatient ? (realPatientData?.appointments||[]) : (liveData.appointments || [])
  const liveClaims = signedInPatient ? (realPatientData?.claims||[]) : (liveData.claims || [])
  const titles={home:'medsa',records:isEn?'Medical records':'醫療記錄',doctors:isEn?'Doctors & clinics':'醫生與診所',healthcolumn:isEn?'Health column':'健康專欄',ingredientscan:isEn?'Ingredient scan':'成分掃描',calendar:isEn?'Calendar':'日曆',insurance:isEn?'Insurance':'保險',prescriptions:isEn?'Prescriptions':'處方',family:isEn?'Family & guardians':'家庭與監護',storage:isEn?'Storage & plan':'儲存與計劃',forum:isEn?'Community':'社群',kidsgrowth:isEn?'Growth & feeding':'生長與餵養',bumphealth:isEn?'Pregnancy health log':'孕期健康記錄',bumpcohort:isEn?'Birth club':'待產小組'}
  const navItems=[{key:'home',icon:'home',en:'Home',zh:'主頁'},{key:'records',icon:'records',en:'Records',zh:'記錄'},{key:'doctors',icon:'doctors',en:'Find care',zh:'尋找'},{key:'calendar',icon:'calendar',en:'Calendar',zh:'日曆'},{key:'insurance',icon:'insurance',en:'Insurance',zh:'保險'}]
  const rootContent = (
    // Real gap reported live-testing: minHeight let this column grow
    // TALLER than the viewport whenever a screen's content ran long -
    // the whole column (bottom nav included) then scrolled off with the
    // page itself, so the nav only reappeared once you'd scrolled all
    // the way down, instead of staying pinned like a real tab bar. Fixed
    // height + overflow:hidden keeps this column locked to exactly the
    // viewport; only the inner content div (overflowY:auto, below)
    // scrolls internally, so the nav never leaves.
    //
    // ThemeContext.Provider here is what makes every other screen in the
    // app (records, doctors, calendar, insurance, forum, profile switcher,
    // etc.) switch from green to pink while Bump is active - they all read
    // this via useContext(ThemeContext) instead of C.green directly.
    <ThemeContext.Provider value={{accent:themeAccent, accentMid:themeAccentMid, accentLight:themeAccentLight, accentXLight:themeAccentXLight}}>
    <Head>
      {/* Lets a patient "Add to Home Screen" as a real standalone app
          (name/icon/theme color), and is the iOS prerequisite for push
          notifications below - see enablePushNotifications's comment. */}
      <link rel="manifest" href="/manifest.json"/>
      <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png"/>
      <meta name="theme-color" content="#006241"/>
    </Head>
    <div style={{display:'flex',flexDirection:'column',height:'100vh',overflow:'hidden',maxWidth:'440px',margin:'0 auto',background:C.beige}}>
      <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:0.4}}`}</style>
      {autoPurchaseNotice&&<div onClick={()=>setAutoPurchaseNotice(null)} style={{padding:'10px 16px',fontSize:'12px',lineHeight:1.5,textAlign:'center',cursor:'pointer',background:autoPurchaseNotice.ok?themeAccentXLight:C.redLight,color:autoPurchaseNotice.ok?themeAccent:C.red}}>{autoPurchaseNotice.text}</div>}
      <div style={{background:themeAccent,padding:'14px 16px',display:'flex',alignItems:'center',gap:'10px',position:'sticky',top:0,zIndex:10}}>
        {screen!=='home'&&<button onClick={()=>setScreen('home')} style={{background:'rgba(255,255,255,0.18)',border:'none',color:'#fff',width:32,height:32,borderRadius:'50%',cursor:'pointer',fontSize:'16px',display:'flex',alignItems:'center',justifyContent:'center',flexShrink:0}}>←</button>}
        {screen==='home'?<MedsaLogo height={20}/>:<span style={{fontSize:'17px',fontWeight:500,color:'#fff',whiteSpace:'nowrap',overflow:'hidden',textOverflow:'ellipsis',minWidth:0,flex:'0 1 auto'}}>{titles[screen]}</span>}
        <div style={{flex:1,minWidth:0}}/>
        <div style={{display:'flex',background:'rgba(255,255,255,0.12)',borderRadius:'20px',padding:'2px',flexShrink:0}}>
          {[['en','EN'],['zh-TW','繁'],['zh-CN','简']].map(([code,label])=>(
            <button key={code} onClick={()=>setLang(code)} style={{background:lang===code?'rgba(255,255,255,0.9)':'transparent',color:lang===code?themeAccent:'#fff',border:'none',fontSize:'11px',fontWeight:600,padding:'4px 10px',borderRadius:'18px',cursor:'pointer'}}>{label}</button>
          ))}
        </div>
        {/* Bell - one numbered entry point for everything Home's own
            alerts+messages feed already tracks (undismissed alerts +
            unread doctor/insurance messages), reachable from any screen.
            Per your call: opens as its own panel over whatever screen
            you're on, rather than navigating to Home and scrolling down
            to a board embedded in its feed. */}
        {signedInPatient&&<div onClick={()=>setNotifOpen(true)} style={{position:'relative',width:30,height:30,borderRadius:'50%',background:'rgba(255,255,255,0.18)',display:'flex',alignItems:'center',justifyContent:'center',color:'#fff',cursor:'pointer',flexShrink:0,marginLeft:'8px'}} title={isEn?'Notifications':'通知'}>
          <Icon name="bell" size={16}/>
          {notificationCount>0&&<span style={{position:'absolute',top:-3,right:-3,background:C.red,color:'#fff',fontSize:'9px',fontWeight:700,borderRadius:'10px',minWidth:16,height:16,padding:'0 3px',display:'flex',alignItems:'center',justifyContent:'center',lineHeight:1}}>{notificationCount>99?'99+':notificationCount}</span>}
        </div>}
        {/* Instagram-style profile switcher entry point - tap your own
            avatar to switch into a linked dependent profile or add one.
            Only shown for a real signed-in account (switching makes no
            sense in demo mode, which has no real patient row to link). */}
        {signedInPatient&&(patient.photo_url
          ? <img src={patient.photo_url} alt="" onClick={()=>setSwitcherOpen(true)} style={{width:30,height:30,borderRadius:'50%',objectFit:'cover',cursor:'pointer',flexShrink:0,marginLeft:'8px'}}/>
          : <div onClick={()=>setSwitcherOpen(true)} style={{width:30,height:30,borderRadius:'50%',background:'rgba(255,255,255,0.9)',display:'flex',alignItems:'center',justifyContent:'center',fontWeight:700,fontSize:'13px',color:themeAccent,cursor:'pointer',flexShrink:0,marginLeft:'8px'}}>{(patient.preferred_name||patient.full_name||'?')[0]}</div>)}
      </div>
      <div data-app-scroll-root style={{flex:1,overflowY:'auto'}}>
        {/* Kept mounted (just hidden) instead of unmounting on every other
            screen - per your call, the bell's panel needs to open with
            live data from anywhere, not only once you've scrolled back to
            Home and its effects have re-run. */}
        <div style={{display:screen==='home'?'block':'none'}}>
        <HomeScreen onNav={setScreen} onOpenInquiry={(id)=>{setDeepLinkInquiryId(id);setScreen('insurance')}} isEn={isEn} onOpenEmergencySetup={()=>setEmergencyOpen(true)} onOpenShare={()=>setShareOpen(true)} onOpenSignUp={()=>{setSignedInPatient(null);setShowGate(true)}} emergencyConsented={emergencyConsented} patient={patient} appointments={liveAppointments} claims={liveClaims} onRefreshData={loadRealData} themeAccent={themeAccent} themeAccentMid={themeAccentMid} themeAccentLight={themeAccentLight} themeAccentXLight={themeAccentXLight} bumpActive={bumpActive} onSwitchToPatient={switchToPatient} onNotificationCountChange={setNotificationCount} notifOpen={notifOpen} onNotifOpenChange={setNotifOpen} onPatientUpdated={async()=>{
          if (!signedInPatient?.id) return
          const { data } = await supabase.from('patients').select('*').eq('id', signedInPatient.id).maybeSingle()
          if (data) setSignedInPatient(data)
        }}/>
        </div>
        {screen==='records'&&<RecordsScreen isEn={isEn} records={liveRecords} conditions={liveConditions} vaccinations={liveVaccinations} patient={patient} transactions={liveTransactions} referrals={liveReferrals} onShareBundle={(ids)=>{setShareRecordIds(ids);setShareOpen(true)}} deepLinkRecordId={deepLinkRecordId} onConsumeDeepLink={()=>setDeepLinkRecordId(null)}/>}
        {screen==='doctors'&&<DoctorsScreen isEn={isEn} patient={patient}/>}
        {screen==='healthcolumn'&&<HealthColumnScreen isEn={isEn} patient={patient} onNav={setScreen}/>}
        {screen==='ingredientscan'&&<IngredientScanScreen isEn={isEn} patient={patient}/>}
        {screen==='calendar'&&<CalendarScreen isEn={isEn} appointments={liveAppointments} medications={liveMedications} records={liveRecords} patient={patient} onCancelled={loadRealData} onReload={loadRealData} onViewRecord={(id)=>{setDeepLinkRecordId(id);setScreen('records')}}/>}
        {screen==='insurance'&&<InsuranceScreen isEn={isEn} claims={liveClaims} patient={patient} records={liveRecords} deepLinkInquiryId={deepLinkInquiryId} onConsumeInquiryDeepLink={()=>setDeepLinkInquiryId(null)}/>}
        {screen==='prescriptions'&&<PrescriptionsScreen isEn={isEn} medications={liveMedications} onNav={setScreen} patient={patient} onReload={loadRealData}/>}
        {screen==='kidsgrowth'&&<KidsGrowthScreen isEn={isEn} patient={patient} onNav={setScreen} onSwitchToPatient={switchToPatient} onPatientUpdated={async()=>{
          if (!signedInPatient?.id) return
          const { data } = await supabase.from('patients').select('*').eq('id', signedInPatient.id).maybeSingle()
          if (data) setSignedInPatient(data)
        }}/>}
        {screen==='bumphealth'&&<BumpHealthScreen isEn={isEn} patient={patient} bumpSubscriptionId={viewBumpOverrideId||bumpSubscriptionId} initialTab={viewBumpOverrideId?'postpartum':undefined} onSwitchBumpSubscription={setViewBumpOverrideId}/>}
        {screen==='bumpcohort'&&<BumpCohortScreen isEn={isEn} patient={patient}/>}
        {screen==='forum'&&<ForumScreen isEn={isEn} patient={patient}/>}
        {screen==='editprofile'&&<EditProfileScreen isEn={isEn} patient={patient} onSaved={async()=>{
          if (!signedInPatient?.id) return
          const { data } = await supabase.from('patients').select('*').eq('id', signedInPatient.id).maybeSingle()
          if (data) setSignedInPatient(data)
        }} onViewBumpHealth={(id)=>{setViewBumpOverrideId(id||null); setScreen('bumphealth')}} onSignOut={()=>{
          setSignedInPatient(null); setShowGate(true)
          if (typeof window!=='undefined') window.localStorage.removeItem('medsa_signed_in_patient_id')
        }}/>}
      </div>
      <div style={{background:C.cream,borderTop:`0.5px solid ${C.border}`,display:'flex',padding:'8px 0 6px',position:'sticky',bottom:0}}>
        {navItems.map(item=>(
          <div key={item.key} onClick={()=>setScreen(item.key)} style={{flex:1,display:'flex',flexDirection:'column',alignItems:'center',gap:'2px',cursor:'pointer',color:screen===item.key?themeAccent:C.textMuted,fontSize:'10px'}}>
            <Icon name={item.icon} size={20}/>
            <span>{isEn?item.en:item.zh}</span>
          </div>
        ))}
      </div>
      <EmergencyCardSetup
        open={emergencyOpen}
        onClose={()=>setEmergencyOpen(false)}
        consented={emergencyConsented}
        onConsent={()=>refetchSignedInPatient()}
        onNav={setScreen}
        liveConditions={liveConditions}
        liveAllergies={liveAllergies}
        liveMedications={liveMedications}
        liveFamilyHistory={liveFamilyHistory}
        patient={patient}
      />
      <ShareForVisitModal open={shareOpen} onClose={()=>{setShareOpen(false);setShareRecordIds(null)}} patient={patient} recordIds={shareRecordIds}/>
      <ExternalRequestModal request={pendingExternalRequest} records={liveRecords} onDone={()=>setPendingExternalRequest(null)}/>
      <IncomingCallOverlay call={incomingCall} isEn={isEn} patient={patient} onDismiss={()=>setIncomingCall(null)}/>
      {signedInPatient&&<ProfileSwitcherModal open={switcherOpen} onClose={()=>setSwitcherOpen(false)} activePatient={signedInPatient}
        onSwitch={switchToPatient}
        onAddChild={(parent,guardianRequired)=>setCreatingKid({parent,guardianRequired})}
        onOpenSettings={()=>{setScreen('editprofile');setSwitcherOpen(false)}}
        onOpenEmergency={()=>{setEmergencyOpen(true);setSwitcherOpen(false)}}/>}
    </div>
    </ThemeContext.Provider>
  )
  return lang==='zh-CN' ? deepSimplify(rootContent) : rootContent
}
