-- Harden Discord Activity RPCs: active membership is required at every call.
-- Keep execution available to the anonymous Activity client only; the random room
-- pass plus Discord identity is the bearer authorization for this bridge.

CREATE OR REPLACE FUNCTION public.flow_room_activity_claim(
  p_room_id uuid,
  p_activity_token text,
  p_discord_user_id text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions'
AS $function$
DECLARE
  v_user_id uuid;
  v_name text;
BEGIN
  IF p_room_id IS NULL
     OR coalesce(length(p_activity_token), 0) < 40
     OR coalesce(length(p_activity_token), 0) > 100
     OR p_discord_user_id IS NULL
     OR p_discord_user_id !~ '^[0-9]{16,22}$' THEN
    RAISE EXCEPTION 'Invalid room pass or Discord identity.';
  END IF;

  UPDATE public.flow_room_discord_links AS l
     SET discord_user_id = p_discord_user_id,
         updated_at = pg_catalog.now()
   WHERE l.room_id = p_room_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND (l.discord_user_id IS NULL OR l.discord_user_id = p_discord_user_id)
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     )
  RETURNING l.user_id INTO v_user_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'This room pass is invalid, expired, already linked, or belongs to another Discord account.';
  END IF;

  SELECT coalesce(p.display_name, 'Student')
    INTO v_name
    FROM public.profiles AS p
   WHERE p.id = v_user_id;

  RETURN pg_catalog.jsonb_build_object(
    'user_id', v_user_id,
    'display_name', coalesce(v_name, 'Student')
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.flow_room_activity_snapshot(
  p_room_id uuid,
  p_activity_token text,
  p_discord_user_id text,
  p_study_date date
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions'
AS $function$
DECLARE
  v_user_id uuid;
  v_room_name text;
  v_members jsonb;
  v_items jsonb;
  v_progress jsonb;
  v_pyqs jsonb;
BEGIN
  SELECT l.user_id INTO v_user_id
    FROM public.flow_room_discord_links AS l
   WHERE l.room_id = p_room_id
     AND l.discord_user_id = p_discord_user_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     );

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Discord account is not linked to an active room member. Generate a new room pass in JEE Tracker.';
  END IF;
  IF p_study_date IS NULL THEN
    RAISE EXCEPTION 'A study date is required.';
  END IF;

  SELECT r.name INTO v_room_name FROM public.rooms AS r WHERE r.id = p_room_id;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'user_id', rm.user_id,
    'display_name', coalesce(p.display_name, 'Student'),
    'avatar_url', p.avatar_url
  ) ORDER BY rm.joined_at), '[]'::jsonb)
    INTO v_members
    FROM public.room_members AS rm
    LEFT JOIN public.profiles AS p ON p.id = rm.user_id
   WHERE rm.room_id = p_room_id;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'id', i.id,
    'room_id', i.room_id,
    'created_by', i.created_by,
    'title', i.title,
    'scheduled_date', i.scheduled_date,
    'subject', i.subject,
    'kind', i.kind,
    'priority', i.priority,
    'minutes', i.minutes
  ) ORDER BY i.created_at), '[]'::jsonb)
    INTO v_items
    FROM public.flow_room_schedule_items AS i
   WHERE i.room_id = p_room_id AND i.scheduled_date = p_study_date;

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'item_id', pr.item_id,
    'user_id', pr.user_id,
    'done', pr.done,
    'completed_at', pr.completed_at
  )), '[]'::jsonb)
    INTO v_progress
    FROM public.flow_room_schedule_progress AS pr
   WHERE pr.room_id = p_room_id
     AND pr.item_id IN (
       SELECT i.id FROM public.flow_room_schedule_items AS i
       WHERE i.room_id = p_room_id AND i.scheduled_date = p_study_date
     );

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'user_id', q.user_id,
    'study_date', q.study_date,
    'subject', q.subject,
    'target', q.target,
    'solved', q.solved
  )), '[]'::jsonb)
    INTO v_pyqs
    FROM public.flow_room_daily_pyqs AS q
   WHERE q.room_id = p_room_id AND q.study_date = p_study_date;

  RETURN pg_catalog.jsonb_build_object(
    'room_id', p_room_id,
    'room_name', v_room_name,
    'user_id', v_user_id,
    'study_date', p_study_date,
    'members', v_members,
    'items', v_items,
    'progress', v_progress,
    'pyqs', v_pyqs
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.flow_room_activity_toggle(
  p_room_id uuid,
  p_activity_token text,
  p_discord_user_id text,
  p_item_id uuid,
  p_done boolean
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions'
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT l.user_id INTO v_user_id
    FROM public.flow_room_discord_links AS l
   WHERE l.room_id = p_room_id
     AND l.discord_user_id = p_discord_user_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     );

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid room activity link.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.flow_room_schedule_items AS i
    WHERE i.id = p_item_id AND i.room_id = p_room_id
  ) THEN
    RAISE EXCEPTION 'This checklist item is not part of the room.';
  END IF;

  INSERT INTO public.flow_room_schedule_progress
    (room_id, item_id, user_id, done, completed_at, updated_at)
  VALUES
    (p_room_id, p_item_id, v_user_id, coalesce(p_done, false),
     CASE WHEN p_done THEN pg_catalog.now() ELSE NULL END, pg_catalog.now())
  ON CONFLICT (item_id, user_id) DO UPDATE
    SET done = EXCLUDED.done,
        completed_at = EXCLUDED.completed_at,
        updated_at = pg_catalog.now();

  RETURN pg_catalog.jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.flow_room_activity_save_pyq(
  p_room_id uuid,
  p_activity_token text,
  p_discord_user_id text,
  p_study_date date,
  p_subject text,
  p_target integer,
  p_solved integer
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'extensions'
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  SELECT l.user_id INTO v_user_id
    FROM public.flow_room_discord_links AS l
   WHERE l.room_id = p_room_id
     AND l.discord_user_id = p_discord_user_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     );

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid room activity link.';
  END IF;

  IF p_subject IS NULL OR p_subject NOT IN ('Physics', 'Chemistry', 'Maths')
     OR p_study_date IS NULL
     OR p_target IS NULL OR p_target < 0 OR p_target > 20000
     OR p_solved IS NULL OR p_solved < 0 OR p_solved > 100000 THEN
    RAISE EXCEPTION 'Invalid daily PYQ values.';
  END IF;

  INSERT INTO public.flow_room_daily_pyqs
    (room_id, user_id, study_date, subject, target, solved, updated_at)
  VALUES
    (p_room_id, v_user_id, p_study_date, p_subject, p_target, p_solved, pg_catalog.now())
  ON CONFLICT (room_id, user_id, study_date, subject) DO UPDATE
    SET target = EXCLUDED.target,
        solved = EXCLUDED.solved,
        updated_at = pg_catalog.now();

  RETURN pg_catalog.jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.flow_room_activity_claim(uuid,text,text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.flow_room_activity_snapshot(uuid,text,text,date) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.flow_room_activity_toggle(uuid,text,text,uuid,boolean) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.flow_room_activity_save_pyq(uuid,text,text,date,text,integer,integer) FROM PUBLIC, authenticated;

GRANT EXECUTE ON FUNCTION public.flow_room_activity_claim(uuid,text,text) TO anon;
GRANT EXECUTE ON FUNCTION public.flow_room_activity_snapshot(uuid,text,text,date) TO anon;
GRANT EXECUTE ON FUNCTION public.flow_room_activity_toggle(uuid,text,text,uuid,boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.flow_room_activity_save_pyq(uuid,text,text,date,text,integer,integer) TO anon;
