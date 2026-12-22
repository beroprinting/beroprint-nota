-- =====================================================================
-- BeroPrint: migrasi 005 - Keuangan, nota terpusat
-- Jalankan SETELAH 004-pesanan.sql di Supabase > SQL Editor > Run.
-- Aman dijalankan ulang. Tidak menghapus tabel, kolom, atau baris data.
-- Situs versi lama (sebelum migrasi ini) tetap bekerja.
--
-- Isi:
--   * cash_entries  : modal pemilik, penarikan, biaya operasional, biaya
--                     produksi tambahan, pengeluaran dan pendapatan lain
--   * nota_payments : uang yang diterima dari nota (dulu hanya statusnya)
--   * Nilai modal barang rusak disimpan saat kejadian
--   * notas, app_settings: riwayat nota, pengaturan usaha, dan kalkulator yang
--     sama di semua perangkat admin. Nota yang dihapus hanya ditandai.
--
-- Uang dari pesanan dan pembayaran ke supplier TIDAK disalin ke sini; laporan
-- membacanya langsung dari order_payments dan purchase_payments, jadi tidak ada
-- uang yang tercatat dua kali. Tidak ada catatan uang yang bisa dihapus: yang
-- salah dibatalkan dengan alasan. Semua fungsi aman dikirim ulang.
-- =====================================================================
begin;

-- ---------- Uang masuk dan keluar yang dicatat manual ----------
create table if not exists public.cash_entries (
  id          uuid primary key,                    -- kunci dari perangkat (anti dobel)
  kind        text not null check (kind in ('modal','prive','operasional','produksi','lain_keluar','lain_masuk')),
  category    text,                                -- bebas: Listrik, Gaji, Sewa, ...
  amount      bigint not null check (amount > 0),
  method      text not null check (method in ('tunai','transfer')),
  entry_date  date not null,
  note        text,
  rev         integer not null default 1,
  voided_at   timestamptz,
  void_reason text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists cash_entries_date_idx on public.cash_entries (entry_date desc);

create or replace function public.cash_label(p_kind text)
returns text language sql immutable set search_path = public
as $$ select case p_kind when 'modal' then 'Modal dari pemilik' when 'prive' then 'Diambil pemilik' when 'operasional' then 'Biaya operasional'
  when 'produksi' then 'Biaya produksi tambahan' when 'lain_keluar' then 'Pengeluaran lain' when 'lain_masuk' then 'Pendapatan lain' else p_kind end $$;

-- p_rev kosong = catatan baru; terisi = ubah catatan yang dibuka pada versi itu
create or replace function public.save_cash_entry(p_id uuid, p_rev integer, p_data jsonb)
returns public.cash_entries
language plpgsql security definer set search_path = public
as $$
declare c public.cash_entries; ada boolean;
  v_kind text := p_data->>'kind'; v_cat text := left(nullif(btrim(p_data->>'category'), ''), 60); v_amt bigint := (p_data->>'amount')::bigint;
  v_met text := p_data->>'method'; v_date date := (p_data->>'entry_date')::date; v_note text := left(nullif(btrim(p_data->>'note'), ''), 300);
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Kunci catatan kosong'; end if;
  if v_kind is null or v_kind not in ('modal','prive','operasional','produksi','lain_keluar','lain_masuk') then raise exception 'Jenis catatan tidak dikenal'; end if;
  if v_amt is null or v_amt <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  if v_met is null or v_met not in ('tunai','transfer') then raise exception 'Pilih tunai atau transfer'; end if;
  if v_date is null then raise exception 'Tanggal wajib diisi'; end if;
  if v_date > current_date + 1 then raise exception 'Tanggal tidak boleh di masa depan'; end if;  -- +1: server memakai UTC
  perform pg_advisory_xact_lock(hashtext('kas:' || p_id::text));
  select * into c from public.cash_entries where id = p_id for update;
  ada := found;
  if ada and (c.kind, coalesce(c.category, ''), c.amount, c.method, c.entry_date, coalesce(c.note, ''))
           = (v_kind, coalesce(v_cat, ''), v_amt, v_met, v_date, coalesce(v_note, '')) and c.voided_at is null then return c; end if; -- kiriman ulang
  if p_rev is null then
    if ada then raise exception 'KUNCI_DIPAKAI: catatan ini sudah tersimpan dengan isi lain'; end if;
    insert into public.cash_entries (id, kind, category, amount, method, entry_date, note)
    values (p_id, v_kind, v_cat, v_amt, v_met, v_date, v_note) returning * into c;
    return c;
  end if;
  if not ada then raise exception 'Catatan tidak ditemukan'; end if;
  if c.voided_at is not null then raise exception 'Catatan ini sudah dibatalkan'; end if;
  if c.rev <> p_rev then raise exception 'KONFLIK: catatan ini sudah diubah dari perangkat lain'; end if;
  update public.cash_entries set kind = v_kind, category = v_cat, amount = v_amt, method = v_met, entry_date = v_date, note = v_note,
         rev = rev + 1, updated_at = now() where id = p_id returning * into c;
  return c;
end $$;

create or replace function public.void_cash_entry(p_id uuid, p_reason text)
returns public.cash_entries
language plpgsql security definer set search_path = public
as $$
declare c public.cash_entries;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;
  update public.cash_entries set voided_at = now(), void_reason = btrim(p_reason), rev = rev + 1, updated_at = now() where id = p_id and voided_at is null;
  select * into c from public.cash_entries where id = p_id;
  if not found then raise exception 'Catatan tidak ditemukan'; end if;
  return c;
end $$;

-- ---------- Uang yang diterima dari nota ----------
alter table public.nota_sales add column if not exists paid bigint;   -- kosong = nota lama, jumlah uangnya belum tercatat
create table if not exists public.nota_payments (
  id          uuid primary key default gen_random_uuid(),
  nota_key    uuid not null references public.nota_sales(nota_key) on delete restrict,
  source      text not null default 'admin' check (source in ('nota','admin')),  -- nota: mengikuti isian DP/lunas di aplikasi nota
  amount      bigint not null check (amount > 0),
  method      text not null check (method in ('tunai','transfer')),
  paid_on     date not null,
  note        text,
  voided_at   timestamptz,
  void_reason text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists nota_payments_nota_idx on public.nota_payments (nota_key);
create index if not exists nota_payments_date_idx on public.nota_payments (paid_on);

create or replace function public.nota_sync_paid(p_key uuid)
returns bigint language sql security definer set search_path = public
as $$
  update public.nota_sales set updated_at = now(), paid = (select coalesce(sum(amount), 0) from public.nota_payments where nota_key = p_key and voided_at is null)
   where nota_key = p_key returning paid;
$$;

-- Dari aplikasi nota: "uang yang sudah diterima untuk nota ini totalnya p_paid".
-- Hanya selisihnya yang dicatat, jadi dikirim berapa kali pun hasilnya sama.
-- Pembayaran yang dicatat di admin tidak pernah diubah dari sini.
create or replace function public.set_nota_paid(p_key uuid, p_paid bigint, p_method text, p_date date)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare n public.nota_sales; y public.nota_payments; v_nota bigint; v_all bigint; d bigint;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_paid is null or p_paid < 0 then raise exception 'Jumlah uang tidak valid'; end if;
  select * into n from public.nota_sales where nota_key = p_key for update;
  if not found or n.voided_at is not null then raise exception 'Nota belum dicatat'; end if;
  select coalesce(sum(amount) filter (where source = 'nota'), 0), coalesce(sum(amount), 0) into v_nota, v_all
    from public.nota_payments where nota_key = p_key and voided_at is null;
  if p_paid > v_nota then
    d := least(p_paid - v_nota, n.total - v_all);
    if d > 0 then
      insert into public.nota_payments (nota_key, source, amount, method, paid_on)
      values (p_key, 'nota', d, p_method, case when v_all = 0 then n.nota_date else coalesce(p_date, current_date) end);
    end if;
  else
    d := v_nota - p_paid;   -- isian di nota diturunkan: batalkan dari yang terbaru
    for y in select * from public.nota_payments where nota_key = p_key and source = 'nota' and voided_at is null order by created_at desc, paid_on desc, id loop
      exit when d <= 0;
      update public.nota_payments set voided_at = now(), void_reason = 'Jumlah di nota diubah' where id = y.id;
      if y.amount > d then
        insert into public.nota_payments (nota_key, source, amount, method, paid_on) values (p_key, 'nota', y.amount - d, y.method, y.paid_on);
      end if;
      d := d - y.amount;
    end loop;
  end if;
  return public.nota_sync_paid(p_key);
end $$;

create or replace function public.add_nota_payment(p_id uuid, p_key uuid, p_amount bigint, p_method text, p_date date, p_note text default null)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare n public.nota_sales; y public.nota_payments; v bigint;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Kunci pembayaran kosong'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Jumlah harus lebih dari 0'; end if;
  select * into n from public.nota_sales where nota_key = p_key for update;
  if not found then raise exception 'Nota tidak ditemukan'; end if;
  select * into y from public.nota_payments where id = p_id;
  if found then
    if y.nota_key <> p_key or y.amount <> p_amount then raise exception 'KUNCI_DIPAKAI: pembayaran sebelumnya sudah tercatat dengan jumlah lain'; end if;
    return n.paid;
  end if;
  if n.voided_at is not null then raise exception 'Nota sudah dibatalkan'; end if;
  select coalesce(sum(amount), 0) into v from public.nota_payments where nota_key = p_key and voided_at is null;
  if p_amount > n.total - v then raise exception 'LEBIH_BAYAR: sisa tagihan hanya %', greatest(0, n.total - v); end if;
  insert into public.nota_payments (id, nota_key, source, amount, method, paid_on, note)
  values (p_id, p_key, 'admin', p_amount, p_method, coalesce(p_date, current_date), nullif(btrim(p_note), ''));
  return public.nota_sync_paid(p_key);
end $$;

create or replace function public.void_nota_payment(p_id uuid, p_reason text)
returns bigint
language plpgsql security definer set search_path = public
as $$
declare k uuid;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' then raise exception 'Alasan wajib diisi'; end if;
  select nota_key into k from public.nota_payments where id = p_id;
  if not found then raise exception 'Pembayaran tidak ditemukan'; end if;
  perform 1 from public.nota_sales where nota_key = k for update;
  update public.nota_payments set voided_at = now(), void_reason = btrim(p_reason) where id = p_id and voided_at is null;
  return public.nota_sync_paid(k);
end $$;

-- Catatan nota dibatalkan: uangnya ikut dibatalkan supaya tidak tertinggal di kas
create or replace function public.nota_void_payments()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  update public.nota_payments set voided_at = now(), void_reason = coalesce(new.void_reason, 'Nota dibatalkan') where nota_key = new.nota_key and voided_at is null;
  update public.nota_sales set paid = 0 where nota_key = new.nota_key and paid is not null;
  return null;
end $$;
drop trigger if exists trg_nota_void_payments on public.nota_sales;
create trigger trg_nota_void_payments after update of voided_at on public.nota_sales
  for each row when (old.voided_at is null and new.voided_at is not null) execute function public.nota_void_payments();

-- ---------- Barang rusak: simpan nilai modalnya saat kejadian ----------
create or replace function public.movement_cost()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.kind = 'rusak' and new.unit_cost is null then
    select unit_cost + coalesce(extra_cost, 0) into new.unit_cost from public.product_private where product_id = new.product_id;
  end if;
  return new;
end $$;
drop trigger if exists trg_movement_cost on public.stock_movements;
create trigger trg_movement_cost before insert on public.stock_movements for each row execute function public.movement_cost();

-- ---------- Nota dan pengaturannya, sama di semua perangkat ----------
create table if not exists public.notas (
  id          uuid primary key,                    -- kunci nota dari perangkat
  no          text,
  nota_date   date,
  customer    text,
  data        jsonb not null check (jsonb_typeof(data) = 'object'),
  rev         integer not null default 1,
  deleted_at  timestamptz,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists notas_updated_idx on public.notas (updated_at, id);

-- p_rev = versi terakhir yang dilihat perangkat ini (kosong = belum pernah tersimpan di server).
-- Bila perangkat lain lebih dulu mengubahnya: tidak ditimpa, versi server dikembalikan.
create or replace function public.sync_nota(p_id uuid, p_rev integer, p_data jsonb, p_deleted boolean default false)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare n public.notas; ada boolean; d date;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_id is null or jsonb_typeof(p_data) is distinct from 'object' then raise exception 'Nota tidak lengkap'; end if;
  if length(p_data::text) > 200000 then raise exception 'Nota terlalu besar'; end if;
  perform pg_advisory_xact_lock(hashtext('notas:' || p_id::text));
  select * into n from public.notas where id = p_id for update;
  ada := found;
  if ada and n.data = p_data and (n.deleted_at is not null) = p_deleted then  -- kiriman ulang
    return jsonb_build_object('status', 'ok', 'rev', n.rev); end if;
  if ada and n.rev is distinct from p_rev then return jsonb_build_object('status', 'konflik', 'nota', to_jsonb(n)); end if;
  begin d := (p_data->>'tgl')::date; exception when others then d := null; end;
  insert into public.notas as t (id, no, nota_date, customer, data, deleted_at)
  values (p_id, left(p_data->>'no', 60), d, left(p_data->>'cust', 120), p_data, case when p_deleted then now() end)
  on conflict (id) do update set no = excluded.no, nota_date = excluded.nota_date, customer = excluded.customer, data = excluded.data,
     deleted_at = excluded.deleted_at, rev = t.rev + 1, updated_at = now()
  returning * into n;
  return jsonb_build_object('status', 'ok', 'rev', n.rev);
end $$;

create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb not null,
  rev         integer not null default 1,
  updated_at  timestamptz not null default now()
);
create or replace function public.save_setting(p_key text, p_rev integer, p_value jsonb)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare s public.app_settings; ada boolean;
begin
  if not public.is_admin() then raise exception 'Hanya admin' using errcode = '42501'; end if;
  if p_key not in ('nota','kalkulator') or p_value is null or length(p_value::text) > 3000000 then raise exception 'Pengaturan tidak dikenal atau terlalu besar'; end if;
  perform pg_advisory_xact_lock(hashtext('setelan:' || p_key));
  select * into s from public.app_settings where key = p_key;
  ada := found;
  if ada and s.value = p_value then return jsonb_build_object('status', 'ok', 'rev', s.rev); end if;
  if ada and s.rev is distinct from p_rev then return jsonb_build_object('status', 'konflik', 'rev', s.rev, 'value', s.value); end if;
  insert into public.app_settings as t (key, value) values (p_key, p_value)
  on conflict (key) do update set value = excluded.value, rev = t.rev + 1, updated_at = now() returning * into s;
  return jsonb_build_object('status', 'ok', 'rev', s.rev);
end $$;

-- ---------- Riwayat aktivitas: kenali catatan keuangan ----------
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
    when 'cash_entries' then public.cash_label(r->>'kind') || coalesce(': ' || (r->>'category'), '')
    when 'nota_payments' then 'Nota ' || (select nota_no from public.nota_sales where nota_key = (r->>'nota_key')::uuid)
    when 'product_units' then coalesce((select name from public.products where id = (r->>'product_id')::uuid), 'Produk') || ' per ' || (r->>'unit')
    when 'admins' then coalesce(r->>'display_name', 'Admin')
    else r->>'name' end;
  if tg_op = 'INSERT' and tg_table_name in ('order_payments','purchase_payments','nota_payments','cash_entries') then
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
  foreach t in array array['cash_entries','nota_payments'] loop
    execute format('drop trigger if exists trg_log_activity on public.%I', t);
    execute format('create trigger trg_log_activity after insert or update or delete on public.%I for each row execute function public.log_activity()', t);
  end loop;
  foreach t in array array['cash_entries','nota_payments','notas','app_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists "admin baca" on public.%I', t);
    execute format('create policy "admin baca" on public.%I for select to authenticated using (public.is_admin())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ---------- Hak akses fungsi ----------
do $$ declare f text; begin
  foreach f in array array['cash_label(text)','nota_sync_paid(uuid)','nota_void_payments()','movement_cost()','log_activity()'] loop
    execute 'revoke all on function public.' || f || ' from public, anon, authenticated';
  end loop;
  foreach f in array array['save_cash_entry(uuid,integer,jsonb)','void_cash_entry(uuid,text)','set_nota_paid(uuid,bigint,text,date)',
    'add_nota_payment(uuid,uuid,bigint,text,date,text)','void_nota_payment(uuid,text)','sync_nota(uuid,integer,jsonb,boolean)','save_setting(text,integer,jsonb)'] loop
    execute 'revoke all on function public.' || f || ' from public, anon';
    execute 'grant execute on function public.' || f || ' to authenticated';
  end loop;
end $$;

commit;
notify pgrst, 'reload schema';
