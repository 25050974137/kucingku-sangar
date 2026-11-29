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
  where locations.cat_id = p_cat_id::text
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
      id, user_id, cat_id, latitude, longitude, accuracy, battery_level,
      altitude, speed, heading, created_at
    )
    values (
      current_id, p_user_id, p_cat_id::text, p_latitude, p_longitude, p_accuracy,
      p_battery_percent, p_altitude, p_speed, p_heading, v_now
    );
  end if;

  insert into public.cat_live_locations as live (
    cat_id, id, user_id, latitude, longitude, accuracy, battery_percent,
    altitude, speed, heading, created_at, history_saved
  )
  values (
    p_cat_id, current_id, p_user_id, p_latitude, p_longitude, p_accuracy,
    p_battery_percent, p_altitude, p_speed, p_heading, v_now, save_history
  )
  on conflict on constraint cat_live_locations_pkey do update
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

create or replace function public.insert_paired_cat_location(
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

  update public.tracker_pairings as stored_pairing
  set last_sync_at = clock_timestamp()
  where stored_pairing.id = pairing.id;
end;
$$;
