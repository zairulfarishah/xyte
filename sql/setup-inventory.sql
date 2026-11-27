-- ============================================================
-- Xyte — Inventory module: equipment, kits, consumables, check-out / in by site,
-- preventive maintenance, certificates, repairs, bookings, stock takes.
-- Paste into: Supabase Dashboard → SQL Editor → New query → Run
-- Safe to re-run. Every signed-in team member can read and change inventory.
-- ============================================================

-- ── 1. Kits: a named set of items checked out together ──────
create table if not exists inv_kits (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notes text,
  created_at timestamptz not null default now()
);

-- ── 2. Equipment, vehicles and PPE: one row per physical thing ─
-- status: store | site | repair | issued (to a person, no site) | lost | retired
-- meter:  run hours (machines) or km (vehicles); see METER_UNIT in src/pages/inventory/invModel.js
create table if not exists inv_items (
  id uuid primary key default gen_random_uuid(),
  tag text not null unique,                 -- "CD-03" — printed on the QR label
  name text not null,
  category text not null default 'other',
  brand text, model text, serial_no text,
  photo_url text,
  purchase_date date, purchase_price numeric(12,2), supplier text, warranty_until date,
  store_spot text,                          -- "Shelf B2"
  status text not null default 'store',
  site_id uuid references sites(id) on delete set null,
  holder_id uuid references team_members(id) on delete set null,
  out_since timestamptz,
  due_back date,
  meter numeric(12,1),
  kit_id uuid references inv_kits(id) on delete set null,
  size text,                                -- PPE size
  notes text,
  overdue_notified_on date,                 -- stops the overdue reminder repeating on the same day
  created_by uuid references team_members(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists inv_items_site_idx on inv_items (site_id);
create index if not exists inv_items_status_idx on inv_items (status);

-- ── 3. Consumables: counted stock ───────────────────────────
create table if not exists inv_consumables (
  id uuid primary key default gen_random_uuid(),
  code text unique,                         -- "X-CF-SPR-001" (optional product code)
  name text not null,
  category text not null default 'other',
  unit text not null default 'pc',
  qty numeric(12,2) not null default 0,
  reorder_level numeric(12,2) not null default 0,
  unit_cost numeric(12,2),
  supplier text,
  store_spot text,
  notes text,
  low_notified_on date,
  created_at timestamptz not null default now()
);

-- ── 4. Movement log: every check-out, return, use and stock change ─
-- kind: out | in | issue | return | repair_out | repair_in | lost | found
--       used | restock | adjust   (the last three are consumables)
create table if not exists inv_moves (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  item_id uuid references inv_items(id) on delete cascade,
  consumable_id uuid references inv_consumables(id) on delete cascade,
  qty numeric(12,2),
  site_id uuid references sites(id) on delete set null,
  member_id uuid references team_members(id) on delete set null,   -- who has / used it
  by_id uuid references team_members(id) on delete set null,       -- who logged it
  condition text,                                                  -- ok | damaged | lost
  note text,
  photo_url text,
  batch uuid,                                                      -- lines saved together
  created_at timestamptz not null default now()
);
create index if not exists inv_moves_item_idx on inv_moves (item_id, created_at desc);
create index if not exists inv_moves_site_idx on inv_moves (site_id);
create index if not exists inv_moves_time_idx on inv_moves (created_at desc);

-- ── 5. Maintenance plans, calibrations and certificates ─────
-- kind: service | calibration | certificate | inspection | road_tax | insurance | replace
-- A plan repeats by days (every_days) and/or by meter (every_meter). next_due is kept in step by the app.
create table if not exists inv_plans (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references inv_items(id) on delete cascade,
  title text not null,
  kind text not null default 'service',
  every_days int,
  every_meter numeric(12,1),
  last_done date,
  last_meter numeric(12,1),
  next_due date,
  doc_url text,
  active boolean not null default true,
  notified_on date,
  created_at timestamptz not null default now()
);
create index if not exists inv_plans_due_idx on inv_plans (next_due);

-- ── 6. Service, repair and fault records ────────────────────
-- kind: service | calibration | repair | fault ; status (repairs/faults): open | closed
create table if not exists inv_service_logs (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references inv_items(id) on delete cascade,
  plan_id uuid references inv_plans(id) on delete set null,
  kind text not null default 'service',
  title text not null,
  status text not null default 'closed',
  done_on date not null default current_date,
  closed_on date,
  cost numeric(12,2),
  vendor text,
  meter_at numeric(12,1),
  note text,
  doc_url text,
  site_id uuid references sites(id) on delete set null,
  by_id uuid references team_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists inv_service_item_idx on inv_service_logs (item_id, done_on desc);

-- ── 7. Bookings: hold an item for an upcoming site ──────────
create table if not exists inv_bookings (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references inv_items(id) on delete cascade,
  site_id uuid references sites(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  by_id uuid references team_members(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists inv_bookings_dates_idx on inv_bookings (start_date, end_date);

-- ── 8. Stock takes ──────────────────────────────────────────
-- found / missing: arrays of inv_items ids; counts: {"<consumable id>": counted qty}
create table if not exists inv_stocktakes (
  id uuid primary key default gen_random_uuid(),
  done_on date not null default current_date,
  by_id uuid references team_members(id) on delete set null,
  found jsonb not null default '[]'::jsonb,
  missing jsonb not null default '[]'::jsonb,
  counts jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now()
);

-- ── 9. Team members only (same rule as setup-security.sql) ──
do $$
declare t text;
begin
  foreach t in array array['inv_kits','inv_items','inv_consumables','inv_moves','inv_plans','inv_service_logs','inv_bookings','inv_stocktakes'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "team members only" on public.%I', t);
    if exists (select 1 from pg_proc where proname = 'is_team_member' and pronamespace = 'public'::regnamespace) then
      execute format('create policy "team members only" on public.%I for all to authenticated '
        'using (public.is_team_member()) with check (public.is_team_member())', t);
    else
      execute format('create policy "team members only" on public.%I for all to authenticated using (true) with check (true)', t);
    end if;
  end loop;
end $$;

-- ── 10. Public bucket for item photos, condition photos and certificates ─
insert into storage.buckets (id, name, public)
values ('inventory', 'inventory', true)
on conflict (id) do nothing;

drop policy if exists "inventory write"  on storage.objects;
drop policy if exists "inventory delete" on storage.objects;
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'is_team_member' and pronamespace = 'public'::regnamespace) then
    create policy "inventory write"  on storage.objects for insert to authenticated with check (bucket_id = 'inventory');
    create policy "inventory delete" on storage.objects for delete to authenticated using (bucket_id = 'inventory');
  end if;
end $$;
