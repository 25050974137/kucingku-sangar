alter table public.cat_locations
  alter column battery_percent drop not null,
  alter column battery_percent drop default,
  add column if not exists altitude double precision,
  add column if not exists speed double precision,
  add column if not exists heading double precision;
