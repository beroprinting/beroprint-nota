-- =====================================================================
-- BeroPrint: migrasi 004 - Pesanan, pembayaran, pembelian, aktivitas
-- Jalankan SETELAH 003-kategori-supplier.sql di Supabase > SQL Editor > Run.
-- Aman dijalankan ulang. Tidak menghapus tabel, kolom, atau baris data.
-- Situs versi lama (sebelum migrasi ini) tetap bekerja.
--
-- Isi:
--   * customers, orders, order_lines, order_payments, order_files
--   * purchases, purchase_lines, purchase_payments (beli dari supplier)
--   * units, product_units: pilihan satuan, isi kemasan, harga per satuan
--   * activity_log: riwayat aktivitas, ditulis otomatis oleh database
--   * Nomor pesanan dibuat server, jadi HP dan laptop tidak bisa kembar
--   * Uang dan stok hanya berubah lewat fungsi; setiap fungsi aman dikirim
--     ulang (kunci unik), jadi koneksi putus tidak menggandakan transaksi
--
-- Aturan stok pesanan (produk yang stoknya dilacak):
--   pesanan aktif = stok ditahan, selesai = stok keluar, batal = dikembalikan
--
-- Aturan satuan: stok dan modal produk selalu dalam SATUAN DASAR (products.unit).
--   Setiap baris transaksi menyimpan satuan, jumlah isi (unit_factor), dan harga
--   saat transaksi, jadi mengubah isi box tidak mengubah riwayat lama.
-- =====================================================================
begin;

-- ---------- Profil admin ----------
alter table public.admins add column if not exists display_name text;

-- ---------- Satuan ----------
create table if not exists public.units (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  biz         text[] not null default '{}',         -- dipakai untuk: atk, bahan, custom (hanya pengelompokan)
  sort_order  integer not null default 0,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists units_name_uniq on public.units (lower(btrim(name)));
drop trigger if exists trg_units_guard on public.units;
create trigger trg_units_guard before insert or update on public.units
  for each row execute function public.categories_guard();
insert into public.units (name, biz, sort_order)
select v.n, v.b::text[], v.o from (values
  ('Pcs','{atk,bahan,custom}',1), ('Buah','{atk,custom}',2), ('Batang','{atk}',3), ('Lembar','{atk,bahan}',4), ('Buku','{atk}',5),
  ('Set','{atk,custom}',6), ('Paket','{custom}',7), ('Pak','{atk,bahan}',8), ('Rim','{atk,bahan}',9), ('Lusin','{atk,custom}',10),
  ('Box','{atk,custom}',11), ('Dus','{atk}',12), ('Karton','{atk}',13), ('Roll','{bahan}',14), ('Meter','{bahan}',15), ('m²','{bahan}',16),
  ('Kg','{bahan}',17), ('Liter','{bahan}',18), ('Botol','{bahan}',19)
) as v(n, b, o) where not exists (select 1 from public.units);

-- Satuan lain milik satu produk: 1 [unit] = [factor] satuan dasar
create table if not exists public.product_units (
  id          uuid primary key,
  product_id  uuid not null references public.products(id) on delete cascade,
  unit        text not null check (btrim(unit) <> ''),
  factor      numeric(14,3) not null check (factor > 0),
  price       bigint check (price >= 0),            -- harga jual per satuan ini; kosong = belum diatur
  buy_price   bigint check (buy_price >= 0),        -- harga beli per satuan ini
  can_buy     boolean not null default true,
  can_sell    boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index if not exists product_units_uniq on public.product_units (product_id, lower(btrim(unit)));

create or replace function public.save_product_units(p_product uuid, p_units jsonb)
returns setof public.product_units
language plpgsql security definer set search_path = public
as $$
declare e jsonb; base text; n integer := 0; f numeric;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  select coalesce(nullif(btrim(unit), ''), 'pcs') into base from public.products where id = p_product for update;
  if not found then raise exception 'Produk tidak ditemukan'; end if;
  if jsonb_typeof(p_units) is distinct from 'array' then raise exception 'Daftar satuan tidak valid'; end if;
  delete from public.product_units where product_id = p_product
     and id not in (select (x->>'id')::uuid from jsonb_array_elements(p_units) x);
  for e in select * from jsonb_array_elements(p_units) loop
    n := n + 1; f := (e->>'factor')::numeric(14,3);
    if coalesce(btrim(e->>'unit'), '') = '' then raise exception 'Nama satuan nomor % kosong', n; end if;
    if lower(btrim(e->>'unit')) = lower(base) then raise exception 'Satuan "%" sudah menjadi satuan dasar', e->>'unit'; end if;
    if f is null or f <= 0 then raise exception 'Isi per % harus lebih dari 0', e->>'unit'; end if;
    insert into public.product_units as u (id, product_id, unit, factor, price, buy_price, can_buy, can_sell, sort_order)
    values ((e->>'id')::uuid, p_product, btrim(e->>'unit'), f, (e->>'price')::bigint, (e->>'buy_price')::bigint,
            coalesce((e->>'can_buy')::boolean, true), coalesce((e->>'can_sell')::boolean, true), n)
    on conflict (id) do update set unit = excluded.unit, factor = excluded.factor, price = excluded.price, buy_price = excluded.buy_price,
       can_buy = excluded.can_buy, can_sell = excluded.can_sell, sort_order = excluded.sort_order, updated_at = now()
     where u.product_id = p_product;
  end loop;
  return query select * from public.product_units where product_id = p_product order by sort_order;
end $$;

-- Isi kemasan yang dikirim harus sama dengan pengaturan produk saat ini
create or replace function public.check_unit(p_product uuid, p_unit text, p_factor numeric, p_name text)
returns void language plpgsql security definer set search_path = public
as $$
declare base text; now_f numeric;
begin
  if p_factor is null or p_factor <= 0 or p_factor > 1000000 then raise exception 'Isi satuan "%" tidak valid', p_name; end if;
  if p_product is null then
    if p_factor <> 1 then raise exception 'Konversi satuan hanya untuk barang dari daftar produk'; end if;
    return;
  end if;
  if coalesce(btrim(p_unit), '') = '' and p_factor = 1 then return; end if;
  select coalesce(nullif(btrim(unit), ''), 'pcs') into base from public.products where id = p_product;
  if lower(btrim(p_unit)) = lower(base) then now_f := 1;
  else select factor into now_f from public.product_units where product_id = p_product and lower(btrim(unit)) = lower(btrim(p_unit)); end if;
  if now_f is distinct from p_factor then
    raise exception 'KONVERSI: isi % untuk "%" sudah berubah', p_unit, p_name using errcode = 'P0001',
      detail = jsonb_build_object('product_id', p_product, 'unit', p_unit, 'sekarang', now_f, 'dikirim', p_factor)::text;
  end if;
end $$;

-- Modal per satuan dasar bisa pecahan (mis. 1 rim Rp48.750 = Rp97,5 per lembar)
alter table public.product_private  alter column unit_cost  type numeric(14,2);
alter table public.product_private  alter column extra_cost type numeric(14,2);
alter table public.stock_movements  alter column unit_cost  type numeric(14,2);
alter table public.stock_movements  alter column unit_price type numeric(14,2);
alter table public.nota_sale_lines  alter column unit_cost  type numeric(14,2);
alter table public.nota_sale_lines  add column if not exists unit        text;
alter table public.nota_sale_lines  add column if not exists unit_factor numeric(14,3) not null default 1;
alter table public.nota_sale_lines  add column if not exists base_unit   text;

-- ---------- Pelanggan ----------
create table if not exists public.customers (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (btrim(name) <> ''),
  phone       text,
  address     text,
  notes       text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
drop trigger if exists trg_customers_guard on public.customers;
create trigger trg_customers_guard before insert or update on public.customers
  for each row execute function public.categories_guard();

-- ---------- Pesanan ----------
create table if not exists public.orders (
  id             uuid primary key,                 -- kunci dari perangkat (anti dobel)
  no             text not null unique,             -- nomor dari server
  order_date     date not null,
  due_date       date,
  customer_id    uuid references public.customers(id) on delete restrict,
  customer_name  text,                             -- salinan saat transaksi
  customer_phone text,
  status         text not null default 'baru' check (status in
                 ('baru','menunggu_bayar','menunggu_desain','produksi','siap','selesai','batal')),
  direct         boolean not null default false,   -- penjualan langsung
  subtotal       bigint not null default 0,
  discount       bigint not null default 0 check (discount >= 0),
  total          bigint not null default 0 check (total >= 0),
  paid           bigint not null default 0,        -- dihitung dari order_payments
  summary        text,
  notes          text,
  cancel_reason  text,
  completed_at   timestamptz,
  cancelled_at   timestamptz,
  rev            integer not null default 1,       -- naik tiap isi/status berubah (deteksi bentrok)
  last_hash      text,
  created_by     uuid default auth.uid(),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists orders_date_idx     on public.orders (order_date desc);
create index if not exists orders_customer_idx on public.orders (customer_id);
create index if not exists orders_status_idx   on public.orders (status);

create table if not exists public.order_lines (
  id          uuid primary key,
  order_id    uuid not null references public.orders(id) on delete cascade,
  line_no     smallint not null,
  product_id  uuid references public.products(id) on delete restrict,  -- kosong = barang bebas
  name        text not null check (btrim(name) <> ''),
  unit        text,                                -- satuan yang dipilih saat transaksi
  unit_factor numeric(14,3) not null default 1 check (unit_factor > 0),  -- isi per satuan saat transaksi
  base_unit   text,                                -- satuan dasar saat transaksi
  spec        jsonb not null default '{}'::jsonb check (jsonb_typeof(spec) = 'object'), -- ukuran, bahan, finishing, warna, variasi
  length_m    numeric(10,3) check (length_m > 0),  -- hanya untuk harga per m2
  width_m     numeric(10,3) check (width_m > 0),
  measure     numeric(14,6) not null default 1,    -- luas per lembar (m2), atau 1
  qty         numeric(14,3) not null check (qty > 0),
  unit_price  bigint not null check (unit_price >= 0),   -- per satuan atau per m2, saat transaksi
  design_fee  bigint not null default 0 check (design_fee >= 0),
  amount      bigint not null,
  unit_cost   numeric(14,2) check (unit_cost >= 0), -- modal / biaya produksi per satuan transaksi; kosong = belum diisi
  cost_total  bigint,
  note        text
);
create index if not exists order_lines_order_idx   on public.order_lines (order_id);
create index if not exists order_lines_product_idx on public.order_lines (product_id);

create table if not exists public.order_payments (
  id          uuid primary key,                    -- kunci dari perangkat (anti dobel)
  order_id    uuid not null references public.orders(id) on delete restrict,
  kind        text not null default 'bayar' check (kind in ('bayar','kembali')),
  amount      bigint not null check (amount > 0),
  method      text not null check (method in ('tunai','transfer')),
  paid_on     date not null,
  note        text,
  voided_at   timestamptz,
  void_reason text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists order_payments_order_idx on public.order_payments (order_id);
create index if not exists order_payments_date_idx  on public.order_payments (paid_on);

create table if not exists public.order_files (
  id          uuid primary key,
  order_id    uuid not null references public.orders(id) on delete restrict,
  path        text not null unique,
  name        text not null,
  size        bigint,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists order_files_order_idx on public.order_files (order_id);

-- ---------- Pembelian dari supplier ----------
create table if not exists public.purchases (
  id            uuid primary key,
  no            text not null unique,
  supplier_id   uuid references public.suppliers(id) on delete restrict,
  supplier_name text,
  purchase_date date not null,
  invoice_no    text,
  subtotal      bigint not null default 0,
  extra_cost    bigint not null default 0 check (extra_cost >= 0),   -- ongkir dll.
  total         bigint not null default 0,
  paid          bigint not null default 0,
  summary       text,
  notes         text,
  last_hash     text,
  voided_at     timestamptz,
  void_reason   text,
  created_by    uuid default auth.uid(),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists purchases_date_idx on public.purchases (purchase_date desc);
create table if not exists public.purchase_lines (
  id          bigint generated always as identity primary key,
  purchase_id uuid not null references public.purchases(id) on delete cascade,
  line_no     smallint not null,
  product_id  uuid not null references public.products(id) on delete restrict,
  name        text not null,
  unit        text,
  unit_factor numeric(14,3) not null default 1 check (unit_factor > 0),  -- isi per satuan beli saat transaksi
  base_unit   text,
  qty         numeric(14,3) not null check (qty > 0),   -- dalam satuan beli
  unit_cost   bigint not null check (unit_cost >= 0),   -- harga per satuan beli
  amount      bigint not null
);
create index if not exists purchase_lines_purchase_idx on public.purchase_lines (purchase_id);
create index if not exists purchase_lines_product_idx  on public.purchase_lines (product_id);
create table if not exists public.purchase_payments (
  id          uuid primary key,
  purchase_id uuid not null references public.purchases(id) on delete restrict,
  amount      bigint not null check (amount > 0),
  method      text not null check (method in ('tunai','transfer')),
  paid_on     date not null,
  note        text,
  voided_at   timestamptz,
  void_reason text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists purchase_payments_purchase_idx on public.purchase_payments (purchase_id);

-- ---------- Penomoran server ----------
create table if not exists public.doc_counters (
  key text primary key,
  n   integer not null default 0
);
create or replace function public.next_doc_no(p_prefix text, p_date date)
returns text language plpgsql security definer set search_path = public
as $$
declare k text := p_prefix || '-' || to_char(p_date, 'YYMM'); v integer;
begin
  insert into public.doc_counters as c (key, n) values (k, 1)
  on conflict (key) do update set n = c.n + 1 returning n into v;
  return k || '-' || lpad(v::text, greatest(3, length(v::text)), '0');
end $$;

-- ---------- Mutasi stok: tautan pesanan/pembelian + bahan dipakai produksi ----------
alter table public.stock_movements add column if not exists order_id    uuid references public.orders(id) on delete restrict;
alter table public.stock_movements add column if not exists purchase_id uuid references public.purchases(id) on delete restrict;
create index if not exists stock_movements_order_idx on public.stock_movements (order_id) where order_id is not null;
create index if not exists stock_movements_purchase_idx on public.stock_movements (purchase_id) where purchase_id is not null;
alter table public.stock_movements drop constraint if exists stock_movements_kind_check;
alter table public.stock_movements add constraint stock_movements_kind_check check (kind in
  ('beli','jual','sesuaikan',
   'masuk','stok_awal','retur','rusak','pakai','koreksi','batal_jual',
   'pesan','lepas_pesan'));

drop function if exists public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean,uuid);
create or replace function public.add_stock_movement(
  p_product uuid, p_kind text, p_qty numeric, p_reason text default null,
  p_happened_at timestamptz default null, p_unit_cost numeric default null,
  p_allow_negative boolean default false, p_key uuid default null)
returns public.stock_movements
language plpgsql security definer set search_path = public
as $$
declare q numeric; held numeric; pp public.product_private; r public.stock_movements;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_qty is null or p_qty = 0 then raise exception 'Jumlah tidak boleh kosong atau 0'; end if;
  if not exists (select 1 from public.products where id = p_product) then raise exception 'Produk tidak ditemukan'; end if;
  if p_kind in ('rusak','koreksi') and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Alasan wajib diisi untuk %', p_kind; end if;
  q := case p_kind
         when 'masuk' then abs(p_qty) when 'stok_awal' then abs(p_qty) when 'retur' then abs(p_qty)
         when 'rusak' then -abs(p_qty) when 'pakai' then -abs(p_qty) when 'koreksi' then p_qty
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
  if p_kind = 'lepas_pesan' then
    -- Stok yang ditahan pesanan hanya dilepas lewat pesanannya
    select coalesce(sum(qty), 0) into held from public.stock_movements
     where product_id = p_product and order_id is not null and kind in ('pesan','lepas_pesan');
    if pp.reserved_qty - held + q < 0 then
      raise exception 'Stok yang ditahan manual hanya %. Sisanya ditahan pesanan, ubah lewat halaman Pesanan', pp.reserved_qty - held; end if;
  end if;
  if p_kind not in ('pesan','lepas_pesan') and q < 0 and pp.stock_qty + q < 0 and not p_allow_negative then
    raise exception 'STOK_KURANG: stok sekarang %', pp.stock_qty using errcode = 'P0001'; end if;

  insert into public.stock_movements (product_id, kind, qty, unit_cost, reason, happened_at, client_key)
  values (p_product, p_kind, q, p_unit_cost, nullif(btrim(p_reason), ''), coalesce(p_happened_at, now()), p_key)
  returning * into r;
  return r;
end $$;

-- ---------- Diskon di katalog ----------
-- Terlihat publik seperti harga jual. Kosong = tidak ada diskon. Berlaku untuk harga satuan dasar.
alter table public.products add column if not exists discount_price integer check (discount_price > 0);
alter table public.products add column if not exists discount_until date;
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
  -- Diskon hanya sah bila lebih rendah dari harga jual
  if new.kind = 'bahan' then new.discount_price := null; end if;
  if new.discount_price is null then new.discount_until := null;
  elsif new.discount_price >= new.price then
    raise exception 'DISKON: harga diskon harus lebih rendah dari harga jual' using errcode = '23514'; end if;
  new.updated_at := now();
  return new;
end $$;

-- ---------- Nota ke stok: kini mengenal satuan ----------
-- Baris nota boleh membawa "unit" dan "factor"; tanpa keduanya berarti satuan dasar (nota versi lama).
create or replace function public.post_nota_sale(
  p_key uuid, p_no text, p_date date, p_subtotal integer, p_discount integer,
  p_total integer, p_pay_status text, p_lines jsonb, p_allow_negative boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  old public.nota_sales; st text; l jsonb; pp public.product_private;
  same boolean; fac numeric; old_l jsonb; has_old boolean; need record; short jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_key is null then raise exception 'Kunci nota kosong'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Tidak ada barang yang ditautkan ke produk'; end if;
  perform pg_advisory_xact_lock(hashtext('nota:' || p_key::text));

  select * into old from public.nota_sales where nota_key = p_key for update;
  has_old := found;

  -- Sama persis dengan catatan sebelumnya? Tidak melakukan apa-apa.
  if has_old and old.voided_at is null then
    select coalesce(
      (select array_agg(x order by x) from (
         select (line_no, product_id, qty, unit_price, coalesce(unit, ''), unit_factor)::text x from public.nota_sale_lines where nota_key = p_key) a)
      = (select array_agg(x order by x) from (
         select ((e->>'line')::smallint, (e->>'product_id')::uuid, (e->>'qty')::numeric(14,3), (e->>'price')::integer, coalesce(btrim(e->>'unit'), ''), coalesce((e->>'factor')::numeric, 1)::numeric(14,3))::text x
           from jsonb_array_elements(p_lines) e) b), false)
      into same;
    if same then
      update public.nota_sales set nota_no = p_no, nota_date = p_date, subtotal = p_subtotal,
             discount = p_discount, total = p_total, pay_status = p_pay_status, updated_at = now()
       where nota_key = p_key;
      return jsonb_build_object('status', 'sama');
    end if;
  end if;

  -- Ada catatan lama (berbeda / pernah dibatalkan): kembalikan stoknya dulu
  if has_old and old.voided_at is null then
    insert into public.stock_movements (product_id, kind, qty, unit_price, reason, nota_key, nota_no)
    select s.product_id, 'batal_jual', s.qty * s.unit_factor, round(s.unit_price / s.unit_factor, 2), 'Nota diperbarui', p_key, old.nota_no
      from public.nota_sale_lines s join public.product_private pp2 on pp2.product_id = s.product_id
     where s.nota_key = p_key and pp2.track_stock;
    st := 'diperbarui';
  else
    st := 'tercatat';
  end if;
  select coalesce(jsonb_agg(jsonb_build_array(product_id, coalesce(unit, ''), unit_factor)), '[]'::jsonb) into old_l from public.nota_sale_lines where nota_key = p_key;
  delete from public.nota_sale_lines where nota_key = p_key;

  insert into public.nota_sales (nota_key, nota_no, nota_date, subtotal, discount, total, pay_status)
  values (p_key, p_no, p_date, p_subtotal, p_discount, p_total, p_pay_status)
  on conflict (nota_key) do update set nota_no = excluded.nota_no, nota_date = excluded.nota_date,
     subtotal = excluded.subtotal, discount = excluded.discount, total = excluded.total,
     pay_status = excluded.pay_status, updated_at = now(), voided_at = null, void_reason = null;

  for l in select * from jsonb_array_elements(p_lines) loop
    if (l->>'qty')::numeric <= 0 then raise exception 'Qty harus lebih dari 0'; end if;
    fac := coalesce((l->>'factor')::numeric, 1)::numeric(14,3);
    -- Satuan yang sudah pernah tercatat di nota ini memakai isi saat itu
    if not old_l @> jsonb_build_array(jsonb_build_array((l->>'product_id')::uuid, coalesce(btrim(l->>'unit'), ''), fac)) then
      perform public.check_unit((l->>'product_id')::uuid, l->>'unit', fac, l->>'name'); end if;
    insert into public.product_private (product_id) values ((l->>'product_id')::uuid) on conflict do nothing;
    select * into pp from public.product_private where product_id = (l->>'product_id')::uuid for update;
    insert into public.nota_sale_lines (nota_key, line_no, product_id, name, unit, unit_factor, base_unit, qty, unit_price, unit_cost)
    values (p_key, (l->>'line')::smallint, (l->>'product_id')::uuid, coalesce(l->>'name',''), nullif(btrim(l->>'unit'), ''), fac,
            (select coalesce(nullif(btrim(unit), ''), 'pcs') from public.products where id = (l->>'product_id')::uuid),
            (l->>'qty')::numeric, (l->>'price')::integer,
            case when pp.unit_cost is null then null else round((pp.unit_cost + coalesce(pp.extra_cost, 0)) * fac, 2) end);
  end loop;

  -- Cek stok cukup (per produk, dijumlah)
  for need in
    select s.product_id, sum(s.qty * s.unit_factor)::numeric(14,3) q, min(p.name) pname, pp3.stock_qty
      from public.nota_sale_lines s
      join public.product_private pp3 on pp3.product_id = s.product_id
      join public.products p on p.id = s.product_id
     where s.nota_key = p_key and pp3.track_stock
     group by s.product_id, pp3.stock_qty
  loop
    if need.stock_qty - need.q < 0 then
      short := short || jsonb_build_object('product_id', need.product_id, 'name', need.pname,
                                           'stok', need.stock_qty, 'perlu', need.q);
    end if;
  end loop;
  if jsonb_array_length(short) > 0 and not p_allow_negative then
    raise exception 'STOK_KURANG' using errcode = 'P0001', detail = short::text;
  end if;

  insert into public.stock_movements (product_id, kind, qty, unit_price, unit_cost, reason, nota_key, nota_no, happened_at)
  select s.product_id, 'jual', -s.qty * s.unit_factor, round(s.unit_price / s.unit_factor, 2), round(s.unit_cost / s.unit_factor, 2),
         'Penjualan nota' || case when s.unit_factor <> 1 then ' (' || trim_scale(s.qty)::text || ' ' || coalesce(s.unit, '') || ')' else '' end, p_key, p_no, now()
    from public.nota_sale_lines s join public.product_private pp4 on pp4.product_id = s.product_id
   where s.nota_key = p_key and pp4.track_stock;

  perform set_config('bp.internal', '1', true);
  update public.product_private set last_sold_at = now()
   where product_id in (select product_id from public.nota_sale_lines where nota_key = p_key);
  perform set_config('bp.internal', '', true);

  return jsonb_build_object('status', st, 'kurang', short);
end $$;

-- ---------- Fungsi: batalkan catatan nota (stok kembali) ----------
create or replace function public.void_nota_sale(p_key uuid, p_reason text default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare old public.nota_sales;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('nota:' || p_key::text));
  select * into old from public.nota_sales where nota_key = p_key for update;
  if not found then return jsonb_build_object('status', 'tidak_ada'); end if;
  if old.voided_at is not null then return jsonb_build_object('status', 'sudah_batal'); end if;
  insert into public.stock_movements (product_id, kind, qty, unit_price, reason, nota_key, nota_no)
  select s.product_id, 'batal_jual', s.qty * s.unit_factor, round(s.unit_price / s.unit_factor, 2), coalesce(nullif(btrim(p_reason),''), 'Nota dibatalkan'), p_key, old.nota_no
    from public.nota_sale_lines s join public.product_private pp on pp.product_id = s.product_id
   where s.nota_key = p_key and pp.track_stock;
  update public.nota_sales set voided_at = now(), void_reason = nullif(btrim(p_reason),''), updated_at = now()
   where nota_key = p_key;
  return jsonb_build_object('status', 'dibatalkan');
end $$;

-- ---------- Samakan stok dengan keadaan pesanan ----------
-- Membandingkan yang SEHARUSNYA (dari baris + status) dengan yang SUDAH tercatat
-- untuk pesanan ini, lalu mencatat selisihnya saja. Dipanggil berapa kali pun
-- hasilnya sama.
create or replace function public.order_sync_stock(p_id uuid, p_allow_negative boolean)
returns void language plpgsql security definer set search_path = public
as $$
declare o public.orders; r record; short jsonb := '[]'::jsonb; why text;
begin
  select * into o from public.orders where id = p_id;
  why := case o.status when 'batal' then 'Pesanan dibatalkan' when 'selesai' then 'Pesanan selesai' else 'Pesanan' end;
  -- Kunci stok semua produk terkait dengan urutan tetap
  insert into public.product_private (product_id)
    select distinct product_id from public.order_lines where order_id = p_id and product_id is not null
    on conflict (product_id) do nothing;
  perform 1 from public.product_private where product_id in (
      select product_id from public.order_lines where order_id = p_id and product_id is not null
      union select product_id from public.stock_movements where order_id = p_id)
    order by product_id for update;

  for r in
    with butuh as (
      select product_id, sum(qty * measure * unit_factor)::numeric(14,3) q, sum(amount) amt, sum(cost_total) cst, bool_and(cost_total is not null) ada
        from public.order_lines where order_id = p_id and product_id is not null group by product_id),
    ada as (
      select product_id,
             coalesce(sum(qty) filter (where kind in ('pesan','lepas_pesan')), 0) tahan,
             coalesce(-sum(qty) filter (where kind in ('jual','batal_jual')), 0) keluar
        from public.stock_movements where order_id = p_id group by product_id)
    select pp.product_id, p.name, pp.stock_qty, pp.reserved_qty,
           coalesce(a.tahan, 0) tahan, coalesce(a.keluar, 0) keluar,
           case when (pp.track_stock or a.product_id is not null) and o.status not in ('selesai','batal') then coalesce(b.q, 0) else 0 end mau_tahan,
           case when (pp.track_stock or a.product_id is not null) and o.status = 'selesai' then coalesce(b.q, 0) else 0 end mau_keluar,
           case when b.q > 0 then round(b.amt / b.q, 2) end harga,
           case when b.q > 0 and b.ada then round(b.cst / b.q, 2) end modal
      from public.product_private pp join public.products p on p.id = pp.product_id
      left join butuh b on b.product_id = pp.product_id left join ada a on a.product_id = pp.product_id
     where b.product_id is not null or a.product_id is not null
     order by pp.product_id
  loop
    -- Tersedia setelah perubahan ini; hanya diperiksa bila pesanan mengambil LEBIH banyak dari sebelumnya
    if r.mau_tahan + r.mau_keluar > r.tahan + r.keluar
       and (r.stock_qty - r.reserved_qty) - ((r.mau_tahan + r.mau_keluar) - (r.tahan + r.keluar)) < 0 then
      short := short || jsonb_build_object('product_id', r.product_id, 'name', r.name,
        'stok', greatest(0, r.stock_qty - r.reserved_qty + r.tahan + r.keluar), 'perlu', r.mau_tahan + r.mau_keluar);
    elsif r.mau_keluar > r.keluar and r.stock_qty - (r.mau_keluar - r.keluar) < 0 then
      short := short || jsonb_build_object('product_id', r.product_id, 'name', r.name, 'stok', r.stock_qty + r.keluar, 'perlu', r.mau_keluar);
    end if;
    if r.mau_tahan <> r.tahan then
      insert into public.stock_movements (product_id, kind, qty, reason, order_id, nota_no)
      values (r.product_id, case when r.mau_tahan > r.tahan then 'pesan' else 'lepas_pesan' end, r.mau_tahan - r.tahan, why, p_id, o.no);
    end if;
    if r.mau_keluar <> r.keluar then
      insert into public.stock_movements (product_id, kind, qty, unit_price, unit_cost, reason, order_id, nota_no)
      values (r.product_id, case when r.mau_keluar > r.keluar then 'jual' else 'batal_jual' end, r.keluar - r.mau_keluar, r.harga, r.modal, why, p_id, o.no);
      if r.mau_keluar > r.keluar then
        perform set_config('bp.internal', '1', true);
        update public.product_private set last_sold_at = now() where product_id = r.product_id;
        perform set_config('bp.internal', '', true);
      end if;
    end if;
  end loop;
  if jsonb_array_length(short) > 0 and not coalesce(p_allow_negative, false) then
    raise exception 'STOK_KURANG' using errcode = 'P0001', detail = short::text;
  end if;
end $$;

create or replace function public.order_sync_paid(p_id uuid)
returns bigint language sql security definer set search_path = public
as $$
  update public.orders set updated_at = now(), paid = coalesce((
    select sum(case kind when 'bayar' then amount else -amount end) from public.order_payments
     where order_id = p_id and voided_at is null), 0)
   where id = p_id returning paid;
$$;

-- ---------- Fungsi: simpan pesanan (buat atau ubah) ----------
-- p_rev kosong = buat baru. Kirim ulang dengan id yang sama tidak membuat pesanan kedua.
-- p_rev terisi = ubah; ditolak (KONFLIK) bila sudah diubah dari perangkat lain.
create or replace function public.save_order(
  p_id uuid, p_rev integer, p_order jsonb, p_lines jsonb,
  p_payment jsonb default null, p_allow_negative boolean default false)
returns public.orders
language plpgsql security definer set search_path = public
as $$
declare
  o public.orders; ada boolean; h text; e jsonb; n integer := 0;
  v_qty numeric(14,3); v_len numeric(10,3); v_wid numeric(10,3); v_meas numeric(14,6);
  v_price bigint; v_fee bigint; v_cost numeric(14,2); v_fac numeric(14,3); v_pid uuid; v_base text; old_l jsonb; ol jsonb; v_amt bigint; v_sub bigint := 0;
  cust uuid; v_disc bigint; v_date date; names text[] := '{}'; st text;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Kunci pesanan kosong'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Isi minimal satu barang'; end if;
  if jsonb_array_length(p_lines) > 50 then raise exception 'Maksimal 50 barang per pesanan'; end if;
  perform pg_advisory_xact_lock(hashtext('pesanan:' || p_id::text));
  h := md5(p_order::text || p_lines::text);
  select * into o from public.orders where id = p_id for update;
  ada := found;
  if ada then
    if o.last_hash = h and o.rev = coalesce(p_rev, 0) + 1 then  -- kiriman ulang yang sama persis
      if exists (select 1 from public.order_payments where id = (p_payment->>'id')::uuid and amount <> (p_payment->>'amount')::bigint) then
        raise exception 'KUNCI_DIPAKAI: pesanan % sudah tersimpan dengan pembayaran lain', o.no; end if;
      return o;
    end if;
    if o.rev <> coalesce(p_rev, 1) then
      raise exception 'KONFLIK: pesanan % sudah diubah dari perangkat atau tab lain', o.no using errcode = 'P0001'; end if;
    if o.status = 'batal' then raise exception 'Pesanan yang dibatalkan tidak bisa diubah'; end if;
  elsif p_rev is not null then
    raise exception 'Pesanan tidak ditemukan';
  end if;

  v_date := (p_order->>'order_date')::date;
  if v_date is null then raise exception 'Tanggal pesanan kosong'; end if;

  -- Pelanggan: pakai yang ada, atau catat yang baru
  cust := nullif(p_order->>'customer_id', '')::uuid;
  if cust is not null and not exists (select 1 from public.customers where id = cust) then
    if coalesce(btrim(p_order->>'customer_name'), '') = '' then raise exception 'Pelanggan tidak ditemukan'; end if;
    insert into public.customers (id, name, phone) values (cust, p_order->>'customer_name', nullif(btrim(p_order->>'customer_phone'), ''));
  end if;

  if not ada then
    st := case when coalesce((p_order->>'direct')::boolean, false) then 'selesai' else coalesce(p_order->>'status', 'baru') end;
    if st = 'batal' then raise exception 'Pesanan baru tidak bisa langsung dibatalkan'; end if;
    insert into public.orders (id, no, order_date, status, direct, completed_at, rev)
    values (p_id, public.next_doc_no('PS', v_date), v_date, st, coalesce((p_order->>'direct')::boolean, false),
            case when st = 'selesai' then now() end, 1);
  end if;

  select coalesce(jsonb_object_agg(id, to_jsonb(l)), '{}'::jsonb) into old_l from public.order_lines l where order_id = p_id;
  delete from public.order_lines where order_id = p_id;
  for e in select * from jsonb_array_elements(p_lines) loop
    n := n + 1;
    v_qty := (e->>'qty')::numeric; v_len := (e->>'length_m')::numeric; v_wid := (e->>'width_m')::numeric;
    v_price := coalesce((e->>'unit_price')::bigint, 0); v_fee := coalesce((e->>'design_fee')::bigint, 0); v_cost := (e->>'unit_cost')::numeric;
    v_pid := nullif(e->>'product_id', '')::uuid; v_fac := coalesce((e->>'unit_factor')::numeric, 1); ol := old_l->(e->>'id');
    if coalesce(btrim(e->>'name'), '') = '' then raise exception 'Nama barang nomor % kosong', n; end if;
    if v_qty is null or v_qty <= 0 then raise exception 'Jumlah "%" harus lebih dari 0', e->>'name'; end if;
    if (v_len is null) <> (v_wid is null) then raise exception 'Isi panjang dan lebar "%"', e->>'name'; end if;
    -- Baris lama mempertahankan isi satuan saat transaksi; baris baru harus cocok dengan pengaturan sekarang
    if ol is not null and ol->>'product_id' is not distinct from v_pid::text and ol->>'unit' is not distinct from nullif(btrim(e->>'unit'), '')
       and (ol->>'unit_factor')::numeric = v_fac then
      v_base := ol->>'base_unit';
    else
      if v_len is null then perform public.check_unit(v_pid, e->>'unit', v_fac, e->>'name'); elsif v_fac <> 1 then raise exception 'Harga per m2 tidak memakai konversi satuan'; end if;
      v_base := (select coalesce(nullif(btrim(unit), ''), 'pcs') from public.products where id = v_pid);
    end if;
    v_meas := coalesce(v_len * v_wid, 1);
    if v_pid is not null and round(v_qty * v_meas * v_fac, 3) <= 0 then raise exception 'Jumlah "%" terlalu kecil untuk stok', e->>'name'; end if;
    -- Harga per lembar dibulatkan dulu, supaya sama dengan angka di nota
    v_amt := round(v_qty * round(v_price * v_meas)) + v_fee;
    v_sub := v_sub + v_amt;
    names := names || (btrim(e->>'name') || case when v_qty <> 1 or v_fac <> 1 then ' ×' || trim_scale(v_qty)::text || case when v_fac <> 1 then ' ' || btrim(e->>'unit') else '' end else '' end);
    insert into public.order_lines (id, order_id, line_no, product_id, name, unit, unit_factor, base_unit, spec, length_m, width_m, measure, qty,
                                    unit_price, design_fee, amount, unit_cost, cost_total, note)
    values (coalesce((e->>'id')::uuid, gen_random_uuid()), p_id, n, v_pid, btrim(e->>'name'), nullif(btrim(e->>'unit'), ''), v_fac, v_base,
            coalesce(e->'spec', '{}'::jsonb), v_len, v_wid, v_meas, v_qty, v_price, v_fee, v_amt, v_cost,
            case when v_cost is not null then round(v_cost * v_meas * v_qty) end, nullif(btrim(e->>'note'), ''));
  end loop;
  v_disc := coalesce((p_order->>'discount')::bigint, 0);
  if v_disc < 0 or v_disc > v_sub then raise exception 'Diskon tidak boleh lebih besar dari subtotal'; end if;

  update public.orders set
    order_date = v_date, due_date = nullif(p_order->>'due_date', '')::date,
    customer_id = cust, customer_name = nullif(btrim(p_order->>'customer_name'), ''), customer_phone = nullif(btrim(p_order->>'customer_phone'), ''),
    subtotal = v_sub, discount = v_disc, total = v_sub - v_disc, notes = nullif(btrim(p_order->>'notes'), ''),
    summary = array_to_string(names, ', '), last_hash = h, updated_at = now(), rev = case when ada then rev + 1 else 1 end
   where id = p_id returning * into o;

  if p_payment is not null and coalesce((p_payment->>'amount')::bigint, 0) > 0 then
    perform public.add_order_payment((p_payment->>'id')::uuid, p_id, 'bayar', (p_payment->>'amount')::bigint,
      p_payment->>'method', coalesce((p_payment->>'paid_on')::date, v_date), p_payment->>'note');
  end if;
  perform public.order_sync_stock(p_id, p_allow_negative);
  select * into o from public.orders where id = p_id;
  return o;
end $$;

-- ---------- Fungsi: ubah status ----------
create or replace function public.set_order_status(
  p_id uuid, p_status text, p_reason text default null, p_allow_negative boolean default false)
returns public.orders
language plpgsql security definer set search_path = public
as $$
declare o public.orders;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('baru','menunggu_bayar','menunggu_desain','produksi','siap','selesai','batal') then raise exception 'Status tidak dikenal'; end if;
  perform pg_advisory_xact_lock(hashtext('pesanan:' || p_id::text));
  select * into o from public.orders where id = p_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan'; end if;
  if o.status = p_status then return o; end if;
  if p_status = 'batal' and coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan pembatalan wajib diisi'; end if;
  update public.orders set status = p_status, rev = rev + 1, updated_at = now(),
    completed_at = case when p_status = 'selesai' then now() end,
    cancelled_at = case when p_status = 'batal' then now() end,
    cancel_reason = case when p_status = 'batal' then btrim(p_reason) end
   where id = p_id;
  perform public.order_sync_stock(p_id, p_allow_negative);
  select * into o from public.orders where id = p_id;
  return o;
end $$;

-- ---------- Fungsi: pembayaran pelanggan ----------
create or replace function public.add_order_payment(
  p_key uuid, p_order uuid, p_kind text, p_amount bigint, p_method text, p_date date, p_note text default null)
returns public.orders
language plpgsql security definer set search_path = public
as $$
declare o public.orders; b public.order_payments;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_key is null then raise exception 'Kunci pembayaran kosong'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  perform pg_advisory_xact_lock(hashtext('pesanan:' || p_order::text));
  select * into o from public.orders where id = p_order for update;
  if not found then raise exception 'Pesanan tidak ditemukan'; end if;
  select * into b from public.order_payments where id = p_key;
  if found then
    if b.order_id <> p_order or b.amount <> p_amount or b.kind <> p_kind then
      raise exception 'KUNCI_DIPAKAI: pembayaran sebelumnya sudah tercatat dengan jumlah lain'; end if;
    return o;  -- kiriman ulang
  end if;
  if p_kind = 'bayar' then
    if o.status = 'batal' then raise exception 'Pesanan sudah dibatalkan'; end if;
    if p_amount > o.total - o.paid then raise exception 'LEBIH_BAYAR: sisa tagihan hanya %', greatest(0, o.total - o.paid); end if;
  elsif p_kind = 'kembali' then
    if p_amount > o.paid then raise exception 'Uang yang pernah diterima hanya %', o.paid; end if;
  else raise exception 'Jenis pembayaran tidak dikenal'; end if;
  insert into public.order_payments (id, order_id, kind, amount, method, paid_on, note)
  values (p_key, p_order, p_kind, p_amount, p_method, coalesce(p_date, current_date), nullif(btrim(p_note), ''));
  perform public.order_sync_paid(p_order);
  select * into o from public.orders where id = p_order;
  return o;
end $$;

create or replace function public.void_order_payment(p_id uuid, p_reason text)
returns public.orders
language plpgsql security definer set search_path = public
as $$
declare b public.order_payments; o public.orders;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;
  select * into b from public.order_payments where id = p_id;
  if not found then raise exception 'Pembayaran tidak ditemukan'; end if;
  perform pg_advisory_xact_lock(hashtext('pesanan:' || b.order_id::text));
  update public.order_payments set voided_at = now(), void_reason = btrim(p_reason) where id = p_id and voided_at is null;
  if public.order_sync_paid(b.order_id) < 0 then
    raise exception 'Batalkan dulu catatan pengembalian uangnya'; end if;
  select * into o from public.orders where id = b.order_id;
  return o;
end $$;

-- ---------- Fungsi: pembelian ----------
create or replace function public.save_purchase(
  p_id uuid, p_data jsonb, p_lines jsonb, p_payment jsonb default null, p_update_cost boolean default false)
returns public.purchases
language plpgsql security definer set search_path = public
as $$
declare b public.purchases; e jsonb; n integer := 0; v_qty numeric(14,3); v_fac numeric(14,3); v_unit text; v_cost bigint; v_sub bigint := 0; v_date date;
  sup uuid; pr public.products; names text[] := '{}';
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Kunci pembelian kosong'; end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Isi minimal satu barang'; end if;
  perform pg_advisory_xact_lock(hashtext('beli:' || p_id::text));
  select * into b from public.purchases where id = p_id;
  if found then
    if b.last_hash is distinct from md5(p_data::text || p_lines::text)
       or exists (select 1 from public.purchase_payments where id = (p_payment->>'id')::uuid and amount <> (p_payment->>'amount')::bigint) then
      raise exception 'KUNCI_DIPAKAI: pembelian % sudah tercatat dengan isi lain', b.no; end if;
    return b;  -- kiriman ulang: stok tidak bertambah lagi
  end if;
  v_date := (p_data->>'purchase_date')::date;
  if v_date is null then raise exception 'Tanggal pembelian kosong'; end if;
  if coalesce(btrim(p_data->>'supplier_name'), '') <> '' then
    insert into public.suppliers (name) values (p_data->>'supplier_name') on conflict do nothing;
    select id into sup from public.suppliers where lower(btrim(name)) = lower(btrim(p_data->>'supplier_name'));
  end if;
  insert into public.purchases (id, no, supplier_id, supplier_name, purchase_date, invoice_no, extra_cost, notes)
  values (p_id, public.next_doc_no('PB', v_date), sup, (select name from public.suppliers where id = sup), v_date,
          nullif(btrim(p_data->>'invoice_no'), ''), coalesce((p_data->>'extra_cost')::bigint, 0), nullif(btrim(p_data->>'notes'), ''))
  returning * into b;
  -- Kunci stok dengan urutan tetap
  insert into public.product_private (product_id) select distinct (x->>'product_id')::uuid from jsonb_array_elements(p_lines) x on conflict do nothing;
  perform 1 from public.product_private where product_id in (select (x->>'product_id')::uuid from jsonb_array_elements(p_lines) x) order by product_id for update;
  for e in select * from jsonb_array_elements(p_lines) loop
    n := n + 1; v_qty := (e->>'qty')::numeric; v_cost := (e->>'unit_cost')::bigint;
    select * into pr from public.products where id = (e->>'product_id')::uuid;
    if not found then raise exception 'Produk nomor % tidak ditemukan', n; end if;
    if v_qty is null or v_qty <= 0 then raise exception 'Jumlah "%" harus lebih dari 0', pr.name; end if;
    if v_cost is null then raise exception 'Harga beli "%" belum diisi', pr.name; end if;
    v_unit := coalesce(nullif(btrim(e->>'unit'), ''), nullif(btrim(pr.unit), ''), 'pcs'); v_fac := coalesce((e->>'unit_factor')::numeric, 1);
    perform public.check_unit(pr.id, v_unit, v_fac, pr.name);
    if round(v_qty * v_fac, 3) <= 0 then raise exception 'Jumlah "%" terlalu kecil untuk stok', pr.name; end if;
    v_sub := v_sub + round(v_qty * v_cost);
    names := names || (e->>'name' || ' ×' || trim_scale(v_qty)::text || ' ' || v_unit);
    insert into public.purchase_lines (purchase_id, line_no, product_id, name, unit, unit_factor, base_unit, qty, unit_cost, amount)
    values (p_id, n, pr.id, e->>'name', v_unit, v_fac, coalesce(nullif(btrim(pr.unit), ''), 'pcs'), v_qty, v_cost, round(v_qty * v_cost));
    insert into public.stock_movements (product_id, kind, qty, unit_cost, reason, purchase_id, nota_no)
    values (pr.id, 'masuk', v_qty * v_fac, round(v_cost / v_fac, 2), 'Pembelian' || coalesce(' dari ' || b.supplier_name, '') || case when v_fac <> 1 then ' (' || trim_scale(v_qty)::text || ' ' || v_unit || ')' else '' end, p_id, b.no);
    if p_update_cost then update public.product_units set buy_price = v_cost, updated_at = now() where product_id = pr.id and lower(btrim(unit)) = lower(v_unit); end if;
  end loop;
  if p_update_cost then  -- modal per satuan dasar = nilai beli / jumlah satuan dasar
    update public.product_private pp set unit_cost = x.c
      from (select product_id, round(sum(amount) / sum(qty * unit_factor), 2) c from public.purchase_lines where purchase_id = p_id group by product_id) x
     where pp.product_id = x.product_id;
  end if;
  update public.purchases set subtotal = v_sub, total = v_sub + extra_cost, summary = array_to_string(names, ', '), last_hash = md5(p_data::text || p_lines::text) where id = p_id;
  if p_payment is not null and coalesce((p_payment->>'amount')::bigint, 0) > 0 then
    perform public.add_purchase_payment((p_payment->>'id')::uuid, p_id, (p_payment->>'amount')::bigint, p_payment->>'method',
      coalesce((p_payment->>'paid_on')::date, v_date), p_payment->>'note');
  end if;
  select * into b from public.purchases where id = p_id;
  return b;
end $$;

create or replace function public.add_purchase_payment(
  p_key uuid, p_purchase uuid, p_amount bigint, p_method text, p_date date, p_note text default null)
returns public.purchases
language plpgsql security definer set search_path = public
as $$
declare b public.purchases; y public.purchase_payments;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_key is null then raise exception 'Kunci pembayaran kosong'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  select * into b from public.purchases where id = p_purchase for update;
  if not found then raise exception 'Pembelian tidak ditemukan'; end if;
  select * into y from public.purchase_payments where id = p_key;
  if found then
    if y.purchase_id <> p_purchase or y.amount <> p_amount then raise exception 'KUNCI_DIPAKAI: pembayaran sebelumnya sudah tercatat dengan jumlah lain'; end if;
    return b;
  end if;
  if b.voided_at is not null then raise exception 'Pembelian sudah dibatalkan'; end if;
  if p_amount > b.total - b.paid then raise exception 'LEBIH_BAYAR: sisa utang hanya %', b.total - b.paid; end if;
  insert into public.purchase_payments (id, purchase_id, amount, method, paid_on, note)
  values (p_key, p_purchase, p_amount, p_method, coalesce(p_date, current_date), nullif(btrim(p_note), ''));
  update public.purchases set updated_at = now(), paid = (select coalesce(sum(amount), 0) from public.purchase_payments where purchase_id = p_purchase and voided_at is null)
   where id = p_purchase returning * into b;
  return b;
end $$;

create or replace function public.void_purchase_payment(p_id uuid, p_reason text)
returns public.purchases
language plpgsql security definer set search_path = public
as $$
declare b public.purchases; pid uuid;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;
  select purchase_id into pid from public.purchase_payments where id = p_id;
  if not found then raise exception 'Pembayaran tidak ditemukan'; end if;
  perform 1 from public.purchases where id = pid for update;
  update public.purchase_payments set voided_at = now(), void_reason = btrim(p_reason) where id = p_id and voided_at is null;
  update public.purchases set updated_at = now(), paid = (select coalesce(sum(amount), 0) from public.purchase_payments where purchase_id = pid and voided_at is null)
   where id = pid returning * into b;
  return b;
end $$;

-- Membatalkan pembelian: stok ditarik lagi. Pembayaran harus dibatalkan dulu supaya uang tidak hilang jejak.
create or replace function public.void_purchase(p_id uuid, p_reason text, p_allow_negative boolean default false)
returns public.purchases
language plpgsql security definer set search_path = public
as $$
declare b public.purchases; r record; short jsonb := '[]'::jsonb;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;
  select * into b from public.purchases where id = p_id for update;
  if not found then raise exception 'Pembelian tidak ditemukan'; end if;
  if b.voided_at is not null then return b; end if;
  if b.paid > 0 then raise exception 'Batalkan dulu pembayaran ke supplier di pembelian ini'; end if;
  perform 1 from public.product_private where product_id in (select product_id from public.purchase_lines where purchase_id = p_id) order by product_id for update;
  for r in select l.product_id, sum(l.qty * l.unit_factor)::numeric(14,3) q, min(l.name) nm, pp.stock_qty from public.purchase_lines l
             join public.product_private pp on pp.product_id = l.product_id where l.purchase_id = p_id group by l.product_id, pp.stock_qty order by 1 loop
    if r.stock_qty - r.q < 0 then short := short || jsonb_build_object('product_id', r.product_id, 'name', r.nm, 'stok', r.stock_qty, 'perlu', r.q); end if;
    insert into public.stock_movements (product_id, kind, qty, reason, purchase_id, nota_no)
    values (r.product_id, 'koreksi', -r.q, 'Pembelian dibatalkan: ' || btrim(p_reason), p_id, b.no);
  end loop;
  if jsonb_array_length(short) > 0 and not p_allow_negative then raise exception 'STOK_KURANG' using errcode = 'P0001', detail = short::text; end if;
  update public.purchases set voided_at = now(), void_reason = btrim(p_reason), updated_at = now() where id = p_id returning * into b;
  return b;
end $$;

-- ---------- Riwayat aktivitas ----------
create table if not exists public.activity_log (
  id        bigint generated always as identity primary key,
  at        timestamptz not null default now(),
  user_id   uuid default auth.uid(),
  action    text not null,           -- buat | ubah | hapus
  entity    text not null,           -- nama tabel
  entity_id text,
  label     text,
  changes   jsonb                    -- {kolom: [lama, baru]}
);
create index if not exists activity_log_at_idx on public.activity_log (at desc);

create or replace function public.log_activity()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r jsonb := coalesce(n, o); d jsonb; lbl text;
  -- Kolom turunan: berubah otomatis, tidak perlu dicatat
  skip text[] := array['updated_at','created_at','created_by','availability','stock_qty','reserved_qty','last_sold_at','rev','last_hash',
                       'summary','subtotal','paid','completed_at','cancelled_at','voided_at','sort_order',
                       'customer_id','supplier_id','category_id'];
  act text := case tg_op when 'INSERT' then 'buat' when 'UPDATE' then 'ubah' else 'hapus' end;
begin
  -- Pesanan dan pembelian disusun bertahap dalam satu simpan: catat sekali, setelah lengkap
  if tg_table_name in ('orders','purchases') then
    if tg_op = 'INSERT' then return null; end if;
    if o->>'last_hash' is null then act := 'buat'; end if;
  end if;
  if act = 'buat' and tg_op = 'UPDATE' then
    d := jsonb_build_object('total', jsonb_build_array(null, n->'total'));
  elsif tg_op = 'UPDATE' then
    select jsonb_object_agg(k, jsonb_build_array(o->k, n->k)) into d from jsonb_object_keys(n) k
     where not (k = any(skip)) and (o->k) is distinct from (n->k);
    if d is null then return null; end if;
  end if;
  -- Mutasi stok dari nota, pesanan, dan pembelian sudah tercatat lewat transaksinya
  if tg_table_name = 'stock_movements' and (r->>'nota_key' is not null or r->>'order_id' is not null or r->>'purchase_id' is not null) then return null; end if;
  lbl := case tg_table_name
    when 'product_private' then (select name from public.products where id = (r->>'product_id')::uuid)
    when 'stock_movements' then (select name from public.products where id = (r->>'product_id')::uuid) || ' (' || (r->>'kind') || ' ' || trim_scale((r->>'qty')::numeric)::text || ')'
    when 'orders' then r->>'no' when 'purchases' then r->>'no' when 'nota_sales' then r->>'nota_no'
    when 'order_payments' then (select no from public.orders where id = (r->>'order_id')::uuid)
    when 'purchase_payments' then (select no from public.purchases where id = (r->>'purchase_id')::uuid)
    when 'order_files' then (select no from public.orders where id = (r->>'order_id')::uuid) || ': ' || (r->>'name')
    when 'product_units' then coalesce((select name from public.products where id = (r->>'product_id')::uuid), 'Produk') || ' per ' || (r->>'unit')
    when 'admins' then coalesce(r->>'display_name', 'Admin')
    else r->>'name' end;
  if tg_op = 'INSERT' and tg_table_name in ('order_payments','purchase_payments') then
    d := jsonb_build_object('amount', jsonb_build_array(null, n->'amount'), 'method', jsonb_build_array(null, n->'method')); end if;
  if tg_op = 'INSERT' and tg_table_name = 'product_units' then
    d := jsonb_build_object('factor', jsonb_build_array(null, n->'factor'), 'price', jsonb_build_array(null, n->'price')); end if;
  if tg_table_name = 'product_private' and tg_op <> 'UPDATE' then return null; end if;
  insert into public.activity_log (action, entity, entity_id, label, changes)
  values (act, tg_table_name,
          coalesce(r->>'id', r->>'product_id', r->>'nota_key', r->>'user_id'), lbl, d);
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['products','product_private','product_units','units','categories','suppliers','customers','stock_movements','nota_sales',
                           'order_payments','order_files','purchase_payments','admins'] loop
    execute format('drop trigger if exists trg_log_activity on public.%I', t);
    execute format('create trigger trg_log_activity after insert or update or delete on public.%I for each row execute function public.log_activity()', t);
  end loop;
  foreach t in array array['orders','purchases'] loop
    execute format('drop trigger if exists trg_log_activity on public.%I', t);
    execute format('create trigger trg_log_activity after insert or update on public.%I for each row execute function public.log_activity()', t);
  end loop;
end $$;

-- ---------- Fungsi: profil admin ----------
create or replace function public.update_admin_profile(p_name text)
returns text language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  update public.admins set display_name = left(nullif(btrim(p_name), ''), 60) where user_id = auth.uid();
  return left(nullif(btrim(p_name), ''), 60);
end $$;

-- ---------- Hak akses ----------
do $$ declare t text; begin
  foreach t in array array['units','product_units','customers','orders','order_lines','order_payments','order_files','purchases','purchase_lines','purchase_payments','activity_log','doc_counters'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
  foreach t in array array['product_units','orders','order_lines','order_payments','purchases','purchase_lines','purchase_payments','activity_log'] loop
    execute format('drop policy if exists "admin baca" on public.%I', t);
    execute format('create policy "admin baca" on public.%I for select to authenticated using (public.is_admin())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['units','customers','order_files'] loop
    execute format('drop policy if exists "admin kelola" on public.%I', t);
    execute format('create policy "admin kelola" on public.%I for all to authenticated using (public.is_admin()) with check (public.is_admin())', t);
  end loop;
end $$;
grant select, insert, update, delete on public.customers, public.units to authenticated;
grant select, insert, delete on public.order_files to authenticated;
do $$ declare f text; begin
  foreach f in array array[
    'next_doc_no(text,date)','order_sync_stock(uuid,boolean)','order_sync_paid(uuid)','log_activity()','check_unit(uuid,text,numeric,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array[
    'add_stock_movement(uuid,text,numeric,text,timestamptz,numeric,boolean,uuid)',
    'save_order(uuid,integer,jsonb,jsonb,jsonb,boolean)','set_order_status(uuid,text,text,boolean)',
    'add_order_payment(uuid,uuid,text,bigint,text,date,text)','void_order_payment(uuid,text)',
    'save_purchase(uuid,jsonb,jsonb,jsonb,boolean)','add_purchase_payment(uuid,uuid,bigint,text,date,text)',
    'void_purchase_payment(uuid,text)','void_purchase(uuid,text,boolean)','update_admin_profile(text)','save_product_units(uuid,jsonb)',
    'post_nota_sale(uuid,text,date,integer,integer,integer,text,jsonb,boolean)','void_nota_sale(uuid,text)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

-- ---------- File desain pelanggan: penyimpanan PRIVAT, hanya admin ----------
insert into storage.buckets (id, name, public, file_size_limit)
values ('order-files', 'order-files', false, 20971520)
on conflict (id) do update set public = false;
drop policy if exists "admin baca file pesanan" on storage.objects;
create policy "admin baca file pesanan" on storage.objects for select to authenticated
  using (bucket_id = 'order-files' and public.is_admin());
drop policy if exists "admin unggah file pesanan" on storage.objects;
create policy "admin unggah file pesanan" on storage.objects for insert to authenticated
  with check (bucket_id = 'order-files' and public.is_admin());
drop policy if exists "admin hapus file pesanan" on storage.objects;
create policy "admin hapus file pesanan" on storage.objects for delete to authenticated
  using (bucket_id = 'order-files' and public.is_admin());

commit;
notify pgrst, 'reload schema';
