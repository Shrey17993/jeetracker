
-- Keep the new shared-study tables limited to full Supabase Auth accounts.
-- Anonymous Auth users also assume the authenticated Postgres role, so check
-- auth.jwt()->>'is_anonymous' explicitly on each exposed-table policy.

ALTER POLICY "Room members read scheduled checklist items"
ON public.flow_room_schedule_items
USING (public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Room members add scheduled checklist items"
ON public.flow_room_schedule_items
WITH CHECK (created_by = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Creators update their scheduled checklist items"
ON public.flow_room_schedule_items
USING (created_by = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true')
WITH CHECK (created_by = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Creators delete their scheduled checklist items"
ON public.flow_room_schedule_items
USING (created_by = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Room members read each other's checklist progress"
ON public.flow_room_schedule_progress
USING (public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students create their own checklist progress"
ON public.flow_room_schedule_progress
WITH CHECK (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students update their own checklist progress"
ON public.flow_room_schedule_progress
USING (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true')
WITH CHECK (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students delete their own checklist progress"
ON public.flow_room_schedule_progress
USING (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Room members read each other's daily PYQ progress"
ON public.flow_room_daily_pyqs
USING (public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students create their own daily PYQ progress"
ON public.flow_room_daily_pyqs
WITH CHECK (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students update their own daily PYQ progress"
ON public.flow_room_daily_pyqs
USING (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true')
WITH CHECK (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students delete their own daily PYQ progress"
ON public.flow_room_daily_pyqs
USING (user_id = (SELECT auth.uid())
  AND public.is_room_member(room_id, (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students manage their own room activity link"
ON public.flow_room_discord_links
USING (user_id = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM public.room_members AS rm
    WHERE rm.room_id = flow_room_discord_links.room_id
      AND rm.user_id = (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students create their own room activity link"
ON public.flow_room_discord_links
WITH CHECK (user_id = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM public.room_members AS rm
    WHERE rm.room_id = flow_room_discord_links.room_id
      AND rm.user_id = (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students update their own room activity link"
ON public.flow_room_discord_links
USING (user_id = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM public.room_members AS rm
    WHERE rm.room_id = flow_room_discord_links.room_id
      AND rm.user_id = (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true')
WITH CHECK (user_id = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM public.room_members AS rm
    WHERE rm.room_id = flow_room_discord_links.room_id
      AND rm.user_id = (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');

ALTER POLICY "Students delete their own room activity link"
ON public.flow_room_discord_links
USING (user_id = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM public.room_members AS rm
    WHERE rm.room_id = flow_room_discord_links.room_id
      AND rm.user_id = (SELECT auth.uid()))
  AND (SELECT COALESCE(auth.jwt()->>'is_anonymous', 'false')) <> 'true');
