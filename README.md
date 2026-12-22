# BeroPrint

Web BeroPrint dengan tiga bagian:

| Alamat | Untuk | Isi |
|---|---|---|
| `/` | Pelanggan | Katalog produk: foto, nama, deskripsi, harga jual, diskon, ketersediaan, dan tombol pesan via WhatsApp. |
| `/admin/` | Pemilik (login) | Dasbor admin. Modal, stok, dan keuntungan hanya dikirim setelah login sebagai admin. |
| `/nota/` | Pemilik | Menu Nota dan Kalkulator dari admin (versi 22 Des 2026 (12)). Tanpa login tetap bisa dipakai, tetapi datanya hanya di perangkat itu. |

Alamat situs: https://beroprinting.github.io/beroprint-nota/

Pratinjau katalog dengan produk contoh: buka `/?demo=1`.

## Keamanan data

- Repo ini publik. Tidak ada modal, stok, atau keuntungan di file mana pun di sini.
- Data pribadi tersimpan di Supabase. Aturan aksesnya ada di [`supabase/schema.sql`](supabase/schema.sql):
  pengunjung hanya bisa membaca tabel `products` (kolom publik, produk yang diterbitkan),
  sedangkan `product_private` dan `stock_movements` hanya bisa dibaca dan diubah oleh akun di tabel `admins`.
- `config.js` hanya berisi URL Supabase dan *anon/publishable key*, yang memang aman untuk browser.
  Jangan pernah menaruh *service_role key* atau password di repo.
- Riwayat nota, pengaturan usaha, dan kalkulator tersimpan di browser, dan disamakan dengan database (`notas`, `app_settings`) saat admin masuk.
  Bila satu nota diubah di dua perangkat sekaligus, keduanya disimpan: versi perangkat yang terlambat menjadi "(salinan)".

## Supabase

Proyek: **beroprint-web** (organisasi *beroprint*, paket gratis, region Singapura), memakai akun Supabase usaha BeroPrint.
Skema `supabase/schema.sql` sudah dijalankan dan pendaftaran pengguna umum sudah dimatikan.

Mendaftarkan admin (sekali saja):
1. Supabase → **Authentication → Users → Add user → Create new user**, isi email dan password Anda sendiri.
2. **SQL Editor**, jalankan (ganti emailnya):
   `insert into public.admins (user_id) select id from auth.users where email = 'EMAIL_ANDA';`

Perubahan skema berikutnya dibuat sebagai file migrasi bernomor. Jangan menjalankan ulang `schema.sql` di database yang sudah terisi migrasi,
karena fungsi lama akan menimpa yang baru.

Catatan paket gratis: proyek dijeda bila tidak ada aktivitas sekitar satu minggu, dan bisa diaktifkan lagi dari dasbor Supabase.

## Produk & stok (admin)

Menu di `/admin/`: **Ringkasan**, **Analisis**, **Pesanan**, **Nota**, **Kalkulator**, **Pelanggan**, **Produk & stok**, **Pembelian**, **Keuangan**, **Riwayat stok**, **Laporan**, **Impor data**, **Pengaturan**. Butuh migrasi
[`supabase/002-produk-stok.sql`](supabase/002-produk-stok.sql) (jalankan sekali di SQL Editor setelah `schema.sql`),
lalu [`supabase/003-kategori-supplier.sql`](supabase/003-kategori-supplier.sql), lalu [`supabase/004-pesanan.sql`](supabase/004-pesanan.sql), lalu [`supabase/005-keuangan.sql`](supabase/005-keuangan.sql). Jangan menjalankan ulang file yang lebih lama setelah yang lebih baru.

- Modal, biaya tambahan, pemasok, SKU, stok, dan riwayat hanya bisa dibaca akun admin.
- Stok hanya berubah lewat riwayat (stok masuk, rusak, koreksi, dipesan, nota). Riwayat tidak bisa diubah atau dihapus.
- Jenis produk: barang dagangan, bahan baku, produk jadi, jasa cetak, custom. Bahan baku tidak pernah tampil di katalog.
- Kategori, supplier, dan produk yang sudah punya riwayat tidak bisa dihapus, hanya dinonaktifkan atau diarsipkan.
- **Pengaturan → Unduh backup** mengunduh semua tabel usaha sebagai satu file JSON (tanpa foto).
- Modal kosong berarti "belum diisi" dan tidak dihitung di metrik.
- Nota: bila perangkat sedang masuk sebagai admin, halaman nota menampilkan kartu **Stok** untuk menautkan barang ke produk
  dan tombol **Catat ke stok**. Setiap nota punya kunci unik, jadi stok hanya berkurang sekali walau tombol ditekan berulang.
  Tanpa login, nota bekerja seperti biasa.

Rumus: nilai persediaan = Σ stok fisik × (modal + biaya tambahan); nilai jual potensial = Σ stok fisik × harga jual;
estimasi laba kotor = selisih keduanya (perkiraan). Laba kotor tercatat = dari pesanan selesai dan nota yang sudah dicatat ke stok:
qty × harga nota − porsi diskon − qty × modal atau biaya produksi saat dicatat.

## Pesanan, satuan, analisis, dan katalog

- **Pesanan** menahan stok, dan stok baru berkurang saat berstatus Selesai. Penjualan langsung mengurangi stok seketika.
  Setiap transaksi dan pembayaran punya kunci unik, jadi menyimpan ulang setelah koneksi putus tidak mencatat dua kali.
- **Satuan**: stok dan modal disimpan dalam satuan dasar produk. Isi dan harga per box, lusin, dan lainnya diatur per produk;
  setiap baris transaksi menyimpan satuan, isi, dan harganya sendiri, jadi transaksi lama tidak berubah.
- **Analisis, Laporan, dan Ringkasan** memakai satu sumber angka (`BPLaporan.penjualan`): pesanan Selesai + nota yang dicatat ke stok,
  setelah diskon. Nota yang dibuat dari pesanan tidak dihitung lagi. Omzet bukan laba, dan laba kotor belum dikurangi biaya operasional.
- **Pengaturan → Katalog publik**: menampilkan atau menyembunyikan produk, dan memberi harga diskon dengan tanggal berakhir opsional.
  Diskon hanya untuk satuan dasar dan harus di bawah harga jual (dijaga database).
- File desain pelanggan disimpan di bucket privat `order-files`.

## Keuangan

- **Laba bersih** = omzet − modal barang terjual − biaya produksi tambahan − biaya operasional − ongkir pembelian − barang rusak − pengeluaran lain + pendapatan lain.
  Pembelian stok, modal pemilik, dan uang yang diambil pemilik tampil terpisah karena bukan biaya atau pendapatan.
- Omzet dan laba kotor memakai sumber yang sama dengan Analisis. Penjualan yang modalnya belum diisi tidak dihitung labanya dan disebutkan jumlahnya.
- **Buku kas** membaca pembayaran pesanan, nota, dan supplier langsung dari catatannya, ditambah catatan manual (`cash_entries`). Tidak ada yang disalin.
- Catatan uang tidak bisa dihapus, hanya dibatalkan dengan alasan.
- Uang nota masuk kas saat nota dicatat ke stok. Nota yang tidak punya barang tertaut ke produk belum ikut dihitung.

## Tanpa internet

- `admin/sw.js` dan `nota/sw.js` menyimpan berkas aplikasi, jadi admin dan nota terbuka lagi tanpa internet setelah pernah dibuka sekali saat online.
- `assets/luring.js` menyimpan salinan data usaha di IndexedDB perangkat (setelah login admin, dihapus saat keluar) dan antrean transaksi. `assets/luring-panel.js` menampilkan Online / Offline / Sinkronisasi.
- Bisa dicatat saat offline: pesanan, penjualan, status, pembayaran, pembelian, stok, uang masuk/keluar, pelanggan, nota ke stok. Nomor sementara (`-S....`) diganti nomor resmi setelah terkirim.
- Perlu internet: ubah produk dan harga, foto, file desain, impor, cadangan, password, masuk pertama kali.
- Setiap transaksi membawa kunci unik, jadi kiriman ulang tidak tercatat dua kali. Yang ditolak server (diubah perangkat lain, stok kurang, lebih bayar) ditandai "perlu diperiksa" dan menunggu keputusan pemilik.
- Bila fungsi database berubah, sesuaikan tiruannya di `F` pada `assets/luring.js`. Bila berkas admin berubah, naikkan `?v=` di `admin/index.html` dan `admin/sw.js`, serta nama cache `V`.

## Pasang Nota di HP

1. Buka `https://beroprinting.github.io/beroprint-nota/nota/` lewat Chrome.
2. Menu titik tiga → **Tambahkan ke layar utama** (atau **Instal aplikasi**).

Jika sebelumnya Anda memasang aplikasi dari alamat utama, hapus ikon lama lalu pasang lagi dari alamat `/nota/` di atas.
Pengaturan usaha yang sudah diisi tetap ada karena alamat situsnya sama.
