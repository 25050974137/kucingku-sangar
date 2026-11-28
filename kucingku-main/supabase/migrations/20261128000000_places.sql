create table if not exists public.places_cache (
  cache_key text primary key,
  category text not null,
  bbox text not null,
  data jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.places_cache enable row level security;

create table if not exists public.places_request_limits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  window_started_at timestamptz not null default now(),
  request_count integer not null default 0
);

alter table public.places_request_limits enable row level security;

create table if not exists public.places_provider_queue (
  provider text primary key,
  next_request_at timestamptz not null
);

alter table public.places_provider_queue enable row level security;

create or replace function public.consume_places_request(p_user_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  insert into public.places_request_limits (user_id, window_started_at, request_count)
  values (p_user_id, clock_timestamp(), 1)
  on conflict (user_id) do update
  set
    window_started_at = case
      when public.places_request_limits.window_started_at <= clock_timestamp() - interval '1 minute'
        then clock_timestamp()
      else public.places_request_limits.window_started_at
    end,
    request_count = case
      when public.places_request_limits.window_started_at <= clock_timestamp() - interval '1 minute'
        then 1
      else public.places_request_limits.request_count + 1
    end
  returning request_count <= 60;
$$;

create or replace function public.reserve_places_nominatim_slot()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  scheduled_at timestamptz;
  now_at timestamptz := clock_timestamp();
begin
  insert into public.places_provider_queue (provider, next_request_at)
  values ('nominatim', now_at)
  on conflict (provider) do nothing;

  select next_request_at
    into scheduled_at
    from public.places_provider_queue
    where provider = 'nominatim'
    for update;

  update public.places_provider_queue
    set next_request_at = greatest(scheduled_at, now_at) + interval '1 second'
    where provider = 'nominatim';

  return greatest(0, ceil(extract(epoch from (scheduled_at - now_at)) * 1000)::integer);
end;
$$;

revoke all on function public.consume_places_request(uuid) from public, anon, authenticated;
revoke all on function public.reserve_places_nominatim_slot() from public, anon, authenticated;
grant execute on function public.consume_places_request(uuid) to service_role;
grant execute on function public.reserve_places_nominatim_slot() to service_role;

create table if not exists public.favorite_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  osm_id text not null,
  name text not null,
  category text not null,
  lat double precision not null,
  lng double precision not null,
  created_at timestamptz not null default now(),
  unique (user_id, osm_id)
);

alter table public.favorite_places enable row level security;
create policy "Users manage their own favorite places"
  on public.favorite_places for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create index if not exists favorite_places_owner_created_idx
  on public.favorite_places (user_id, created_at desc);

create table if not exists public.place_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  osm_id text not null,
  rating integer not null check (rating between 1 and 5),
  comment text not null default '' check (char_length(comment) <= 2000),
  created_at timestamptz not null default now()
);

alter table public.place_reviews enable row level security;
create policy "Authenticated users can read place reviews"
  on public.place_reviews for select to authenticated using (true);
create policy "Users can create their own place reviews"
  on public.place_reviews for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Users can update their own place reviews"
  on public.place_reviews for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Users can delete their own place reviews"
  on public.place_reviews for delete to authenticated
  using (user_id = (select auth.uid()));

create index if not exists place_reviews_osm_created_idx
  on public.place_reviews (osm_id, created_at desc);

grant select, insert, update, delete on public.favorite_places to authenticated;
grant select, insert, update, delete on public.place_reviews to authenticated;
