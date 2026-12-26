-- Per-society Order of Merit counting mode.
-- Default keeps current behaviour: every official OOM game counts.
-- Best-N only changes season aggregation; event_results rows are not deleted.

ALTER TABLE public.societies
  ADD COLUMN IF NOT EXISTS oom_counting_mode text NOT NULL DEFAULT 'all';

ALTER TABLE public.societies
  ADD COLUMN IF NOT EXISTS oom_best_n integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'societies_oom_counting_mode_check'
      AND conrelid = 'public.societies'::regclass
  ) THEN
    ALTER TABLE public.societies
      ADD CONSTRAINT societies_oom_counting_mode_check
      CHECK (oom_counting_mode IN ('all', 'best_n'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'societies_oom_best_n_check'
      AND conrelid = 'public.societies'::regclass
  ) THEN
    ALTER TABLE public.societies
      ADD CONSTRAINT societies_oom_best_n_check
      CHECK (
        oom_best_n IS NULL
        OR (oom_best_n >= 1 AND oom_best_n <= 99)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'societies_oom_best_n_required_check'
      AND conrelid = 'public.societies'::regclass
  ) THEN
    ALTER TABLE public.societies
      ADD CONSTRAINT societies_oom_best_n_required_check
      CHECK (
        oom_counting_mode <> 'best_n'
        OR oom_best_n IS NOT NULL
      );
  END IF;
END $$;

COMMENT ON COLUMN public.societies.oom_counting_mode IS
  'OOM leaderboard counting: all official OOM games, or best_n highest scores.';
COMMENT ON COLUMN public.societies.oom_best_n IS
  'When oom_counting_mode is best_n, how many highest official OOM scores count.';

-- ManCo write path. Secretary / Handicapper cannot UPDATE societies directly
-- (captain/treasurer RLS), so this RPC is the authorised write for all ManCo roles.
CREATE OR REPLACE FUNCTION public.set_society_oom_counting(
  p_society_id uuid,
  p_mode text,
  p_best_n integer DEFAULT NULL
)
RETURNS TABLE (
  oom_counting_mode text,
  oom_best_n integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_mode text := LOWER(TRIM(COALESCE(p_mode, '')));
  v_best_n integer := p_best_n;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Not authenticated. Please sign in first.';
  END IF;

  IF p_society_id IS NULL THEN
    RAISE EXCEPTION 'Society ID is required.';
  END IF;

  IF NOT public.has_role_in_society(
    p_society_id,
    ARRAY['captain', 'secretary', 'treasurer', 'handicapper']
  ) THEN
    RAISE EXCEPTION 'Only ManCo members can change Order of Merit counting.';
  END IF;

  IF v_mode NOT IN ('all', 'best_n') THEN
    RAISE EXCEPTION 'Counting mode must be all or best_n.';
  END IF;

  IF v_best_n IS NOT NULL AND (v_best_n < 1 OR v_best_n > 99) THEN
    RAISE EXCEPTION 'Best N must be a whole number from 1 to 99.';
  END IF;

  IF v_mode = 'best_n' AND v_best_n IS NULL THEN
    RAISE EXCEPTION 'Best N is required when counting the best OOM games.';
  END IF;

  UPDATE public.societies AS s
     SET oom_counting_mode = v_mode,
         oom_best_n = CASE
           WHEN v_mode = 'best_n' THEN v_best_n
           ELSE COALESCE(v_best_n, s.oom_best_n)
         END
   WHERE s.id = p_society_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Society not found.';
  END IF;

  RETURN QUERY
    SELECT s.oom_counting_mode, s.oom_best_n
      FROM public.societies s
     WHERE s.id = p_society_id;
END;
$$;

REVOKE ALL ON FUNCTION public.set_society_oom_counting(uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.set_society_oom_counting(uuid, text, integer) FROM anon;
GRANT EXECUTE ON FUNCTION public.set_society_oom_counting(uuid, text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_society_oom_counting(uuid, text, integer) TO service_role;

COMMENT ON FUNCTION public.set_society_oom_counting(uuid, text, integer) IS
  'ManCo-only: set per-society OOM counting mode (all games or best N).';
