-- The shared room no longer has a collective timer. Preserve the legacy table
-- for compatibility with room-creation routines, but make it inaccessible to clients.
revoke all on function public.set_flow_room_timer(uuid,text,integer,text,text)
 from public,anon,authenticated;
revoke all on table public.flow_room_state from anon,authenticated;
