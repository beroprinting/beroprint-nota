/* BeroPrint Admin: Keuangan
   Omzet, modal, dan laba kotor diambil dari BPLaporan.penjualan (sama dengan
   Analisis dan Laporan). Uang pesanan dan pembelian dibaca dari catatan
   pembayarannya sendiri, tidak disalin, jadi tidak terhitung dua kali. */
(function(){
  'use strict';
  const A = window.BPAdmin, {$, $$, esc, rp, isNum, toInt, uuid, isoDate, dstr, fetchAll, toast, fmtMoneyInput} = A;
  const sb = () => A.sb(), T = () => window.BPPesanan;
  const BLN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  const METODE = {tunai:'Tunai', transfer:'Transfer'};
  // Catatan manual: [nama, keterangan, arah, contoh kategori]
  const JN = {
    operasional:['Biaya operasional', 'Gaji, listrik, sewa', -1, ['Gaji','Listrik','Internet dan pulsa','Sewa tempat','Transport','Perawatan mesin','Perlengkapan','Iklan']],
    produksi:['Biaya produksi tambahan', 'Yang belum masuk modal produk', -1, ['Upah borongan','Tinta','Bahan terbuang','Cetak di luar']],
    lain_keluar:['Pengeluaran lain', 'Di luar kegiatan rutin', -1, ['Administrasi bank','Pajak','Sumbangan']],
    prive:['Diambil pemilik', 'Untuk keperluan pribadi', -1, []],
    modal:['Modal dari pemilik', 'Uang pribadi masuk ke usaha', 1, ['Modal awal','Tambahan modal']],
    lain_masuk:['Pendapatan lain', 'Bukan dari penjualan barang', 1, []]};
  const GRUP = {penjualan:'Penjualan', stok:'Pembelian stok', operasional:'Biaya operasional', produksi:'Biaya produksi tambahan', lain_keluar:'Pengeluaran lain', prive:'Diambil pemilik', modal:'Modal dari pemilik', lain_masuk:'Pendapatan lain'};
  const TAB = {laba:'Laba rugi', kas:'Buku kas', piutang:'Piutang pelanggan', utang:'Utang supplier'};
  const p2 = n => String(n).padStart(2, '0'), today = () => isoDate(Date.now()), tgl = d => d ? dstr(d + 'T00:00:00') : '';
  const need = r => { if (r.error) throw r.error; return r.data; };
  const ambil = make => fetchAll(make).then(need);
  let mode = 'bulan', y, m, tab = 'laba', D = null, seq = 0;

  const rentang = () => mode === 'bulan' ? [y + '-' + p2(m + 1) + '-01', y + '-' + p2(m + 1) + '-' + p2(new Date(y, m + 1, 0).getDate())] : [y + '-01-01', y + '-12-31'];
  const nmPer = () => mode === 'bulan' ? BLN[m] + ' ' + y : 'Tahun ' + y;

  /* ================= Data ================= */
  // Bahan laba rugi satu rentang. `jual` boleh diberikan bila sudah diambil.
  async function bahan(a, b, jual){
    const [d, c, p, r] = await Promise.all([
      jual || window.BPLaporan.penjualan(sb(), a, b),
      ambil(() => sb().from('cash_entries').select('*').gte('entry_date', a).lte('entry_date', b).order('entry_date', {ascending: false}).order('created_at', {ascending: false}).order('id')),
      ambil(() => sb().from('purchases').select('id,purchase_date,subtotal,extra_cost,total').is('voided_at', null).gte('purchase_date', a).lte('purchase_date', b).order('id')),
      ambil(() => sb().from('stock_movements').select('id,qty,unit_cost,happened_at').eq('kind', 'rusak').gte('happened_at', new Date(a + 'T00:00:00').toISOString()).lte('happened_at', new Date(b + 'T23:59:59.999').toISOString()).order('id'))]);
    return {jual: d, cash: c, beli: p, rusak: r.map(x => ({date: isoDate(x.happened_at), n: isNum(x.unit_cost) ? -Number(x.qty) * Number(x.unit_cost) : null}))};
  }
  function hitung(d, a, b){
    const di = t => t >= a && t <= b, s = {omzet: 0, tanpa: 0, nTanpa: 0, hpp: 0, produksi: 0, operasional: 0, lain_keluar: 0, lain_masuk: 0, modal: 0, prive: 0, ongkir: 0, beli: 0, rusak: 0, nRusak: 0, trx: 0};
    s.trx = d.jual.trx.filter(t => di(t.date)).length;
    d.jual.rows.forEach(r => { if (!di(r.date)) return; s.omzet += r.net; if (r.cost === null){ s.tanpa += r.net; s.nTanpa++; } else s.hpp += r.cost; });
    d.cash.forEach(c => { if (!c.voided_at && di(c.entry_date)) s[c.kind] += Number(c.amount); });
    d.beli.forEach(p => { if (di(p.purchase_date)){ s.beli += Number(p.subtotal); s.ongkir += Number(p.extra_cost); } });
    d.rusak.forEach(r => { if (di(r.date)){ if (r.n === null) s.nRusak++; else s.rusak += r.n; } });
    s.kotor = s.omzet - s.tanpa - s.hpp;
    s.keluar = s.produksi + s.operasional + s.ongkir + s.rusak + s.lain_keluar;
    s.bersih = s.kotor + s.lain_masuk - s.keluar;
    return s;
  }
  // Uang yang benar-benar berpindah, dari empat sumber
  async function kas(a, b, cash){
    const [o, n, p] = await Promise.all([
      ambil(() => sb().from('order_payments').select('id,order_id,kind,amount,method,paid_on,note,orders(no,customer_name)').is('voided_at', null).gte('paid_on', a).lte('paid_on', b).order('id')),
      ambil(() => sb().from('nota_payments').select('id,nota_key,amount,method,paid_on,note,nota_sales(nota_no)').is('voided_at', null).gte('paid_on', a).lte('paid_on', b).order('id')),
      ambil(() => sb().from('purchase_payments').select('id,purchase_id,amount,method,paid_on,note,purchases(no,supplier_name)').is('voided_at', null).gte('paid_on', a).lte('paid_on', b).order('id'))]);
    return o.map(x => ({d: x.paid_on, g: 'penjualan', t: (x.kind === 'kembali' ? 'Pengembalian ' : 'Pembayaran ') + x.orders.no, s: [x.orders.customer_name, x.note], q: x.method, n: (x.kind === 'kembali' ? -1 : 1) * Number(x.amount), at: 'data-ord="' + x.order_id + '"'}))
      .concat(n.map(x => ({d: x.paid_on, g: 'penjualan', t: 'Pembayaran nota ' + x.nota_sales.nota_no, s: [x.note], q: x.method, n: Number(x.amount), at: 'data-nota="' + x.nota_key + '"'})),
        p.map(x => ({d: x.paid_on, g: 'stok', t: 'Bayar ' + x.purchases.no, s: [x.purchases.supplier_name, x.note], q: x.method, n: -Number(x.amount), at: 'data-buy="' + x.purchase_id + '"'})),
        cash.map(x => ({d: x.entry_date, g: x.kind, t: x.category || JN[x.kind][0], s: [x.category ? JN[x.kind][0] : '', x.note], q: x.method, n: JN[x.kind][2] * Number(x.amount), at: 'data-kas="' + x.id + '"', mati: x.void_reason && x.voided_at ? x.void_reason : null})))
      .sort((x, z) => x.d < z.d ? 1 : x.d > z.d ? -1 : 0);
  }
  // Uang nota: catatan lama hanya punya status, jumlahnya belum tentu diketahui
  const sisaNota = n => n.paid === null && n.pay_status === 'LUNAS' ? 0 : Math.max(0, Number(n.total) - (Number(n.paid) || 0));

  /* ================= Tampilan ================= */
  const baris = (l, n, o) => { o = o || {}; return '<div class="lr' + (o.k ? ' ' + o.k : '') + '"><span>' + l + (o.s ? '<small>' + o.s + '</small>' : '') + '</span><b' + (n < 0 && o.k ? ' class="neg"' : '') + '>' + (o.min && n > 0 ? '−' : '') + rp(n) + '</b></div>'; };
  function kartu(){
    const s = D.s, box = (h, v, t, acc) => '<div class="stat kpi' + (acc ? ' accent' : '') + '"><header>' + h + '</header><b>' + rp(v) + '</b><small>' + t + '</small></div>';
    $('#keK').innerHTML = box('Laba bersih', s.bersih, s.nTanpa ? 'Belum lengkap: ' + s.nTanpa + ' barang belum ada modalnya' : 'Setelah semua biaya', 1) + box('Omzet', s.omzet, s.trx + ' transaksi selesai')
      + box('Laba kotor', s.kotor, 'Omzet dikurangi modal barang') + box('Biaya', s.keluar, 'Belum termasuk pembelian stok ' + rp(s.beli));
  }
  function laba(){
    const s = D.s;
    let h = '<div class="row lrow"><div class="panel"><div class="phead"><h2>Laba rugi ' + nmPer() + '</h2></div>'
      + baris('Pendapatan penjualan (omzet)', s.omzet, {s: 'Pesanan selesai dan nota yang dicatat ke stok, setelah diskon'})
      + (s.nTanpa ? baris('Penjualan yang modalnya belum diisi', s.tanpa, {min: 1, s: s.nTanpa + ' barang. Labanya belum bisa dihitung, isi modalnya di Produk &amp; stok'}) : '')
      + baris('Modal barang dan biaya produksi', s.hpp, {min: 1, s: 'Dari modal tiap barang saat terjual'})
      + baris('Laba kotor', s.kotor, {k: 'jml'})
      + baris('Biaya produksi tambahan', s.produksi, {min: 1}) + baris('Biaya operasional', s.operasional, {min: 1})
      + (s.ongkir ? baris('Ongkir dan biaya pembelian', s.ongkir, {min: 1, s: 'Dari menu Pembelian'}) : '')
      + (s.rusak || s.nRusak ? baris('Barang rusak atau hilang', s.rusak, {min: 1, s: 'Nilai modal dari riwayat stok' + (s.nRusak ? '; ' + s.nRusak + ' catatan tanpa modal tidak dihitung' : '')}) : '')
      + baris('Pengeluaran lain', s.lain_keluar, {min: 1}) + (s.lain_masuk ? baris('Pendapatan lain', s.lain_masuk) : '')
      + baris(s.nTanpa ? 'Laba bersih sementara' : 'Laba bersih', s.bersih, {k: 'jml akhir'}) + '</div>'
      + '<div class="panel"><div class="phead"><h2>Bukan bagian dari laba</h2></div>'
      + baris('Pembelian stok', s.beli, {s: 'Menjadi biaya saat barangnya terjual'}) + baris('Modal dari pemilik', s.modal, {s: 'Bukan pendapatan'}) + baris('Diambil pemilik', s.prive, {s: 'Bukan biaya usaha'})
      + baris('Total modal pemilik sampai sekarang', D.modal, {k: 'jml', s: 'Semua modal masuk dikurangi yang diambil'})
      + '<p class="note">Laba tidak sama dengan uang di tangan. DP masuk ke kas lebih dulu, sedangkan omzet dihitung saat pesanan selesai. Uang yang benar-benar masuk dan keluar ada di Buku kas.</p></div></div>';
    if (mode === 'tahun'){
      const R = BLN.map((n, i) => ({i, n, s: hitung(D.b, y + '-' + p2(i + 1) + '-01', y + '-' + p2(i + 1) + '-31')})).filter(x => x.s.trx || x.s.keluar || x.s.lain_masuk || x.s.beli || x.s.modal || x.s.prive);
      h += '<div class="panel" style="margin-top:14px"><div class="phead"><h2>Per bulan</h2></div><div class="tbl"><table><thead><tr><th>Bulan</th><th class="r">Omzet</th><th class="r">Laba kotor</th><th class="r">Biaya</th><th class="r">Laba bersih</th></tr></thead><tbody>'
        + (R.map(x => '<tr><td><button class="link" type="button" data-kbln="' + x.i + '">' + x.n + '</button></td>' + ['omzet', 'kotor', 'keluar', 'bersih'].map(k => '<td class="num r' + (x.s[k] < 0 ? ' neg' : '') + '">' + rp(x.s[k]) + '</td>').join('') + '</tr>').join('') || '<tr><td colspan="5" class="empty"><b>Belum ada catatan</b>Pilih tahun lain atau catat transaksi dulu.</td></tr>') + '</tbody></table></div></div>';
    }
    $('#keB').innerHTML = h;
  }
  let fJ = '', fM = '';
  function buku(){
    const all = D.kas.filter(x => !x.mati), masuk = all.filter(x => x.n > 0).reduce((s, x) => s + x.n, 0), keluar = -all.filter(x => x.n < 0).reduce((s, x) => s + x.n, 0);
    const per = k => all.filter(x => x.q === k).reduce((s, x) => s + x.n, 0);
    const L = D.kas.filter(x => (!fJ || x.g === fJ) && (!fM || x.q === fM)), T0 = L.filter(x => !x.mati).reduce((s, x) => s + x.n, 0);
    const sel = (id, l, o, v) => '<label class="sel"><span class="sr">' + l + '</span><select id="' + id + '">' + Object.entries(o).map(([k, n]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>';
    $('#keB').innerHTML = '<div class="panel"><div class="jcards kasr">' + [['Uang masuk', masuk, ''], ['Uang keluar', keluar, ''], ['Selisih', masuk - keluar, 'Tunai ' + rp(per('tunai')) + ' · Transfer ' + rp(per('transfer'))]].map(x => '<div class="jcard"><span>' + x[0] + '</span><b' + (x[1] < 0 ? ' class="neg"' : '') + '>' + rp(x[1]) + '</b><small>' + (x[2] || nmPer()) + '</small></div>').join('') + '</div>'
      + '<div class="filters">' + sel('keFJ', 'Jenis', Object.assign({'': 'Semua jenis'}, GRUP), fJ) + sel('keFM', 'Metode', Object.assign({'': 'Tunai dan transfer'}, METODE), fM) + '</div>'
      + '<div class="tbl"><table class="ptable ktable"><thead><tr><th>Keterangan</th><th>Tanggal</th><th>Jenis</th><th>Metode</th><th class="r">Jumlah</th></tr></thead><tbody>'
      + (L.slice(0, 300).map(x => '<tr tabindex="0" ' + x.at + (x.mati ? ' class="mati"' : '') + '><td><b>' + esc(x.t) + '</b><span class="sub">' + esc((x.mati ? 'Dibatalkan: ' + x.mati : x.s.filter(Boolean).join(' · '))) + '</span></td><td class="nowrap">' + tgl(x.d) + '</td><td>' + GRUP[x.g] + '</td><td>' + METODE[x.q] + '</td><td class="num r ' + (x.n < 0 ? 'neg' : 'pos') + '">' + (x.n > 0 ? '+' : '') + rp(x.n) + '</td></tr>').join('')
        || '<tr><td colspan="5" class="empty"><b>Belum ada uang masuk atau keluar</b>Pembayaran pesanan, nota, dan supplier muncul sendiri. Biaya dicatat lewat "Catat uang".</td></tr>') + '</tbody></table></div>'
      + '<p class="note">' + (L.length > 300 ? 'Menampilkan 300 terbaru dari ' + L.length + '; CSV berisi semuanya. ' : '') + (fJ || fM ? 'Jumlah yang ditampilkan ' + rp(T0) + '. ' : '') + (D.lama ? D.lama + ' nota lama di periode ini hanya punya status, jumlah uangnya belum tercatat, jadi belum masuk di sini. ' : '') + 'Selisih adalah uang masuk dikurangi uang keluar di periode ini, bukan saldo rekening.</p></div>';
    $('#keFJ').onchange = e => { fJ = e.target.value; buku(); $('#keFJ').focus(); }; $('#keFM').onchange = e => { fM = e.target.value; buku(); $('#keFM').focus(); };
  }
  const umur = d => Math.max(0, Math.round((new Date(today() + 'T00:00:00') - new Date(d + 'T00:00:00')) / 864e5));
  // Piutang dan utang memakai keadaan sekarang, bukan periode
  const piut = () => T().orders().filter(o => T().sisa(o) > 0).map(o => ({n: o.customer_name || 'Tanpa nama', no: o.no, d: o.order_date, t: o.total, s: T().sisa(o), at: 'data-ord="' + o.id + '"', k: T().ST[o.status]}))
    .concat(D.nota.filter(n => sisaNota(n) > 0).map(n => ({n: n.siapa || 'Nota tanpa nama pelanggan', no: 'Nota ' + n.nota_no, d: n.nota_date, t: Number(n.total), s: sisaNota(n), at: 'data-nota="' + n.nota_key + '"', k: n.paid === null && n.pay_status === 'DP' ? 'Jumlah DP belum tercatat' : 'Nota'})));
  const utg = () => T().buys().filter(b => T().utang(b) > 0).map(b => ({n: b.supplier_name || 'Tanpa supplier', no: b.no, d: b.purchase_date, t: b.total, s: T().utang(b), at: 'data-buy="' + b.id + '"', k: b.invoice_no ? 'Faktur ' + b.invoice_no : ''}));
  function tagihan(L, kosong, ket, extra){
    const g = {}; L.forEach(x => { const q = g[x.n.toLowerCase()] = g[x.n.toLowerCase()] || {n: x.n, s: 0, l: []}; q.s += x.s; q.l.push(x); });
    const G = Object.values(g).sort((a, b) => b.s - a.s), tot = L.reduce((s, x) => s + x.s, 0);
    $('#keB').innerHTML = '<div class="panel"><div class="phead"><div><h2>' + rp(tot) + '</h2><p class="small muted" style="margin:4px 0 0">' + (L.length ? L.length + ' transaksi, ' + G.length + ' ' + ket + '. Keadaan sekarang.' : kosong) + '</p></div></div>' + (extra || '')
      + G.map(q => '<section class="tg"><div class="tgh"><b>' + esc(q.n) + '</b><b>' + rp(q.s) + '</b></div><ul class="mlist">' + q.l.sort((a, b) => a.d < b.d ? -1 : 1).map(x => '<li><button type="button" ' + x.at + '><span><b>' + esc(x.no) + '</b><small>' + tgl(x.d) + ' · ' + (umur(x.d) ? umur(x.d) + ' hari' : 'hari ini') + (x.k ? ' · ' + esc(x.k) : '') + '</small></span><span class="q">' + rp(x.s) + (x.s !== x.t ? '<small>dari ' + rp(x.t) + '</small>' : '') + '</span></button></li>').join('') + '</ul></section>').join('') + '</div>';
  }
  function draw(){
    $$('#keTabs button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === tab)); $$('#keMode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode));
    const now = new Date(); $('#keP').textContent = mode === 'bulan' ? BLN[m] + ' ' + y : String(y); $('#keNext').disabled = mode === 'bulan' ? y * 12 + m >= now.getFullYear() * 12 + now.getMonth() : y >= now.getFullYear();
    if (!D) return;
    const per = tab === 'laba' || tab === 'kas'; $('#keK').hidden = tab !== 'laba'; $('#kePer').hidden = !per;
    if (tab === 'laba'){ kartu(); laba(); } else if (tab === 'kas') buku();
    else if (tab === 'piutang'){ const l = T().orders().filter(o => T().lebih(o) > 0);
      tagihan(piut(), 'Semua transaksi sudah lunas.', 'pelanggan', l.length ? '<div class="msg info" style="margin-bottom:12px">Uang pelanggan yang perlu dikembalikan: <b>' + rp(l.reduce((s, o) => s + T().lebih(o), 0)) + '</b> dari ' + l.length + ' pesanan. Lihat di menu Pesanan, saringan "Belum lunas".</div>' : ''); }
    else tagihan(utg(), 'Tidak ada utang ke supplier.', 'supplier');
  }
  async function load(){
    const my = ++seq, [a, b] = rentang(); $('#keErr').hidden = true; draw();
    try {
      const d = await bahan(a, b);
      const [k, n, md, nm] = await Promise.all([kas(a, b, d.cash),
        ambil(() => sb().from('nota_sales').select('nota_key,nota_no,nota_date,total,paid,pay_status').is('voided_at', null).order('nota_date').order('nota_key')),
        ambil(() => sb().from('cash_entries').select('id,kind,amount').in('kind', ['modal', 'prive']).is('voided_at', null).order('id')),
        ambil(() => sb().from('notas').select('id,customer,kunci:data->stok->>key').not('customer', 'is', null).order('id'))]);
      const siapa = {}; nm.forEach(x => { siapa[x.kunci || x.id] = x.customer; }); n.forEach(x => x.siapa = siapa[x.nota_key] || '');
      if (my !== seq) return;
      D = {b: d, s: hitung(d, a, b), kas: k, nota: n, modal: md.reduce((s, x) => s + JN[x.kind][2] * Number(x.amount), 0), lama: n.filter(x => x.paid === null && x.pay_status !== 'BELUM BAYAR' && x.nota_date >= a && x.nota_date <= b).length};
      draw();
    } catch (e){ if (my !== seq) return; D = null; $('#keK').innerHTML = $('#keB').innerHTML = '';
      $('#keErr').textContent = /relation|schema cache|does not exist|column/i.test(String(e.message)) ? 'Struktur database belum lengkap (migrasi 005 belum dijalankan).' : 'Keuangan belum bisa dimuat. Periksa internet, lalu buka lagi menu ini.'; $('#keErr').hidden = false; }
  }
  function csv(){
    if (!D) return; const row = r => r.map(A.csvCell).join(','), s = D.s; let n, l;
    if (tab === 'laba'){ n = 'laba-rugi'; const K = [['Pendapatan penjualan', 'omzet', 1], ['Penjualan yang modalnya belum diisi', 'tanpa', -1], ['Modal barang dan biaya produksi', 'hpp', -1], ['Laba kotor', 'kotor', 1], ['Biaya produksi tambahan', 'produksi', -1], ['Biaya operasional', 'operasional', -1], ['Ongkir dan biaya pembelian', 'ongkir', -1], ['Barang rusak atau hilang', 'rusak', -1], ['Pengeluaran lain', 'lain_keluar', -1], ['Pendapatan lain', 'lain_masuk', 1], ['Laba bersih', 'bersih', 1], ['Pembelian stok (bukan biaya)', 'beli', 1], ['Modal dari pemilik (bukan pendapatan)', 'modal', 1], ['Diambil pemilik (bukan biaya)', 'prive', 1]];
      const S = mode === 'tahun' ? BLN.map((_, i) => hitung(D.b, y + '-' + p2(i + 1) + '-01', y + '-' + p2(i + 1) + '-31')) : [];
      l = [['Pos', nmPer()].concat(mode === 'tahun' ? BLN : [])].concat(K.map(([t, k, x]) => [t, Math.round(s[k] * x)].concat(S.map(q => Math.round(q[k] * x))))); }
    else if (tab === 'kas'){ n = 'buku-kas'; l = [['Tanggal', 'Keterangan', 'Rincian', 'Jenis', 'Metode', 'Masuk', 'Keluar', 'Dibatalkan']].concat(D.kas.map(x => [x.d, x.t, x.s.filter(Boolean).join(' · '), GRUP[x.g], METODE[x.q], x.n > 0 ? x.n : '', x.n < 0 ? -x.n : '', x.mati || ''])); }
    else { n = tab; l = [[tab === 'utang' ? 'Supplier' : 'Pelanggan', 'Nomor', 'Tanggal', 'Umur (hari)', 'Total', 'Sisa']].concat((tab === 'utang' ? utg() : piut()).map(x => [x.n, x.no, x.d, umur(x.d), x.t, x.s])); }
    A.download(n + '-' + (tab === 'laba' || tab === 'kas' ? (mode === 'bulan' ? y + '-' + p2(m + 1) : y) : today()) + '.csv', l.map(row).join('\n'));
  }

  /* ================= Ringkasan ================= */
  async function home(jual){
    const t = today(), a = t.slice(0, 8) + '01', box = (h, v, s, acc) => '<a class="stat kpi hk' + (acc ? ' accent' : '') + '" href="#' + (acc || h === 'Transaksi hari ini' ? 'analisis' : 'keuangan') + '"><header>' + h + '</header><b>' + v + '</b><small>' + s + '</small></a>';
    const hr = jual.rows.filter(r => r.date === t), om = hr.reduce((s, r) => s + r.net, 0), n = jual.trx.filter(x => x.date === t).length;
    let s = null, k = 0; try { const d = await bahan(a, t, jual); s = hitung(d, a, t); k = hitung(d, t, t).keluar; } catch (_){}
    $('#hrK').innerHTML = box('Omzet hari ini', rp(om), 'Bulan ini ' + (s ? rp(s.omzet) : '–'), 1) + box('Transaksi hari ini', n.toLocaleString('id-ID'), n ? 'Rata-rata ' + rp(om / n) : 'Belum ada yang selesai hari ini')
      + box('Biaya bulan ini', s ? rp(s.keluar) : '–', s ? 'Hari ini ' + rp(k) + '. Tidak termasuk belanja stok ' + rp(s.beli) : 'Belum tersedia') + box('Estimasi laba bersih bulan ini', s ? rp(s.bersih) : '–', s ? (s.nTanpa ? s.nTanpa + ' barang tanpa modal belum dihitung' : 'Setelah modal barang dan semua biaya') : 'Belum tersedia');
    // Grafik 14 hari
    const H = Array.from({length: 14}, (_, i) => { const d = new Date(); return isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 13 + i)); }), V = H.map(d => ({d, v: jual.rows.filter(r => r.date === d).reduce((x, r) => x + r.net, 0)}));
    const {ringkas, langkah} = window.BPAnalisis, hi = Math.max(0, ...V.map(x => x.v)), st = langkah(hi), top = Math.max(st, Math.ceil(hi / st) * st), Y = []; for (let v = 0; v <= top + st / 2; v += st) Y.push(v);
    $('#hrG').innerHTML = '<div class="gy" aria-hidden="true">' + Y.map(v => '<i style="bottom:' + v / top * 100 + '%"><span>' + (hi ? ringkas(v) : v ? '' : '0') + '</span></i>').join('') + '</div><div class="gb" style="--n:14">' + V.map((x, i) => '<button type="button" data-hr="' + i + '" aria-label="' + tgl(x.d) + ': ' + rp(x.v) + '">' + (x.v > 0 ? '<i style="height:' + x.v / top * 100 + '%;bottom:0"></i>' : '') + '<em class="' + (i % 2 ? '' : 'jr') + '">' + Number(x.d.slice(8)) + '</em></button>').join('') + '</div>';
    const tot = V.reduce((q, x) => q + x.v, 0), say = i => $('#hrT').textContent = i === null ? '14 hari terakhir ' + rp(tot) : tgl(V[i].d) + ': ' + rp(V[i].v); say(null);
    $('#hrG').onpointerover = $('#hrG').onfocusin = e => { const b = e.target.closest('[data-hr]'); if (b) say(+b.dataset.hr); }; $('#hrG').onpointerleave = () => say(null); $('#hrG').onclick = e => { const b = e.target.closest('[data-hr]'); if (b) say(+b.dataset.hr); };
    const g = {}; jual.rows.filter(r => !r.sisa).forEach(r => { const q = (r.pid || 'x:' + r.name.toLowerCase()), x = g[q] = g[q] || {n: r.name, pid: r.pid, o: 0}; x.o += r.net; });
    const L = Object.values(g).filter(x => x.o > 0).sort((p, q) => q.o - p.o).slice(0, 5), mx = L.length ? L[0].o : 1;
    $('#hrP').innerHTML = L.map((x, i) => '<li><div><span>' + (i + 1) + '. ' + (x.pid ? '<button class="link" type="button" data-open="' + x.pid + '">' + esc(x.n) + '</button>' : esc(x.n)) + '</span><b>' + rp(x.o) + '</b></div><div class="tr"><i style="width:' + x.o / mx * 100 + '%"></i></div></li>').join('') || '<li class="none">Belum ada penjualan 30 hari terakhir.</li>';
  }

  /* ================= Form catat uang + bayar nota ================= */
  const X = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const metode = n => '<div class="field">Metode<div class="seg2" role="radiogroup" aria-label="Metode">' + Object.entries(METODE).map(([k, v], i) => '<label><input type="radio" name="' + n + '" value="' + k + '"' + (i ? '' : ' checked') + '><span>' + v + '</span></label>').join('') + '</div></div>';
  const HTML = `
<dialog id="dKas" class="drawer" aria-labelledby="kaT"><form id="fKas" method="dialog" novalidate>
  <header class="dhead"><div><h2 id="kaT">Catat uang</h2><p id="kaS" class="muted small"></p></div><button class="icon-btn" type="button" data-kx aria-label="Tutup">${X}</button></header>
  <div class="dbody"><fieldset id="kaF" class="polos">
    <section class="blk"><h3>Untuk apa</h3>
      ${[['Uang keluar', -1], ['Uang masuk', 1]].map(([h, s]) => '<h4>' + h + '</h4><div class="kinds">' + Object.entries(JN).filter(([, v]) => v[2] === s).map(([k, v]) => '<label><input type="radio" name="kind" value="' + k + '"><span><b>' + v[0] + '</b><small>' + v[1] + '</small></span></label>').join('') + '</div>').join('')}
      <p class="small muted" id="kaN" style="margin:0"></p></section>
    <section class="blk"><label class="field">Jumlah (Rp)<input name="amount" class="money" inputmode="numeric" placeholder="0"></label>
      <label class="field">Keterangan singkat<input name="category" list="kaL" maxlength="60" autocomplete="off" placeholder="Misalnya Listrik"></label><datalist id="kaL"></datalist>
      <div class="g2"><label class="field">Tanggal<input name="entry_date" type="date"></label>${metode('kmethod')}</div>
      <label class="field">Catatan<textarea name="note" rows="2" maxlength="300" placeholder="Opsional"></textarea></label></section></fieldset></div>
  <footer class="dfoot"><div id="kaM" class="msg err" role="alert" hidden></div><div class="acts-row"><button class="btn btn-ink" type="submit" id="kaSv">Simpan</button><button class="btn btn-soft" type="button" id="kaLg">Simpan, lalu catat lagi</button><span class="grow"></span><button class="btn btn-ghost" type="button" id="kaV">Batalkan catatan</button></div></footer>
</form></dialog>
<dialog id="dNota" class="drawer" aria-labelledby="nbT"><form id="fNota" method="dialog" novalidate>
  <header class="dhead"><div><h2 id="nbT">Nota</h2><p id="nbS" class="muted small"></p></div><button class="icon-btn" type="button" data-kx aria-label="Tutup">${X}</button></header>
  <div class="dbody"><section class="blk"><div class="tot"><div class="big" style="border:0;padding:0"><span>Total</span><b id="nbA"></b></div><div><span>Sudah dibayar</span><b id="nbP"></b></div><div><span>Sisa tagihan</span><b id="nbR"></b></div></div><p class="small muted" id="nbN" style="margin:0"></p><ul class="hist" id="nbL"></ul></section>
    <section class="blk" id="nbF"><h3>Catat pembayaran</h3><div class="g2"><label class="field">Jumlah (Rp)<input name="amount" class="money" inputmode="numeric" placeholder="0"></label>${metode('nmethod')}</div><label class="field">Tanggal bayar<input name="paid_on" type="date"></label>
      <div class="acts-row"><button class="btn btn-ink" type="submit" id="nbSv">Catat pembayaran</button><button class="btn btn-soft" type="button" id="nbFull">Isi penuh</button></div></section></div>
  <footer class="dfoot"><div id="nbM" class="msg err" role="alert" hidden></div></footer>
</form></dialog>`;
  let ck = null, kid = null, dirty = false, sibuk = false; // ck: catatan yang dibuka, kid: kunci anti dobel
  const F = n => $('#fKas').elements[n], G = n => $('#fNota').elements[n];
  const say = (i, t) => { const e = $(i); e.textContent = t || ''; e.hidden = !t; if (t) e.scrollIntoView({block: 'nearest'}); };
  function jenis(){
    const k = F('kind').value, j = JN[k]; if (!j) return;
    const pakai = Array.from(new Set((D ? D.b.cash : []).filter(c => c.kind === k && c.category).map(c => c.category)));
    $('#kaL').innerHTML = Array.from(new Set(j[3].concat(pakai))).map(c => '<option value="' + esc(c) + '">').join('');
    F('category').placeholder = j[3].length ? 'Misalnya ' + j[3][0] : 'Opsional';
    $('#kaN').innerHTML = {operasional: 'Barang yang dibeli untuk stok dicatat di <a href="#pembelian">Pembelian</a>, bukan di sini.', produksi: 'Hanya biaya yang belum termasuk modal produk, supaya tidak terhitung dua kali.', prive: 'Mengurangi kas, tidak mengurangi laba.', modal: 'Menambah kas, tidak dihitung sebagai pendapatan.', lain_keluar: '', lain_masuk: 'Pembayaran pelanggan dicatat di pesanannya, bukan di sini.'}[k];
  }
  function buka(id, kind){
    ck = id ? D.b.cash.find(c => c.id === id) : null; if (id && !ck) return;
    const f = $('#fKas'); f.reset(); kid = ck ? ck.id : uuid(); dirty = false; say('#kaM');
    $('#kaT').textContent = ck ? JN[ck.kind][0] : 'Catat uang'; $('#kaS').textContent = ck ? (ck.voided_at ? 'Dibatalkan: ' + ck.void_reason : 'Dicatat ' + A.dtstr(ck.created_at)) : 'Pembayaran pesanan dan supplier tidak perlu dicatat ulang.';
    F('kind').value = ck ? ck.kind : kind || 'operasional'; jenis();
    F('amount').value = ck ? fmtMoneyInput(ck.amount) : ''; F('category').value = ck ? ck.category || '' : ''; F('entry_date').value = ck ? ck.entry_date : today(); F('entry_date').max = today(); F('kmethod').value = ck ? ck.method : 'tunai'; F('note').value = ck ? ck.note || '' : '';
    const mati = !!(ck && ck.voided_at); $('#kaF').disabled = mati; $('#kaSv').hidden = mati; $('#kaLg').hidden = !!ck; $('#kaV').hidden = !ck || mati;
    if (!$('#dKas').open) $('#dKas').showModal(); $('#dKas .dbody').scrollTop = 0; if (!ck) F('amount').focus({preventScroll: true});
  }
  async function simpan(lagi){
    if (sibuk) return; const n = toInt(F('amount').value), k = F('kind').value;
    if (!(n > 0)){ F('amount').focus(); return say('#kaM', 'Isi jumlah lebih dari 0.'); }
    if (!F('entry_date').value){ F('entry_date').focus(); return say('#kaM', 'Isi tanggalnya.'); }
    if (F('entry_date').value > today()){ F('entry_date').focus(); return say('#kaM', 'Tanggal belum lewat. Catat saat uangnya benar-benar keluar atau masuk.'); }
    sibuk = true; $('#kaSv').disabled = $('#kaLg').disabled = true; say('#kaM');
    const r = await sb().rpc('save_cash_entry', {p_id: kid, p_rev: ck ? ck.rev : null, p_data: {kind: k, category: F('category').value, amount: n, method: F('kmethod').value, entry_date: F('entry_date').value, note: F('note').value}});
    sibuk = false; $('#kaSv').disabled = $('#kaLg').disabled = false;
    if (r.error) return say('#kaM', T().galat(r.error));
    dirty = false; toast(JN[k][0] + ' ' + rp(n) + ' tersimpan'); const d = F('entry_date').value, q = F('kmethod').value; if (lagi){ buka(null, k); F('entry_date').value = d; F('kmethod').value = q; } else $('#dKas').close();
    segar();
  }
  // Ringkasan dan halaman Keuangan ikut diperbarui
  const segar = () => A.reload();
  let nk = null, nkey = null;
  async function nota(key){
    say('#nbM'); const [r, p] = await Promise.all([sb().from('nota_sales').select('*').eq('nota_key', key).maybeSingle(), sb().from('nota_payments').select('*').eq('nota_key', key).order('created_at')]);
    if (r.error || p.error || !r.data) return toast('Nota belum bisa dibuka. Periksa internet.');
    nk = r.data; nkey = uuid(); const s = sisaNota(nk), lama = nk.paid === null && nk.pay_status !== 'BELUM BAYAR'; $('#fNota').reset();
    $('#nbT').textContent = 'Nota ' + nk.nota_no; $('#nbS').textContent = tgl(nk.nota_date) + (nk.voided_at ? ' · dibatalkan' : ''); $('#nbA').textContent = rp(nk.total); $('#nbP').textContent = nk.paid === null ? (nk.pay_status === 'LUNAS' ? 'Lunas' : lama ? 'DP, jumlah belum tercatat' : rp(0)) : rp(nk.paid); $('#nbR').textContent = rp(s);
    $('#nbN').textContent = lama ? 'Nota ini dicatat sebelum jumlah uangnya disimpan. Catat pembayaran yang pernah diterima supaya masuk Buku kas.' : '';
    $('#nbL').innerHTML = p.data.map(x => '<li class="' + (x.voided_at ? 'mati' : '') + '"><div><b>' + METODE[x.method] + '</b><small>' + tgl(x.paid_on) + (x.voided_at ? ' · dibatalkan: ' + esc(x.void_reason) : x.source === 'nota' ? ' · dari isian nota' : '') + '</small></div><span class="q">' + rp(x.amount) + '</span>' + (x.voided_at || x.source === 'nota' ? '' : '<button class="link" type="button" data-nv="' + x.id + '">Batalkan</button>') + '</li>').join('');
    nk._s = lama && nk.pay_status === 'LUNAS' ? Number(nk.total) : s; $('#nbF').hidden = !(nk._s > 0) || !!nk.voided_at; G('paid_on').value = lama ? nk.nota_date : today(); G('paid_on').max = today();
    if (!$('#dNota').open) $('#dNota').showModal();
  }
  async function bayarNota(e){
    e.preventDefault(); if (sibuk) return; const n = toInt(G('amount').value); if (!(n > 0)){ G('amount').focus(); return say('#nbM', 'Isi jumlah lebih dari 0.'); }
    if (G('paid_on').value > today()) return say('#nbM', 'Tanggal bayar belum lewat.');
    sibuk = true; $('#nbSv').disabled = true; say('#nbM'); const r = await sb().rpc('add_nota_payment', {p_id: nkey, p_key: nk.nota_key, p_amount: n, p_method: G('nmethod').value, p_date: G('paid_on').value || today()});
    sibuk = false; $('#nbSv').disabled = false; if (r.error) return say('#nbM', T().galat(r.error)); toast('Pembayaran dicatat'); await nota(nk.nota_key); segar();
  }

  window.BPKeuangan = {home, hitung, JN,
    show(k){ if (k === 'keuangan') load(); },
    bind(){
      document.body.insertAdjacentHTML('beforeend', HTML);
      const d = new Date(); y = d.getFullYear(); m = d.getMonth();
      $('#keTabs').innerHTML = Object.entries(TAB).map(([k, v]) => '<button type="button" data-t="' + k + '">' + v + '</button>').join('');
      $('#keTabs').onclick = e => { const b = e.target.closest('[data-t]'); if (b){ tab = b.dataset.t; draw(); } };
      const ganti = () => { D = null; load(); };
      $('#keMode').onclick = e => { const b = e.target.closest('[data-m]'); if (!b || b.dataset.m === mode) return; mode = b.dataset.m; const n = new Date(); if (mode === 'bulan' && y === n.getFullYear()) m = Math.min(m, n.getMonth()); ganti(); };
      const pindah = n => { if (mode === 'tahun') y += n; else { const q = new Date(y, m + n, 1); y = q.getFullYear(); m = q.getMonth(); } ganti(); };
      $('#kePrev').onclick = () => pindah(-1); $('#keNext').onclick = () => pindah(1); $('#keCsv').onclick = csv; $('#btnKas').onclick = () => buka(null);
      const klik = e => { const k = e.target.closest('[data-kas]'); if (k){ buka(k.dataset.kas); return; } const n = e.target.closest('[data-nota]'); if (n){ nota(n.dataset.nota); return; } const b = e.target.closest('[data-kbln]'); if (b){ mode = 'bulan'; m = +b.dataset.kbln; ganti(); } };
      $('#keB').addEventListener('click', klik); $('#keB').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr')){ e.preventDefault(); e.target.click(); } });
      const f = $('#fKas'); f.addEventListener('submit', e => { e.preventDefault(); simpan(false); }); $('#kaLg').onclick = () => simpan(true);
      f.addEventListener('input', e => { dirty = true; if (e.target.name === 'kind') jenis(); }); T().moneyBind(f); T().moneyBind($('#fNota'));
      $('#kaV').onclick = async () => { const w = prompt('Batalkan catatan ini? Catatannya tetap terlihat sebagai dibatalkan dan tidak dihitung lagi.\n\nAlasan:', 'Salah catat'); if (!w || !w.trim()) return; const r = await sb().rpc('void_cash_entry', {p_id: ck.id, p_reason: w}); if (r.error) return say('#kaM', T().galat(r.error)); dirty = false; $('#dKas').close(); toast('Catatan dibatalkan'); segar(); };
      $('#fNota').addEventListener('submit', bayarNota); $('#nbFull').onclick = () => { G('amount').value = fmtMoneyInput(nk._s); };
      $('#nbL').onclick = async e => { const b = e.target.closest('[data-nv]'); if (!b) return; const w = prompt('Batalkan catatan pembayaran ini?\n\nAlasan:', 'Salah catat'); if (!w || !w.trim()) return; const r = await sb().rpc('void_nota_payment', {p_id: b.dataset.nv, p_reason: w}); if (r.error) return say('#nbM', T().galat(r.error)); await nota(nk.nota_key); segar(); };
      ['#dKas', '#dNota'].forEach(i => { const x = $(i), t = () => { if (i === '#dKas' && dirty && !confirm('Catatan belum disimpan. Tutup tanpa menyimpan?')) return; dirty = false; x.close(); };
        $('[data-kx]', x).onclick = t; x.addEventListener('cancel', e => { if (e.target === x){ e.preventDefault(); t(); } }); x.addEventListener('click', e => { if (e.target === x) t(); const a = e.target.closest('a[href^="#"]'); if (a){ e.preventDefault(); t(); if (!x.open) location.hash = a.getAttribute('href'); } }); });
      window.addEventListener('beforeunload', e => { if ($('#dKas').open && dirty) e.preventDefault(); });
    }
  };
})();
