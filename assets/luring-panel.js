/* BeroPrint: tanda Online / Offline / Sinkronisasi dan panel "Sinkronisasi" (dipakai admin dan nota) */
(function(){
  'use strict';
  const L = window.BPLuring; if (!L) return;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const jam = t => t ? new Date(t).toLocaleString('id-ID', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}) : '';
  const css = document.createElement('style');
  css.textContent = `.bpl-chip{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 14px;border:0;border-radius:999px;background:#fff;color:#16181d;font:600 13px/1 inherit;font-family:inherit;white-space:nowrap;cursor:pointer}
.bpl-chip i{width:9px;height:9px;border-radius:50%;background:#1f8a4c;flex:none}.bpl-chip.off i{background:#80858f}.bpl-chip.jalan i{background:#1c73a4;animation:bplk 1s infinite alternate}.bpl-chip.tunda i{background:#b26a00}.bpl-chip.gagal{background:#fdecea;color:#8a1c0c}.bpl-chip.gagal i{background:#c0392b}
@keyframes bplk{to{opacity:.25}}@media (prefers-reduced-motion:reduce){.bpl-chip i{animation:none!important}}
.bpl-chip:focus-visible,.bpl button:focus-visible{outline:3px solid #1c73a4;outline-offset:2px}
.bpl{width:min(560px,calc(100vw - 24px));max-height:min(86vh,760px);border:0;border-radius:24px;padding:24px;color:#16181d;background:#fff;font-family:inherit;font-size:14px;line-height:1.5;overflow:auto;box-sizing:border-box}
.bpl::backdrop{background:rgba(22,24,29,.45)}.bpl h2{margin:0 0 4px;font-size:22px;letter-spacing:-.02em}.bpl h3{margin:22px 0 8px;font-size:15px}.bpl p{margin:0;color:#5b606a}
.bpl ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}.bpl li{background:#f4f4f3;border-radius:14px;padding:12px 14px;overflow-wrap:anywhere}.bpl li b{display:block;font-weight:600}.bpl li small{color:#5b606a;font-size:13px}.bpl li.x{background:#fdecea}.bpl li.x small{color:#8a1c0c}
.bpl .ak{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.bpl button{min-height:44px;padding:0 16px;border-radius:999px;border:1px solid #cfd1d6;background:#fff;color:#16181d;font:600 14px/1.1 inherit;font-family:inherit;cursor:pointer}.bpl button.u{background:#16181d;border-color:#16181d;color:#fff}.bpl button:disabled{opacity:.5}
.bpl details{margin-top:20px}.bpl summary{cursor:pointer;font-weight:600;min-height:32px}.bpl .log{display:grid;gap:6px;margin-top:8px}.bpl .log div{border-top:1px solid #ecebe7;padding-top:6px;overflow-wrap:anywhere}`;
  document.head.appendChild(css);
  const chip = document.createElement('button'); chip.type = 'button'; chip.className = 'bpl-chip'; chip.id = 'bplChip'; chip.hidden = true; chip.setAttribute('aria-live', 'polite');
  const dlg = document.createElement('dialog'); dlg.className = 'bpl'; dlg.id = 'bplPanel'; dlg.setAttribute('aria-labelledby', 'bplT'); document.body.appendChild(dlg);

  function gambar(){
    const s = L.status(), k = s.kirim ? 'jalan' : s.putus ? 'off' : s.gagal ? 'gagal' : s.tunggu ? 'tunda' : '';
    const t = (s.kirim ? 'Sinkronisasi' : s.putus ? 'Offline' : 'Online') + (s.perluMasuk && s.tunggu && !s.putus ? ' · perlu masuk lagi' : s.gagal ? ' · ' + s.gagal + ' perlu diperiksa' : s.tunggu ? ' · ' + s.tunggu + ' menunggu' : '');
    const h = '<i aria-hidden="true"></i>' + esc(t); if (chip.innerHTML !== h) chip.innerHTML = h; chip.className = 'bpl-chip ' + k; if (dlg.open) isi();
  }
  function sebab(e){
    const m = e.m || '', x = m.match(/(LEBIH_BAYAR|KUNCI_DIPAKAI|KONFLIK): (.*)/);
    if (/STOK_KURANG/.test(m)){ let d = []; try { d = JSON.parse(e.d) || []; } catch (_){} return 'Stok tidak cukup. ' + (d.length ? d.map(b => b.name + ': tersedia ' + b.stok + ', perlu ' + b.perlu).join('; ') + '.' : m.replace(/.*STOK_KURANG:?\s*/, '') + '.'); }
    if (x) return x[2][0].toUpperCase() + x[2].slice(1) + '.' + (x[1] === 'KONFLIK' ? ' Versi mana yang dipakai?' : '');
    return m;
  }
  function tombol(o){
    const b = (c, t, u) => '<button type="button" data-seq="' + o.seq + '" data-cara="' + c + '"' + (u ? ' class="u"' : '') + '>' + t + '</button>', m = o.err.m;
    if (/KONFLIK/.test(m)) return b('timpa', 'Pakai versi saya') + b('buang', 'Pakai versi server');
    if (/STOK_KURANG/.test(m)) return b('minus', 'Kirim walau stok minus') + b('coba', 'Coba lagi') + b('buang', 'Buang catatan');
    return b('coba', 'Coba lagi') + b('buang', 'Buang catatan');
  }
  let pasang = null, sibuk = false;
  async function isi(){
    const s = L.status(), log = await L.catatan().catch(() => []), g = s.antre.filter(o => o.st === 'gagal'), ent = new Set(g.map(o => o.ent)), w = s.antre.filter(o => o.st === 'tunggu');
    const fokus = document.activeElement && dlg.contains(document.activeElement) ? document.activeElement.dataset.f : null, buka = dlg.querySelector('details') && dlg.querySelector('details').open;
    dlg.innerHTML = '<h2 id="bplT">Sinkronisasi</h2><p>' + (s.kirim ? 'Sedang mengirim catatan ke server.' : s.putus ? 'Sedang offline. Catatan baru disimpan di perangkat ini, lalu dikirim otomatis saat internet kembali.' : s.perluMasuk && s.tunggu ? 'Sesi login habis. Masuk lagi supaya catatan yang menunggu bisa dikirim.' : 'Terhubung ke server.')
      + (s.at ? ' Data di perangkat ini diperbarui ' + esc(jam(s.at)) + '.' : '') + '</p>'
      + (g.length ? '<h3>Perlu diperiksa</h3><ul>' + g.map(o => '<li class="x"><b>' + esc(o.label) + '</b><small>' + esc(sebab(o.err)) + ' Dicatat ' + esc(jam(o.at)) + '.</small><div class="ak">' + tombol(o) + '</div></li>').join('') + '</ul>' : '')
      + (w.length ? '<h3>Menunggu dikirim</h3><ul>' + w.map(o => '<li><b>' + esc(o.label) + '</b><small>' + esc(jam(o.at)) + (ent.has(o.ent) ? ' · menunggu catatan di atas diputuskan' : '') + '</small></li>').join('') + '</ul>' : '')
      + (!g.length && !w.length ? '<h3>Semua catatan sudah terkirim</h3>' : '')
      + '<div class="ak">' + (s.perluMasuk && !s.putus ? '<button type="button" class="u" data-f="masuk">Masuk lagi</button>' : '<button type="button" class="u" data-f="sinkron"' + (sibuk ? ' disabled' : '') + '>' + (sibuk ? 'Memeriksa…' : 'Sinkronkan sekarang') + '</button>') + (pasang ? '<button type="button" data-f="pasang">Pasang di perangkat ini</button>' : '') + '<button type="button" data-f="tutup">Tutup</button></div>'
      + '<p style="margin-top:16px;font-size:13px">Tetap perlu internet: ubah produk dan harga, foto, file desain, impor, cadangan, dan password. Data usaha tersimpan di perangkat ini sampai Anda keluar, jadi keluarlah bila memakai perangkat orang lain.</p>'
      + (log.length ? '<details' + (buka ? ' open' : '') + '><summary>Catatan sinkronisasi</summary><div class="log">' + log.slice(0, 60).map(c => '<div><b>' + ({terkirim: 'Terkirim', gagal: 'Ditolak', tunda: 'Ditunda', putus: 'Koneksi putus', dibuang: 'Dibuang'}[c.jenis] || esc(c.jenis)) + '</b> ' + esc(jam(c.at)) + (c.label ? '<br>' + esc(c.label) : '') + (c.pesan && c.jenis !== 'dibuang' ? '<br><small>' + esc(sebab({m: c.pesan})) + '</small>' : '') + '</div>').join('') + '</div></details>' : '');
    if (fokus){ const f = dlg.querySelector('[data-f="' + fokus + '"]'); if (f) f.focus(); }
  }
  dlg.addEventListener('click', async e => {
    if (e.target === dlg) return dlg.close(); const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.f === 'tutup') return dlg.close(); if (b.dataset.f === 'masuk') return location.assign(location.pathname.replace(/nota\/.*$/, 'admin/')), location.reload();
    if (b.dataset.f === 'pasang'){ const p = pasang; pasang = null; p.prompt(); return isi(); }
    if (b.dataset.f === 'sinkron'){ sibuk = true; isi(); await L.sinkron(); sibuk = false; return isi(); }
    if (b.dataset.cara){ if (b.dataset.cara === 'buang' && !confirm('Catatan ini dan lanjutannya dihapus dari antrean dan tidak dikirim. Lanjutkan?')) return; dlg.querySelectorAll('[data-cara]').forEach(x => x.disabled = true); await L.putuskan(+b.dataset.seq, b.dataset.cara); isi(); }
  });
  chip.onclick = () => { dlg.showModal(); isi(); };
  window.addEventListener('bp-luring', gambar);
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pasang = e; if (dlg.open) isi(); });
  window.BPLuringPanel = {tampil: wadah => { if (!chip.isConnected) wadah.prepend(chip); chip.hidden = false; gambar(); }, sembunyi: () => { chip.hidden = true; }};
})();
