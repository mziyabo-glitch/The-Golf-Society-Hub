-- Forward-only follow-up after 20261225165000.
-- Remaining live RLS, grant, and advisor items. Safe on fresh DBs that never
-- received the live-only leftover policies / society_members view / QA table.

-- ---------------------------------------------------------------------------
-- 1) Revoke leftover anon EXECUTE on create_society_founder_member
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.create_society_founder_member(uuid, text, text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.create_society_founder_member(uuid, text, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.create_society_founder_member(uuid, text, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.create_society_founder_member(uuid, text, text) TO authenticated, service_role;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) members SELECT/DELETE: drop created_by captain stand-in
--    Keep societies_insert_creator / societies_insert_self and
--    societies_select_creator / societies_select_self so onboarding can read
--    the new society before create_society_founder_member inserts the founder.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS members_select_own_or_captain ON public.members;
CREATE POLICY members_select_own_or_captain
  ON public.members
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR society_id IN (SELECT public.my_society_ids())
  );

-- Drop the leftover live DELETE policy instead of recreating it.
-- members_delete_captain already limits deletes to the current captain.
-- Recreating this policy with user_id = auth.uid() would restore member
-- self-delete on fresh DBs, which the app does not use (Leave Society only
-- clears the active society).
DROP POLICY IF EXISTS members_delete_own_or_captain ON public.members;

-- Leftover live events policies that still treat societies.created_by as ManCo.
-- Canonical replacements already exist on live:
--   events_select_in_society / events_select_host_or_guest
--   events_insert_captain_secretary_handicapper
--   events_update_captain_secretary_handicapper
--   events_delete_captain
DROP POLICY IF EXISTS events_select_society ON public.events;
DROP POLICY IF EXISTS events_insert_society ON public.events;
DROP POLICY IF EXISTS events_update_society ON public.events;
DROP POLICY IF EXISTS events_delete_society ON public.events;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'events'
      AND policyname = 'events_update_captain_treasurer_host_or_guest'
  ) THEN
    DROP POLICY events_update_captain_treasurer_host_or_guest ON public.events;
    CREATE POLICY events_update_captain_treasurer_host_or_guest
      ON public.events
      FOR UPDATE
      TO authenticated
      USING (
        public.is_captain_or_treasurer(society_id)
        OR (
          guest_society_id IS NOT NULL
          AND public.is_captain_or_treasurer(guest_society_id)
        )
      )
      WITH CHECK (
        public.is_captain_or_treasurer(society_id)
        OR (
          guest_society_id IS NOT NULL
          AND public.is_captain_or_treasurer(guest_society_id)
        )
      );
  END IF;
END $$;

-- Leftover live societies UPDATE/DELETE policies that still grant created_by.
DROP POLICY IF EXISTS societies_update_creator ON public.societies;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'societies'
      AND policyname = 'societies_update_captain_treasurer'
  ) THEN
    DROP POLICY societies_update_captain_treasurer ON public.societies;
    CREATE POLICY societies_update_captain_treasurer
      ON public.societies
      FOR UPDATE
      TO authenticated
      USING (public.is_captain_or_treasurer(id))
      WITH CHECK (public.is_captain_or_treasurer(id));
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'societies'
      AND policyname = 'societies_update_manco'
  ) THEN
    DROP POLICY societies_update_manco ON public.societies;
    CREATE POLICY societies_update_manco
      ON public.societies
      FOR UPDATE
      TO authenticated
      USING (public.can_manage_society_logo(id))
      WITH CHECK (public.can_manage_society_logo(id));
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'societies'
      AND policyname = 'societies_delete_creator'
  ) THEN
    DROP POLICY societies_delete_creator ON public.societies;
    CREATE POLICY societies_delete_creator
      ON public.societies
      FOR DELETE
      TO authenticated
      USING (public.has_role_in_society(id, ARRAY['captain']));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3) society_members security_invoker, without RLS recursion
--    Live members_select_policy queries society_members. Drop it first.
--    members_select_in_society already covers roster reads via my_society_ids().
--    Other live policies that read society_members sit on event_players /
--    tee_groups / tee_group_players, not on members, so they do not cycle.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS members_select_policy ON public.members;

DO $$
BEGIN
  IF to_regclass('public.society_members') IS NOT NULL THEN
    EXECUTE 'ALTER VIEW public.society_members SET (security_invoker = true)';
    EXECUTE 'REVOKE ALL ON TABLE public.society_members FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON TABLE public.society_members FROM anon';
    EXECUTE 'GRANT SELECT ON TABLE public.society_members TO authenticated, service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Lock down qa_phase1_fixtures (do not drop the table or delete rows)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.qa_phase1_fixtures') IS NOT NULL THEN
    EXECUTE 'ALTER TABLE public.qa_phase1_fixtures ENABLE ROW LEVEL SECURITY';
    EXECUTE 'REVOKE ALL ON TABLE public.qa_phase1_fixtures FROM PUBLIC';
    EXECUTE 'REVOKE ALL ON TABLE public.qa_phase1_fixtures FROM anon, authenticated';
    EXECUTE 'GRANT ALL ON TABLE public.qa_phase1_fixtures TO service_role';
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5) increment_society_seats: service_role webhook path + pinned search_path
--    Inside SECURITY DEFINER, current_user is the owner (postgres), so detect
--    service_role from JWT claims. Keep the captain check for any other caller.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.increment_society_seats(
  p_society_id uuid,
  p_delta integer
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text;
  v_jwt_role text;
BEGIN
  IF p_delta < 1 OR p_delta > 100 THEN
    RAISE EXCEPTION 'Delta must be between 1 and 100';
  END IF;

  v_jwt_role := COALESCE(
    NULLIF(auth.jwt() ->> 'role', ''),
    NULLIF(current_setting('request.jwt.claim.role', true), ''),
    NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role',
    ''
  );

  IF v_jwt_role IS DISTINCT FROM 'service_role' THEN
    SELECT role INTO v_caller_role
      FROM public.members
     WHERE society_id = p_society_id
       AND user_id = auth.uid()
     LIMIT 1;

    IF v_caller_role IS NULL OR LOWER(v_caller_role) <> 'captain' THEN
      RAISE EXCEPTION 'Only the Captain can purchase licences.';
    END IF;
  END IF;

  UPDATE public.societies
     SET seats_total = seats_total + p_delta
   WHERE id = p_society_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Society not found.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.increment_society_seats(uuid, integer) TO service_role;

COMMENT ON FUNCTION public.increment_society_seats(uuid, integer) IS
  'Increments seats_total. Callable only by service_role after a verified payment webhook.';

-- ---------------------------------------------------------------------------
-- 6) Pin search_path on remaining user-defined mutable public functions
--    generate_join_code calls extensions.gen_random_bytes, so it keeps
--    public, extensions. Other listed bodies only need public (auth.* is
--    schema-qualified; PostGIS is unused by these functions).
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  fn text;
  search_path_sql text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.can_access_free_play_round(uuid)',
    'public.can_manage_oom_champions(uuid)',
    'public.can_manage_society_logo(uuid)',
    'public.check_hole_numbers(integer[])',
    'public.confirm_event_members(uuid, uuid[])',
    'public.create_licence_request(uuid)',
    'public.estimate_travel_minutes(text, text)',
    'public.event_prize_pools_block_finalised_mutation()',
    'public.generate_short_code()',
    'public.generate_sinbook_join_code()',
    'public.increment_society_seats(uuid, integer)',
    'public.invite_normalize_email(text)',
    'public.is_society_member(uuid)',
    'public.resolve_licence_request(uuid, text)',
    'public.set_created_by()',
    'public.set_handicap_audit_fields()',
    'public.set_oom_champions_updated_at()',
    'public.set_sinbook_join_code()',
    'public.set_updated_at()',
    'public.sync_event_is_oom()',
    'public.sync_society_seats_used()'
  ]
  LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('ALTER FUNCTION %s SET search_path = public', fn);
    END IF;
  END LOOP;

  IF to_regprocedure('public.generate_join_code(integer)') IS NOT NULL THEN
    search_path_sql := 'public, extensions';
    EXECUTE format(
      'ALTER FUNCTION public.generate_join_code(integer) SET search_path = %s',
      search_path_sql
    );
  END IF;
END $$;
