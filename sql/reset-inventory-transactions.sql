-- Reset all inventory transactions (fresh start) — 28 Nov 2026
-- Keeps: item and consumable records, categories, kits, service plans, service logs.
-- Clears: movement log, bookings, stock takes; returns items to store; zeroes consumable stock.
-- Run once in Supabase → SQL Editor. Runs as one transaction: all or nothing.

begin;

-- 1. Movement log (check-out, return, issue, used, restock, adjust, lost, found…)
delete from inv_moves;

-- 2. Bookings and stock takes
delete from inv_bookings;
delete from inv_stocktakes;

-- 3. Every item back in store, not out anywhere (retired items stay retired)
update inv_items
set status = 'store',
    site_id = null,
    holder_id = null,
    out_since = null,
    due_back = null,
    overdue_notified_on = null,
    updated_at = now()
where status <> 'retired';

-- 4. Consumable stock back to zero
update inv_consumables
set qty = 0,
    low_notified_on = null;

commit;

-- Check: all four should read 0 / 0 / 0 / 0
select
  (select count(*) from inv_moves)                          as moves,
  (select count(*) from inv_bookings)                       as bookings,
  (select count(*) from inv_stocktakes)                     as stocktakes,
  (select count(*) from inv_items where status <> 'store' and status <> 'retired') as items_not_in_store;
