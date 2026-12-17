/* Yaaden — service worker : l'appli fonctionne hors connexion après la première visite. */
const CACHE = 'yaaden-v8-1';
const FILES = [
  './',
  './index.html',
  './privacy.html',
  './cgu.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './assets/icon.svg',
  './assets/digifind-logo.svg',
  './assets/hero-conakry-nuit.svg',
  './assets/espace-conakry.svg',
  './assets/espace-interieur.svg',
  './assets/corridor-1.svg',
  './assets/corridor-2.svg',
  './assets/corridor-3.svg',
  './assets/publier.svg',
  './assets/reservation-confirmee.svg',
  './assets/suivi-gps.svg',
  './assets/profil-conducteur.svg',
  './assets/etat-vide.svg',
  './assets/hors-ligne.svg',
  './assets/securite-sos.svg',
  './assets/paiement-especes.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  // Les API ne passent jamais par le cache : les données partagées
  // (trajets, réservations, alertes) doivent toujours être fraîches.
  if (new URL(event.request.url).pathname.startsWith('/api/')) return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => caches.match('./index.html'));
    })
  );
});

/* ---------- Lot 4 : notifications push (Web Push) ---------- */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch (e) { data = {}; }
  const title = data.title || 'Yaaden';
  const options = {
    body: data.body || 'Vous avez une nouvelle notification Yaaden.',
    icon: 'assets/icon.svg',
    badge: 'assets/icon.svg',
    tag: data.booking_id ? 'yaaden-' + data.booking_id : 'yaaden',
    data: { url: data.url || '/' },
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          if ('navigate' in client) client.navigate(target).catch(() => {});
          return client.focus();
        }
      }
      return clients.openWindow(target);
    })
  );
});
