const C='beroprint-nota-v14';
const FILES=['./','./index.html','./manifest.webmanifest','./icon-192.png','./icon-512.png','./riwayat-nota.js','./stok-nota.js','../assets/menu.js','../assets/luring.js','../assets/luring-panel.js','../assets/mark.png','../config.js','../vendor/supabase-2.120.1.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(C).then(c=>c.addAll(FILES.map(f=>new Request(f,{cache:'reload'})))));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==C&&!x.startsWith('beroprint-admin-')).map(x=>caches.delete(x)))));self.clients.claim()});
self.addEventListener('fetch',e=>{if(e.request.method!=='GET')return;
 // Permintaan ke layanan lain (mis. Supabase) tidak dicegat, supaya data stok selalu langsung dari server
 if(!e.request.url.startsWith(self.location.origin)&&!e.request.url.includes('fonts.'))return;
 e.respondWith(fetch(e.request).then(r=>{const cp=r.clone();if(r.ok&&(e.request.url.startsWith(self.location.origin)||e.request.url.includes('fonts.')))caches.open(C).then(c=>c.put(e.request,cp));return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('./index.html'))))});
