CREATE OR REPLACE FUNCTION public.flow_room_postpone_comeback_challenge(p_room_id uuid)
RETURNS date
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_start_date date;
  v_task_count integer;
BEGIN
  IF v_user_id IS NULL
     OR coalesce(auth.jwt()->>'is_anonymous', 'false') = 'true' THEN
    RAISE EXCEPTION 'Sign in with your personal account to postpone the challenge.';
  END IF;

  IF p_room_id IS NULL OR NOT EXISTS (
    SELECT 1
      FROM public.room_members AS rm
     WHERE rm.room_id = p_room_id
       AND rm.user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'You must be a member of this study room to postpone its challenge.';
  END IF;

  SELECT min(i.scheduled_date), count(*)::integer
    INTO v_start_date, v_task_count
    FROM public.flow_room_schedule_items AS i
   WHERE i.room_id = p_room_id
     AND i.challenge_key = 'mathongo-20-day-comeback-2026';

  IF v_start_date IS NULL OR v_task_count <> 60 THEN
    RAISE EXCEPTION 'The complete 20-day challenge could not be found. Refresh the checklist and try again.';
  END IF;

  UPDATE public.flow_room_schedule_items AS i
     SET scheduled_date = i.scheduled_date + 1
   WHERE i.room_id = p_room_id
     AND i.challenge_key = 'mathongo-20-day-comeback-2026';

  RETURN v_start_date + 1;
END;
$function$;

REVOKE ALL ON FUNCTION public.flow_room_postpone_comeback_challenge(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.flow_room_postpone_comeback_challenge(uuid) TO authenticated;
