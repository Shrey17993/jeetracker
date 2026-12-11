-- Surface the shared 150/50 daily challenge question counter inside Discord Activity.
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
  v_questions jsonb;
BEGIN
  SELECT l.user_id INTO v_user_id
    FROM public.flow_room_discord_links AS l
   WHERE l.room_id = p_room_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     )
     AND EXISTS (
       SELECT 1 FROM public.flow_room_discord_identities AS di
       WHERE di.discord_user_id = p_discord_user_id AND di.user_id = l.user_id
     );

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Discord account is not linked to an active room member. Generate a room pass in JEE Tracker and link this Discord account.';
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
    'minutes', i.minutes,
    'challenge_key', i.challenge_key,
    'challenge_day', i.challenge_day,
    'challenge_order', i.challenge_order,
    'challenge_day_type', i.challenge_day_type,
    'question_target', i.question_target,
    'mock_number', i.mock_number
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

  SELECT coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
    'user_id', q.user_id,
    'study_date', q.study_date,
    'solved', q.solved
  )), '[]'::jsonb)
    INTO v_questions
    FROM public.flow_room_daily_question_progress AS q
   WHERE q.room_id = p_room_id AND q.study_date = p_study_date;

  RETURN pg_catalog.jsonb_build_object(
    'room_id', p_room_id,
    'room_name', v_room_name,
    'user_id', v_user_id,
    'study_date', p_study_date,
    'members', v_members,
    'items', v_items,
    'progress', v_progress,
    'pyqs', v_pyqs,
    'question_progress', v_questions
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.flow_room_activity_save_questions(
  p_room_id uuid,
  p_activity_token text,
  p_discord_user_id text,
  p_study_date date,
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
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     )
     AND EXISTS (
       SELECT 1 FROM public.flow_room_discord_identities AS di
       WHERE di.discord_user_id = p_discord_user_id AND di.user_id = l.user_id
     );

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Invalid room Activity link.';
  END IF;
  IF p_study_date IS NULL OR p_solved IS NULL OR p_solved < 0 OR p_solved > 100000 THEN
    RAISE EXCEPTION 'Invalid daily practice-question total.';
  END IF;

  INSERT INTO public.flow_room_daily_question_progress
    (room_id, user_id, study_date, solved, updated_at)
  VALUES
    (p_room_id, v_user_id, p_study_date, p_solved, pg_catalog.now())
  ON CONFLICT (room_id, user_id, study_date) DO UPDATE
    SET solved = EXCLUDED.solved,
        updated_at = pg_catalog.now();

  RETURN pg_catalog.jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.flow_room_activity_snapshot(uuid,text,text,date) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.flow_room_activity_save_questions(uuid,text,text,date,integer) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.flow_room_activity_snapshot(uuid,text,text,date) TO anon;
GRANT EXECUTE ON FUNCTION public.flow_room_activity_save_questions(uuid,text,text,date,integer) TO anon;
