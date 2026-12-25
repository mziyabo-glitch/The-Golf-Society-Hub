-- Forward-only hardening for members authorization.
-- Do not edit earlier applied migrations.
--
-- 1) Drop open members INSERT; founder membership is created via RPC.
-- 2) BEFORE UPDATE trigger locks privileged member columns for non-ManCo callers.
-- 3) join_society / claim_captain_added_member match placeholders by email only.
-- 4) add_member_as_captain validates role allowlist.

-- ---------------------------------------------------------------------------
-- INSERT: no client self-insert into arbitrary societies
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS members_insert_self ON public.members;
DROP POLICY IF EXISTS members_insert_authenticated ON public.members;

CREATE OR REPLACE FUNCTION public.create_society_founder_member(
  p_society_id uuid,
  p_name text,
  p_email text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_created_by uuid;
  v_member_id uuid;
  v_name text := TRIM(COALESCE(p_name, ''));
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated. Please sign in first.';
  END IF;
  IF p_society_id IS NULL THEN
    RAISE EXCEPTION 'Society ID is required.';
  END IF;
  IF v_name = '' THEN
    RAISE EXCEPTION 'Member name is required.';
  END IF;

  SELECT s.created_by INTO v_created_by
  FROM public.societies s
  WHERE s.id = p_society_id;

  IF v_created_by IS NULL THEN
    RAISE EXCEPTION 'Society not found.';
  END IF;
  IF v_created_by <> v_uid THEN
    RAISE EXCEPTION 'Only the society creator can create the founder membership.';
  END IF;

  SELECT m.id INTO v_member_id
  FROM public.members m
  WHERE m.society_id = p_society_id
    AND m.user_id = v_uid
  LIMIT 1;

  IF v_member_id IS NOT NULL THEN
    RETURN v_member_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.members m WHERE m.society_id = p_society_id
  ) THEN
    RAISE EXCEPTION 'Founder membership can only be created for a new society.';
  END IF;

  INSERT INTO public.members (
    society_id,
    user_id,
    name,
    email,
    role,
    paid,
    amount_paid_pence,
    has_seat
  ) VALUES (
    p_society_id,
    v_uid,
    v_name,
    public.verified_auth_email(),
    'captain',
    false,
    0,
    false
  )
  RETURNING id INTO v_member_id;

  RETURN v_member_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_society_founder_member(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_society_founder_member(uuid, text, text) TO authenticated;

COMMENT ON FUNCTION public.create_society_founder_member(uuid, text, text) IS
  'Creates the founding captain membership for a society the caller created. Replaces open members INSERT.';

-- ---------------------------------------------------------------------------
-- UPDATE policies: keep row access, add WITH CHECK so user_id cannot be reassigned
-- Privileged columns are enforced by the trigger below (RLS cannot do column checks).
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS members_update_in_society ON public.members;
CREATE POLICY members_update_in_society
  ON public.members
  FOR UPDATE
  TO authenticated
  USING (
    society_id IN (SELECT public.my_society_ids())
    AND (
      user_id = auth.uid()
      OR public.has_role_in_society(society_id, ARRAY['captain', 'handicapper'])
    )
  )
  WITH CHECK (
    society_id IN (SELECT public.my_society_ids())
    AND (
      user_id = auth.uid()
      OR public.has_role_in_society(society_id, ARRAY['captain', 'handicapper'])
    )
  );

DROP POLICY IF EXISTS members_update_own_or_captain ON public.members;
CREATE POLICY members_update_own_or_captain
  ON public.members
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    OR society_id IN (
      SELECT id FROM public.societies WHERE created_by = auth.uid()
    )
    OR public.is_captain_or_treasurer(society_id)
  )
  WITH CHECK (
    user_id = auth.uid()
    OR society_id IN (
      SELECT id FROM public.societies WHERE created_by = auth.uid()
    )
    OR public.is_captain_or_treasurer(society_id)
  );

CREATE OR REPLACE FUNCTION public.members_protect_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_captain boolean := false;
  v_is_treasurer boolean := false;
  v_is_handicapper boolean := false;
BEGIN
  -- SECURITY DEFINER RPCs and service role run as the table owner / elevated role.
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF NEW.society_id IS DISTINCT FROM OLD.society_id THEN
    RAISE EXCEPTION 'society_id cannot be changed';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_captain := public.has_role_in_society(OLD.society_id, ARRAY['captain'])
      OR EXISTS (
        SELECT 1 FROM public.societies s
        WHERE s.id = OLD.society_id AND s.created_by = v_uid
      );
    v_is_treasurer := public.has_role_in_society(OLD.society_id, ARRAY['treasurer']);
    v_is_handicapper := public.has_role_in_society(OLD.society_id, ARRAY['handicapper']);
  END IF;

  IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'user_id cannot be changed directly';
  END IF;

  IF NEW.role IS DISTINCT FROM OLD.role AND NOT v_is_captain THEN
    RAISE EXCEPTION 'Only the Captain can change roles';
  END IF;

  IF (NEW.has_seat IS DISTINCT FROM OLD.has_seat) AND NOT (v_is_captain OR v_is_treasurer) THEN
    RAISE EXCEPTION 'Only Captain or Treasurer can change seat assignment';
  END IF;

  IF (
    NEW.paid IS DISTINCT FROM OLD.paid
    OR NEW.paid_at IS DISTINCT FROM OLD.paid_at
    OR NEW.amount_paid_pence IS DISTINCT FROM OLD.amount_paid_pence
  ) AND NOT (v_is_captain OR v_is_treasurer) THEN
    RAISE EXCEPTION 'Only Captain or Treasurer can change membership fee status';
  END IF;

  IF NEW.handicap_lock IS DISTINCT FROM OLD.handicap_lock AND NOT (v_is_captain OR v_is_handicapper) THEN
    RAISE EXCEPTION 'Only Captain or Handicapper can change the handicap lock';
  END IF;

  IF NEW.handicap_index IS DISTINCT FROM OLD.handicap_index THEN
    IF v_is_captain OR v_is_handicapper THEN
      NULL;
    ELSIF OLD.user_id = v_uid AND COALESCE(OLD.handicap_lock, false) = false THEN
      NULL;
    ELSE
      RAISE EXCEPTION 'Handicap can only be changed by Captain/Handicapper, or by the member when unlocked';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_members_protect_privileged_columns ON public.members;
CREATE TRIGGER trg_members_protect_privileged_columns
  BEFORE UPDATE ON public.members
  FOR EACH ROW
  EXECUTE FUNCTION public.members_protect_privileged_columns();

-- ---------------------------------------------------------------------------
-- Verified auth email for placeholder claims. Caller-supplied p_email is not identity.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verified_auth_email()
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT NULLIF(LOWER(TRIM(u.email)), '')
  FROM auth.users u
  WHERE u.id = auth.uid()
    AND u.email_confirmed_at IS NOT NULL
$$;

REVOKE ALL ON FUNCTION public.verified_auth_email() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.verified_auth_email() FROM anon;
REVOKE ALL ON FUNCTION public.verified_auth_email() FROM authenticated;

-- ---------------------------------------------------------------------------
-- join_society: email match only; never claim by display name
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_society(
  p_join_code text,
  p_name text,
  p_email text DEFAULT NULL,
  p_handicap_index numeric DEFAULT NULL,
  p_emergency_contact text DEFAULT NULL
)
RETURNS SETOF public.members
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_society_id uuid;
  v_member_id uuid;
  v_claim_role text;
  v_name text;
  v_hi numeric;
  v_email_norm text;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated. Please sign in first.';
  END IF;

  p_join_code := UPPER(TRIM(COALESCE(p_join_code, '')));
  v_name := TRIM(COALESCE(p_name, ''));
  v_hi := p_handicap_index;
  -- Ignore caller-supplied p_email for identity matching.
  v_email_norm := public.verified_auth_email();

  IF v_hi IS NOT NULL AND (v_hi < -10 OR v_hi > 54) THEN
    RAISE EXCEPTION 'Handicap index must be between -10 and 54.';
  END IF;

  IF p_join_code = '' THEN
    RAISE EXCEPTION 'Join code is required.';
  END IF;

  IF v_name = '' THEN
    RAISE EXCEPTION 'Name is required.';
  END IF;

  SELECT s.id
    INTO v_society_id
  FROM public.societies s
  WHERE s.join_code = p_join_code
  LIMIT 1;

  IF v_society_id IS NULL THEN
    RAISE EXCEPTION 'Join code not found.';
  END IF;

  SELECT m.id
    INTO v_member_id
  FROM public.members m
  WHERE m.society_id = v_society_id
    AND m.user_id = v_user_id
  LIMIT 1;

  IF v_member_id IS NOT NULL THEN
    UPDATE public.members m
    SET has_seat = TRUE,
        email = COALESCE(v_email_norm, m.email),
        handicap_index = COALESCE(v_hi, m.handicap_index),
        emergency_contact = COALESCE(NULLIF(TRIM(p_emergency_contact), ''), m.emergency_contact)
    WHERE m.id = v_member_id;
  END IF;

  -- Claim placeholder only when it matches the caller's verified auth email.
  IF v_member_id IS NULL AND v_email_norm IS NOT NULL THEN
    SELECT m2.id, m2.role
      INTO v_member_id, v_claim_role
    FROM public.members m2
    WHERE m2.society_id = v_society_id
      AND m2.user_id IS NULL
      AND m2.email IS NOT NULL
      AND TRIM(m2.email) <> ''
      AND LOWER(TRIM(m2.email)) = v_email_norm
    ORDER BY m2.created_at ASC
    LIMIT 1;

    IF v_member_id IS NOT NULL THEN
      UPDATE public.members m
      SET user_id = v_user_id,
          name = v_name,
          email = v_email_norm,
          has_seat = TRUE,
          handicap_index = COALESCE(v_hi, m.handicap_index),
          emergency_contact = COALESCE(NULLIF(TRIM(p_emergency_contact), ''), m.emergency_contact)
      WHERE m.id = v_member_id
        AND m.user_id IS NULL;
    END IF;
  END IF;

  IF v_member_id IS NULL THEN
    INSERT INTO public.members (
      society_id,
      user_id,
      name,
      email,
      role,
      has_seat,
      paid,
      amount_paid_pence,
      handicap_index,
      emergency_contact
    )
    VALUES (
      v_society_id,
      v_user_id,
      v_name,
      v_email_norm,
      'member',
      TRUE,
      false,
      0,
      v_hi,
      NULLIF(TRIM(COALESCE(p_emergency_contact, '')), '')
    )
    RETURNING id INTO v_member_id;
  END IF;

  INSERT INTO public.profiles (id, active_society_id, active_member_id)
  VALUES (v_user_id, v_society_id, v_member_id)
  ON CONFLICT (id) DO UPDATE
    SET active_society_id = EXCLUDED.active_society_id,
        active_member_id = EXCLUDED.active_member_id;

  RETURN QUERY
  SELECT m.*
  FROM public.members m
  WHERE m.id = v_member_id;
END;
$$;

COMMENT ON FUNCTION public.join_society(text, text, text, numeric, text) IS
  'Join by join code. Claims an unlinked member placeholder only when it matches the caller verified auth email.';

-- ---------------------------------------------------------------------------
-- claim_captain_added_member: email match only
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_captain_added_member(
  p_society_id uuid,
  p_name text,
  p_email text DEFAULT NULL
)
RETURNS TABLE (
  id uuid,
  name text,
  role text,
  society_id uuid,
  user_id uuid,
  email text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid;
  v_member_id uuid;
  v_claim_role text;
  v_email_norm text;
BEGIN
  v_caller_id := auth.uid();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated. Please sign in first.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.members m
    WHERE m.society_id = p_society_id
      AND m.user_id = v_caller_id
  ) THEN
    RAISE EXCEPTION 'already_linked: You already have a membership in this society.';
  END IF;

  -- p_email is ignored. Claim requires the signed-in verified email.
  v_email_norm := public.verified_auth_email();
  IF v_email_norm IS NULL THEN
    RAISE EXCEPTION 'no_match: A verified account email is required to claim a placeholder membership.';
  END IF;

  SELECT m2.id, m2.role
    INTO v_member_id, v_claim_role
  FROM public.members m2
  WHERE m2.society_id = p_society_id
    AND m2.user_id IS NULL
    AND m2.email IS NOT NULL
    AND TRIM(m2.email) <> ''
    AND LOWER(TRIM(m2.email)) = v_email_norm
  ORDER BY m2.created_at ASC
  LIMIT 1;

  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'no_match: No matching unlinked member found.';
  END IF;

  UPDATE public.members m
  SET user_id = v_caller_id
  WHERE m.id = v_member_id
    AND m.user_id IS NULL
  RETURNING m.id INTO v_member_id;

  IF v_member_id IS NULL THEN
    RAISE EXCEPTION 'no_match: No matching unlinked member found.';
  END IF;

  RETURN QUERY
  SELECT
    m.id,
    m.name,
    m.role,
    m.society_id,
    m.user_id,
    m.email,
    m.created_at
  FROM public.members m
  WHERE m.id = v_member_id;
END;
$$;

COMMENT ON FUNCTION public.claim_captain_added_member(uuid, text, text) IS
  'Links auth user to an unlinked placeholder only when the placeholder email matches the caller verified auth email.';

-- ---------------------------------------------------------------------------
-- add_member_as_captain: role allowlist; officers only by captain
-- Live production returns TABLE(id, name, role, society_id). CREATE OR REPLACE
-- cannot change that return type, so drop the old function first.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.add_member_as_captain(uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.add_member_as_captain(
  p_society_id uuid,
  p_name text,
  p_email text DEFAULT NULL,
  p_role text DEFAULT 'member'
)
RETURNS TABLE (
  id uuid,
  name text,
  role text,
  society_id uuid,
  email text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id uuid;
  v_new_id uuid;
  v_role text := LOWER(TRIM(COALESCE(p_role, 'member')));
  v_is_captain boolean := false;
BEGIN
  v_caller_id := auth.uid();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated. Please sign in first.';
  END IF;

  IF NOT public.has_role_in_society(
    p_society_id,
    ARRAY['captain', 'secretary', 'handicapper', 'treasurer']
  ) THEN
    RAISE EXCEPTION 'Permission denied. Only ManCo (captain, secretary, handicapper, treasurer) can add members to the society.';
  END IF;

  IF p_name IS NULL OR TRIM(p_name) = '' THEN
    RAISE EXCEPTION 'Member name is required.';
  END IF;

  IF p_society_id IS NULL THEN
    RAISE EXCEPTION 'Society ID is required.';
  END IF;

  IF v_role NOT IN ('member', 'captain', 'treasurer', 'secretary', 'handicapper') THEN
    RAISE EXCEPTION 'Invalid role.';
  END IF;

  v_is_captain := public.has_role_in_society(p_society_id, ARRAY['captain']);
  IF v_role <> 'member' AND NOT v_is_captain THEN
    RAISE EXCEPTION 'Only the Captain can add members with officer roles.';
  END IF;

  INSERT INTO public.members (
    society_id,
    user_id,
    name,
    email,
    role,
    paid,
    amount_paid_pence
  ) VALUES (
    p_society_id,
    NULL,
    TRIM(p_name),
    NULLIF(TRIM(COALESCE(p_email, '')), ''),
    v_role,
    false,
    0
  )
  RETURNING members.id INTO v_new_id;

  RETURN QUERY
  SELECT
    m.id,
    m.name,
    m.role,
    m.society_id,
    m.email,
    m.created_at
  FROM public.members m
  WHERE m.id = v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.add_member_as_captain(uuid, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.add_member_as_captain(uuid, text, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.add_member_as_captain(uuid, text, text, text) TO authenticated, service_role;

-- Join and placeholder claim are signed-in flows. Keep authenticated/service_role only.
REVOKE ALL ON FUNCTION public.join_society(text, text, text, numeric, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.join_society(text, text, text, numeric, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.join_society(text, text, text, numeric, text) TO authenticated, service_role;

DO $$
BEGIN
  IF to_regprocedure('public.join_society(text, text, text)') IS NOT NULL THEN
    REVOKE ALL ON FUNCTION public.join_society(text, text, text) FROM PUBLIC;
    REVOKE ALL ON FUNCTION public.join_society(text, text, text) FROM anon;
    GRANT EXECUTE ON FUNCTION public.join_society(text, text, text) TO authenticated, service_role;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.claim_captain_added_member(uuid, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_captain_added_member(uuid, text, text) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_captain_added_member(uuid, text, text) TO authenticated, service_role;
