# BeroPrint

Web BeroPrint dengan tiga bagian:

| Alamat | Untuk | Isi |
|---|---|---|
| `/` | Pelanggan | Katalog produk: foto, nama, deskripsi, harga jual, ketersediaan, tombol pesan via WhatsApp/Shopee. |
| `/admin/` | Pemilik (login) | Dasbor admin. Modal, stok, dan keuntungan hanya dikirim setelah login sebagai admin. |
| `/nota/` | Pemilik | Aplikasi Nota & Kalkulator BeroPrint (versi 16 Des 2026 (6)), bisa dipasang di HP dan jalan tanpa internet. |

Alamat situs: https://beroprinting.github.io/beroprint-nota/

Pratinjau katalog dengan produk contoh: buka `/?demo=1`.

## Keamanan data

- Repo ini publik. Tidak ada modal, stok, atau keuntungan di file mana pun di sini.
- Data pribadi tersimpan di Supabase. Aturan aksesnya ada di [`supabase/schema.sql`](supabase/schema.sql):
  pengunjung hanya bisa membaca tabel `products` (kolom publik, produk yang diterbitkan),
  sedangkan `product_private` dan `stock_movements` hanya bisa dibaca dan diubah oleh akun di tabel `admins`.
- `config.js` hanya berisi URL Supabase dan *anon/publishable key*, yang memang aman untuk browser.
  Jangan pernah menaruh *service_role key* atau password di repo.
- Data nota (pengaturan usaha, nomor nota, kalkulator) tetap tersimpan di browser perangkat masing-masing.

## Supabase

Proyek: **beroprint-web** (organisasi *beroprint*, paket gratis, region Singapura), memakai akun Supabase usaha BeroPrint.
Skema `supabase/schema.sql` sudah dijalankan dan pendaftaran pengguna umum sudah dimatikan.

Mendaftarkan admin (sekali saja):
1. Supabase → **Authentication → Users → Add user → Create new user**, isi email dan password Anda sendiri.
2. **SQL Editor**, jalankan (ganti emailnya):
   `insert into public.admins (user_id) select id from auth.users where email = 'EMAIL_ANDA';`

Bila skema diubah, jalankan ulang `supabase/schema.sql` di SQL Editor (aman dijalankan berulang).

Catatan paket gratis: proyek dijeda bila tidak ada aktivitas sekitar satu minggu, dan bisa diaktifkan lagi dari dasbor Supabase.

## Pasang Nota di HP

1. Buka `https://beroprinting.github.io/beroprint-nota/nota/` lewat Chrome.
2. Menu titik tiga → **Tambahkan ke layar utama** (atau **Instal aplikasi**).

Jika sebelumnya Anda memasang aplikasi dari alamat utama, hapus ikon lama lalu pasang lagi dari alamat `/nota/` di atas.
Pengaturan usaha yang sudah diisi tetap ada karena alamat situsnya sama.
