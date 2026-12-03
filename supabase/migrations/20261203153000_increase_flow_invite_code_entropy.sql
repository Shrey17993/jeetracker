-- Increase shared-room invite entropy from 8 to 12 hex characters.
alter table public.flow_rooms drop constraint if exists flow_rooms_invite_code_check;
alter table public.flow_rooms add constraint flow_rooms_invite_code_check check (invite_code ~ '^[A-F0-9]{12}$');

create or replace function public.create_flow_room(p_name text,p_display_name text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 v_user_id uuid:=(select auth.uid());
 v_name text:=btrim(coalesce(p_name,''));
 v_display_name text:=btrim(coalesce(p_display_name,''));
 v_code text;
 v_room_id uuid;
begin
 if v_user_id is null then raise exception 'Sign in with Google before creating a shared room'; end if;
 if char_length(v_name) not between 1 and 60 then raise exception 'Room name must be between 1 and 60 characters'; end if;
 if char_length(v_display_name) not between 1 and 40 then raise exception 'Display name must be between 1 and 40 characters'; end if;
 loop
  v_code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,12));
  exit when not exists(select 1 from public.flow_rooms r where r.invite_code=v_code);
 end loop;
 insert into public.flow_profiles(id,display_name) values(v_user_id,v_display_name)
 on conflict(id) do update set display_name=excluded.display_name;
 insert into public.flow_rooms(name,invite_code,owner_id) values(v_name,v_code,v_user_id) returning id into v_room_id;
 insert into public.flow_room_members(room_id,user_id) values(v_room_id,v_user_id);
 insert into public.flow_room_state(room_id,updated_by) values(v_room_id,v_user_id);
 return jsonb_build_object('id',v_room_id,'name',v_name,'code',v_code,'owner_id',v_user_id);
end;
$$;
revoke all on function public.create_flow_room(text,text) from public,anon;
grant execute on function public.create_flow_room(text,text) to authenticated;
