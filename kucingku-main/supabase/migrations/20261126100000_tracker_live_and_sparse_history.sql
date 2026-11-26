create table if not exists public.tracker_live_locations (
  tracker_code text primary key references public.cats(cat_code) on delete cascade,
  id uuid not null default gen_random_uuid(),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  altitude double precision,
  speed double precision,
  battery_percent smallint,
  accuracy double precision not null default 0 check (accuracy >= 0),
  heading double precision,
  created_at timestamptz not null default now(),
  is_live boolean not null default true
);

alter table public.tracker_live_locations enable row level security;
revoke all on public.tracker_live_locations from public, anon, authenticated;

drop trigger if exists tracker_live_location_broadcast on public.tracker_live_locations;
create trigger tracker_live_location_broadcast
  after insert or update on public.tracker_live_locations
  for each row execute function public.broadcast_tracker_location();

create or replace function public.upsert_cat_tracker_live_location(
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
  created_at timestamptz,
  is_live boolean,
  history_saved boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text;
  resolved_name text;
  live_row public.tracker_live_locations%rowtype;
  last_latitude double precision;
  last_longitude double precision;
  last_created_at timestamptz;
  haversine double precision;
  should_save_history boolean := false;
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
    from public.tracker_live_locations as locations
    where locations.tracker_code = normalized_code
      and locations.created_at > clock_timestamp() - interval '4 seconds'
  ) then
    raise exception using errcode = 'P0001', message = 'Paket GPS terlalu sering dikirim.';
  end if;

  insert into public.tracker_live_locations (
    tracker_code,
    latitude,
    longitude,
    altitude,
    speed,
    battery_percent,
    accuracy,
    heading,
    created_at,
    is_live
  )
  values (
    normalized_code,
    p_latitude,
    p_longitude,
    p_altitude,
    p_speed,
    p_battery_percent,
    coalesce(p_accuracy, 0),
    p_heading,
    clock_timestamp(),
    true
  )
  on conflict (tracker_code) do update
    set latitude = excluded.latitude,
        longitude = excluded.longitude,
        altitude = excluded.altitude,
        speed = excluded.speed,
        battery_percent = excluded.battery_percent,
        accuracy = excluded.accuracy,
        heading = excluded.heading,
        created_at = excluded.created_at,
        is_live = true
  returning * into live_row;

  select locations.latitude, locations.longitude, locations.created_at
  into last_latitude, last_longitude, last_created_at
  from public.tracker_locations as locations
  where locations.tracker_code = normalized_code
  order by locations.created_at desc
  limit 1;

  if not found then
    should_save_history := true;
  else
    haversine :=
      power(sin(radians((p_latitude - last_latitude) / 2)), 2) +
      cos(radians(last_latitude)) * cos(radians(p_latitude)) *
      power(sin(radians((p_longitude - last_longitude) / 2)), 2);
    should_save_history :=
      last_created_at <= clock_timestamp() - interval '60 seconds'
      or 6371000 * 2 * asin(sqrt(least(1, greatest(0, haversine)))) >= 15;
  end if;

  if should_save_history then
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
    );
  end if;

  return query
  select live_row.id,
         live_row.tracker_code,
         resolved_name,
         live_row.latitude,
         live_row.longitude,
         live_row.altitude,
         live_row.speed,
         live_row.battery_percent,
         live_row.accuracy,
         live_row.heading,
         live_row.created_at,
         live_row.is_live,
         should_save_history;
end;
$$;

create or replace function public.get_owned_cat_tracker_latest(p_cat_code text)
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
  created_at timestamptz,
  is_live boolean
)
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
  select live_row.id,
         live_row.tracker_code,
         coalesce(cats.payload ->> 'n', 'Kucing'),
         live_row.latitude,
         live_row.longitude,
         live_row.altitude,
         live_row.speed,
         live_row.battery_percent,
         live_row.accuracy,
         live_row.heading,
         live_row.created_at,
         live_row.is_live
  from public.tracker_live_locations as live_row
  join public.cats as cats on cats.cat_code = live_row.tracker_code
  where live_row.tracker_code = normalized_code
    and cats.user_id = (select auth.uid());

  if not found then
    return query
    select locations.id,
           locations.tracker_code,
           coalesce(cats.payload ->> 'n', 'Kucing'),
           locations.latitude,
           locations.longitude,
           locations.altitude,
           locations.speed,
           locations.battery_percent,
           locations.accuracy,
           locations.heading,
           locations.created_at,
           false
    from public.tracker_locations as locations
    join public.cats as cats on cats.cat_code = locations.tracker_code
    where locations.tracker_code = normalized_code
      and cats.user_id = (select auth.uid())
    order by locations.created_at desc
    limit 1;
  end if;
end;
$$;

revoke all on function public.upsert_cat_tracker_live_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) from public;
revoke all on function public.get_owned_cat_tracker_latest(text) from public;
grant execute on function public.upsert_cat_tracker_live_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) to anon, authenticated;
grant execute on function public.get_owned_cat_tracker_latest(text) to authenticated;

notify pgrst, 'reload schema';
