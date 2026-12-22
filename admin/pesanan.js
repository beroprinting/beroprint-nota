/* BeroPrint Admin: Pesanan, Pelanggan, Pembelian, Profil, Riwayat aktivitas
   Uang dan stok hanya berubah lewat fungsi database (supabase/004-pesanan.sql).
   Setiap kiriman membawa kunci unik yang tetap selama form terbuka, jadi
   menekan Simpan lagi setelah koneksi putus tidak menggandakan transaksi. */
(function(){
  'use strict';
  const A = window.BPAdmin;
  const {$, $$, esc, rp, qf, isNum, toInt, toQty, uuid, isoDate, dstr, dtstr, fetchAll, toast, fmtMoneyInput, fmtDecInput, toDec, dec, rpd, same, baseUnit, unitsOf, costFor, OPSI, JENIS, JENIS_OPSI} = A;
  const sb = () => A.sb();
  const ST = {baru:'Pesanan baru', menunggu_bayar:'Menunggu pembayaran', menunggu_desain:'Menunggu desain', produksi:'Proses produksi', siap:'Siap diambil', selesai:'Selesai', batal:'Dibatalkan'};
  const ST_PILL = {baru:'blue', menunggu_bayar:'warn', menunggu_desain:'warn', produksi:'blue', siap:'ok', selesai:'off', batal:'bad'};
  const METODE = {tunai:'Tunai', transfer:'Transfer'};
  const today = () => isoDate(Date.now());
  const tgl = d => d ? dstr(d + 'T00:00:00') : '';
  const aktif = o => o.status !== 'selesai' && o.status !== 'batal';
  const sisa = o => o.status === 'batal' ? 0 : Math.max(0, o.total - o.paid);
  const lebih = o => o.status === 'batal' ? o.paid : Math.max(0, o.paid - o.total);
  const telat = o => aktif(o) && o.due_date && o.due_date < today();
  let O = [], C = [], B = [], ok = false;

  /* ================= Data ================= */
  async function load(){
    const [o, c, b] = await Promise.all([
      fetchAll(() => sb().from('orders').select('*').order('order_date', {ascending:false}).order('created_at', {ascending:false}).order('id')),
      fetchAll(() => sb().from('customers').select('*').order('name').order('id')),
      fetchAll(() => sb().from('purchases').select('*').order('purchase_date', {ascending:false}).order('created_at', {ascending:false}).order('id'))
    ]);
    const bad = [o, c, b].find(r => r.error);
    ok = !bad; O = o.data || []; C = c.data || []; B = b.data || [];
    return {error: bad && bad.error, orders: O};
  }
  function render(){ renderHome(); renderOrders(); renderCust(); renderBuy(); }

  function renderHome(){
    const el = $('#ordRows'); const ak = O.filter(aktif), ut = O.filter(o => sisa(o) > 0);
    const card = (b, f, n, s) => '<button type="button" class="jcard" data-ofil="' + f + '"><span>' + b + '</span><b>' + n + '</b><small>' + s + '</small></button>';
    const lt = ak.filter(telat).length;
    el.innerHTML = card('Pesanan aktif', 'aktif', ak.length, lt ? '<em>' + lt + ' lewat tanggal jadi</em>' : ak.length ? 'Tidak ada yang terlambat' : 'Belum ada pesanan berjalan')
      + card('Siap diambil', 'siap', O.filter(o => o.status === 'siap').length, 'Menunggu pelanggan')
      + card('Belum lunas', 'belum', rp(ut.reduce((s, o) => s + sisa(o), 0)), ut.length + ' transaksi');
  }

  /* ================= Daftar pesanan ================= */
  const pay = o => { const s = sisa(o), l = lebih(o); return l ? '<span class="pill warn">' + (o.status === 'batal' ? 'Uang belum dikembalikan' : 'Kelebihan bayar') + '</span>'
    : o.status === 'batal' ? '—' : !s ? '<span class="pill ok">Lunas</span>' : o.paid ? '<span class="pill warn">DP</span>' : '<span class="pill bad">Belum bayar</span>'; };
  function renderOrders(){
    const q = $('#oq').value.trim().toLowerCase(), f = $('#oStatus').value;
    const rows = O.filter(o => (!f || (f === 'aktif' ? aktif(o) : f === 'belum' ? sisa(o) > 0 || lebih(o) > 0 : o.status === f))
      && (!q || [o.no, o.customer_name, o.customer_phone, o.summary].join(' ').toLowerCase().includes(q)));
    $('#ordSum').textContent = O.length ? O.filter(aktif).length + ' pesanan aktif dari ' + O.length + ' transaksi. Klik baris untuk membuka.' : 'Catat pesanan cetak, custom, dan penjualan ATK di sini.';
    const shown = rows.slice(0, 200);
    $('#oRows').innerHTML = !O.length ? '<tr><td colspan="6" class="empty"><b>Belum ada pesanan</b>Tekan "Pesanan baru" untuk mencatat yang pertama.</td></tr>'
      : !rows.length ? '<tr><td colspan="6" class="empty"><b>Tidak ada yang cocok</b>Ubah pencarian atau pilih "Semua transaksi".</td></tr>'
      : shown.map(o => '<tr tabindex="0" data-ord="' + o.id + '"><td><b>' + esc(o.customer_name || 'Tanpa nama') + '</b><span class="sub">' + esc(o.no) + ' · ' + tgl(o.order_date) + '</span></td>'
        + '<td><span class="clip">' + esc(o.summary || '') + '</span></td>'
        + '<td>' + (o.due_date ? tgl(o.due_date) + (telat(o) ? '<span class="sub neg">Lewat</span>' : '') : '—') + '</td>'
        + '<td class="num">' + rp(o.total) + (sisa(o) && o.paid ? '<span class="sub">sisa ' + rp(sisa(o)) + '</span>' : '') + '</td>'
        + '<td>' + pay(o) + '</td><td><span class="pill ' + ST_PILL[o.status] + '">' + ST[o.status] + '</span></td></tr>').join('')
        + (rows.length > 200 ? '<tr><td colspan="6" class="empty">Menampilkan 200 terbaru dari ' + rows.length + '. Pakai pencarian untuk yang lebih lama.</td></tr>' : '');
  }

  /* ================= Panel pesanan ================= */
  const X = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const metode = n => '<div class="seg2" role="radiogroup" aria-label="Metode bayar">' + Object.entries(METODE).map(([k, v], i) => '<label><input type="radio" name="' + n + '" value="' + k + '"' + (i ? '' : ' checked') + '><span>' + v + '</span></label>').join('') + '</div>';
  const cari = (id, l, ph) => '<div class="pick"><label class="field">' + l + '<input id="' + id + '" type="search" autocomplete="off" placeholder="' + ph + '"></label><div class="pickl" id="' + id + 'L" hidden></div></div>';
  const HTML = `
<dialog id="dOrd" class="drawer lebar" aria-labelledby="oT"><form id="fOrd" method="dialog" novalidate>
  <header class="dhead"><div><h2 id="oT">Pesanan</h2><p id="oSub" class="muted small"></p></div><button class="icon-btn" type="button" data-tutup aria-label="Tutup">${X}</button></header>
  <div class="dbody">
    <section class="blk" id="oModeB"><h3>Jenis transaksi</h3><div class="kinds">
      <label><input type="radio" name="mode" value="pesan" checked><span><b>Pesanan</b><small>Dikerjakan dulu, stok ditahan</small></span></label>
      <label><input type="radio" name="mode" value="langsung"><span><b>Penjualan langsung</b><small>Barang langsung dibawa, stok keluar</small></span></label></div></section>
    <section class="blk" id="oStB"><h3>Status</h3><div class="steps" id="oSteps"></div><p class="small muted" id="oStN" style="margin:0"></p></section>
    <section class="blk"><h3>Pelanggan</h3>
      <div class="g2"><label class="field">Nama<input name="cust" list="custL" maxlength="100" autocomplete="off" placeholder="Boleh kosong"></label><label class="field">Nomor WA<input name="phone" maxlength="30" inputmode="tel" autocomplete="off"></label></div><datalist id="custL"></datalist>
      <p class="small muted" id="oCustN" style="margin:0"></p>
      <div class="g2"><label class="field">Tanggal transaksi<input name="date" type="date" required></label><label class="field" id="oDueL">Tanggal jadi<input name="due" type="date"></label></div></section>
    <section class="blk"><h3>Barang</h3><div id="oLines" class="lines"></div>
      ${cari('oPick', 'Tambah dari produk', 'Ketik nama produk atau SKU')}
      <button class="btn btn-soft" type="button" id="oFree">Tambah barang yang tidak ada di daftar</button></section>
    <section class="blk"><h3>Total</h3>
      <div class="tot"><div><span>Subtotal</span><b id="oSubT"></b></div><label><span>Diskon (Rp)</span><input name="discount" class="money" inputmode="numeric" placeholder="0"></label><div class="big"><span>Total</span><b id="oTot"></b></div>
      <div id="oPaidR"><span>Sudah dibayar</span><b id="oPaid"></b></div><div id="oSisaR"><span id="oSisaL">Sisa tagihan</span><b id="oSisa"></b></div></div>
      <p class="small muted" id="oLaba" style="margin:0"></p>
      <label class="field">Catatan pesanan<textarea name="notes" rows="2" maxlength="600"></textarea></label></section>
    <section class="blk"><h3>Pembayaran</h3><ul class="hist" id="oPays"></ul>
      <div id="oPayF" class="mvform"><div class="g2"><label class="field"><span id="oPayL">Dibayar sekarang (Rp)</span><input name="amount" class="money" inputmode="numeric" placeholder="0"></label><div class="field">Metode${metode('method')}</div></div>
        <div id="oPayX" class="g2"><label class="field">Tanggal bayar<input name="paid_on" type="date"></label><label class="field">Catatan<input name="pay_note" maxlength="120" placeholder="Opsional"></label></div>
        <div class="acts-row"><button class="btn btn-ink" type="button" id="oPayS">Catat pembayaran</button><button class="btn btn-soft" type="button" id="oFull">Isi penuh</button></div>
        <div id="oPayM" class="msg err" role="alert" hidden></div></div></section>
    <section class="blk" id="oFileB"><h3>File desain</h3><ul class="hist" id="oFiles"></ul>
      <div class="acts-row"><label class="btn btn-soft file"><span id="oUpT">Unggah file</span><input id="oUp" type="file" multiple></label><span class="small muted">Maks. 20 MB per file. Hanya admin yang bisa membuka.</span></div><div id="oFileM" class="msg err" role="alert" hidden></div></section>
  </div>
  <footer class="dfoot"><div id="oM" class="msg err" role="alert" hidden></div><div class="acts-row"><button class="btn btn-ink" type="submit" id="oSave">Simpan</button><button class="btn btn-ghost" type="button" id="oNota">Buat nota</button><span class="grow"></span><button class="btn btn-ghost" type="button" id="oBatal">Batalkan pesanan</button></div></footer>
</form></dialog>
<dialog id="dBuy" class="drawer lebar" aria-labelledby="bT"><form id="fBuy" method="dialog" novalidate>
  <header class="dhead"><div><h2 id="bT">Pembelian</h2><p id="bSub" class="muted small"></p></div><button class="icon-btn" type="button" data-tutup aria-label="Tutup">${X}</button></header>
  <div class="dbody">
    <section class="blk" id="bNew"><div class="g2"><label class="field">Supplier<input name="supplier" list="supL2" maxlength="80" autocomplete="off" placeholder="Pilih atau ketik nama baru"></label><label class="field">Tanggal beli<input name="date" type="date" required></label></div><datalist id="supL2"></datalist>
      <div class="g2"><label class="field">Nomor faktur<input name="invoice" maxlength="60" placeholder="Opsional"></label><label class="field">Ongkir dan biaya lain (Rp)<input name="extra" class="money" inputmode="numeric" placeholder="0"></label></div>
      <label class="field">Catatan<input name="notes" maxlength="300" placeholder="Opsional"></label></section>
    <section class="blk"><h3>Barang</h3><div id="bLines" class="lines"></div><div id="bPickB">${cari('bPick', 'Tambah produk', 'Ketik nama produk atau SKU')}<p class="small muted" style="margin:8px 0 0">Produk yang stoknya dilacak saja. Produk baru ditambahkan dulu di Produk &amp; stok.</p></div>
      <label class="check" id="bCostL"><input type="checkbox" name="upd"> Jadikan harga beli ini modal produk (dihitung per satuan dasar)</label></section>
    <section class="blk"><h3>Total dan pembayaran</h3><div class="tot"><div class="big"><span>Total</span><b id="bTot"></b></div><div id="bPaidR"><span>Sudah dibayar</span><b id="bPaid"></b></div><div id="bSisaR"><span>Sisa utang</span><b id="bSisa"></b></div></div>
      <ul class="hist" id="bPays"></ul>
      <div id="bPayF" class="mvform"><div class="g2"><label class="field"><span id="bPayL">Dibayar sekarang (Rp)</span><input name="amount" class="money" inputmode="numeric" placeholder="0"></label><div class="field">Metode${metode('bmethod')}</div></div>
        <div class="g2" id="bPayX"><label class="field">Tanggal bayar<input name="paid_on" type="date"></label><label class="field">Catatan<input name="pay_note" maxlength="120" placeholder="Opsional"></label></div>
        <div class="acts-row"><button class="btn btn-ink" type="button" id="bPayS">Catat pembayaran</button><button class="btn btn-soft" type="button" id="bFull">Isi penuh</button></div></div></section>
  </div>
  <footer class="dfoot"><div id="bM" class="msg err" role="alert" hidden></div><div class="acts-row"><button class="btn btn-ink" type="submit" id="bSave">Simpan pembelian</button><span class="grow"></span><button class="btn btn-ghost" type="button" id="bVoid">Batalkan pembelian</button></div></footer>
</form></dialog>
<dialog id="dCust" class="drawer" aria-labelledby="cT"><form id="fCust" method="dialog" novalidate>
  <header class="dhead"><div><h2 id="cT">Pelanggan</h2><p id="cSub" class="muted small"></p></div><button class="icon-btn" type="button" data-tutup aria-label="Tutup">${X}</button></header>
  <div class="dbody"><section class="blk"><label class="field">Nama<input name="name" maxlength="100" required></label><label class="field">Nomor WA<input name="phone" maxlength="30" inputmode="tel"></label><label class="field">Alamat<input name="address" maxlength="200"></label><label class="field">Catatan<textarea name="notes" rows="2" maxlength="400"></textarea></label></section>
    <section class="blk" id="cHisB"><h3>Riwayat transaksi</h3><ul class="mlist" id="cHis"></ul></section></div>
  <footer class="dfoot"><div id="cM" class="msg err" role="alert" hidden></div><div class="acts-row"><button class="btn btn-ink" type="submit" id="cSave">Simpan</button><span class="grow"></span><button class="btn btn-ghost" type="button" id="cTg">Nonaktifkan</button><button class="btn btn-ghost" type="button" id="cRm">Hapus</button></div></footer>
</form></dialog>`;

  const say = (id, t) => { const m = $(id); m.textContent = t || ''; m.hidden = !t; if (t) m.scrollIntoView({block: 'nearest'}); };
  // Pesan galat yang bisa ditindaklanjuti
  function galat(e){
    const m = String(e.message || e);
    if (/failed to fetch|networkerror|load failed|unexpected end|JSON|network/i.test(m)) return 'Belum ada konfirmasi dari server. Periksa internet lalu tekan lagi; transaksi tidak akan tercatat dua kali.';
    const k = m.match(/(LEBIH_BAYAR|KUNCI_DIPAKAI|KONFLIK): (.*)/);
    if (k && k[1] === 'LEBIH_BAYAR') return 'Jumlah bayar melebihi tagihan: ' + k[2].replace(/\d+/, n => rp(n)) + '. Uang kembalian tidak perlu dicatat.';
    if (k && k[1] === 'KONFLIK') return k[2][0].toUpperCase() + k[2].slice(1) + '. Tutup panel ini lalu buka lagi untuk melihat versi terbaru. Perubahan Anda di sini belum disimpan.';
    if (k) return k[2][0].toUpperCase() + k[2].slice(1) + '. Tutup lalu buka lagi untuk memeriksanya.';
    return 'Belum tersimpan: ' + m;
  }
  // Isi kemasan diubah dari perangkat lain setelah form dibuka: ambil isi terbaru, minta diperiksa
  async function konversi(e, list, draw){
    if (!/KONVERSI/.test(e.message || '')) return null; let d; try { d = JSON.parse(e.details); } catch (_){ return null; }
    await A.reload(); const p = A.P().find(x => x.id === d.product_id), u = p && unitsOf(p).find(x => same(x.unit, d.unit));
    list.forEach(l => { if (l.product_id === d.product_id && same(l.unit, d.unit) && u) l.factor = u.factor; }); draw();
    return u ? 'Isi ' + d.unit + ' baru saja diubah menjadi ' + qf(u.factor) + ' ' + baseUnit(p) + '. Periksa barangnya, lalu tekan Simpan lagi.' : 'Satuan ' + d.unit + ' sudah tidak ada di produk ini. Pilih satuan lain.';
  }
  // Stok kurang: tanya dulu, lalu ulangi dengan izin
  async function rpc(name, arg){
    let r = await sb().rpc(name, arg);
    if (r.error && /STOK_KURANG/.test(r.error.message)){
      let l = ''; try { l = JSON.parse(r.error.details).map(x => '• ' + x.name + ': tersedia ' + qf(x.stok) + ', perlu ' + qf(x.perlu)).join('\n'); } catch (_){}
      if (!confirm('Stok tidak cukup:\n' + l + '\n\nTetap simpan? Stok akan menjadi minus sampai barang masuk dicatat.')) return {batal: true};
      r = await sb().rpc(name, Object.assign({}, arg, {p_allow_negative: true}));
    }
    return r;
  }
  function moneyBind(form){ form.addEventListener('input', e => { if (e.target.classList.contains('money')){ const p = e.target.selectionStart, n = e.target.value.length; e.target.value = (e.target.classList.contains('dec') ? fmtDecInput : fmtMoneyInput)(e.target.value); try { const q = Math.max(0, p + e.target.value.length - n); e.target.setSelectionRange(q, q); } catch (_){} } }); }
  const money = dec;
  const opt = (us, l) => us.map(u => '<option value="' + esc(u.unit) + '"' + (same(u.unit, l.unit) && u.factor === l.factor ? ' selected' : '') + '>' + esc(u.unit) + (u.factor !== 1 ? ' (isi ' + qf(u.factor) + ')' : '') + '</option>').join('');
  // Satuan transaksi lama yang isinya sudah berubah di produk tetap ditampilkan apa adanya
  const pilihan = (p, l, mode) => { const us = unitsOf(p, mode); return us.some(u => same(u.unit, l.unit) && u.factor === l.factor) ? us : [{unit: l.unit, factor: l.factor}].concat(us.filter(u => !same(u.unit, l.unit))); };
  // Kotak cari produk
  function picker(id, list, pick){
    const i = $('#' + id), l = $('#' + id + 'L'); let hit = [];
    const draw = () => { const q = i.value.trim().toLowerCase();
      hit = q ? list().filter(p => [p.name, p.variant, p.sku, p.category].join(' ').toLowerCase().includes(q)).slice(0, 8) : [];
      l.hidden = !q; l.innerHTML = hit.map((p, k) => '<button type="button" data-k="' + k + '"><span><b>' + esc(p.name) + '</b><small>' + esc([p.variant, JENIS[p.kind]].filter(Boolean).join(' · ')) + (p._.track ? ' · tersedia ' + qf(p._.free) : '') + '</small></span><em>' + (id === 'bPick' ? (p._.track && isNum((p.pv || {}).unit_cost) ? rpd(p.pv.unit_cost) + '/' + esc(baseUnit(p)) : '') : p._.price === null ? 'Harga belum diisi' : rp(p._.disc || p._.price) + '/' + esc(p.sell_by === 'm2' ? 'm²' : baseUnit(p))) + '</em></button>').join('') || '<p>Produk tidak ditemukan.</p>'; };
    const take = k => { if (!hit[k]) return; const p = hit[k]; i.value = ''; l.hidden = true; pick(p); };
    i.addEventListener('input', e => { e.stopPropagation(); draw(); });
    i.addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); take(0); } if (e.key === 'Escape' && i.value){ e.preventDefault(); e.stopPropagation(); i.value = ''; l.hidden = true; } });
    l.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) take(+b.dataset.k); });
  }

  /* ---------- Isi pesanan ---------- */
  let cur = null, id = null, L = [], pays = [], files = [], dirty = false, autoFull = false, payKey = null, busy = false;
  const F = n => $('#fOrd').elements[n];
  const mode = () => F('mode').value;
  const r0 = x => Math.round(x + 1e-7);
  function hit(l){ // sama dengan rumus di database
    const m = l.m2 ? (toQty(l.len) || 0) * (toQty(l.wid) || 0) : 1, q = toQty(l.qty) || 0, u = r0((toInt(l.price) || 0) * m), fee = toInt(l.fee) || 0;
    return {m, q, u, fee, amt: r0(q * u) + fee, cost: toDec(l.cost) === null ? null : r0(toDec(l.cost) * m * q)};
  }
  function sums(){ const s = L.reduce((a, l) => a + hit(l).amt, 0), d = toInt(F('discount').value) || 0; return {s, d, t: s - d}; }
  const prodOf = l => A.P().find(p => p.id === l.product_id);
  function lineHtml(l, k){
    const p = prodOf(l), kind = p ? p.kind : 'custom', ops = (JENIS_OPSI[kind] || []), f = (n, lab, v, x) => '<label class="field">' + lab + '<input data-f="' + n + '" value="' + esc(v ?? '') + '" ' + (x || '') + '></label>';
    const per = l.m2 ? ' per m²' : l.unit ? ' per ' + esc(l.unit) : '';
    return '<div class="line" data-k="' + k + '"><div class="lh"><label class="field">Nama di nota<input data-f="name" maxlength="140" value="' + esc(l.name) + '"></label><button class="icon-btn" type="button" data-rm aria-label="Hapus ' + esc(l.name || 'barang') + '">' + X + '</button></div>'
      + (l.m2 ? '<div class="g2">' + f('len', 'Panjang (m)', l.len, 'inputmode="decimal" placeholder="mis. 3"') + f('wid', 'Lebar (m)', l.wid, 'inputmode="decimal" placeholder="mis. 1,5"') + '</div>' : '')
      + '<div class="' + (l.m2 ? 'g2' : 'g3 qus') + '">' + f('qty', 'Jumlah' + (l.m2 ? ' lembar' : ''), l.qty, 'inputmode="decimal"')
      + (l.m2 ? '' : '<label class="field">Satuan<select data-unit>' + (p ? opt(pilihan(p, l, 'sell'), l) : A.unitOptions(l.unit, 'custom')) + '</select></label>') + f('price', 'Harga' + per + ' (Rp)', l.price, 'class="money" inputmode="numeric" placeholder="Belum diisi"') + '</div>'
      + (ops.length ? '<div class="g2">' + ops.map(o => { const c = ((p && p.options) || {})[o] || []; const lid = 'op' + k + o; return '<label class="field">' + OPSI[o] + '<input data-s="' + o + '" maxlength="100" value="' + esc(l.spec[o] || '') + '" list="' + lid + '" autocomplete="off"' + (c.length ? ' placeholder="Pilih atau ketik"' : '') + '><datalist id="' + lid + '">' + c.map(v => '<option value="' + esc(v) + '">').join('') + '</datalist></label>'; }).join('') + '</div>' : '')
      + '<details' + (l.open ? ' open' : '') + '><summary>Desain, biaya produksi, catatan</summary><div class="edf">'
      + (p ? '' : '<label class="check"><input type="checkbox" data-m2' + (l.m2 ? ' checked' : '') + '> Hitung harga per m²</label>')
      + '<div class="g2">' + f('fee', 'Harga desain (Rp)', l.fee, 'class="money" inputmode="numeric" placeholder="' + (p && isNum(p.design_fee) ? 'Harga di produk ' + money(p.design_fee) : 'Opsional') + '"')
      + f('cost', (kind === 'jasa' || kind === 'custom' ? 'Biaya produksi' : 'Modal') + (per || ' per unit') + ' (Rp)', l.cost, 'class="money dec" inputmode="decimal" placeholder="Belum diisi"') + '</div>'
      + f('note', 'Catatan khusus', l.note, 'maxlength="300"') + '</div></details>'
      + '<div class="la"><span class="small muted" data-inf></span><b data-amt></b></div></div>';
  }
  function drawLines(){ $('#oLines').innerHTML = L.map(lineHtml).join('') || '<p class="small muted" style="margin:0">Belum ada barang.</p>'; calc(); }
  function calc(){
    $$('#oLines .line').forEach((e, k) => { const l = L[k], h = hit(l), p = prodOf(l);
      $('[data-amt]', e).textContent = rp(h.amt);
      const inf = [l.m2 && h.m ? qf(h.m) + ' m² × ' + qf(h.q) : '', h.fee ? 'termasuk desain ' + rp(h.fee) : '', p && !l.m2 && l.factor !== 1 && h.q ? qf(h.q) + ' ' + l.unit + ' = ' + qf(h.q * l.factor) + ' ' + baseUnit(p) : '', p && p._.track && !(cur && !dirty) ? 'tersedia ' + qf(p._.free) + ' ' + baseUnit(p) : '', p && p._.disc && toInt(l.price) === p._.disc && l.factor === 1 ? 'harga diskon, normal ' + rp(p._.price) : '', p && !l.m2 && toInt(l.price) === null ? 'harga per ' + l.unit + ' belum diatur, isi manual' : ''];
      $('[data-inf]', e).textContent = inf.filter(Boolean).join(' · '); });
    const {s, t} = sums(); const total = Math.max(0, t);
    $('#oSubT').textContent = rp(s); $('#oTot').textContent = rp(t);
    const paid = cur ? cur.paid : 0, si = total - paid;
    $('#oPaidR').hidden = $('#oSisaR').hidden = !cur;
    if (cur){ const bt = cur.status === 'batal'; $('#oPaid').textContent = rp(paid); $('#oSisaL').textContent = bt ? 'Harus dikembalikan' : si < 0 ? 'Kelebihan bayar' : 'Sisa tagihan'; $('#oSisa').textContent = rp(bt ? paid : Math.abs(si)); }
    else if (autoFull) F('amount').value = total ? money(total) : '';
    const no = L.filter(l => hit(l).cost === null).length, laba = t - L.reduce((a, l) => a + (hit(l).cost || 0), 0);
    $('#oLaba').textContent = !L.length ? '' : no ? 'Perkiraan laba belum bisa dihitung: modal atau biaya produksi ' + no + ' barang belum diisi.' : 'Perkiraan laba kotor ' + rp(laba) + ' (hanya terlihat admin).';
  }
  function setDirty(){ dirty = true; if (cur && !$('#oPayF').hidden) $('#oPayS').disabled = true; $('#oNota').disabled = true; }

  // Ganti satuan = pakai harga satuan itu; tidak pernah dihitung dari harga satuan dasar
  function gantiSatuan(l, unit){ const p = prodOf(l); if (!p){ l.unit = unit; return; }
    const u = pilihan(p, l, 'sell').find(x => same(x.unit, unit)); if (!u) return; l.unit = u.unit; l.factor = u.factor; l.price = money(u.base ? p._.disc || u.price : u.price); l.cost = money(costFor(p._.cost, u.factor)); }
  function fromProduct(p){ return {id: uuid(), product_id: p.id, name: p.name + (p.variant ? ' ' + p.variant : ''), unit: p.sell_by === 'm2' ? 'Lembar' : baseUnit(p), factor: 1, spec: {}, m2: p.sell_by === 'm2', len: '', wid: '', qty: '1', price: money(p._.disc || p._.price), fee: '', cost: money(p._.cost), note: ''}; }
  function fromRow(r){ return {id: r.id, product_id: r.product_id, name: r.name, unit: r.unit || '', factor: Number(r.unit_factor), spec: Object.assign({}, r.spec), m2: r.length_m !== null, len: r.length_m === null ? '' : qf(r.length_m), wid: r.width_m === null ? '' : qf(r.width_m), qty: qf(r.qty), price: money(r.unit_price), fee: r.design_fee ? money(r.design_fee) : '', cost: money(r.unit_cost), note: r.note || '', open: !!r.note}; }

  async function openOrder(oid, prefill){
    cur = oid ? O.find(o => o.id === oid) : null; id = oid || uuid(); payKey = uuid(); L = []; pays = []; files = []; busy = false;
    const o = cur || {};
    if (cur){
      const [a, b, c] = await Promise.all([sb().from('orders').select('*').eq('id', id).single(), sb().from('order_lines').select('*').eq('order_id', id).order('line_no'),
        sb().from('order_payments').select('*').eq('order_id', id).order('created_at')]);
      const d = await sb().from('order_files').select('*').eq('order_id', id).order('created_at');
      if (a.error || b.error || c.error || d.error){ toast('Pesanan belum bisa dibuka. Periksa internet.'); return; }
      cur = a.data; const n = O.findIndex(x => x.id === id); if (n >= 0) O[n] = cur;
      L = b.data.map(fromRow); pays = c.data; files = d.data; Object.assign(o, cur);
    }
    $('#oT').textContent = cur ? cur.no : 'Transaksi baru';
    $('#oSub').textContent = cur ? (cur.direct ? 'Penjualan langsung' : 'Pesanan') + ' · diubah ' + dtstr(cur.updated_at) : 'Nomor dibuat otomatis saat disimpan.';
    $('#oModeB').hidden = !!cur; F('mode').value = prefill && prefill.langsung ? 'langsung' : 'pesan';
    F('cust').value = o.customer_name || (prefill && prefill.name) || ''; F('phone').value = o.customer_phone || (prefill && prefill.phone) || '';
    $('#custL').innerHTML = C.filter(c => c.active).map(c => '<option value="' + esc(c.name) + '">' + esc(c.phone || '') + '</option>').join('');
    F('date').value = o.order_date || today(); F('due').value = o.due_date || ''; F('discount').value = o.discount ? money(o.discount) : ''; F('notes').value = o.notes || '';
    F('amount').value = ''; F('method').value = 'tunai'; F('paid_on').value = today(); F('pay_note').value = '';
    $('#oUp').value = ''; dirty = false; ['#oM', '#oPayM', '#oFileM'].forEach(x => say(x, ''));
    drawLines(); applyMode(); drawState(); custNote();
    if (!$('#dOrd').open) $('#dOrd').showModal();
    $('#dOrd .dbody').scrollTop = 0;
  }
  function applyMode(){ autoFull = !cur && mode() === 'langsung'; $('#oDueL').hidden = cur ? cur.direct : autoFull; if (!cur){ F('amount').value = ''; calc(); } }
  function drawState(){
    const st = cur && cur.status, bt = st === 'batal';
    $('#oStB').hidden = !cur; $('#oFileB').hidden = !cur;
    if (cur){
      $('#oSteps').innerHTML = Object.keys(ST).filter(k => k !== 'batal').map(k => '<button type="button" data-st="' + k + '" aria-pressed="' + (k === st) + '">' + ST[k] + '</button>').join('') + (bt ? '<button type="button" aria-pressed="true" class="bt" disabled>Dibatalkan</button>' : '');
      const tr = L.some(l => { const p = prodOf(l); return p && p._.track; });
      $('#oStN').textContent = bt ? 'Alasan: ' + (cur.cancel_reason || '') + '. Stok sudah dilepas. Pilih status lain untuk mengaktifkan lagi.' : !tr ? '' : st === 'selesai' ? 'Stok sudah dikurangi.' : 'Stok ditahan untuk pesanan ini, dan dikurangi saat selesai.';
    }
    const L2 = cur ? lebih(cur) : 0, S2 = cur ? sisa(cur) : 0;
    $('#oPays').innerHTML = pays.map(p => '<li' + (p.voided_at ? ' class="mati"' : '') + '><div><b>' + (p.kind === 'kembali' ? 'Uang dikembalikan' : 'Pembayaran') + '</b><small>' + tgl(p.paid_on) + ' · ' + METODE[p.method] + (p.note ? ' · ' + esc(p.note) : '') + (p.voided_at ? ' · dibatalkan: ' + esc(p.void_reason) : '') + '</small></div><span class="q">' + (p.kind === 'kembali' ? '−' : '') + rp(p.amount) + '</span>' + (p.voided_at ? '' : '<button type="button" class="btn btn-ghost sm" data-pv="' + p.id + '">Batalkan</button>') + '</li>').join('') || (cur ? '<li class="none">Belum ada pembayaran.</li>' : '');
    $('#oPayF').hidden = !!cur && !L2 && !S2; $('#oPayX').hidden = $('#oPayS').hidden = !cur; $('#oPayS').disabled = false;
    $('#oPayL').textContent = !cur ? 'Dibayar sekarang (Rp)' : L2 ? 'Uang dikembalikan (Rp)' : 'Jumlah dibayar (Rp)'; $('#oPayS').textContent = L2 ? 'Catat pengembalian' : 'Catat pembayaran';
    $('#oFiles').innerHTML = files.map(f => '<li><div><b>' + esc(f.name) + '</b><small>' + (f.size ? (f.size / 1048576).toLocaleString('id-ID', {maximumFractionDigits: 1, minimumFractionDigits: 1}) + ' MB · ' : '') + dtstr(f.created_at) + '</small></div><button type="button" class="btn btn-ghost sm" data-fd="' + f.id + '">Unduh</button><button type="button" class="btn btn-ghost sm" data-fx="' + f.id + '">Hapus</button></li>').join('') || '<li class="none">Belum ada file.</li>';
    $('#oNota').hidden = !cur || bt; $('#oNota').disabled = false; $('#oBatal').hidden = !cur || bt; $('#oSave').hidden = bt;
    $('#oSave').textContent = cur ? 'Simpan perubahan' : 'Simpan'; $('#oSave').disabled = false;
  }
  const custMatch = () => { const n = F('cust').value.trim().toLowerCase(), h = F('phone').value.replace(/\D/g, ''); const m = C.filter(c => c.name.trim().toLowerCase() === n);
    return n ? m.find(c => h && String(c.phone || '').replace(/\D/g, '') === h) || (m.length === 1 && (!h || !m[0].phone) ? m[0] : null) : null; };
  let newCust = null;
  function custNote(){ const n = F('cust').value.trim(), m = custMatch(); newCust = newCust || uuid();
    $('#oCustN').textContent = !n ? '' : m ? 'Pelanggan lama, ' + O.filter(o => o.customer_id === m.id && o.status !== 'batal').length + ' transaksi tercatat.' : cur && cur.customer_id && n === cur.customer_name ? '' : 'Pelanggan baru, disimpan ke daftar pelanggan.'; }

  function collect(){
    if (!L.length) return 'Tambahkan minimal satu barang.';
    if (!F('date').value) return 'Isi tanggal transaksi.';
    for (const l of L){ const n = l.name.trim(), q = toQty(l.qty);
      if (!n) return 'Ada barang yang belum bernama.';
      if (!(q > 0)) return 'Jumlah "' + n + '" harus lebih dari 0.';
      if (l.m2 && !(toQty(l.len) > 0 && toQty(l.wid) > 0)) return 'Isi panjang dan lebar "' + n + '".';
      if (toInt(l.price) === null) return 'Harga "' + n + '" belum diisi. Tulis 0 bila memang gratis.'; }
    const {t} = sums(); if (t < 0) return 'Diskon lebih besar dari subtotal.';
    const a = cur ? 0 : toInt(F('amount').value) || 0; if (a > t) return 'Jumlah dibayar melebihi total. Isi sebesar total saja, kembalian tidak perlu dicatat.';
    const m = custMatch(), n = F('cust').value.trim();
    const cid = !n ? null : m ? m.id : cur && cur.customer_id && n === cur.customer_name ? cur.customer_id : newCust;
    return {p_id: id, p_rev: cur ? cur.rev : null,
      p_order: {order_date: F('date').value, due_date: $('#oDueL').hidden ? null : F('due').value || null, customer_id: cid, customer_name: n || null, customer_phone: F('phone').value.trim() || (m && m.phone) || null, discount: toInt(F('discount').value) || 0, notes: F('notes').value.trim() || null, direct: cur ? cur.direct : mode() === 'langsung'},
      p_lines: L.map(l => ({id: l.id, product_id: l.product_id || null, name: l.name.trim(), unit: l.unit || null, unit_factor: l.factor, spec: Object.fromEntries(Object.entries(l.spec).filter(x => x[1] && x[1].trim()).map(x => [x[0], x[1].trim()])), length_m: l.m2 ? toQty(l.len) : null, width_m: l.m2 ? toQty(l.wid) : null, qty: toQty(l.qty), unit_price: toInt(l.price), design_fee: toInt(l.fee) || 0, unit_cost: toDec(l.cost), note: l.note.trim() || null})),
      p_payment: a > 0 ? {id: payKey, amount: a, method: F('method').value, paid_on: F('date').value} : null, p_allow_negative: false};
  }
  async function save(e){
    e.preventDefault(); if (busy) return; say('#oM', '');
    const arg = collect(); if (typeof arg === 'string') return say('#oM', arg);
    const a = arg.p_payment ? arg.p_payment.amount : 0, t = sums().t;
    if (!cur && arg.p_order.direct && a < t && !confirm('Barang dibawa, tetapi baru dibayar ' + rp(a) + ' dari ' + rp(t) + '. Sisanya dicatat sebagai belum lunas. Lanjutkan?')) return;
    const b = $('#oSave'); busy = true; b.disabled = true; b.textContent = 'Menyimpan…';
    const r = await rpc('save_order', arg);
    busy = false; b.disabled = false; b.textContent = cur ? 'Simpan perubahan' : 'Simpan';
    if (r.batal) return say('#oM', 'Belum disimpan karena stok tidak cukup.');
    if (r.error) return say('#oM', await konversi(r.error, L, drawLines) || galat(r.error));
    const baru = !cur; newCust = null; dirty = false; await A.reload(); await openOrder(id); toast(baru ? 'Tersimpan sebagai ' + cur.no : 'Perubahan disimpan');
  }
  async function act(fn, msgId, done, btn){ // aksi langsung: status, bayar, file
    if (busy) return; busy = true; say(msgId, ''); if (btn) btn.disabled = true;
    const r = await fn(); busy = false; if (btn) btn.disabled = false;
    if (r.batal) return; if (r.error) return say(msgId, galat(r.error));
    await A.reload(); await openOrder(id); if (done) toast(done);
  }
  function clean(){ if (dirty){ say('#oM', 'Simpan perubahan dulu, lalu lanjutkan.'); return false; } return true; }
  function setStatus(s){
    if (!clean() || s === cur.status) return; let why = null;
    if (s === 'batal'){ why = prompt('Batalkan ' + cur.no + '? Stok yang ditahan akan dilepas.' + (cur.paid ? ' Uang ' + rp(cur.paid) + ' yang sudah diterima tetap tercatat sampai Anda mencatat pengembaliannya.' : '') + '\n\nAlasan pembatalan:'); if (why === null) return; if (!why.trim()) return say('#oM', 'Alasan pembatalan wajib diisi.'); }
    if (s === 'selesai' && sisa(cur) && !confirm('Masih ada sisa tagihan ' + rp(sisa(cur)) + '. Tandai selesai dan catat sisanya sebagai belum lunas?')) return;
    if (cur.status === 'selesai' && !confirm('Pesanan ini sudah selesai. Mundurkan ke "' + ST[s] + '"? Stoknya akan dikembalikan.')) return;
    act(() => rpc('set_order_status', {p_id: id, p_status: s, p_reason: why, p_allow_negative: false}), '#oM', 'Status: ' + ST[s]);
  }
  function addPay(){
    if (!clean()) return; const a = toInt(F('amount').value), k = lebih(cur) ? 'kembali' : 'bayar';
    if (!(a > 0)) return say('#oPayM', 'Isi jumlah lebih dari 0.');
    act(() => sb().rpc('add_order_payment', {p_key: payKey, p_order: id, p_kind: k, p_amount: a, p_method: F('method').value, p_date: F('paid_on').value || today(), p_note: F('pay_note').value.trim() || null}), '#oPayM', k === 'bayar' ? 'Pembayaran dicatat' : 'Pengembalian dicatat', $('#oPayS'));
  }
  function voidPay(pid){ if (!clean()) return; const w = prompt('Batalkan catatan pembayaran ini? Catatannya tetap terlihat sebagai dibatalkan.\n\nAlasan:', 'Salah catat'); if (!w || !w.trim()) return;
    act(() => sb().rpc('void_order_payment', {p_id: pid, p_reason: w}), '#oPayM', 'Pembayaran dibatalkan'); }

  /* ---------- File desain (penyimpanan privat) ---------- */
  async function upload(list){
    const fs = Array.from(list), big = fs.filter(f => f.size > 20 * 1048576); say('#oFileM', '');
    if (big.length) return say('#oFileM', big.map(f => f.name).join(', ') + ' lebih dari 20 MB. Perkecil dulu atau simpan link-nya di catatan.');
    const t = $('#oUpT'); let gagal = [];
    for (const [i, f] of fs.entries()){
      t.textContent = 'Mengunggah ' + (i + 1) + ' dari ' + fs.length + '…';
      const fid = uuid(), ext = (f.name.match(/\.([a-z0-9]{1,8})$/i) || [, 'bin'])[1].toLowerCase(), path = id + '/' + fid + '.' + ext;
      const u = await sb().storage.from('order-files').upload(path, f, {contentType: f.type || 'application/octet-stream', upsert: false});
      if (u.error){ gagal.push(f.name); continue; }
      const r = await sb().from('order_files').insert({id: fid, order_id: id, path, name: f.name.slice(0, 200), size: f.size});
      if (r.error){ gagal.push(f.name); await sb().storage.from('order-files').remove([path]); }
    }
    t.textContent = 'Unggah file'; $('#oUp').value = '';
    const r = await sb().from('order_files').select('*').eq('order_id', id).order('created_at'); if (!r.error){ files = r.data; const d = dirty; drawState(); if (d) setDirty(); }
    if (gagal.length) say('#oFileM', 'Belum terunggah: ' + gagal.join(', ') + '. Periksa internet lalu coba lagi.'); else toast('File tersimpan');
  }
  async function fileDown(f){ const r = await sb().storage.from('order-files').createSignedUrl(f.path, 60, {download: f.name}); if (r.error) return say('#oFileM', 'File belum bisa diunduh: ' + r.error.message);
    const a = document.createElement('a'); a.href = r.data.signedUrl; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
  async function fileDel(f){ if (!confirm('Hapus file "' + f.name + '" selamanya?')) return; const r = await sb().storage.from('order-files').remove([f.path]); if (r.error) return say('#oFileM', 'Belum terhapus: ' + r.error.message);
    const d = await sb().from('order_files').delete().eq('id', f.id); if (d.error) return say('#oFileM', 'Belum terhapus: ' + d.error.message); files = files.filter(x => x.id !== f.id); const k = dirty; drawState(); if (k) setDirty(); toast('File dihapus'); }

  /* ---------- Kirim ke halaman Nota ---------- */
  function notaItems(){ const it = [];
    L.forEach(l => { const h = hit(l), sp = Object.values(l.spec).filter(Boolean).join(', ');
      const nm = l.name.trim() + (l.m2 ? ' ' + l.len + '×' + l.wid + ' m' : '') + (sp ? ' (' + sp + ')' : '');
      it.push([nm, h.q, h.u, null, null, l.unit || null]);
      if (h.fee) it.push(['Desain ' + l.name.trim(), 1, h.fee]); });
    return it; }
  function toNota(){ if (!clean()) return;
    localStorage.setItem('bp_dari_pesanan', JSON.stringify({rid: id, no: cur.no, tgl: cur.order_date, cust: cur.customer_name || '', custWa: cur.customer_phone || '', items: notaItems(), disc: cur.discount, dp: cur.paid, lunas: false, pesanan: {id, no: cur.no}}));
    window.open('../nota/', '_blank'); }

  /* ================= Pelanggan ================= */
  let cc = null, cid = null;
  function renderCust(){
    const q = $('#cq').value.trim().toLowerCase(), st = {}; O.forEach(o => { if (!o.customer_id || o.status === 'batal') return; const s = st[o.customer_id] = st[o.customer_id] || {n: 0, t: 0, s: 0, d: ''}; s.n++; s.t += o.total; s.s += sisa(o); if (o.order_date > s.d) s.d = o.order_date; });
    const rows = C.filter(c => !q || [c.name, c.phone, c.address].join(' ').toLowerCase().includes(q));
    $('#cRows').innerHTML = rows.length ? rows.map(c => { const s = st[c.id] || {n: 0, t: 0, s: 0}; return '<tr tabindex="0" data-cust="' + c.id + '"><td><b>' + esc(c.name) + '</b><span class="sub">' + esc(c.phone || 'Nomor belum diisi') + (c.active ? '' : ' · nonaktif') + '</span></td><td class="num">' + s.n + '</td><td class="num">' + rp(s.t) + '</td><td class="num">' + (s.s ? '<span class="neg">' + rp(s.s) + '</span>' : '—') + '</td><td>' + (tgl(s.d) || '—') + '</td></tr>'; }).join('')
      : '<tr><td colspan="5" class="empty"><b>' + (C.length ? 'Tidak ada yang cocok' : 'Belum ada pelanggan') + '</b>' + (C.length ? 'Ubah pencarian.' : 'Pelanggan tercatat otomatis saat namanya diisi di pesanan.') + '</td></tr>';
  }
  const G = n => $('#fCust').elements[n];
  function openCust(x){
    cc = x ? C.find(c => c.id === x) : null; cid = x || uuid(); const c = cc || {}; const his = O.filter(o => o.customer_id === cid);
    $('#cT').textContent = cc ? cc.name : 'Pelanggan baru'; $('#cSub').textContent = cc ? his.length + ' transaksi' : '';
    ['name', 'phone', 'address', 'notes'].forEach(k => G(k).value = c[k] || ''); say('#cM', '');
    $('#cHisB').hidden = !cc; $('#cTg').hidden = !cc; $('#cTg').textContent = c.active === false ? 'Aktifkan' : 'Nonaktifkan'; $('#cRm').hidden = !cc || !!his.length;
    $('#cHis').innerHTML = his.map(o => '<li><button type="button" data-ord="' + o.id + '"><span><b>' + esc(o.summary || o.no) + '</b><small>' + esc(o.no) + ' · ' + tgl(o.order_date) + ' · ' + ST[o.status] + '</small></span><span class="q">' + rp(o.total) + (sisa(o) ? '<small class="neg">sisa ' + rp(sisa(o)) + '</small>' : '') + '</span></button></li>').join('') || '<li class="none">Belum ada transaksi.</li>';
    if (!$('#dCust').open) $('#dCust').showModal();
  }
  async function saveCust(e){ e.preventDefault(); const v = {name: G('name').value.trim()}; if (!v.name) return say('#cM', 'Nama wajib diisi.'); ['phone', 'address', 'notes'].forEach(k => v[k] = G(k).value.trim() || null);
    $('#cSave').disabled = true; const r = cc ? await sb().from('customers').update(v).eq('id', cid) : await sb().from('customers').upsert(Object.assign({id: cid}, v), {onConflict: 'id'}); $('#cSave').disabled = false;
    if (r.error) return say('#cM', galat(r.error)); $('#dCust').close(); await A.reload(); toast('Tersimpan'); }
  async function custAct(del){ if (del && !confirm('Hapus "' + cc.name + '"? Tindakan ini tidak bisa dibatalkan.')) return; const r = del ? await sb().from('customers').delete().eq('id', cid) : await sb().from('customers').update({active: !cc.active}).eq('id', cid);
    if (r.error) return say('#cM', r.error.code === '23503' ? 'Pelanggan ini punya transaksi, jadi hanya bisa dinonaktifkan.' : galat(r.error)); $('#dCust').close(); await A.reload(); toast(del ? 'Dihapus' : 'Tersimpan'); }

  /* ================= Pembelian ================= */
  let bb = null, bid = null, BL = [], bKey = null, bDirty = false;
  const H = n => $('#fBuy').elements[n];
  const utang = b => b.voided_at ? 0 : b.total - b.paid;
  function renderBuy(){
    const q = $('#bq').value.trim().toLowerCase(), f = $('#bStatus').value, ut = B.reduce((s, b) => s + utang(b), 0);
    $('#buySum').textContent = B.length ? B.length + ' pembelian. ' + (ut ? 'Utang ke supplier ' + rp(ut) + '.' : 'Tidak ada utang ke supplier.') : 'Pembelian menambah stok otomatis dan mencatat utang ke supplier.';
    const rows = B.filter(b => (!f || (f === 'utang' ? utang(b) > 0 : b.voided_at)) && (!q || [b.no, b.supplier_name, b.summary, b.invoice_no].join(' ').toLowerCase().includes(q)));
    $('#bRows').innerHTML = rows.length ? rows.slice(0, 200).map(b => '<tr tabindex="0" data-buy="' + b.id + '"><td><b>' + esc(b.supplier_name || 'Tanpa supplier') + '</b><span class="sub">' + esc(b.no) + ' · ' + tgl(b.purchase_date) + '</span></td><td><span class="clip">' + esc(b.summary || '') + '</span></td><td class="num">' + rp(b.total) + '</td><td>' + (b.voided_at ? '<span class="pill bad">Dibatalkan</span>' : utang(b) ? '<span class="pill warn">Utang ' + rp(utang(b)) + '</span>' : '<span class="pill ok">Lunas</span>') + '</td></tr>').join('')
      : '<tr><td colspan="4" class="empty"><b>' + (B.length ? 'Tidak ada yang cocok' : 'Belum ada pembelian') + '</b>' + (B.length ? 'Ubah pencarian atau filter.' : 'Catat belanja stok ATK dan bahan baku di sini.') + '</td></tr>';
  }
  function satuanBeli(l, unit){ const p = A.P().find(x => x.id === l.product_id), u = unitsOf(p, 'buy').find(x => same(x.unit, unit)); if (!u) return; l.unit = u.unit; l.factor = u.factor;
    const c = isNum(u.buy_price) ? u.buy_price : costFor((p.pv || {}).unit_cost, u.factor); l.cost = c === null ? '' : money(Math.round(c)); }
  const bSum = () => BL.reduce((s, l) => s + r0((toQty(l.qty) || 0) * (toInt(l.cost) || 0)), 0) + (toInt(H('extra').value) || 0);
  function drawBuy(){ const ro = !!bb;
    $('#bLines').innerHTML = BL.map((l, k) => ro ? '<div class="la"><span><b>' + esc(l.name) + '</b><br><small class="muted">' + l.qty + ' ' + esc(l.unit) + ' × ' + rp(toInt(l.cost)) + (l.factor !== 1 ? '<br>Stok +' + qf(toQty(l.qty) * l.factor) + ' ' + esc(l.base) + ', modal ' + rpd(toInt(l.cost) / l.factor) + ' per ' + esc(l.base) : '') + '</small></span><b>' + rp(l.amt) + '</b></div>'
      : '<div class="line" data-k="' + k + '"><div class="lh"><b>' + esc(l.name) + '</b><button class="icon-btn" type="button" data-rm aria-label="Hapus ' + esc(l.name) + '">' + X + '</button></div><div class="g3 qus"><label class="field">Jumlah<input data-f="qty" inputmode="decimal" value="' + esc(l.qty) + '"></label><label class="field">Satuan<select data-unit>' + opt(unitsOf(A.P().find(p => p.id === l.product_id), 'buy'), l) + '</select></label><label class="field">Harga beli per ' + esc(l.unit) + ' (Rp)<input data-f="cost" class="money" inputmode="numeric" value="' + esc(l.cost) + '"></label></div><div class="la"><span class="small muted" data-inf></span><b data-amt></b></div></div>').join('') || '<p class="small muted" style="margin:0">Belum ada barang.</p>';
    bCalc(); }
  function bCalc(){ $$('#bLines .line').forEach((e, k) => { const l = BL[k], q = toQty(l.qty) || 0, c = toInt(l.cost);
      $('[data-amt]', e).textContent = rp(r0(q * (c || 0)));
      $('[data-inf]', e).textContent = [q ? 'Stok bertambah ' + qf(q * l.factor) + ' ' + l.base : '', c !== null ? 'modal ' + rpd(c / l.factor) + ' per ' + l.base : ''].filter(Boolean).join(' · '); }); $('#bTot').textContent = rp(bb ? bb.total : bSum()); }
  async function openBuy(x){
    bb = null; bid = x || uuid(); bKey = uuid(); BL = []; let py = [];
    if (x){ const [a, l, p] = await Promise.all([sb().from('purchases').select('*').eq('id', x).single(), sb().from('purchase_lines').select('*').eq('purchase_id', x).order('line_no'), sb().from('purchase_payments').select('*').eq('purchase_id', x).order('created_at')]);
      if (a.error || l.error || p.error){ toast('Pembelian belum bisa dibuka. Periksa internet.'); return; }
      bb = a.data; BL = l.data.map(r => ({name: r.name, unit: r.unit || '', factor: Number(r.unit_factor), base: r.base_unit || '', qty: qf(r.qty), cost: money(r.unit_cost), amt: r.amount})); py = p.data; }
    const b = bb || {}, ro = !!bb;
    $('#bT').textContent = ro ? b.no : 'Pembelian baru'; $('#bSub').textContent = ro ? [b.supplier_name, tgl(b.purchase_date), b.invoice_no && 'faktur ' + b.invoice_no, b.extra_cost && 'biaya lain ' + rp(b.extra_cost), b.voided_at && 'DIBATALKAN: ' + b.void_reason, b.notes].filter(Boolean).join(' · ') : 'Stok bertambah saat disimpan.';
    $('#bNew').hidden = $('#bPickB').hidden = $('#bCostL').hidden = $('#bSave').hidden = ro; $('#bPaidR').hidden = $('#bSisaR').hidden = $('#bPayX').hidden = $('#bPayS').hidden = !ro; $('#bVoid').hidden = !ro || !!b.voided_at;
    ['supplier', 'invoice', 'extra', 'notes', 'amount', 'pay_note'].forEach(k => H(k).value = ''); H('date').value = today(); H('paid_on').value = today(); H('upd').checked = false; H('bmethod').value = 'tunai'; say('#bM', '');
    $('#supL2').innerHTML = A.SUP().filter(s => s.active).map(s => '<option value="' + esc(s.name) + '">').join('');
    $('#bPayF').hidden = ro && !utang(b); $('#bPayL').textContent = ro ? 'Jumlah dibayar (Rp)' : 'Dibayar sekarang (Rp)';
    if (ro){ $('#bPaid').textContent = rp(b.paid); $('#bSisa').textContent = rp(utang(b)); }
    $('#bPays').innerHTML = py.map(p => '<li' + (p.voided_at ? ' class="mati"' : '') + '><div><b>Pembayaran</b><small>' + tgl(p.paid_on) + ' · ' + METODE[p.method] + (p.note ? ' · ' + esc(p.note) : '') + (p.voided_at ? ' · dibatalkan: ' + esc(p.void_reason) : '') + '</small></div><span class="q">' + rp(p.amount) + '</span>' + (p.voided_at ? '' : '<button type="button" class="btn btn-ghost sm" data-bv="' + p.id + '">Batalkan</button>') + '</li>').join('');
    bDirty = false; drawBuy(); if (!$('#dBuy').open) $('#dBuy').showModal(); $('#dBuy .dbody').scrollTop = 0;
  }
  async function bAct(fn, done, btn){ if (btn) btn.disabled = true; say('#bM', ''); const r = await fn(); if (btn) btn.disabled = false; if (r.batal) return; if (r.error) return say('#bM', await konversi(r.error, BL, drawBuy) || galat(r.error)); bDirty = false; await A.reload(); await openBuy(bid); toast(done); }
  function saveBuy(e){ e.preventDefault(); if (bb) return;
    if (!BL.length) return say('#bM', 'Tambahkan minimal satu produk.'); if (!H('date').value) return say('#bM', 'Isi tanggal beli.');
    for (const l of BL){ if (!(toQty(l.qty) > 0)) return say('#bM', 'Jumlah "' + l.name + '" harus lebih dari 0.'); if (toInt(l.cost) === null) return say('#bM', 'Harga beli "' + l.name + '" belum diisi.'); }
    const a = toInt(H('amount').value) || 0; if (a > bSum()) return say('#bM', 'Jumlah dibayar melebihi total pembelian.');
    if (a < bSum() && !H('supplier').value.trim()) return say('#bM', 'Isi nama supplier, karena ' + rp(bSum() - a) + ' akan dicatat sebagai utang.');
    bAct(() => sb().rpc('save_purchase', {p_id: bid, p_data: {purchase_date: H('date').value, supplier_name: H('supplier').value.trim() || null, invoice_no: H('invoice').value.trim() || null, extra_cost: toInt(H('extra').value) || 0, notes: H('notes').value.trim() || null},
      p_lines: BL.map(l => ({product_id: l.product_id, name: l.name, qty: toQty(l.qty), unit: l.unit, unit_factor: l.factor, unit_cost: toInt(l.cost)})), p_payment: a > 0 ? {id: bKey, amount: a, method: H('bmethod').value, paid_on: H('date').value} : null, p_update_cost: H('upd').checked}), 'Pembelian tersimpan, stok bertambah', $('#bSave')); }

  /* ================= Profil + riwayat aktivitas ================= */
  const ENT = {products:'produk', product_units:'satuan produk', units:'satuan', product_private:'data privat produk', categories:'kategori', suppliers:'supplier', customers:'pelanggan', stock_movements:'stok', nota_sales:'nota ke stok', orders:'pesanan', order_payments:'pembayaran pesanan', order_files:'file desain', purchases:'pembelian', purchase_payments:'pembayaran ke supplier', admins:'profil admin', cash_entries:'catatan uang', nota_payments:'pembayaran nota'};
  const COL = {factor:'isi', discount_price:'harga diskon', discount_until:'diskon sampai', buy_price:'harga beli', can_buy:'dipakai membeli', can_sell:'dipakai menjual', biz:'kelompok', price:'harga jual', unit_cost:'modal', extra_cost:'biaya tambahan', status:'status', name:'nama', total:'total', discount:'diskon', amount:'jumlah', method:'metode', customer_name:'pelanggan', customer_phone:'nomor WA', phone:'nomor', due_date:'tanggal jadi', order_date:'tanggal', cancel_reason:'alasan', void_reason:'dibatalkan', published:'tampil di katalog', category:'kategori', supplier:'supplier', low_stock_at:'stok minimum', active:'aktif', kind:'jenis', variant:'varian', unit:'satuan', notes:'catatan', display_name:'nama', track_stock:'lacak stok', design_fee:'harga desain', min_margin_pct:'margin minimum', photo_url:'foto', description:'deskripsi', specs:'spesifikasi', options:'pilihan', lead_time:'estimasi', sell_by:'cara hitung harga', address:'alamat', nota_no:'nomor nota', nota_date:'tanggal nota', pay_status:'status bayar', entry_date:'tanggal', note:'catatan'};
  const UANG = ['discount_price', 'buy_price', 'price', 'unit_cost', 'extra_cost', 'total', 'discount', 'amount', 'design_fee'];
  const AKSI = {buat:'Menambah', ubah:'Mengubah', hapus:'Menghapus'};
  let logs = [];
  const nilai = (k, v) => v === null || v === '' ? 'kosong' : UANG.includes(k) ? rpd(v) : k === 'factor' ? qf(v) : k === 'status' ? ST[v] || v : k === 'method' ? METODE[v] || v : v === true ? 'ya' : v === false ? 'tidak' : /(_date|_until)$/.test(k) ? tgl(v) : k === 'kind' && window.BPKeuangan.JN[v] ? window.BPKeuangan.JN[v][0] : ['photo_url', 'options', 'description', 'specs', 'shopee_url'].includes(k) ? 'diperbarui' : String(v).slice(0, 60);
  function logHtml(a){ const c = Object.entries(a.changes || {}).map(([k, [x, y]]) => { const n = nilai(k, y); return (COL[k] || k) + (a.action === 'ubah' && n !== 'diperbarui' && x !== null ? ' ' + nilai(k, x) + ' menjadi ' + n : ' ' + n); }).join('; ');
    return '<li><div><b>' + AKSI[a.action] + ' ' + esc(ENT[a.entity] || a.entity) + (a.label ? ': ' + esc(a.label) : '') + '</b><small>' + dtstr(a.at) + (c ? ' · ' + esc(c) : '') + '</small></div></li>'; }
  async function loadLogs(more){
    const last = more && logs.length ? logs[logs.length - 1].id : null; let q = sb().from('activity_log').select('*').order('id', {ascending: false}).limit(30); if (last) q = q.lt('id', last);
    const r = await q; if (r.error){ $('#actL').innerHTML = '<li class="none">Riwayat aktivitas belum bisa dimuat.</li>'; return; }
    logs = more ? logs.concat(r.data) : r.data; $('#actL').innerHTML = logs.map(logHtml).join('') || '<li class="none">Belum ada aktivitas.</li>'; $('#actM').hidden = r.data.length < 30;
  }
  async function loadProfile(){ const u = A.session().user; $('#pfE').value = u.email || ''; const r = await sb().from('admins').select('display_name').eq('user_id', u.id).maybeSingle(); if (!r.error && r.data) A.setName(r.data.display_name); if (document.activeElement !== $('#pfN')) $('#pfN').value = (r.data && r.data.display_name) || ''; }
  const pfSay = (t, good) => { const m = $('#pfM'); m.textContent = t; m.className = 'msg ' + (good ? 'ok' : 'err'); m.hidden = !t; };
  async function saveName(e){ e.preventDefault(); const r = await sb().rpc('update_admin_profile', {p_name: $('#pfN').value}); if (r.error) return pfSay(galat(r.error)); A.setName(r.data); pfSay('Nama tersimpan.', true); loadLogs(); }
  async function savePass(e){ e.preventDefault(); const a = $('#pfO').value, b = $('#pf1').value, c = $('#pf2').value; pfSay('');
    if (b.length < 8) return pfSay('Password baru minimal 8 karakter.'); if (b !== c) return pfSay('Kedua password baru belum sama.');
    const btn = $('#pfS'); btn.disabled = true; const s = await sb().auth.signInWithPassword({email: A.session().user.email, password: a});
    const r = s.error ? s : await sb().auth.updateUser({password: b}); btn.disabled = false;
    if (s.error) return pfSay('Password lama belum cocok.'); if (r.error) return pfSay('Password belum diganti: ' + r.error.message);
    $('#fPass').reset(); pfSay('Password sudah diganti.', true); }

  /* ================= Pasang ================= */
  function bind(){
    document.body.insertAdjacentHTML('beforeend', HTML);
    $('#oStatus').innerHTML = '<option value="aktif">Pesanan aktif</option><option value="">Semua transaksi</option><option value="belum">Belum lunas</option>' + Object.entries(ST).map(([k, v]) => '<option value="' + k + '">' + v + '</option>').join('');
    [['oq', renderOrders], ['oStatus', renderOrders], ['cq', renderCust], ['bq', renderBuy], ['bStatus', renderBuy]].forEach(([i, f]) => $('#' + i).addEventListener('input', f));
    $('#btnOrd').onclick = () => openOrder(null); $('#btnJual').onclick = () => openOrder(null, {langsung: true}); $('#btnCust').onclick = () => openCust(null); $('#btnBuy').onclick = () => openBuy(null);
    const buka = e => { const o = e.target.closest('[data-ord]'); if (o){ if ($('#dCust').open) $('#dCust').close(); openOrder(o.dataset.ord); return true; } const c = e.target.closest('[data-cust]'); if (c){ openCust(c.dataset.cust); return true; } const b = e.target.closest('[data-buy]'); if (b){ openBuy(b.dataset.buy); return true; } };
    document.addEventListener('click', e => { if (buka(e)) return; const f = e.target.closest('[data-ofil]'); if (f){ $('#oq').value = ''; $('#oStatus').value = f.dataset.ofil; location.hash = '#pesanan'; renderOrders(); } if (e.target.closest('[data-onew]')) setTimeout(() => openOrder(null), 0); });
    ['oRows', 'cRows', 'bRows'].forEach(i => $('#' + i).addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr')){ e.preventDefault(); buka(e); } }));
    // Tutup panel dengan pengaman perubahan
    [['#dOrd', () => dirty], ['#dBuy', () => bDirty], ['#dCust', () => false]].forEach(([s, d]) => { const x = $(s), t = () => { if (d() && !confirm('Perubahan belum disimpan. Tutup tanpa menyimpan?')) return; dirty = bDirty = false; x.close(); };
      $$('[data-tutup]', x).forEach(b => b.onclick = t); x.addEventListener('cancel', e => { if (e.target !== x) return; e.preventDefault(); t(); }); x.addEventListener('click', e => { if (e.target === x) t(); }); });
    window.addEventListener('beforeunload', e => { if (($('#dOrd').open && dirty) || ($('#dBuy').open && bDirty)) e.preventDefault(); });
    // Pesanan
    const f = $('#fOrd'); moneyBind(f); f.addEventListener('submit', save);
    const PAYF = ['amount', 'method', 'paid_on', 'pay_note'];
    f.addEventListener('input', e => { const t = e.target, ln = t.closest('.line');
      if (t.name === 'mode'){ applyMode(); return; }
      if (t.type === 'file') return;
      if (PAYF.includes(t.name)){ if (t.name === 'amount') autoFull = false; if (!cur) dirty = true; return; }
      if (ln){ const l = L[+ln.dataset.k]; if (t.dataset.f) l[t.dataset.f] = t.value; else if (t.dataset.s) l.spec[t.dataset.s] = t.value; else if (t.hasAttribute('data-unit')){ gantiSatuan(l, t.value); setDirty(); drawLines(); $$('#oLines .line')[+ln.dataset.k].querySelector('[data-unit]').focus(); return; } else if (t.hasAttribute('data-m2')){ l.m2 = t.checked; l.open = true; setDirty(); drawLines(); return; } }
      setDirty(); if (t.name === 'cust'){ const m = custMatch(); if (m && !F('phone').value) F('phone').value = m.phone || ''; } if (t.name === 'cust' || t.name === 'phone') custNote(); calc(); });
    $('#oLines').addEventListener('toggle', e => { const ln = e.target.closest('.line'); if (ln && L[+ln.dataset.k]) L[+ln.dataset.k].open = e.target.open; }, true);
    $('#oLines').addEventListener('click', e => { if (e.target.closest('[data-rm]')){ L.splice(+e.target.closest('.line').dataset.k, 1); setDirty(); drawLines(); } });
    const fokus = s => { const n = $$('#oLines .line').pop(); const i = n && $(s, n); if (i){ i.focus(); i.select(); } };
    picker('oPick', () => A.P().filter(p => p.status !== 'arsip' && p.kind !== 'bahan'), p => { L.push(fromProduct(p)); setDirty(); drawLines(); fokus(p.sell_by === 'm2' ? '[data-f=len]' : '[data-f=qty]'); });
    $('#oFree').onclick = () => { L.push({id: uuid(), product_id: null, name: '', unit: 'Pcs', factor: 1, spec: {}, m2: false, len: '', wid: '', qty: '1', price: '', fee: '', cost: '', note: ''}); setDirty(); drawLines(); fokus('[data-f=name]'); };
    $('#oSteps').onclick = e => { const b = e.target.closest('[data-st]'); if (b) setStatus(b.dataset.st); }; $('#oBatal').onclick = () => setStatus('batal');
    $('#oPayS').onclick = addPay; $('#oFull').onclick = () => { F('amount').value = money(cur ? lebih(cur) || sisa(cur) : Math.max(0, sums().t)); if (!cur){ autoFull = true; dirty = true; } };
    $('#oPays').onclick = e => { const b = e.target.closest('[data-pv]'); if (b) voidPay(b.dataset.pv); }; $('#oNota').onclick = toNota;
    $('#oUp').onchange = e => { if (e.target.files.length) upload(e.target.files); };
    $('#oFiles').onclick = e => { const d = e.target.closest('[data-fd]'), x = e.target.closest('[data-fx]'); if (d) fileDown(files.find(f => f.id === d.dataset.fd)); if (x) fileDel(files.find(f => f.id === x.dataset.fx)); };
    // Pelanggan
    $('#fCust').addEventListener('submit', saveCust); $('#cTg').onclick = () => custAct(false); $('#cRm').onclick = () => custAct(true);
    // Pembelian
    const g = $('#fBuy'); moneyBind(g); g.addEventListener('submit', saveBuy);
    g.addEventListener('input', e => { const ln = e.target.closest('.line'); if (ln && e.target.dataset.f) BL[+ln.dataset.k][e.target.dataset.f] = e.target.value;
      if (ln && e.target.hasAttribute('data-unit')){ satuanBeli(BL[+ln.dataset.k], e.target.value); bDirty = true; drawBuy(); $$('#bLines [data-unit]')[+ln.dataset.k].focus(); return; } if (!bb) bDirty = true; bCalc(); });
    $('#bLines').addEventListener('click', e => { if (e.target.closest('[data-rm]')){ BL.splice(+e.target.closest('.line').dataset.k, 1); drawBuy(); } });
    picker('bPick', () => A.P().filter(p => p.status !== 'arsip' && p._.track), p => { const l = {product_id: p.id, name: p.name + (p.variant ? ' ' + p.variant : ''), base: baseUnit(p), qty: '1'}, us = unitsOf(p, 'buy'); satuanBeli(l, (us[1] || us[0]).unit); BL.push(l); bDirty = true; drawBuy(); const i = $('#bLines .line:last-child [data-f=qty]'); i.focus(); i.select(); });
    $('#bFull').onclick = () => { H('amount').value = money(bb ? utang(bb) : bSum()); };
    $('#bPayS').onclick = () => { const a = toInt(H('amount').value); if (!(a > 0)) return say('#bM', 'Isi jumlah lebih dari 0.'); bAct(() => sb().rpc('add_purchase_payment', {p_key: bKey, p_purchase: bid, p_amount: a, p_method: H('bmethod').value, p_date: H('paid_on').value || today(), p_note: H('pay_note').value.trim() || null}), 'Pembayaran dicatat', $('#bPayS')); };
    $('#bPays').onclick = e => { const b = e.target.closest('[data-bv]'); if (!b) return; const w = prompt('Batalkan catatan pembayaran ini?\n\nAlasan:', 'Salah catat'); if (w && w.trim()) bAct(() => sb().rpc('void_purchase_payment', {p_id: b.dataset.bv, p_reason: w}), 'Pembayaran dibatalkan'); };
    $('#bVoid').onclick = () => { const w = prompt('Batalkan ' + bb.no + '? Stok yang masuk dari pembelian ini akan ditarik lagi.\n\nAlasan:'); if (w === null) return; if (!w.trim()) return say('#bM', 'Alasan pembatalan wajib diisi.'); bAct(() => rpc('void_purchase', {p_id: bid, p_reason: w, p_allow_negative: false}), 'Pembelian dibatalkan'); };
    // Profil
    $('#fName').addEventListener('submit', saveName); $('#fPass').addEventListener('submit', savePass); $('#actM').onclick = () => loadLogs(true);
  }
  window.BPPesanan = {ENT, COL, ST, nilai, galat, moneyBind, sisa, lebih, utang, orders: () => O, buys: () => B, bind, load, render, show(k){ if (k === 'pengaturan'){ loadLogs(); loadProfile(); } }, loadProfile, calcLine: hit};
})();
