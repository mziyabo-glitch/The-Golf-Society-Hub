-- Forward-only: society creator is not a standing captain.
-- reappoint_captain does not keep created_by in sync, so created_by must not grant ManCo updates.

DROP POLICY IF EXISTS members_update_own_or_captain ON public.members;
CREATE POLICY members_update_own_or_captain
  ON public.members
  FOR UPDATE
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.is_captain_or_treasurer(society_id)
  )
  WITH CHECK (
    user_id = auth.uid()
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
  IF current_user IN ('postgres', 'supabase_admin', 'service_role') THEN
    RETURN NEW;
  END IF;

  IF NEW.society_id IS DISTINCT FROM OLD.society_id THEN
    RAISE EXCEPTION 'society_id cannot be changed';
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_captain := public.has_role_in_society(OLD.society_id, ARRAY['captain']);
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
