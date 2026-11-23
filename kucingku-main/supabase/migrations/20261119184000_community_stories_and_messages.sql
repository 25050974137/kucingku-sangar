create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists stories_created_at_idx
  on public.stories (created_at desc);

alter table public.stories enable row level security;
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'stories'
  loop
    execute format('drop policy %I on public.stories', existing_policy.policyname);
  end loop;
end;
$$;
create policy "Authenticated users can read stories"
  on public.stories for select to authenticated using (true);
create policy "Owners can create stories"
  on public.stories for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "Owners can update stories"
  on public.stories for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "Owners can delete stories"
  on public.stories for delete to authenticated
  using (user_id = (select auth.uid()));

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users (id) on delete cascade,
  receiver_id uuid not null references auth.users (id) on delete cascade,
  message text not null,
  sender_name text not null default '',
  receiver_name text not null default '',
  created_at timestamptz not null default now()
);

alter table public.direct_messages
  add column if not exists sender_name text not null default '',
  add column if not exists receiver_name text not null default '';

create index if not exists direct_messages_sender_created_idx
  on public.direct_messages (sender_id, created_at desc);
create index if not exists direct_messages_receiver_created_idx
  on public.direct_messages (receiver_id, created_at desc);

alter table public.direct_messages enable row level security;
do $$
declare
  existing_policy record;
begin
  for existing_policy in
    select policyname from pg_policies
    where schemaname = 'public' and tablename = 'direct_messages'
  loop
    execute format('drop policy %I on public.direct_messages', existing_policy.policyname);
  end loop;
end;
$$;
create policy "Participants can read direct messages"
  on public.direct_messages for select to authenticated
  using (
    sender_id = (select auth.uid())
    or receiver_id = (select auth.uid())
  );
create policy "Users can send direct messages"
  on public.direct_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and sender_id <> receiver_id
  );

grant select, insert, update, delete on public.stories to authenticated;
grant select, insert on public.direct_messages to authenticated;
