create extension if not exists pgcrypto with schema extensions;

create table if not exists public.tracker_locations (
  id uuid primary key default gen_random_uuid(),
  tracker_code text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  altitude double precision not null default 0,
  accuracy double precision not null default 0 check (accuracy >= 0),
  created_at timestamptz not null default now()
);

create index if not exists tracker_locations_code_created_idx
  on public.tracker_locations (tracker_code, created_at desc);

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.tracker_credentials (
  tracker_code text primary key,
  token_hash bytea not null,
  created_at timestamptz not null default now()
);

revoke all on private.tracker_credentials from public, anon, authenticated;
revoke all on public.tracker_locations from public, anon, authenticated;
alter table public.tracker_locations enable row level security;

create or replace function public.rotate_tracker_token(p_tracker_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_token text;
begin
  if p_tracker_code is null or length(trim(p_tracker_code)) = 0 then
    raise exception 'tracker_code wajib diisi.';
  end if;

  new_token := encode(extensions.gen_random_bytes(32), 'hex');

  insert into private.tracker_credentials (tracker_code, token_hash)
  values (
    trim(p_tracker_code),
    extensions.digest(convert_to(new_token, 'UTF8'), 'sha256')
  )
  on conflict (tracker_code) do update
    set token_hash = excluded.token_hash,
        created_at = now();

  return new_token;
end;
$$;

revoke all on function public.rotate_tracker_token(text) from public, anon, authenticated;

create or replace function public.insert_tracker_location(
  p_tracker_code text,
  p_token text,
  p_latitude double precision,
  p_longitude double precision,
  p_altitude double precision default 0,
  p_accuracy double precision default 0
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
    accuracy
  )
  values (
    p_tracker_code,
    p_latitude,
    p_longitude,
    coalesce(p_altitude, 0),
    coalesce(p_accuracy, 0)
  )
  returning id into new_id;

  return new_id;
end;
$$;

create or replace function public.get_tracker_history(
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
         locations.created_at
  from public.tracker_locations as locations
  where locations.tracker_code = p_tracker_code
  order by locations.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 1000);
end;
$$;

revoke all on function public.insert_tracker_location(text, text, double precision, double precision, double precision, double precision)
  from public;
revoke all on function public.get_tracker_history(text, text, integer)
  from public;
grant execute on function public.insert_tracker_location(text, text, double precision, double precision, double precision, double precision)
  to anon, authenticated;
grant execute on function public.get_tracker_history(text, text, integer)
  to anon, authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'tracker_locations'
    )
  then
    alter publication supabase_realtime add table public.tracker_locations;
  end if;
end;
$$;
