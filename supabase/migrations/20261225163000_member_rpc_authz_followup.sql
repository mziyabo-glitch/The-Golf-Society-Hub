-- Forward-only follow-up for member RPC authorization.
-- 1) Placeholder claims use the signed-in user's verified auth email, not caller-supplied p_email.
-- 2) Founder captain insert is allowed only for an empty society, so a removed creator cannot reclaim captain.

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
    COALESCE(public.verified_auth_email(), NULLIF(TRIM(COALESCE(p_email, '')), '')),
    'captain',
    false,
    0,
    false
  )
  RETURNING id INTO v_member_id;

  RETURN v_member_id;
END;
$$;

COMMENT ON FUNCTION public.create_society_founder_member(uuid, text, text) IS
  'Creates the founding captain only when the society has no members yet. Removed creators cannot reclaim captain.';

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

    IF v_member_id IS NOT NULL AND LOWER(COALESCE(v_claim_role, 'member')) IN ('captain', 'treasurer', 'secretary', 'handicapper') THEN
      RAISE EXCEPTION 'Officer placeholders cannot be self-claimed.';
    END IF;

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
  'Join by join code. Claims an unlinked placeholder only when it matches the caller verified auth email.';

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

  IF LOWER(COALESCE(v_claim_role, 'member')) IN ('captain', 'treasurer', 'secretary', 'handicapper') THEN
    RAISE EXCEPTION 'Officer placeholders cannot be self-claimed.';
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
  'Links auth user to an unlinked member placeholder only when the placeholder email matches the caller verified auth email. Officer roles cannot be self-claimed.';
