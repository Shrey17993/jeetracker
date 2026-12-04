create table if not exists public.flow_room_screen_shares (
 room_id uuid not null references public.flow_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 display_name text not null check (char_length(btrim(display_name)) between 1 and 40),
 started_at timestamptz not null default now(),
 heartbeat_at timestamptz not null default now(),
 primary key (room_id, user_id)
);
create index if not exists flow_room_screen_shares_heartbeat_idx
 on public.flow_room_screen_shares(room_id, heartbeat_at desc);
alter table public.flow_room_screen_shares enable row level security;
drop policy if exists "Room members read active screen shares" on public.flow_room_screen_shares;
create policy "Room members read active screen shares"
 on public.flow_room_screen_shares for select to authenticated
 using (public.is_flow_room_member(room_id));
grant select on public.flow_room_screen_shares to authenticated;

create or replace function public.claim_flow_room_screen_share(p_room_id uuid, p_display_name text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
 v_user_id uuid := (select auth.uid());
 v_name text := btrim(coalesce(p_display_name, ''));
 v_exists boolean;
 v_count integer;
 v_shares jsonb;
begin
 if v_user_id is null then raise exception 'Sign in before sharing your screen'; end if;
 if char_length(v_name) not between 1 and 40 then raise exception 'Your display name must be between 1 and 40 characters'; end if;
 if not public.is_flow_room_member(p_room_id) then raise exception 'You must be a member of this room to share your screen'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('flow-room-screen:' || p_room_id::text, 0));
 delete from public.flow_room_screen_shares where room_id = p_room_id and heartbeat_at < now() - interval '120 seconds';
 select exists(select 1 from public.flow_room_screen_shares where room_id = p_room_id and user_id = v_user_id) into v_exists;
 if v_exists then
  update public.flow_room_screen_shares set display_name = v_name, heartbeat_at = now()
   where room_id = p_room_id and user_id = v_user_id;
 else
  select count(*)::integer into v_count from public.flow_room_screen_shares where room_id = p_room_id;
  if v_count >= 2 then
   select coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'display_name', s.display_name, 'started_at', s.started_at, 'heartbeat_at', s.heartbeat_at) order by s.started_at), '[]'::jsonb)
    into v_shares from public.flow_room_screen_shares s where s.room_id = p_room_id;
   return jsonb_build_object('ok', false, 'reason', 'limit', 'max_sharers', 2, 'sharers', coalesce(v_shares, '[]'::jsonb));
  end if;
  insert into public.flow_room_screen_shares(room_id, user_id, display_name) values(p_room_id, v_user_id, v_name);
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('user_id', s.user_id, 'display_name', s.display_name, 'started_at', s.started_at, 'heartbeat_at', s.heartbeat_at) order by s.started_at), '[]'::jsonb)
  into v_shares from public.flow_room_screen_shares s where s.room_id = p_room_id;
 return jsonb_build_object('ok', true, 'max_sharers', 2, 'sharers', coalesce(v_shares, '[]'::jsonb));
end;
$$;

create or replace function public.release_flow_room_screen_share(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare v_user_id uuid := (select auth.uid());
begin
 if v_user_id is null then raise exception 'Sign in before stopping screen sharing'; end if;
 delete from public.flow_room_screen_shares where room_id = p_room_id and user_id = v_user_id;
 return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.claim_flow_room_screen_share(uuid, text) from public, anon;
revoke all on function public.release_flow_room_screen_share(uuid) from public, anon;
grant execute on function public.claim_flow_room_screen_share(uuid, text) to authenticated;
grant execute on function public.release_flow_room_screen_share(uuid) to authenticated;
