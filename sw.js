const prefix='finlife-shell-'+self.registration.scope;
const cacheName=prefix+'-1.1.1-shell-1';
const paths=['./','./index.html','./app.js','./model.js','./storage.js','./cloud.js','./cloud-session.js','./cloud-config.js','./style.css','./manifest.webmanifest','./icons/icon-192.png','./icons/icon-512.png','./icons/apple.png','./icons/maskable.png'];
self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(cacheName);
    await cache.addAll(paths.map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'})));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    await Promise.all((await caches.keys()).filter(name=>name.startsWith(prefix+'-') && name!==cacheName).map(name=>caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET' || !url.href.startsWith(self.registration.scope)) return;
  const cached=paths.find(path=>new URL(path,self.registration.scope).pathname===url.pathname);
  if(!cached && event.request.mode!=='navigate') return;
  event.respondWith((async()=>{
    const cache=await caches.open(cacheName);
    const path=event.request.mode==='navigate' ? './index.html' : cached;
    return await cache.match(new URL(path,self.registration.scope)) || fetch(event.request);
  })());
});
