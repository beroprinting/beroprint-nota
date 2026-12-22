/* BeroPrint Admin: Katalog publik (di Pengaturan)
   Memilih produk yang terlihat pelanggan dan memberi harga diskon.
   Modal, laba, dan jumlah stok tidak pernah ikut tampil di katalog. */
(function(){
  'use strict';
  const A = window.BPAdmin, {$, esc, rp, toInt, fmtMoneyInput, isoDate, baseUnit, toast} = A;
  const list = () => A.P().filter(p => p.status !== 'arsip' && p.kind !== 'bahan');
  const siap = p => p._.price !== null, nm = p => p.name + (p.variant ? ' ' + p.variant : '');
  const tgl = s => new Date(s + 'T00:00:00').toLocaleDateString('id-ID', {day: 'numeric', month: 'short', year: 'numeric'});
  let cur = null, busy = false;
  function render(){
    const all = list(), q = $('#kpQ').value.trim().toLowerCase(), f = $('#kpF').value, n = all.filter(p => p.published).length, b = all.filter(p => siap(p) && !p.published).length;
    $('#kpN').textContent = !all.length ? 'Belum ada produk.' : n + ' dari ' + all.length + ' produk tampil di katalog.' + (all.some(p => !siap(p)) ? ' ' + all.filter(p => !siap(p)).length + ' belum punya harga jual.' : '');
    $('#kpAll').hidden = !b; $('#kpAll').textContent = 'Terbitkan semua yang siap (' + b + ')';
    const l = all.filter(p => (!q || (nm(p) + ' ' + (p.sku || '')).toLowerCase().includes(q)) && (!f || (f === 'ya' ? p.published : f === 'tidak' ? !p.published : p.discount_price)));
    $('#kpRows').innerHTML = l.map(p => { const lewat = p.discount_price && !p._.disc;
      return '<li><div class="kp"><img alt="" ' + (p.photo_url ? 'loading="lazy" src="' + esc(p.photo_url) + '"' : 'hidden') + '>' + (p.photo_url ? '' : '<span class="noimg" aria-hidden="true">' + esc(p.name[0] || '') + '</span>') + '<div><button class="link" type="button" data-open="' + p.id + '">' + esc(nm(p)) + '</button><small>'
        + (!siap(p) ? 'Harga jual belum diisi' : p._.disc ? '<s>' + rp(p._.price) + '</s> <strong>' + rp(p._.disc) + '</strong> per ' + esc(baseUnit(p)) + (p.discount_until ? ' · diskon sampai ' + tgl(p.discount_until) : ' · diskon') : rp(p._.price) + ' per ' + esc(baseUnit(p)) + (lewat ? ' · diskon berakhir ' + tgl(p.discount_until) : '')) + '</small></div></div>'
        + '<div class="ra">' + (siap(p) ? '<button type="button" class="btn btn-ghost sm" data-kd="' + p.id + '" aria-label="Diskon ' + esc(nm(p)) + '">' + (p.discount_price ? 'Ubah diskon' : 'Diskon') + '</button><button type="button" role="switch" class="sw" data-kp="' + p.id + '" aria-checked="' + !!p.published + '" aria-label="Tampilkan ' + esc(nm(p)) + ' di katalog"><i></i><span>' + (p.published ? 'Tampil' : 'Sembunyi') + '</span></button>' : '<button type="button" class="btn btn-ghost sm" data-open="' + p.id + '">Isi harga</button>') + '</div></li>'; }).join('')
      || '<li class="none">' + (all.length ? 'Tidak ada produk yang cocok.' : 'Tambah produk dulu di Produk &amp; stok.') + '</li>';
  }
  const say = (t, i) => { const e = $(i || '#kpM'); e.textContent = t; e.hidden = !t; };
  async function ubah(ids, v, ok, m){
    if (busy) return false; busy = true; say('', m);
    const r = await A.sb().from('products').update(v).in('id', ids).select('id'); busy = false;
    if (r.error || !r.data.length){ say(r.error && /DISKON/.test(r.error.message) ? 'Harga diskon harus lebih rendah dari harga jual.' : 'Belum tersimpan. Periksa internet, lalu coba lagi.', m); return false; }
    await A.reload(); toast(ok); return true;
  }
  function buka(id){ cur = A.P().find(p => p.id === id); const f = $('#fDisk').elements;
    $('#dkT').textContent = cur.discount_price ? 'Ubah diskon' : 'Beri diskon'; $('#dkN').textContent = nm(cur) + ', harga normal ' + rp(cur._.price) + ' per ' + baseUnit(cur) + '.';
    f.harga.value = cur.discount_price ? fmtMoneyInput(String(cur.discount_price)) : ''; f.sampai.value = cur.discount_until || ''; f.sampai.min = isoDate(Date.now());
    $('#dkOff').hidden = !cur.discount_price; say('', '#dkM'); info(); $('#dDisk').showModal(); f.harga.focus(); }
  function info(){ const v = toInt($('#fDisk').elements.harga.value), c = cur._.cost, e = $('#dkI');
    e.textContent = !(v > 0) ? '' : v >= cur._.price ? 'Harus lebih rendah dari ' + rp(cur._.price) + '.' : 'Hemat ' + rp(cur._.price - v) + ' (' + Math.floor((cur._.price - v) / cur._.price * 100) + '%). ' + (c === null ? 'Modal belum diisi, jadi laba belum bisa dihitung.' : v < c ? 'Di bawah modal, rugi ' + rp(c - v) + ' per ' + baseUnit(cur) + '.' : 'Laba kotor tinggal ' + rp(v - c) + ' per ' + baseUnit(cur) + '.');
    e.className = 'small ' + (v > 0 && (v >= cur._.price || (c !== null && v < c)) ? 'neg' : 'muted'); }
  window.BPKatalog = {render, bind(){
    ['kpQ', 'kpF'].forEach(i => $('#' + i).addEventListener('input', render));
    $('#kpRows').addEventListener('click', e => { const s = e.target.closest('[data-kp]'), d = e.target.closest('[data-kd]'); if (d) buka(d.dataset.kd);
      if (s){ const on = s.getAttribute('aria-checked') !== 'true', id = s.dataset.kp; ubah([id], {published: on}, on ? 'Tampil di katalog' : 'Disembunyikan dari katalog').then(() => { const x = $('[data-kp="' + id + '"]'); if (x) x.focus({preventScroll: true}); }); } });
    $('#kpAll').onclick = () => { const l = list().filter(p => siap(p) && !p.published); if (l.length && confirm('Tampilkan ' + l.length + ' produk ini di katalog publik?\n\n' + l.slice(0, 12).map(p => '• ' + nm(p) + ', ' + rp(p._.disc || p._.price)).join('\n') + (l.length > 12 ? '\n• dan ' + (l.length - 12) + ' lainnya' : ''))) ubah(l.map(p => p.id), {published: true}, l.length + ' produk tampil di katalog'); };
    const f = $('#fDisk'); f.elements.harga.addEventListener('input', e => { e.target.value = fmtMoneyInput(e.target.value); say('', '#dkM'); info(); });
    f.addEventListener('submit', async e => { e.preventDefault(); const v = toInt(f.elements.harga.value), s = f.elements.sampai.value || null;
      if (!(v > 0) || v >= cur._.price) return say('Isi harga diskon di bawah ' + rp(cur._.price) + '.', '#dkM'); if (s && s < isoDate(Date.now())) return say('Tanggal berakhir sudah lewat.', '#dkM');
      if (await ubah([cur.id], {discount_price: v, discount_until: s}, 'Diskon disimpan', '#dkM')) $('#dDisk').close(); });
    $('#dkOff').onclick = async () => { if (await ubah([cur.id], {discount_price: null, discount_until: null}, 'Diskon dihentikan', '#dkM')) $('#dDisk').close(); };
    $('#dkX').onclick = () => $('#dDisk').close();
  }};
})();
