# BeroPrint

Web BeroPrint dengan tiga bagian:

| Alamat | Untuk | Isi |
|---|---|---|
| `/` | Pelanggan | Katalog produk: foto, nama, deskripsi, harga jual, ketersediaan, tombol pesan via WhatsApp/Shopee. |
| `/admin/` | Pemilik (login) | Dasbor admin. Modal, stok, dan keuntungan hanya dikirim setelah login sebagai admin. |
| `/nota/` | Pemilik | Aplikasi Nota & Kalkulator BeroPrint (versi 16 Des 2026 (6)), bisa dipasang di HP dan jalan tanpa internet. |

Pratinjau katalog dengan produk contoh: buka `/?demo=1`.

## Keamanan data

- Repo ini publik. Tidak ada modal, stok, atau keuntungan di file mana pun di sini.
- Data pribadi tersimpan di Supabase. Aturan aksesnya ada di [`supabase/schema.sql`](supabase/schema.sql):
  pengunjung hanya bisa membaca tabel `products` (kolom publik, produk yang diterbitkan),
  sedangkan `product_private` dan `stock_movements` hanya bisa dibaca dan diubah oleh akun di tabel `admins`.
- `config.js` hanya berisi URL Supabase dan *anon/publishable key*, yang memang aman untuk browser.
  Jangan pernah menaruh *service_role key* atau password di repo.
- Data nota (pengaturan usaha, nomor nota, kalkulator) tetap tersimpan di browser perangkat masing-masing.

## Menghubungkan Supabase (sekali saja)

1. Buat akun dan proyek baru di supabase.com (paket gratis). Pilih region Singapore.
2. Buka **SQL Editor**, tempel isi `supabase/schema.sql`, lalu **Run**.
3. Buka **Authentication → Sign In / Providers**, matikan **Allow new users to sign up**.
4. Buka **Authentication → Users → Add user**, buat akun email + password Anda.
5. Di SQL Editor jalankan (ganti emailnya):
   `insert into public.admins (user_id) select id from auth.users where email = 'EMAIL_ANDA';`
6. Buka **Project Settings → API**, salin **Project URL** dan **anon / publishable key** ke `config.js`.

Catatan paket gratis: proyek Supabase dijeda bila tidak ada aktivitas sekitar satu minggu, dan bisa diaktifkan lagi dari dasbor Supabase.

## Pasang Nota di HP

1. Buka `https://buatbarcode.github.io/beroprint-nota/nota/` lewat Chrome.
2. Menu titik tiga → **Tambahkan ke layar utama** (atau **Instal aplikasi**).

Jika sebelumnya Anda memasang aplikasi dari alamat utama, hapus ikon lama lalu pasang lagi dari alamat `/nota/` di atas.
Pengaturan usaha yang sudah diisi tetap ada karena alamat situsnya sama.
