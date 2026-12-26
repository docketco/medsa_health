// Minimal push-only service worker - no offline caching, no fetch
// interception. Its only jobs: show the notification a push event
// carries, and focus/open the app when it's tapped.

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('push', (event) => {
  let data = { title: 'Medsa', body: '' }
  try { data = event.data?.json() || data } catch (e) { data.body = event.data?.text() || '' }
  event.waitUntil(
    self.registration.showNotification(data.title || 'Medsa', {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: { url: data.url || '/patient' },
    })
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = event.notification.data?.url || '/patient'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) return client.focus()
      }
      if (self.clients.openWindow) return self.clients.openWindow(url)
    })
  )
})
