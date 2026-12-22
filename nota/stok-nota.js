/* BeroPrint Nota: panel "Stok (admin)"
   Hanya muncul bila perangkat ini sedang masuk sebagai admin di /admin/.
   Tanpa login, nota bekerja persis seperti biasa. Panel ini tidak mengubah
   isi, cetak, PDF, maupun kiriman WA nota; ia hanya menautkan barang ke produk
   dan mencatat pengurangan stok SEKALI per nota (kunci unik nota_key). */
(function(){
  'use strict';
  const C = window.BP_CONFIG || {}, N = window.BPNota;
  if (!N || !window.supabase || !C.supabaseUrl || !C.supabaseAnonKey) return;
  const $ = id => document.getElementById(id);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num = v => Math.max(0, parseFloat(v) || 0);
  const rp = n => 'Rp' + Math.round(n || 0).toLocaleString('id-ID');
  const qf = n => (Number(n) || 0).toLocaleString('id-ID', {maximumFractionDigits: 3});
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));
  const hariIni = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  let sb, P = [], byId = {}, server = null, busy = false;

  // Satuan produk: satuan dasar + satuan lain dengan isi dan harganya sendiri
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const unitsOf = p => [{unit: p.unit || 'pcs', factor: 1, price: p.price > 0 ? p.price : null}].concat(p.sell_by === 'm2' ? [] : p.units);
  // Isi satuan untuk barang ini; null = satuannya tidak dikenal produk
  function faktor(i){ if (!i[5]) return 1; if (num(i[6]) > 0) return num(i[6]); const p = byId[i[4]], u = p && unitsOf(p).find(x => same(x.unit, i[5])); return u ? Number(u.factor) : null; }
  function lines(){
    const O = N.o();
    return O.items.map((i, k) => ({i, k})).filter(x => x.i[4] && byId[x.i[4]] && num(x.i[1]) > 0 && faktor(x.i))
      .map(x => ({line: x.k + 1, product_id: x.i[4], name: String(x.i[0] || byId[x.i[4]].name), qty: num(x.i[1]), price: Math.round(num(x.i[2])), unit: x.i[5] || null, factor: faktor(x.i)}));
  }
  // Nota lama (tanpa satuan) harus tetap menghasilkan tanda yang sama
  const sig = ls => JSON.stringify(ls.map(l => [l.line, l.product_id, l.qty, l.price].concat(l.unit ? [l.unit, l.factor] : [])));
  function totals(){
    const O = N.o();
    const sub = O.items.reduce((s, i) => s + Math.round(num(i[1]) * num(i[2])), 0), disc = Math.min(num(O.disc), sub), tot = sub - disc;
    const dp = num(O.dp), pel = O.lunas ? Math.max(0, tot - dp) : 0, bb = Math.max(0, tot - dp - pel);
    return {sub: Math.round(sub), disc: Math.round(disc), tot: Math.round(tot), paid: Math.round(Math.min(tot, dp + pel)), st: tot > 0 && bb === 0 ? 'LUNAS' : dp > 0 ? 'DP' : 'BELUM BAYAR'};
  }
  const pLabel = p => p.name + (p.variant ? ' · ' + p.variant : '') + (p.sku ? ' (' + p.sku + ')' : '');

  function render(){
    const box = $('bpStok'); if (!box) return;
    const O = N.o();
    if (O.pesanan){ box.innerHTML = '<h2>Stok <span class="bps-tag">Admin</span></h2><p class="bps-st ok">Nota ini dibuat dari pesanan <b>' + esc(O.pesanan.no) + '</b>. Stok dan pembayarannya diatur di <a href="../admin/#pesanan">halaman Pesanan</a>, jadi tidak perlu dicatat lagi di sini.</p>'; return; }
    const rows = O.items.map((i, k) => ({i, k})).filter(x => x.i[0] || num(x.i[2]));
    const post = O.stok || null; // {key, at, sig}
    const cur = lines(), changed = post && (post.sig !== sig(cur) || post.pay !== totals().paid || post.tot !== totals().tot);
    const voided = server && server.voided_at;
    let st;
    if (!post || voided) st = '<p class="bps-st"><b>Belum dicatat ke stok.</b> ' + (voided ? 'Catatan sebelumnya sudah dibatalkan. ' : '') + 'Stok tidak berubah sampai Anda menekan "Catat ke stok".</p>';
    else if (changed) st = '<p class="bps-st warn"><b>Nota berubah sejak dicatat</b> (' + new Date(post.at).toLocaleString('id-ID', {dateStyle:'medium', timeStyle:'short'}) + '). Tekan "Perbarui catatan stok" agar stok mengikuti nota ini.</p>';
    else st = '<p class="bps-st ok"><b>Sudah tercatat ke stok</b> · ' + new Date(post.at).toLocaleString('id-ID', {dateStyle:'medium', timeStyle:'short'}) + '. Menekan lagi tidak mengurangi stok dua kali.</p>';
    const opts = sel => '<option value="">Tidak ditautkan</option>' + P.map(p => '<option value="' + p.id + '"' + (p.id === sel ? ' selected' : '') + '>' + esc(pLabel(p)) + '</option>').join('');
    const lowName = {}; P.forEach(p => lowName[p.name.trim().toLowerCase()] = p.id);
    const canAuto = rows.some(x => !x.i[4] && lowName[String(x.i[0] || '').trim().toLowerCase()]);
    box.innerHTML = '<h2>Stok <span class="bps-tag">Admin</span></h2>'
      + '<p class="hint" style="margin-top:0">Tautkan barang ke produk supaya stoknya berkurang saat nota dicatat. Barang yang tidak ditautkan (mis. jasa desain) tidak memengaruhi stok. Isi dan tampilan nota tidak berubah.</p>'
      + (P.length ? '' : '<p class="hint">Belum ada produk aktif di admin.</p>')
      + (rows.length ? '<div class="bps-rows">' + rows.map(x => {
          const p = byId[x.i[4]];
          const info = p && p.track === false ? 'sesuai pesanan, stok tidak dilacak' : p ? 'stok tersedia ' + qf(p.free) + ' ' + esc(p.unit || '') : '';
          return '<label class="bps-row"><span><b>' + (x.k + 1) + '. ' + esc(x.i[0] || '(tanpa nama)') + '</b><small>' + (p && !faktor(x.i) ? '<b style="color:#8a1c0c">Satuan ' + esc(x.i[5]) + ' belum diatur di produk ini, jadi tidak akan dicatat ke stok. Pilih satuan lain atau atur isinya di admin.</b>' : qf(num(x.i[1])) + ' ' + esc(x.i[5] || (p ? p.unit : '') || '') + (p && faktor(x.i) !== 1 ? ' = ' + qf(num(x.i[1]) * faktor(x.i)) + ' ' + esc(p.unit || 'pcs') : '')) + (info ? ' · ' + info : '') + '</small></span>'
            + '<select data-k="' + x.k + '" aria-label="Produk untuk barang ' + (x.k + 1) + '">' + opts(x.i[4] && byId[x.i[4]] ? x.i[4] : '') + '</select></label>';
        }).join('') + '</div>' : '<p class="hint">Nota masih kosong.</p>')
      + (canAuto ? '<button class="btn" type="button" id="bpsAuto">Tautkan yang namanya sama persis</button>' : '')
      + st
      + '<div class="bps-bayar"><span>Uang diterima <b>' + rp(totals().paid) + '</b> dari ' + rp(totals().tot) + '</span><label>Lewat <select id="bpsMet"><option value="tunai">Tunai</option><option value="transfer"' + (O.metode === 'transfer' ? ' selected' : '') + '>Transfer</option></select></label></div>'
      + '<div id="bpsMsg" class="bps-msg" role="alert" hidden></div>'
      + '<div class="bps-acts"><button class="btn pri" type="button" id="bpsPost"' + (cur.length && !busy ? '' : ' disabled') + '>' + (post && !voided && changed ? 'Perbarui catatan stok' : 'Catat ke stok') + '</button>'
      + (post && !voided ? '<button class="btn" type="button" id="bpsVoid"' + (busy ? ' disabled' : '') + '>Batalkan catatan stok</button>' : '') + '</div>'
      + '<p class="hint" style="margin:0">' + cur.length + ' barang ditautkan. Lihat hasilnya di <a href="../admin/#riwayat">Riwayat stok</a>.</p>';
    box.querySelectorAll('select[data-k]').forEach(s => s.onchange = () => { const O = N.o(); const it = O.items[+s.dataset.k]; if (!it) return;
      taut(it, s.value); N.save(); N.refresh(); render(); });
    if ($('bpsAuto')) $('bpsAuto').onclick = () => { const O = N.o(); O.items.forEach(it => { const id = lowName[String(it[0] || '').trim().toLowerCase()]; if (!it[4] && id) taut(it, id); }); N.save(); N.refresh(); render(); };
    $('bpsMet').onchange = e => { N.o().metode = e.target.value; N.save(); };
    if ($('bpsPost')) $('bpsPost').onclick = () => post_(false);
    if ($('bpsVoid')) $('bpsVoid').onclick = void_;
  }
  // Tautkan barang ke produk: satuan mengikuti produk, harga hanya diisi bila masih kosong
  function taut(it, id){
    while (it.length < 7) it.push(null); it[4] = id || null; it[6] = null; if (!id) return;
    const us = unitsOf(byId[id]), u = it[5] ? us.find(x => same(x.unit, it[5])) : us[0]; if (!u) return;
    it[5] = u.unit; it[6] = Number(u.factor); if (!num(it[2]) && u.price !== null) it[2] = u.price;
  }
  N.units = i => { const p = byId[i[4]]; return p ? unitsOf(p).filter(u => u.can_sell !== false || same(u.unit, i[5])).map(u => u.unit) : null; };
  // Satuan diganti di nota: pakai isi dan harga satuan itu, tidak dikalikan dari harga satuan dasar
  N.unitSet = i => { const p = byId[i[4]]; while (i.length < 7) i.push(null); i[6] = null; if (!p) return false;
    const u = i[5] ? unitsOf(p).find(x => same(x.unit, i[5])) : null; if (!u) return false; i[6] = Number(u.factor); i[2] = u.price ?? 0; if (i[3] != null) i[3] = null;
    if (u.price === null) N.toast('Harga per ' + u.unit + ' belum diatur, isi manual'); return true; };
  function msg(t, ok){ const m = $('bpsMsg'); if (!m) return; m.textContent = t; m.className = 'bps-msg' + (ok ? ' ok' : ''); m.hidden = !t; }

  async function post_(allowNeg){
    const O = N.o(), ls = lines();
    if (!ls.length || O.pesanan) return;
    if (!allowNeg && !confirm('Catat nota ' + O.no + ' ke stok?\n\n' + ls.map(l => '• ' + l.name + ': −' + qf(l.qty * l.factor) + ' ' + (byId[l.product_id].unit || 'pcs') + (l.factor !== 1 ? ' (' + qf(l.qty) + ' ' + l.unit + ')' : '')).join('\n') + '\n\nAman ditekan ulang: stok hanya berkurang sekali untuk nota ini.')) return;
    // Kunci stok = kunci nota, jadi nota yang sama dari dua perangkat tetap tercatat sekali
    if (!O.rid && window.BPRiwayat) await window.BPRiwayat.flush();
    if (!O.stok || !O.stok.key){ O.stok = {key: O.rid || uuid(), at: null, sig: null}; N.save(); }
    const t = totals();
    busy = true; render();
    const r = await sb.rpc('post_nota_sale', {p_key: O.stok.key, p_no: String(O.no || ''), p_date: O.tgl || new Date().toISOString().slice(0, 10),
      p_subtotal: t.sub, p_discount: t.disc, p_total: t.tot, p_pay_status: t.st, p_lines: ls, p_allow_negative: !!allowNeg});
    busy = false;
    if (r.error){
      render();
      if (/STOK_KURANG/.test(r.error.message + (r.error.details || ''))){
        let list = ''; try { list = JSON.parse(r.error.details).map(x => '• ' + x.name + ': stok ' + qf(x.stok) + ', perlu ' + qf(x.perlu)).join('\n'); } catch (_){}
        if (confirm('Stok tidak cukup:\n' + list + '\n\nTetap catat? Stok akan menjadi minus (biasanya ada stok masuk yang belum dicatat).')) return post_(true);
        msg('Belum dicatat karena stok tidak cukup. Catat stok masuk di admin, atau tekan lagi dan pilih tetap catat.'); return;
      }
      if (/KONVERSI/.test(r.error.message)){ let d = null; try { d = JSON.parse(r.error.details); } catch (_){}
        await loadProducts(); if (d) O.items.forEach(i => { if (i[4] === d.product_id && same(i[5], d.unit)) i[6] = null; }); N.save(); render();
        msg('Isi ' + (d ? d.unit : 'satuan') + ' sudah diubah di admin. Jumlah stok di atas sudah disesuaikan. Periksa, lalu tekan lagi.'); return; }
      msg('Belum tercatat: ' + (r.error.message || 'koneksi bermasalah') + '. Nota tetap aman; coba lagi saat internet stabil.'); return;
    }
    // Uangnya: kirim jumlah total yang sudah diterima, server hanya mencatat selisihnya
    const u = await sb.rpc('set_nota_paid', {p_key: O.stok.key, p_paid: t.paid, p_method: O.metode === 'transfer' ? 'transfer' : 'tunai', p_date: hariIni()});
    O.stok.at = new Date().toISOString(); O.stok.sig = sig(ls); if (!u.error){ O.stok.pay = t.paid; O.stok.tot = t.tot; } N.save();
    server = {voided_at: null};
    await loadProducts(); render();
    if (u.error) return msg('Stok sudah tercatat, tetapi uangnya belum. Tekan "Perbarui catatan stok" saat internet stabil; stok tidak akan berkurang lagi.');
    if (window.BPLuring.baruAntre()) return msg('Dicatat di perangkat ini. Terkirim ke server otomatis saat internet kembali.', true);
    const s = r.data && r.data.status;
    msg(s === 'sama' ? 'Sudah tercatat sebelumnya, stok tidak dikurangi lagi.' : s === 'diperbarui' ? 'Catatan stok diperbarui mengikuti nota.' : 'Tercatat. Stok sudah dikurangi.', true);
  }
  async function void_(){
    const O = N.o(); if (!O.stok || !O.stok.key) return;
    const why = prompt('Batalkan catatan stok nota ' + O.no + '? Stok barang akan dikembalikan. Isi alasan (opsional):', 'Nota dibatalkan');
    if (why === null) return;
    busy = true; render();
    const r = await sb.rpc('void_nota_sale', {p_key: O.stok.key, p_reason: why});
    busy = false;
    if (r.error){ render(); msg('Belum dibatalkan: ' + r.error.message); return; }
    O.stok = null; N.save(); server = null;
    await loadProducts(); render(); msg('Catatan stok dibatalkan, stok dikembalikan. Nota tidak berubah.', true);
  }

  async function loadProducts(){
    const [a, b, c, d] = await Promise.all([
      sb.from('products').select('id,name,variant,sku,unit,price,discount_price,discount_until,status,sell_by').eq('status', 'aktif').order('name'),
      sb.from('product_private').select('product_id,track_stock,stock_qty,reserved_qty'),
      sb.from('product_units').select('product_id,unit,factor,price,can_sell').order('sort_order'),
      sb.from('units').select('name').eq('active', true).order('sort_order')
    ]);
    if (a.error) return false;
    if (!d.error && d.data.length) try { localStorage.setItem('bp_satuan', JSON.stringify(d.data.map(u => u.name))); } catch (_){}
    const pu = {}; (c.data || []).forEach(u => (pu[u.product_id] = pu[u.product_id] || []).push(u));
    const pv = {}; (b.data || []).forEach(r => pv[r.product_id] = r);
    P = (a.data || []).map(p => { const x = pv[p.id] || {}; if (p.discount_price > 0 && p.discount_price < p.price && (!p.discount_until || p.discount_until >= hariIni())) p.price = p.discount_price; return Object.assign(p, {units: pu[p.id] || [], track: x.track_stock !== false, free: (Number(x.stock_qty) || 0) - (Number(x.reserved_qty) || 0)}); });
    byId = {}; P.forEach(p => byId[p.id] = p);
    return true;
  }
  async function checkServer(){
    const O = N.o(); server = null;
    if (!O.stok || !O.stok.key) return;
    const r = await sb.from('nota_sales').select('nota_key,posted_at,voided_at').eq('nota_key', O.stok.key).maybeSingle();
    if (!r.error) server = r.data || {voided_at: 'tidak ada'};
  }

  async function start(){
    sb = window.BPLuring.klien({lewati: ['notas']});
    const { data } = await sb.auth.getSession();
    if (!data || !data.session){ document.body.classList.remove('adm'); if ($('bpAdm')) $('bpAdm').hidden = true; return; }
    const ad = await sb.rpc('is_admin');
    if (ad.error) return;
    if (!ad.data){ document.body.classList.remove('adm'); $('bpAdm').hidden = true; return; }
    window.BPSb = sb; window.dispatchEvent(new Event('bp-admin-siap')); window.BPLuring.mulai(); if ($('bpSync')) window.BPLuringPanel.tampil($('bpSync').parentNode);
    if (!(await loadProducts())) return;
    await checkServer();
    const css = document.createElement('style');
    css.textContent = '#bpStok .bps-tag{font-size:10px;font-weight:800;letter-spacing:.07em;text-transform:uppercase;background:#16181d;color:#fff;border-radius:999px;padding:3px 8px;vertical-align:middle;margin-left:6px}'
      + '#bpStok .bps-rows{display:grid;gap:8px;margin:10px 0}'
      + '#bpStok .bps-row{display:grid;grid-template-columns:1fr minmax(0,1.1fr);gap:10px;align-items:center;font-weight:400}'
      + '#bpStok .bps-row b{display:block;font-size:14px}#bpStok .bps-row small{display:block;font-size:12px;opacity:.7}'
      + '#bpStok select{width:100%;min-height:42px}'
      + '#bpStok .bps-st{font-size:14px;border-radius:12px;padding:10px 12px;background:#efeff0;margin:12px 0 10px}'
      + '#bpStok .bps-st.ok{background:#e5f4ea;color:#14532d}#bpStok .bps-st.warn{background:#fbf0dc;color:#6b4000}'
      + '#bpStok .bps-msg{font-size:14px;border-radius:12px;padding:10px 12px;background:#fdecea;color:#8a1c0c;margin-bottom:10px}#bpStok .bps-msg.ok{background:#e5f4ea;color:#14532d}'
      + '#bpStok .bps-bayar{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;font-size:14px;margin:0 0 10px}#bpStok .bps-bayar label{display:flex;align-items:center;gap:8px;margin:0;font-weight:400}#bpStok .bps-bayar select{width:auto}'
      + '#bpStok .bps-acts{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}'
      + '@media(max-width:560px){#bpStok .bps-row{grid-template-columns:1fr}}';
    document.head.appendChild(css);
    const card = document.createElement('div'); card.className = 'card'; card.id = 'bpStok';
    const itemsCard = $('items') && $('items').closest('.card');
    if (!itemsCard) return;
    itemsCard.after(card);
    N.refresh(); render();
    // Ikuti perubahan barang/nota tanpa mengganggu skrip nota
    let t; const later = () => { clearTimeout(t); t = setTimeout(render, 250); };
    ['items','chips'].forEach(id => $(id) && $(id).addEventListener('input', later));
    document.addEventListener('click', e => { if (e.target.closest('#items .x, #chips .chip, #kToNota')) setTimeout(render, 60); });
    window.addEventListener('bp-nota-ganti', async () => { server = null; render(); const id = N.o(); await checkServer(); if (N.o() === id) render(); });
    ['fDisc','fDp','fLunas'].forEach(id => { if ($(id)) ['input','change'].forEach(v => $(id).addEventListener(v, later)); });
  }
  start().catch(() => {});
})();
