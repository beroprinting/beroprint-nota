/* BeroPrint Admin: modul Produk & Stok
   Semua data di sini hanya dikirim Supabase setelah login sebagai admin (RLS).
   Angka modal, margin, laba, pemasok, dan stok dihitung di browser admin. */
(function(){
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const rp = n => (n < 0 ? '−' : '') + 'Rp ' + Math.round(Math.abs(Number(n) || 0)).toLocaleString('id-ID');
  const qf = n => (Number(n) || 0).toLocaleString('id-ID', {maximumFractionDigits: 3});
  const isNum = v => v !== null && v !== undefined && v !== '' && !isNaN(Number(v));
  const DAY = 864e5;
  const SLOW_NO_SALE_DAYS = 60, SLOW_WINDOW = 90, SLOW_COVER_DAYS = 90;
  const AV = {tersedia:'Tersedia', terbatas:'Terbatas', habis:'Habis', pesan:'Sesuai pesanan'};
  const KIND = {
    masuk:'Stok masuk', stok_awal:'Stok awal', retur:'Retur', rusak:'Rusak/hilang', koreksi:'Koreksi',
    jual:'Terjual (nota)', batal_jual:'Batal jual', pesan:'Dipesan', lepas_pesan:'Lepas pesanan',
    beli:'Pembelian', sesuaikan:'Penyesuaian'
  };

  // Angka "Rp 12.500" / "12.500" / "12500" → 12500 ; kosong → null
  const toInt = v => { const d = String(v ?? '').replace(/[^\d-]/g, ''); return d === '' || d === '-' ? null : parseInt(d, 10); };
  // Jumlah desimal Indonesia "2,5" → 2.5 ; kosong → null
  const toQty = v => { let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return null;
    if (/,/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return isNaN(n) ? null : n; };
  const fmtMoneyInput = v => { const d = String(v ?? '').replace(/\D/g, ''); return d ? Number(d).toLocaleString('id-ID') : ''; };
  const dstr = t => t ? new Date(t).toLocaleDateString('id-ID', {day:'numeric', month:'short', year:'numeric'}) : '';
  const dtstr = t => t ? new Date(t).toLocaleString('id-ID', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'}) : '';
  const isoDate = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth()+1).padStart(2,'0') + '-' + String(x.getDate()).padStart(2,'0'); };

  let sb, P = [], sales90 = {}, realized = null, loaded = false;

  /* ================= Perhitungan (murni) ================= */
  function unitCostTotal(pv){ return pv && isNum(pv.unit_cost) ? Number(pv.unit_cost) + (Number(pv.extra_cost) || 0) : null; }
  function enrich(p){
    const pv = p.pv || {};
    const track = pv.track_stock !== false;
    const stock = Number(pv.stock_qty) || 0, reserved = Number(pv.reserved_qty) || 0;
    const free = stock - reserved, min = Number(pv.low_stock_at) || 0;
    const cost = unitCostTotal(pv);
    const price = Number(p.price) > 0 ? Number(p.price) : null; // 0 = harga jual belum diisi
    const margin = cost !== null && price !== null ? (price - cost) / price : null;
    const sold = sales90[p.id] || 0;
    const ageDays = (Date.now() - new Date(p.created_at || Date.now())) / DAY;
    const lastSale = pv.last_sold_at ? new Date(pv.last_sold_at) : null;
    const sinceSale = lastSale ? (Date.now() - lastSale) / DAY : ageDays;
    let stockState = 'ok';
    if (!track) stockState = 'jasa';
    else if (free <= 0) stockState = 'habis';
    else if (free <= min) stockState = 'menipis';
    let slow = null; // 'tidak_laku' | 'lambat' | null
    let cover = null;
    if (track && p.status !== 'arsip' && stock > 0){
      if (sinceSale >= SLOW_NO_SALE_DAYS) slow = 'tidak_laku';
      else if (sold > 0){
        cover = stock / (sold / SLOW_WINDOW);
        if (cover > SLOW_COVER_DAYS && ageDays >= 30) slow = 'lambat';
      }
    }
    return Object.assign(p, {_: {track, stock, reserved, free, min, cost, price, margin, sold, sinceSale, stockState, slow, cover, lastSale}});
  }
  function totals(list){
    const t = {inv:0, sell:0, est:0, nCost:0, nTracked:0, nNoCost:0, nNoPrice:0};
    list.forEach(p => {
      const x = p._; if (p.status === 'arsip' || !x.track) return;
      t.nTracked++;
      const st = Math.max(0, x.stock);
      if (x.price === null) t.nNoPrice++; else t.sell += st * x.price;
      if (x.cost === null){ t.nNoCost++; return; }
      t.nCost++; t.inv += st * x.cost;
      if (x.price !== null) t.est += st * (x.price - x.cost);
    });
    return t;
  }
  // Laba kotor tercatat dari nota (sudah termasuk porsi diskon)
  function realizedProfit(notas, lines){
    const byKey = {}; notas.forEach(n => byKey[n.nota_key] = n);
    let profit = 0, revenue = 0, nLines = 0, nNoCost = 0;
    lines.forEach(l => {
      const n = byKey[l.nota_key]; if (!n) return;
      const rev = Number(l.qty) * Number(l.unit_price);
      const share = n.subtotal > 0 ? (Number(n.discount) || 0) * rev / n.subtotal : 0;
      if (!isNum(l.unit_cost)){ nNoCost++; return; }
      nLines++; revenue += rev - share; profit += rev - share - Number(l.qty) * Number(l.unit_cost);
    });
    return {profit, revenue, nLines, nNoCost, nNota: notas.length};
  }
  window.BPStokCalc = {enrich, totals, realizedProfit, toInt, toQty}; // untuk pengujian

  /* ================= Data ================= */
  async function loadAll(){
    const err = $('#dbErr'); err.hidden = true;
    const since90 = new Date(Date.now() - SLOW_WINDOW * DAY).toISOString();
    const since30 = isoDate(Date.now() - 30 * DAY);
    const [pr, pv, mv, ns] = await Promise.all([
      sb.from('products').select('*').order('sort_order').order('name'),
      sb.from('product_private').select('*'),
      sb.from('stock_movements').select('product_id,kind,qty').in('kind', ['jual','batal_jual']).gte('happened_at', since90).limit(10000),
      sb.from('nota_sales').select('nota_key,nota_no,nota_date,subtotal,discount,total').is('voided_at', null).gte('nota_date', since30).limit(2000)
    ]);
    const bad = [pr, pv, mv, ns].find(r => r.error);
    if (bad){
      const m = String(bad.error.message || '');
      err.textContent = /nota_sales|reserved_qty|column|relation|schema cache/i.test(m)
        ? 'Struktur database untuk Produk & Stok belum dipasang (migrasi 002). Daftar produk dasar tetap bisa dilihat, tetapi stok dan laba belum tersedia.'
        : 'Data belum bisa dimuat. Periksa koneksi, lalu muat ulang halaman.';
      err.hidden = false;
    }
    const priv = {}; (pv.data || []).forEach(r => priv[r.product_id] = r);
    sales90 = {}; (mv.data || []).forEach(r => { sales90[r.product_id] = (sales90[r.product_id] || 0) - Number(r.qty); });
    P = (pr.data || []).map(p => enrich(Object.assign(p, {pv: priv[p.id] || null})));
    realized = null;
    if (!ns.error && ns.data && ns.data.length){
      const keys = ns.data.map(n => n.nota_key);
      const ln = await sb.from('nota_sale_lines').select('nota_key,qty,unit_price,unit_cost').in('nota_key', keys).limit(10000);
      if (!ln.error) realized = realizedProfit(ns.data, ln.data || []);
    } else if (!ns.error) realized = {profit:0, revenue:0, nLines:0, nNoCost:0, nNota:0};
    loaded = true;
    renderAll();
  }

  /* ================= Ringkasan ================= */
  function renderHome(){
    const h = new Date().getHours();
    const part = h < 11 ? 'pagi' : h < 15 ? 'siang' : h < 19 ? 'sore' : 'malam';
    $('#greet').textContent = 'Selamat ' + part + ', Admin';
    $('#today').textContent = new Date().toLocaleDateString('id-ID', {weekday:'long', day:'numeric', month:'long', year:'numeric'}) + '. Pantau produk, stok, dan laba.';
    const act = P.filter(p => p.status !== 'arsip');
    const t = totals(act);
    const part2 = t.nNoCost ? t.nCost + ' dari ' + t.nTracked + ' produk berstok dihitung; ' + t.nNoCost + ' belum ada modal.' : t.nTracked ? 'Dari ' + t.nTracked + ' produk berstok.' : 'Belum ada produk berstok.';
    $('#kInv').textContent = t.nCost ? rp(t.inv) : '–'; $('#kInvS').textContent = part2;
    $('#kSell').textContent = t.nTracked ? rp(t.sell) : '–'; $('#kSellS').textContent = !t.nTracked ? 'Belum ada produk berstok.' : t.nNoPrice ? 'Harga katalog × stok fisik; ' + t.nNoPrice + ' produk belum ada harga jual.' : 'Harga katalog × stok fisik.';
    $('#kEst').textContent = t.nCost ? rp(t.est) : '–';
    $('#kEstS').textContent = t.nCost ? 'Perkiraan, belum dikurangi diskon dan biaya lain.' : 'Isi modal produk untuk melihat estimasi.';
    if (!realized){ $('#kReal').textContent = '–'; $('#kRealS').textContent = 'Belum tersedia.'; }
    else if (!realized.nNota){ $('#kReal').textContent = rp(0); $('#kRealS').textContent = 'Belum ada nota yang dicatat ke stok.'; }
    else { $('#kReal').textContent = rp(realized.profit);
      $('#kRealS').textContent = realized.nNota + ' nota · omzet ' + rp(realized.revenue) + (realized.nNoCost ? ' · ' + realized.nNoCost + ' barang tanpa modal tidak dihitung' : ''); }

    const restock = act.filter(p => p._.stockState === 'habis' || p._.stockState === 'menipis')
      .sort((a, b) => a._.free - b._.free);
    $('#cRestock').textContent = restock.length || '';
    $('#lRestock').innerHTML = restock.length ? restock.slice(0, 8).map(p =>
      '<li><button type="button" data-open="' + p.id + '"><span><b>' + esc(p.name) + '</b><small>' + esc(p.variant || p.sku || p.category || '') + '</small></span>'
      + '<em class="pill ' + (p._.stockState === 'habis' ? 'bad' : 'warn') + '">' + (p._.stockState === 'habis' ? 'Habis' : 'Sisa ' + qf(p._.free)) + '</em></button></li>').join('')
      + (restock.length > 8 ? '<li class="more"><a href="#produk" data-filter="menipis">Lihat semua ' + restock.length + '</a></li>' : '')
      : '<li class="none">Tidak ada yang habis atau menipis.</li>';

    const slow = act.filter(p => p._.slow).sort((a, b) => (b._.stock * (b._.cost || 0)) - (a._.stock * (a._.cost || 0)));
    $('#cSlow').textContent = slow.length || '';
    $('#lSlow').innerHTML = slow.length ? slow.slice(0, 8).map(p =>
      '<li><button type="button" data-open="' + p.id + '"><span><b>' + esc(p.name) + '</b><small>Stok ' + qf(p._.stock) + (p._.cost !== null ? ' · modal tertahan ' + rp(p._.stock * p._.cost) : '') + '</small></span>'
      + '<em class="pill ' + (p._.slow === 'tidak_laku' ? 'bad' : 'warn') + '">' + (p._.slow === 'tidak_laku' ? (p._.lastSale ? Math.floor(p._.sinceSale) + ' hari tanpa jual' : 'Belum pernah terjual') : '±' + Math.round(p._.cover) + ' hari stok') + '</em></button></li>').join('')
      : '<li class="none">' + (Object.keys(sales90).length ? 'Semua produk berstok masih bergerak.' : 'Belum ada data penjualan. Daftar ini terisi setelah nota dicatat ke stok.') + '</li>';

    const noCost = act.filter(p => p._.cost === null).length;
    const noPhoto = act.filter(p => !p.photo_url).length;
    const noSku = act.filter(p => !p.sku).length;
    const noPrice = act.filter(p => p._.price === null).length;
    const hidden = act.filter(p => !p.published).length;
    const it = (n, label, filter) => '<li><' + (filter ? 'a href="#produk" data-filter="' + filter + '"' : 'span') + ' class="drow"><span>' + label + '</span><b>' + n + '</b></' + (filter ? 'a' : 'span') + '></li>';
    $('#lData').innerHTML = act.length
      ? it(act.length, 'Produk aktif') + it(hidden, 'Belum tampil di katalog') + it(noPrice, 'Belum ada harga jual') + it(noCost, 'Belum ada modal', 'nocost') + it(noPhoto, 'Belum ada foto') + it(noSku, 'Belum ada SKU')
      : '<li class="none">Belum ada produk. Tambah satu, atau gunakan <a href="#impor">Impor data</a>.</li>';
  }

  /* ================= Daftar produk ================= */
  let filterStock = '';
  function renderProd(){
    const q = $('#fq').value.trim().toLowerCase();
    const st = $('#fStatus').value, cat = $('#fCat').value, fs = $('#fStock').value;
    const cats = [...new Set(P.map(p => p.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'id'));
    const cur = $('#fCat').value;
    $('#fCat').innerHTML = '<option value="">Semua kategori</option>' + cats.map(c => '<option' + (c === cur ? ' selected' : '') + '>' + esc(c) + '</option>').join('');
    const rows = P.filter(p => (!st || p.status === st)
      && (!cat || p.category === cat)
      && (!q || [p.name, p.sku, p.variant, p.category].join(' ').toLowerCase().includes(q))
      && (!fs || (fs === 'habis' && p._.stockState === 'habis') || (fs === 'menipis' && (p._.stockState === 'menipis' || p._.stockState === 'habis'))
              || (fs === 'nocost' && p._.cost === null) || (fs === 'slow' && p._.slow)));
    const act = P.filter(p => p.status !== 'arsip').length;
    $('#prodSum').textContent = P.length ? act + ' produk aktif, ' + (P.length - act) + ' arsip. Klik baris untuk melihat detail dan stok.' : 'Belum ada produk.';
    if (!P.length){ $('#pRows').innerHTML = '<tr><td colspan="7" class="empty"><b>Belum ada produk</b>Tambah satu dengan tombol di atas, atau gunakan <a href="#impor">Impor data</a> untuk banyak produk sekaligus.</td></tr>'; return; }
    if (!rows.length){ $('#pRows').innerHTML = '<tr><td colspan="7" class="empty"><b>Tidak ada yang cocok</b>Ubah pencarian atau filter.</td></tr>'; return; }
    $('#pRows').innerHTML = rows.map(p => {
      const x = p._;
      const img = p.photo_url ? '<img src="' + esc(p.photo_url) + '" alt="" loading="lazy">' : '<span class="noimg" aria-hidden="true">' + esc((p.name || '?').slice(0, 1)) + '</span>';
      const state = p.status === 'arsip' ? '<span class="pill off">Arsip</span>'
        : x.stockState === 'jasa' ? '<span class="pill blue">Sesuai pesanan</span>'
        : x.stockState === 'habis' ? '<span class="pill bad">Habis</span>'
        : x.stockState === 'menipis' ? '<span class="pill warn">Menipis</span>'
        : x.slow ? '<span class="pill warn">' + (x.slow === 'tidak_laku' ? 'Tidak laku' : 'Lambat') + '</span>'
        : '<span class="pill ok">Aman</span>';
      return '<tr tabindex="0" data-open="' + p.id + '">'
        + '<td><div class="pcell">' + img + '<div><b>' + esc(p.name) + '</b><span class="sub">' + esc([p.sku, p.variant, p.category].filter(Boolean).join(' · ') || '—') + '</span></div></div></td>'
        + '<td class="num">' + (x.price === null ? '<span class="miss">Belum diisi</span>' : rp(x.price)) + '<span class="sub">per ' + esc(p.unit || 'pcs') + '</span></td>'
        + '<td class="num">' + (x.cost === null ? '<span class="miss">Belum diisi</span>' : rp(x.cost)) + '</td>'
        + '<td class="num">' + (x.margin === null ? '—' : '<span class="' + (x.margin < 0 ? 'neg' : '') + '">' + Math.round(x.margin * 100) + '%</span>') + '</td>'
        + '<td class="num">' + (x.track ? qf(x.free) : '—') + '</td>'
        + '<td class="num">' + (x.track && x.reserved ? qf(x.reserved) : '—') + '</td>'
        + '<td>' + state + (p.published && p.status !== 'arsip' ? '<span class="sub">di katalog</span>' : '<span class="sub">tidak di katalog</span>') + '</td></tr>';
    }).join('');
  }

  /* ================= Panel detail produk ================= */
  const DRAWER = `
<dialog id="dProd" class="drawer" aria-labelledby="dTitle">
  <form id="fProd" method="dialog" novalidate>
    <header class="dhead"><div><h2 id="dTitle">Produk</h2><p id="dSub" class="muted small"></p></div>
      <button class="icon-btn" type="button" data-close aria-label="Tutup"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></header>
    <div class="dbody">
      <section class="blk">
        <h3>Tampil ke pelanggan</h3>
        <div class="photo"><div id="phPrev" class="phprev"></div>
          <div><label class="btn btn-ghost file">Pilih foto<input id="phFile" type="file" accept="image/*"></label>
          <button class="btn btn-soft" type="button" id="phDel" hidden>Hapus foto</button>
          <p class="muted small">JPG/PNG, maks 3 MB. Foto selalu terlihat publik.</p></div></div>
        <label class="field">Nama produk<input name="name" required maxlength="120"></label>
        <div class="g2"><label class="field">Kategori<input name="category" list="catList" maxlength="60"></label>
          <label class="field">Satuan<input name="unit" maxlength="20" placeholder="pcs, lembar, m²"></label></div>
        <datalist id="catList"></datalist>
        <div class="g2"><label class="field">Varian<input name="variant" maxlength="80" placeholder="mis. A3+ glossy"></label>
          <label class="field">Harga jual (Rp)<input name="price" class="money" inputmode="numeric" placeholder="Belum diisi"></label></div>
        <label class="field">Spesifikasi<textarea name="specs" rows="2" maxlength="600" placeholder="Ukuran, bahan, gramatur…"></textarea></label>
        <label class="field">Deskripsi<textarea name="description" rows="3" maxlength="1200"></textarea></label>
        <label class="field">Link Shopee (opsional)<input name="shopee_url" type="url" placeholder="https://shopee.co.id/…"></label>
        <label class="check"><input type="checkbox" name="published"> Tampilkan di katalog publik</label>
      </section>
      <section class="blk priv">
        <h3><span aria-hidden="true">🔒</span> Privat (hanya admin)</h3>
        <div class="g2"><label class="field">Kode / SKU<input name="sku" maxlength="40"></label>
          <label class="field">Pemasok (opsional)<input name="supplier" maxlength="80"></label></div>
        <div class="g2"><label class="field">Modal per unit (Rp)<input name="unit_cost" class="money" inputmode="numeric" placeholder="Belum diisi"></label>
          <label class="field">Biaya tambahan / unit (Rp)<input name="extra_cost" class="money" inputmode="numeric" placeholder="Opsional"></label></div>
        <label class="field">Keterangan biaya tambahan<input name="extra_cost_note" maxlength="120" placeholder="mis. kemasan, ongkir beli"></label>
        <div class="calc" id="calcBox"></div>
        <div class="g2"><label class="field">Batas stok minimum<input name="low_stock_at" inputmode="decimal" placeholder="0"></label>
          <label class="check tall"><input type="checkbox" name="track_stock"> Lacak stok (matikan untuk jasa cetak sesuai pesanan)</label></div>
        <label class="field">Catatan internal<textarea name="notes" rows="2" maxlength="600"></textarea></label>
      </section>
      <section class="blk" id="stockBlk">
        <h3>Stok</h3>
        <div class="snum"><div><small>Stok fisik</small><b id="sxStock">0</b></div><div><small>Dipesan</small><b id="sxRes">0</b></div><div><small>Tersedia</small><b id="sxFree">0</b></div></div>
        <div class="sacts" role="group" aria-label="Catat perubahan stok">
          <button class="btn btn-soft" type="button" data-mv="masuk">+ Stok masuk</button>
          <button class="btn btn-soft" type="button" data-mv="rusak">Rusak/hilang</button>
          <button class="btn btn-soft" type="button" data-mv="koreksi">Koreksi</button>
          <button class="btn btn-soft" type="button" data-mv="pesan">Dipesan</button>
          <button class="btn btn-soft" type="button" data-mv="lepas_pesan">Lepas pesanan</button>
        </div>
        <div id="mvForm" class="mvform" hidden>
          <p id="mvHint" class="small muted"></p>
          <div class="g3"><label class="field">Jumlah<input id="mvQty" inputmode="decimal"></label>
            <label class="field">Tanggal<input id="mvDate" type="date"></label>
            <label class="field" id="mvCostL">Harga beli/unit (Rp)<input id="mvCost" class="money" inputmode="numeric" placeholder="Opsional"></label></div>
          <label class="field">Alasan<input id="mvReason" maxlength="200"></label>
          <label class="check" id="mvUpdL" hidden><input type="checkbox" id="mvUpd"> Jadikan harga beli ini modal per unit</label>
          <div id="mvMsg" class="msg err" role="alert" hidden></div>
          <div class="acts-row"><button class="btn btn-ink" type="button" id="mvSave">Catat</button><button class="btn btn-ghost" type="button" id="mvCancel">Batal</button></div>
        </div>
        <h4>Riwayat produk ini</h4>
        <ul class="hist" id="pHist"><li class="none">Memuat…</li></ul>
      </section>
    </div>
    <footer class="dfoot">
      <div id="dMsg" class="msg err" role="alert" hidden></div>
      <div class="acts-row"><button class="btn btn-ink" type="submit" id="dSave">Simpan</button>
        <button class="btn btn-ghost" type="button" data-close>Tutup</button>
        <span class="grow"></span>
        <button class="btn btn-ghost" type="button" id="dArch">Arsipkan</button></div>
    </footer>
  </form>
</dialog>`;

  let cur = null, mvKind = null, photoFile = null, photoRemove = false, dirty = false;
  function F(n){ return $('#fProd').elements[n]; }
  function setMoney(el, v){ el.value = isNum(v) ? Number(v).toLocaleString('id-ID') : ''; }

  function openProduct(id){
    const d = $('#dProd');
    cur = id ? P.find(p => p.id === id) : null;
    const p = cur || {status:'aktif', unit:'pcs', published:false};
    const pv = (cur && cur.pv) || {track_stock:true, low_stock_at:0};
    $('#dTitle').textContent = cur ? p.name : 'Produk baru';
    $('#dSub').textContent = cur ? (p.status === 'arsip' ? 'Diarsipkan · ' : '') + 'Diubah ' + dtstr(p.updated_at) : 'Isi yang Anda ketahui. Kolom kosong tetap kosong.';
    ['name','category','unit','variant','specs','description','shopee_url'].forEach(k => F(k).value = p[k] || '');
    setMoney(F('price'), cur && p.price > 0 ? p.price : null);
    F('published').checked = !!p.published;
    ['sku'].forEach(k => F(k).value = p[k] || '');
    ['supplier','extra_cost_note','notes'].forEach(k => F(k).value = pv[k] || '');
    setMoney(F('unit_cost'), pv.unit_cost); setMoney(F('extra_cost'), pv.extra_cost);
    F('low_stock_at').value = isNum(pv.low_stock_at) ? qf(pv.low_stock_at) : '';
    F('track_stock').checked = pv.track_stock !== false;
    $('#catList').innerHTML = [...new Set(P.map(x => x.category).filter(Boolean))].map(c => '<option value="' + esc(c) + '">').join('');
    photoFile = null; photoRemove = false; renderPhoto(p.photo_url);
    $('#stockBlk').hidden = !cur;
    $('#dArch').hidden = !cur;
    $('#dArch').textContent = p.status === 'arsip' ? 'Pulihkan dari arsip' : 'Arsipkan';
    $('#dMsg').hidden = true; $('#mvForm').hidden = true;
    if (cur){ renderStockNums(); loadHist(); }
    calcPreview(); dirty = false;
    if (!d.open) d.showModal();
    F('name').focus();
  }
  function renderPhoto(url){
    $('#phPrev').innerHTML = url ? '<img src="' + esc(url) + '" alt="Foto produk">' : '<span>Belum ada foto</span>';
    $('#phDel').hidden = !url;
  }
  function renderStockNums(){
    const x = cur._;
    $('#sxStock').textContent = qf(x.stock); $('#sxRes').textContent = qf(x.reserved);
    $('#sxFree').textContent = qf(x.free); $('#sxFree').className = x.free <= 0 ? 'neg' : '';
  }
  function calcPreview(){
    const price = toInt(F('price').value), c = toInt(F('unit_cost').value), e = toInt(F('extra_cost').value) || 0;
    const box = $('#calcBox');
    if (c === null){ box.innerHTML = '<span class="muted">Isi modal per unit untuk melihat laba dan margin.</span>'; return; }
    const tot = c + e;
    let h = '<div><small>Modal total/unit</small><b>' + rp(tot) + '</b></div>';
    if (price !== null && price > 0){
      const l = price - tot;
      h += '<div><small>Laba/unit</small><b class="' + (l < 0 ? 'neg' : '') + '">' + rp(l) + '</b></div><div><small>Margin</small><b class="' + (l < 0 ? 'neg' : '') + '">' + Math.round(l / price * 100) + '%</b></div>';
    } else h += '<div><small>Laba/unit</small><b>—</b></div><div><small>Margin</small><b>—</b></div>';
    box.innerHTML = h;
  }

  async function saveProduct(ev){
    ev.preventDefault();
    const msg = $('#dMsg'); msg.hidden = true;
    const name = F('name').value.trim();
    if (!name){ msg.textContent = 'Nama produk wajib diisi.'; msg.hidden = false; F('name').focus(); return; }
    const price = toInt(F('price').value);
    if (F('published').checked && !(price > 0)){ msg.textContent = 'Isi harga jual sebelum menampilkan produk di katalog, atau hapus centang "Tampilkan di katalog".'; msg.hidden = false; F('price').focus(); return; }
    const low = toQty(F('low_stock_at').value);
    if (F('low_stock_at').value.trim() && (low === null || low < 0)){ msg.textContent = 'Batas stok minimum harus angka 0 atau lebih.'; msg.hidden = false; return; }
    const url = F('shopee_url').value.trim();
    if (url && !/^https:\/\//i.test(url)){ msg.textContent = 'Link Shopee harus diawali https://'; msg.hidden = false; return; }
    const btn = $('#dSave'); btn.disabled = true; btn.textContent = 'Menyimpan…';
    try {
      const pub = {
        name, sku: F('sku').value.trim() || null, category: F('category').value.trim() || null,
        unit: F('unit').value.trim() || 'pcs', variant: F('variant').value.trim() || null,
        specs: F('specs').value.trim() || null, description: F('description').value.trim() || null,
        shopee_url: url || null, price: price || 0, published: F('published').checked
      };
      let id = cur && cur.id;
      if (id){ const r = await sb.from('products').update(pub).eq('id', id); if (r.error) throw r.error; }
      else { const r = await sb.from('products').insert(pub).select('id').single(); if (r.error) throw r.error; id = r.data.id; }
      // Foto
      if (photoFile){
        const ext = (photoFile.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
        const path = id + '/' + Date.now() + '.' + ext;
        const up = await sb.storage.from('product-photos').upload(path, photoFile, {contentType: photoFile.type, upsert: false});
        if (up.error) throw new Error('Foto gagal diunggah: ' + up.error.message);
        const pu = sb.storage.from('product-photos').getPublicUrl(path).data.publicUrl;
        const r = await sb.from('products').update({photo_url: pu}).eq('id', id); if (r.error) throw r.error;
      } else if (photoRemove){
        const r = await sb.from('products').update({photo_url: null}).eq('id', id); if (r.error) throw r.error;
      }
      const priv = {
        product_id: id, unit_cost: toInt(F('unit_cost').value), extra_cost: toInt(F('extra_cost').value),
        extra_cost_note: F('extra_cost_note').value.trim() || null, supplier: F('supplier').value.trim() || null,
        low_stock_at: low ?? 0, track_stock: F('track_stock').checked, notes: F('notes').value.trim() || null
      };
      const r2 = await sb.from('product_private').upsert(priv, {onConflict: 'product_id'}); if (r2.error) throw r2.error;
      dirty = false;
      const wasNew = !cur;
      await loadAll();
      openProduct(id);
      toast(wasNew ? 'Produk ditambahkan' : 'Tersimpan');
    } catch (e){
      const m = String(e.message || e);
      msg.textContent = /products_sku_uniq|duplicate key/.test(m) ? 'SKU ini sudah dipakai produk lain.' : 'Belum tersimpan: ' + m;
      msg.hidden = false;
    } finally { btn.disabled = false; btn.textContent = 'Simpan'; }
  }

  async function toggleArchive(){
    if (!cur) return;
    const toArch = cur.status !== 'arsip';
    if (toArch && !confirm('Arsipkan "' + cur.name + '"? Produk hilang dari katalog dan daftar aktif. Riwayat stok tetap tersimpan dan bisa dipulihkan kapan saja.')) return;
    const r = await sb.from('products').update({status: toArch ? 'arsip' : 'aktif'}).eq('id', cur.id);
    if (r.error){ $('#dMsg').textContent = 'Belum berhasil: ' + r.error.message; $('#dMsg').hidden = false; return; }
    const id = cur.id; await loadAll(); openProduct(id); toast(toArch ? 'Diarsipkan' : 'Dipulihkan');
  }

  /* ---------- Mutasi stok dari panel produk ---------- */
  const MV_HINT = {
    masuk: 'Barang datang/dibeli. Menambah stok fisik.',
    rusak: 'Barang rusak, hilang, atau dipakai sendiri. Mengurangi stok fisik. Alasan wajib.',
    koreksi: 'Menyamakan dengan hitungan fisik. Isi selisihnya: positif menambah, negatif (mis. -2) mengurangi. Alasan wajib.',
    pesan: 'Menahan stok untuk pesanan yang belum diambil. Stok fisik tetap, "tersedia" berkurang.',
    lepas_pesan: 'Melepas stok yang ditahan (pesanan batal atau sudah diambil lewat nota).'
  };
  function openMv(kind){
    mvKind = kind;
    $('#mvHint').textContent = MV_HINT[kind];
    $('#mvQty').value = ''; $('#mvReason').value = ''; $('#mvCost').value = ''; $('#mvDate').value = isoDate(Date.now());
    $('#mvCostL').hidden = kind !== 'masuk'; $('#mvUpdL').hidden = true; $('#mvUpd').checked = false;
    $('#mvReason').placeholder = kind === 'masuk' ? 'mis. beli dari toko X' : kind === 'koreksi' ? 'mis. hitung ulang stok 21 Des' : '';
    $('#mvMsg').hidden = true; $('#mvForm').hidden = false; $('#mvQty').focus();
  }
  async function saveMv(allowNeg){
    const m = $('#mvMsg'); m.hidden = true;
    const q = toQty($('#mvQty').value);
    if (q === null || q === 0 || (mvKind !== 'koreksi' && q < 0)){ m.textContent = mvKind === 'koreksi' ? 'Isi selisih, mis. 3 atau -2.' : 'Isi jumlah lebih dari 0.'; m.hidden = false; return; }
    const reason = $('#mvReason').value.trim();
    if ((mvKind === 'rusak' || mvKind === 'koreksi') && !reason){ m.textContent = 'Alasan wajib diisi.'; m.hidden = false; $('#mvReason').focus(); return; }
    const cost = mvKind === 'masuk' ? toInt($('#mvCost').value) : null;
    const d = $('#mvDate').value;
    const when = d && d !== isoDate(Date.now()) ? new Date(d + 'T12:00:00').toISOString() : null;
    const btn = $('#mvSave'); btn.disabled = true;
    const r = await sb.rpc('add_stock_movement', {p_product: cur.id, p_kind: mvKind, p_qty: q, p_reason: reason || null,
      p_happened_at: when, p_unit_cost: cost, p_allow_negative: !!allowNeg});
    btn.disabled = false;
    if (r.error){
      if (/STOK_KURANG/.test(r.error.message)){
        if (confirm('Stok fisik akan menjadi minus. Tetap catat? (Biasanya berarti ada barang masuk yang belum dicatat.)')) return saveMv(true);
        return;
      }
      m.textContent = 'Belum tercatat: ' + r.error.message; m.hidden = false; return;
    }
    if (mvKind === 'masuk' && cost !== null && $('#mvUpd').checked){
      await sb.from('product_private').update({unit_cost: cost}).eq('product_id', cur.id);
    }
    const id = cur.id; await loadAll(); openProduct(id); toast('Tercatat di riwayat stok');
  }
  async function loadHist(){
    const r = await sb.from('stock_movements').select('*').eq('product_id', cur.id).order('happened_at', {ascending:false}).order('id', {ascending:false}).limit(50);
    const el = $('#pHist');
    if (r.error){ el.innerHTML = '<li class="none">Riwayat belum bisa dimuat.</li>'; return; }
    el.innerHTML = (r.data || []).length ? r.data.map(histItem).join('') : '<li class="none">Belum ada pergerakan stok.</li>';
  }
  function histItem(m){
    const neg = Number(m.qty) < 0;
    const res = m.kind === 'pesan' || m.kind === 'lepas_pesan';
    return '<li><div><b>' + esc(KIND[m.kind] || m.kind) + '</b><small>' + dtstr(m.happened_at)
      + (m.nota_no ? ' · nota ' + esc(m.nota_no) : '') + (m.reason ? ' · ' + esc(m.reason) : '') + (isNum(m.unit_cost) && m.kind === 'masuk' ? ' · beli ' + rp(m.unit_cost) + '/unit' : '') + '</small></div>'
      + '<span class="q ' + (neg ? 'neg' : 'pos') + '">' + (neg ? '' : '+') + qf(m.qty) + (res ? ' dipesan' : '') + '</span></li>';
  }

  /* ================= Riwayat stok (semua) ================= */
  let logRows = [];
  async function loadLog(){
    const from = $('#lFrom').value, to = $('#lTo').value, kind = $('#lKind').value;
    let q = sb.from('stock_movements').select('*').order('happened_at', {ascending:false}).order('id', {ascending:false}).limit(1000);
    if (from) q = q.gte('happened_at', new Date(from + 'T00:00:00').toISOString());
    if (to) q = q.lte('happened_at', new Date(to + 'T23:59:59').toISOString());
    if (kind) q = q.eq('kind', kind);
    const r = await q;
    if (r.error){ $('#lRows').innerHTML = '<tr><td colspan="6" class="empty"><b>Riwayat belum bisa dimuat</b>Muat ulang halaman sebentar lagi.</td></tr>'; return; }
    logRows = r.data || [];
    $('#lNote').textContent = logRows.length >= 1000 ? 'Menampilkan 1.000 entri terbaru. Persempit tanggal untuk melihat yang lebih lama.' : '';
    renderLog();
  }
  function logFiltered(){
    const q = $('#lq').value.trim().toLowerCase();
    const name = {}; P.forEach(p => name[p.id] = p.name + (p.variant ? ' (' + p.variant + ')' : ''));
    return logRows.map(m => Object.assign({}, m, {pname: name[m.product_id] || '(produk dihapus)'}))
      .filter(m => !q || [m.pname, m.reason, m.nota_no].join(' ').toLowerCase().includes(q));
  }
  function renderLog(){
    const rows = logFiltered();
    $('#lRows').innerHTML = rows.length ? rows.map(m => {
      const neg = Number(m.qty) < 0, res = m.kind === 'pesan' || m.kind === 'lepas_pesan';
      return '<tr><td class="nowrap">' + dtstr(m.happened_at) + '</td><td><button class="link" type="button" data-open="' + m.product_id + '">' + esc(m.pname) + '</button></td>'
        + '<td>' + esc(KIND[m.kind] || m.kind) + '</td><td class="num r ' + (neg ? 'neg' : 'pos') + '">' + (neg ? '' : '+') + qf(m.qty) + (res ? '<span class="sub">dipesan</span>' : '') + '</td>'
        + '<td class="num r">' + (isNum(m.stock_after) && !res ? qf(m.stock_after) : '—') + '</td>'
        + '<td>' + (m.nota_no ? '<span class="pill blue">Nota ' + esc(m.nota_no) + '</span> ' : '') + esc(m.reason || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="empty"><b>Belum ada entri</b>' + (logRows.length ? 'Ubah pencarian atau filter.' : 'Riwayat terisi saat Anda mencatat stok masuk, koreksi, atau nota.') + '</td></tr>';
  }
  function csvCell(v){ v = String(v ?? ''); return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function download(name, text){
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], {type:'text/csv;charset=utf-8'}));
    a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }
  function exportCsv(){
    const rows = logFiltered();
    const head = ['tanggal','produk','jenis','jumlah','stok_sesudah','alasan','no_nota','harga_beli','harga_jual'];
    const lines = [head.join(',')].concat(rows.map(m => [new Date(m.happened_at).toISOString(), m.pname, KIND[m.kind] || m.kind, m.qty, m.stock_after, m.reason, m.nota_no, m.unit_cost, m.unit_price].map(csvCell).join(',')));
    download('riwayat-stok-' + isoDate(Date.now()) + '.csv', lines.join('\n'));
  }

  /* ================= Impor ================= */
  const COLS = {
    sku:['sku','kode','kode_produk'], name:['nama','nama_produk','produk','name'], category:['kategori','category'],
    variant:['varian','variant'], specs:['spesifikasi','spek','specs'], unit:['satuan','unit'],
    description:['deskripsi','keterangan','description'], price:['harga_jual','harga','price'],
    unit_cost:['modal','harga_modal','modal_per_unit','harga_beli'], extra_cost:['biaya_tambahan','biaya_lain'],
    supplier:['pemasok','supplier'], stock:['stok_awal','stok','qty','jumlah'], low_stock_at:['stok_minimum','batas_minimum','min_stok']
  };
  const COL_LABEL = {sku:'SKU', name:'Nama', category:'Kategori', variant:'Varian', specs:'Spesifikasi', unit:'Satuan', description:'Deskripsi', price:'Harga jual', unit_cost:'Modal', extra_cost:'Biaya tambahan', supplier:'Pemasok', stock:'Stok awal', low_stock_at:'Stok minimum'};
  let impRows = [];
  function splitLine(line, sep){
    if (sep === '\t' || sep === '|') return line.split(sep).map(s => s.trim());
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++){
      const c = line[i];
      if (q){ if (c === '"' && line[i+1] === '"'){ cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true; else if (c === sep){ out.push(cur.trim()); cur = ''; } else cur += c;
    }
    out.push(cur.trim()); return out;
  }
  function parseImport(text){
    const lines = text.replace(/^\ufeff/, '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return {error: 'Perlu minimal 2 baris: nama kolom dan satu baris data.'};
    const h = lines[0];
    const sep = h.includes('\t') ? '\t' : h.includes('|') ? '|' : h.includes(';') ? ';' : ',';
    const heads = splitLine(h, sep).map(x => x.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, ''));
    const map = {};
    heads.forEach((x, i) => { for (const k in COLS) if (COLS[k].includes(x) && !(k in map)) map[k] = i; });
    if (!('name' in map) && !('sku' in map)) return {error: 'Kolom "nama" atau "sku" tidak ditemukan di baris pertama.'};
    const unknown = heads.filter((x, i) => !Object.values(map).includes(i) && x);
    const bySku = {}; P.forEach(p => { if (p.sku) bySku[p.sku.toLowerCase()] = p; });
    const seen = {};
    const rows = lines.slice(1).map((l, n) => {
      const c = splitLine(l, sep); const v = k => k in map ? (c[map[k]] ?? '').trim() : '';
      const r = {n: n + 2, d: {}, err: [], warn: []};
      for (const k in COLS) r.d[k] = v(k);
      ['price','unit_cost','extra_cost'].forEach(k => { if (r.d[k] !== ''){ const x = toInt(r.d[k]); if (x === null || x < 0) r.err.push(COL_LABEL[k] + ' bukan angka'); r.d[k] = x; } else r.d[k] = null; });
      ['stock','low_stock_at'].forEach(k => { if (r.d[k] !== ''){ const x = toQty(r.d[k]); if (x === null || x < 0) r.err.push(COL_LABEL[k] + ' bukan angka'); r.d[k] = x; } else r.d[k] = null; });
      const sk = (r.d.sku || '').toLowerCase();
      r.match = sk ? bySku[sk] : null;
      if (sk){ if (seen[sk]) r.err.push('SKU dobel di baris ' + seen[sk]); seen[sk] = r.n; }
      if (!r.match && !r.d.name) r.err.push('Nama kosong');
      if (r.match && r.d.stock !== null){ r.warn.push('Stok produk yang sudah ada tidak diubah lewat impor. Pakai Koreksi di panel produk.'); }
      r.action = r.err.length ? 'skip' : r.match ? 'update' : 'new';
      return r;
    });
    return {rows, map, unknown};
  }
  function renderImport(res){
    const out = $('#impOut');
    if (res.error){ out.innerHTML = '<div class="msg err">' + esc(res.error) + '</div>'; impRows = []; return; }
    impRows = res.rows;
    const cols = Object.keys(COLS).filter(k => k in res.map);
    const missing = Object.keys(COLS).filter(k => !(k in res.map));
    const nNew = impRows.filter(r => r.action === 'new').length, nUp = impRows.filter(r => r.action === 'update').length, nBad = impRows.filter(r => r.action === 'skip').length;
    const cell = (r, k) => { const v = r.d[k]; if (v === null || v === '') return r.action === 'update' ? '<span class="muted">tetap</span>' : '<span class="miss">belum diisi</span>';
      return ['price','unit_cost','extra_cost'].includes(k) ? rp(v) : ['stock','low_stock_at'].includes(k) ? qf(v) : esc(v); };
    out.innerHTML = '<div class="impsum"><span class="pill ok">' + nNew + ' baru</span><span class="pill blue">' + nUp + ' diperbarui (SKU cocok)</span>' + (nBad ? '<span class="pill bad">' + nBad + ' bermasalah, dilewati</span>' : '') + '</div>'
      + (missing.length ? '<p class="small muted">Tidak ada di data, dibiarkan kosong: ' + missing.map(k => COL_LABEL[k]).join(', ') + '.</p>' : '')
      + (res.unknown.length ? '<p class="small muted">Kolom tidak dikenali (diabaikan): ' + res.unknown.map(esc).join(', ') + '.</p>' : '')
      + '<div class="tbl"><table class="imptbl"><thead><tr><th>Baris</th><th>Tindakan</th>' + cols.map(k => '<th>' + COL_LABEL[k] + '</th>').join('') + '</tr></thead><tbody>'
      + impRows.map(r => '<tr class="' + r.action + '"><td>' + r.n + '</td><td class="act">' + (r.action === 'new' ? 'Baru' : r.action === 'update' ? 'Perbarui' : 'Lewati')
        + (r.err.length ? '<span class="sub neg">' + esc(r.err.join('; ')) + '</span>' : '') + (r.warn.length ? '<span class="sub warn">' + esc(r.warn.join('; ')) + '</span>' : '') + '</td>'
        + cols.map(k => '<td>' + cell(r, k) + '</td>').join('') + '</tr>').join('') + '</tbody></table></div>'
      + '<p class="small muted">Produk baru masuk sebagai <b>belum tampil di katalog</b>. Untuk produk yang SKU-nya cocok, hanya kolom yang terisi yang diperbarui; kolom kosong tidak menghapus data lama. Stok awal dicatat di riwayat sebagai "Stok awal".</p>'
      + '<div id="impMsg" class="msg err" role="alert" hidden></div>'
      + '<div class="acts-row"><button class="btn btn-ink" type="button" id="btnImp"' + (nNew + nUp ? '' : ' disabled') + '>Simpan ' + (nNew + nUp) + ' produk</button></div>';
    const b = $('#btnImp'); if (b) b.onclick = runImport;
  }
  async function runImport(){
    const todo = impRows.filter(r => r.action !== 'skip');
    if (!todo.length) return;
    if (!confirm('Simpan ' + todo.length + ' produk ke database?')) return;
    const b = $('#btnImp'); b.disabled = true;
    const fails = []; let ok = 0;
    for (const r of todo){
      b.textContent = 'Menyimpan ' + (ok + fails.length + 1) + ' dari ' + todo.length + '…';
      const d = r.d;
      try {
        let id;
        const pub = {};
        ['sku','name','category','variant','specs','unit','description'].forEach(k => { if (d[k]) pub[k] = d[k]; });
        if (d.price !== null) pub.price = d.price;
        if (r.action === 'new'){
          pub.published = false; if (!pub.unit) pub.unit = 'pcs';
          const x = await sb.from('products').insert(pub).select('id').single(); if (x.error) throw x.error; id = x.data.id;
          const priv = {product_id: id, unit_cost: d.unit_cost, extra_cost: d.extra_cost, supplier: d.supplier || null, low_stock_at: d.low_stock_at ?? 0, track_stock: true};
          const y = await sb.from('product_private').upsert(priv, {onConflict:'product_id'}); if (y.error) throw y.error;
          if (d.stock){ const z = await sb.rpc('add_stock_movement', {p_product: id, p_kind: 'stok_awal', p_qty: d.stock, p_reason: 'Impor data ' + isoDate(Date.now())}); if (z.error) throw z.error; }
        } else {
          id = r.match.id;
          if (Object.keys(pub).length){ const x = await sb.from('products').update(pub).eq('id', id); if (x.error) throw x.error; }
          const priv = {};
          if (d.unit_cost !== null) priv.unit_cost = d.unit_cost;
          if (d.extra_cost !== null) priv.extra_cost = d.extra_cost;
          if (d.supplier) priv.supplier = d.supplier;
          if (d.low_stock_at !== null) priv.low_stock_at = d.low_stock_at;
          if (Object.keys(priv).length){
            const y = r.match.pv ? await sb.from('product_private').update(priv).eq('product_id', id)
                                 : await sb.from('product_private').insert(Object.assign({product_id: id}, priv));
            if (y.error) throw y.error;
          }
        }
        ok++;
      } catch (e){ fails.push('Baris ' + r.n + ': ' + (e.message || e)); }
    }
    await loadAll();
    const m = $('#impMsg');
    if (fails.length){ m.innerHTML = esc(ok + ' tersimpan, ' + fails.length + ' gagal:') + '<br>' + fails.map(esc).join('<br>'); m.hidden = false; b.textContent = 'Selesai'; }
    else { $('#impOut').innerHTML = '<div class="msg ok">' + ok + ' produk tersimpan. Buka <a href="#produk">Produk &amp; stok</a> untuk memeriksa dan menampilkannya di katalog.</div>'; $('#impText').value = ''; toast('Impor selesai'); }
  }

  /* ================= Umum ================= */
  function toast(t){
    let el = $('#bpToast'); if (!el){ el = document.createElement('div'); el.id = 'bpToast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), 2400);
  }
  const SUBS = {ringkasan:'sHome', produk:'sProd', riwayat:'sLog', impor:'sImp'};
  function route(){
    const k = (location.hash.slice(1) || 'ringkasan'); const key = SUBS[k] ? k : 'ringkasan';
    Object.entries(SUBS).forEach(([h, id]) => $('#' + id).hidden = h !== key);
    $$('.subnav a').forEach(a => a.getAttribute('href') === '#' + key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    if (key === 'riwayat' && loaded) loadLog();
  }
  function renderAll(){ renderHome(); renderProd(); if (location.hash === '#riwayat') loadLog(); }

  function bind(){
    document.body.insertAdjacentHTML('beforeend', DRAWER);
    $('#lKind').innerHTML = '<option value="">Semua jenis</option>' + ['masuk','stok_awal','jual','batal_jual','retur','rusak','koreksi','pesan','lepas_pesan'].map(k => '<option value="' + k + '">' + KIND[k] + '</option>').join('');
    $('#impCols').textContent = Object.values(COLS).map(a => a[0]).join(', ');
    window.addEventListener('hashchange', route);
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]'); if (o){ e.preventDefault(); openProduct(o.dataset.open); return; }
      const f = e.target.closest('[data-filter]'); if (f){ $('#fStatus').value = 'aktif'; $('#fStock').value = f.dataset.filter; renderProd(); }
      const n = e.target.closest('[data-new]'); if (n){ setTimeout(() => openProduct(null), 0); }
    });
    $('#pRows').addEventListener('keydown', e => { const tr = e.target.closest('tr[data-open]'); if (tr && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); openProduct(tr.dataset.open); } });
    ['fq','fStatus','fCat','fStock'].forEach(id => $('#' + id).addEventListener('input', renderProd));
    $('#btnNew').onclick = () => openProduct(null);
    // Panel produk
    const d = $('#dProd');
    $('#fProd').addEventListener('submit', saveProduct);
    $('#fProd').addEventListener('input', e => { dirty = true; if (e.target.classList.contains('money')){ const p = e.target.selectionStart, len = e.target.value.length; e.target.value = fmtMoneyInput(e.target.value); try { const np = Math.max(0, p + e.target.value.length - len); e.target.setSelectionRange(np, np); } catch(_){} } calcPreview(); });
    const close = () => { if (dirty && !confirm('Perubahan belum disimpan. Tutup tanpa menyimpan?')) return; dirty = false; d.close(); };
    $$('[data-close]', d).forEach(b => b.onclick = close);
    d.addEventListener('cancel', e => { e.preventDefault(); close(); });
    d.addEventListener('click', e => { if (e.target === d) close(); });
    $('#dArch').onclick = toggleArchive;
    $('#phFile').onchange = e => { const f = e.target.files[0]; if (!f) return;
      if (f.size > 3 * 1024 * 1024){ alert('Foto lebih dari 3 MB. Perkecil dulu, lalu pilih lagi.'); e.target.value = ''; return; }
      photoFile = f; photoRemove = false; dirty = true; renderPhoto(URL.createObjectURL(f)); };
    $('#phDel').onclick = () => { photoFile = null; photoRemove = true; dirty = true; $('#phFile').value = ''; renderPhoto(null); };
    $$('[data-mv]', d).forEach(b => b.onclick = () => openMv(b.dataset.mv));
    $('#mvCancel').onclick = () => { $('#mvForm').hidden = true; };
    $('#mvSave').onclick = () => saveMv(false);
    $('#mvCost').addEventListener('input', () => { $('#mvUpdL').hidden = toInt($('#mvCost').value) === null; });
    // Riwayat
    ['lFrom','lTo','lKind'].forEach(id => $('#' + id).addEventListener('change', loadLog));
    $('#lq').addEventListener('input', renderLog);
    $('#btnCsv').onclick = exportCsv;
    // Impor
    $('#btnParse').onclick = () => renderImport(parseImport($('#impText').value));
    $('#impFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('#impText').value = await f.text(); renderImport(parseImport($('#impText').value)); };
    $('#btnTpl').onclick = () => download('templat-produk-beroprint.csv', 'sku,nama,kategori,varian,spesifikasi,satuan,deskripsi,harga_jual,modal,biaya_tambahan,pemasok,stok_awal,stok_minimum\n');
  }

  window.BPStok = {
    init(client){
      sb = client;
      if (!$('#dProd')) bind();
      route();
      loadAll();
    }
  };
})();
