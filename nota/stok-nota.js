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
  let sb, P = [], byId = {}, server = null, busy = false;

  function lines(){
    const O = N.o();
    return O.items.map((i, k) => ({i, k})).filter(x => x.i[4] && byId[x.i[4]] && num(x.i[1]) > 0)
      .map(x => ({line: x.k + 1, product_id: x.i[4], name: String(x.i[0] || byId[x.i[4]].name), qty: num(x.i[1]), price: Math.round(num(x.i[2]))}));
  }
  const sig = ls => JSON.stringify(ls.map(l => [l.line, l.product_id, l.qty, l.price]));
  function totals(){
    const O = N.o();
    const sub = O.items.reduce((s, i) => s + num(i[1]) * num(i[2]), 0), disc = Math.min(num(O.disc), sub), tot = sub - disc;
    const dp = num(O.dp), pel = O.lunas ? Math.max(0, tot - dp) : 0, bb = Math.max(0, tot - dp - pel);
    return {sub: Math.round(sub), disc: Math.round(disc), tot: Math.round(tot), st: tot > 0 && bb === 0 ? 'LUNAS' : dp > 0 ? 'DP' : 'BELUM BAYAR'};
  }
  const pLabel = p => p.name + (p.variant ? ' · ' + p.variant : '') + (p.sku ? ' (' + p.sku + ')' : '');

  function render(){
    const box = $('bpStok'); if (!box) return;
    const O = N.o();
    const rows = O.items.map((i, k) => ({i, k})).filter(x => x.i[0] || num(x.i[2]));
    const post = O.stok || null; // {key, at, sig}
    const cur = lines(), changed = post && post.sig !== sig(cur);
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
          return '<label class="bps-row"><span><b>' + (x.k + 1) + '. ' + esc(x.i[0] || '(tanpa nama)') + '</b><small>Qty ' + qf(num(x.i[1])) + (info ? ' · ' + info : '') + '</small></span>'
            + '<select data-k="' + x.k + '" aria-label="Produk untuk barang ' + (x.k + 1) + '">' + opts(x.i[4] && byId[x.i[4]] ? x.i[4] : '') + '</select></label>';
        }).join('') + '</div>' : '<p class="hint">Nota masih kosong.</p>')
      + (canAuto ? '<button class="btn" type="button" id="bpsAuto">Tautkan yang namanya sama persis</button>' : '')
      + st
      + '<div id="bpsMsg" class="bps-msg" role="alert" hidden></div>'
      + '<div class="bps-acts"><button class="btn pri" type="button" id="bpsPost"' + (cur.length && !busy ? '' : ' disabled') + '>' + (post && !voided && changed ? 'Perbarui catatan stok' : 'Catat ke stok') + '</button>'
      + (post && !voided ? '<button class="btn" type="button" id="bpsVoid"' + (busy ? ' disabled' : '') + '>Batalkan catatan stok</button>' : '') + '</div>'
      + '<p class="hint" style="margin:0">' + cur.length + ' barang ditautkan. Lihat hasilnya di <a href="../admin/#riwayat">Riwayat stok</a>.</p>';
    box.querySelectorAll('select[data-k]').forEach(s => s.onchange = () => { const O = N.o(); const it = O.items[+s.dataset.k]; if (!it) return;
      if (s.value) it[4] = s.value; else it.length = Math.min(it.length, 4);
      N.save(); render(); });
    if ($('bpsAuto')) $('bpsAuto').onclick = () => { const O = N.o(); O.items.forEach(it => { const id = lowName[String(it[0] || '').trim().toLowerCase()]; if (!it[4] && id) it[4] = id; }); N.save(); render(); };
    if ($('bpsPost')) $('bpsPost').onclick = () => post_(false);
    if ($('bpsVoid')) $('bpsVoid').onclick = void_;
  }
  function msg(t, ok){ const m = $('bpsMsg'); if (!m) return; m.textContent = t; m.className = 'bps-msg' + (ok ? ' ok' : ''); m.hidden = !t; }

  async function post_(allowNeg){
    const O = N.o(), ls = lines();
    if (!ls.length) return;
    if (!allowNeg && !confirm('Catat nota ' + O.no + ' ke stok?\n\n' + ls.map(l => '• ' + l.name + ': −' + qf(l.qty)).join('\n') + '\n\nAman ditekan ulang: stok hanya berkurang sekali untuk nota ini.')) return;
    if (!O.stok || !O.stok.key){ O.stok = {key: uuid(), at: null, sig: null}; N.save(); }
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
      msg('Belum tercatat: ' + (r.error.message || 'koneksi bermasalah') + '. Nota tetap aman; coba lagi saat internet stabil.'); return;
    }
    O.stok.at = new Date().toISOString(); O.stok.sig = sig(ls); N.save();
    server = {voided_at: null};
    await loadProducts(); render();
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
    const [a, b] = await Promise.all([
      sb.from('products').select('id,name,variant,sku,unit,price,status').eq('status', 'aktif').order('name'),
      sb.from('product_private').select('product_id,track_stock,stock_qty,reserved_qty')
    ]);
    if (a.error) return false;
    const pv = {}; (b.data || []).forEach(r => pv[r.product_id] = r);
    P = (a.data || []).map(p => { const x = pv[p.id] || {}; return Object.assign(p, {track: x.track_stock !== false, free: (Number(x.stock_qty) || 0) - (Number(x.reserved_qty) || 0)}); });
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
    sb = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey);
    const { data } = await sb.auth.getSession();
    if (!data || !data.session) return;
    const ad = await sb.rpc('is_admin');
    if (ad.error || !ad.data) return;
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
      + '#bpStok .bps-acts{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px}'
      + '@media(max-width:560px){#bpStok .bps-row{grid-template-columns:1fr}}';
    document.head.appendChild(css);
    const card = document.createElement('div'); card.className = 'card'; card.id = 'bpStok';
    const itemsCard = $('items') && $('items').closest('.card');
    if (!itemsCard) return;
    itemsCard.after(card);
    render();
    // Ikuti perubahan barang/nota tanpa mengganggu skrip nota
    let t; const later = () => { clearTimeout(t); t = setTimeout(render, 250); };
    ['items','chips'].forEach(id => $(id) && $(id).addEventListener('input', later));
    document.addEventListener('click', e => { if (e.target.closest('#items .x, #chips .chip, #kToNota')) setTimeout(render, 60); });
    window.addEventListener('bp-nota-ganti', async () => { server = null; render(); const id = N.o(); await checkServer(); if (N.o() === id) render(); });
    if ($('fDisc')) $('fDisc').addEventListener('input', later);
  }
  start().catch(() => {});
})();
