/* BeroPrint Nota: riwayat nota di perangkat ini (IndexedDB)
   Setiap nota tersimpan otomatis saat diisi, jadi "Nota baru" tidak lagi
   menghapus nota sebelumnya. Bekerja tanpa internet dan tanpa login.
   Data TIDAK dikirim ke server; cadangkan lewat "Unduh cadangan". */
(function(){
  'use strict';
  const N = window.BPNota;
  if (!N || !N.open) return;
  const DB = 'beroprint-nota', STORE = 'nota';
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num = v => Math.max(0, parseFloat(v) || 0);
  const rp = n => 'Rp' + Math.round(n || 0).toLocaleString('id-ID');
  const clone = o => JSON.parse(JSON.stringify(o));
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  /* ---------- Penyimpanan ---------- */
  let dbp;
  function db(){
    if (!dbp) dbp = new Promise((ok, no) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => { r.result.createObjectStore(STORE, {keyPath: 'rid'}); };
      r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); };
      r.onerror = () => no(r.error);
      r.onblocked = () => no(new Error('Penyimpanan sedang dipakai tab lain'));
    }).catch(e => { dbp = null; throw e; });
    return dbp;
  }
  async function tx(mode, fn){
    const d = await db();
    return new Promise((ok, no) => {
      const t = d.transaction(STORE, mode); const r = fn(t.objectStore(STORE));
      t.oncomplete = () => ok(r && r.result); t.onerror = t.onabort = () => no(t.error || new Error('Gagal menyimpan'));
    });
  }
  const all = () => tx('readonly', s => s.getAll());
  const get = id => tx('readonly', s => s.get(id));

  const filled = o => !!(o && !o.contoh && (String(o.cust || '').trim() || (o.items || []).some(i => String(i[0] || '').trim() || num(i[2]))));
  // Simpan salinan nota. true = aman (tersimpan atau memang kosong), false = gagal.
  async function keep(o){
    if (!filled(o)) return true;
    if (!o.rid) o.rid = uuid();
    const copy = clone(o);
    try { await tx('readwrite', s => s.put({rid: copy.rid, upd: new Date().toISOString(), o: copy})); return true; }
    catch (e){ return false; }
  }
  let timer, warned = false;
  async function flush(){
    clearTimeout(timer); timer = null;
    const o = N.o(), had = !!o.rid;
    const ok = await keep(o);
    if (ok && !had && o.rid && N.o() === o) N.persist(); // simpan kunci nota yang baru dibuat
    if (!ok && !warned){ warned = true; N.toast('Riwayat nota tidak bisa disimpan di browser ini. Simpan PDF nota Anda.'); }
    return ok;
  }
  window.addEventListener('bp-nota-simpan', () => { clearTimeout(timer); timer = setTimeout(flush, 400); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer) flush(); });
  window.addEventListener('pagehide', () => { if (timer) flush(); });

  /* ---------- Hitungan ringkas ---------- */
  function sum(o){
    const sub = (o.items || []).reduce((s, i) => s + Math.round(num(i[1]) * num(i[2])), 0), tot = sub - Math.min(num(o.disc), sub), dp = num(o.dp);
    const sisa = o.lunas ? 0 : Math.max(0, tot - dp);
    return {tot, sisa, st: tot > 0 && !sisa ? 'Lunas' : dp > 0 ? 'DP' : 'Belum bayar'};
  }
  const tgl = d => { const x = new Date(String(d) + 'T00:00:00'); return isNaN(x) ? String(d || '') : x.toLocaleDateString('id-ID', {day:'numeric', month:'short', year:'numeric'}); };

  /* ---------- Tampilan ---------- */
  const css = document.createElement('style');
  css.textContent = '#dRiw{border:0;padding:0;border-radius:24px;width:min(680px,calc(100vw - 20px));max-height:calc(100dvh - 24px);background:#f6f5f2;color:#16181d}'
    + '#dRiw::backdrop{background:rgba(22,24,29,.4)}'
    + '#dRiw .rh{display:flex;justify-content:space-between;gap:12px;align-items:flex-start;padding:20px 20px 6px}#dRiw h2{margin:0;font-size:21px}#dRiw p{margin:4px 0 0;font-size:13.5px;color:#636874;line-height:1.45}'
    + '#dRiw .rb{padding:10px 20px 20px;display:grid;gap:12px}'
    + '#dRiw input[type=search]{width:100%;font:inherit;font-size:16px;min-height:44px;padding:0 16px;border:1px solid #e6e4df;border-radius:99px;background:#fff}'
    + '#dRiw ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}'
    + '#dRiw li{background:#fff;border-radius:16px;padding:12px 14px;display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;align-items:center}'
    + '#dRiw li.now{box-shadow:inset 0 0 0 2px #1c73a4}#dRiw li b{font-size:15px;overflow-wrap:anywhere}#dRiw li small{display:block;color:#636874;font-size:13px;overflow-wrap:anywhere}'
    + '#dRiw .am{text-align:right;font-variant-numeric:tabular-nums}#dRiw .la{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}'
    + '#dRiw .btn{min-height:44px;font-size:14px;background:#fff;border:1px solid #e6e4df}#dRiw .la .btn:first-child{background:#16181d;color:#fff;border-color:#16181d}#dRiw .rx{width:44px;padding:0;justify-content:center;flex:none}'
    + '#dRiw .no{color:#636874;text-align:center;padding:26px 14px;display:block}#dRiw .rf{display:flex;gap:8px;flex-wrap:wrap;border-top:1px solid #e6e4df;padding-top:14px}#dRiw .up{position:relative;overflow:hidden}#dRiw .up input{position:absolute;inset:0;opacity:0;cursor:pointer}#dRiw .up:focus-within{outline:3px solid #1c73a4;outline-offset:2px}'
    + '#dRiw .rm{border-radius:12px;padding:10px 12px;font-size:14px;background:#e5f4ea;color:#14532d}#dRiw .rm.bad{background:#fdecea;color:#8a1c0c}';
  document.head.appendChild(css);
  document.body.insertAdjacentHTML('beforeend', '<dialog id="dRiw" aria-labelledby="riwT"><div class="rh"><div><h2 id="riwT">Riwayat nota</h2><p id="riwS"></p></div><button class="btn rx" type="button" id="riwX" aria-label="Tutup riwayat">×</button></div>'
    + '<div class="rb"><label><span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Cari nota</span><input type="search" id="riwQ" placeholder="Cari nama, nomor nota, atau barang" autocomplete="off"></label>'
    + '<div id="riwM" class="rm" role="status" hidden></div><ul id="riwL"></ul>'
    + '<div class="rf"><button class="btn" type="button" id="riwDl">Unduh cadangan</button><label class="btn up">Pulihkan dari cadangan<input type="file" id="riwUp" accept="application/json,.json"></label></div>'
    + '<p style="margin:0">Riwayat tersimpan hanya di browser perangkat ini. Unduh cadangan secara berkala, karena riwayat ikut hilang bila data browser dihapus.</p></div></dialog>');
  const btn = document.createElement('button'); btn.className = 'btn'; btn.type = 'button'; btn.id = 'bRiw'; btn.textContent = 'Riwayat';
  $('bNew').after(btn);
  const D = $('dRiw');
  let rows = [], shown = 50;
  function say(t, bad){ const m = $('riwM'); m.textContent = t || ''; m.className = 'rm' + (bad ? ' bad' : ''); m.hidden = !t; }

  function list(){
    const q = $('riwQ').value.trim().toLowerCase(), cur = N.o().rid;
    const hit = rows.filter(r => !q || [r.o.no, r.o.cust, r.o.custWa].concat((r.o.items || []).map(i => i[0])).join(' ').toLowerCase().includes(q));
    $('riwS').textContent = rows.length ? rows.length + ' nota tersimpan di perangkat ini.' : 'Nota yang Anda isi tersimpan otomatis di sini.';
    $('riwL').innerHTML = hit.length ? hit.slice(0, shown).map(r => {
      const o = r.o, s = sum(o), its = (o.items || []).filter(i => i[0]).map(i => i[0]);
      return '<li class="' + (r.rid === cur ? 'now' : '') + '" data-r="' + esc(r.rid) + '"><div><b>' + esc(o.cust || 'Tanpa nama') + '</b><small>' + esc(o.no) + ' · ' + esc(tgl(o.tgl)) + (r.rid === cur ? ' · sedang dibuka' : '') + '</small><small>' + esc(its.slice(0, 2).join(', ')) + (its.length > 2 ? ' +' + (its.length - 2) + ' lagi' : '') + '</small></div>'
        + '<div class="am"><b>' + rp(s.tot) + '</b><small>' + s.st + (s.sisa && s.st === 'DP' ? ', sisa ' + rp(s.sisa) : '') + '</small></div>'
        + '<div class="la"><button class="btn" type="button" data-a="buka">Buka</button><button class="btn" type="button" data-a="salin" title="Salin jadi nota baru">Salin</button><button class="btn" type="button" data-a="hapus">Hapus</button></div></li>';
    }).join('') + (hit.length > shown ? '<li class="no"><button class="btn" type="button" data-a="lagi">Tampilkan lebih banyak</button></li>' : '')
      : '<li class="no">' + (rows.length ? 'Tidak ada nota yang cocok.' : 'Belum ada nota. Isi nota, lalu nota itu muncul di sini.') + '</li>';
  }
  async function reload(){
    try { rows = (await all()).sort((a, b) => String(b.o.tgl || '').localeCompare(String(a.o.tgl || '')) || b.upd.localeCompare(a.upd)); }
    catch (e){ rows = []; say('Riwayat belum bisa dibuka di browser ini. Mode penyamaran biasanya tidak menyimpan riwayat.', true); }
    list();
  }
  btn.onclick = async () => { say(''); shown = 50; $('riwQ').value = ''; await flush(); await reload(); D.showModal(); };
  $('riwX').onclick = () => D.close();
  D.addEventListener('click', e => { if (e.target === D) D.close(); });
  $('riwQ').addEventListener('input', () => { shown = 50; list(); });
  $('riwL').addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    if (b.dataset.a === 'lagi'){ shown += 50; list(); return; }
    const rid = b.closest('li').dataset.r;
    if (b.dataset.a === 'hapus'){
      const r = rows.find(x => x.rid === rid); if (!r) return;
      if (!confirm('Hapus nota ' + r.o.no + (r.o.cust ? ' a.n. ' + r.o.cust : '') + ' dari riwayat? Tidak bisa dikembalikan kecuali ada cadangan.' + (r.o.stok && r.o.stok.at ? '\n\nCatatan stoknya di admin tidak ikut dibatalkan.' : ''))) return;
      try { await tx('readwrite', s => s.delete(rid)); } catch (_){ say('Nota belum terhapus. Coba lagi.', true); return; }
      if (N.o().rid === rid) N.blank(); // nota yang terbuka ikut dikosongkan supaya tidak tersimpan lagi
      await reload(); say('Nota ' + r.o.no + ' dihapus.'); return;
    }
    if (!(await flush())){ say('Nota yang sedang dibuka belum tersimpan, jadi tidak diganti. Coba lagi.', true); return; }
    const r = await get(rid).catch(() => null);
    if (!r){ say('Nota tidak ditemukan. Muat ulang halaman.', true); return; }
    if (b.dataset.a === 'buka'){ N.open(clone(r.o)); N.toast('Nota ' + r.o.no + ' dibuka'); }
    else { N.copy(clone(r.o)); }
    D.close();
  });

  /* ---------- Cadangan ---------- */
  $('riwDl').onclick = async () => {
    await flush();
    let data; try { data = await all(); } catch (e){ say('Cadangan belum bisa dibuat di browser ini.', true); return; }
    const f = {app: 'beroprint-nota', versi: 1, dibuat: new Date().toISOString(), pengaturan: N.settings(), penghitung: N.counter(), nota: data};
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(f)], {type: 'application/json'}));
    const d = new Date(), p = n => String(n).padStart(2, '0');
    a.download = 'cadangan-nota-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.json';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    say(data.length + ' nota dan pengaturan usaha diunduh.');
  };
  const okNota = r => r && typeof r.rid === 'string' && typeof r.upd === 'string' && r.o && typeof r.o === 'object' && r.o.rid === r.rid && Array.isArray(r.o.items) && r.o.items.every(Array.isArray);
  $('riwUp').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    let j; try { j = JSON.parse(await f.text()); } catch (_){ j = null; }
    if (!j || j.app !== 'beroprint-nota' || !Array.isArray(j.nota)){ say('File ini bukan cadangan nota BeroPrint.', true); return; }
    const good = j.nota.filter(okNota), bad = j.nota.length - good.length;
    try {
      await flush();
      const have = {}; (await all()).forEach(r => have[r.rid] = r.upd);
      const add = good.filter(r => !have[r.rid] || r.upd > have[r.rid]);
      await tx('readwrite', s => { add.forEach(r => s.put({rid: r.rid, upd: r.upd, o: r.o})); });
      N.counter(Math.max(N.counter(), Number(j.penghitung) || 0));
      const c = add.find(r => r.rid === N.o().rid); if (c) N.open(clone(c.o));
      await reload();
      say(add.length + ' nota dipulihkan' + (good.length - add.length ? ', ' + (good.length - add.length) + ' sudah ada' : '') + (bad ? ', ' + bad + ' rusak dan dilewati' : '') + '.');
    } catch (_){ say('Cadangan belum dipulihkan. Riwayat yang ada tidak berubah.', true); return; }
    if (j.pengaturan && typeof j.pengaturan === 'object' && confirm('Pulihkan juga pengaturan usaha (alamat, rekening, logo) dari cadangan? Pengaturan di perangkat ini akan diganti.')) N.settings(j.pengaturan);
  };

  window.BPRiwayat = {keep, flush};
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  // Nota yang sudah ada langsung masuk riwayat, lalu buka nota kiriman dari halaman Pesanan (bila ada)
  flush().then(ok => {
    let h = null; try { h = JSON.parse(localStorage.getItem('bp_dari_pesanan')); } catch (_){}
    if (!h || !h.rid || !Array.isArray(h.items)) return;
    if (!ok){ N.toast('Nota yang terbuka belum tersimpan, jadi pesanan belum dibuka. Muat ulang halaman.'); return; }
    localStorage.removeItem('bp_dari_pesanan'); N.open(h); N.toast('Nota pesanan ' + h.no + ' siap dicetak');
  });
})();
