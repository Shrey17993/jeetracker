create schema if not exists private;

create table if not exists private.jee_activity_oauth_handoffs (
  token_hash bytea primary key,
  access_token text,
  refresh_token text,
  status text not null default 'pending' check (status in ('pending','complete')),
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null,
  completed_at timestamptz,
  constraint jee_activity_oauth_handoff_state_check check (
    (status = 'pending' and access_token is null and refresh_token is null and completed_at is null)
    or
    (status = 'complete' and access_token is not null and refresh_token is not null and completed_at is not null)
  )
);

-- Do not revoke schema-wide USAGE on the existing private schema: room listing
-- delegates to private.flow_list_rooms() for authenticated users. Restrict only
-- direct access to the new handoff table below.
revoke all on table private.jee_activity_oauth_handoffs from public, anon, authenticated;

create or replace function public.create_jee_activity_auth_handoff(p_handoff_token text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
begin
  if p_handoff_token is null or p_handoff_token !~ '^[A-Za-z0-9_-]{43}$' then
    return false;
  end if;

  delete from private.jee_activity_oauth_handoffs
  where expires_at <= pg_catalog.now();

  v_hash := extensions.digest(pg_catalog.convert_to(p_handoff_token, 'UTF8'), 'sha256');

  insert into private.jee_activity_oauth_handoffs (token_hash, expires_at)
  values (v_hash, pg_catalog.now() + interval '5 minutes');

  return true;
exception
  when unique_violation then
    return false;
end;
$$;

create or replace function public.complete_jee_activity_auth_handoff(
  p_handoff_token text,
  p_access_token text,
  p_refresh_token text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
begin
  if p_handoff_token is null or p_handoff_token !~ '^[A-Za-z0-9_-]{43}$'
     or p_access_token is null or pg_catalog.length(p_access_token) < 100 or pg_catalog.length(p_access_token) > 8192
     or p_refresh_token is null or pg_catalog.length(p_refresh_token) < 20 or pg_catalog.length(p_refresh_token) > 4096 then
    return false;
  end if;

  v_hash := extensions.digest(pg_catalog.convert_to(p_handoff_token, 'UTF8'), 'sha256');

  update private.jee_activity_oauth_handoffs
     set status = 'complete',
         access_token = p_access_token,
         refresh_token = p_refresh_token,
         completed_at = pg_catalog.now(),
         expires_at = pg_catalog.now() + interval '2 minutes'
   where token_hash = v_hash
     and status = 'pending'
     and expires_at > pg_catalog.now();

  return found;
end;
$$;

create or replace function public.redeem_jee_activity_auth_handoff(p_handoff_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_hash bytea;
  v_access_token text;
  v_refresh_token text;
begin
  if p_handoff_token is null or p_handoff_token !~ '^[A-Za-z0-9_-]{43}$' then
    return null;
  end if;

  v_hash := extensions.digest(pg_catalog.convert_to(p_handoff_token, 'UTF8'), 'sha256');

  delete from private.jee_activity_oauth_handoffs
   where token_hash = v_hash
     and status = 'complete'
     and expires_at > pg_catalog.now()
   returning access_token, refresh_token
        into v_access_token, v_refresh_token;

  if not found then
    return null;
  end if;

  return pg_catalog.jsonb_build_object(
    'access_token', v_access_token,
    'refresh_token', v_refresh_token
  );
end;
$$;

revoke all on function public.create_jee_activity_auth_handoff(text) from public;
revoke all on function public.complete_jee_activity_auth_handoff(text, text, text) from public;
revoke all on function public.redeem_jee_activity_auth_handoff(text) from public;

grant execute on function public.create_jee_activity_auth_handoff(text) to anon, authenticated;
grant execute on function public.complete_jee_activity_auth_handoff(text, text, text) to anon, authenticated;
grant execute on function public.redeem_jee_activity_auth_handoff(text) to anon, authenticated;

comment on table private.jee_activity_oauth_handoffs is
  'Short-lived, single-use OAuth session handoff from canonical JEE Tracker website to its Discord Activity iframe. Tokens expire after five minutes pending or two minutes after completion.';
