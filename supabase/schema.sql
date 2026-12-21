-- =====================================================================
-- BeroPrint: skema basis data Supabase (tahap 2)
-- Jalankan sekali di Supabase > SQL Editor > New query > Run.
--
-- Prinsip keamanan:
--   * Tabel `products` berisi HANYA data yang boleh dilihat pelanggan.
--     Pengunjung (anon) hanya bisa MEMBACA produk yang `published = true`.
--   * Modal, stok, dan catatan internal ada di `product_private` dan
--     `stock_movements`. Tidak ada kebijakan untuk anon, jadi pengunjung
--     tidak bisa membacanya sama sekali.
--   * Hanya akun yang terdaftar di `admins` yang bisa menulis atau
--     membaca data pribadi.
--   * Ketersediaan di katalog ("Tersedia/Terbatas/Habis/Bisa dipesan")
--     dihitung otomatis dari stok, tanpa membuka angka stoknya.
-- =====================================================================

-- ---------- Admin ----------
create table if not exists public.admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.admins enable row level security;

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

drop policy if exists "admin baca daftar admin" on public.admins;
create policy "admin baca daftar admin" on public.admins
  for select to authenticated using (public.is_admin());

-- ---------- Produk (publik) ----------
create table if not exists public.products (
  id            uuid primary key default gen_random_uuid(),
  slug          text unique,
  name          text not null,
  category      text,
  description   text,
  price         integer not null default 0 check (price >= 0),  -- harga jual, rupiah
  unit          text not null default 'pcs',
  photo_url     text,
  shopee_url    text,
  availability  text not null default 'pesan'
                check (availability in ('tersedia','terbatas','habis','pesan')),
  published     boolean not null default false,
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
alter table public.products enable row level security;

drop policy if exists "publik baca produk terbit" on public.products;
create policy "publik baca produk terbit" on public.products
  for select to anon, authenticated using (published or public.is_admin());

drop policy if exists "admin kelola produk" on public.products;
create policy "admin kelola produk" on public.products
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- Data pribadi produk (admin saja) ----------
create table if not exists public.product_private (
  product_id      uuid primary key references public.products(id) on delete cascade,
  unit_cost       integer not null default 0 check (unit_cost >= 0), -- modal per unit
  cost_basis      jsonb not null default '{}'::jsonb,  -- rincian asumsi modal (bahan, tinta, dll.)
  track_stock     boolean not null default true,       -- false = jasa/cetak sesuai pesanan
  stock_qty       integer not null default 0,
  low_stock_at    integer not null default 3,          -- batas "stok terbatas"
  min_margin_pct  numeric(5,2) not null default 20,    -- batas margin saat memberi saran diskon
  notes           text,
  updated_at      timestamptz not null default now()
);
alter table public.product_private enable row level security;

drop policy if exists "admin kelola data pribadi" on public.product_private;
create policy "admin kelola data pribadi" on public.product_private
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- ---------- Riwayat stok (pembelian, penjualan, penyesuaian) ----------
create table if not exists public.stock_movements (
  id          bigint generated always as identity primary key,
  product_id  uuid not null references public.products(id) on delete cascade,
  kind        text not null check (kind in ('beli','jual','sesuaikan')),
  qty         integer not null,              -- positif = masuk, negatif = keluar
  unit_cost   integer,                       -- harga beli per unit (untuk 'beli')
  unit_price  integer,                       -- harga jual per unit (untuk 'jual')
  source      text,                          -- mis. 'screenshot Shopee 21/12', 'nota BP-0012'
  happened_at timestamptz not null default now(),
  created_at  timestamptz not null default now()
);
alter table public.stock_movements enable row level security;

drop policy if exists "admin kelola riwayat stok" on public.stock_movements;
create policy "admin kelola riwayat stok" on public.stock_movements
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Mutasi stok otomatis menambah/mengurangi stock_qty
create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.product_private (product_id) values (new.product_id)
    on conflict (product_id) do nothing;
  update public.product_private
     set stock_qty = stock_qty + new.qty, updated_at = now()
   where product_id = new.product_id;
  return new;
end $$;

drop trigger if exists trg_apply_stock_movement on public.stock_movements;
create trigger trg_apply_stock_movement
  after insert on public.stock_movements
  for each row execute function public.apply_stock_movement();

-- Ketersediaan publik dihitung dari data pribadi
create or replace function public.sync_availability()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  update public.products
     set availability = case
           when not new.track_stock            then 'pesan'
           when new.stock_qty <= 0             then 'habis'
           when new.stock_qty <= new.low_stock_at then 'terbatas'
           else 'tersedia' end,
         updated_at = now()
   where id = new.product_id;
  return new;
end $$;

drop trigger if exists trg_sync_availability on public.product_private;
create trigger trg_sync_availability
  after insert or update on public.product_private
  for each row execute function public.sync_availability();

-- ---------- Hak akses API (RLS di atas tetap menyaring baris) ----------
-- Diperlukan bila opsi "Grant API access to new tables automatically" mati.
grant usage on schema public to anon, authenticated;
grant select on public.products to anon, authenticated;
grant select, insert, update, delete on public.products, public.product_private, public.stock_movements to authenticated;
grant select on public.admins to authenticated;
grant usage, select on sequence public.stock_movements_id_seq to authenticated;
revoke all on public.product_private, public.stock_movements, public.admins from anon;
revoke insert, update, delete on public.products from anon;
grant execute on function public.is_admin() to anon, authenticated;

-- ---------- Foto produk ----------
insert into storage.buckets (id, name, public)
values ('product-photos', 'product-photos', true)
on conflict (id) do nothing;

drop policy if exists "admin unggah foto" on storage.objects;
create policy "admin unggah foto" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'product-photos' and public.is_admin());

drop policy if exists "admin ubah foto" on storage.objects;
create policy "admin ubah foto" on storage.objects
  for update to authenticated
  using (bucket_id = 'product-photos' and public.is_admin());

drop policy if exists "admin hapus foto" on storage.objects;
create policy "admin hapus foto" on storage.objects
  for delete to authenticated
  using (bucket_id = 'product-photos' and public.is_admin());

-- ---------- Daftarkan diri Anda sebagai admin ----------
-- 1) Buat akun Anda di Authentication > Users > Add user (email + password).
-- 2) Lalu jalankan baris di bawah, ganti EMAIL_ANDA:
-- insert into public.admins (user_id)
--   select id from auth.users where email = 'EMAIL_ANDA';
