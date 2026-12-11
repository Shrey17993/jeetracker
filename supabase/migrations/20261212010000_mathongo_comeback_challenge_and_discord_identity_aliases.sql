-- MathonGo 20-Day Comeback Challenge and multi-account Discord Activity identities.
-- Keep student progress keyed to Supabase Auth; Discord IDs are only OAuth-verified aliases.

ALTER TABLE public.flow_room_schedule_items
  ADD COLUMN IF NOT EXISTS challenge_key text,
  ADD COLUMN IF NOT EXISTS challenge_day smallint,
  ADD COLUMN IF NOT EXISTS challenge_order smallint,
  ADD COLUMN IF NOT EXISTS challenge_day_type text,
  ADD COLUMN IF NOT EXISTS question_target integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS mock_number smallint;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'flow_room_schedule_items_challenge_day_check') THEN
    ALTER TABLE public.flow_room_schedule_items
      ADD CONSTRAINT flow_room_schedule_items_challenge_day_check
      CHECK (challenge_day IS NULL OR challenge_day BETWEEN 1 AND 20);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'flow_room_schedule_items_challenge_order_check') THEN
    ALTER TABLE public.flow_room_schedule_items
      ADD CONSTRAINT flow_room_schedule_items_challenge_order_check
      CHECK (challenge_order IS NULL OR challenge_order BETWEEN 1 AND 4);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'flow_room_schedule_items_challenge_type_check') THEN
    ALTER TABLE public.flow_room_schedule_items
      ADD CONSTRAINT flow_room_schedule_items_challenge_type_check
      CHECK (challenge_day_type IS NULL OR challenge_day_type IN ('practice', 'main_mock', 'extra_mock'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'flow_room_schedule_items_question_target_check') THEN
    ALTER TABLE public.flow_room_schedule_items
      ADD CONSTRAINT flow_room_schedule_items_question_target_check
      CHECK (question_target BETWEEN 0 AND 20000);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'flow_room_schedule_items_mock_number_check') THEN
    ALTER TABLE public.flow_room_schedule_items
      ADD CONSTRAINT flow_room_schedule_items_mock_number_check
      CHECK (mock_number IS NULL OR mock_number BETWEEN 1 AND 10);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS flow_room_comeback_challenge_task_unique
  ON public.flow_room_schedule_items (room_id, challenge_key, challenge_day, challenge_order)
  WHERE challenge_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.flow_room_daily_question_progress (
  room_id uuid NOT NULL REFERENCES public.rooms(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  study_date date NOT NULL,
  solved integer NOT NULL DEFAULT 0 CHECK (solved BETWEEN 0 AND 100000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room_id, user_id, study_date)
);

CREATE INDEX IF NOT EXISTS flow_room_daily_question_progress_date_idx
  ON public.flow_room_daily_question_progress (room_id, study_date, user_id);

ALTER TABLE public.flow_room_daily_question_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.flow_room_daily_question_progress FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.flow_room_daily_question_progress TO authenticated;

DROP POLICY IF EXISTS "Room members read daily question progress" ON public.flow_room_daily_question_progress;
CREATE POLICY "Room members read daily question progress"
  ON public.flow_room_daily_question_progress FOR SELECT TO authenticated
  USING (
    public.is_room_member(room_id, (SELECT auth.uid()))
    AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true'
  );

DROP POLICY IF EXISTS "Students insert their own daily question progress" ON public.flow_room_daily_question_progress;
CREATE POLICY "Students insert their own daily question progress"
  ON public.flow_room_daily_question_progress FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.is_room_member(room_id, (SELECT auth.uid()))
    AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true'
  );

DROP POLICY IF EXISTS "Students update their own daily question progress" ON public.flow_room_daily_question_progress;
CREATE POLICY "Students update their own daily question progress"
  ON public.flow_room_daily_question_progress FOR UPDATE TO authenticated
  USING (
    user_id = (SELECT auth.uid())
    AND public.is_room_member(room_id, (SELECT auth.uid()))
    AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true'
  )
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND public.is_room_member(room_id, (SELECT auth.uid()))
    AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true'
  );

-- Make each Discord OAuth identity map to one permanent JEE Tracker account.
-- Several Discord IDs may map to the same Supabase user, but one Discord ID
-- cannot be claimed by two different JEE Tracker users.
CREATE TABLE IF NOT EXISTS public.flow_room_discord_identities (
  discord_user_id text PRIMARY KEY CHECK (discord_user_id ~ '^[0-9]{16,22}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  verified_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS flow_room_discord_identities_user_idx
  ON public.flow_room_discord_identities (user_id, created_at);

ALTER TABLE public.flow_room_discord_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.flow_room_discord_identities FROM PUBLIC, anon, authenticated;

-- Preserve previously linked identities when upgrading from the one-ID schema.
INSERT INTO public.flow_room_discord_identities (discord_user_id, user_id)
SELECT DISTINCT discord_user_id, user_id
  FROM public.flow_room_discord_links
 WHERE discord_user_id IS NOT NULL
ON CONFLICT (discord_user_id) DO NOTHING;

-- Link the exact existing two-person room to the supplied 20-day schedule.
WITH days(day_no, study_date, day_type, mock_number, question_target) AS (
  VALUES
    (1,  DATE '2026-12-12', 'practice',  NULL::smallint, 150),
    (2,  DATE '2026-12-13', 'main_mock', 1::smallint,    50),
    (3,  DATE '2026-12-14', 'practice',  NULL::smallint, 150),
    (4,  DATE '2026-12-15', 'extra_mock',2::smallint,    50),
    (5,  DATE '2026-12-16', 'practice',  NULL::smallint, 150),
    (6,  DATE '2026-12-17', 'main_mock', 3::smallint,    50),
    (7,  DATE '2026-12-18', 'practice',  NULL::smallint, 150),
    (8,  DATE '2026-12-19', 'practice',  NULL::smallint, 150),
    (9,  DATE '2026-12-20', 'main_mock', 4::smallint,    50),
    (10, DATE '2026-12-21', 'practice',  NULL::smallint, 150),
    (11, DATE '2026-12-22', 'extra_mock',5::smallint,    50),
    (12, DATE '2026-12-23', 'practice',  NULL::smallint, 150),
    (13, DATE '2026-12-24', 'main_mock', 6::smallint,    50),
    (14, DATE '2026-12-25', 'practice',  NULL::smallint, 150),
    (15, DATE '2026-12-26', 'extra_mock',7::smallint,    50),
    (16, DATE '2026-12-27', 'main_mock', 8::smallint,    50),
    (17, DATE '2026-12-28', 'practice',  NULL::smallint, 150),
    (18, DATE '2026-12-29', 'extra_mock',9::smallint,    50),
    (19, DATE '2026-12-30', 'practice',  NULL::smallint, 150),
    (20, DATE '2026-12-31', 'main_mock',10::smallint,    50)
),
task_rows AS (
  SELECT d.*,
         t.task_order,
         t.task_title,
         t.task_kind,
         t.practice_target
    FROM days d
    CROSS JOIN LATERAL (
      VALUES
        (1, CASE WHEN d.day_type = 'practice'
                 THEN 'Solve 150 practice questions'
                 ELSE 'Full mock #' || d.mock_number END,
            CASE WHEN d.day_type = 'practice' THEN 'PYQs' ELSE 'Mock test' END,
            CASE WHEN d.day_type = 'practice' THEN 150 ELSE 0 END),
        (2, CASE WHEN d.day_type = 'practice'
                 THEN 'Revise formulas & previous mistakes'
                 ELSE 'Mock analysis' END,
            CASE WHEN d.day_type = 'practice' THEN 'Revision' ELSE 'Mock analysis' END,
            0),
        (3, 'Solve 50 separate practice questions', 'PYQs',
            CASE WHEN d.day_type = 'practice' THEN 0 ELSE 50 END),
        (4, 'Revise formulas & previous mistakes', 'Revision', 0)
    ) AS t(task_order, task_title, task_kind, practice_target)
   WHERE (d.day_type = 'practice' AND t.task_order <= 2)
      OR (d.day_type <> 'practice' AND t.task_order <= 4)
)
INSERT INTO public.flow_room_schedule_items (
  room_id, created_by, title, scheduled_date, subject, kind, priority, minutes,
  source_task_id, challenge_key, challenge_day, challenge_order,
  challenge_day_type, question_target, mock_number
)
SELECT
  r.id,
  r.owner_id,
  t.task_title,
  t.study_date,
  'JEE Main',
  t.task_kind,
  'normal',
  0,
  'mathongo-20-day-comeback-2026:day' || lpad(t.day_no::text, 2, '0') ||
    ':task' || lpad(t.task_order::text, 2, '0'),
  'mathongo-20-day-comeback-2026',
  t.day_no,
  t.task_order,
  t.day_type,
  t.practice_target,
  t.mock_number
FROM public.rooms r
CROSS JOIN task_rows t
WHERE r.id = 'fb42705e-31a1-4b8c-8463-8e8631fce8d3'::uuid
ON CONFLICT (room_id, challenge_key, challenge_day, challenge_order)
  WHERE challenge_key IS NOT NULL
DO NOTHING;

-- Upgrade the Activity RPCs: every Discord identity must be OAuth-verified,
-- then mapped to the JEE Tracker user that owns the one-time room pass.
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
  v_existing_user_id uuid;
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
     SET discord_user_id = coalesce(l.discord_user_id, p_discord_user_id),
         updated_at = pg_catalog.now()
   WHERE l.room_id = p_room_id
     AND l.token_hash = pg_catalog.encode(extensions.digest(p_activity_token, 'sha256'), 'hex')
     AND EXISTS (
       SELECT 1 FROM public.room_members AS rm
       WHERE rm.room_id = l.room_id AND rm.user_id = l.user_id
     )
  RETURNING l.user_id INTO v_user_id;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'This room pass is invalid, expired, or belongs to a user who left the room.';
  END IF;

  SELECT di.user_id INTO v_existing_user_id
    FROM public.flow_room_discord_identities AS di
   WHERE di.discord_user_id = p_discord_user_id;

  IF v_existing_user_id IS NOT NULL AND v_existing_user_id <> v_user_id THEN
    RAISE EXCEPTION 'This Discord account is already linked to another JEE Tracker student.';
  END IF;

  INSERT INTO public.flow_room_discord_identities (discord_user_id, user_id, verified_at)
  VALUES (p_discord_user_id, v_user_id, pg_catalog.now())
  ON CONFLICT (discord_user_id) DO NOTHING;

  SELECT di.user_id INTO v_existing_user_id
    FROM public.flow_room_discord_identities AS di
   WHERE di.discord_user_id = p_discord_user_id;

  IF v_existing_user_id IS DISTINCT FROM v_user_id THEN
    RAISE EXCEPTION 'Discord identity could not be linked to this JEE Tracker student.';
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

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'flow_room_daily_question_progress'
  ) THEN
    ALTER PUBLICATION supabase_realtime
      ADD TABLE public.flow_room_daily_question_progress;
  END IF;
END $$;
