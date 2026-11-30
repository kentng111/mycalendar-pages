// オフライン用：通信できないときは、前回開いた画面を表示する（ネットワーク優先）
const C = 'mycal-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => {
    const cp = res.clone();
    caches.open(C).then(c => c.put(r, cp)).catch(() => {});
    return res;
  }).catch(() => caches.match(r, { ignoreSearch: true }).then(x => x || caches.match('./'))));
});
