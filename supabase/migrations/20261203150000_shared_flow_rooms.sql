-- Shared Flow rooms for the Supabase project used by /api/cloud-config.
create table if not exists public.flow_profiles (
 id uuid primary key references auth.users(id) on delete cascade,
 display_name text not null default 'Student' check (char_length(btrim(display_name)) between 1 and 40),
 avatar_url text, created_at timestamptz not null default now()
);
create table if not exists public.flow_rooms (
 id uuid primary key default gen_random_uuid(),
 name text not null check (char_length(btrim(name)) between 1 and 60),
 invite_code text not null unique check (invite_code ~ '^[A-F0-9]{8}$'),
 owner_id uuid not null references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table if not exists public.flow_room_members (
 room_id uuid not null references public.flow_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 joined_at timestamptz not null default now(), primary key(room_id,user_id)
);
create table if not exists public.flow_room_state (
 room_id uuid primary key references public.flow_rooms(id) on delete cascade,
 timer_status text not null default 'idle' check(timer_status in ('idle','running','paused','break')),
 timer_ends_at timestamptz, timer_remaining_seconds integer check(timer_remaining_seconds is null or timer_remaining_seconds>=0),
 timer_duration_seconds integer not null default 3000 check(timer_duration_seconds between 60 and 14400),
 timer_subject text not null default 'Physics' check(char_length(btrim(timer_subject)) between 1 and 40),
 timer_label text not null default '', updated_by uuid references auth.users(id) on delete set null,
 updated_at timestamptz not null default now()
);
create table if not exists public.flow_room_tasks (
 id uuid primary key default gen_random_uuid(), room_id uuid not null references public.flow_rooms(id) on delete cascade,
 created_by uuid not null references auth.users(id) on delete cascade,
 title text not null check(char_length(btrim(title)) between 1 and 120),
 done boolean not null default false, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.flow_room_messages (
 id uuid primary key default gen_random_uuid(), room_id uuid not null references public.flow_rooms(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 body text not null check(char_length(btrim(body)) between 1 and 500), created_at timestamptz not null default now()
);
create index if not exists flow_room_members_user_idx on public.flow_room_members(user_id,joined_at desc);
create index if not exists flow_room_tasks_room_created_idx on public.flow_room_tasks(room_id,created_at);
create index if not exists flow_room_messages_room_created_idx on public.flow_room_messages(room_id,created_at desc);

alter table public.flow_profiles enable row level security;
alter table public.flow_rooms enable row level security;
alter table public.flow_room_members enable row level security;
alter table public.flow_room_state enable row level security;
alter table public.flow_room_tasks enable row level security;
alter table public.flow_room_messages enable row level security;

create or replace function public.is_flow_room_member(p_room_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.flow_room_members m where m.room_id=p_room_id and m.user_id=(select auth.uid())); $$;
create or replace function public.is_flow_room_owner(p_room_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.flow_rooms r where r.id=p_room_id and r.owner_id=(select auth.uid())); $$;
grant execute on function public.is_flow_room_member(uuid) to authenticated;
grant execute on function public.is_flow_room_owner(uuid) to authenticated;

drop policy if exists "Flow profiles visible to signed-in students" on public.flow_profiles;
create policy "Flow profiles visible to signed-in students" on public.flow_profiles for select to authenticated using(true);
drop policy if exists "Students update their own Flow profile" on public.flow_profiles;
create policy "Students update their own Flow profile" on public.flow_profiles for update to authenticated using(id=(select auth.uid())) with check(id=(select auth.uid()));

drop policy if exists "Room members read their rooms" on public.flow_rooms;
create policy "Room members read their rooms" on public.flow_rooms for select to authenticated using(public.is_flow_room_member(id));
drop policy if exists "Room owners update their rooms" on public.flow_rooms;
create policy "Room owners update their rooms" on public.flow_rooms for update to authenticated using(owner_id=(select auth.uid())) with check(owner_id=(select auth.uid()));
drop policy if exists "Room owners delete their rooms" on public.flow_rooms;
create policy "Room owners delete their rooms" on public.flow_rooms for delete to authenticated using(owner_id=(select auth.uid()));

drop policy if exists "Room members read the member list" on public.flow_room_members;
create policy "Room members read the member list" on public.flow_room_members for select to authenticated using(public.is_flow_room_member(room_id));
drop policy if exists "Members leave or owners remove members" on public.flow_room_members;
create policy "Members leave or owners remove members" on public.flow_room_members for delete to authenticated using(user_id=(select auth.uid()) or public.is_flow_room_owner(room_id));

drop policy if exists "Room members read shared timer state" on public.flow_room_state;
create policy "Room members read shared timer state" on public.flow_room_state for select to authenticated using(public.is_flow_room_member(room_id));
drop policy if exists "Room members control shared timer state" on public.flow_room_state;
create policy "Room members control shared timer state" on public.flow_room_state for update to authenticated using(public.is_flow_room_member(room_id)) with check(public.is_flow_room_member(room_id));

drop policy if exists "Room members read shared tasks" on public.flow_room_tasks;
create policy "Room members read shared tasks" on public.flow_room_tasks for select to authenticated using(public.is_flow_room_member(room_id));
drop policy if exists "Room members add shared tasks" on public.flow_room_tasks;
create policy "Room members add shared tasks" on public.flow_room_tasks for insert to authenticated with check(created_by=(select auth.uid()) and public.is_flow_room_member(room_id));
drop policy if exists "Room members update shared tasks" on public.flow_room_tasks;
create policy "Room members update shared tasks" on public.flow_room_tasks for update to authenticated using(public.is_flow_room_member(room_id)) with check(public.is_flow_room_member(room_id));
drop policy if exists "Room members remove shared tasks" on public.flow_room_tasks;
create policy "Room members remove shared tasks" on public.flow_room_tasks for delete to authenticated using(public.is_flow_room_member(room_id));

drop policy if exists "Room members read chat history" on public.flow_room_messages;
create policy "Room members read chat history" on public.flow_room_messages for select to authenticated using(public.is_flow_room_member(room_id));
drop policy if exists "Room members send chat messages as themselves" on public.flow_room_messages;
create policy "Room members send chat messages as themselves" on public.flow_room_messages for insert to authenticated with check(user_id=(select auth.uid()) and public.is_flow_room_member(room_id));
drop policy if exists "Authors or room owners remove chat messages" on public.flow_room_messages;
create policy "Authors or room owners remove chat messages" on public.flow_room_messages for delete to authenticated using(user_id=(select auth.uid()) or public.is_flow_room_owner(room_id));

grant select,update on public.flow_profiles to authenticated;
grant select,update,delete on public.flow_rooms to authenticated;
grant select,delete on public.flow_room_members to authenticated;
grant select,update on public.flow_room_state to authenticated;
grant select,insert,update,delete on public.flow_room_tasks to authenticated;
grant select,insert,delete on public.flow_room_messages to authenticated;

create or replace function public.create_flow_room(p_name text,p_display_name text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_user_id uuid:=(select auth.uid()); v_name text:=btrim(coalesce(p_name,'')); v_display_name text:=btrim(coalesce(p_display_name,'')); v_code text; v_room_id uuid;
begin
 if v_user_id is null then raise exception 'Sign in with Google before creating a shared room'; end if;
 if char_length(v_name) not between 1 and 60 then raise exception 'Room name must be between 1 and 60 characters'; end if;
 if char_length(v_display_name) not between 1 and 40 then raise exception 'Display name must be between 1 and 40 characters'; end if;
 loop v_code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)); exit when not exists(select 1 from public.flow_rooms r where r.invite_code=v_code); end loop;
 insert into public.flow_profiles(id,display_name) values(v_user_id,v_display_name) on conflict(id) do update set display_name=excluded.display_name;
 insert into public.flow_rooms(name,invite_code,owner_id) values(v_name,v_code,v_user_id) returning id into v_room_id;
 insert into public.flow_room_members(room_id,user_id) values(v_room_id,v_user_id);
 insert into public.flow_room_state(room_id,updated_by) values(v_room_id,v_user_id);
 return jsonb_build_object('id',v_room_id,'name',v_name,'code',v_code,'owner_id',v_user_id);
end; $$;
create or replace function public.join_flow_room(p_invite_code text,p_display_name text)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare v_user_id uuid:=(select auth.uid()); v_display_name text:=btrim(coalesce(p_display_name,'')); v_room public.flow_rooms%rowtype; v_member_count integer;
begin
 if v_user_id is null then raise exception 'Sign in with Google before joining a shared room'; end if;
 if char_length(v_display_name) not between 1 and 40 then raise exception 'Display name must be between 1 and 40 characters'; end if;
 select * into v_room from public.flow_rooms where invite_code=upper(btrim(coalesce(p_invite_code,''))) limit 1;
 if not found then raise exception 'That room code was not found'; end if;
 select count(*)::integer into v_member_count from public.flow_room_members where room_id=v_room.id;
 if v_member_count>=12 and not exists(select 1 from public.flow_room_members m where m.room_id=v_room.id and m.user_id=v_user_id) then raise exception 'This room has reached its 12-person limit'; end if;
 insert into public.flow_profiles(id,display_name) values(v_user_id,v_display_name) on conflict(id) do update set display_name=excluded.display_name;
 insert into public.flow_room_members(room_id,user_id) values(v_room.id,v_user_id) on conflict(room_id,user_id) do nothing;
 insert into public.flow_room_state(room_id,updated_by) values(v_room.id,v_user_id) on conflict(room_id) do nothing;
 return jsonb_build_object('id',v_room.id,'name',v_room.name,'code',v_room.invite_code,'owner_id',v_room.owner_id);
end; $$;
revoke all on function public.create_flow_room(text,text) from public,anon;
revoke all on function public.join_flow_room(text,text) from public,anon;
grant execute on function public.create_flow_room(text,text) to authenticated;
grant execute on function public.join_flow_room(text,text) to authenticated;
