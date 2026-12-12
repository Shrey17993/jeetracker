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
  values (v_hash, pg_catalog.now() + interval '20 minutes');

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
         expires_at = pg_catalog.now() + interval '15 minutes'
   where token_hash = v_hash
     and status = 'pending'
     and expires_at > pg_catalog.now();

  return found;
end;
$$;

comment on table private.jee_activity_oauth_handoffs is
  'Short-lived, single-use session handoff from the canonical JEE Tracker website to its Discord Activity iframe. Pending handoffs expire after 20 minutes; completed handoffs can be redeemed once within 15 minutes.';
