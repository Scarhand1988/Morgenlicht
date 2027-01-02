// Offline-Speicher für Morgenlicht: erst Netz, bei fehlender Verbindung der gespeicherte Stand.
const CACHE = 'morgenlicht-v33';
const FILES = [
  'Morgenlicht.html',
  'sunrise/0.webp',
  'sunrise/1.webp',
  'sunrise/10.mp3',
  'sunrise/11.mp3',
  'sunrise/12.mp3',
  'sunrise/13.mp3',
  'sunrise/14.mp3',
  'sunrise/15.mp3',
  'sunrise/2.webp',
  'sunrise/3.webp',
  'sunrise/4.webp',
  'sunrise/8.mp3',
  'sunrise/6.webp',
  'sunrise/7.webp', 'sunrise/8.webp', 'sunrise/9.webp',
  'sunrise/18.mp3', 'sunrise/19.mp3', 'sunrise/20.mp3',
  'sunrise/index.html',
  'sunrise/plan.js',
  'sunrise/intelligence.js',
  'sunrise/extras.js',
  'sunrise/leben.js', 'sunrise/1m.webp', 'sunrise/6m.webp',
  'sunrise/7m.webp', 'sunrise/7x.webp', 'sunrise/8m.webp', 'sunrise/8x.webp',
  'sunrise/9m.webp', 'sunrise/9x.webp',

  'morgenlicht.css',
  'morgenlicht.js',
  'morgenlicht-zeit.js',
  'morgenlicht-klang.js',
  'morgenlicht-i18n.js',
  'sounds/meer.wav',
  'sounds/regen.wav',
  'sounds/wald.wav',
  'sounds/bach.wav',
  'sounds/fluss.wav',
  'sounds/nachtigall.wav',
  'sounds/froesche.wav',
  'sounds/gewitter.wav',
  'morgenlicht.webmanifest',
  'morgenlicht-icon.svg',
  'morgenlicht-180.png',
  'morgenlicht-192.png',
  'morgenlicht-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key.startsWith('morgenlicht-') && key !== CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(
    fetch(request)
      .then(response => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then(cache => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, {ignoreSearch: true}))
  );
});
