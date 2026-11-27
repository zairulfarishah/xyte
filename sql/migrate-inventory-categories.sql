-- Inventory categories as an editable list, following the Xradar stockcard Excel.
-- One list for both equipment and stock. "code" is the middle part of the Product ID
-- (X-EQ-GPR-001 → EQ). "meter" = 'h' (run hours) or 'km' (vehicles) when items have a meter.
-- Safe to run more than once.

create table if not exists inv_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  code text,
  meter text check (meter in ('h', 'km')),
  sort int not null default 100,
  created_at timestamptz not null default now()
);

alter table inv_categories enable row level security;
drop policy if exists "team members only" on inv_categories;
create policy "team members only" on inv_categories for all
  using (is_team_member()) with check (is_team_member());

insert into inv_categories (name, code, sort) values
  ('Scanning Equipment', 'EQ', 1),
  ('Equipment',          'EQ', 2),
  ('Spare Part',         'SP', 3),
  ('Accessory',          'AC', 4),
  ('Tool',               'TL', 5),
  ('Consumable',         'CF', 6),
  ('Safety Equipment',   'SF', 7),
  ('PPE',                'SF', 8),
  ('Office Equipment',   'OF', 9)
on conflict (name) do nothing;

-- Anything already added: set the category exactly as in the Excel, by Product ID
with excel(cat, codes) as (values
  ('Scanning Equipment', array['X-EQ-GPR-001', 'X-EQ-GPR-002', 'X-EQ-GPR-003', 'X-EQ-GPR-004', 'X-EQ-GPR-005', 'X-EQ-GPR-006']),
  ('Equipment', array['X-EQ-GPR-007', 'X-EQ-GPR-008', 'X-EQ-GPR-009', 'X-EQ-GPR-010', 'X-EQ-GPR-011', 'X-EQ-MAP-001', 'X-EQ-LOC-001', 'X-EQ-LOC-002', 'X-EQ-LOC-003', 'X-EQ-LOC-004', 'X-EQ-LOC-005', 'X-EQ-LOC-006', 'X-EQ-EML-001', 'X-EQ-UPE-001', 'X-EQ-REB-001']),
  ('Spare Part', array['X-SP-GPR-001', 'X-SP-GPR-002', 'X-SP-GPR-003']),
  ('Accessory', array['X-AC-GPR-001', 'X-AC-GPR-002']),
  ('Tool', array['X-TL-MAP-001', 'X-TL-TRO-001', 'X-TL-BRO-001', 'X-TL-WHC-001']),
  ('Safety Equipment', array['X-SF-HAR-001']),
  ('PPE', array['X-SF-GLO-001', 'X-SF-EYE-001']),
  ('Office Equipment', array['X-OF-LAP-001', 'X-OF-CHA-001', 'X-OF-CHA-002', 'X-OF-TAB-001', 'X-OF-TAB-002', 'X-OF-CAB-001'])
)
update inv_items i set category = e.cat from excel e where i.tag = any (e.codes) or split_part(i.tag, '-', 1) || '-' || split_part(i.tag, '-', 2) || '-' || split_part(i.tag, '-', 3) || '-' || split_part(i.tag, '-', 4) = any (e.codes);

with excel(cat, codes) as (values
  ('Spare Part', array['X-SP-GPR-001', 'X-SP-GPR-002', 'X-SP-GPR-003']),
  ('Accessory', array['X-AC-GPR-001', 'X-AC-GPR-002']),
  ('Tool', array['X-TL-MAP-001', 'X-TL-TRO-001', 'X-TL-BRO-001', 'X-TL-WHC-001']),
  ('Safety Equipment', array['X-SF-HAR-001']),
  ('PPE', array['X-SF-GLO-001', 'X-SF-EYE-001']),
  ('Office Equipment', array['X-OF-LAP-001', 'X-OF-CHA-001', 'X-OF-CHA-002', 'X-OF-TAB-001', 'X-OF-TAB-002', 'X-OF-CAB-001'])
)
update inv_consumables c set category = e.cat from excel e where c.code = any (e.codes);

-- Other rows still on the old built-in category keys
update inv_items set category = case category
    when 'scanner' then 'Equipment' when 'tool' then 'Tool' when 'safety' then 'Safety Equipment'
    when 'ppe' then 'PPE' when 'it' then 'Office Equipment' when 'office' then 'Office Equipment'
    else 'Equipment' end
  where category in ('power_tool', 'scanner', 'cutting', 'demolition', 'power', 'pump', 'access', 'it', 'tool', 'safety', 'ppe', 'office', 'other');
update inv_items set category = 'Vehicle' where category = 'vehicle';
insert into inv_categories (name, code, meter, sort)
  select 'Vehicle', 'VH', 'km', 10 where exists (select 1 from inv_items where category = 'Vehicle')
  on conflict (name) do nothing;

update inv_consumables set category = case category
    when 'spares' then 'Spare Part' when 'accessory' then 'Accessory' when 'ppe' then 'PPE'
    when 'office' then 'Office Equipment'
    else 'Consumable' end
  where category in ('bits', 'blades', 'ppe', 'marking', 'spares', 'accessory', 'office', 'fuel', 'other');

alter table inv_items alter column category set default 'Equipment';
alter table inv_consumables alter column category set default 'Consumable';

-- Equipment: date registered to Xradar (blank when not known) and condition (Good / Fair / Needs repair)
alter table inv_items add column if not exists registered_on date;
alter table inv_items add column if not exists condition text;
-- Older rows kept the sheet's condition in the notes ("Condition: Good · …"): move it over
update inv_items set condition = initcap(substring(notes from '^Condition: ([^·]+?)( · |$)')),
                     notes = nullif(regexp_replace(notes, '^Condition: [^·]+?( · |$)', ''), '')
  where condition is null and notes like 'Condition: %';

