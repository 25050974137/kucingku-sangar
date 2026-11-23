create table if not exists public.cat_locations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  cat_id uuid not null references public.cats (id) on delete cascade,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  accuracy double precision not null check (accuracy >= 0),
  battery_percent smallint not null default 100 check (battery_percent between 0 and 100),
  created_at timestamptz not null default now()
);

create index if not exists cat_locations_owner_cat_created_idx
  on public.cat_locations (user_id, cat_id, created_at desc);

alter table public.cat_locations enable row level security;
drop policy if exists "Cat owners can read their cat locations" on public.cat_locations;
create policy "Cat owners can read their cat locations"
  on public.cat_locations for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.cats
      where cats.id = cat_locations.cat_id
        and cats.user_id = (select auth.uid())
    )
  );
drop policy if exists "Cat owners can report their cat locations" on public.cat_locations;
create policy "Cat owners can report their cat locations"
  on public.cat_locations for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.cats
      where cats.id = cat_locations.cat_id
        and cats.user_id = (select auth.uid())
    )
  );

grant select, insert on public.cat_locations to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'cat_locations'
    )
  then
    alter publication supabase_realtime add table public.cat_locations;
  end if;
end;
$$;
