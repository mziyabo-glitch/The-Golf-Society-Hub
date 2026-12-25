-- Forward-only: hide invite identifiers from anon, and stop client seat grants.

-- ---------------------------------------------------------------------------
-- Public invite summary: do not return the host join code
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.get_public_event_invite_summary(uuid);

CREATE OR REPLACE FUNCTION public.get_public_event_invite_summary(p_event_id uuid)
RETURNS TABLE (
  event_id uuid,
  name text,
  date text,
  course_name text,
  society_name text,
  host_society_id uuid,
  participant_society_ids uuid[],
  rsvp_deadline_at timestamptz,
  rsvp_open boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
DECLARE
  v_row public.events%ROWTYPE;
  v_soc_name text;
  v_parts uuid[];
  v_open boolean;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'Missing event id';
  END IF;

  SELECT * INTO v_row FROM public.events e WHERE e.id = p_event_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found';
  END IF;

  SELECT s.name::text
  INTO v_soc_name
  FROM public.societies s
  WHERE s.id = v_row.society_id;

  SELECT coalesce(array_agg(es.society_id ORDER BY es.society_id), ARRAY[]::uuid[])
  INTO v_parts
  FROM public.event_societies es
  WHERE es.event_id = p_event_id;

  IF coalesce(cardinality(v_parts), 0) = 0 THEN
    v_parts := ARRAY[v_row.society_id];
  END IF;

  v_open := (v_row.rsvp_deadline_at IS NULL OR now() <= v_row.rsvp_deadline_at);

  RETURN QUERY SELECT
    v_row.id,
    v_row.name,
    coalesce(v_row.date::text, ''),
    coalesce(v_row.course_name, ''),
    coalesce(v_soc_name, 'Golf Society'),
    v_row.society_id,
    v_parts,
    v_row.rsvp_deadline_at,
    v_open;
END;
$$;

REVOKE ALL ON FUNCTION public.get_public_event_invite_summary(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_event_invite_summary(uuid) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Email resolve: return status only (no member_id / user_id / society_id)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.resolve_public_event_rsvp_member_email_status(uuid, text);

CREATE OR REPLACE FUNCTION public.resolve_public_event_rsvp_member_email_status(
  p_event_id uuid,
  p_email text
)
RETURNS TABLE (
  status text
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
DECLARE
  v_host uuid;
  v_parts uuid[];
  v_norm text := public.invite_normalize_email(p_email);
  v_cnt int;
  v_user_id uuid;
BEGIN
  IF p_event_id IS NULL THEN
    RAISE EXCEPTION 'Missing event id';
  END IF;
  IF v_norm IS NULL OR position('@' in v_norm) < 2 THEN
    RAISE EXCEPTION 'Enter a valid email';
  END IF;

  SELECT e.society_id INTO v_host FROM public.events e WHERE e.id = p_event_id;
  IF v_host IS NULL THEN
    RAISE EXCEPTION 'rsvp_event_not_found';
  END IF;

  SELECT coalesce(array_agg(es.society_id ORDER BY es.society_id), ARRAY[]::uuid[])
  INTO v_parts
  FROM public.event_societies es
  WHERE es.event_id = p_event_id;

  IF coalesce(cardinality(v_parts), 0) = 0 THEN
    v_parts := ARRAY[v_host];
  END IF;

  SELECT count(*)::int INTO v_cnt
  FROM public.members m
  WHERE public.invite_normalize_email(m.email) = v_norm
    AND m.society_id = ANY (v_parts);

  IF v_cnt = 0 THEN
    RETURN QUERY SELECT 'not_found'::text;
    RETURN;
  END IF;

  IF v_cnt > 1 THEN
    RETURN QUERY SELECT 'ambiguous'::text;
    RETURN;
  END IF;

  SELECT m.user_id INTO v_user_id
  FROM public.members m
  WHERE public.invite_normalize_email(m.email) = v_norm
    AND m.society_id = ANY (v_parts)
  ORDER BY m.society_id, m.id
  LIMIT 1;

  RETURN QUERY
  SELECT CASE WHEN v_user_id IS NULL THEN 'unlinked' ELSE 'linked' END::text;
END;
$$;

REVOKE ALL ON FUNCTION public.resolve_public_event_rsvp_member_email_status(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_public_event_rsvp_member_email_status(uuid, text) TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Licence seats: clients cannot increment seats
-- ---------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM anon;
REVOKE ALL ON FUNCTION public.increment_society_seats(uuid, integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.increment_society_seats(uuid, integer) TO service_role;

COMMENT ON FUNCTION public.increment_society_seats(uuid, integer) IS
  'Increments seats_total. Callable only by service_role after a verified payment webhook.';
