-- Improve indexes for Shared Flow room lookups and keep helper RPCs signed-in only.
create index if not exists flow_rooms_owner_idx
 on public.flow_rooms(owner_id);
create index if not exists flow_room_tasks_created_by_idx
 on public.flow_room_tasks(created_by);
create index if not exists flow_room_messages_user_idx
 on public.flow_room_messages(user_id);
create index if not exists flow_room_state_updated_by_idx
 on public.flow_room_state(updated_by);

revoke all on function public.is_flow_room_member(uuid) from public,anon;
revoke all on function public.is_flow_room_owner(uuid) from public,anon;
grant execute on function public.is_flow_room_member(uuid) to authenticated;
grant execute on function public.is_flow_room_owner(uuid) to authenticated;
