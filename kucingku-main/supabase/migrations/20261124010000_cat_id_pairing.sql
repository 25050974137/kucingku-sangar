create sequence if not exists public.cat_code_seq
  as bigint
  minvalue 1
  maxvalue 99999999
  start 1
  no cycle;

alter table public.cats
  add column if not exists cat_code text;

with ranked_existing_codes as (
  select cats.id,
         lpad(cats.payload ->> 'id', 8, '0') as code,
         row_number() over (
           partition by lpad(cats.payload ->> 'id', 8, '0')
           order by cats.created_at, cats.id
         ) as duplicate_rank
  from public.cats
  where cats.payload ->> 'id' ~ '^[0-9]{1,8}$'
    and cats.payload ->> 'id' !~ '^0+$'
)
update public.cats
set cat_code = ranked_existing_codes.code
from ranked_existing_codes
where public.cats.id = ranked_existing_codes.id
  and ranked_existing_codes.duplicate_rank = 1;

do $$
declare
  next_required_code bigint;
begin
  select coalesce((select max(cats.cat_code::bigint) from public.cats), 0)
         + count(*) filter (where cats.cat_code is null)
  into next_required_code
  from public.cats;

  if next_required_code > 99999999 then
    raise exception 'Nomor ID kucing delapan digit telah habis.';
  end if;
end;
$$;

with cats_without_code as (
  select cats.id,
         row_number() over (order by cats.created_at, cats.id)
           + coalesce((
             select max(existing.cat_code::bigint)
             from public.cats as existing
             where existing.cat_code is not null
           ), 0) as next_code
  from public.cats
  where cats.cat_code is null
)
update public.cats
set cat_code = lpad(cats_without_code.next_code::text, 8, '0')
from cats_without_code
where public.cats.id = cats_without_code.id;

select setval(
  'public.cat_code_seq'::regclass,
  coalesce(max(cats.cat_code::bigint), 1),
  coalesce(max(cats.cat_code::bigint), 0) > 0
)
from public.cats;

alter table public.cats
  alter column cat_code set not null,
  alter column cat_code set default lpad(nextval('public.cat_code_seq')::text, 8, '0');

alter table public.cats
  add constraint cats_cat_code_format_check check (cat_code ~ '^[0-9]{8}$');

create unique index if not exists cats_cat_code_key
  on public.cats (cat_code);

grant usage, select on sequence public.cat_code_seq to authenticated;

update public.tracker_locations as locations
set tracker_code = cats.cat_code
from public.cats as cats
where locations.tracker_code = cats.id::text
  and locations.tracker_code <> cats.cat_code;

create or replace function public.resolve_cat_tracker_code(p_cat_code text)
returns table (cat_code text, cat_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text;
begin
  if p_cat_code is null or trim(p_cat_code) !~ '^[0-9]{1,8}$' then
    raise exception using errcode = '22023', message = 'Nomor ID kucing harus berisi 1 sampai 8 angka.';
  end if;

  normalized_code := lpad(regexp_replace(trim(p_cat_code), '^0+', ''), 8, '0');
  if normalized_code = '00000000' then
    raise exception using errcode = '22023', message = 'Nomor ID kucing tidak valid.';
  end if;

  return query
  select cats.cat_code, coalesce(cats.payload ->> 'n', 'Kucing')
  from public.cats as cats
  where cats.cat_code = normalized_code;

  if not found then
    raise exception using errcode = 'P0002', message = 'Nomor ID kucing tidak ditemukan.';
  end if;
end;
$$;

create or replace function public.insert_cat_tracker_location(
  p_cat_code text,
  p_latitude double precision,
  p_longitude double precision,
  p_altitude double precision default null,
  p_speed double precision default null,
  p_battery_percent smallint default null,
  p_accuracy double precision default 0,
  p_heading double precision default null
)
returns table (
  id uuid,
  tracker_code text,
  cat_name text,
  latitude double precision,
  longitude double precision,
  altitude double precision,
  speed double precision,
  battery_percent smallint,
  accuracy double precision,
  heading double precision,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text;
  resolved_name text;
  new_id uuid;
  inserted_at timestamptz;
begin
  if p_cat_code is null or trim(p_cat_code) !~ '^[0-9]{1,8}$' then
    raise exception using errcode = '22023', message = 'Nomor ID kucing harus berisi 1 sampai 8 angka.';
  end if;

  normalized_code := lpad(regexp_replace(trim(p_cat_code), '^0+', ''), 8, '0');
  if normalized_code = '00000000' then
    raise exception using errcode = '22023', message = 'Nomor ID kucing tidak valid.';
  end if;

  select coalesce(cats.payload ->> 'n', 'Kucing')
  into resolved_name
  from public.cats as cats
  where cats.cat_code = normalized_code;

  if not found then
    raise exception using errcode = 'P0002', message = 'Nomor ID kucing tidak ditemukan.';
  end if;

  if exists (
    select 1
    from public.tracker_locations as locations
    where locations.tracker_code = normalized_code
      and locations.created_at > now() - interval '1 second'
  ) then
    raise exception using errcode = 'P0001', message = 'Paket GPS terlalu sering dikirim.';
  end if;

  insert into public.tracker_locations (
    tracker_code,
    latitude,
    longitude,
    altitude,
    speed,
    battery_percent,
    accuracy,
    heading
  )
  values (
    normalized_code,
    p_latitude,
    p_longitude,
    p_altitude,
    p_speed,
    p_battery_percent,
    coalesce(p_accuracy, 0),
    p_heading
  )
  returning tracker_locations.id, tracker_locations.created_at
  into new_id, inserted_at;

  return query
  select new_id,
         normalized_code,
         resolved_name,
         p_latitude,
         p_longitude,
         p_altitude,
         p_speed,
         p_battery_percent,
         coalesce(p_accuracy, 0),
         p_heading,
         inserted_at;
end;
$$;

create or replace function public.get_owned_cat_tracker_history(
  p_cat_code text,
  p_limit integer default 100,
  p_start timestamptz default null,
  p_end timestamptz default null
)
returns table (
  id uuid,
  tracker_code text,
  latitude double precision,
  longitude double precision,
  altitude double precision,
  speed double precision,
  battery_percent smallint,
  accuracy double precision,
  heading double precision,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text;
begin
  if p_cat_code is null or trim(p_cat_code) !~ '^[0-9]{1,8}$' then
    raise exception using errcode = '22023', message = 'Nomor ID kucing tidak valid.';
  end if;

  normalized_code := lpad(regexp_replace(trim(p_cat_code), '^0+', ''), 8, '0');
  if not exists (
    select 1
    from public.cats
    where cats.cat_code = normalized_code
      and cats.user_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'Data pelacakan hanya dapat dibaca oleh pemilik kucing.';
  end if;

  return query
  select locations.id,
         locations.tracker_code,
         locations.latitude,
         locations.longitude,
         locations.altitude,
         locations.speed,
         locations.battery_percent,
         locations.accuracy,
         locations.heading,
         locations.created_at
  from public.tracker_locations as locations
  where locations.tracker_code = normalized_code
    and (p_start is null or locations.created_at >= p_start)
    and (p_end is null or locations.created_at < p_end)
  order by locations.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end;
$$;

revoke all on function public.resolve_cat_tracker_code(text) from public;
revoke all on function public.insert_cat_tracker_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) from public;
revoke all on function public.get_owned_cat_tracker_history(
  text, integer, timestamptz, timestamptz
) from public;

grant execute on function public.resolve_cat_tracker_code(text) to anon, authenticated;
grant execute on function public.insert_cat_tracker_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) to anon, authenticated;
grant execute on function public.get_owned_cat_tracker_history(
  text, integer, timestamptz, timestamptz
) to authenticated;

drop function if exists public.rotate_tracker_token(text);
drop function if exists public.insert_tracker_location(
  text, text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
);
drop function if exists public.get_tracker_history(text, text, integer);

grant select on public.tracker_locations to authenticated;
drop policy if exists "Cat owners can read tracker location rows" on public.tracker_locations;
create policy "Cat owners can read tracker location rows"
  on public.tracker_locations
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.cats
      where cats.cat_code = tracker_locations.tracker_code
        and cats.user_id = (select auth.uid())
    )
  );

drop policy if exists "Cat owners can receive tracker location broadcasts" on realtime.messages;
create policy "Cat owners can receive tracker location broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and exists (
      select 1
      from public.cats
      where cats.cat_code = split_part(realtime.topic(), ':', 2)
        and cats.user_id = (select auth.uid())
        and realtime.topic() = 'tracker:' || cats.cat_code
    )
  );

notify pgrst, 'reload schema';
