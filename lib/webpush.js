import webpush from 'web-push'

// Real Web Push, same honest-degrade shape as sms.js/email.js elsewhere
// in this app - only actually sends once VAPID keys exist as env vars,
// never throws into a caller that just wants a best-effort notify.
const configured = !!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && !!process.env.VAPID_PRIVATE_KEY
if (configured) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:support@medsa.health',
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY,
  )
}

// Sends to every subscription given, dropping any that the push service
// reports as gone (410/404 - uninstalled, permission revoked, endpoint
// rotated) so callers can prune them. Never throws - a notification
// failing to reach one old device is not a reason to break the request
// that triggered it.
export async function sendPushToSubscriptions(subscriptions, payload) {
  if (!configured || !subscriptions?.length) return { sent: 0, gone: [] }
  const body = JSON.stringify(payload)
  const gone = []
  let sent = 0
  await Promise.all(subscriptions.map(async (sub) => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, body)
      sent++
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) gone.push(sub.id)
    }
  }))
  return { sent, gone }
}
