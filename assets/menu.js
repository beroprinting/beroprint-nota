/* BeroPrint: satu daftar menu untuk halaman admin dan halaman nota */
window.BPMenu = function(aktif){
  const M = [['#ringkasan','Ringkasan'],['#analisis','Analisis'],['#pesanan','Pesanan'],['../nota/#nota','Nota'],['../nota/#kalkulator','Kalkulator'],['#pelanggan','Pelanggan'],['#produk','Produk &amp; stok'],
    ['#pembelian','Pembelian'],['#keuangan','Keuangan'],['#riwayat','Riwayat stok'],['#laporan','Laporan'],['#impor','Impor data'],['#pengaturan','Pengaturan']];
  // Dari halaman nota, menu admin menunjuk ke ../admin/#... dan menu nota ke #... di halaman itu sendiri
  return M.map(([h, t]) => '<a href="' + (aktif === 'nota' ? (h[0] === '#' ? '../admin/' + h : h.replace('../nota/', '')) : h) + '">' + t + '</a>').join('');
};
