/* BeroPrint Admin: Laporan satuan
   Hanya membaca. Setiap baris transaksi membawa satuan dan isi saat transaksi,
   jadi laporan lama tidak berubah walau isi kemasan diubah kemudian. */
(function(){
  'use strict';
  const A = window.BPAdmin, {$, $$, esc, rp, rpd, qf, dec, isNum, isoDate, dtstr, fetchAll, baseUnit, unitsOf, costFor, pecah} = A;
  const TAB = {jual:'Penjualan', beli:'Pembelian', stok:'Stok dan margin', ubah:'Perubahan isi dan harga'};
  const HEAD = {
    jual:['Produk','Satuan','r:Jumlah','r:Dalam satuan dasar','r:Omzet','r:Modal','r:Laba kotor','r:Margin'],
    beli:['Produk','Satuan','r:Jumlah','r:Stok bertambah','r:Total beli','r:Modal rata-rata per satuan dasar'],
    stok:['Produk','Satuan','r:Isi','r:Stok tersedia','r:Modal','r:Harga jual','r:Margin'],
    ubah:['Waktu','Yang diubah','Perubahan']};
  let tab = 'jual', rows = [], seq = 0;
  // baris: {k: teks pencarian, c: [sel tampilan], v: [nilai CSV]}
  const pct = (a, b) => b > 0 ? Math.round(a / b * 100) + '%' : '—';
  const nama = id => { const p = A.P().find(x => x.id === id); return p ? p.name + (p.variant ? ' ' + p.variant : '') : null; };

  async function per100(keys, make){ const out = []; for (let i = 0; i < keys.length; i += 100){ const r = await fetchAll(() => make(keys.slice(i, i + 100))); if (r.error) throw r.error; out.push(...r.data); } return out; }
  const need = r => { if (r.error) throw r.error; return r.data; };

  /* Satu sumber angka penjualan untuk Laporan, Analisis, dan Ringkasan:
     pesanan berstatus Selesai + nota yang dicatat ke stok, setelah diskon dibagi menurut porsi. */
  const UNIT = {percetakan:'Percetakan', atk:'ATK', custom:'Custom & merchandise'}, DUGA = {jasa:'percetakan', dagang:'atk', jadi:'custom', custom:'custom'};
  async function penjualan(sb, a, b){
    const [os, ns] = await Promise.all([
      fetchAll(() => sb.from('orders').select('id,order_date,subtotal,discount,total').eq('status', 'selesai').gte('order_date', a).lte('order_date', b).order('id')).then(need),
      fetchAll(() => sb.from('nota_sales').select('nota_key,nota_date,subtotal,discount,total').is('voided_at', null).gte('nota_date', a).lte('nota_date', b).order('nota_key')).then(need)]);
    const [ol, nl] = await Promise.all([
      per100(os.map(o => o.id), k => sb.from('order_lines').select('*').in('order_id', k).order('id')),
      per100(ns.map(n => n.nota_key), k => sb.from('nota_sale_lines').select('*').in('nota_key', k).order('id'))]);
    const H = {}, trx = [], rows = [];
    os.forEach(o => { H[o.id] = {date: o.order_date, s: Number(o.subtotal), d: Number(o.discount), ada: null}; trx.push({date: o.order_date, total: Number(o.total)}); });
    ns.forEach(n => { H[n.nota_key] = {date: n.nota_date, s: Number(n.subtotal), d: Number(n.discount), ada: 0}; trx.push({date: n.nota_date, total: Number(n.total)}); });
    const prod = {}, kat = {}; A.P().forEach(p => prod[p.id] = p); A.K().forEach(k => kat[k.id] = k);
    const add = (l, h, amt, cost, qb, unit) => { const p = prod[l.product_id], k = p && kat[p.category_id];
      rows.push({date: h.date, pid: l.product_id, name: nama(l.product_id) || l.name, unit, f: Number(l.unit_factor), base: l.product_id ? l.base_unit : unit, qty: Number(l.qty), qb, net: amt - (h.s > 0 ? h.d * amt / h.s : 0), cost, sisa: !!l.sisa,
        biz: k ? UNIT[k.unit_biz] : p && DUGA[p.kind] ? UNIT[DUGA[p.kind]] : 'Di luar daftar produk', cat: (k && k.name) || (p && p.category) || (p ? 'Tanpa kategori' : 'Di luar daftar produk')}); };
    ol.forEach(l => add(l, H[l.order_id], Number(l.amount), isNum(l.cost_total) ? Number(l.cost_total) : null, Number(l.qty) * Number(l.measure) * Number(l.unit_factor), l.unit || l.base_unit || '-'));
    nl.forEach(l => { const h = H[l.nota_key], amt = Math.round(Number(l.qty) * Number(l.unit_price)); h.ada += amt; const bu = l.base_unit || baseUnit(prod[l.product_id]);
      add(Object.assign({}, l, {base_unit: bu}), h, amt, isNum(l.unit_cost) ? Number(l.qty) * Number(l.unit_cost) : null, Number(l.qty) * Number(l.unit_factor), l.unit || bu); });
    // Barang nota yang tidak ditautkan ke produk tetap bagian dari omzet nota itu
    ns.forEach(n => { const h = H[n.nota_key], r = h.s - h.ada; if (r > 0) add({product_id: null, name: 'Barang nota tanpa tautan produk', qty: 1, unit_factor: 1, sisa: true}, h, r, null, 1, '-'); });
    return {trx, rows};
  }
  async function jual(sb, a, b){
    const g = {};
    (await penjualan(sb, a, b)).rows.forEach(l => { const id = (l.pid || 'x:' + l.name.toLowerCase()) + '|' + l.unit.toLowerCase() + '|' + l.f;
      const x = g[id] = g[id] || {n: l.name, u: l.unit, f: l.f, b: l.base, q: 0, qb: 0, o: 0, m: 0, oc: 0, no: 0, pid: l.pid};
      x.q += l.qty; x.qb += l.qb; x.o += l.net; if (l.cost === null) x.no++; else { x.m += l.cost; x.oc += l.net; } });
    const L = Object.values(g).sort((x, y) => y.o - x.o), t = L.reduce((s, x) => ({o: s.o + x.o, l: s.l + x.oc - x.m, no: s.no + x.no}), {o: 0, l: 0, no: 0});
    const out = L.map(x => { const ada = x.oc > 0 || x.m > 0, laba = x.oc - x.m;
      return {k: x.n, c: ['<b>' + esc(x.n) + '</b>', esc(x.u) + (x.f !== 1 ? '<span class="sub">isi ' + qf(x.f) + ' ' + esc(x.b || '') + '</span>' : ''), qf(x.q), x.pid ? qf(x.qb) + ' ' + esc(x.b || '') : '—', rp(x.o), ada ? rp(x.m) : '<span class="miss">Belum diisi</span>', ada ? rp(laba) + (x.no ? '<span class="sub">sebagian tanpa modal</span>' : '') : '—', ada ? pct(laba, x.oc) : '—'],
        v: [x.n, x.u, x.q, x.pid ? x.qb + ' ' + (x.b || '') : '', Math.round(x.o), ada ? Math.round(x.m) : '', ada ? Math.round(laba) : '', ada ? pct(laba, x.oc) : '']}; });
    return [out, L.length ? 'Omzet ' + rp(t.o) + ', laba kotor tercatat ' + rp(t.l) + '. Dari pesanan berstatus Selesai dan nota yang dicatat ke stok, setelah diskon.' + (t.no ? ' ' + t.no + ' baris tanpa modal tidak masuk hitungan laba.' : '') + ' Belum dikurangi biaya operasional.' : ''];
  }
  async function beli(sb, a, b){
    const ps = await fetchAll(() => sb.from('purchases').select('id').is('voided_at', null).gte('purchase_date', a).lte('purchase_date', b).order('id')).then(need);
    const ls = await per100(ps.map(p => p.id), k => sb.from('purchase_lines').select('*').in('purchase_id', k).order('id')), g = {};
    ls.forEach(l => { const id = l.product_id + '|' + l.unit.toLowerCase() + '|' + Number(l.unit_factor), x = g[id] = g[id] || {n: nama(l.product_id) || l.name, u: l.unit, f: Number(l.unit_factor), b: l.base_unit, q: 0, qb: 0, t: 0};
      x.q += Number(l.qty); x.qb += Number(l.qty) * Number(l.unit_factor); x.t += Number(l.amount); });
    const L = Object.values(g).sort((x, y) => y.t - x.t);
    const out = L.map(x => ({k: x.n, c: ['<b>' + esc(x.n) + '</b>', esc(x.u) + (x.f !== 1 ? '<span class="sub">isi ' + qf(x.f) + ' ' + esc(x.b) + '</span>' : ''), qf(x.q), '+' + qf(x.qb) + ' ' + esc(x.b), rp(x.t), rpd(x.t / x.qb) + ' per ' + esc(x.b)],
      v: [x.n, x.u, x.q, x.qb + ' ' + x.b, x.t, Math.round(x.t / x.qb * 100) / 100]}));
    return [out, L.length ? 'Total ' + rp(L.reduce((s, x) => s + x.t, 0)) + ', belum termasuk ongkir dan biaya lain. Pembelian yang dibatalkan tidak dihitung.' : ''];
  }
  function stok(){
    const out = [];
    A.P().filter(p => p.status !== 'arsip').forEach(p => unitsOf(p).forEach((u, i) => { const x = p._, n = nama(p.id), m = costFor(x.cost, u.factor), pr = isNum(u.price) && u.price > 0 ? Number(u.price) : null;
      const st = !x.track ? '—' : i ? qf(Math.floor(x.free / u.factor * 1000) / 1000) + ' ' + esc(u.unit) : qf(x.free) + ' ' + esc(u.unit) + (pecah(p, x.free) ? '<span class="sub">' + esc(pecah(p, x.free)) + '</span>' : '');
      out.push({k: n, c: ['<b>' + esc(n) + '</b>', esc(u.unit) + (i ? '' : '<span class="sub">satuan dasar</span>'), i ? qf(u.factor) + ' ' + esc(baseUnit(p)) : '1', st, m === null ? '<span class="miss">Belum diisi</span>' : rpd(m), p.kind === 'bahan' ? 'Tidak dijual' : pr === null ? '<span class="miss">Belum diatur</span>' : rp(pr), m !== null && pr !== null ? '<span class="' + (pr < m ? 'neg' : '') + '">' + pct(pr - m, pr) + '</span>' : '—'],
        v: [n, u.unit, u.factor, x.track ? Math.round(x.free / u.factor * 1000) / 1000 : '', m === null ? '' : m, pr === null ? '' : pr, m !== null && pr !== null ? pct(pr - m, pr) : '']}); }));
    return [out, out.length ? 'Keadaan sekarang. Stok per kemasan adalah stok yang sama dalam ukuran lain, bukan stok tambahan.' : ''];
  }
  async function ubah(sb, a, b){
    const {ENT, COL, nilai} = window.BPPesanan, KEY = ['factor', 'price', 'discount_price', 'buy_price', 'unit_cost', 'extra_cost', 'unit'];
    const L = await fetchAll(() => sb.from('activity_log').select('*').in('entity', ['product_units', 'products', 'product_private']).gte('at', new Date(a + 'T00:00:00').toISOString()).lte('at', new Date(b + 'T23:59:59').toISOString()).order('id', {ascending: false})).then(need);
    const out = L.map(l => { const ch = Object.entries(l.changes || {}).filter(([k]) => KEY.includes(k)).map(([k, [x, y]]) => (COL[k] || k) + (l.action === 'buat' ? ' ' + nilai(k, y) : ' ' + nilai(k, x) + ' menjadi ' + nilai(k, y)));
      if (!ch.length && !(l.entity === 'product_units' && l.action === 'hapus')) return null; const t = ch.join('; ') || 'satuan dihapus';
      return {k: l.label || '', c: [dtstr(l.at), '<b>' + esc(l.label || ENT[l.entity]) + '</b>', esc(t[0].toUpperCase() + t.slice(1))], v: [new Date(l.at).toISOString(), l.label, t]}; }).filter(Boolean);
    return [out, out.length ? 'Transaksi lama tetap memakai isi dan harga saat transaksi dibuat.' : ''];
  }

  function draw(note){
    const q = $('#rq').value.trim().toLowerCase(), hit = rows.filter(r => !q || String(r.k).toLowerCase().includes(q)), h = HEAD[tab];
    $('#rHead').innerHTML = '<tr>' + h.map(x => x.startsWith('r:') ? '<th class="r">' + x.slice(2) + '</th>' : '<th>' + x + '</th>').join('') + '</tr>';
    $('#rRows').innerHTML = hit.map(r => '<tr>' + r.c.map((c, i) => '<td' + (h[i].startsWith('r:') ? ' class="num"' : '') + '>' + c + '</td>').join('') + '</tr>').join('')
      || '<tr><td colspan="' + h.length + '" class="empty"><b>' + (rows.length ? 'Tidak ada yang cocok' : 'Belum ada data') + '</b>' + (rows.length ? 'Ubah pencarian.' : tab === 'stok' ? 'Tambah produk dulu.' : 'Tidak ada catatan di rentang tanggal ini.') + '</td></tr>';
    if (note !== undefined) $('#rNote').textContent = note;
  }
  async function load(){
    const my = ++seq, sb = A.sb(), a = $('#rFrom').value || '2000-01-01', b = $('#rTo').value || '2999-12-31';
    $$('#rTabs button').forEach(x => x.setAttribute('aria-pressed', x.dataset.t === tab)); $$('#sRep .date').forEach(e => e.hidden = tab === 'stok');
    try { const [r, n] = await {jual, beli, stok, ubah}[tab](sb, a, b); if (my === seq){ rows = r; draw(n); } }
    catch (e){ if (my !== seq) return; rows = []; draw(''); $('#rRows').innerHTML = '<tr><td colspan="8" class="empty"><b>Laporan belum bisa dimuat</b>Periksa internet, lalu pilih laporannya lagi.</td></tr>'; }
  }
  window.BPLaporan = {penjualan,
    show(k){ if (k === 'laporan') load(); },
    bind(){
      $('#rTabs').innerHTML = Object.entries(TAB).map(([k, v]) => '<button type="button" data-t="' + k + '">' + v + '</button>').join('');
      const d = new Date(); $('#rFrom').value = isoDate(new Date(d.getFullYear(), d.getMonth(), 1)); $('#rTo').value = isoDate(d);
      $('#rTabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b){ tab = b.dataset.t; load(); } };
      ['rFrom', 'rTo'].forEach(i => $('#' + i).addEventListener('change', load)); $('#rq').addEventListener('input', () => draw());
      $('#rCsv').onclick = () => A.download('laporan-' + tab + '-' + isoDate(Date.now()) + '.csv', [HEAD[tab].map(x => x.replace('r:', '')).join(',')].concat(rows.map(r => r.v.map(A.csvCell).join(','))).join('\n'));
    }
  };
})();
