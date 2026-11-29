create table if not exists public.tracker_pairings (
  id uuid primary key default gen_random_uuid(),
  cat_id uuid not null references public.cats(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  device_user_id uuid references auth.users(id) on delete set null,
  code_hash bytea not null unique,
  expires_at timestamptz not null,
  last_sync_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists tracker_pairings_cat_owner_idx
  on public.tracker_pairings (cat_id, owner_id, created_at desc);

create table if not exists public.tracker_device_commands (
  id uuid primary key default gen_random_uuid(),
  pairing_id uuid not null references public.tracker_pairings(id) on delete cascade,
  command text not null check (command in ('alarm', 'signal')),
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz
);

create index if not exists tracker_device_commands_pending_idx
  on public.tracker_device_commands (pairing_id, created_at)
  where acknowledged_at is null;

alter table public.tracker_pairings enable row level security;
alter table public.tracker_device_commands enable row level security;
revoke all on public.tracker_pairings from public, anon, authenticated;
revoke all on public.tracker_device_commands from public, anon, authenticated;

create table if not exists private.tracker_pairing_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  failure_count integer not null default 0,
  locked_until timestamptz
);

revoke all on private.tracker_pairing_attempts from public, anon, authenticated;

create or replace function public.create_tracker_pairing(p_cat_id uuid)
returns table (pairing_code text, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_code text;
  random_bytes bytea;
  new_expiry timestamptz := now() + interval '10 minutes';
begin
  if auth.uid() is null or not exists (
    select 1
    from public.cats
    where cats.id = p_cat_id
      and cats.user_id = auth.uid()
  ) then
    raise exception using errcode = '42501', message = 'Hanya pemilik kucing yang dapat membuat kode pairing.';
  end if;

  delete from public.tracker_pairings
  where cat_id = p_cat_id
    and owner_id = auth.uid();

  loop
    random_bytes := extensions.gen_random_bytes(4);
    new_code := lpad((
      (
        (get_byte(random_bytes, 0)::bigint << 24) +
        (get_byte(random_bytes, 1)::bigint << 16) +
        (get_byte(random_bytes, 2)::bigint << 8) +
        get_byte(random_bytes, 3)::bigint
      ) % 1000000
    )::text, 6, '0');
    insert into public.tracker_pairings (
      cat_id, owner_id, code_hash, expires_at
    )
    values (
      p_cat_id,
      auth.uid(),
      extensions.digest(convert_to(new_code, 'UTF8'), 'sha256'),
      new_expiry
    )
    on conflict (code_hash) do nothing;
    exit when found;
  end loop;

  return query select new_code, new_expiry;
end;
$$;

create or replace function public.claim_tracker_pairing(p_pairing_code text)
returns table (cat_id uuid, cat_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_code text;
  pairing_id uuid;
  failed_attempts integer;
  lock_expiry timestamptz;
begin
  if auth.uid() is null then
    raise exception using errcode = '42501', message = 'Masuk untuk menghubungkan perangkat.';
  end if;

  insert into private.tracker_pairing_attempts (user_id)
  values (auth.uid())
  on conflict (user_id) do nothing;
  select attempts.failure_count, attempts.locked_until
  into failed_attempts, lock_expiry
  from private.tracker_pairing_attempts as attempts
  where attempts.user_id = auth.uid()
  for update;
  if lock_expiry > now() then
    return;
  end if;

  normalized_code := case
    when p_pairing_code ~ '^[0-9]{6}$' then p_pairing_code
    else null
  end;
  update public.tracker_pairings as pairing
  set device_user_id = auth.uid()
  where normalized_code is not null
    and pairing.code_hash = extensions.digest(convert_to(normalized_code, 'UTF8'), 'sha256')
    and pairing.device_user_id is null
    and pairing.expires_at > now()
  returning pairing.id into pairing_id;

  if pairing_id is null then
    failed_attempts := failed_attempts + 1;
    update private.tracker_pairing_attempts as attempts
    set failure_count = failed_attempts,
        locked_until = case when failed_attempts >= 5 then now() + interval '15 minutes' else null end
    where attempts.user_id = auth.uid();
    return;
  end if;

  update private.tracker_pairing_attempts as attempts
  set failure_count = 0, locked_until = null
  where attempts.user_id = auth.uid();
  return query
  select cats.id, coalesce(cats.payload ->> 'n', 'Kucing')
  from public.tracker_pairings as pairing
  join public.cats as cats on cats.id = pairing.cat_id
  where pairing.id = pairing_id;
end;
$$;

create or replace function public.get_tracker_pairing_status(p_cat_id uuid)
returns table (is_connected boolean, last_sync_at timestamptz, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.cats
    where cats.id = p_cat_id
      and cats.user_id = auth.uid()
  ) then
    raise exception using errcode = '42501', message = 'Status perangkat hanya dapat dibaca pemilik kucing.';
  end if;

  return query
  select (pairing.device_user_id is not null),
         pairing.last_sync_at,
         pairing.expires_at
  from public.tracker_pairings as pairing
  where pairing.cat_id = p_cat_id
    and pairing.owner_id = auth.uid()
  order by pairing.created_at desc
  limit 1;
end;
$$;

create or replace function public.disconnect_tracker_pairing(p_cat_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not exists (
    select 1
    from public.cats
    where cats.id = p_cat_id
      and cats.user_id = auth.uid()
  ) then
    raise exception using errcode = '42501', message = 'Hanya pemilik kucing yang dapat memutus perangkat.';
  end if;

  delete from public.tracker_pairings
  where cat_id = p_cat_id
    and owner_id = auth.uid();
end;
$$;

create or replace function public.send_tracker_device_command(p_cat_id uuid, p_command text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_pairing_id uuid;
  command_id uuid;
begin
  if auth.uid() is null or p_command not in ('alarm', 'signal') then
    raise exception using errcode = '22023', message = 'Perintah perangkat tidak valid.';
  end if;
  select pairing.id into active_pairing_id
  from public.tracker_pairings as pairing
  join public.cats as cats on cats.id = pairing.cat_id
  where pairing.cat_id = p_cat_id
    and pairing.owner_id = auth.uid()
    and pairing.device_user_id is not null
    and cats.user_id = auth.uid()
  order by pairing.created_at desc
  limit 1;
  if active_pairing_id is null then
    raise exception using errcode = 'P0002', message = 'Kalung belum terhubung.';
  end if;
  insert into public.tracker_device_commands (pairing_id, command)
  values (active_pairing_id, p_command)
  returning id into command_id;
  return command_id;
end;
$$;

create or replace function public.consume_tracker_device_commands(p_pairing_code text)
returns table (command text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_pairing_id uuid;
begin
  if auth.uid() is null or p_pairing_code is null or p_pairing_code !~ '^[0-9]{6}$' then
    raise exception using errcode = '42501', message = 'Pairing perangkat tidak valid.';
  end if;
  select pairing.id into active_pairing_id
  from public.tracker_pairings as pairing
  where pairing.code_hash = extensions.digest(convert_to(p_pairing_code, 'UTF8'), 'sha256')
    and pairing.device_user_id = auth.uid();
  if active_pairing_id is null then
    raise exception using errcode = '42501', message = 'Perangkat tidak lagi terhubung.';
  end if;
  return query
  update public.tracker_device_commands as pending
  set acknowledged_at = now()
  where pending.pairing_id = active_pairing_id
    and pending.acknowledged_at is null
    and pending.created_at > now() - interval '1 minute'
  returning pending.command;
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
  p_heading double precision default null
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
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  pairing public.tracker_pairings%rowtype;
  new_location public.cat_locations%rowtype;
begin
  if auth.uid() is null or p_pairing_code is null or p_pairing_code !~ '^[0-9]{6}$' then
    raise exception using errcode = '22023', message = 'Kode pairing tidak valid.';
  end if;
  if p_latitude is null or p_latitude not between -90 and 90
    or p_longitude is null or p_longitude not between -180 and 180
    or p_accuracy is null or p_accuracy < 0
    or (p_battery_percent is not null and p_battery_percent not between 0 and 100) then
    raise exception using errcode = '22023', message = 'Data sensor lokasi tidak valid.';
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

  insert into public.cat_locations (
    user_id, cat_id, latitude, longitude, accuracy, battery_percent,
    altitude, speed, heading
  )
  values (
    pairing.owner_id, pairing.cat_id, p_latitude, p_longitude, p_accuracy,
    p_battery_percent, p_altitude, p_speed, p_heading
  )
  returning * into new_location;

  update public.tracker_pairings
  set last_sync_at = new_location.created_at
  where id = pairing.id;

  return query select
    new_location.id,
    new_location.cat_id,
    new_location.user_id,
    new_location.latitude,
    new_location.longitude,
    new_location.accuracy,
    new_location.battery_percent,
    new_location.altitude,
    new_location.speed,
    new_location.heading,
    new_location.created_at;
end;
$$;

revoke all on function public.create_tracker_pairing(uuid) from public, anon;
revoke all on function public.claim_tracker_pairing(text) from public, anon;
revoke all on function public.get_tracker_pairing_status(uuid) from public, anon;
revoke all on function public.disconnect_tracker_pairing(uuid) from public, anon;
revoke all on function public.send_tracker_device_command(uuid, text) from public, anon;
revoke all on function public.consume_tracker_device_commands(text) from public, anon;
revoke all on function public.insert_paired_cat_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) from public, anon;

grant execute on function public.create_tracker_pairing(uuid) to authenticated;
grant execute on function public.claim_tracker_pairing(text) to authenticated;
grant execute on function public.get_tracker_pairing_status(uuid) to authenticated;
grant execute on function public.disconnect_tracker_pairing(uuid) to authenticated;
grant execute on function public.send_tracker_device_command(uuid, text) to authenticated;
grant execute on function public.consume_tracker_device_commands(text) to authenticated;
grant execute on function public.insert_paired_cat_location(
  text, double precision, double precision, double precision, double precision,
  smallint, double precision, double precision
) to authenticated;

notify pgrst, 'reload schema';
