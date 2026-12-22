/* BeroPrint Nota: riwayat nota (IndexedDB) + sinkron ke akun admin
   Setiap nota tersimpan otomatis saat diisi, jadi "Nota baru" tidak lagi
   menghapus nota sebelumnya. Bekerja tanpa internet dan tanpa login.
   Bila admin sedang masuk, riwayat, pengaturan usaha, dan kalkulator disamakan
   dengan database, jadi isinya sama di HP dan laptop. Tanpa login data tetap
   hanya di perangkat ini.
   Baris: {rid, upd, o, rev, sync, luar, del}. Belum terkirim bila upd <> sync. */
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

  // Perbandingan isi tanpa bergantung urutan kolom (jsonb di server mengubah urutannya)
  const rapi = v => Array.isArray(v) ? v.map(rapi) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((a, k) => { if (v[k] !== undefined) a[k] = rapi(v[k]); return a; }, {}) : v;
  const teks = v => JSON.stringify(rapi(v)), sama = (a, b) => teks(a) === teks(b);
  const filled = o => !!(o && !o.contoh && (String(o.cust || '').trim() || (o.items || []).some(i => String(i[0] || '').trim() || num(i[2]))));
  // Simpan salinan nota. true = aman (tersimpan atau memang kosong), false = gagal.
  async function keep(o){
    if (!filled(o)) return true;
    if (!o.rid) o.rid = uuid();
    const copy = clone(o);
    // Isi yang sama tidak ditulis ulang, supaya tidak dianggap perubahan baru
    try { await tx('readwrite', s => { s.get(copy.rid).onsuccess = e => { const l = e.target.result; if (l && !l.del && sama(l.o, copy)) return; s.put(Object.assign({}, l, {rid: copy.rid, upd: new Date().toISOString(), o: copy, del: false})); }; }); antre(); return true; }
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
    + '<p style="margin:0">Saat masuk sebagai admin, riwayat ini tersimpan di akun dan sama di semua perangkat. Tanpa login, riwayat hanya ada di browser ini.</p></div></dialog>');
  const btn = document.createElement('button'); btn.className = 'btn'; btn.type = 'button'; btn.id = 'bRiw'; btn.textContent = 'Riwayat';
  $('bNew').after(btn);
  const D = $('dRiw');
  let rows = [], shown = 50;
  function say(t, bad){ const m = $('riwM'); m.textContent = t || ''; m.className = 'rm' + (bad ? ' bad' : ''); m.hidden = !t; }

  function list(){
    const q = $('riwQ').value.trim().toLowerCase(), cur = N.o().rid;
    const hit = rows.filter(r => !q || [r.o.no, r.o.cust, r.o.custWa].concat((r.o.items || []).map(i => i[0])).join(' ').toLowerCase().includes(q));
    $('riwS').textContent = rows.length ? rows.length + (sb ? ' nota. ' + ket() : ' nota tersimpan di perangkat ini. Masuk sebagai admin supaya tersinkron.') : 'Nota yang Anda isi tersimpan otomatis di sini.';
    $('riwL').innerHTML = hit.length ? hit.slice(0, shown).map(r => {
      const o = r.o, s = sum(o), its = (o.items || []).filter(i => i[0]).map(i => i[0]);
      return '<li class="' + (r.rid === cur ? 'now' : '') + '" data-r="' + esc(r.rid) + '"><div><b>' + esc(o.cust || 'Tanpa nama') + '</b><small>' + esc(o.no) + ' · ' + esc(tgl(o.tgl)) + (r.rid === cur ? ' · sedang dibuka' : '') + '</small><small>' + esc(its.slice(0, 2).join(', ')) + (its.length > 2 ? ' +' + (its.length - 2) + ' lagi' : '') + '</small></div>'
        + '<div class="am"><b>' + rp(s.tot) + '</b><small>' + s.st + (s.sisa && s.st === 'DP' ? ', sisa ' + rp(s.sisa) : '') + '</small></div>'
        + '<div class="la"><button class="btn" type="button" data-a="buka">Buka</button><button class="btn" type="button" data-a="salin" title="Salin jadi nota baru">Salin</button><button class="btn" type="button" data-a="hapus">Hapus</button></div></li>';
    }).join('') + (hit.length > shown ? '<li class="no"><button class="btn" type="button" data-a="lagi">Tampilkan lebih banyak</button></li>' : '')
      : '<li class="no">' + (rows.length ? 'Tidak ada nota yang cocok.' : 'Belum ada nota. Isi nota, lalu nota itu muncul di sini.') + '</li>';
  }
  async function reload(){
    try { rows = (await all()).filter(r => !r.del).sort((a, b) => String(b.o.tgl || '').localeCompare(String(a.o.tgl || '')) || b.upd.localeCompare(a.upd)); }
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
      if (!confirm('Hapus nota ' + r.o.no + (r.o.cust ? ' a.n. ' + r.o.cust : '') + ' dari riwayat? Nota ini hilang dari semua perangkat Anda.' + (r.o.stok && r.o.stok.at ? '\n\nCatatan stoknya di admin tidak ikut dibatalkan.' : ''))) return;
      // Yang sudah pernah terkirim ditandai dulu, supaya terhapus juga di perangkat lain
      try { await tx('readwrite', s => r.rev ? s.put(Object.assign({}, r, {del: true, upd: new Date().toISOString()})) : s.delete(rid)); antre(); } catch (_){ say('Nota belum terhapus. Coba lagi.', true); return; }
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
    let data; try { data = (await all()).filter(r => !r.del).map(r => ({rid: r.rid, upd: r.upd, o: r.o})); } catch (e){ say('Cadangan belum bisa dibuat di browser ini.', true); return; }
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
      const have = {}; (await all()).forEach(r => { if (!r.del) have[r.rid] = r.upd; });
      const add = good.filter(r => !have[r.rid] || r.upd > have[r.rid]);
      await tx('readwrite', s => { add.forEach(r => { s.get(r.rid).onsuccess = e => s.put(Object.assign({}, e.target.result, {rid: r.rid, upd: r.upd, o: r.o, del: false})); }); }); antre();
      N.counter(Math.max(N.counter(), Number(j.penghitung) || 0));
      const c = add.find(r => r.rid === N.o().rid); if (c) N.open(clone(c.o));
      await reload();
      say(add.length + ' nota dipulihkan' + (good.length - add.length ? ', ' + (good.length - add.length) + ' sudah ada' : '') + (bad ? ', ' + bad + ' rusak dan dilewati' : '') + '.');
    } catch (_){ say('Cadangan belum dipulihkan. Riwayat yang ada tidak berubah.', true); return; }
    if (j.pengaturan && typeof j.pengaturan === 'object' && confirm('Pulihkan juga pengaturan usaha (alamat, rekening, logo) dari cadangan? Pengaturan di perangkat ini akan diganti.')) N.settings(j.pengaturan);
  };

  /* ---------- Sinkron ke akun admin ---------- */
  let sb = null, jalan = false, lagi = false, tSync, gagal = false, tunda = 0;
  const ls = {get(k){ try { return JSON.parse(localStorage.getItem(k)); } catch (_){ return null; } }, set(k, v){ try { localStorage.setItem(k, JSON.stringify(v)); } catch (_){} }};
  const ket = () => gagal ? 'Belum tersinkron, dicoba lagi otomatis.' : tunda ? tunda + ' belum terkirim.' : 'Tersinkron di semua perangkat.';
  function lampu(){ const e = $('bpSync'); if (!e || !sb) return; e.hidden = false; e.classList.toggle('tunda', gagal || tunda > 0); e.textContent = jalan ? 'Menyinkronkan…' : gagal ? 'Belum tersinkron' : tunda ? tunda + ' belum terkirim' : 'Tersinkron'; }
  function antre(ms){ if (!sb) return; clearTimeout(tSync); tSync = setTimeout(sinkron, ms ?? 1500); }
  // Nota contoh bawaan yang dulu tersimpan otomatis tidak dikirim ke akun selama isinya belum diubah
  const contoh = o => o.cust === 'Ibu Rina' && !o.custWa && !o.stok && !o.pesanan && num(o.dp) === 500000 && !num(o.disc)
    && (o.items || []).map(i => i.slice(0, 3).join('|')).join(';') === 'Brosur A5 art paper 150gr|500|1200;Kartu nama 2 sisi (1 box)|3|45000;Stiker vinyl A3+|10|12000;X-banner 60×160 + rangka|1|85000';
  const kotor = l => l.upd !== l.sync && !(!l.rev && contoh(l.o));
  const buka = l => N.o().rid === l.rid;
  // Terapkan satu nota dari server ke perangkat ini. Perubahan lokal yang bentrok disimpan sebagai salinan, tidak dibuang.
  async function terima(r){
    if (buka({rid: r.id}) && timer) await flush();
    const l = await get(r.id);
    if (l && l.rev === r.rev && !kotor(l)) return;
    const s = {rid: r.id, upd: r.updated_at, sync: r.updated_at, o: r.data, rev: r.rev, luar: !l || !!l.luar};
    if (l && kotor(l)){
      const inti = o => Object.assign({}, o, {stok: null});
      // Beda hanya di catatan "sudah dicatat ke stok": bukan bentrok, ikuti yang sudah tercatat di server
      if (!l.del && !r.deleted_at && l.rev !== r.rev && sama(inti(l.o), inti(r.data)) && r.data.stok){ await tx('readwrite', t => t.put(s)); if (buka(s)) N.open(clone(s.o)); return; }
      if (!l.del && !r.deleted_at && sama(l.o, r.data)){ await tx('readwrite', t => t.put(Object.assign({}, l, {rev: r.rev, sync: l.upd}))); return; }
      if (l.rev === r.rev) return; // perubahan kita belum terkirim, tidak ada yang baru dari server
      if (l.del && r.deleted_at){ await tx('readwrite', t => t.delete(r.id)); return; }
      if (r.deleted_at){ await tx('readwrite', t => t.put(Object.assign({}, l, {rev: r.rev}))); return; } // dihapus di sana, diedit di sini: pertahankan yang diedit
      if (l.o.pesanan && !l.rev){ await tx('readwrite', t => t.put(Object.assign({}, l, {rev: r.rev}))); return; } // nota dari pesanan: isi terbaru dari pesanannya yang dipakai
      if (!l.del){
        const c = clone(l.o); c.rid = uuid(); delete c.stok; if (!/ \(salinan\)$/.test(c.no || '')) c.no = (c.no || '') + ' (salinan)';
        await tx('readwrite', t => t.put({rid: c.rid, upd: new Date().toISOString(), o: c}));
        N.toast('Nota ' + r.data.no + ' juga diubah di perangkat lain. Versi perangkat ini disimpan sebagai salinan.');
      }
    }
    if (r.deleted_at){ if (l) await tx('readwrite', t => t.delete(r.id)); if (buka({rid: r.id})) N.blank(); return; }
    await tx('readwrite', t => t.put(s));
    if (buka(s) && !sama(N.o(), s.o)) N.open(clone(s.o));
  }
  async function tarik(){
    const mulai = ls.get('bp_nota_tarik'), PG = 500; let akhir = mulai;
    for (let a = 0; ; a += PG){
      let q = sb.from('notas').select('*').order('updated_at').order('id').range(a, a + PG - 1);
      if (mulai) q = q.gte('updated_at', new Date(new Date(mulai) - 12e4).toISOString());
      const r = await q; if (r.error) throw r.error;
      for (const x of r.data){ await terima(x); if (!akhir || x.updated_at > akhir) akhir = x.updated_at; }
      if (r.data.length < PG) break;
    }
    if (akhir) ls.set('bp_nota_tarik', akhir);
  }
  async function kirim(){
    for (const l of (await all()).filter(kotor)){
      if (!/^[0-9a-f-]{36}$/i.test(l.rid)) continue;
      const r = await sb.rpc('sync_nota', {p_id: l.rid, p_rev: l.rev || null, p_data: l.o, p_deleted: !!l.del}); if (r.error) throw r.error;
      if (r.data.status === 'konflik'){ await terima(r.data.nota); lagi = true; continue; }
      await tx('readwrite', t => { t.get(l.rid).onsuccess = e => { const n = e.target.result; if (!n) return; if (l.del && n.upd === l.upd) t.delete(l.rid); else t.put(Object.assign(n, {rev: r.data.rev, sync: l.upd})); }; });
    }
  }
  // Pengaturan usaha dan kalkulator: satu isi untuk semua perangkat
  const cap = v => { let h = 5381; const t = teks(v); for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) | 0; return h + ':' + t.length; };
  const SET = {nota: {lokal: 'bp_set', isi: v => N.settings(v), tanya: true}, kalkulator: {lokal: 'bp_calc2', isi: v => N.kalk(v)}};
  async function setelan(){
    const r = await sb.from('app_settings').select('*'); if (r.error) throw r.error;
    for (const k in SET){
      const c = SET[k], ada = localStorage.getItem(c.lokal) !== null, st = ls.get('bp_sinkron_' + k) || {}, s = r.data.find(x => x.key === k), kini = clone(c.isi());
      const beda = ada && cap(kini) !== st.cap, baru = s && s.rev !== st.rev;
      const pakai = v => { c.isi(clone(v)); ls.set('bp_sinkron_' + k, {rev: s.rev, cap: cap(c.isi())}); };
      if (!beda && !baru) continue;
      if (s && baru && cap(s.value) === cap(kini)){ ls.set('bp_sinkron_' + k, {rev: s.rev, cap: cap(kini)}); continue; }
      if (baru && (!beda || !c.tanya || confirm('Pengaturan usaha (alamat, rekening, logo) di akun berbeda dengan perangkat ini.\n\nOK = pakai yang dari akun\nBatal = pakai yang di perangkat ini untuk semua perangkat'))){ pakai(s.value); continue; }
      const w = await sb.rpc('save_setting', {p_key: k, p_rev: s ? s.rev : null, p_value: kini}); if (w.error) throw w.error;
      if (w.data.status === 'ok') ls.set('bp_sinkron_' + k, {rev: w.data.rev, cap: cap(kini)}); else lagi = true;
    }
  }
  async function sinkron(){
    if (!sb) return; if (jalan){ lagi = true; return; }
    jalan = true; lagi = false; lampu();
    try {
      await flush(); await tarik(); await kirim(); await setelan(); gagal = false;
      // Nomor nota baru melanjutkan nomor terbesar dari semua perangkat
      const pre = (N.settings().pre || 'BP').trim() + '-', L = await all(), big = Math.max(0, ...L.map(r => String(r.o.no || '')).filter(n => n.startsWith(pre)).map(n => +((n.slice(pre.length).match(/^\d{4}-(\d{1,5})$/) || [])[1] || 0)));
      if (big > N.counter()){ N.counter(big); if (!filled(N.o()) && !N.o().rid) N.blank(); }
    } catch (_){ gagal = true; }
    try { tunda = (await all()).filter(kotor).length; } catch (_){}
    jalan = false; lampu(); if (D.open) reload(); if (lagi) antre(400); else if (gagal) antre(30000);
  }
  window.addEventListener('bp-admin-siap', () => { sb = window.BPSb; sinkron(); });
  window.addEventListener('bp-set-simpan', () => antre(3000));
  window.addEventListener('online', () => antre(200));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) antre(200); });
  setInterval(() => { if (!document.hidden && sb && !jalan) antre(0); }, 60000);

  window.BPRiwayat = {keep, flush, sinkron};
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  // Nota yang sudah ada langsung masuk riwayat, lalu buka nota kiriman dari halaman Pesanan (bila ada)
  flush().then(ok => {
    let h = null; try { h = JSON.parse(localStorage.getItem('bp_dari_pesanan')); } catch (_){}
    if (!h || !h.rid || !Array.isArray(h.items)) return;
    if (!ok){ N.toast('Nota yang terbuka belum tersimpan, jadi pesanan belum dibuka. Muat ulang halaman.'); return; }
    localStorage.removeItem('bp_dari_pesanan'); N.open(h); N.toast('Nota pesanan ' + h.no + ' siap dicetak');
  });
})();
