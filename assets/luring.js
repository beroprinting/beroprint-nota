/* BeroPrint: admin tanpa internet
   1. Salinan data usaha disimpan di IndexedDB perangkat ini (hanya setelah login admin, dihapus saat keluar).
   2. Saat putus, bacaan dijawab dari salinan itu dan transaksi masuk antrean.
   3. Saat tersambung, antrean dikirim berurutan. Setiap transaksi membawa kunci unik yang dikenali
      fungsi database, jadi kiriman ulang tidak pernah tercatat dua kali.
   4. Yang ditolak server (diubah perangkat lain, stok kurang, lebih bayar) tidak dibuang dan tidak
      menimpa: ditandai "perlu diperiksa" dan pemilik yang memutuskan. */
(function(){
  'use strict';
  const C = window.BP_CONFIG || {}, REST = String(C.supabaseUrl || '').replace(/\/$/, '') + '/rest/v1/';
  const PK = {products:'id', product_private:'product_id', product_units:'id', categories:'id', suppliers:'id', units:'id', stock_movements:'id', customers:'id', orders:'id', order_lines:'id',
    order_payments:'id', order_files:'id', purchases:'id', purchase_lines:'id', purchase_payments:'id', nota_sales:'nota_key', nota_sale_lines:'id', nota_payments:'id', cash_entries:'id', notas:'id', admins:'user_id'};
  const REL = {'order_payments.orders':'order_id', 'nota_payments.nota_sales':'nota_key', 'purchase_payments.purchases':'purchase_id'};
  const BUTUH = 'Bagian ini perlu internet. Coba lagi setelah tersambung.';
  const isNum = v => v !== null && v !== undefined && v !== '' && !isNaN(Number(v));
  const bulat = (v, d) => { const k = Math.pow(10, d || 0), x = Number(v) * k; return Math.sign(x) * Math.round(Math.abs(x) + 1e-7) / k; };
  const uuid = () => crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); });
  const bersih = v => { const s = String(v ?? '').trim(); return s || null; };
  const rapi = n => String(bulat(n, 3));

  /* ================= Mesin: meniru fungsi database di atas salinan lokal =================
     Hanya untuk tampilan selama antre. Hasil resminya selalu dari server. */
  const galat = (message, details) => Object.assign(new Error(message), {bp: true, details: details || null});
  let nomor = 0;
  class Data {
    constructor(asal){ this.t = {}; for (const k in PK) this.t[k] = new Map(asal ? asal.t[k] : []); }
    get(t, id){ return this.t[t].get(String(id)); }
    all(t){ return [...this.t[t].values()]; }
    put(t, row){ const id = String(row[PK[t]]); this.t[t].set(id, Object.assign({}, this.t[t].get(id), row)); return this.t[t].get(id); }
    del(t, id){ this.t[t].delete(String(id)); }
  }
  function mutasi(d, at, m){
    if (!d.get('product_private', m.product_id)) d.put('product_private', {product_id: m.product_id, track_stock: true, stock_qty: 0, reserved_qty: 0, unit_cost: null});
    const pp = d.get('product_private', m.product_id), tahan = m.kind === 'pesan' || m.kind === 'lepas_pesan';
    if (m.kind === 'rusak' && !isNum(m.unit_cost) && isNum(pp.unit_cost)) m.unit_cost = Number(pp.unit_cost) + (Number(pp.extra_cost) || 0);
    const n = d.put('product_private', tahan ? {product_id: m.product_id, reserved_qty: bulat(Number(pp.reserved_qty || 0) + m.qty, 3)} : {product_id: m.product_id, stock_qty: bulat(Number(pp.stock_qty || 0) + m.qty, 3)});
    return d.put('stock_movements', Object.assign({id: 9e15 + (++nomor), unit_cost: null, unit_price: null, reason: null, nota_key: null, nota_no: null, order_id: null, purchase_id: null, client_key: null, happened_at: at, created_at: at, stock_after: n.stock_qty, _antre: true}, m));
  }
  function stokPesanan(d, at, id, izin){
    const o = d.get('orders', id), why = {batal: 'Pesanan dibatalkan', selesai: 'Pesanan selesai'}[o.status] || 'Pesanan', B = {}, A = {}, kurang = [];
    d.all('order_lines').filter(l => l.order_id === id && l.product_id).forEach(l => { const b = B[l.product_id] = B[l.product_id] || {q: 0, amt: 0, c: 0, ada: true}; b.q += l.qty * l.measure * l.unit_factor; b.amt += l.amount; if (l.cost_total === null) b.ada = false; else b.c += l.cost_total; });
    d.all('stock_movements').filter(m => m.order_id === id).forEach(m => { const a = A[m.product_id] = A[m.product_id] || {tahan: 0, keluar: 0}; if (m.kind === 'pesan' || m.kind === 'lepas_pesan') a.tahan += Number(m.qty); else a.keluar -= Number(m.qty); });
    [...new Set(Object.keys(B).concat(Object.keys(A)))].sort().forEach(pid => {
      const pp = d.get('product_private', pid) || {track_stock: true, stock_qty: 0, reserved_qty: 0}, b = B[pid], a = A[pid] || {tahan: 0, keluar: 0}, q = b ? bulat(b.q, 3) : 0, lacak = pp.track_stock || A[pid];
      const mt = lacak && o.status !== 'selesai' && o.status !== 'batal' ? q : 0, mk = lacak && o.status === 'selesai' ? q : 0, st = Number(pp.stock_qty), rs = Number(pp.reserved_qty), nm = (d.get('products', pid) || {}).name;
      const tahan = bulat(a.tahan, 3), keluar = bulat(a.keluar, 3);
      if (mt + mk > tahan + keluar && bulat(st - rs - (mt + mk - tahan - keluar), 3) < 0) kurang.push({product_id: pid, name: nm, stok: Math.max(0, bulat(st - rs + tahan + keluar, 3)), perlu: mt + mk});
      else if (mk > keluar && bulat(st - (mk - keluar), 3) < 0) kurang.push({product_id: pid, name: nm, stok: bulat(st + keluar, 3), perlu: mk});
      if (mt !== tahan) mutasi(d, at, {product_id: pid, kind: mt > tahan ? 'pesan' : 'lepas_pesan', qty: bulat(mt - tahan, 3), reason: why, order_id: id, nota_no: o.no});
      if (mk !== keluar){ mutasi(d, at, {product_id: pid, kind: mk > keluar ? 'jual' : 'batal_jual', qty: bulat(keluar - mk, 3), unit_price: b && q ? bulat(b.amt / q, 2) : null, unit_cost: b && q && b.ada ? bulat(b.c / q, 2) : null, reason: why, order_id: id, nota_no: o.no});
        if (mk > keluar) d.put('product_private', {product_id: pid, last_sold_at: at}); }
    });
    if (kurang.length && !izin) throw galat('STOK_KURANG', JSON.stringify(kurang));
  }
  const terbayar = (d, id) => d.all('order_payments').filter(p => p.order_id === id && !p.voided_at).reduce((s, p) => s + (p.kind === 'bayar' ? 1 : -1) * Number(p.amount), 0);
  const notaBayar = (d, k, s) => d.all('nota_payments').filter(p => p.nota_key === k && !p.voided_at && (!s || p.source === s)).reduce((a, p) => a + Number(p.amount), 0);
  const sementara = (pre, tgl, id) => pre + '-' + String(tgl).slice(2, 7).replace('-', '') + '-S' + String(id).slice(0, 4).toUpperCase();
  const F = {
    save_order(d, at, a){
      const id = a.p_id, o = d.get('orders', id), p = a.p_order; if (!a.p_lines || !a.p_lines.length) throw galat('Isi minimal satu barang');
      if (o && o.rev !== (a.p_rev ?? 1)) throw galat('KONFLIK: pesanan ' + o.no + ' sudah diubah dari perangkat atau tab lain');
      if (o && o.status === 'batal') throw galat('Pesanan yang dibatalkan tidak bisa diubah');
      if (!o && a.p_rev !== null) throw galat('Pesanan tidak ditemukan');
      if (p.customer_id && !d.get('customers', p.customer_id)) d.put('customers', {id: p.customer_id, name: p.customer_name, phone: bersih(p.customer_phone), address: null, notes: null, active: true, created_at: at, updated_at: at, _antre: true});
      const lama = {}; d.all('order_lines').filter(l => l.order_id === id).forEach(l => { lama[l.id] = l; d.del('order_lines', l.id); });
      let sub = 0; const nama = [];
      a.p_lines.forEach((e, k) => { const f = Number(e.unit_factor ?? 1), q = Number(e.qty), m = e.length_m === null || e.length_m === undefined ? 1 : bulat(e.length_m * e.width_m, 6), amt = bulat(q * bulat((e.unit_price || 0) * m)) + (e.design_fee || 0); sub += amt;
        nama.push(e.name.trim() + (q !== 1 || f !== 1 ? ' ×' + rapi(q) + (f !== 1 ? ' ' + String(e.unit || '').trim() : '') : ''));
        const pr = e.product_id && d.get('products', e.product_id), ol = lama[e.id];
        d.put('order_lines', {id: e.id, order_id: id, line_no: k + 1, product_id: e.product_id || null, name: e.name.trim(), unit: bersih(e.unit), unit_factor: f, base_unit: ol && ol.product_id === (e.product_id || null) && ol.unit === bersih(e.unit) && Number(ol.unit_factor) === f ? ol.base_unit : pr ? bersih(pr.unit) || 'pcs' : null, spec: e.spec || {}, length_m: e.length_m ?? null, width_m: e.width_m ?? null, measure: m, qty: q,
          unit_price: e.unit_price || 0, design_fee: e.design_fee || 0, amount: amt, unit_cost: e.unit_cost ?? null, cost_total: isNum(e.unit_cost) ? bulat(e.unit_cost * m * q) : null, note: bersih(e.note)}); });
      const disc = p.discount || 0; if (disc < 0 || disc > sub) throw galat('Diskon tidak boleh lebih besar dari subtotal');
      const dasar = o || {id, no: sementara('PS', p.order_date, id), status: p.direct ? 'selesai' : 'baru', direct: !!p.direct, paid: 0, rev: 0, cancel_reason: null, cancelled_at: null, completed_at: p.direct ? at : null, created_at: at};
      d.put('orders', Object.assign({}, dasar, {order_date: p.order_date, due_date: p.due_date || null, customer_id: p.customer_id || null, customer_name: bersih(p.customer_name), customer_phone: bersih(p.customer_phone), subtotal: sub, discount: disc, total: sub - disc, notes: bersih(p.notes), summary: nama.join(', '), rev: dasar.rev + 1, updated_at: at, _antre: true}));
      if (a.p_payment && a.p_payment.amount > 0) F.add_order_payment(d, at, {p_key: a.p_payment.id, p_order: id, p_kind: 'bayar', p_amount: a.p_payment.amount, p_method: a.p_payment.method, p_date: a.p_payment.paid_on || p.order_date, p_note: a.p_payment.note});
      stokPesanan(d, at, id, a.p_allow_negative); return d.get('orders', id);
    },
    set_order_status(d, at, a){
      const o = d.get('orders', a.p_id), s = a.p_status; if (!o) throw galat('Pesanan tidak ditemukan'); if (o.status === s) return o;
      if (s === 'batal' && !bersih(a.p_reason)) throw galat('Alasan pembatalan wajib diisi');
      d.put('orders', {id: o.id, status: s, rev: o.rev + 1, updated_at: at, completed_at: s === 'selesai' ? at : null, cancelled_at: s === 'batal' ? at : null, cancel_reason: s === 'batal' ? a.p_reason.trim() : null, _antre: true});
      stokPesanan(d, at, o.id, a.p_allow_negative); return d.get('orders', o.id);
    },
    add_order_payment(d, at, a){
      const o = d.get('orders', a.p_order); if (!o) throw galat('Pesanan tidak ditemukan'); if (d.get('order_payments', a.p_key)) return o;
      if (a.p_kind === 'bayar'){ if (o.status === 'batal') throw galat('Pesanan sudah dibatalkan'); if (a.p_amount > o.total - o.paid) throw galat('LEBIH_BAYAR: sisa tagihan hanya ' + Math.max(0, o.total - o.paid)); }
      else if (a.p_amount > o.paid) throw galat('Uang yang pernah diterima hanya ' + o.paid);
      d.put('order_payments', {id: a.p_key, order_id: o.id, kind: a.p_kind, amount: a.p_amount, method: a.p_method, paid_on: a.p_date, note: bersih(a.p_note), voided_at: null, void_reason: null, created_at: at});
      return d.put('orders', {id: o.id, paid: terbayar(d, o.id), updated_at: at, _antre: true});
    },
    void_order_payment(d, at, a){
      const b = d.get('order_payments', a.p_id); if (!b) throw galat('Pembayaran tidak ditemukan');
      if (!b.voided_at) d.put('order_payments', {id: b.id, voided_at: at, void_reason: a.p_reason.trim()});
      const n = terbayar(d, b.order_id); if (n < 0) throw galat('Batalkan dulu catatan pengembalian uangnya');
      return d.put('orders', {id: b.order_id, paid: n, updated_at: at, _antre: true});
    },
    save_purchase(d, at, a){
      const p = a.p_data, id = a.p_id; if (d.get('purchases', id)) return d.get('purchases', id);
      const sn = bersih(p.supplier_name); let sup = sn && d.all('suppliers').find(s => s.name.trim().toLowerCase() === sn.toLowerCase());
      if (sn && !sup) sup = d.put('suppliers', {id: uuid(), name: sn, active: true, created_at: at, _antre: true});
      const no = sementara('PB', p.purchase_date, id), H = {}, nm = []; let sub = 0;
      a.p_lines.forEach((e, k) => { const pr = d.get('products', e.product_id); if (!pr) throw galat('Produk nomor ' + (k + 1) + ' tidak ditemukan'); const q = Number(e.qty), f = Number(e.unit_factor ?? 1), un = bersih(e.unit) || bersih(pr.unit) || 'pcs', amt = bulat(q * e.unit_cost); sub += amt; nm.push(e.name + ' ×' + rapi(q) + ' ' + un);
        d.put('purchase_lines', {id: 9e15 + (++nomor), purchase_id: id, line_no: k + 1, product_id: pr.id, name: e.name, unit: un, unit_factor: f, base_unit: bersih(pr.unit) || 'pcs', qty: q, unit_cost: e.unit_cost, amount: amt});
        mutasi(d, at, {product_id: pr.id, kind: 'masuk', qty: bulat(q * f, 3), unit_cost: bulat(e.unit_cost / f, 2), reason: 'Pembelian' + (sup ? ' dari ' + sup.name : ''), purchase_id: id, nota_no: no});
        const h = H[pr.id] = H[pr.id] || {a: 0, q: 0}; h.a += amt; h.q += q * f; });
      if (a.p_update_cost) for (const k in H) d.put('product_private', {product_id: k, unit_cost: bulat(H[k].a / H[k].q, 2)});
      const ex = p.extra_cost || 0;
      d.put('purchases', {id, no, supplier_id: sup ? sup.id : null, supplier_name: sup ? sup.name : null, purchase_date: p.purchase_date, invoice_no: bersih(p.invoice_no), extra_cost: ex, notes: bersih(p.notes), subtotal: sub, total: sub + ex, paid: 0, summary: nm.join(', '), voided_at: null, void_reason: null, created_at: at, updated_at: at, _antre: true});
      if (a.p_payment && a.p_payment.amount > 0) F.add_purchase_payment(d, at, {p_key: a.p_payment.id, p_purchase: id, p_amount: a.p_payment.amount, p_method: a.p_payment.method, p_date: a.p_payment.paid_on || p.purchase_date, p_note: a.p_payment.note});
      return d.get('purchases', id);
    },
    add_purchase_payment(d, at, a){
      const b = d.get('purchases', a.p_purchase); if (!b) throw galat('Pembelian tidak ditemukan'); if (d.get('purchase_payments', a.p_key)) return b;
      if (b.voided_at) throw galat('Pembelian sudah dibatalkan'); if (a.p_amount > b.total - b.paid) throw galat('LEBIH_BAYAR: sisa utang hanya ' + (b.total - b.paid));
      d.put('purchase_payments', {id: a.p_key, purchase_id: b.id, amount: a.p_amount, method: a.p_method, paid_on: a.p_date, note: bersih(a.p_note), voided_at: null, void_reason: null, created_at: at});
      return d.put('purchases', {id: b.id, paid: Number(b.paid) + a.p_amount, updated_at: at, _antre: true});
    },
    add_stock_movement(d, at, a){
      const k = a.p_kind, n = Number(a.p_qty), q = k === 'koreksi' ? n : ['masuk', 'stok_awal', 'retur', 'pesan'].includes(k) ? Math.abs(n) : -Math.abs(n), pp = d.get('product_private', a.p_product) || {stock_qty: 0, reserved_qty: 0};
      const ada = d.all('stock_movements').find(m => m.client_key && m.client_key === a.p_key); if (ada) return ada;
      if (k === 'lepas_pesan'){ const h = d.all('stock_movements').filter(m => m.product_id === a.p_product && m.order_id && /pesan$/.test(m.kind)).reduce((s, m) => s + Number(m.qty), 0), bebas = Number(pp.reserved_qty) - h; if (bebas + q < 0) throw galat('Stok yang ditahan manual hanya ' + bebas + '. Sisanya ditahan pesanan, ubah lewat halaman Pesanan'); }
      if (!/pesan$/.test(k) && q < 0 && Number(pp.stock_qty) + q < 0 && !a.p_allow_negative) throw galat('STOK_KURANG: stok sekarang ' + pp.stock_qty);
      return mutasi(d, at, {product_id: a.p_product, kind: k, qty: bulat(q, 3), unit_cost: a.p_unit_cost ?? null, reason: bersih(a.p_reason), happened_at: a.p_happened_at || at, client_key: a.p_key});
    },
    save_cash_entry(d, at, a){
      const c = d.get('cash_entries', a.p_id), v = a.p_data;
      if (c && !c.voided_at && [c.kind, bersih(c.category), Number(c.amount), c.method, c.entry_date, bersih(c.note)].join('|') === [v.kind, bersih(v.category), Number(v.amount), v.method, v.entry_date, bersih(v.note)].join('|')) return c; // isi sama: server juga tidak menaikkan versi
      if (c && c.voided_at) throw galat('Catatan ini sudah dibatalkan');
      if (c && c.rev !== a.p_rev) throw galat('KONFLIK: catatan ini sudah diubah dari perangkat lain'); if (!c && a.p_rev !== null) throw galat('Catatan tidak ditemukan');
      return d.put('cash_entries', Object.assign(c ? {} : {created_at: at, voided_at: null, void_reason: null}, {id: a.p_id, kind: v.kind, category: bersih(v.category), amount: Number(v.amount), method: v.method, entry_date: v.entry_date, note: bersih(v.note), rev: c ? c.rev + 1 : 1, updated_at: at, _antre: true}));
    },
    void_cash_entry(d, at, a){ const c = d.get('cash_entries', a.p_id); if (!c) throw galat('Catatan tidak ditemukan'); return c.voided_at ? c : d.put('cash_entries', {id: c.id, voided_at: at, void_reason: a.p_reason.trim(), rev: c.rev + 1, _antre: true}); },
    post_nota_sale(d, at, a){
      const k = a.p_key, old = d.get('nota_sales', k), L = d.all('nota_sale_lines').filter(l => l.nota_key === k), Q = {}, kurang = [], hidup = old && !old.voided_at;
      const tanda = l => [l.line_no ?? l.line, l.product_id, Number(l.qty), Number(l.unit_price ?? l.price), bersih(l.unit) || '', Number(l.unit_factor ?? l.factor ?? 1)].join('|');
      const kepala = {nota_key: k, nota_no: a.p_no, nota_date: a.p_date, subtotal: a.p_subtotal, discount: a.p_discount, total: a.p_total, pay_status: a.p_pay_status, updated_at: at, _antre: true};
      if (hidup && L.map(tanda).sort().join() === a.p_lines.map(tanda).sort().join()){ d.put('nota_sales', kepala); return {status: 'sama'}; }
      const lacak = p => (d.get('product_private', p) || {}).track_stock;
      if (hidup) L.forEach(l => { if (lacak(l.product_id)) mutasi(d, at, {product_id: l.product_id, kind: 'batal_jual', qty: bulat(l.qty * l.unit_factor, 3), reason: 'Nota diperbarui', nota_key: k, nota_no: old.nota_no}); });
      L.forEach(l => d.del('nota_sale_lines', l.id));
      d.put('nota_sales', Object.assign({posted_at: at, paid: null}, old, kepala, {voided_at: null, void_reason: null}));
      a.p_lines.forEach(l => { const f = Number(l.factor ?? 1), pp = d.get('product_private', l.product_id) || {}, pr = d.get('products', l.product_id) || {};
        d.put('nota_sale_lines', {id: 9e15 + (++nomor), nota_key: k, line_no: l.line, product_id: l.product_id, name: l.name || '', unit: bersih(l.unit), unit_factor: f, base_unit: bersih(pr.unit) || 'pcs', qty: Number(l.qty), unit_price: l.price, unit_cost: isNum(pp.unit_cost) ? bulat((Number(pp.unit_cost) + (Number(pp.extra_cost) || 0)) * f, 2) : null});
        Q[l.product_id] = bulat((Q[l.product_id] || 0) + l.qty * f, 3); });
      for (const p in Q) if (lacak(p)){ const st = Number(d.get('product_private', p).stock_qty); if (st - Q[p] < 0) kurang.push({product_id: p, name: (d.get('products', p) || {}).name, stok: st, perlu: Q[p]}); }
      if (kurang.length && !a.p_allow_negative) throw galat('STOK_KURANG', JSON.stringify(kurang));
      a.p_lines.forEach(l => { if (lacak(l.product_id)) mutasi(d, at, {product_id: l.product_id, kind: 'jual', qty: -bulat(l.qty * (l.factor ?? 1), 3), unit_price: bulat(l.price / (l.factor ?? 1), 2), reason: 'Penjualan nota', nota_key: k, nota_no: a.p_no}); if (d.get('product_private', l.product_id)) d.put('product_private', {product_id: l.product_id, last_sold_at: at}); });
      return {status: hidup ? 'diperbarui' : 'tercatat', kurang};
    },
    void_nota_sale(d, at, a){
      const o = d.get('nota_sales', a.p_key); if (!o) return {status: 'tidak_ada'}; if (o.voided_at) return {status: 'sudah_batal'};
      d.all('nota_sale_lines').filter(l => l.nota_key === a.p_key).forEach(l => { if ((d.get('product_private', l.product_id) || {}).track_stock) mutasi(d, at, {product_id: l.product_id, kind: 'batal_jual', qty: bulat(l.qty * l.unit_factor, 3), reason: bersih(a.p_reason) || 'Nota dibatalkan', nota_key: a.p_key, nota_no: o.nota_no}); });
      d.all('nota_payments').filter(p => p.nota_key === a.p_key && !p.voided_at).forEach(p => d.put('nota_payments', {id: p.id, voided_at: at, void_reason: bersih(a.p_reason) || 'Nota dibatalkan'}));
      d.put('nota_sales', {nota_key: a.p_key, voided_at: at, void_reason: bersih(a.p_reason), paid: o.paid === null || o.paid === undefined ? null : 0, updated_at: at}); return {status: 'dibatalkan'};
    },
    set_nota_paid(d, at, a){
      const n = d.get('nota_sales', a.p_key); if (!n || n.voided_at) throw galat('Nota belum dicatat');
      const vn = notaBayar(d, a.p_key, 'nota'), va = notaBayar(d, a.p_key), baru = (amt, met, on) => d.put('nota_payments', {id: uuid(), nota_key: a.p_key, source: 'nota', amount: amt, method: met, paid_on: on, note: null, voided_at: null, void_reason: null, created_at: at});
      if (a.p_paid > vn){ const x = Math.min(a.p_paid - vn, n.total - va); if (x > 0) baru(x, a.p_method, va === 0 ? n.nota_date : a.p_date); }
      else { let x = vn - a.p_paid; for (const y of d.all('nota_payments').filter(p => p.nota_key === a.p_key && p.source === 'nota' && !p.voided_at).reverse()){ if (x <= 0) break; d.put('nota_payments', {id: y.id, voided_at: at, void_reason: 'Jumlah di nota diubah'}); if (y.amount > x) baru(y.amount - x, y.method, y.paid_on); x -= y.amount; } }
      const p = notaBayar(d, a.p_key); d.put('nota_sales', {nota_key: a.p_key, paid: p}); return p;
    },
    add_nota_payment(d, at, a){
      const n = d.get('nota_sales', a.p_key); if (!n) throw galat('Nota tidak ditemukan'); if (d.get('nota_payments', a.p_id)) return n.paid; if (n.voided_at) throw galat('Nota sudah dibatalkan');
      const v = notaBayar(d, a.p_key); if (a.p_amount > n.total - v) throw galat('LEBIH_BAYAR: sisa tagihan hanya ' + Math.max(0, n.total - v));
      d.put('nota_payments', {id: a.p_id, nota_key: a.p_key, source: 'admin', amount: a.p_amount, method: a.p_method, paid_on: a.p_date, note: bersih(a.p_note), voided_at: null, void_reason: null, created_at: at});
      d.put('nota_sales', {nota_key: a.p_key, paid: v + a.p_amount}); return v + a.p_amount;
    },
    // Tulisan langsung ke tabel yang boleh saat putus: pelanggan, dan modal dari form stok masuk
    tabel(d, at, a){ if (!a.baru && !d.get(a.t, a.id)) throw galat('Data tidak ditemukan'); return d.put(a.t, Object.assign(a.baru ? {active: true, created_at: at} : {}, a.v, {[PK[a.t]]: a.id, updated_at: at}, a.t === 'customers' ? {_antre: true} : {})); }
  };
  // Transaksi yang saling bergantung: bila satu tertahan, lanjutannya ikut menunggu
  const INDUK = {save_order: a => 'o' + a.p_id, set_order_status: a => 'o' + a.p_id, add_order_payment: a => 'o' + a.p_order, save_purchase: a => 'b' + a.p_id, add_purchase_payment: a => 'b' + a.p_purchase, save_cash_entry: a => 'k' + a.p_id, void_cash_entry: a => 'k' + a.p_id,
    post_nota_sale: a => 'n' + a.p_key, void_nota_sale: a => 'n' + a.p_key, set_nota_paid: a => 'n' + a.p_key, add_nota_payment: a => 'n' + a.p_key, add_stock_movement: a => 's' + a.p_key, tabel: a => 't' + a.id, void_order_payment: (a, d) => 'o' + (d.get('order_payments', a.p_id) || {}).order_id};
  const rp = n => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
  const nmO = (d, id) => { const o = d.get('orders', id); return o ? (o.customer_name || 'Tanpa nama') + ' (' + o.no + ')' : ''; };
  const LABEL = {
    save_order: (a, d) => (a.p_rev === null ? a.p_order.direct ? 'Penjualan ' : 'Pesanan ' : 'Ubah pesanan ') + (a.p_order.customer_name || 'tanpa nama') + ', ' + rp((d.get('orders', a.p_id) || {}).total),
    set_order_status: (a, d) => 'Status ' + nmO(d, a.p_id) + ': ' + ({baru:'pesanan baru', menunggu_bayar:'menunggu pembayaran', menunggu_desain:'menunggu desain', produksi:'proses produksi', siap:'siap diambil', selesai:'selesai', batal:'dibatalkan'}[a.p_status]),
    add_order_payment: (a, d) => (a.p_kind === 'bayar' ? 'Pembayaran ' : 'Pengembalian ') + rp(a.p_amount) + ', ' + nmO(d, a.p_order), void_order_payment: (a, d) => 'Batalkan pembayaran ' + nmO(d, (d.get('order_payments', a.p_id) || {}).order_id),
    save_purchase: (a, d) => 'Pembelian ' + (a.p_data.supplier_name || 'tanpa supplier') + ', ' + rp((d.get('purchases', a.p_id) || {}).total), add_purchase_payment: a => 'Bayar supplier ' + rp(a.p_amount),
    add_stock_movement: (a, d) => 'Stok ' + String(a.p_kind).replace('_', ' ') + ' ' + rapi(a.p_qty) + ', ' + ((d.get('products', a.p_product) || {}).name || 'produk'),
    save_cash_entry: a => 'Catatan uang ' + rp(a.p_data.amount) + (a.p_data.category ? ', ' + a.p_data.category : ''), void_cash_entry: () => 'Batalkan catatan uang',
    post_nota_sale: a => 'Nota ' + a.p_no + ' ke stok', void_nota_sale: () => 'Batalkan catatan nota', set_nota_paid: a => 'Uang nota ' + rp(a.p_paid), add_nota_payment: a => 'Pembayaran nota ' + rp(a.p_amount),
    tabel: a => a.t === 'customers' ? 'Pelanggan ' + (a.v.name || '') : 'Modal produk ' + rp(a.v.unit_cost)};

  /* ================= Penyimpanan ================= */
  let dbp = null;
  const db = () => dbp || (dbp = new Promise((ok, no) => { const r = indexedDB.open('beroprint-admin', 1); r.onupgradeneeded = () => { r.result.createObjectStore('salinan'); r.result.createObjectStore('antre', {keyPath: 'seq', autoIncrement: true}); r.result.createObjectStore('catatan', {keyPath: 'n', autoIncrement: true}); };
    r.onsuccess = () => { r.result.onversionchange = () => { r.result.close(); dbp = null; }; ok(r.result); }; r.onerror = () => { dbp = null; no(r.error); }; }));
  const tx = async (toko, mode, f) => { const t = (await db()).transaction(toko, mode); let h; const q = f(...[].concat(toko).map(n => t.objectStore(n))); if (q) q.onsuccess = () => h = q.result; return new Promise((ok, no) => { t.oncomplete = () => ok(h); t.onerror = t.onabort = () => no(t.error || new Error('Penyimpanan perangkat gagal')); }); };
  // Antrean milik akun lain di perangkat yang sama tidak ditampilkan dan tidak dikirim
  const bacaAntre = () => tx('antre', 'readonly', s => s.getAll()).then(l => l.filter(o => !uid || o.uid === uid));
  const catat = (jenis, op, pesan) => tx('catatan', 'readwrite', s => { s.add({at: new Date().toISOString(), jenis, label: op ? op.label : '', pesan: pesan || ''}); const c = s.count(); c.onsuccess = () => { if (c.result > 300) s.openCursor().onsuccess = e => e.target.result && e.target.result.delete(); }; }).catch(() => {});

  let dasar = null, uid = null, segarAt = null, antre = [], hasil = null, sb = null, putus = !navigator.onLine, kirimJalan = false, perluMasuk = false, gen = 0, masuk = 0, lewati = [], dariLokal = false;
  const siapBaca = () => !!dasar;
  // Lanjutan dari transaksi yang ditolak ikut tertahan, jadi tidak dihitung sebagai menunggu dikirim
  const macetSet = () => new Set(antre.filter(o => o.st === 'gagal').map(o => o.ent));
  const tunggu = () => { const m = macetSet(); return antre.filter(o => o.st === 'tunggu' && !m.has(o.ent)); };
  // Salinan server + semua yang masih antre = keadaan yang ditampilkan
  function keadaan(){
    if (hasil) return hasil; const d = new Data(dasar);
    tunggu().forEach(o => { const c = new Data(d); try { F[o.nm](c, o.at, Object.assign({}, o.arg, {p_allow_negative: true})); d.t = c.t; } catch (_){} });
    return hasil = d;
  }
  let muat = null;
  async function ambilSalinan(){ const [m, t] = await Promise.all([tx('salinan', 'readonly', s => s.get('meta')), tx('salinan', 'readonly', s => s.get('tabel'))]);
    if (m && t){ const d = new Data(); for (const k in PK) (t[k] || []).forEach(r => d.t[k].set(String(r[PK[k]]), r)); dasar = d; uid = m.uid; segarAt = m.at; } }
  const simpanSalinan = at => { const t = {}; for (const k in PK) t[k] = dasar.all(k); return tx('salinan', 'readwrite', s => { s.put(t, 'tabel'); s.put({uid, at}, 'meta'); }); };
  const muatLokal = () => muat || (muat = (async () => {
    try { await ambilSalinan();
      antre = await bacaAntre(); hasil = null; } catch (_){}
    kabar();
  })());
  const kanal = 'BroadcastChannel' in window ? new BroadcastChannel('bp-luring') : null;
  if (kanal) kanal.onmessage = async e => { if (e.data === 'keluar'){ dasar = null; uid = null; } antre = await bacaAntre().catch(() => antre); if (e.data === 'salinan') await ambilSalinan().catch(() => {}); hasil = null; kabar(); };
  const siar = m => { try { kanal && kanal.postMessage(m); } catch (_){} };

  /* ================= Baca dari salinan (sebagian kecil PostgREST) ================= */
  const waktu = k => /(^|_)at$/.test(k);
  function cocok(v, op, x, k){
    if (op === 'is') return x === 'null' ? v === null || v === undefined : String(v) === x;
    if (v === null || v === undefined) return false;
    if (op === 'in') return (x.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g) || []).map(s => s.replace(/^"|"$/g, '')).includes(String(v));
    const a = waktu(k) ? Date.parse(v) : typeof v === 'number' ? v : String(v), b = waktu(k) ? Date.parse(x) : typeof v === 'number' ? Number(x) : x;
    return op === 'eq' ? a === b : op === 'neq' ? a !== b : op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'gt' ? a > b : op === 'lt' ? a < b : null;
  }
  function baca(t, q){
    const d = keadaan(); let rows = d.all(t); const beda = {select: 1, order: 1, limit: 1, offset: 1, on_conflict: 1, columns: 1};
    for (const [k, w] of q){ if (beda[k]) continue; const m = w.match(/^(not\.)?([a-z]+)\.([\s\S]*)$/); if (!m || cocok(1, m[2], '1', k) === null) throw new Error('kueri'); rows = rows.filter(r => cocok(r[k], m[2], m[3], k) !== !!m[1]); }
    const ur = (q.get('order') || '').split(',').filter(Boolean).map(s => s.split('.'));
    if (ur.length) rows.sort((a, b) => { for (const [k, arah] of ur){ const x = a[k], y = b[k], nx = x === null || x === undefined, ny = y === null || y === undefined; let c = nx && ny ? 0 : nx ? 1 : ny ? -1 : waktu(k) ? Date.parse(x) - Date.parse(y) : typeof x === 'string' ? x.localeCompare(y, 'id') : x - y; if (c) return arah === 'desc' ? -c : c; } return 0; });
    const o = +(q.get('offset') || 0), l = q.get('limit'); rows = rows.slice(o, l === null ? undefined : o + +l);
    const pilih = (q.get('select') || '*').match(/[^,(]+(?:\([^)]*\))?/g).map(s => s.trim());
    if (pilih.length === 1 && pilih[0] === '*') return rows.map(r => Object.assign({}, r));
    return rows.map(r => { const h = {}; pilih.forEach(s => { let m;
      if (s === '*') return Object.assign(h, r);
      if ((m = s.match(/^(\w+)\(([^)]*)\)$/))){ const fk = REL[t + '.' + m[1]]; if (!fk) throw new Error('kueri'); const p = d.get(m[1], r[fk]); h[m[1]] = p ? Object.fromEntries(m[2].split(',').map(c => [c, p[c] ?? null])) : null; return; }
      const [nm, jalur] = s.includes(':') ? s.split(/:(.*)/) : [null, s], ps = jalur.split(/->>?/); h[nm || ps[ps.length - 1]] = ps.reduce((v, k) => v === null || v === undefined ? null : v[k] ?? null, r); });
      if (r._antre) h._antre = true; return h; });
  }

  /* ================= Pengganti fetch untuk klien Supabase ================= */
  const jawab = (isi, st) => new Response(st === 204 ? null : JSON.stringify(isi), {status: st || 200, headers: {'Content-Type': 'application/json'}});
  const tolak = (e, st) => jawab({message: e.message, details: e.details || null, hint: null, code: 'P0001'}, st || 400);
  const jaringan = e => e && (e.name === 'TypeError' || e.name === 'AbortError' || e.name === 'TimeoutError');
  async function ambil(input, init, ms){ // batas waktu: sinyal lemah diperlakukan sama dengan putus
    const c = new AbortController(), t = setTimeout(() => c.abort(), ms), s = init && init.signal; if (s) s.addEventListener('abort', () => c.abort());
    try { const r = await fetch(input, Object.assign({}, init, {signal: c.signal})), b = await r.arrayBuffer(); return new Response(r.status === 204 || r.status === 304 ? null : b, {status: r.status, statusText: r.statusText, headers: r.headers}); } finally { clearTimeout(t); } }
  function keOnline(v){ if (putus === !v) return; putus = !v; if (v) setTimeout(() => sinkron(), 0); else { catat('putus'); if (navigator.onLine) setTimeout(() => sinkron(), 3000); } kabar(); }
  // Tulisan yang boleh antre: {nm, arg} atau null
  function kenali(met, jalur, q, body){
    const f = jalur.match(/^rpc\/(\w+)$/);
    if (f) return F[f[1]] && f[1] !== 'tabel' ? {nm: f[1], arg: body} : null;
    if (jalur === 'customers' && met === 'POST' && body && !Array.isArray(body) && body.id){ const v = Object.assign({}, body); delete v.id; return {nm: 'tabel', arg: {t: 'customers', id: body.id, v, baru: true}}; }
    if (met !== 'PATCH') return null; const id = [...q].filter(x => x[0] !== 'columns' && x[0] !== 'select');
    if (id.length !== 1 || !/^eq\./.test(id[0][1])) return null;
    if ((jalur === 'customers' && id[0][0] === 'id') || (jalur === 'product_private' && id[0][0] === 'product_id' && Object.keys(body).join() === 'unit_cost')) return {nm: 'tabel', arg: {t: jalur, id: id[0][1].slice(3), v: body}};
    return null;
  }
  async function masukkan(k){
    const at = new Date().toISOString(), arg = JSON.parse(JSON.stringify(k.arg)); if (k.nm === 'add_stock_movement' && !arg.p_happened_at) arg.p_happened_at = at;
    antre = await bacaAntre(); hasil = null; const d0 = keadaan(), c = new Data(d0); let r;
    // rev/updated_at yang dilihat pengguna, untuk mengenali perubahan dari perangkat lain saat mengirim
    const lihat = k.nm === 'set_order_status' ? (d0.get('orders', arg.p_id) || {}).rev : k.nm === 'tabel' && !arg.baru ? arg.t === 'customers' ? (dasar.get(arg.t, arg.id) || {}).updated_at : 'c' + ((d0.get(arg.t, arg.id) || {}).unit_cost ?? '') : k.nm === 'void_cash_entry' ? (d0.get('cash_entries', arg.p_id) || {}).rev : null;
    try { r = F[k.nm](c, at, arg); } catch (e){ if (e.bp) return tolak(e); throw e; }
    const op = {nm: k.nm, arg, at, uid, ent: INDUK[k.nm](arg, c), label: LABEL[k.nm](arg, c), lihat, st: 'tunggu', coba: 0};
    try { op.seq = await tx('antre', 'readwrite', s => s.add(op)); } catch (e){ return tolak({message: 'Penyimpanan perangkat penuh atau diblokir, jadi catatan ini belum tersimpan. Kosongkan ruang atau sambungkan internet, lalu tekan lagi.'}, 507); }
    antre.push(op); hasil = null; masuk = Date.now(); siar('antre'); kabar(); return jawab(r === undefined ? null : r);
  }
  async function bpFetch(input, init){
    const url = typeof input === 'string' ? input : input.url; if (!url.startsWith(REST)) return fetch(input, init);
    await muatLokal();
    const met = ((init && init.method) || 'GET').toUpperCase(), u = new URL(url), jalur = url.slice(REST.length).split('?')[0], q = u.searchParams, hd = new Headers(init && init.headers), satu = /vnd\.pgrst\.object/.test(hd.get('Accept') || '');
    if (met === 'GET'){
      const bisa = PK[jalur] && siapBaca() && !lewati.includes(jalur) && !(jalur === 'notas' && q.get('select') === '*'); // isi nota tidak ikut disalin
      const lokal = () => { const r = baca(jalur, q); return satu ? r.length === 1 ? jawab(r[0]) : tolak({message: 'Data tidak ditemukan'}, 406) : jawab(r); };
      if (bisa && (putus || tunggu().length)){ dariLokal = true; return lokal(); }
      try { const r = await ambil(input, init, 10000); keOnline(true); return r; }
      catch (e){ if (!jaringan(e) || (init && init.signal && init.signal.aborted)) throw e; keOnline(false); if (bisa){ dariLokal = true; return lokal(); } throw new TypeError('Failed to fetch'); }
    }
    if (jalur === 'rpc/is_admin'){
      const ku = sub(hd);
      if (!putus) try { const r = await ambil(input, init, 10000); if (r.ok){ keOnline(true); const y = await r.clone().json(); if (y === true) await milik(ku); else if (y === false) await hapusSalinan(); } return r; } catch (e){ if (!jaringan(e)) throw e; keOnline(false); }
      return siapBaca() && uid && (!ku || ku === uid) ? jawab(true) : Promise.reject(new TypeError('Failed to fetch'));
    }
    let body = null; try { body = init && init.body ? JSON.parse(init.body) : null; } catch (_){}
    const k = siapBaca() ? kenali(met, jalur, q, body) : null;
    if (k && tunggu().length && !putus) await kirim();           // jaga urutan: yang lama dulu
    if (k && (putus || tunggu().length)) return masukkan(k);
    if (putus && !navigator.onLine) return tolak({message: BUTUH}, 503);
    if (!k && tunggu().length && /^(rpc\/(void_|save_product)|products|product_|orders|purchases|customers)/.test(jalur)) { await kirim(); if (tunggu().length) return tolak({message: 'Masih ada catatan yang menunggu dikirim. Tunggu sampai terkirim, lalu coba lagi.'}, 503); }
    try { const r = await ambil(input, init, 20000); keOnline(true); if (r.ok && k && dasar) terapkan(k.nm, k.arg, new Date().toISOString(), await r.clone().json().catch(() => null)); if (r.ok && !/^rpc\/(sync_nota|save_setting)$/.test(jalur)) segarkanNanti(); return r; }
    // Tidak ada jawaban: mungkin sudah sampai, mungkin belum. Kuncinya sama, jadi aman diantrekan
    catch (e){ if (!jaringan(e)) throw e; keOnline(false); if (k) return masukkan(k); return tolak({message: BUTUH}, 503); }
  }
  const sub = hd => { try { return JSON.parse(atob((hd.get('Authorization') || '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub || null; } catch (_){ return null; } };

  /* ================= Salinan data ================= */
  async function milik(ku){ if (!ku || ku === uid) return; if (uid) await hapusSalinan(); uid = ku; antre = await bacaAntre().catch(() => []); hasil = null; kabar(); }
  async function hapusSalinan(){ dasar = null; uid = null; segarAt = null; hasil = null; gen++; try { await tx('salinan', 'readwrite', s => { s.clear(); }); } catch (_){} }
  async function token(){ if (!sb) return null; const r = await sb.auth.getSession(); const s = r.data && r.data.session; return s ? {t: s.access_token, id: s.user.id} : null; }
  const kepala = t => ({apikey: C.supabaseAnonKey, Authorization: 'Bearer ' + t, 'Content-Type': 'application/json', Accept: 'application/json'});
  let segarT = null, segarJ = null;
  const segarkanNanti = () => { clearTimeout(segarT); segarT = setTimeout(segarkan, 1200); };
  function segarkan(){ return segarJ || (segarJ = segar_().finally(() => { segarJ = null; })); }
  async function segar_(){
    if (putus || tunggu().length) return false; const k = await token().catch(() => null); if (!k || (uid && k.id !== uid) || !uid) return false; const g = ++gen, out = {};
    try {
      const nama = Object.keys(PK);
      for (let i = 0; i < nama.length; i += 6) await Promise.all(nama.slice(i, i + 6).map(async t => { const a = []; for (let o = 0; ; o += 1000){ const r = await ambil(REST + t + '?select=' + (t === 'notas' ? 'id,customer,kunci:data->stok->>key' : '*') + '&order=' + PK[t] + '&limit=1000&offset=' + o, {headers: kepala(k.t)}, 20000); if (!r.ok) throw new Error(t + ' ' + r.status); const j = await r.json(); if (t === 'notas') j.forEach(n => { n.data = {stok: {key: n.kunci}}; }); a.push(...j); if (j.length < 1000) break; } out[t] = a; }));
      if (g !== gen || tunggu().length) return false; // ada perubahan di tengah jalan: salinan ini sudah basi
      const d = new Data(); for (const t in PK) out[t].forEach(r => d.t[t].set(String(r[PK[t]]), r)); const at = new Date().toISOString();
      dasar = d; segarAt = at; await simpanSalinan(at); hasil = null; muat = Promise.resolve(); siar('salinan'); kabar(); return true;
    } catch (e){ if (jaringan(e)) keOnline(false); return false; }
  }

  // Tulisan yang sudah diterima server ikut dicatat di salinan, supaya tidak hilang dari layar sebelum salinan disegarkan
  function terapkan(nm, arg, at, j){
    gen++; const c = new Data(dasar); try { F[nm](c, at, Object.assign({}, arg, {p_allow_negative: true})); } catch (_){}
    if (j && !Array.isArray(j) && j.id){ const t = /order|status/.test(nm) ? 'orders' : /purchase/.test(nm) ? 'purchases' : /cash/.test(nm) ? 'cash_entries' : null; if (t && j[t === 'cash_entries' ? 'kind' : 'no']) c.put(t, j); }
    for (const t in c.t) c.t[t].forEach((v, i) => { if (v._antre){ v = Object.assign({}, v); delete v._antre; c.t[t].set(i, v); } }); dasar = c; hasil = null;
  }

  /* ================= Pengiriman antrean ================= */
  const simpan = op => tx('antre', 'readwrite', s => { s.put(op); });
  const buangOp = seq => tx('antre', 'readwrite', s => { s.delete(seq); });
  async function minta(jalur, isi, t, met){ return ambil(REST + jalur, {method: met || 'POST', headers: Object.assign(kepala(t), met === 'POST' && !/^rpc/.test(jalur) ? {Prefer: 'resolution=merge-duplicates,return=minimal'} : {}), body: met === 'GET' ? undefined : JSON.stringify(isi)}, 20000); }
  const BENTROK = 'KONFLIK: data ini sudah diubah dari perangkat lain';
  // null = boleh dikirim, 'sudah' = tidak perlu, teks = alasan ditahan
  async function periksa(op, t){
    const a = op.arg; let tb, id, kol; if (op.paksa) return null;
    if (op.nm === 'set_order_status'){ tb = 'orders'; id = a.p_id; kol = 'id,rev,status'; } else if (op.nm === 'tabel' && !a.baru){ tb = a.t; id = a.id; kol = '*'; } else if (op.nm === 'void_cash_entry'){ tb = 'cash_entries'; id = a.p_id; kol = 'id,rev,voided_at'; } else return null;
    const r = await minta(tb + '?select=' + kol + '&' + PK[tb] + '=eq.' + id, null, t, 'GET'); if (!r.ok) return null; const x = (await r.json())[0]; if (!x) return null;
    if (op.nm === 'set_order_status') return x.status === a.p_status ? 'sudah' : x.rev !== op.lihat ? BENTROK : null;
    if (op.nm === 'void_cash_entry') return x.voided_at ? 'sudah' : x.rev !== op.lihat ? BENTROK : null;
    if (Object.keys(a.v).every(k => String(x[k] ?? '') === String(a.v[k] ?? ''))) return 'sudah';
    if (a.t === 'product_private') return 'c' + (x.unit_cost ?? '') !== op.lihat ? BENTROK : null;
    return op.lihat && !op.lanjut && x.updated_at !== op.lihat ? BENTROK : null;
  }
  let kirimP = null;
  function kirim(){ return kirimP || (kirimP = kirim_().finally(() => { kirimP = null; kirimJalan = false; kabar(); })); }
  async function kirim_(){
    await muatLokal(); antre = await bacaAntre().catch(() => antre); hasil = null; if (!tunggu().length || !navigator.onLine) return;
    const jalan = async () => {
      const k = await token().catch(() => null); if (!k){ if (navigator.onLine) perluMasuk = true; return; } perluMasuk = false; kirimJalan = true; kabar(); let ubah = false;
      const selesai = async () => { if (ubah && dasar) await simpanSalinan(segarAt).catch(() => {}); };
      for (;;){
        antre = await bacaAntre(); hasil = null; const macet = macetSet(), op = antre.find(o => o.st === 'tunggu' && o.uid === k.id && !macet.has(o.ent)); if (!op) return selesai();
        let r = null, err = null;
        try { const p = await periksa(op, k.t); if (p && p !== 'sudah') err = {message: p};
          else if (p !== 'sudah'){ const a = op.arg; r = op.nm !== 'tabel' ? await minta('rpc/' + op.nm, a, k.t) : a.baru ? await minta('customers?on_conflict=id', Object.assign({id: a.id}, a.v), k.t, 'POST') : await minta(a.t + '?' + PK[a.t] + '=eq.' + a.id, a.v, k.t, 'PATCH'); if (!r.ok) err = await r.json().catch(() => ({message: 'Server menjawab ' + r.status})); }
        } catch (e){ if (!jaringan(e)) throw e; putus = true; op.coba++; await simpan(op); catat('putus', op, 'Koneksi terputus saat mengirim, dicoba lagi nanti'); return selesai(); }
        if (err && r && (r.status === 401 || err.code === '42501' || /JWT/.test(err.message))){ perluMasuk = true; catat('tunda', op, 'Sesi login habis'); return; }
        if (err && r && (r.status >= 500 || r.status === 429)){ op.coba++; await simpan(op); catat('tunda', op, err.message); return; }
        if (err){ op.st = 'gagal'; op.err = {m: String(err.message || err), d: err.details || null, c: err.code || null}; await simpan(op); await catat('gagal', op, op.err.m); }
        else { // hasil kiriman langsung masuk salinan, supaya tidak hilang dari layar sebelum salinan disegarkan
          if (dasar){ terapkan(op.nm, op.arg, op.at, r && r.status !== 204 ? await r.clone().json().catch(() => null) : null); ubah = true; }
          await buangOp(op.seq); await catat('terkirim', op);
          if (op.nm === 'tabel') for (const o of await bacaAntre()) if (o.ent === op.ent && o.st === 'tunggu'){ o.lanjut = true; await simpan(o); } }
        antre = await bacaAntre(); hasil = null; siar('antre'); kabar();
      } };
    if (navigator.locks) await navigator.locks.request('bp-kirim', {ifAvailable: true}, l => l ? jalan() : null); else await jalan();
  }
  let sinkronP = null;
  function sinkron(){ return sinkronP || (sinkronP = (async () => {
    await muatLokal(); if (!sb) return; const ada = tunggu().length; if (putus && navigator.onLine){ // benar-benar tersambung?
      try { await ambil(REST + 'units?select=id&limit=1', {headers: kepala((await token().catch(() => null) || {}).t || C.supabaseAnonKey)}, 8000); putus = false; kabar(); } catch (_){ return; } }
    if (putus) return; await kirim(); if (!tunggu().length && await segarkan() && (ada || dariLokal)){ dariLokal = false; window.dispatchEvent(new Event('bp-luring-segar')); }
  })().finally(() => { sinkronP = null; kabar(); })); }

  /* ================= Keputusan pemilik untuk yang ditolak ================= */
  async function putuskan(seq, cara){
    const op = (await bacaAntre()).find(o => o.seq === seq); if (!op) return;
    if (cara === 'buang'){ for (const o of await bacaAntre()) if (o.seq === seq || (o.ent === op.ent && o.seq > seq)){ await buangOp(o.seq); await catat('dibuang', o, 'Dibuang oleh admin'); } }
    else {
      if (cara === 'minus') op.arg.p_allow_negative = true;
      if (cara === 'timpa'){ const k = await token().catch(() => null); if (!k) return; // versi perangkat ini dipakai, di atas versi terbaru di server
        op.paksa = true; if (isNum(op.lihat) || isNum(op.arg.p_rev)){ const tb = /order/.test(op.nm) ? 'orders' : 'cash_entries', r = await minta(tb + '?select=rev&id=eq.' + op.arg.p_id, null, k.t, 'GET').then(x => x.json()).catch(() => null); if (!r || !r[0]) return; const geser = r[0].rev - (isNum(op.lihat) ? op.lihat : op.arg.p_rev); if (isNum(op.arg.p_rev)) op.arg.p_rev += geser; if (isNum(op.lihat)) op.lihat += geser;
          for (const o of await bacaAntre()) if (o.ent === op.ent && o.seq > seq){ if (isNum(o.arg.p_rev)) o.arg.p_rev += geser; if (isNum(o.lihat)) o.lihat += geser; await simpan(o); } } }
      op.st = 'tunggu'; op.err = null; await simpan(op);
    }
    antre = await bacaAntre(); hasil = null; siar('antre'); kabar(); await sinkron();
  }
  function kabar(){ window.dispatchEvent(new Event('bp-luring')); }

  /* ================= Masuk dan keluar ================= */
  // Token kedaluwarsa tidak bisa diperbarui tanpa internet. Perangkat yang sudah pernah masuk tetap boleh membuka salinannya.
  function sesiTersimpan(){ try { const s = JSON.parse(localStorage.getItem('sb-' + new URL(C.supabaseUrl).hostname.split('.')[0] + '-auth-token')); return s && s.user && siapBaca() && s.user.id === uid ? s : null; } catch (_){ return null; } }
  function klien(opsi){
    lewati = (opsi && opsi.lewati) || []; const c = window.supabase.createClient(C.supabaseUrl, C.supabaseAnonKey, {global: {fetch: bpFetch}}), asli = c.auth.getSession.bind(c.auth); sb = c;
    c.auth.getSession = async () => { await muatLokal(); const lama = sesiTersimpan(), pakai = {data: {session: lama}, error: null};
      if (lama && (putus || !navigator.onLine)) return pakai;
      const r = await (lama ? Promise.race([asli(), new Promise(ok => setTimeout(ok, 10000, null))]) : asli());
      if (lama && (!r || (r.error && /fetch|network|retry/i.test((r.error.name || '') + r.error.message)))){ keOnline(false); return pakai; }
      return r; };
    return c;
  }
  async function keluar(){ await hapusSalinan(); try { await tx('catatan', 'readwrite', s => { s.clear(); }); } catch (_){} siar('keluar'); }
  function mulai(){ sinkron(); }
  window.addEventListener('online', () => sinkron());
  window.addEventListener('offline', () => keOnline(false));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && sb && (putus || antre.length || !segarAt || Date.now() - Date.parse(segarAt) > 9e5)) sinkron(); });
  setInterval(() => { if (sb && !document.hidden && navigator.onLine && (putus || tunggu().length || (uid && (!segarAt || Date.now() - Date.parse(segarAt) > 9e5)))) sinkron(); }, 15000);

  window.BPLuring = {klien, mulai, sinkron, keluar, putuskan,
    baruAntre: () => Date.now() - masuk < 4000, catatan: () => tx('catatan', 'readonly', s => s.getAll()).then(l => l.reverse()),
    status: () => ({putus, kirim: kirimJalan, tunggu: tunggu().length, gagal: antre.filter(o => o.st === 'gagal').length, antre: antre.slice(), at: segarAt, ada: siapBaca(), perluMasuk}), sementara, _uji: {Data, F}};
})();
