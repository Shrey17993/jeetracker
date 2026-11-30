-- JEE 2027 Study Tracker — Team Rooms
-- Run once in Supabase SQL Editor for the project used by your Vercel deployment.
-- Client access uses anonymous Supabase Auth + private Realtime channels.

create extension if not exists pgcrypto;

create table if not exists public.study_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z2-9]{8}$'),
  name text not null check (char_length(name) between 1 and 36),
  owner_id uuid not null,
  shared_state jsonb not null default '{}'::jsonb,
  revision bigint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.study_rooms add column if not exists revision bigint not null default 0;

create table if not exists public.study_room_members (
  room_id uuid not null references public.study_rooms(id) on delete cascade,
  user_id uuid not null,
  display_name text not null check (char_length(display_name) between 1 and 24),
  joined_at timestamptz not null default now(),
  primary key (room_id, user_id)
);

create table if not exists public.study_room_messages (
  id bigint generated always as identity primary key,
  room_id uuid not null references public.study_rooms(id) on delete cascade,
  user_id uuid not null,
  display_name text not null,
  message text not null check (char_length(message) between 1 and 500),
  created_at timestamptz not null default now()
);

create index if not exists study_room_members_user_idx on public.study_room_members(user_id);
create index if not exists study_room_messages_room_created_idx on public.study_room_messages(room_id, created_at desc);

alter table public.study_rooms enable row level security;
alter table public.study_room_members enable row level security;
alter table public.study_room_messages enable row level security;

-- No direct table access from the browser. All reads/writes go through membership-checked RPCs.
revoke all on public.study_rooms from anon, authenticated;
revoke all on public.study_room_members from anon, authenticated;
revoke all on public.study_room_messages from anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.study_room_members to authenticated;

-- A signed-in room member can see only their own membership row. Realtime
-- authorization uses this narrow policy to validate private room topics.
drop policy if exists "JEE users can read their own room memberships" on public.study_room_members;
create policy "JEE users can read their own room memberships"
on public.study_room_members for select to authenticated
using (user_id = (select auth.uid()));

create or replace function public.create_study_room(
  p_room_name text,
  p_room_code text,
  p_display_name text,
  p_initial_state jsonb default '{}'::jsonb
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_room public.study_rooms;
  v_name text := left(trim(coalesce(p_display_name, 'JEE Student')), 24);
begin
  if v_user is null then raise exception 'Sign in is required.'; end if;
  if length(v_name) < 1 then raise exception 'Enter your display name.'; end if;
  if upper(trim(coalesce(p_room_code, ''))) !~ '^[A-Z2-9]{8}$' then raise exception 'Invalid room code.'; end if;

  insert into public.study_rooms(code, name, owner_id, shared_state)
  values (upper(trim(p_room_code)), left(trim(coalesce(p_room_name, 'JEE 2027 Study Room')), 36), v_user, coalesce(p_initial_state, '{}'::jsonb))
  returning * into v_room;

  insert into public.study_room_members(room_id, user_id, display_name)
  values (v_room.id, v_user, v_name)
  on conflict (room_id, user_id) do update set display_name = excluded.display_name;

  return jsonb_build_object('id', v_room.id, 'code', v_room.code, 'name', v_room.name, 'owner_id', v_room.owner_id, 'shared_state', v_room.shared_state, 'revision', v_room.revision);
end;
$$;

create or replace function public.join_study_room(
  p_room_code text,
  p_display_name text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_room public.study_rooms;
  v_name text := left(trim(coalesce(p_display_name, 'JEE Student')), 24);
begin
  if v_user is null then raise exception 'Sign in is required.'; end if;
  if length(v_name) < 1 then raise exception 'Enter your display name.'; end if;

  select * into v_room from public.study_rooms where code = upper(trim(coalesce(p_room_code, '')));
  if v_room.id is null then raise exception 'Room not found. Check the invite code.'; end if;

  insert into public.study_room_members(room_id, user_id, display_name)
  values (v_room.id, v_user, v_name)
  on conflict (room_id, user_id) do update set display_name = excluded.display_name;

  return jsonb_build_object('id', v_room.id, 'code', v_room.code, 'name', v_room.name, 'owner_id', v_room.owner_id, 'shared_state', v_room.shared_state, 'revision', v_room.revision);
end;
$$;

create or replace function public.get_study_room(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_room public.study_rooms;
begin
  if v_user is null then raise exception 'Sign in is required.'; end if;
  select r.* into v_room
  from public.study_rooms r
  join public.study_room_members m on m.room_id = r.id
  where r.id = p_room_id and m.user_id = v_user;
  if v_room.id is null then raise exception 'You are no longer a member of this room.'; end if;
  return jsonb_build_object('id', v_room.id, 'code', v_room.code, 'name', v_room.name, 'owner_id', v_room.owner_id, 'shared_state', v_room.shared_state, 'revision', v_room.revision);
end;
$$;

drop function if exists public.sync_study_room_state(uuid, jsonb);
drop function if exists public.sync_study_room_state(uuid, jsonb, bigint);
create or replace function public.sync_study_room_state(p_room_id uuid, p_state jsonb, p_expected_revision bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_revision bigint;
begin
  if v_user is null then raise exception 'Sign in is required.'; end if;
  if not exists(select 1 from public.study_room_members where room_id = p_room_id and user_id = v_user) then
    raise exception 'You are not a member of this room.';
  end if;
  update public.study_rooms
  set shared_state = coalesce(p_state, '{}'::jsonb), updated_at = now(), revision = revision + 1
  where id = p_room_id and revision = p_expected_revision
  returning revision into v_revision;
  if v_revision is null then raise exception 'Revision conflict: room changed since your last sync.'; end if;
  return jsonb_build_object('revision', v_revision);
end;
$$;

create or replace function public.leave_study_room(p_room_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then return false; end if;
  delete from public.study_room_members where room_id = p_room_id and user_id = v_user;
  return true;
end;
$$;

create or replace function public.list_study_room_messages(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_messages jsonb;
begin
  if v_user is null or not exists(select 1 from public.study_room_members where room_id = p_room_id and user_id = v_user) then
    raise exception 'You are not a member of this room.';
  end if;
  select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at), '[]'::jsonb) into v_messages
  from (
    select id, room_id, user_id, display_name, message, created_at
    from public.study_room_messages where room_id = p_room_id
    order by created_at desc limit 60
  ) x;
  return v_messages;
end;
$$;

create or replace function public.send_study_room_message(p_room_id uuid, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_member public.study_room_members;
  v_row public.study_room_messages;
  v_message text := trim(coalesce(p_message, ''));
begin
  if v_user is null then raise exception 'Sign in is required.'; end if;
  if char_length(v_message) < 1 or char_length(v_message) > 500 then raise exception 'Message must be 1–500 characters.'; end if;
  select * into v_member from public.study_room_members where room_id = p_room_id and user_id = v_user;
  if v_member.user_id is null then raise exception 'You are not a member of this room.'; end if;
  insert into public.study_room_messages(room_id, user_id, display_name, message)
  values (p_room_id, v_user, v_member.display_name, v_message)
  returning * into v_row;
  return to_jsonb(v_row);
end;
$$;

revoke all on function public.create_study_room(text, text, text, jsonb) from public, anon;
revoke all on function public.join_study_room(text, text) from public, anon;
revoke all on function public.get_study_room(uuid) from public, anon;
revoke all on function public.sync_study_room_state(uuid, jsonb, bigint) from public, anon;
revoke all on function public.leave_study_room(uuid) from public, anon;
revoke all on function public.list_study_room_messages(uuid) from public, anon;
revoke all on function public.send_study_room_message(uuid, text) from public, anon;

grant execute on function public.create_study_room(text, text, text, jsonb) to authenticated;
grant execute on function public.join_study_room(text, text) to authenticated;
grant execute on function public.get_study_room(uuid) to authenticated;
grant execute on function public.sync_study_room_state(uuid, jsonb, bigint) to authenticated;
grant execute on function public.leave_study_room(uuid) to authenticated;
grant execute on function public.list_study_room_messages(uuid) to authenticated;
grant execute on function public.send_study_room_message(uuid, text) to authenticated;

-- Private Realtime room topics use: room:<room-uuid>
-- A member can read and publish presence/broadcast events only in rooms they belong to.
drop policy if exists "JEE room members can receive private realtime" on realtime.messages;
create policy "JEE room members can receive private realtime"
on realtime.messages for select to authenticated
using (
  extension in ('presence', 'broadcast')
  and exists (
    select 1 from public.study_room_members m
    where m.room_id::text = split_part((select realtime.topic()), ':', 2)
      and m.user_id = (select auth.uid())
  )
);

drop policy if exists "JEE room members can publish private realtime" on realtime.messages;
create policy "JEE room members can publish private realtime"
on realtime.messages for insert to authenticated
with check (
  extension in ('presence', 'broadcast')
  and exists (
    select 1 from public.study_room_members m
    where m.room_id::text = split_part((select realtime.topic()), ':', 2)
      and m.user_id = (select auth.uid())
  )
);

-- Optional hardening: in Supabase Dashboard → Realtime Settings, disable public channel access
-- after verifying both clients can join private room channels.
