-- Inventory: trips — one check-out that covers several sites (e.g. a Perlis trip with 3 sites).
-- Items, consumables and moves on a trip keep site_id = the trip's first site (so old reports
-- still work) and trip_id = the trip. The app shows and returns them as one "Perlis trip".
-- Paste into: Supabase Dashboard → SQL Editor → New query → Run. Safe to run more than once.

create table if not exists inv_trips (
  id uuid primary key default gen_random_uuid(),
  name text not null,                              -- "Perlis trip"
  site_ids uuid[] not null default '{}',           -- the sites on the trip, first one is the anchor
  start_date date,
  end_date date,                                   -- last site's end; items are late after this
  by_id uuid references team_members(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists inv_trips_sites_idx on inv_trips using gin (site_ids);

alter table inv_items add column if not exists trip_id uuid references inv_trips(id) on delete set null;
alter table inv_moves add column if not exists trip_id uuid references inv_trips(id) on delete set null;
create index if not exists inv_items_trip_idx on inv_items (trip_id);
create index if not exists inv_moves_trip_idx on inv_moves (trip_id);

-- Team members only (same rule as setup-inventory.sql)
alter table public.inv_trips enable row level security;
drop policy if exists "team members only" on public.inv_trips;
do $$
begin
  if exists (select 1 from pg_proc where proname = 'is_team_member' and pronamespace = 'public'::regnamespace) then
    create policy "team members only" on public.inv_trips for all to authenticated
      using (public.is_team_member()) with check (public.is_team_member());
  else
    create policy "team members only" on public.inv_trips for all to authenticated using (true) with check (true);
  end if;
end $$;
