// Pembersih: versi lama aplikasi nota dipasang di alamat utama.
// Nota sekarang ada di /nota/ dengan service worker sendiri.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',e=>{e.waitUntil((async()=>{
  const keys=await caches.keys();
  await Promise.all(keys.filter(k=>k==='beroprint-v1').map(k=>caches.delete(k)));
  await self.registration.unregister();
  const cs=await self.clients.matchAll({type:'window'});
  cs.forEach(c=>c.navigate(c.url));
})())});
