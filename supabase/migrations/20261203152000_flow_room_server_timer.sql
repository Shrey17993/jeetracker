-- Server-clock timer actions keep all members on the same countdown.
create or replace function public.set_flow_room_timer(
 p_room_id uuid,p_action text,p_duration_seconds integer default 3000,p_subject text default 'Physics',p_label text default ''
)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
 v_user uuid:=(select auth.uid()); v_now timestamptz:=clock_timestamp();
 v_state public.flow_room_state%rowtype; v_duration integer; v_remaining integer;
 v_subject text:=coalesce(nullif(btrim(p_subject),''),'Physics'); v_label text:=left(coalesce(p_label,''),60);
begin
 if v_user is null then raise exception 'Sign in before controlling the room timer'; end if;
 if not public.is_flow_room_member(p_room_id) then raise exception 'You are not a member of this room'; end if;
 select * into v_state from public.flow_room_state where room_id=p_room_id for update;
 if not found then raise exception 'The shared timer has not been initialized'; end if;
 if p_action='start' then
  v_duration:=greatest(60,least(14400,coalesce(p_duration_seconds,3000)));
  update public.flow_room_state set timer_status='running',timer_ends_at=v_now+make_interval(secs=>v_duration),timer_remaining_seconds=null,timer_duration_seconds=v_duration,timer_subject=left(v_subject,40),timer_label=v_label,updated_by=v_user,updated_at=v_now where room_id=p_room_id returning * into v_state;
 elsif p_action='pause' then
  if v_state.timer_status<>'running' or v_state.timer_ends_at is null then raise exception 'The group focus timer is not running'; end if;
  v_remaining:=greatest(0,ceil(extract(epoch from (v_state.timer_ends_at-v_now)))::integer);
  update public.flow_room_state set timer_status='paused',timer_ends_at=null,timer_remaining_seconds=v_remaining,updated_by=v_user,updated_at=v_now where room_id=p_room_id returning * into v_state;
 elsif p_action='resume' then
  if v_state.timer_status<>'paused' then raise exception 'The group timer is not paused'; end if;
  v_remaining:=greatest(0,coalesce(v_state.timer_remaining_seconds,0));
  update public.flow_room_state set timer_status='running',timer_ends_at=v_now+make_interval(secs=>v_remaining),timer_remaining_seconds=null,updated_by=v_user,updated_at=v_now where room_id=p_room_id returning * into v_state;
 elsif p_action='break' then
  v_duration:=greatest(60,least(1800,coalesce(p_duration_seconds,300)));
  update public.flow_room_state set timer_status='break',timer_ends_at=v_now+make_interval(secs=>v_duration),timer_remaining_seconds=null,timer_duration_seconds=v_duration,timer_label='SHORT BREAK',updated_by=v_user,updated_at=v_now where room_id=p_room_id returning * into v_state;
 elsif p_action='reset' then
  v_duration:=greatest(60,least(14400,coalesce(p_duration_seconds,v_state.timer_duration_seconds)));
  update public.flow_room_state set timer_status='idle',timer_ends_at=null,timer_remaining_seconds=null,timer_duration_seconds=v_duration,timer_subject=left(v_subject,40),timer_label=v_label,updated_by=v_user,updated_at=v_now where room_id=p_room_id returning * into v_state;
 else raise exception 'Unsupported timer action';
 end if;
 return to_jsonb(v_state);
end; $$;
revoke all on function public.set_flow_room_timer(uuid,text,integer,text,text) from public,anon;
grant execute on function public.set_flow_room_timer(uuid,text,integer,text,text) to authenticated;
