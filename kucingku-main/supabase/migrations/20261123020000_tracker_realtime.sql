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

  if not exists (
    select 1
    from public.cats
    where cats.id::text = trim(p_tracker_code)
      and cats.user_id = (select auth.uid())
  ) then
    raise exception using errcode = '42501', message = 'Kucing tidak ditemukan atau bukan milik akun ini.';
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

create or replace function public.broadcast_tracker_location()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.broadcast_changes(
    'tracker:' || new.tracker_code,
    tg_op,
    tg_op,
    tg_table_name,
    tg_table_schema,
    new,
    old
  );
  return new;
end;
$$;

revoke all on function public.broadcast_tracker_location() from public, anon, authenticated;

drop trigger if exists tracker_location_broadcast on public.tracker_locations;
create trigger tracker_location_broadcast
  after insert on public.tracker_locations
  for each row execute function public.broadcast_tracker_location();

drop policy if exists "Cat owners can receive tracker location broadcasts" on realtime.messages;
create policy "Cat owners can receive tracker location broadcasts"
  on realtime.messages
  for select
  to authenticated
  using (
    extension = 'broadcast'
    and exists (
      select 1
      from public.cats
      where cats.id::text = split_part(realtime.topic(), ':', 2)
        and cats.user_id = (select auth.uid())
        and realtime.topic() = 'tracker:' || cats.id::text
    )
  );
