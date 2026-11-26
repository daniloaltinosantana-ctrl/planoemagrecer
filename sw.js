/* Ao publicar uma nova versão, troque o número abaixo. É isso que faz o iPhone baixar a atualização. */
const VERSAO = 'registro-v2';

const ARQUIVOS = [
  './', './index.html', './estilo.css', './modelo.js', './app.js', './manifest.webmanifest',
  './vendor/jszip.min.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png'
];

self.addEventListener('install', e => {
  /* cache: 'reload' ignora a cópia do navegador, para não guardar arquivo antigo na versão nova */
  e.waitUntil(caches.open(VERSAO).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSAO).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => { if (e.data === 'pular') self.skipWaiting(); });

/* tudo do próprio app sai do cache; a versão nova chega pela troca de VERSAO */
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./index.html').then(r => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
});
