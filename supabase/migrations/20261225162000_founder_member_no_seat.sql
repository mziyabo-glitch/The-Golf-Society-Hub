-- Forward-only: founding captains must not consume a licence seat.
-- Previous createMember inserts omitted has_seat, which defaults to false.
-- Captains already have paid access without a seat (see usePaidAccess).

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

COMMENT ON FUNCTION public.create_society_founder_member(uuid, text, text) IS
  'Creates the founding captain membership without consuming a licence seat.';
