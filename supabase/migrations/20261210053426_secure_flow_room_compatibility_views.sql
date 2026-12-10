-- Restrict the OG Study Floor compatibility API to signed-in room members.
-- The public flow_* views are compatibility views over legacy rooms/profiles tables.
-- Make them execute with the caller's privileges so the underlying RLS policies apply.
alter view public.flow_profiles set (security_invoker = true);
alter view public.flow_room_members set (security_invoker = true);
alter view public.flow_rooms set (security_invoker = true);

-- Keep only the operations used by the Study Floor client.
revoke all privileges on table public.flow_profiles, public.flow_room_members, public.flow_rooms from public, anon, authenticated;
grant select on table public.flow_profiles to authenticated;
grant select, delete on table public.flow_room_members to authenticated;
grant select, delete on table public.flow_rooms to authenticated;

-- Messages and shared goals already have member-scoped RLS policies.
-- Remove broad default grants and restore only the client operations actually used.
revoke all privileges on table public.flow_room_messages, public.flow_room_tasks from public, anon, authenticated;
grant select, insert, delete on table public.flow_room_messages to authenticated;
grant select, insert, update, delete on table public.flow_room_tasks to authenticated;

-- Direct access to the underlying legacy room tables must also remain authenticated.
revoke all privileges on table public.profiles, public.rooms, public.room_members from public, anon;

-- This helper is used by RLS policies; it must not be callable anonymously.
revoke all privileges on function public.is_room_member(uuid, uuid) from public, anon;
grant execute on function public.is_room_member(uuid, uuid) to authenticated, service_role;
