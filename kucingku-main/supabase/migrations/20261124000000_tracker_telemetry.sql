alter table public.cat_locations
  add column if not exists battery_percent smallint,
  add column if not exists altitude double precision,
  add column if not exists speed double precision,
  add column if not exists heading double precision;

alter table public.cat_locations
  alter column battery_percent drop not null,
  alter column battery_percent drop default;

alter table public.tracker_locations
  add column if not exists battery_percent smallint,
  add column if not exists speed double precision,
  add column if not exists heading double precision;

alter table public.tracker_locations
  alter column altitude drop not null,
  alter column altitude drop default;

drop function if exists public.insert_tracker_location(
  text, text, double precision, double precision, double precision, double precision
);
drop function if exists public.insert_tracker_location(
  text, text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
);
drop function if exists public.get_tracker_history(text, text, integer);

create function public.insert_tracker_location(
  p_tracker_code text,
  p_token text,
  p_latitude double precision,
  p_longitude double precision,
  p_altitude double precision default null,
  p_accuracy double precision default 0,
  p_battery_percent smallint default null,
  p_speed double precision default null,
  p_heading double precision default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not exists (
    select 1
    from private.tracker_credentials
    where tracker_code = p_tracker_code
      and token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception using errcode = '42501', message = 'Token tracker tidak valid.';
  end if;

  insert into public.tracker_locations (
    tracker_code,
    latitude,
    longitude,
    altitude,
    accuracy,
    battery_percent,
    speed,
    heading
  )
  values (
    p_tracker_code,
    p_latitude,
    p_longitude,
    p_altitude,
    coalesce(p_accuracy, 0),
    p_battery_percent,
    p_speed,
    p_heading
  )
  returning id into new_id;

  return new_id;
end;
$$;

create function public.get_tracker_history(
  p_tracker_code text,
  p_token text,
  p_limit integer default 100
)
returns table (
  id uuid,
  tracker_code text,
  latitude double precision,
  longitude double precision,
  altitude double precision,
  accuracy double precision,
  battery_percent smallint,
  speed double precision,
  heading double precision,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1
    from private.tracker_credentials
    where tracker_code = p_tracker_code
      and token_hash = extensions.digest(convert_to(p_token, 'UTF8'), 'sha256')
  ) then
    raise exception using errcode = '42501', message = 'Token tracker tidak valid.';
  end if;

  return query
  select locations.id,
         locations.tracker_code,
         locations.latitude,
         locations.longitude,
         locations.altitude,
         locations.accuracy,
         locations.battery_percent,
         locations.speed,
         locations.heading,
         locations.created_at
  from public.tracker_locations as locations
  where locations.tracker_code = p_tracker_code
  order by locations.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end;
$$;

revoke all on function public.insert_tracker_location(
  text, text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) from public;
revoke all on function public.get_tracker_history(text, text, integer) from public;
grant execute on function public.insert_tracker_location(
  text, text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) to anon, authenticated;
grant execute on function public.get_tracker_history(text, text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
