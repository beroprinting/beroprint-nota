-- =====================================================================
-- BeroPrint: migrasi 002 - Produk & Stok
-- Jalankan SETELAH schema.sql, sekali, di Supabase > SQL Editor > Run.
-- Aman dijalankan ulang. Hanya MENAMBAH kolom/tabel/fungsi; tidak
-- menghapus tabel atau baris data.
--
-- Isi:
--   * products: sku, variant, specs, status (aktif/arsip)
--   * product_private: modal boleh kosong (= belum diisi), biaya tambahan,
--     pemasok, stok desimal, stok dipesan, tanggal terakhir terjual
--   * stock_movements: jenis baru, alasan, referensi nota, stok sesudahnya;
--     hanya bisa DITAMBAH lewat fungsi, tidak bisa diubah/dihapus
--   * nota_sales + nota_sale_lines: catatan nota yang sudah dicatat ke stok
--   * fungsi add_stock_movement, post_nota_sale, void_nota_sale
-- Semua data baru hanya bisa dibaca akun admin.
-- =====================================================================

-- ---------- products (publik) ----------
alter table public.products add column if not exists sku     text;
alter table public.products add column if not exists variant text;
alter table public.products add column if not exists specs   text;
alter table public.products add column if not exists status  text not null default 'aktif';
do $$ begin
  alter table public.products add constraint products_status_chk check (status in ('aktif','arsip'));
exception when duplicate_object then null; end $$;
create unique index if not exists products_sku_uniq on public.products (lower(sku)) where sku is not null and sku <> '';

-- Produk arsip tidak pernah tampil di katalog
create or replace function public.products_guard()
returns trigger language plpgsql set search_path = public
as $$
begin
  if new.status = 'arsip' then new.published := false; end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_products_guard on public.products;
create trigger trg_products_guard before insert or update on public.products
  for each row execute function public.products_guard();

drop policy if exists "publik baca produk terbit" on public.products;
create policy "publik baca produk terbit" on public.products
  for select to anon, authenticated
  using ((published and status = 'aktif') or public.is_admin());

-- ---------- product_private (admin saja) ----------
alter table public.product_private alter column unit_cost drop not null;
alter table public.product_private alter column unit_cost drop default;
alter table public.product_private add column if not exists extra_cost      integer check (extra_cost >= 0);
alter table public.product_private add column if not exists extra_cost_note text;
alter table public.product_private add column if not exists supplier        text;
alter table public.product_private add column if not exists reserved_qty    numeric(14,3) not null default 0;
alter table public.product_private add column if not exists last_sold_at    timestamptz;
alter table public.product_private alter column stock_qty    type numeric(14,3) using stock_qty::numeric;
alter table public.product_private alter column low_stock_at type numeric(14,3) using low_stock_at::numeric;
do $$ begin
  alter table public.product_private add constraint pp_reserved_chk check (reserved_qty >= 0);
exception when duplicate_object then null; end $$;

-- Angka stok hanya boleh berubah lewat riwayat stok (fungsi di bawah)
create or replace function public.product_private_guard()
returns trigger language plpgsql set search_path = public
as $$
begin
  if coalesce(current_setting('bp.internal', true), '') <> '1' then
    if tg_op = 'INSERT' then
      new.stock_qty := 0; new.reserved_qty := 0; new.last_sold_at := null;
    else
      new.stock_qty := old.stock_qty;
      new.reserved_qty := old.reserved_qty;
      new.last_sold_at := old.last_sold_at;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists trg_product_private_guard on public.product_private;
create trigger trg_product_private_guard before insert or update on public.product_private
  for each row execute function public.product_private_guard();

-- Ketersediaan publik = stok fisik - stok dipesan
create or replace function public.sync_availability()
returns trigger language plpgsql security definer set search_path = public
as $$
declare free numeric := new.stock_qty - new.reserved_qty;
begin
  update public.products
     set availability = case
           when not new.track_stock        then 'pesan'
           when free <= 0                  then 'habis'
           when free <= new.low_stock_at   then 'terbatas'
           else 'tersedia' end
   where id = new.product_id;
  return new;
end $$;

-- ---------- stock_movements (admin saja, hanya tambah) ----------
alter table public.stock_movements alter column qty type numeric(14,3) using qty::numeric;
alter table public.stock_movements drop constraint if exists stock_movements_kind_check;
do $$ begin
  alter table public.stock_movements add constraint stock_movements_kind_check check (kind in
    ('beli','jual','sesuaikan',                                   -- jenis lama (tetap sah)
     'masuk','stok_awal','retur','rusak','koreksi','batal_jual',  -- mengubah stok fisik
     'pesan','lepas_pesan'));                                     -- mengubah stok dipesan
exception when duplicate_object then null; end $$;
alter table public.stock_movements add column if not exists reason      text;
alter table public.stock_movements add column if not exists nota_key    uuid;
alter table public.stock_movements add column if not exists nota_no     text;
alter table public.stock_movements add column if not exists stock_after numeric(14,3);
alter table public.stock_movements add column if not exists created_by  uuid default auth.uid();
create index if not exists stock_movements_product_idx on public.stock_movements (product_id, happened_at desc);
create index if not exists stock_movements_nota_idx    on public.stock_movements (nota_key);

drop policy if exists "admin kelola riwayat stok" on public.stock_movements;
drop policy if exists "admin baca riwayat stok" on public.stock_movements;
create policy "admin baca riwayat stok" on public.stock_movements
  for select to authenticated using (public.is_admin());
revoke insert, update, delete on public.stock_movements from authenticated;

-- Mutasi menambah/mengurangi stok dan mencatat stok sesudahnya
create or replace function public.apply_stock_movement()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  perform set_config('bp.internal', '1', true);
  insert into public.product_private (product_id) values (new.product_id)
    on conflict (product_id) do nothing;
  if new.kind in ('pesan','lepas_pesan') then
    update public.product_private set reserved_qty = reserved_qty + new.qty
     where product_id = new.product_id
     returning stock_qty into new.stock_after;
  else
    update public.product_private set stock_qty = stock_qty + new.qty
     where product_id = new.product_id
     returning stock_qty into new.stock_after;
  end if;
  perform set_config('bp.internal', '', true);
  return new;
end $$;
drop trigger if exists trg_apply_stock_movement on public.stock_movements;
create trigger trg_apply_stock_movement
  before insert on public.stock_movements
  for each row execute function public.apply_stock_movement();

-- ---------- Catatan nota yang dicatat ke stok ----------
create table if not exists public.nota_sales (
  nota_key    uuid primary key,              -- kunci acak dari perangkat (anti dobel)
  nota_no     text not null,
  nota_date   date not null,
  subtotal    integer not null default 0,
  discount    integer not null default 0,
  total       integer not null default 0,
  pay_status  text,
  posted_at   timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  voided_at   timestamptz,
  void_reason text,
  created_by  uuid default auth.uid()
);
create table if not exists public.nota_sale_lines (
  id          bigint generated always as identity primary key,
  nota_key    uuid not null references public.nota_sales(nota_key) on delete cascade,
  line_no     smallint not null,
  product_id  uuid not null references public.products(id),
  name        text not null,                 -- nama barang seperti di nota
  qty         numeric(14,3) not null check (qty > 0),
  unit_price  integer not null check (unit_price >= 0),
  unit_cost   integer                        -- modal total/unit SAAT dicatat (null = belum diisi)
);
create index if not exists nota_sale_lines_key_idx on public.nota_sale_lines (nota_key);
create index if not exists nota_sales_no_idx on public.nota_sales (nota_no);
alter table public.nota_sales enable row level security;
alter table public.nota_sale_lines enable row level security;
drop policy if exists "admin baca nota tercatat" on public.nota_sales;
create policy "admin baca nota tercatat" on public.nota_sales
  for select to authenticated using (public.is_admin());
drop policy if exists "admin baca baris nota" on public.nota_sale_lines;
create policy "admin baca baris nota" on public.nota_sale_lines
  for select to authenticated using (public.is_admin());

-- ---------- Fungsi: mutasi stok manual ----------
-- p_qty selalu positif; tandanya ditentukan jenisnya.
--   masuk / stok_awal / retur  : + stok fisik
--   rusak                       : - stok fisik (alasan wajib)
--   koreksi                     : +/- stok fisik (alasan wajib; p_qty boleh negatif)
--   pesan / lepas_pesan         : +/- stok dipesan
create or replace function public.add_stock_movement(
  p_product uuid, p_kind text, p_qty numeric, p_reason text default null,
  p_happened_at timestamptz default null, p_unit_cost integer default null,
  p_allow_negative boolean default false)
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

  insert into public.product_private (product_id) values (p_product) on conflict (product_id) do nothing;
  select * into pp from public.product_private where product_id = p_product for update;
  if p_kind = 'lepas_pesan' and pp.reserved_qty + q < 0 then
    raise exception 'Stok dipesan hanya %', pp.reserved_qty; end if;
  if p_kind not in ('pesan','lepas_pesan') and q < 0 and pp.stock_qty + q < 0 and not p_allow_negative then
    raise exception 'STOK_KURANG: stok sekarang %', pp.stock_qty using errcode = 'P0001'; end if;

  insert into public.stock_movements (product_id, kind, qty, unit_cost, reason, happened_at)
  values (p_product, p_kind, q, p_unit_cost, nullif(btrim(p_reason), ''), coalesce(p_happened_at, now()))
  returning * into r;
  return r;
end $$;

-- ---------- Fungsi: catat nota ke stok (anti dobel) ----------
-- p_lines: [{"line":1,"product_id":"…","name":"…","qty":2,"price":15000}, …]
-- Hasil: {"status":"tercatat"|"diperbarui"|"sama", "kurang":[…]}
create or replace function public.post_nota_sale(
  p_key uuid, p_no text, p_date date, p_subtotal integer, p_discount integer,
  p_total integer, p_pay_status text, p_lines jsonb, p_allow_negative boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  old public.nota_sales; st text; l jsonb; pp public.product_private;
  same boolean; has_old boolean; need record; short jsonb := '[]'::jsonb;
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
         select (line_no, product_id, qty, unit_price)::text x from public.nota_sale_lines where nota_key = p_key) a)
      = (select array_agg(x order by x) from (
         select ((e->>'line')::smallint, (e->>'product_id')::uuid, (e->>'qty')::numeric(14,3), (e->>'price')::integer)::text x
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
    select s.product_id, 'batal_jual', s.qty, s.unit_price, 'Nota diperbarui', p_key, old.nota_no
      from public.nota_sale_lines s join public.product_private pp2 on pp2.product_id = s.product_id
     where s.nota_key = p_key and pp2.track_stock;
    st := 'diperbarui';
  else
    st := 'tercatat';
  end if;
  delete from public.nota_sale_lines where nota_key = p_key;

  insert into public.nota_sales (nota_key, nota_no, nota_date, subtotal, discount, total, pay_status)
  values (p_key, p_no, p_date, p_subtotal, p_discount, p_total, p_pay_status)
  on conflict (nota_key) do update set nota_no = excluded.nota_no, nota_date = excluded.nota_date,
     subtotal = excluded.subtotal, discount = excluded.discount, total = excluded.total,
     pay_status = excluded.pay_status, updated_at = now(), voided_at = null, void_reason = null;

  for l in select * from jsonb_array_elements(p_lines) loop
    if (l->>'qty')::numeric <= 0 then raise exception 'Qty harus lebih dari 0'; end if;
    insert into public.product_private (product_id) values ((l->>'product_id')::uuid) on conflict do nothing;
    select * into pp from public.product_private where product_id = (l->>'product_id')::uuid for update;
    insert into public.nota_sale_lines (nota_key, line_no, product_id, name, qty, unit_price, unit_cost)
    values (p_key, (l->>'line')::smallint, (l->>'product_id')::uuid, coalesce(l->>'name',''),
            (l->>'qty')::numeric, (l->>'price')::integer,
            case when pp.unit_cost is null then null else pp.unit_cost + coalesce(pp.extra_cost, 0) end);
  end loop;

  -- Cek stok cukup (per produk, dijumlah)
  for need in
    select s.product_id, sum(s.qty) q, min(p.name) pname, pp3.stock_qty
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
  select s.product_id, 'jual', -s.qty, s.unit_price, s.unit_cost, 'Penjualan nota', p_key, p_no, now()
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
  select s.product_id, 'batal_jual', s.qty, s.unit_price, coalesce(nullif(btrim(p_reason),''), 'Nota dibatalkan'), p_key, old.nota_no
    from public.nota_sale_lines s join public.product_private pp on pp.product_id = s.product_id
   where s.nota_key = p_key and pp.track_stock;
  update public.nota_sales set voided_at = now(), void_reason = nullif(btrim(p_reason),''), updated_at = now()
   where nota_key = p_key;
  return jsonb_build_object('status', 'dibatalkan');
end $$;

-- ---------- Hak akses ----------
grant select on public.stock_movements, public.nota_sales, public.nota_sale_lines to authenticated;
revoke all on public.nota_sales, public.nota_sale_lines from anon;
revoke insert, update, delete on public.nota_sales, public.nota_sale_lines from authenticated;
revoke all on function public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean) from public, anon;
revoke all on function public.post_nota_sale(uuid,text,date,integer,integer,integer,text,jsonb,boolean) from public, anon;
revoke all on function public.void_nota_sale(uuid,text) from public, anon;
grant execute on function public.add_stock_movement(uuid,text,numeric,text,timestamptz,integer,boolean) to authenticated;
grant execute on function public.post_nota_sale(uuid,text,date,integer,integer,integer,text,jsonb,boolean) to authenticated;
grant execute on function public.void_nota_sale(uuid,text) to authenticated;
revoke all on function public.apply_stock_movement() from public, anon, authenticated;
revoke all on function public.sync_availability() from public, anon, authenticated;
-- TRUNCATE melewati RLS: cabut dari peran API (bawaan Supabase bisa memberikannya)
revoke truncate, references, trigger on public.products, public.product_private, public.stock_movements,
  public.nota_sales, public.nota_sale_lines, public.admins from anon, authenticated;

-- Minta PostgREST memuat ulang struktur tabel
notify pgrst, 'reload schema';
