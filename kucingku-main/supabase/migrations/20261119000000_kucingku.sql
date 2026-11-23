create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text not null default '',
  phone text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute procedure public.create_profile_for_new_user();

alter table public.profiles enable row level security;
create policy "Profiles can be read by their owner"
  on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "Profiles can be created by their owner"
  on public.profiles for insert to authenticated with check (id = (select auth.uid()));
create policy "Profiles can be updated by their owner"
  on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

create table if not exists public.cats (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.care_schedules (like public.cats including all);
create table if not exists public.nutrition_logs (like public.cats including all);
create table if not exists public.health_records (like public.cats including all);
create table if not exists public.weight_logs (like public.cats including all);
create table if not exists public.expenses (like public.cats including all);
create table if not exists public.missing_reports (like public.cats including all);
create table if not exists public.community_posts (like public.cats including all);
create table if not exists public.community_interactions (like public.cats including all);
create table if not exists public.water_logs (like public.cats including all);
create table if not exists public.adoptions (like public.cats including all);
create table if not exists public.adoption_applications (like public.cats including all);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

do $$
declare
  table_name text;
  private_tables text[] := array[
    'cats', 'care_schedules', 'nutrition_logs', 'health_records',
    'weight_logs', 'expenses', 'water_logs', 'adoption_applications'
  ];
  shared_tables text[] := array[
    'missing_reports', 'community_posts', 'community_interactions', 'adoptions'
  ];
begin
  foreach table_name in array private_tables loop
    execute format(
      'alter table public.%I add constraint %I foreign key (user_id) references auth.users (id) on delete cascade',
      table_name,
      table_name || '_user_id_fkey'
    );
    execute format('alter table public.%I enable row level security', table_name);
    execute format('create index if not exists %I on public.%I (user_id, created_at)', table_name || '_owner_created_idx', table_name);
    execute format(
      'create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      table_name || '_owner_all',
      table_name
    );
  end loop;

  foreach table_name in array shared_tables loop
    execute format(
      'alter table public.%I add constraint %I foreign key (user_id) references auth.users (id) on delete cascade',
      table_name,
      table_name || '_user_id_fkey'
    );
    execute format('alter table public.%I enable row level security', table_name);
    execute format('create index if not exists %I on public.%I (user_id, created_at)', table_name || '_owner_created_idx', table_name);
    execute format(
      'create policy %I on public.%I for select to authenticated using (true)',
      table_name || '_authenticated_read',
      table_name
    );
    execute format(
      'create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))',
      table_name || '_owner_insert',
      table_name
    );
    execute format(
      'create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      table_name || '_owner_update',
      table_name
    );
    execute format(
      'create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))',
      table_name || '_owner_delete',
      table_name
    );
  end loop;
end;
$$;

alter table public.user_preferences enable row level security;
create policy "Preferences are managed by their owner"
  on public.user_preferences for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

grant select, insert, update, delete on
  public.profiles,
  public.cats,
  public.care_schedules,
  public.nutrition_logs,
  public.health_records,
  public.weight_logs,
  public.expenses,
  public.missing_reports,
  public.community_posts,
  public.community_interactions,
  public.water_logs,
  public.adoptions,
  public.adoption_applications,
  public.user_preferences
to authenticated;
