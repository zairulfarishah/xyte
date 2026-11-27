-- Inventory: product codes on consumables (e.g. X-CF-SPR-001 from the Xradar stockcard).
-- Equipment already has its code in inv_items.tag. Safe to run more than once.
alter table inv_consumables add column if not exists code text;
create unique index if not exists inv_consumables_code_key on inv_consumables (code) where code is not null;
