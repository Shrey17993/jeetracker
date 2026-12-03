-- Authenticated Shared Flow room directory and one-tap joining.
-- The directory deliberately omits invite_code and private room content.
create or replace function public.list_flow_rooms()
returns table(
 room_id uuid,
 room_name text,
 owner_name text,
 member_count bigint,
 already_joined boolean,
 created_at timestamptz
)
language sql
stable
security definer
set search_path=''
as $$
 select
  r.id,
  r.name,
  coalesce(p.display_name,'Student') as owner_name,
  count(m.user_id)::bigint as member_count,
  exists(
   select 1 from public.flow_room_members mine
   where mine.room_id=r.id and mine.user_id=(select auth.uid())
  ) as already_joined,
  r.created_at
 from public.flow_rooms r
 left join public.flow_profiles p on p.id=r.owner_id
 left join public.flow_room_members m on m.room_id=r.id
 where (select auth.uid()) is not null
 group by r.id,p.display_name
 having count(m.user_id)<12
  or exists(
   select 1 from public.flow_room_members mine
   where mine.room_id=r.id and mine.user_id=(select auth.uid())
  )
 order by r.created_at desc;
$$;

create or replace function public.join_flow_room_by_id(
 p_room_id uuid,
 p_display_name text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $$
declare
 v_user_id uuid:=(select auth.uid());
 v_display_name text:=btrim(coalesce(p_display_name,''));
 v_room public.flow_rooms%rowtype;
 v_member_count integer;
begin
 if v_user_id is null then
  raise exception 'Sign in with Google before joining a shared room';
 end if;
 if char_length(v_display_name) not between 1 and 40 then
  raise exception 'Your display name must be between 1 and 40 characters';
 end if;

 select * into v_room
 from public.flow_rooms
 where id=p_room_id
 for update;
 if not found then
  raise exception 'This study room is no longer available';
 end if;

 select count(*)::integer into v_member_count
 from public.flow_room_members
 where room_id=v_room.id;

 if v_member_count>=12 and not exists(
  select 1 from public.flow_room_members
  where room_id=v_room.id and user_id=v_user_id
 ) then
  raise exception 'This room is full';
 end if;

 insert into public.flow_profiles(id,display_name)
 values(v_user_id,v_display_name)
 on conflict(id) do update set display_name=excluded.display_name;

 insert into public.flow_room_members(room_id,user_id)
 values(v_room.id,v_user_id)
 on conflict(room_id,user_id) do nothing;

 insert into public.flow_room_state(room_id,updated_by)
 values(v_room.id,v_user_id)
 on conflict(room_id) do nothing;

 return jsonb_build_object('id',v_room.id,'name',v_room.name,'owner_id',v_room.owner_id);
end;
$$;

revoke all on function public.list_flow_rooms() from public,anon;
revoke all on function public.join_flow_room_by_id(uuid,text) from public,anon;
grant execute on function public.list_flow_rooms() to authenticated;
grant execute on function public.join_flow_room_by_id(uuid,text) to authenticated;
