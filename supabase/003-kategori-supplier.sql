-- =====================================================================
-- BeroPrint: migrasi 003 - Kategori, jenis produk, supplier, anti dobel
-- Jalankan SETELAH 002-produk-stok.sql di Supabase > SQL Editor > Run.
-- Aman dijalankan ulang. Tidak menghapus tabel, kolom, atau baris data.
-- Situs versi lama (sebelum migrasi ini) tetap bekerja.
--
-- Isi:
--   * categories: kategori per unit bisnis (percetakan, atk, custom)
--   * products: jenis produk, kategori, cara jual, pilihan ukuran/bahan/dll.
--   * suppliers: data supplier (admin saja)
--   * Produk yang punya riwayat stok tidak bisa dihapus, hanya diarsipkan
--   * add_stock_movement menerima kunci unik supaya tidak tercatat dua kali
-- =====================================================================
begin;

-- ---------- Kategori ----------
create table if not exists public.categories (
  id          uuid primary key default gen_random_uuid(),
  unit_biz    text not null check (unit_biz in ('percetakan','atk','custom')),
  name        text not null check (btrim(name) <> ''),
  sort_order  integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists categories_name_uniq on public.categories (unit_biz, lower(btrim(name)));
alter table public.categories enable row level security;
drop policy if exists "admin kelola kategori" on public.categories;
create policy "admin kelola kategori" on public.categories
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

-- Kategori awal dari pemilik. Hanya diisi bila tabel masih kosong, supaya
-- kategori yang sudah dihapus admin tidak muncul lagi saat skrip diulang.
insert into public.categories (unit_biz, name, sort_order)
select v.u, v.n, v.o from (values
  ('percetakan','Banner dan spanduk',1), ('percetakan','Stiker dan label',2), ('percetakan','Undangan',3),
  ('percetakan','Brosur dan flyer',4), ('percetakan','Fotokopi dan print',5), ('percetakan','Scan dokumen',6),
  ('percetakan','Laminating',7), ('percetakan','Jilid',8), ('percetakan','ID card',9), ('percetakan','Stempel',10),
  ('percetakan','Lanyard',11), ('percetakan','Sablon',12), ('percetakan','Desain grafis',13),
  ('atk','Kertas',1), ('atk','Pulpen dan pensil',2), ('atk','Buku dan map',3), ('atk','Penghapus dan penggaris',4),
  ('atk','Tinta printer',5), ('atk','Perlengkapan sekolah',6), ('atk','Perlengkapan kantor',7), ('atk','ATK lainnya',8),
  ('custom','Celengan kaleng',1), ('custom','Mug custom',2), ('custom','Kaos custom',3), ('custom','Souvenir',4),
  ('custom','Merchandise',5), ('custom','Produk promosi',6), ('custom','Pesanan khusus',7)
) as v(u, n, o)
where not exists (select 1 from public.categories);

-- ---------- Produk: jenis, kategori, pilihan ----------
do $$ begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'products' and column_name = 'kind') then
    alter table public.products add column kind text not null default 'dagang';
    -- Produk lama yang stoknya tidak dilacak dianggap jasa cetak
    update public.products p set kind = 'jasa'
      from public.product_private v where v.product_id = p.id and not v.track_stock;
  end if;
end $$;
do $$ begin
  alter table public.products add constraint products_kind_chk check (kind in ('dagang','bahan','jadi','jasa','custom'));
exception when duplicate_object then null; end $$;
alter table public.products add column if not exists category_id uuid references public.categories(id) on delete restrict;
alter table public.products add column if not exists sell_by     text not null default 'unit';   -- 'unit' | 'm2'
alter table public.products add column if not exists options     jsonb not null default '{}'::jsonb; -- {ukuran:[],bahan:[],finishing:[],warna:[],variasi:[]}
alter table public.products add column if not exists design_fee  integer check (design_fee >= 0);  -- null = belum diisi
alter table public.products add column if not exists lead_time   text;                             -- estimasi pengerjaan
do $$ begin
  alter table public.products add constraint products_sell_by_chk check (sell_by in ('unit','m2'));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.products add constraint products_options_chk check (jsonb_typeof(options) = 'object');
exception when duplicate_object then null; end $$;
create index if not exists products_category_idx on public.products (category_id);

-- Kolom teks `category` tetap dipakai katalog publik; isinya mengikuti category_id.
create or replace function public.products_guard()
returns trigger language plpgsql set search_path = public
as $$
declare n integer; cid uuid;
begin
  if new.category_id is not null
     and (tg_op = 'INSERT' or new.category_id is distinct from old.category_id or new.category is not distinct from old.category) then
    select name into new.category from public.categories where id = new.category_id;
  elsif new.category is not null and (tg_op = 'INSERT' or new.category is distinct from old.category) then
    -- Kategori diisi sebagai teks (impor / admin versi lama): cocokkan bila namanya hanya ada satu
    select count(*), (array_agg(id))[1] into n, cid from public.categories where lower(btrim(name)) = lower(btrim(new.category));
    new.category_id := case when n = 1 then cid else null end;
  elsif tg_op = 'UPDATE' and new.category is null and old.category is not null then
    new.category_id := null;
  end if;
  -- Produk arsip dan bahan baku tidak pernah tampil di katalog
  if new.status = 'arsip' or new.kind = 'bahan' then new.published := false; end if;
  new.updated_at := now();
  return new;
end $$;
-- Tautkan produk lama yang nama kategorinya cocok
update public.products p set category_id = c.id from public.categories c
 where p.category_id is null and p.category is not null and lower(btrim(c.name)) = lower(btrim(p.category))
   and (select count(*) from public.categories x where lower(btrim(x.name)) = lower(btrim(p.category))) = 1;

create or replace function public.categories_guard()
returns trigger language plpgsql set search_path = public
as $$
begin
  new.name := btrim(new.name); new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_categories_guard on public.categories;
create trigger trg_categories_guard before insert or update on public.categories
  for each row execute function public.categories_guard();
create or replace function public.categories_rename()
returns trigger language plpgsql set search_path = public
as $$
begin
  update public.products set category = new.name where category_id = new.id;
  return null;
end $$;
drop trigger if exists trg_categories_rename on public.categories;
create trigger trg_categories_rename after update of name on public.categories
  for each row when (old.name is distinct from new.name) execute function public.categories_rename();

-- ---------- Supplier (admin saja) ----------
create table if not exists public.suppliers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  phone       text,
  address     text,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists suppliers_name_uniq on public.suppliers (lower(btrim(name)));
alter table public.suppliers enable row level security;
drop policy if exists "admin kelola supplier" on public.suppliers;
create policy "admin kelola supplier" on public.suppliers
  for all to authenticated using (public.is_admin()) with check (public.is_admin());

alter table public.product_private add column if not exists supplier_id uuid references public.suppliers(id) on delete restrict;
create index if not exists product_private_supplier_idx on public.product_private (supplier_id);

-- Nama supplier (teks) dan supplier_id selalu sejalan
create or replace function public.product_supplier_sync()
returns trigger language plpgsql set search_path = public
as $$
declare txt text := nullif(btrim(new.supplier), '');
begin
  if new.supplier_id is not null and (tg_op = 'INSERT' or new.supplier_id is distinct from old.supplier_id
                                      or new.supplier is not distinct from old.supplier) then
    select name into new.supplier from public.suppliers where id = new.supplier_id;
  elsif txt is null then
    new.supplier := null; new.supplier_id := null;
  elsif tg_op = 'INSERT' or new.supplier is distinct from old.supplier or new.supplier_id is null then
    insert into public.suppliers (name) values (txt) on conflict do nothing;
    select id, name into new.supplier_id, new.supplier from public.suppliers where lower(btrim(name)) = lower(txt);
  end if;
  return new;
end $$;
drop trigger if exists trg_product_supplier_sync on public.product_private;
create trigger trg_product_supplier_sync before insert or update of supplier, supplier_id on public.product_private
  for each row execute function public.product_supplier_sync();
update public.product_private set supplier = supplier where supplier is not null and supplier_id is null;

drop trigger if exists trg_suppliers_guard on public.suppliers;
create trigger trg_suppliers_guard before insert or update on public.suppliers
  for each row execute function public.categories_guard();
create or replace function public.suppliers_rename()
returns trigger language plpgsql set search_path = public
as $$
begin
  update public.product_private set supplier = new.name where supplier_id = new.id;
  return null;
end $$;
drop trigger if exists trg_suppliers_rename on public.suppliers;
create trigger trg_suppliers_rename after update of name on public.suppliers
  for each row when (old.name is distinct from new.name) execute function public.suppliers_rename();

-- ---------- Riwayat stok tidak ikut terhapus bersama produk ----------
alter table public.stock_movements drop constraint if exists stock_movements_product_id_fkey;
alter table public.stock_movements add constraint stock_movements_product_id_fkey
  foreign key (product_id) references public.products(id) on delete restrict;

-- ---------- Kunci unik mutasi stok (anti dobel saat kirim ulang) ----------
alter table public.stock_movements add column if not exists client_key uuid;
create unique index if not exists stock_movements_client_key_uniq on public.stock_movements (client_key) where client_key is not null;

drop function if exists public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean);
create or replace function public.add_stock_movement(
  p_product uuid, p_kind text, p_qty numeric, p_reason text default null,
  p_happened_at timestamptz default null, p_unit_cost integer default null,
  p_allow_negative boolean default false, p_key uuid default null)
returns public.stock_movements
language plpgsql security definer set search_path = public
as $$
declare q numeric; pp public.product_private; r public.stock_movements;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_qty is null or p_qty = 0 then raise exception 'Jumlah tidak boleh kosong atau 0'; end if;
  if not exists (select 1 from public.products where id = p_product) then raise exception 'Produk tidak ditemukan'; end if;
  if p_kind in ('rusak','koreksi') and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Alasan wajib diisi untuk %', p_kind; end if;
  q := case p_kind
         when 'masuk' then abs(p_qty) when 'stok_awal' then abs(p_qty) when 'retur' then abs(p_qty)
         when 'rusak' then -abs(p_qty) when 'koreksi' then p_qty
         when 'pesan' then abs(p_qty) when 'lepas_pesan' then -abs(p_qty)
         else null end;
  if q is null then raise exception 'Jenis mutasi tidak dikenal: %', p_kind; end if;

  -- Kiriman ulang dengan kunci yang sama: kembalikan catatan pertama, stok tidak berubah lagi
  if p_key is not null then
    perform pg_advisory_xact_lock(hashtext('mutasi:' || p_key::text));
    select * into r from public.stock_movements where client_key = p_key;
    if found then
      if r.product_id <> p_product or r.kind <> p_kind or r.qty <> q::numeric(14,3) then
        raise exception 'KUNCI_DIPAKAI: kunci ini sudah dipakai untuk mutasi lain'; end if;
      return r;
    end if;
  end if;

  insert into public.product_private (product_id) values (p_product) on conflict (product_id) do nothing;
  select * into pp from public.product_private where product_id = p_product for update;
  if p_kind = 'lepas_pesan' and pp.reserved_qty + q < 0 then
    raise exception 'Stok dipesan hanya %', pp.reserved_qty; end if;
  if p_kind not in ('pesan','lepas_pesan') and q < 0 and pp.stock_qty + q < 0 and not p_allow_negative then
    raise exception 'STOK_KURANG: stok sekarang %', pp.stock_qty using errcode = 'P0001'; end if;

  insert into public.stock_movements (product_id, kind, qty, unit_cost, reason, happened_at, client_key)
  values (p_product, p_kind, q, p_unit_cost, nullif(btrim(p_reason), ''), coalesce(p_happened_at, now()), p_key)
  returning * into r;
  return r;
end $$;

-- ---------- Hak akses ----------
grant select, insert, update, delete on public.categories, public.suppliers to authenticated;
revoke all on public.categories, public.suppliers from anon;
revoke truncate, references, trigger on public.categories, public.suppliers from authenticated;
revoke all on function public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean,uuid) from public, anon;
grant execute on function public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean,uuid) to authenticated;
revoke all on function public.categories_guard(), public.categories_rename(), public.suppliers_rename(),
  public.product_supplier_sync() from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
