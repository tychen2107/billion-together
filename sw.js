const cacheName='yiqi-v1.0.24';
const files=['./','./index.html','./app.js?v=1.0.23','./yiqi-cloud.js?v=1.0.22','./report.js?v=1.0.22','./style.css?v=1.0.22','./manifest.webmanifest','./icon-192.png','./icon-512.png','./maskable.png','./brush.webp','./hand.woff','./title.webp','./page-brush-v104.webp'];
self.addEventListener('install',event=>event.waitUntil(caches.open(cacheName).then(cache=>cache.addAll(files))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for (const key of await caches.keys()) if (/^yiqi-v\d+\.\d+\.\d+$/.test(key) && key!==cacheName) await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  if (event.request.method!=='GET' || !event.request.url.startsWith(self.registration.scope)) return;
  if (event.request.mode==='navigate') {
    event.respondWith(fetch(event.request).catch(async()=> (await caches.open(cacheName)).match('./index.html')));
    return;
  }
  event.respondWith(caches.open(cacheName).then(cache=>cache.match(event.request)).then(hit=>hit || fetch(event.request)));
});
