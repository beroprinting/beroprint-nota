/* Admin BeroPrint: berkas aplikasi disimpan supaya halaman terbuka lagi tanpa internet.
   Data usaha TIDAK lewat sini (ada di IndexedDB, lihat assets/luring.js). */
const V = 'beroprint-admin-v1';
const FILES = ['./', './manifest.webmanifest', './stok.css?v=7', './stok.js?v=7', './pesanan.js?v=7', './laporan.js?v=7', './analisis.js?v=7', './keuangan.js?v=7', './katalog.js?v=7',
  '../assets/bp.css', '../assets/menu.js', '../assets/mark.png', '../assets/luring.js', '../assets/luring-panel.js', '../config.js', '../vendor/supabase-2.120.1.js', '../icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, {cache: 'reload'}))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x.startsWith('beroprint-admin-') && x !== V).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || (u.origin !== self.location.origin && !/^fonts\./.test(u.hostname))) return;
  e.respondWith((async () => {
    const c = await caches.open(V), simpanan = async () => (await c.match(e.request)) || c.match(e.request, {ignoreSearch: true}), dariWeb = fetch(e.request).then(r => { if (r.ok || r.type === 'opaque'){ const cp = r.clone(); e.waitUntil(c.put(e.request.mode === 'navigate' ? './' : e.request, cp).catch(() => {})); } return r; });
    dariWeb.catch(() => {});
    // Web dulu supaya selalu versi terbaru; bila 4 detik belum dijawab, pakai simpanan
    const cepat = await Promise.race([dariWeb.catch(() => null), new Promise(ok => setTimeout(ok, 4000, null))]); if (cepat) return cepat;
    return (e.request.mode === 'navigate' ? await c.match('./') : await simpanan()) || dariWeb;
  })());
});
