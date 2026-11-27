-- Inventory: thumbnail photo on consumables (equipment already has inv_items.photo_url).
-- Photos go to the public 'inventory' storage bucket (see setup-inventory.sql). Safe to run more than once.
alter table inv_consumables add column if not exists photo_url text;
