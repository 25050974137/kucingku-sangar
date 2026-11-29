create table if not exists public.cat_live_locations (
  cat_id uuid primary key references public.cats(id) on delete cascade,
  id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy double precision not null check (accuracy >= 0),
  battery_percent smallint check (battery_percent between 0 and 100),
  altitude double precision,
  speed double precision,
  heading double precision,
  created_at timestamptz not null,
  history_saved boolean not null default false
);

alter table public.cat_live_locations enable row level security;
revoke all on public.cat_live_locations from public, anon, authenticated;
grant select on public.cat_live_locations to authenticated;

drop policy if exists "Cat owners can read their live cat locations" on public.cat_live_locations;
create policy "Cat owners can read their live cat locations"
  on public.cat_live_locations
  for select
  to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.cats
      where cats.id = cat_live_locations.cat_id
        and cats.user_id = (select auth.uid())
    )
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1
      from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'cat_live_locations'
    )
  then
    alter publication supabase_realtime add table public.cat_live_locations;
  end if;
end;
$$;

create or replace function public.record_cat_live_location(
  p_user_id uuid,
  p_cat_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision,
  p_battery_percent smallint,
  p_altitude double precision,
  p_speed double precision,
  p_heading double precision,
  p_force_history boolean default false
)
returns table (
  id uuid,
  user_id uuid,
  cat_id uuid,
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  battery_percent smallint,
  altitude double precision,
  speed double precision,
  heading double precision,
  created_at timestamptz,
  history_saved boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  last_point record;
  current_id uuid := gen_random_uuid();
  v_now timestamptz := clock_timestamp();
  distance_meters double precision;
  save_history boolean := coalesce(p_force_history, false);
begin
  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy < 0
    or (p_battery_percent is not null and p_battery_percent not between 0 and 100) then
    raise exception using errcode = '22023', message = 'Data sensor lokasi tidak valid.';
  end if;

  perform 1
  from public.cats
  where cats.id = p_cat_id
    and cats.user_id = p_user_id
  for update;
  if not found then
    raise exception using errcode = '42501', message = 'Kucing tidak ditemukan atau bukan milik akun ini.';
  end if;

  select locations.latitude, locations.longitude, locations.created_at
  into last_point
  from public.cat_locations as locations
  where locations.cat_id = p_cat_id
    and locations.user_id = p_user_id
  order by locations.created_at desc
  limit 1;

  if not found then
    save_history := true;
  else
    distance_meters := 6371000 * 2 * asin(sqrt(least(1, greatest(0,
      power(sin(radians((p_latitude - last_point.latitude) / 2)), 2) +
      cos(radians(last_point.latitude)) * cos(radians(p_latitude)) *
      power(sin(radians((p_longitude - last_point.longitude) / 2)), 2)
    ))));
    save_history := save_history
      or last_point.created_at <= v_now - interval '30 minutes'
      or distance_meters >= 100;
  end if;

  if save_history then
    insert into public.cat_locations (
      id, user_id, cat_id, latitude, longitude, accuracy, battery_percent,
      altitude, speed, heading, created_at
    )
    values (
      current_id, p_user_id, p_cat_id, p_latitude, p_longitude, p_accuracy,
      p_battery_percent, p_altitude, p_speed, p_heading, v_now
    );
  end if;

  insert into public.cat_live_locations (
    cat_id, id, user_id, latitude, longitude, accuracy, battery_percent,
    altitude, speed, heading, created_at, history_saved
  )
  values (
    p_cat_id, current_id, p_user_id, p_latitude, p_longitude, p_accuracy,
    p_battery_percent, p_altitude, p_speed, p_heading, v_now, save_history
  )
  on conflict (cat_id) do update
    set id = excluded.id,
        user_id = excluded.user_id,
        latitude = excluded.latitude,
        longitude = excluded.longitude,
        accuracy = excluded.accuracy,
        battery_percent = excluded.battery_percent,
        altitude = excluded.altitude,
        speed = excluded.speed,
        heading = excluded.heading,
        created_at = excluded.created_at,
        history_saved = excluded.history_saved;

  return query
  select live.id, live.user_id, live.cat_id, live.latitude, live.longitude,
         live.accuracy, live.battery_percent, live.altitude, live.speed,
         live.heading, live.created_at, live.history_saved
  from public.cat_live_locations as live
  where live.cat_id = p_cat_id;
end;
$$;

create or replace function public.upsert_owned_cat_live_location(
  p_cat_id uuid,
  p_latitude double precision,
  p_longitude double precision,
  p_accuracy double precision default 0,
  p_battery_percent smallint default null,
  p_altitude double precision default null,
  p_speed double precision default null,
  p_heading double precision default null,
  p_force_history boolean default false
)
returns table (
  id uuid,
  user_id uuid,
  cat_id uuid,
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  battery_percent smallint,
  altitude double precision,
  speed double precision,
  heading double precision,
  created_at timestamptz,
  history_saved boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Masuk untuk mengirim lokasi kucing.';
  end if;

  return query
  select *
  from public.record_cat_live_location(
    auth.uid(), p_cat_id, p_latitude, p_longitude, coalesce(p_accuracy, 0),
    p_battery_percent, p_altitude, p_speed, p_heading, p_force_history
  );
end;
$$;

drop function if exists public.insert_paired_cat_location(
  text, double precision, double precision, double precision,
  double precision, smallint, double precision, double precision
);

create function public.insert_paired_cat_location(
  p_pairing_code text,
  p_latitude double precision,
  p_longitude double precision,
  p_altitude double precision default null,
  p_accuracy double precision default 0,
  p_battery_percent smallint default null,
  p_speed double precision default null,
  p_heading double precision default null,
  p_force_history boolean default false
)
returns table (
  id uuid,
  cat_id uuid,
  user_id uuid,
  latitude double precision,
  longitude double precision,
  accuracy double precision,
  battery_percent smallint,
  altitude double precision,
  speed double precision,
  heading double precision,
  created_at timestamptz,
  history_saved boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  pairing public.tracker_pairings%rowtype;
begin
  if auth.uid() is null or p_pairing_code is null or p_pairing_code !~ '^[0-9]{6}$' then
    raise exception using errcode = '22023', message = 'Kode pairing tidak valid.';
  end if;

  select *
  into pairing
  from public.tracker_pairings
  where code_hash = extensions.digest(convert_to(p_pairing_code, 'UTF8'), 'sha256')
    and device_user_id = auth.uid()
  for update;

  if not found then
    raise exception using errcode = '42501', message = 'Perangkat ini tidak terhubung dengan kode pairing tersebut.';
  end if;

  return query
  select live.id, live.cat_id, live.user_id, live.latitude, live.longitude,
         live.accuracy, live.battery_percent, live.altitude, live.speed,
         live.heading, live.created_at, live.history_saved
  from public.record_cat_live_location(
    pairing.owner_id, pairing.cat_id, p_latitude, p_longitude,
    coalesce(p_accuracy, 0), p_battery_percent, p_altitude, p_speed,
    p_heading, p_force_history
  ) as live;

  update public.tracker_pairings
  set last_sync_at = clock_timestamp()
  where id = pairing.id;
end;
$$;

revoke all on function public.record_cat_live_location(
  uuid, uuid, double precision, double precision, double precision, smallint,
  double precision, double precision, double precision, boolean
) from public, anon, authenticated;
revoke all on function public.upsert_owned_cat_live_location(
  uuid, double precision, double precision, double precision, smallint,
  double precision, double precision, double precision, boolean
) from public, anon, authenticated;
revoke all on function public.insert_paired_cat_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision, boolean
) from public, anon, authenticated;
grant execute on function public.upsert_owned_cat_live_location(
  uuid, double precision, double precision, double precision, smallint,
  double precision, double precision, double precision, boolean
) to authenticated;
grant execute on function public.insert_paired_cat_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision, double precision, boolean
) to authenticated;

notify pgrst, 'reload schema';
