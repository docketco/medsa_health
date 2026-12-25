// Thin wrapper for SMS/voice - server-side only. No provider is actually
// connected yet (this would be Twilio or similar), so every call below
// is a safe no-op that reports back, same contract as lib/email.js.
// Wiring in a real provider later is a drop-in change here - nothing
// that calls sendSms/makeVoiceCall needs to change.
export async function sendSms({ to, body }) {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_FROM_NUMBER) {
    return { sent: false, reason: 'SMS sending is not configured yet (no SMS provider connected).' }
  }
  try {
    const twilio = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
    await twilio.messages.create({ to, from: process.env.TWILIO_FROM_NUMBER, body })
    return { sent: true }
  } catch (e) {
    return { sent: false, reason: e.message }
  }
}

// Real phone call reading a message aloud (e.g. an OTP code) - same
// Twilio account as sendSms above, just calls.create with inline TwiML
// instead of messages.create. Spoken twice, with a pause, since a
// one-shot listen of a 6-digit code read once is easy to mishear/miss.
function escapeXml(s) {
  return String(s).replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]))
}
export async function makeVoiceCall({ to, message }) {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN || !process.env.TWILIO_FROM_NUMBER) {
    return { sent: false, reason: 'Voice calling is not configured yet (no SMS/voice provider connected).' }
  }
  try {
    const twilio = require('twilio')(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
    const say = escapeXml(message)
    const twiml = `<Response><Say>${say}</Say><Pause length="1"/><Say>${say}</Say></Response>`
    await twilio.calls.create({ to, from: process.env.TWILIO_FROM_NUMBER, twiml })
    return { sent: true }
  } catch (e) {
    return { sent: false, reason: e.message }
  }
}
