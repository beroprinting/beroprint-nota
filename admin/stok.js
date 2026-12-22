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
    masuk:'Stok masuk', stok_awal:'Stok awal', retur:'Retur', rusak:'Rusak/hilang', pakai:'Dipakai produksi', koreksi:'Koreksi',
    jual:'Terjual (nota)', batal_jual:'Batal jual', pesan:'Dipesan', lepas_pesan:'Lepas pesanan',
    beli:'Pembelian', sesuaikan:'Penyesuaian'
  };

  // Angka "Rp 12.500" / "12.500" / "12500" → 12500 ; kosong → null
  const toInt = v => { const d = String(v ?? '').replace(/[^\d-]/g, ''); return d === '' || d === '-' ? null : parseInt(d, 10); };
  // Jumlah desimal Indonesia "2,5" → 2.5 ; kosong → null
  const toQty = v => { let s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return null;
    if (/,/.test(s)) s = s.replace(/\./g, '').replace(',', '.'); const n = Number(s); return isNaN(n) ? null : n; };
  // Modal per satuan dasar boleh pecahan: "97,5" → 97.5 ; titik hanya pemisah ribuan
  const toDec = v => { const m = String(v ?? '').replace(/[^\d,]/g, '').match(/^(\d*)(?:,(\d{0,2}))?/); return !m || (!m[1] && !m[2]) ? null : Number((m[1] || '0') + '.' + (m[2] || '0')); };
  const fmtDecInput = v => { const m = String(v ?? '').replace(/[^\d,]/g, '').match(/^(\d*)(,\d{0,2})?/); return (m[1] ? Number(m[1]).toLocaleString('id-ID') : m[2] ? '0' : '') + (m[2] || ''); };
  const dec = v => isNum(v) ? Number(v).toLocaleString('id-ID', {maximumFractionDigits: 2}) : '';
  const rpd = n => (n < 0 ? '−' : '') + 'Rp ' + dec(Math.abs(Number(n) || 0));
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const fmtMoneyInput = v => { const d = String(v ?? '').replace(/\D/g, ''); return d ? Number(d).toLocaleString('id-ID') : ''; };
  const dstr = t => t ? new Date(t).toLocaleDateString('id-ID', {day:'numeric', month:'short', year:'numeric'}) : '';
  const dtstr = t => t ? new Date(t).toLocaleString('id-ID', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit'}) : '';
  const isoDate = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth()+1).padStart(2,'0') + '-' + String(x.getDate()).padStart(2,'0'); };

  const JENIS = {dagang:'Barang dagangan', bahan:'Bahan baku', jadi:'Produk jadi', jasa:'Jasa cetak', custom:'Produk custom'};
  const UNIT = {percetakan:'Percetakan', atk:'ATK', custom:'Custom & merchandise'};
  const OPSI = {ukuran:'Ukuran', bahan:'Bahan', finishing:'Finishing', warna:'Warna', variasi:'Variasi'};
  // Isian mana yang tampil untuk tiap jenis produk
  const JENIS_OPSI = {jasa:['ukuran','bahan','finishing'], custom:['variasi','ukuran','warna','bahan'], dagang:[], bahan:[], jadi:[]};
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }));

  let sb, sesi, P = [], K = [], SUP = [], U = [], sales90 = {}, realized = null, loaded = false;

  // Supabase mengirim paling banyak 1.000 baris sekali minta; ambil halaman demi halaman.
  // `make` harus mengembalikan query baru yang urutannya tetap.
  const PAGE = 1000;
  async function fetchAll(make){
    const data = [];
    for (let from = 0; ; from += PAGE){
      const r = await make().range(from, from + PAGE - 1);
      if (r.error) return {data: null, error: r.error};
      data.push(...r.data);
      if (r.data.length < PAGE) return {data, error: null};
    }
  }

  /* ================= Perhitungan (murni) ================= */
  function unitCostTotal(pv){ return pv && isNum(pv.unit_cost) ? Number(pv.unit_cost) + (Number(pv.extra_cost) || 0) : null; }
  /* ---------- Satuan ----------
     Stok dan modal selalu dalam satuan dasar (p.unit). p.units = satuan lain + isinya. */
  const baseUnit = p => (p && p.unit) || 'pcs';
  // mode: 'sell' | 'buy' | null (semua)
  function unitsOf(p, mode){
    return [{unit: baseUnit(p), factor: 1, price: p._ ? p._.price : null, buy_price: null, base: true}]
      .concat(p.sell_by === 'm2' ? [] : (p.units || []).filter(u => !mode || (mode === 'sell' ? u.can_sell : u.can_buy)).map(u => ({unit: u.unit, factor: Number(u.factor), price: u.price, buy_price: u.buy_price})));
  }
  // Modal per satuan lain. Sisa pembulatan sen per satuan dasar tidak ikut dikalikan (2.916,67 × 12 = 35.000)
  function costFor(base, f){ if (!isNum(base)) return null; const v = base * f, r = Math.round(v); return Math.abs(v - r) <= f * 0.005 ? r : Math.round(v * 100) / 100; }
  // 76 → "6 Lusin + 4 Pcs"
  function pecah(p, n){ const b = unitsOf(p).filter(u => u.factor > 1).sort((x, y) => y.factor - x.factor)[0]; if (!b || n < b.factor) return ''; const k = Math.floor(n / b.factor), s = Math.round((n - k * b.factor) * 1000) / 1000; return qf(k) + ' ' + b.unit + (s ? ' + ' + qf(s) + ' ' + baseUnit(p) : ''); }
  // Pilihan satuan: yang cocok dengan jenis produk ditaruh di atas
  function unitOptions(sel, kind, skip){
    const g = {dagang:'atk', bahan:'bahan', jasa:'bahan', custom:'custom', jadi:'custom'}[kind] || 'atk', no = (skip || []).map(x => String(x || '').trim().toLowerCase());
    const l = U.filter(u => (u.active || same(u.name, sel)) && (same(u.name, sel) || !no.includes(u.name.toLowerCase())));
    const o = u => '<option value="' + esc(u.name) + '"' + (same(u.name, sel) ? ' selected' : '') + '>' + esc(u.name) + '</option>';
    const a = l.filter(u => (u.biz || []).includes(g)), b = l.filter(u => !(u.biz || []).includes(g));
    return (sel && !l.some(u => same(u.name, sel)) ? '<option value="' + esc(sel) + '" selected>' + esc(sel) + '</option>' : '') + (sel ? '' : '<option value="">Pilih satuan</option>')
      + '<optgroup label="Disarankan">' + a.map(o).join('') + '</optgroup>' + (b.length ? '<optgroup label="Lainnya">' + b.map(o).join('') + '</optgroup>' : '');
  }
  function enrich(p){
    const pv = p.pv || {};
    const track = pv.track_stock !== false;
    const stock = Number(pv.stock_qty) || 0, reserved = Number(pv.reserved_qty) || 0;
    const free = stock - reserved, min = Number(pv.low_stock_at) || 0;
    const cost = unitCostTotal(pv);
    const price = Number(p.price) > 0 ? Number(p.price) : null; // 0 = harga jual belum diisi
    const disc = price !== null && Number(p.discount_price) > 0 && p.discount_price < price && (!p.discount_until || p.discount_until >= isoDate(Date.now())) ? Number(p.discount_price) : null; // diskon yang sedang berlaku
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
    if (track && p.kind !== 'bahan' && p.status !== 'arsip' && stock > 0){ // bahan baku memang tidak dijual lewat nota
      if (sinceSale >= SLOW_NO_SALE_DAYS) slow = 'tidak_laku';
      else if (sold > 0){
        cover = stock / (sold / SLOW_WINDOW);
        if (cover > SLOW_COVER_DAYS && ageDays >= 30) slow = 'lambat';
      }
    }
    return Object.assign(p, {_: {track, stock, reserved, free, min, cost, price, disc, margin, sold, sinceSale, stockState, slow, cover, lastSale}});
  }
  function totals(list){
    const t = {inv:0, sell:0, est:0, nCost:0, nTracked:0, nNoCost:0, nNoPrice:0, nJual:0};
    list.forEach(p => {
      const x = p._; if (p.status === 'arsip' || !x.track) return;
      t.nTracked++;
      const st = Math.max(0, x.stock);
      const jual = p.kind !== 'bahan'; // bahan baku dihitung modalnya saja
      if (jual){ t.nJual++; if (x.price === null) t.nNoPrice++; else t.sell += st * x.price; }
      if (x.cost === null){ t.nNoCost++; return; }
      t.nCost++; t.inv += st * x.cost;
      if (jual && x.price !== null) t.est += st * (x.price - x.cost);
    });
    return t;
  }
  window.BPStokCalc = {enrich, totals, toInt, toQty}; // untuk pengujian

  /* ================= Data ================= */
  async function loadAll(){
    const err = $('#dbErr'); err.hidden = true;
    const since90 = new Date(Date.now() - SLOW_WINDOW * DAY).toISOString();
    const since30 = isoDate(Date.now() - 30 * DAY);
    const [pr, pv, mv, kt, sp, un, pu, tr] = await Promise.all([
      fetchAll(() => sb.from('products').select('*').order('sort_order').order('name').order('id')),
      fetchAll(() => sb.from('product_private').select('*').order('product_id')),
      fetchAll(() => sb.from('stock_movements').select('product_id,kind,qty').in('kind', ['jual','batal_jual']).gte('happened_at', since90).order('id')),
      fetchAll(() => sb.from('categories').select('*').order('sort_order').order('name').order('id')),
      fetchAll(() => sb.from('suppliers').select('*').order('name').order('id')),
      fetchAll(() => sb.from('units').select('*').order('sort_order').order('name').order('id')),
      fetchAll(() => sb.from('product_units').select('*').order('sort_order').order('id')),
      window.BPPesanan.load()
    ]);
    const bad = [pr, pv, mv, kt, sp, un, pu, tr].find(r => r.error);
    if (bad){
      const m = String(bad.error.message || '');
      err.textContent = /column|relation|schema cache|does not exist/i.test(m)
        ? 'Struktur database belum lengkap (migrasi 002, 003, atau 004 belum dijalankan). Sebagian data belum tersedia.'
        : 'Data belum bisa dimuat. Periksa koneksi, lalu muat ulang halaman.';
      err.hidden = false;
    }
    K = kt.data || []; SUP = sp.data || []; U = un.data || [];
    const pun = {}; (pu.data || []).forEach(r => (pun[r.product_id] = pun[r.product_id] || []).push(r));
    const priv = {}; (pv.data || []).forEach(r => priv[r.product_id] = r);
    sales90 = {}; (mv.data || []).forEach(r => { sales90[r.product_id] = (sales90[r.product_id] || 0) - Number(r.qty); });
    P = (pr.data || []).map(p => enrich(Object.assign(p, {pv: priv[p.id] || null, units: pun[p.id] || []})));
    realized = null;
    if (!tr.error) try { const d = await window.BPLaporan.penjualan(sb, since30, '2999-12-31'), k = d.rows.filter(r => r.cost !== null);
      realized = {revenue: d.rows.reduce((a, r) => a + r.net, 0), profit: k.reduce((a, r) => a + r.net - r.cost, 0), nNoCost: d.rows.length - k.length, nNota: d.trx.length}; window.BPKeuangan.home(d); } catch (_){}
    loaded = true;
    renderAll();
  }

  /* ================= Ringkasan ================= */
  function renderHome(){
    const h = new Date().getHours();
    const part = h < 11 ? 'pagi' : h < 15 ? 'siang' : h < 19 ? 'sore' : 'malam';
    $('#greet').textContent = 'Selamat ' + part + ', ' + (nama || 'Admin');
    $('#today').textContent = new Date().toLocaleDateString('id-ID', {weekday:'long', day:'numeric', month:'long', year:'numeric'}) + '. Pantau produk, stok, dan laba.';
    const act = P.filter(p => p.status !== 'arsip');
    const t = totals(act);
    const part2 = t.nNoCost ? t.nCost + ' dari ' + t.nTracked + ' produk berstok dihitung; ' + t.nNoCost + ' belum ada modal.' : t.nTracked ? 'Dari ' + t.nTracked + ' produk berstok.' : 'Belum ada produk berstok.';
    $('#kInv').textContent = t.nCost ? rp(t.inv) : '–'; $('#kInvS').textContent = part2;
    $('#kSell').textContent = t.nJual ? rp(t.sell) : '–'; $('#kSellS').textContent = !t.nJual ? 'Belum ada produk berstok.' : t.nNoPrice ? 'Harga katalog × stok fisik; ' + t.nNoPrice + ' produk belum ada harga jual.' : 'Harga katalog × stok fisik.';
    $('#kEst').textContent = t.nCost ? rp(t.est) : '–';
    $('#kEstS').textContent = t.nCost ? 'Perkiraan, belum dikurangi diskon dan biaya lain.' : 'Isi modal produk untuk melihat estimasi.';
    if (!realized){ $('#kReal').textContent = '–'; $('#kRealS').textContent = 'Belum tersedia.'; }
    else if (!realized.nNota){ $('#kReal').textContent = rp(0); $('#kRealS').textContent = 'Belum ada penjualan selesai.'; }
    else { $('#kReal').textContent = rp(realized.profit);
      $('#kRealS').textContent = realized.nNota + ' transaksi · omzet ' + rp(realized.revenue) + (realized.nNoCost ? ' · ' + realized.nNoCost + ' barang tanpa modal tidak dihitung' : ''); }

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
    const jual = act.filter(p => p.kind !== 'bahan'); // bahan baku tidak butuh foto, harga jual, atau katalog
    const noPhoto = jual.filter(p => !p.photo_url).length;
    const noCat = act.filter(p => !p.category_id).length;
    const noSku = act.filter(p => !p.sku).length;
    const noPrice = jual.filter(p => p._.price === null).length;
    const hidden = jual.filter(p => !p.published).length;
    const it = (n, label, filter) => '<li><' + (filter ? 'a href="#produk" data-filter="' + filter + '"' : 'span') + ' class="drow"><span>' + label + '</span><b>' + n + '</b></' + (filter ? 'a' : 'span') + '></li>';
    $('#lData').innerHTML = act.length
      ? it(act.length, 'Produk aktif') + it(hidden, 'Belum tampil di katalog') + it(noPrice, 'Belum ada harga jual') + it(noCost, 'Belum ada modal', 'nocost') + it(noPhoto, 'Belum ada foto') + it(noSku, 'Belum ada SKU') + it(noCat, 'Belum ada kategori')
      : '<li class="none">Belum ada produk. Tambah satu, atau gunakan <a href="#impor">Impor data</a>.</li>';
  }

  // Stok barang dagangan, bahan baku, dan produk jadi dihitung terpisah
  function renderJenis(){
    $('#jenisRows').innerHTML = ['dagang','bahan','jadi'].map(k => {
      const l = P.filter(p => p.status !== 'arsip' && p.kind === k && p._.track);
      const t = totals(l), low = l.filter(p => p._.stockState === 'habis' || p._.stockState === 'menipis').length;
      return '<button type="button" class="jcard" data-jenis="' + k + '"><span>' + JENIS[k] + '</span><b>' + (t.nCost ? rp(t.inv) : l.length ? 'Modal belum diisi' : '–') + '</b><small>'
        + (l.length ? l.length + ' produk' + (low ? ' · <em>' + low + ' perlu restok</em>' : ' · stok aman') + (t.nNoCost && t.nCost ? ' · ' + t.nNoCost + ' tanpa modal' : '') : 'Belum ada produk') + '</small></button>';
    }).join('');
  }

  /* ================= Daftar produk ================= */
  // Pilihan kategori dikelompokkan per unit bisnis
  function catOptions(sel, first, all){
    const list = K.filter(c => all || c.active || c.id === sel);
    return first + Object.keys(UNIT).map(u => { const l = list.filter(c => c.unit_biz === u);
      return l.length || all ? '<optgroup label="' + UNIT[u] + '">' + (all ? '<option value="u:' + u + '"' + (sel === 'u:' + u ? ' selected' : '') + '>Semua ' + UNIT[u] + '</option>' : '')
        + l.map(c => '<option value="' + c.id + '"' + (c.id === sel ? ' selected' : '') + '>' + esc(c.name) + (c.active ? '' : ' (nonaktif)') + '</option>').join('') + '</optgroup>' : ''; }).join('');
  }
  const catOf = p => K.find(c => c.id === p.category_id);
  function renderProd(){
    const q = $('#fq').value.trim().toLowerCase();
    const st = $('#fStatus').value, cat = $('#fCat').value, fs = $('#fStock').value;
    $('#fCat').innerHTML = catOptions(cat, '<option value="">Semua kategori</option><option value="none"' + (cat === 'none' ? ' selected' : '') + '>Belum ada kategori</option>', true);
    const jn = $('#fKind').value;
    const rows = P.filter(p => (!st || p.status === st)
      && (!jn || p.kind === jn)
      && (!cat || (cat === 'none' ? !p.category_id : cat.startsWith('u:') ? (catOf(p) || {}).unit_biz === cat.slice(2) : p.category_id === cat))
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
        + '<td><div class="pcell">' + img + '<div><b>' + esc(p.name) + '</b><span class="sub">' + esc([JENIS[p.kind], p.category, p.variant, p.sku].filter(Boolean).join(' · ')) + '</span></div></div></td>'
        + '<td class="num">' + (p.kind === 'bahan' ? 'Tidak dijual' : x.price === null ? '<span class="miss">Belum diisi</span>' : rp(x.price)) + '<span class="sub">per ' + esc(baseUnit(p)) + '</span>' + (p.kind === 'bahan' ? '' : unitsOf(p, 'sell').slice(1, 4).filter(u => u.price !== null).map(u => '<span class="sub">' + rp(u.price) + ' per ' + esc(u.unit) + '</span>').join('')) + '</td>'
        + '<td class="num">' + (x.cost === null ? '<span class="miss">Belum diisi</span>' : rpd(x.cost)) + '</td>'
        + '<td class="num">' + (x.margin === null ? '—' : '<span class="' + (x.margin < 0 ? 'neg' : '') + '">' + Math.round(x.margin * 100) + '%</span>') + '</td>'
        + '<td class="num">' + (x.track ? qf(x.free) + '<span class="sub">' + esc(baseUnit(p)) + (pecah(p, x.free) ? ' (' + esc(pecah(p, x.free)) + ')' : '') + '</span>' : '—') + '</td>'
        + '<td class="num">' + (x.track && x.reserved ? qf(x.reserved) : '—') + '</td>'
        + '<td>' + state + (p.published && p.status !== 'arsip' ? '<span class="sub">di katalog</span>' : p.kind === 'bahan' ? '' : '<span class="sub">tidak di katalog</span>') + '</td></tr>';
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
        <h3>Jenis produk</h3>
        <div class="kinds" role="radiogroup" aria-label="Jenis produk">${Object.entries({dagang:'ATK dan barang jual ulang', jasa:'Banner, stiker, jilid, desain', custom:'Mug, kaos, celengan, souvenir', jadi:'Sudah dicetak, siap dijual', bahan:'Dipakai produksi, tidak dijual'}).map(([k, t]) => '<label><input type="radio" name="kind" value="' + k + '"><span><b>' + JENIS[k] + '</b><small>' + t + '</small></span></label>').join('')}</div>
      </section>
      <section class="blk">
        <h3 id="pubTitle">Tampil ke pelanggan</h3>
        <div class="photo"><div id="phPrev" class="phprev"></div>
          <div><label class="btn btn-ghost file">Pilih foto<input id="phFile" type="file" accept="image/*"></label>
          <button class="btn btn-soft" type="button" id="phDel" hidden>Hapus foto</button>
          <p class="muted small">JPG/PNG, maks 3 MB. Foto selalu terlihat publik.</p></div></div>
        <label class="field">Nama produk<input name="name" required maxlength="120"></label>
        <div class="g2"><label class="field">Kategori<select name="category_id"></select></label>
          <label class="field">Satuan dasar<select name="unit"></select></label></div>
        <div class="g2"><label class="field">Varian<input name="variant" maxlength="80" placeholder="mis. A3+ glossy"></label>
          <label class="field" data-jual><span id="priceL">Harga jual (Rp)</span><input name="price" class="money" inputmode="numeric" placeholder="Belum diisi"></label></div>
        <label class="field">Spesifikasi<textarea name="specs" rows="2" maxlength="600" placeholder="Ukuran, bahan, gramatur…"></textarea></label>
        <label class="field">Deskripsi<textarea name="description" rows="3" maxlength="1200"></textarea></label>
        <label class="field" data-jual>Link Shopee (opsional)<input name="shopee_url" type="url" placeholder="https://shopee.co.id/…"></label>
        <label class="check" data-jual><input type="checkbox" name="published"> Tampilkan di katalog publik</label>
      </section>
      <section class="blk" id="unitBlk">
        <h3>Satuan lain dan harganya</h3>
        <p class="muted small" style="margin:0">Untuk membeli atau menjual per box, lusin, rim, dan lainnya. Stok tetap dihitung per <b data-base></b>. Isi kemasan berlaku untuk produk ini saja, dan mengubahnya tidak mengubah transaksi lama.</p>
        <div id="unRows" class="lines"></div>
        <button class="btn btn-soft" type="button" id="unAdd">Tambah satuan</button>
      </section>
      <section class="blk" id="optBlk">
        <h3>Pilihan pesanan</h3>
        <p class="muted small" style="margin:0">Daftar pilihan untuk mengisi pesanan nanti. Pisahkan dengan koma. Bukan tempat catatan rahasia.</p>
        <label class="field" data-kind="jasa">Cara menghitung harga<select name="sell_by"><option value="unit">Per satuan (lembar, pcs, box)</option><option value="m2">Per m² (panjang × lebar)</option></select></label>
        ${Object.entries({ukuran:'mis. A3+, 9 × 5,5 cm', bahan:'mis. Vinyl, HVS 80 gr', finishing:'mis. Laminasi doff, Mata ayam', warna:'mis. Putih, Hitam', variasi:'mis. Gagang warna, Magic'}).map(([k, t]) => '<label class="field" data-opsi="' + k + '">' + OPSI[k] + '<input name="opt_' + k + '" maxlength="400" placeholder="' + t + '"></label>').join('')}
        <div class="g2"><label class="field">Harga desain (Rp)<input name="design_fee" class="money" inputmode="numeric" placeholder="Belum diisi"></label>
          <label class="field">Estimasi pengerjaan<input name="lead_time" maxlength="60" placeholder="mis. 2-3 hari kerja"></label></div>
      </section>
      <section class="blk priv">
        <h3><span aria-hidden="true">🔒</span> Privat (hanya admin)</h3>
        <div class="g2"><label class="field">Kode / SKU<input name="sku" maxlength="40"></label>
          <label class="field">Supplier (opsional)<input name="supplier" list="supList" maxlength="80" placeholder="Pilih atau ketik nama baru"></label></div>
        <datalist id="supList"></datalist>
        <div class="g2"><label class="field"><span id="costL">Modal per unit (Rp)</span><input name="unit_cost" class="money dec" inputmode="decimal" placeholder="Belum diisi"></label>
          <label class="field"><span id="extraL">Biaya tambahan / unit (Rp)</span><input name="extra_cost" class="money dec" inputmode="decimal" placeholder="Opsional"></label></div>
        <label class="field">Keterangan biaya tambahan<input name="extra_cost_note" maxlength="120" placeholder="mis. kemasan, ongkir beli"></label>
        <div class="calc" id="calcBox"></div>
        <div class="g2"><label class="field"><span>Batas stok minimum (<span data-base></span>)</span><input name="low_stock_at" inputmode="decimal" placeholder="0"></label>
          <label class="check tall"><input type="checkbox" name="track_stock"> Lacak stok (matikan untuk jasa cetak sesuai pesanan)</label></div>
        <label class="field">Catatan internal<textarea name="notes" rows="2" maxlength="600"></textarea></label>
      </section>
      <section class="blk" id="stockBlk">
        <h3>Stok</h3>
        <div class="snum"><div><small>Stok fisik</small><b id="sxStock">0</b></div><div><small>Dipesan</small><b id="sxRes">0</b></div><div><small>Tersedia</small><b id="sxFree">0</b></div></div>
        <p class="small muted" id="sxPecah" style="margin:0"></p>
        <div class="sacts" role="group" aria-label="Catat perubahan stok">
          <button class="btn btn-soft" type="button" data-mv="masuk">+ Stok masuk</button>
          <button class="btn btn-soft" type="button" data-mv="pakai">Dipakai produksi</button>
          <button class="btn btn-soft" type="button" data-mv="rusak">Rusak/hilang</button>
          <button class="btn btn-soft" type="button" data-mv="koreksi">Koreksi</button>
          <button class="btn btn-soft" type="button" data-mv="pesan">Dipesan</button>
          <button class="btn btn-soft" type="button" data-mv="lepas_pesan">Lepas pesanan</button>
        </div>
        <div id="mvForm" class="mvform" hidden>
          <p id="mvHint" class="small muted"></p>
          <div class="g3"><label class="field">Jumlah<input id="mvQty" inputmode="decimal"></label>
            <label class="field" id="mvUnitL">Satuan<select id="mvUnit"></select></label>
            <label class="field">Tanggal<input id="mvDate" type="date"></label>
            <label class="field" id="mvCostL"><span id="mvCostT">Harga beli/unit (Rp)</span><input id="mvCost" class="money" inputmode="numeric" placeholder="Opsional"></label></div>
          <p id="mvConv" class="small" aria-live="polite" style="margin:0"></p>
          <label class="field">Alasan<input id="mvReason" maxlength="200"></label>
          <label class="check" id="mvUpdL" hidden><input type="checkbox" id="mvUpd"> Jadikan harga beli ini modal produk</label>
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
        <button class="btn btn-ghost" type="button" id="dDel" hidden>Hapus</button>
        <button class="btn btn-ghost" type="button" id="dArch">Arsipkan</button></div>
    </footer>
  </form>
</dialog>`;

  let cur = null, newId = null, mvKey = null, mvKind = null, photoFile = null, photoRemove = false, dirty = false;
  function F(n){ return $('#fProd').elements[n]; }
  function setMoney(el, v){ el.value = dec(v); }

  const kindNow = () => F('kind').value || 'dagang';
  const optList = v => [...new Set(String(v || '').split(',').map(x => x.trim()).filter(Boolean))].slice(0, 40);
  // Tampilkan hanya isian yang relevan untuk jenis produk
  function applyKind(){
    const k = kindNow(), f = $('#fProd');
    $$('[data-jual]', f).forEach(e => e.hidden = k === 'bahan');
    $('#pubTitle').textContent = k === 'bahan' ? 'Data bahan baku' : 'Tampil ke pelanggan';
    $('#optBlk').hidden = !JENIS_OPSI[k].length;
    $$('[data-opsi]', f).forEach(e => e.hidden = !JENIS_OPSI[k].includes(e.dataset.opsi));
    $$('[data-kind]', f).forEach(e => e.hidden = e.dataset.kind !== k);
    const m2 = k === 'jasa' && F('sell_by').value === 'm2', prod = k === 'jasa' || k === 'custom';
    $('#priceL').textContent = m2 ? 'Harga jual per m² (Rp)' : 'Harga jual (Rp)';
    const b = F('unit').value || 'pcs';
    if (!m2) $('#priceL').textContent = 'Harga jual per ' + b + ' (Rp)';
    $('#costL').textContent = (prod ? 'Biaya produksi ' : 'Modal ') + 'per ' + (m2 ? 'm²' : b) + ' (Rp)';
    $('#extraL').textContent = 'Biaya tambahan per ' + (m2 ? 'm²' : b) + ' (Rp)';
    $('#unitBlk').hidden = m2; $$('[data-base]', f).forEach(e => e.textContent = b);
  }
  /* ---------- Satuan lain milik produk ---------- */
  let UN = [], unDirty = false;
  function drawUnits(){
    const k = kindNow(), bahan = k === 'bahan', fld = (n, l, v, x) => '<label class="field"><span>' + l + '</span><input data-u="' + n + '" value="' + esc(v) + '" ' + x + '></label>';
    $('#unRows').innerHTML = UN.map((u, i) => '<div class="line" data-k="' + i + '"><div class="lh"><label class="field">Satuan<select data-u="unit">' + unitOptions(u.unit, k, [F('unit').value].concat(UN.filter(x => x !== u).map(x => x.unit))) + '</select></label>'
      + '<button class="icon-btn" type="button" data-unrm aria-label="Hapus satuan ' + esc(u.unit) + '"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>'
      + fld('factor', 'Isi: 1 ' + esc(u.unit || 'satuan') + ' = berapa ' + esc(F('unit').value) + '?', u.factor, 'inputmode="decimal" placeholder="mis. 12"')
      + '<div class="g2">' + fld('buy_price', 'Harga beli per ' + esc(u.unit || 'satuan') + ' (Rp)', u.buy_price, 'class="money" inputmode="numeric" placeholder="Opsional"')
      + (bahan ? '' : fld('price', 'Harga jual per ' + esc(u.unit || 'satuan') + ' (Rp)', u.price, 'class="money" inputmode="numeric" placeholder="Belum diatur"')) + '</div>'
      + '<div class="ceks"><label class="check"><input type="checkbox" data-u="can_buy"' + (u.can_buy ? ' checked' : '') + '> Dipakai saat membeli</label>' + (bahan ? '' : '<label class="check"><input type="checkbox" data-u="can_sell"' + (u.can_sell ? ' checked' : '') + '> Dipakai saat menjual</label>') + '</div>'
      + '<div class="uinf"><span class="small muted" data-inf></span><button type="button" class="btn btn-ghost sm" data-uncost hidden>Pakai sebagai modal</button></div></div>').join('');
    unitInfo();
  }
  function unitInfo(){
    const c = toDec(F('unit_cost').value), e = toDec(F('extra_cost').value) || 0, b = F('unit').value;
    $$('#unRows .line').forEach((el, i) => { const u = UN[i], f = toQty(u.factor), buy = toInt(u.buy_price), pr = toInt(u.price), t = [];
      const bc = f > 0 && buy !== null ? Math.round(buy / f * 100) / 100 : null;
      if (bc !== null) t.push('Modal dari harga beli: ' + rpd(bc) + ' per ' + b);
      if (f > 0 && pr > 0 && c !== null){ const m = costFor(c + e, f); t.push('Laba ' + rp(pr - m) + ' per ' + (u.unit || 'satuan') + ', margin ' + Math.round((pr - m) / pr * 100) + '%'); }
      $('[data-inf]', el).textContent = t.join('. '); $('[data-uncost]', el).hidden = bc === null || bc === c; });
  }
  // Mengembalikan pesan galat, atau daftar yang siap dikirim
  function readUnits(){
    const seen = [F('unit').value.toLowerCase()];
    for (const u of UN){ if (!u.unit) return 'Pilih nama satuan, atau hapus barisnya.'; if (seen.includes(u.unit.toLowerCase())) return 'Satuan "' + u.unit + '" dipakai dua kali.'; seen.push(u.unit.toLowerCase());
      if (!(toQty(u.factor) > 0)) return 'Isi per ' + u.unit + ' harus lebih dari 0.'; }
    return UN.map(u => ({id: u.id, unit: u.unit, factor: toQty(u.factor), price: toInt(u.price), buy_price: toInt(u.buy_price), can_buy: u.can_buy, can_sell: u.can_sell}));
  }

  function openProduct(id){
    const d = $('#dProd');
    cur = id ? P.find(p => p.id === id) : null;
    newId = cur ? null : uuid(); // kunci tetap selama form terbuka: simpan ulang tidak membuat produk ganda
    const p = cur || {status:'aktif', unit:'pcs', published:false, kind:'dagang'};
    const pv = (cur && cur.pv) || {track_stock:true, low_stock_at:0};
    $('#dTitle').textContent = cur ? p.name : 'Produk baru';
    $('#dSub').textContent = cur ? (p.status === 'arsip' ? 'Diarsipkan · ' : '') + 'Diubah ' + dtstr(p.updated_at) : 'Isi yang Anda ketahui. Kolom kosong tetap kosong.';
    ['name','variant','specs','description','shopee_url'].forEach(k => F(k).value = p[k] || '');
    setMoney(F('price'), cur && p.price > 0 ? p.price : null);
    F('published').checked = !!p.published;
    ['sku'].forEach(k => F(k).value = p[k] || '');
    ['supplier','extra_cost_note','notes'].forEach(k => F(k).value = pv[k] || '');
    setMoney(F('unit_cost'), pv.unit_cost); setMoney(F('extra_cost'), pv.extra_cost);
    F('low_stock_at').value = isNum(pv.low_stock_at) ? qf(pv.low_stock_at) : '';
    F('track_stock').checked = pv.track_stock !== false;
    F('kind').value = p.kind || 'dagang';
    F('unit').innerHTML = unitOptions(p.unit || 'pcs', p.kind);
    UN = (p.units || []).map(u => ({id: u.id, unit: u.unit, factor: qf(u.factor), price: dec(u.price), buy_price: dec(u.buy_price), can_buy: u.can_buy, can_sell: u.can_sell})); unDirty = false;
    // Kategori teks lama yang belum cocok dengan daftar tetap ditampilkan apa adanya
    F('category_id').innerHTML = catOptions(p.category_id, (p.category && !p.category_id ? '<option value="lama" selected>' + esc(p.category) + ' (belum dipetakan)</option>' : '') + '<option value="">Belum dipilih</option>');
    $('#supList').innerHTML = SUP.filter(x => x.active).map(x => '<option value="' + esc(x.name) + '">').join('');
    Object.keys(OPSI).forEach(k => F('opt_' + k).value = ((p.options || {})[k] || []).join(', '));
    F('sell_by').value = p.sell_by || 'unit'; setMoney(F('design_fee'), p.design_fee); F('lead_time').value = p.lead_time || '';
    applyKind(); drawUnits(); $('#dDel').hidden = true;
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
    const pc = pecah(cur, x.free); $('#sxPecah').textContent = 'Dalam ' + baseUnit(cur) + '.' + (pc ? ' Tersedia sama dengan ' + pc + '.' : '');
  }
  function calcPreview(){
    const price = toInt(F('price').value), c = toDec(F('unit_cost').value), e = toDec(F('extra_cost').value) || 0;
    const box = $('#calcBox');
    if (c === null){ box.innerHTML = '<span class="muted">Isi modal per unit untuk melihat laba dan margin.</span>'; return; }
    const tot = c + e;
    let h = '<div><small>Modal total/unit</small><b>' + rpd(tot) + '</b></div>';
    if (price !== null && price > 0){
      const l = price - tot;
      h += '<div><small>Laba/unit</small><b class="' + (l < 0 ? 'neg' : '') + '">' + rpd(l) + '</b></div><div><small>Margin</small><b class="' + (l < 0 ? 'neg' : '') + '">' + Math.round(l / price * 100) + '%</b></div>';
    } else h += '<div><small>Laba/unit</small><b>—</b></div><div><small>Margin</small><b>—</b></div>';
    box.innerHTML = h;
  }

  async function saveProduct(ev){
    ev.preventDefault();
    const msg = $('#dMsg'); msg.hidden = true;
    const name = F('name').value.trim();
    if (!name){ msg.textContent = 'Nama produk wajib diisi.'; msg.hidden = false; F('name').focus(); return; }
    const price = toInt(F('price').value);
    const kind = kindNow(), jual = kind !== 'bahan';
    if (jual && F('published').checked && !(price > 0)){ msg.textContent = 'Isi harga jual sebelum menampilkan produk di katalog, atau hapus centang "Tampilkan di katalog".'; msg.hidden = false; F('price').focus(); return; }
    if (jual && cur && cur.discount_price && !((price || 0) > cur.discount_price)){ msg.textContent = 'Harga jual harus di atas harga diskon ' + rp(cur.discount_price) + '. Ubah atau hentikan dulu diskonnya di Pengaturan, bagian Katalog publik.'; msg.hidden = false; F('price').focus(); return; }
    const low = toQty(F('low_stock_at').value);
    if (F('low_stock_at').value.trim() && (low === null || low < 0)){ msg.textContent = 'Batas stok minimum harus angka 0 atau lebih.'; msg.hidden = false; return; }
    const url = F('shopee_url').value.trim();
    if (url && !/^https:\/\//i.test(url)){ msg.textContent = 'Link Shopee harus diawali https://'; msg.hidden = false; return; }
    const m2 = kind === 'jasa' && F('sell_by').value === 'm2', un = m2 ? null : readUnits();
    if (typeof un === 'string'){ msg.textContent = un; msg.hidden = false; return; }
    if (cur && !same(F('unit').value, baseUnit(cur)) && (cur._.stock || cur._.reserved)
      && !confirm('Satuan dasar diganti dari ' + baseUnit(cur) + ' ke ' + F('unit').value + '.\n\nStok ' + qf(cur._.stock) + ' ' + baseUnit(cur) + ' akan dibaca sebagai ' + qf(cur._.stock) + ' ' + F('unit').value + '. Angkanya tidak dihitung ulang, begitu juga harga dan modal. Lanjutkan hanya bila ini sekadar ganti nama satuan.')) return;
    const btn = $('#dSave'); btn.disabled = true; btn.textContent = 'Menyimpan…';
    try {
      const pub = {
        name, sku: F('sku').value.trim() || null, kind,
        unit: F('unit').value || 'pcs', variant: F('variant').value.trim() || null,
        specs: F('specs').value.trim() || null, description: F('description').value.trim() || null,
        shopee_url: url || null, price: price || 0, published: jual && F('published').checked,
        sell_by: kind === 'jasa' ? F('sell_by').value : 'unit', design_fee: toInt(F('design_fee').value), lead_time: F('lead_time').value.trim() || null,
        options: Object.fromEntries(Object.keys(OPSI).map(k => [k, optList(F('opt_' + k).value)]).filter(x => x[1].length))
      };
      const cid = F('category_id').value;
      if (cid !== 'lama'){ pub.category_id = cid || null; pub.category = cid ? (K.find(c => c.id === cid) || {}).name || null : null; }
      let id = cur && cur.id;
      if (id){ const r = await sb.from('products').update(pub).eq('id', id); if (r.error) throw r.error; }
      else { id = newId; const r = await sb.from('products').upsert(Object.assign({id}, pub), {onConflict: 'id'}); if (r.error) throw r.error; }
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
        product_id: id, unit_cost: toDec(F('unit_cost').value), extra_cost: toDec(F('extra_cost').value),
        extra_cost_note: F('extra_cost_note').value.trim() || null, supplier: F('supplier').value.trim() || null,
        low_stock_at: low ?? 0, track_stock: F('track_stock').checked, notes: F('notes').value.trim() || null
      };
      const r2 = await sb.from('product_private').upsert(priv, {onConflict: 'product_id'}); if (r2.error) throw r2.error;
      if (un && unDirty){ const r3 = await sb.rpc('save_product_units', {p_product: id, p_units: un}); if (r3.error) throw r3.error; }
      dirty = unDirty = false;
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

  // Hapus permanen hanya untuk produk yang belum punya riwayat (database juga menolaknya)
  async function deleteProduct(){
    if (!cur || !confirm('Hapus "' + cur.name + '" selamanya? Tindakan ini tidak bisa dibatalkan. Kalau ragu, pilih Arsipkan.')) return;
    const r = await sb.from('products').delete().eq('id', cur.id);
    if (r.error){ $('#dMsg').textContent = r.error.code === '23503' ? 'Produk ini sudah punya riwayat stok atau penjualan, jadi hanya bisa diarsipkan.' : 'Belum terhapus: ' + r.error.message; $('#dMsg').hidden = false; return; }
    dirty = false; $('#dProd').close(); await loadAll(); toast('Produk dihapus');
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
    pakai: 'Bahan atau barang yang terpakai untuk mengerjakan pesanan. Mengurangi stok fisik.',
    rusak: 'Barang rusak, hilang, atau dipakai sendiri. Mengurangi stok fisik. Alasan wajib.',
    koreksi: 'Menyamakan dengan hitungan fisik. Isi selisihnya: positif menambah, negatif (mis. -2) mengurangi. Alasan wajib.',
    pesan: 'Menahan stok untuk pesanan yang belum diambil. Stok fisik tetap, "tersedia" berkurang.',
    lepas_pesan: 'Melepas stok yang ditahan (pesanan batal atau sudah diambil lewat nota).'
  };
  function openMv(kind){
    mvKind = kind; mvKey = uuid();
    $('#mvHint').textContent = MV_HINT[kind];
    $('#mvQty').value = ''; $('#mvReason').value = ''; $('#mvCost').value = ''; $('#mvDate').value = isoDate(Date.now());
    $('#mvCostL').hidden = kind !== 'masuk'; $('#mvUpdL').hidden = true; $('#mvUpd').checked = false;
    $('#mvReason').placeholder = kind === 'masuk' ? 'mis. beli dari toko X' : kind === 'koreksi' ? 'mis. hitung ulang stok 21 Des' : '';
    const us = unitsOf(cur, kind === 'masuk' ? 'buy' : null), pre = kind === 'masuk' && us[1] ? us[1].unit : us[0].unit;
    $('#mvUnitL').hidden = us.length < 2; $('#mvUnit').innerHTML = us.map(u => '<option data-f="' + u.factor + '"' + (u.unit === pre ? ' selected' : '') + '>' + esc(u.unit) + '</option>').join('');
    mvCalc(); $('#mvMsg').hidden = true; $('#mvForm').hidden = false; $('#mvQty').focus();
  }
  const mvF = () => { const o = $('#mvUnit').selectedOptions[0]; return o ? Number(o.dataset.f) : 1; };
  function mvCalc(){
    const f = mvF(), u = $('#mvUnit').value, q = toQty($('#mvQty').value), c = toInt($('#mvCost').value), b = baseUnit(cur);
    $('#mvCostT').textContent = 'Harga beli per ' + u + ' (Rp)';
    $('#mvConv').textContent = f === 1 || !q ? '' : qf(q) + ' ' + u + ' × ' + qf(f) + ' = ' + qf(q * f) + ' ' + b + (c !== null && mvKind === 'masuk' ? '. Modal ' + rpd(Math.round(c / f * 100) / 100) + ' per ' + b : '');
    $('#mvUpdL').hidden = mvKind !== 'masuk' || c === null;
  }
  async function saveMv(allowNeg){
    const m = $('#mvMsg'); m.hidden = true;
    const q = toQty($('#mvQty').value);
    if (q === null || q === 0 || (mvKind !== 'koreksi' && q < 0)){ m.textContent = mvKind === 'koreksi' ? 'Isi selisih, mis. 3 atau -2.' : 'Isi jumlah lebih dari 0.'; m.hidden = false; return; }
    const reason = $('#mvReason').value.trim();
    if ((mvKind === 'rusak' || mvKind === 'koreksi') && !reason){ m.textContent = 'Alasan wajib diisi.'; m.hidden = false; $('#mvReason').focus(); return; }
    const f = mvF(), beli = mvKind === 'masuk' ? toInt($('#mvCost').value) : null, cost = beli === null ? null : Math.round(beli / f * 100) / 100;
    const ket = [reason, f === 1 ? '' : '(' + qf(q) + ' ' + $('#mvUnit').value + ')'].filter(Boolean).join(' ');
    const d = $('#mvDate').value;
    const when = d && d !== isoDate(Date.now()) ? new Date(d + 'T12:00:00').toISOString() : null;
    const btn = $('#mvSave'); btn.disabled = true;
    const r = await sb.rpc('add_stock_movement', {p_product: cur.id, p_kind: mvKind, p_qty: Math.round(q * f * 1000) / 1000, p_reason: ket || null,
      p_happened_at: when, p_unit_cost: cost, p_allow_negative: !!allowNeg, p_key: mvKey});
    btn.disabled = false;
    if (r.error){
      if (/STOK_KURANG/.test(r.error.message)){
        if (confirm('Stok fisik akan menjadi minus. Tetap catat? (Biasanya berarti ada barang masuk yang belum dicatat.)')) return saveMv(true);
        return;
      }
      if (/KUNCI_DIPAKAI/.test(r.error.message)){ const id = cur.id; await loadAll(); openProduct(id); toast('Catatan sebelumnya sudah masuk. Periksa riwayat.'); return; }
      m.textContent = 'Belum ada konfirmasi dari server: ' + r.error.message + '. Tekan Catat lagi; stok tidak akan tercatat dua kali.'; m.hidden = false; return;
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
    $('#dDel').hidden = !!(r.data || []).length;
    el.innerHTML = (r.data || []).length ? r.data.map(histItem).join('') : '<li class="none">Belum ada pergerakan stok.</li>';
  }
  const asal = m => m.order_id ? 'Pesanan' : m.purchase_id ? 'Pembelian' : 'Nota';
  function histItem(m){
    const neg = Number(m.qty) < 0;
    const res = m.kind === 'pesan' || m.kind === 'lepas_pesan';
    return '<li><div><b>' + esc(KIND[m.kind] || m.kind) + '</b><small>' + dtstr(m.happened_at)
      + (m.nota_no ? ' · ' + asal(m).toLowerCase() + ' ' + esc(m.nota_no) : '') + (m.reason ? ' · ' + esc(m.reason) : '') + (isNum(m.unit_cost) && m.kind === 'masuk' ? ' · beli ' + rpd(m.unit_cost) + '/unit' : '') + '</small></div>'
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
        + '<td>' + (m.nota_no ? '<span class="pill blue">' + asal(m) + ' ' + esc(m.nota_no) + '</span> ' : '') + esc(m.reason || '') + '</td></tr>';
    }).join('') : '<tr><td colspan="6" class="empty"><b>Belum ada entri</b>' + (logRows.length ? 'Ubah pencarian atau filter.' : 'Riwayat terisi saat Anda mencatat stok masuk, koreksi, atau nota.') + '</td></tr>';
  }
  function csvCell(v){ v = String(v ?? ''); if (/^[=+\-@\t]/.test(v) && isNaN(v)) v = "'" + v; /* teks yang mirip rumus tidak dijalankan Excel */ return /[",\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
  function download(name, text, type){
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([type ? text : '\ufeff' + text], {type: type || 'text/csv;charset=utf-8'}));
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
    sku:['sku','kode','kode_produk'], name:['nama','nama_produk','produk','name'], category:['kategori','category'], kind:['jenis','jenis_produk'],
    variant:['varian','variant'], specs:['spesifikasi','spek','specs'], unit:['satuan','unit'],
    description:['deskripsi','keterangan','description'], price:['harga_jual','harga','price'],
    unit_cost:['modal','harga_modal','modal_per_unit','harga_beli'], extra_cost:['biaya_tambahan','biaya_lain'],
    supplier:['pemasok','supplier'], stock:['stok_awal','stok','qty','jumlah'], low_stock_at:['stok_minimum','batas_minimum','min_stok']
  };
  const COL_LABEL = {sku:'SKU', name:'Nama', category:'Kategori', kind:'Jenis', variant:'Varian', specs:'Spesifikasi', unit:'Satuan', description:'Deskripsi', price:'Harga jual', unit_cost:'Modal', extra_cost:'Biaya tambahan', supplier:'Pemasok', stock:'Stok awal', low_stock_at:'Stok minimum'};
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
      ['price','unit_cost','extra_cost'].forEach(k => { if (r.d[k] !== ''){ const x = (k === 'price' ? toInt : toDec)(r.d[k]); if (x === null || x < 0) r.err.push(COL_LABEL[k] + ' bukan angka'); r.d[k] = x; } else r.d[k] = null; });
      ['stock','low_stock_at'].forEach(k => { if (r.d[k] !== ''){ const x = toQty(r.d[k]); if (x === null || x < 0) r.err.push(COL_LABEL[k] + ' bukan angka'); r.d[k] = x; } else r.d[k] = null; });
      if (r.d.kind){ const t = r.d.kind.toLowerCase(); const k = Object.keys(JENIS).find(x => x === t || JENIS[x].toLowerCase() === t) || {atk:'dagang', dagangan:'dagang', 'bahan baku':'bahan', cetak:'jasa', percetakan:'jasa'}[t];
        if (!k) r.err.push('Jenis tidak dikenal (pakai: dagang, bahan, jadi, jasa, custom)'); r.d.kind = k || r.d.kind; }
      if (r.d.category && K.filter(c => c.name.toLowerCase() === r.d.category.toLowerCase()).length !== 1) r.warn.push('Kategori belum ada di Pengaturan, disimpan sebagai teks');
      r.id = uuid(); r.key = uuid(); // tetap sama saat dicoba lagi, supaya tidak dobel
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
      return ['price','unit_cost','extra_cost'].includes(k) ? rp(v) : ['stock','low_stock_at'].includes(k) ? qf(v) : k === 'kind' ? esc(JENIS[v] || v) : esc(v); };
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
    const todo = impRows.filter(r => r.action !== 'skip' && !r.done);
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
        ['sku','name','category','kind','variant','specs','unit','description'].forEach(k => { if (d[k]) pub[k] = d[k]; });
        if (d.price !== null) pub.price = d.price;
        if (r.action === 'new'){
          pub.published = false; if (!pub.unit) pub.unit = 'pcs';
          id = r.id; const x = await sb.from('products').upsert(Object.assign({id}, pub), {onConflict: 'id'}); if (x.error) throw x.error;
          const priv = {product_id: id, unit_cost: d.unit_cost, extra_cost: d.extra_cost, supplier: d.supplier || null, low_stock_at: d.low_stock_at ?? 0, track_stock: d.kind !== 'jasa' && d.kind !== 'custom'};
          const y = await sb.from('product_private').upsert(priv, {onConflict:'product_id'}); if (y.error) throw y.error;
          if (d.stock){ const z = await sb.rpc('add_stock_movement', {p_product: id, p_kind: 'stok_awal', p_qty: d.stock, p_reason: 'Impor data ' + isoDate(Date.now()), p_key: r.key}); if (z.error) throw z.error; }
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
        ok++; r.done = true;
      } catch (e){ fails.push('Baris ' + r.n + ': ' + (e.message || e)); }
    }
    await loadAll();
    const m = $('#impMsg');
    if (fails.length){ m.innerHTML = esc(ok + ' tersimpan, ' + fails.length + ' gagal:') + '<br>' + fails.map(esc).join('<br>'); m.hidden = false; b.disabled = false; b.textContent = 'Coba lagi ' + fails.length + ' yang gagal'; }
    else { $('#impOut').innerHTML = '<div class="msg ok">' + ok + ' produk tersimpan. Buka <a href="#produk">Produk &amp; stok</a> untuk memeriksa dan menampilkannya di katalog.</div>'; $('#impText').value = ''; toast('Impor selesai'); }
  }

  /* ================= Pengaturan: kategori, supplier, cadangan ================= */
  const EDIT = `
<dialog id="dEdit" class="mini-dlg" aria-labelledby="edT"><form id="fEdit" novalidate>
  <h2 id="edT"></h2><div id="edF" class="edf"></div>
  <div id="edM" class="msg err" role="alert" hidden></div>
  <div class="acts-row"><button class="btn btn-ink" type="submit" id="edS">Simpan</button><button class="btn btn-ghost" type="button" id="edX">Batal</button><span class="grow"></span>
    <button class="btn btn-ghost" type="button" id="edTg">Nonaktifkan</button><button class="btn btn-ghost" type="button" id="edRm">Hapus</button></div>
</form></dialog>`;
  let ed = null; // {t:'categories'|'suppliers'|'units', row, id}
  const BIZ = {atk:'ATK', bahan:'Bahan percetakan', custom:'Produk custom'}, LIST = {categories: () => K, suppliers: () => SUP, units: () => U}, NAMA = {categories:'kategori', suppliers:'supplier', units:'satuan'};
  const pakaiSatuan = n => P.filter(p => same(p.unit, n) || (p.units || []).some(u => same(u.unit, n))).length;
  function renderSet(){
    const used = {}, sused = {};
    P.forEach(p => { if (p.category_id) used[p.category_id] = (used[p.category_id] || 0) + 1; const s = p.pv && p.pv.supplier_id; if (s) sused[s] = (sused[s] || 0) + 1; });
    const row = (t, x, n, sub) => '<li' + (x.active ? '' : ' class="mati"') + '><div><b>' + esc(x.name) + '</b><small>' + (sub ? esc(sub) + ' · ' : '') + (n ? n + ' produk' : 'Belum dipakai') + (x.active ? '' : ' · nonaktif') + '</small></div>'
      + '<div class="ra"><button type="button" class="btn btn-soft" data-ed="' + t + '" data-id="' + x.id + '" aria-label="Ubah ' + esc(x.name) + '">Ubah</button>'
      + '</div></li>';
    $('#catCols').innerHTML = Object.keys(UNIT).map(u => { const l = K.filter(c => c.unit_biz === u);
      return '<div class="panel"><div class="phead"><h2>' + UNIT[u] + '</h2><button type="button" class="btn btn-ghost sm" data-add="' + u + '">Tambah kategori</button></div><ul class="setl">'
        + (l.map(c => row('categories', c, used[c.id])).join('') || '<li class="none">Belum ada kategori.</li>') + '</ul></div>'; }).join('');
    $('#supRows').innerHTML = SUP.map(x => row('suppliers', x, sused[x.id], [x.phone, x.address].filter(Boolean).join(' · '))).join('') || '<li class="none">Belum ada supplier. Tambahkan di sini, atau ketik namanya di form produk.</li>';
    $('#unitRows').innerHTML = U.map(x => row('units', x, pakaiSatuan(x.name), (x.biz || []).map(b => BIZ[b]).filter(Boolean).join(', '))).join('') || '<li class="none">Belum ada satuan.</li>';
    let last = null; try { last = localStorage.getItem('bp_admin_backup'); } catch (_){}
    $('#bkLast').textContent = last ? 'Terakhir diunduh di perangkat ini: ' + dtstr(last) + '.' : 'Belum pernah diunduh di perangkat ini.';
  }
  function openEdit(t, row, unit){
    ed = {t, row, id: row ? row.id : uuid()};
    const f = (n, l, v, x) => '<label class="field">' + l + '<input name="' + n + '" value="' + esc(v || '') + '" ' + (x || '') + '></label>';
    $('#edT').textContent = (row ? 'Ubah ' : 'Tambah ') + NAMA[t];
    $('#edF').innerHTML = f('name', 'Nama', row && row.name, 'maxlength="60" required') + (t === 'categories'
      ? '<label class="field">Unit bisnis<select name="unit_biz">' + Object.entries(UNIT).map(([k, v]) => '<option value="' + k + '"' + (k === (row ? row.unit_biz : unit) ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label>'
      : t === 'units' ? '<div class="field">Disarankan untuk' + Object.entries(BIZ).map(([k, v]) => '<label class="check"><input type="checkbox" name="biz_' + k + '"' + (!row || (row.biz || []).includes(k) ? ' checked' : '') + '> ' + v + '</label>').join('') + '</div><p class="small muted" style="margin:0">Isi per kemasan diatur di tiap produk.</p>'
      : f('phone', 'Nomor WA / telepon', row && row.phone, 'maxlength="30" inputmode="tel"') + f('address', 'Alamat', row && row.address, 'maxlength="200"') + f('notes', 'Catatan', row && row.notes, 'maxlength="300"'));
    const dipakai = row && (t === 'units' ? !!pakaiSatuan(row.name) : P.some(p => t === 'categories' ? p.category_id === row.id : p.pv && p.pv.supplier_id === row.id));
    $('#edTg').hidden = !row; $('#edTg').textContent = row && !row.active ? 'Aktifkan' : 'Nonaktifkan'; $('#edRm').hidden = !row || dipakai;
    $('#edM').hidden = true; $('#dEdit').showModal(); $('#edF input').focus();
  }
  async function saveEdit(e){
    e.preventDefault();
    const el = $('#fEdit').elements, m = $('#edM'), v = {name: el.name.value.trim()};
    m.hidden = true;
    if (!v.name){ m.textContent = 'Nama wajib diisi.'; m.hidden = false; return; }
    if (ed.t === 'categories'){ v.unit_biz = el.unit_biz.value; if (!ed.row) v.sort_order = Math.max(0, ...K.filter(c => c.unit_biz === v.unit_biz).map(c => c.sort_order)) + 1; }
    else if (ed.t === 'units'){ v.biz = Object.keys(BIZ).filter(k => el['biz_' + k].checked); if (!ed.row) v.sort_order = Math.max(0, ...U.map(u => u.sort_order)) + 1;
      if (ed.row && !same(v.name, ed.row.name) && pakaiSatuan(ed.row.name)){ m.textContent = 'Satuan ini sudah dipakai produk, jadi namanya tidak bisa diganti. Tambahkan satuan baru saja.'; m.hidden = false; return; } }
    else ['phone','address','notes'].forEach(k => v[k] = el[k].value.trim() || null);
    $('#edS').disabled = true;
    const r = ed.row ? await sb.from(ed.t).update(v).eq('id', ed.id) : await sb.from(ed.t).upsert(Object.assign({id: ed.id}, v), {onConflict: 'id'});
    $('#edS').disabled = false;
    if (r.error){ m.textContent = r.error.code === '23505' ? 'Nama ini sudah ada.' : 'Belum tersimpan: ' + r.error.message; m.hidden = false; return; }
    $('#dEdit').close(); await loadAll(); toast('Tersimpan');
  }
  async function setAction(hapus){
    const {t, row: x} = ed, m = $('#edM'); m.hidden = true;
    if (hapus && !confirm('Hapus "' + x.name + '"? Tindakan ini tidak bisa dibatalkan.')) return;
    const r = hapus ? await sb.from(t).delete().eq('id', x.id) : await sb.from(t).update({active: !x.active}).eq('id', x.id);
    if (r.error){ m.textContent = r.error.code === '23503' ? '"' + x.name + '" masih dipakai produk. Nonaktifkan saja.' : 'Belum berhasil: ' + r.error.message; m.hidden = false; return; }
    $('#dEdit').close(); await loadAll(); toast(hapus ? 'Dihapus' : x.active ? 'Dinonaktifkan' : 'Diaktifkan');
  }
  // Cadangan berisi semua tabel usaha. Gagal satu tabel = tidak ada file, supaya tidak ada cadangan yang diam-diam tidak lengkap.
  const BACKUP = {units:['id'], product_units:['id'], categories:['id'], suppliers:['id'], products:['id'], product_private:['product_id'], stock_movements:['id'], nota_sales:['nota_key'], nota_sale_lines:['id'],
    customers:['id'], orders:['id'], order_lines:['id'], order_payments:['id'], order_files:['id'], purchases:['id'], purchase_lines:['id'], purchase_payments:['id'], cash_entries:['id'], nota_payments:['id'], notas:['id'], app_settings:['key'], activity_log:['id']};
  async function backup(){
    const b = $('#btnBk'), m = $('#bkMsg'); b.disabled = true; m.hidden = true; b.textContent = 'Menyiapkan…';
    const out = {app: 'beroprint-admin', versi: 1, skema: '005', dibuat: new Date().toISOString(), tabel: {}}; let err = null;
    // Backup harus dari server, bukan dari salinan di perangkat yang belum lengkap
    await window.BPLuring.sinkron(); const lokal = () => { const s = window.BPLuring.status(); return s.putus || s.tunggu; };
    if (lokal()) err = 'perlu internet dan semua catatan sudah terkirim';
    else for (const t in BACKUP){ const r = await fetchAll(() => sb.from(t).select('*').order(BACKUP[t][0])); if (r.error){ err = t + ': ' + r.error.message; break; } out.tabel[t] = r.data; }
    if (!err && lokal()) err = 'koneksi terputus di tengah jalan';
    b.disabled = false; b.textContent = 'Unduh backup';
    if (err){ m.className = 'msg err'; m.textContent = 'Backup belum dibuat karena ada data yang gagal dibaca (' + err + ').'; m.hidden = false; return; }
    download('backup-beroprint-' + isoDate(Date.now()) + '.json', JSON.stringify(out), 'application/json');
    try { localStorage.setItem('bp_admin_backup', out.dibuat); } catch (_){}
    renderSet();
    m.className = 'msg ok'; m.textContent = 'Diunduh: ' + out.tabel.products.length + ' produk, ' + out.tabel.stock_movements.length + ' riwayat stok, ' + out.tabel.orders.length + ' pesanan, ' + out.tabel.nota_sales.length + ' nota tercatat.'; m.hidden = false;
  }
  function bindSet(){
    document.body.insertAdjacentHTML('beforeend', EDIT);
    $('#fEdit').addEventListener('submit', saveEdit); $('#edX').onclick = () => $('#dEdit').close();
    $('#edTg').onclick = () => setAction(false); $('#edRm').onclick = () => setAction(true);
    $('#btnSup').onclick = () => openEdit('suppliers', null); $('#btnUnit').onclick = () => openEdit('units', null); $('#btnBk').onclick = backup;
    $('#sSet').addEventListener('click', e => {
      const a = e.target.closest('[data-add]'); if (a) return openEdit('categories', null, a.dataset.add);
      const u = e.target.closest('[data-ed]'); if (u) return openEdit(u.dataset.ed, LIST[u.dataset.ed]().find(x => x.id === u.dataset.id));
    });
  }

  /* ================= Umum ================= */
  function toast(t){
    let el = $('#bpToast'); if (!el){ el = document.createElement('div'); el.id = 'bpToast'; el.className = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    const antre = window.BPLuring.baruAntre(); if (antre) t += '. Disimpan di perangkat ini, terkirim otomatis saat internet kembali';
    el.textContent = t; el.classList.add('on'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('on'), antre ? 4500 : 2400);
  }
  const SUBS = {ringkasan:'sHome', analisis:'sAna', pesanan:'sOrd', pelanggan:'sCust', pembelian:'sBuy', produk:'sProd', riwayat:'sLog', keuangan:'sKeu', laporan:'sRep', impor:'sImp', pengaturan:'sSet'};
  function route(){
    const k = (location.hash.slice(1) || 'ringkasan'); const key = SUBS[k] ? k : 'ringkasan';
    Object.entries(SUBS).forEach(([h, id]) => $('#' + id).hidden = h !== key);
    $$('.subnav a').forEach(a => a.getAttribute('href') === '#' + key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
    const now = $('.subnav [aria-current]'), nav = $('.subnav'); if (now) nav.scrollLeft = now.offsetLeft - nav.clientWidth / 2 + now.clientWidth / 2;
    if (key === 'riwayat' && loaded) loadLog();
    window.BPPesanan.show(key); if (loaded){ window.BPLaporan.show(key); window.BPAnalisis.show(key); window.BPKeuangan.show(key); }
  }
  function renderAll(){ renderHome(); renderJenis(); renderProd(); renderSet(); window.BPPesanan.render(); window.BPKatalog.render(); window.BPLaporan.show(location.hash.slice(1)); window.BPAnalisis.show(location.hash.slice(1)); window.BPKeuangan.show(location.hash.slice(1)); if (location.hash === '#riwayat') loadLog(); }

  function bind(){
    document.body.insertAdjacentHTML('beforeend', DRAWER);
    $('#lKind').innerHTML = '<option value="">Semua jenis</option>' + ['masuk','stok_awal','jual','batal_jual','retur','rusak','pakai','koreksi','pesan','lepas_pesan'].map(k => '<option value="' + k + '">' + KIND[k] + '</option>').join('');
    $('#impCols').textContent = Object.values(COLS).map(a => a[0]).join(', ');
    window.addEventListener('hashchange', route);
    document.addEventListener('click', e => {
      const o = e.target.closest('[data-open]'); if (o){ e.preventDefault(); openProduct(o.dataset.open); return; }
      const f = e.target.closest('[data-filter]'); if (f){ $('#fStatus').value = 'aktif'; $('#fStock').value = f.dataset.filter; renderProd(); }
      const j = e.target.closest('[data-jenis]'); if (j){ $('#fStatus').value = 'aktif'; $('#fKind').value = j.dataset.jenis; $('#fCat').value = ''; $('#fStock').value = ''; $('#fq').value = ''; location.hash = '#produk'; renderProd(); }
      const n = e.target.closest('[data-new]'); if (n){ setTimeout(() => openProduct(null), 0); }
    });
    $('#pRows').addEventListener('keydown', e => { const tr = e.target.closest('tr[data-open]'); if (tr && (e.key === 'Enter' || e.key === ' ')){ e.preventDefault(); openProduct(tr.dataset.open); } });
    ['fq','fStatus','fKind','fCat','fStock'].forEach(id => $('#' + id).addEventListener('input', renderProd));
    $('#btnNew').onclick = () => openProduct(null);
    // Panel produk
    const d = $('#dProd');
    $('#fProd').addEventListener('submit', saveProduct);
    $('#fProd').addEventListener('input', e => { dirty = true; if (e.target.classList.contains('money')){ const p = e.target.selectionStart, len = e.target.value.length; e.target.value = (e.target.classList.contains('dec') ? fmtDecInput : fmtMoneyInput)(e.target.value); try { const np = Math.max(0, p + e.target.value.length - len); e.target.setSelectionRange(np, np); } catch(_){} }
      const ln = e.target.closest('#unRows .line'); if (ln && e.target.dataset.u){ const u = UN[+ln.dataset.k], n = e.target.dataset.u; u[n] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; unDirty = true; if (n === 'unit') drawUnits(); }
      calcPreview(); unitInfo(); });
    $('#unAdd').onclick = () => { UN.push({id: uuid(), unit: '', factor: '', price: '', buy_price: '', can_buy: true, can_sell: kindNow() !== 'bahan'}); dirty = unDirty = true; drawUnits(); $('#unRows .line:last-child select').focus(); };
    $('#unRows').addEventListener('click', e => { const ln = e.target.closest('.line'); if (!ln) return; const i = +ln.dataset.k;
      if (e.target.closest('[data-unrm]')){ UN.splice(i, 1); dirty = unDirty = true; drawUnits(); }
      if (e.target.closest('[data-uncost]')){ setMoney(F('unit_cost'), Math.round(toInt(UN[i].buy_price) / toQty(UN[i].factor) * 100) / 100); dirty = true; calcPreview(); unitInfo(); } });
    const close = () => { if (dirty && !confirm('Perubahan belum disimpan. Tutup tanpa menyimpan?')) return; dirty = false; d.close(); };
    $$('[data-close]', d).forEach(b => b.onclick = close);
    d.addEventListener('cancel', e => { e.preventDefault(); close(); });
    d.addEventListener('click', e => { if (e.target === d) close(); });
    $('#dArch').onclick = toggleArchive; $('#dDel').onclick = deleteProduct;
    $('#fProd').addEventListener('change', e => {
      if (e.target.name === 'kind'){ if (!cur) F('track_stock').checked = !['jasa','custom'].includes(kindNow()); F('unit').innerHTML = unitOptions(F('unit').value, kindNow()); applyKind(); drawUnits(); }
      if (e.target.name === 'unit'){ applyKind(); drawUnits(); }
      if (e.target.name === 'sell_by'){ F('unit').innerHTML = unitOptions(e.target.value === 'm2' ? 'm²' : (F('unit').value === 'm²' ? 'Lembar' : F('unit').value), kindNow()); applyKind(); drawUnits(); }
    });
    bindSet(); window.BPPesanan.bind(); window.BPLaporan.bind(); window.BPAnalisis.bind(); window.BPKeuangan.bind(); window.BPKatalog.bind();
    $('#phFile').onchange = e => { const f = e.target.files[0]; if (!f) return;
      if (f.size > 3 * 1024 * 1024){ alert('Foto lebih dari 3 MB. Perkecil dulu, lalu pilih lagi.'); e.target.value = ''; return; }
      photoFile = f; photoRemove = false; dirty = true; renderPhoto(URL.createObjectURL(f)); };
    $('#phDel').onclick = () => { photoFile = null; photoRemove = true; dirty = true; $('#phFile').value = ''; renderPhoto(null); };
    $$('[data-mv]', d).forEach(b => b.onclick = () => openMv(b.dataset.mv));
    $('#mvCancel').onclick = () => { $('#mvForm').hidden = true; };
    $('#mvSave').onclick = () => saveMv(false);
    ['mvCost','mvQty','mvUnit'].forEach(i => $('#' + i).addEventListener('input', mvCalc));
    // Riwayat
    ['lFrom','lTo','lKind'].forEach(id => $('#' + id).addEventListener('change', loadLog));
    $('#lq').addEventListener('input', renderLog);
    $('#btnCsv').onclick = exportCsv;
    // Impor
    $('#btnParse').onclick = () => renderImport(parseImport($('#impText').value));
    $('#impFile').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('#impText').value = await f.text(); renderImport(parseImport($('#impText').value)); };
    $('#btnTpl').onclick = () => download('templat-produk-beroprint.csv', 'sku,nama,jenis,kategori,varian,spesifikasi,satuan,deskripsi,harga_jual,modal,biaya_tambahan,pemasok,stok_awal,stok_minimum\n');
  }

  window.BPStok = {
    init(client, session){
      sb = client; sesi = session;
      if (!$('#dProd')) bind();
      route();
      loadAll(); window.BPPesanan.loadProfile();
    }
  };
  // Dipakai bersama oleh pesanan.js
  let nama = '';
  window.BPAdmin = {$, $$, esc, rp, qf, isNum, toInt, toQty, uuid, isoDate, dstr, dtstr, fetchAll, toast, fmtMoneyInput, fmtDecInput, toDec, dec, rpd, same, baseUnit, unitsOf, costFor, pecah, unitOptions, csvCell, download, OPSI, JENIS, JENIS_OPSI,
    sb: () => sb, session: () => sesi, P: () => P, K: () => K, U: () => U, SUP: () => SUP, reload: loadAll,
    setName(n){ nama = n || ''; if (nama) $('#whoEmail').textContent = nama; renderHome(); }};
})();
