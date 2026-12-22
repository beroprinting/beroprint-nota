/* BeroPrint Admin: Analisis harian dan bulanan
   Hanya membaca. Sumber angkanya sama dengan Laporan dan Ringkasan
   (BPLaporan.penjualan), jadi totalnya selalu cocok. */
(function(){
  'use strict';
  const A = window.BPAdmin, {$, $$, esc, rp, qf, isoDate} = A;
  const BLN = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
  const HARI = ['Minggu','Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'];
  const UKUR = {o:'Omzet', l:'Laba kotor', n:'Transaksi'};
  const p2 = n => String(n).padStart(2, '0'), akhir = (y, m) => new Date(y, m + 1, 0).getDate(), iso = (y, m, d) => y + '-' + p2(m + 1) + '-' + p2(d);
  const geser = (k, n) => { const [y, m, d] = k.split('-').map(Number); return isoDate(new Date(y, m - 1, d + n)); };
  let mode = 'hari', y, m, sel = null, ukur = 'o', urut = 'o', sumber = 'biz', D = null, seq = 0;

  const tglH = k => { const [a, b, c] = k.split('-').map(Number); return HARI[new Date(a, b - 1, c).getDay()] + ', ' + c + ' ' + BLN[b - 1] + ' ' + a; };
  const tglP = (a, b) => { const x = a.split('-').map(Number), z = b.split('-').map(Number), s = q => BLN[q[1] - 1].slice(0, 3);
    return a === b ? x[2] + ' ' + s(x) + ' ' + x[0] : x[1] === z[1] && x[0] === z[0] ? x[2] + '–' + z[2] + ' ' + s(x) + ' ' + x[0] : x[2] + ' ' + s(x) + '–' + z[2] + ' ' + s(z) + ' ' + z[0]; };
  // Bulan atau tahun berjalan dibandingkan dengan jumlah hari yang sama, supaya adil
  function bulan(a, b){ const now = isoDate(Date.now()), py = b ? a : a - 1, pm = b ? b - 1 : 11, z = iso(a, b, akhir(a, b)), jalan = now >= iso(a, b, 1) && now < z;
    return {a: iso(a, b, 1), b: jalan ? now : z, pa: iso(py, pm, 1), pb: iso(py, pm, jalan ? Math.min(+now.slice(8), akhir(py, pm)) : akhir(py, pm))}; }
  function rentang(){
    if (sel && mode === 'hari') return {a: sel, b: sel, pa: geser(sel, -1), pb: geser(sel, -1), t: tglH(sel)};
    if (sel){ const [a, b] = sel.split('-').map(Number); return Object.assign(bulan(a, b - 1), {t: BLN[b - 1] + ' ' + a}); }
    if (mode === 'hari') return Object.assign(bulan(y, m), {t: BLN[m] + ' ' + y});
    const now = isoDate(Date.now()), jalan = now.slice(0, 4) === String(y);
    return {a: y + '-01-01', b: jalan ? now : y + '-12-31', pa: (y - 1) + '-01-01', pb: jalan ? (y - 1) + '-' + p2(+now.slice(5, 7)) + '-' + p2(Math.min(+now.slice(8), akhir(y - 1, +now.slice(5, 7) - 1))) : (y - 1) + '-12-31', t: 'Tahun ' + y};
  }
  const kunci = () => mode === 'hari' ? Array.from({length: akhir(y, m)}, (_, i) => iso(y, m, i + 1)) : BLN.map((_, i) => y + '-' + p2(i + 1));
  const potong = d => mode === 'hari' ? d : d.slice(0, 7);

  function hitung(rows, trx){
    const h = {o: 0, l: 0, oc: 0, n: trx.length, kosong: 0};
    rows.forEach(r => { h.o += r.net; if (r.cost === null) h.kosong++; else { h.oc += r.net; h.l += r.net - r.cost; } });
    return h;
  }
  const antara = (a, b) => ({rows: D.rows.filter(r => r.date >= a && r.date <= b), trx: D.trx.filter(t => t.date >= a && t.date <= b)});
  function grup(rows, kf, nf){ const g = {};
    rows.forEach(r => { const k = kf(r), x = g[k] = g[k] || {k, n: nf(r), sub: '', o: 0, l: 0, q: 0, b: r.base, ada: false, pid: r.pid}; x.o += r.net; x.q += r.qb; if (r.cost !== null){ x.ada = true; x.l += r.net - r.cost; } });
    return Object.values(g); }
  const produk = rows => grup(rows.filter(r => !r.sisa), r => (r.pid || 'x:' + r.name.toLowerCase()) + '|' + String(r.base || '').toLowerCase(), r => r.name);
  const bagian = (rows, s) => grup(rows, r => s === 'biz' ? r.biz : r.cat, r => s === 'biz' ? r.biz : r.cat);
  const puncak = (l, k) => l.filter(x => x[k] > 0).sort((a, b) => b[k] - a[k])[0];

  const ringkas = n => { const a = Math.abs(n), s = n < 0 ? '−' : ''; const f = v => v.toLocaleString('id-ID', {maximumFractionDigits: 1}); return s + (a >= 1e9 ? f(a / 1e9) + ' M' : a >= 1e6 ? f(a / 1e6) + ' jt' : a >= 1e4 ? f(a / 1e3) + ' rb' : a.toLocaleString('id-ID', {maximumFractionDigits: 0})); };
  function langkah(max, bulat){ if (max <= 0) return 1; const r = max / 4, e = Math.pow(10, Math.floor(Math.log10(r))), s = [1, 2, 2.5, 5, 10].find(x => x * e >= r) * e; return bulat ? Math.max(1, Math.ceil(s)) : s; }
  function beda(now, old, ket){
    if (!(old > 0)) return '<small>Belum ada pembanding (' + ket + ')</small>';
    const d = Math.round((now - old) / old * 100);
    return '<small>' + (d ? '<span class="pill ' + (d > 0 ? 'ok' : 'bad') + '">' + (d > 0 ? 'Naik ' : 'Turun ') + Math.abs(d).toLocaleString('id-ID') + '%</span>' : '<span class="pill">Sama</span>') + ' dari ' + ket + '</small>';
  }

  function grafik(){
    const ks = kunci(), per = {}; ks.forEach(k => per[k] = {rows: [], trx: []});
    D.rows.forEach(r => { const x = per[potong(r.date)]; if (x) x.rows.push(r); }); D.trx.forEach(t => { const x = per[potong(t.date)]; if (x) x.trx.push(t); });
    const V = ks.map(k => Object.assign({k}, hitung(per[k].rows, per[k].trx), {p: per[k]}));
    const hi = Math.max(0, ...V.map(v => v[ukur])), lo = Math.min(0, ...V.map(v => v[ukur])), s = langkah(Math.max(hi, -lo), ukur === 'n');
    const top = Math.max(s, Math.ceil(hi / s) * s), bot = Math.floor(lo / s) * s, R = top - bot, pos = v => (v - bot) / R * 100, T = [];
    for (let t = bot; t <= top + s / 2; t += s) T.push(t);
    const fmt = v => ukur === 'n' ? v[ukur] + ' transaksi' : rp(v[ukur]);
    $('#anG').innerHTML = '<div class="gy" aria-hidden="true">' + T.map(t => '<i style="bottom:' + pos(t) + '%"><span>' + ringkas(t) + '</span></i>').join('') + '</div><div class="gb" style="--n:' + ks.length + '">'
      + V.map((v, i) => { const h = Math.abs(v[ukur]) / R * 100, nm = mode === 'hari' ? tglH(v.k) : BLN[i] + ' ' + y;
        return '<button type="button" data-an="' + v.k + '" aria-pressed="' + (sel === v.k) + '" aria-label="' + nm + ': ' + fmt(v) + '" data-tip="' + esc(JSON.stringify([nm, rp(v.o), v.oc || v.l ? rp(v.l) : 'belum ada modal', v.n])) + '">'
          + (h ? '<i class="' + (v[ukur] < 0 ? 'neg' : '') + '" style="height:' + h + '%;bottom:' + (v[ukur] < 0 ? pos(v[ukur]) : pos(0)) + '%"></i>' : '')
          + '<em class="' + (mode === 'hari' && i && (i + 1) % 5 ? 'jr' : '') + '">' + (mode === 'hari' ? i + 1 : BLN[i].slice(0, 3)) + '</em></button>'; }).join('') + '</div><div class="gt" id="anTip" hidden></div>';
    $('#anG').classList.toggle('pilih', !!sel);
    return V;
  }
  function batang(el, list, f, share){
    const max = Math.max(1, ...list.map(x => x.v)), tot = share || 0;
    el.innerHTML = list.map((x, i) => '<li' + (x.pid ? ' data-open="' + x.pid + '"' : '') + '><div><span>' + (i + 1) + '. ' + (x.pid ? '<button class="link" type="button">' + esc(x.n) + '</button>' : esc(x.n)) + '</span><b>' + f(x) + '</b></div><div class="tr"><i style="width:' + Math.max(0, x.v / max * 100) + '%"></i></div><small>' + x.s + (tot > 0 ? (x.s ? ' · ' : '') + Math.round(x.o / tot * 100) + '% dari omzet' : '') + '</small></li>').join('')
      || '<li class="none">Belum ada penjualan di periode ini.</li>';
  }

  function draw(){
    const r = rentang(), kini = antara(r.a, r.b), lalu = antara(r.pa, r.pb), h = hitung(kini.rows, kini.trx), q = hitung(lalu.rows, lalu.trx), ket = tglP(r.pa, r.pb);
    $('#anP').textContent = mode === 'hari' ? BLN[m] + ' ' + y : String(y);
    const now = new Date(); $('#anNext').disabled = mode === 'hari' ? y * 12 + m >= now.getFullYear() * 12 + now.getMonth() : y >= now.getFullYear();
    $$('#anMode button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode)); $$('#anUkur button').forEach(b => b.setAttribute('aria-pressed', b.dataset.u === ukur));
    $$('#anUrut button').forEach(b => b.setAttribute('aria-pressed', b.dataset.u === urut)); $$('#anSumber button').forEach(b => b.setAttribute('aria-pressed', b.dataset.s === sumber));
    $('#anT').textContent = r.t; $('#anAll').hidden = !sel; $('#anAll').textContent = mode === 'hari' ? 'Lihat sebulan penuh' : 'Lihat setahun penuh';
    const avg = h.n ? h.o / h.n : 0, qavg = q.n ? q.o / q.n : 0;
    $('#anK').innerHTML = [['Omzet', rp(h.o), beda(h.o, q.o, ket)],
      ['Laba kotor tercatat', h.oc || h.l ? rp(h.l) : '–', h.kosong ? '<small>' + h.kosong + ' barang tanpa modal tidak dihitung</small>' : beda(h.l, q.l, ket)],
      ['Transaksi', h.n.toLocaleString('id-ID'), beda(h.n, q.n, ket)], ['Rata-rata per transaksi', h.n ? rp(avg) : '–', beda(avg, qavg, ket)]]
      .map((x, i) => '<div class="stat kpi' + (i ? '' : ' accent') + '"><header>' + x[0] + '</header><b>' + x[1] + '</b>' + x[2] + '</div>').join('');
    const V = grafik(), pr = produk(kini.rows), bz = bagian(kini.rows, 'biz'), kt = bagian(kini.rows, 'cat'), P1 = puncak(pr, 'o'), B1 = puncak(bz, 'o'), K1 = puncak(kt, 'o'), H1 = puncak(V, 'o');
    const kartu = (a, b, c) => '<div class="jcard"><small>' + a + '</small><b>' + b + '</b><small>' + c + '</small></div>';
    $('#anTop').innerHTML = kartu('Produk terlaris', P1 ? esc(P1.n) : '–', P1 ? rp(P1.o) + ' · ' + qf(P1.q) + ' ' + esc(P1.b || '') : 'Belum ada penjualan')
      + kartu('Pendapatan tertinggi', B1 ? esc(B1.n) : '–', B1 ? rp(B1.o) + ' · ' + Math.round(B1.o / h.o * 100) + '% omzet' + (K1 ? ' · kategori teratas ' + esc(K1.n) : '') : 'Belum ada penjualan')
      + kartu(mode === 'hari' ? 'Hari tertinggi bulan ini' : 'Bulan tertinggi tahun ini', H1 ? (mode === 'hari' ? tglH(H1.k) : BLN[+H1.k.slice(5) - 1] + ' ' + y) : '–', H1 ? rp(H1.o) + ' · ' + H1.n + ' transaksi' : 'Belum ada penjualan');
    const val = {o: x => x.o, l: x => x.l, q: x => x.q}[urut], L = pr.filter(x => urut !== 'l' || x.ada).map(x => Object.assign(x, {v: val(x)})).sort((a, b) => b.v - a.v).slice(0, 10);
    L.forEach(x => x.s = urut === 'q' ? rp(x.o) : qf(x.q) + ' ' + esc(x.b || '') + ' terjual' + (urut === 'l' ? ' · omzet ' + rp(x.o) : ''));
    batang($('#anProd'), L, x => urut === 'q' ? qf(x.q) + ' ' + esc(x.b || '') : rp(x.v));
    $('#anProdN').textContent = urut === 'q' ? 'Jumlah memakai satuan dasar tiap produk, jadi pcs dan m² tidak bisa dibandingkan langsung.' : urut === 'l' && pr.some(x => !x.ada) ? 'Produk yang modalnya belum diisi tidak ikut.' : '';
    batang($('#anSrc'), bagian(kini.rows, sumber).map(x => Object.assign(x, {v: x.o, pid: null, s: x.ada ? 'laba kotor ' + rp(x.l) : 'modal belum diisi'})).sort((a, b) => b.o - a.o).slice(0, 10), x => rp(x.o), h.o);
    // Rincian: sekaligus versi tabel dari grafik
    const R = V.filter(v => v.n).reverse().map(v => { const a = puncak(produk(v.p.rows), 'o'), b = puncak(bagian(v.p.rows, 'biz'), 'o'); return {v, nm: mode === 'hari' ? tglH(v.k) : BLN[+v.k.slice(5) - 1] + ' ' + y, a: a ? a.n : '–', b: b ? b.n : '–', ao: a ? a.o : 0, bo: b ? b.o : 0}; });
    $('#anRt').textContent = mode === 'hari' ? 'Rincian per hari, ' + BLN[m] + ' ' + y : 'Rincian per bulan, ' + y;
    $('#anRows').innerHTML = R.map(x => '<tr><td class="nowrap"><button class="link" type="button" data-an="' + x.v.k + '">' + x.nm + '</button></td><td class="num r">' + x.v.n + '</td><td class="num r">' + rp(x.v.o) + '</td><td class="num r">' + (x.v.oc || x.v.l ? rp(x.v.l) : '–') + '</td><td>' + esc(x.a) + (x.ao ? '<span class="sub">' + rp(x.ao) + '</span>' : '') + '</td><td>' + esc(x.b) + (x.bo ? '<span class="sub">' + rp(x.bo) + '</span>' : '') + '</td></tr>').join('')
      || '<tr><td colspan="6" class="empty"><b>Belum ada penjualan</b>Analisis terisi dari pesanan berstatus Selesai dan nota yang dicatat ke stok.</td></tr>';
    $('#anCsv').disabled = !R.length;
    $('#anCsv').onclick = () => A.download('analisis-' + (mode === 'hari' ? y + '-' + p2(m + 1) : y) + '.csv', ['Periode,Transaksi,Omzet,Laba kotor tercatat,Produk terlaris,Pendapatan tertinggi'].concat(R.map(x => [x.nm, x.v.n, Math.round(x.v.o), x.v.oc || x.v.l ? Math.round(x.v.l) : '', x.a, x.b].map(A.csvCell).join(','))).join('\n'));
  }
  async function load(){
    const my = ++seq, a = mode === 'hari' ? iso(m ? y : y - 1, m ? m - 1 : 11, 1) : (y - 1) + '-01-01', b = mode === 'hari' ? iso(y, m, akhir(y, m)) : y + '-12-31';
    $('#anErr').hidden = true;
    try { const d = await window.BPLaporan.penjualan(A.sb(), a, b); if (my !== seq) return; D = d; draw(); }
    catch (_){ if (my === seq){ $('#anErr').textContent = 'Analisis belum bisa dimuat. Periksa internet, lalu buka lagi menu ini.'; $('#anErr').hidden = false; } }
  }
  function pindah(n){ sel = null; if (mode === 'bulan') y += n; else { const d = new Date(y, m + n, 1); y = d.getFullYear(); m = d.getMonth(); } load(); }

  window.BPAnalisis = {ringkas, langkah,
    show(k){ if (k === 'analisis') load(); },
    bind(){
      const d = new Date(); y = d.getFullYear(); m = d.getMonth();
      $('#anUkur').innerHTML = Object.entries(UKUR).map(([k, v]) => '<button type="button" data-u="' + k + '">' + v + '</button>').join('');
      $('#anMode').onclick = e => { const b = e.target.closest('[data-m]'); if (!b || b.dataset.m === mode) return;
        if (mode === 'bulan' && sel) m = +sel.slice(5) - 1; else if (mode === 'bulan' && y === new Date().getFullYear()) m = new Date().getMonth(); mode = b.dataset.m; sel = null; load(); };
      $('#anPrev').onclick = () => pindah(-1); $('#anNext').onclick = () => pindah(1); $('#anAll').onclick = () => { sel = null; draw(); };
      [['#anUkur', 'u', v => ukur = v], ['#anUrut', 'u', v => urut = v], ['#anSumber', 's', v => sumber = v]].forEach(([i, n, f]) => $(i).onclick = e => { const b = e.target.closest('button'); if (b && D){ f(b.dataset[n]); draw(); } });
      $('#sAna').addEventListener('click', e => { const b = e.target.closest('[data-an]'); if (!b) return; const di = b.closest('#anG'); sel = sel === b.dataset.an ? null : b.dataset.an; draw(); if (di){ const x = $('#anG [data-an="' + b.dataset.an + '"]'); if (x) x.focus({preventScroll: true}); } else $('#anT').scrollIntoView({block: 'center'}); });
      const tip = e => { const b = e.target.closest('[data-tip]'), t = $('#anTip'); if (!t) return; if (!b){ t.hidden = true; return; }
        const [n, o, l, c] = JSON.parse(b.dataset.tip); t.innerHTML = '<b>' + n + '</b><span>Omzet <em>' + o + '</em></span><span>Laba kotor <em>' + l + '</em></span><span>Transaksi <em>' + c + '</em></span>'; t.hidden = false;
        const g = $('#anG').getBoundingClientRect(), r = b.getBoundingClientRect(); t.style.left = Math.min(g.width - t.offsetWidth, Math.max(0, r.left - g.left + r.width / 2 - t.offsetWidth / 2)) + 'px'; };
      $('#anG').addEventListener('pointerover', tip); $('#anG').addEventListener('focusin', tip); ['pointerleave', 'focusout'].forEach(v => $('#anG').addEventListener(v, () => { const t = $('#anTip'); if (t) t.hidden = true; }));
    }
  };
})();
