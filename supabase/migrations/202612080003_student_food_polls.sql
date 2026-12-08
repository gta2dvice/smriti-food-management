-- Lightweight canteen preference polls. Individual student votes remain private;
-- clients receive only option aggregates and (for the caller) whether they voted.

CREATE TABLE public.food_polls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id UUID NOT NULL REFERENCES public.shops(id) ON DELETE CASCADE,
  created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  question_en TEXT NOT NULL CHECK (char_length(question_en) BETWEEN 1 AND 160),
  question_hi TEXT NOT NULL CHECK (char_length(question_hi) BETWEEN 1 AND 160),
  is_open BOOLEAN NOT NULL DEFAULT TRUE,
  closes_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.food_poll_options (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  poll_id UUID NOT NULL REFERENCES public.food_polls(id) ON DELETE CASCADE,
  name_en TEXT NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 80),
  name_hi TEXT NOT NULL CHECK (char_length(name_hi) BETWEEN 1 AND 80),
  sort_order SMALLINT NOT NULL DEFAULT 0,
  UNIQUE (id, poll_id)
);

CREATE TABLE public.food_poll_votes (
  poll_id UUID NOT NULL REFERENCES public.food_polls(id) ON DELETE CASCADE,
  student_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  option_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (poll_id, student_id),
  FOREIGN KEY (option_id, poll_id) REFERENCES public.food_poll_options(id, poll_id) ON DELETE CASCADE
);

ALTER TABLE public.food_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_poll_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.food_poll_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.food_polls, public.food_poll_options, public.food_poll_votes FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.food_polls, public.food_poll_options, public.food_poll_votes TO service_role;

CREATE INDEX idx_food_polls_public ON public.food_polls (shop_id, is_open, closes_at);
CREATE INDEX idx_food_poll_votes_poll_option ON public.food_poll_votes (poll_id, option_id);

CREATE OR REPLACE FUNCTION public.create_food_poll(
  p_shop_id UUID,
  p_question_en TEXT,
  p_question_hi TEXT,
  p_options JSONB,
  p_closes_at TIMESTAMPTZ
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_poll_id UUID;
  v_option JSONB;
  v_order SMALLINT := 0;
  v_role public.user_role := public.current_user_role();
BEGIN
  IF auth.uid() IS NULL OR v_role IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
      AND v_role IS DISTINCT FROM 'SUPER_ADMIN'::public.user_role THEN
    RAISE EXCEPTION 'Poll management authorization required';
  END IF;
  IF v_role = 'SHOPKEEPER'::public.user_role AND NOT public.is_authorized_shop_staff(
    p_shop_id, ARRAY['SHOPKEEPER'::public.user_role]
  ) THEN
    RAISE EXCEPTION 'Shop access denied';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.shops WHERE id = p_shop_id AND is_active) THEN
    RAISE EXCEPTION 'Canteen is not active';
  END IF;
  IF char_length(btrim(COALESCE(p_question_en, ''))) NOT BETWEEN 1 AND 160
      OR char_length(btrim(COALESCE(p_question_hi, ''))) NOT BETWEEN 1 AND 160 THEN
    RAISE EXCEPTION 'Poll questions must be provided in English and Hindi';
  END IF;
  IF p_closes_at IS NULL OR p_closes_at <= NOW() OR p_closes_at > NOW() + INTERVAL '30 days' THEN
    RAISE EXCEPTION 'Poll closing time must be within the next 30 days';
  END IF;
  IF jsonb_typeof(p_options) <> 'array' OR jsonb_array_length(p_options) NOT BETWEEN 2 AND 6 THEN
    RAISE EXCEPTION 'A poll must have between 2 and 6 options';
  END IF;
  FOR v_option IN SELECT value FROM jsonb_array_elements(p_options)
  LOOP
    IF char_length(btrim(COALESCE(v_option ->> 'name_en', ''))) NOT BETWEEN 1 AND 80
       OR char_length(btrim(COALESCE(v_option ->> 'name_hi', ''))) NOT BETWEEN 1 AND 80 THEN
      RAISE EXCEPTION 'Poll options must have English and Hindi names';
    END IF;
  END LOOP;

  INSERT INTO public.food_polls (shop_id, created_by, question_en, question_hi, closes_at)
  VALUES (p_shop_id, auth.uid(), btrim(p_question_en), btrim(p_question_hi), p_closes_at)
  RETURNING id INTO v_poll_id;
  FOR v_option IN SELECT value FROM jsonb_array_elements(p_options)
  LOOP
    INSERT INTO public.food_poll_options (poll_id, name_en, name_hi, sort_order)
    VALUES (v_poll_id, btrim(v_option ->> 'name_en'), btrim(v_option ->> 'name_hi'), v_order);
    v_order := v_order + 1;
  END LOOP;
  RETURN v_poll_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_food_poll(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_food_poll(UUID, TEXT, TEXT, JSONB, TIMESTAMPTZ) TO authenticated;

CREATE OR REPLACE FUNCTION public.close_food_poll(p_poll_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_poll public.food_polls;
  v_role public.user_role := public.current_user_role();
BEGIN
  SELECT * INTO v_poll FROM public.food_polls WHERE id = p_poll_id FOR UPDATE;
  IF NOT FOUND THEN RETURN FALSE; END IF;
  IF v_role = 'SHOPKEEPER'::public.user_role THEN
    IF NOT public.is_authorized_shop_staff(v_poll.shop_id, ARRAY['SHOPKEEPER'::public.user_role]) THEN
      RAISE EXCEPTION 'Shop access denied';
    END IF;
  ELSIF v_role IS DISTINCT FROM 'SUPER_ADMIN'::public.user_role THEN
    RAISE EXCEPTION 'Poll management authorization required';
  END IF;
  UPDATE public.food_polls SET is_open = FALSE, updated_at = NOW() WHERE id = p_poll_id;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.close_food_poll(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.close_food_poll(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.vote_food_poll(p_poll_id UUID, p_option_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_role public.user_role := public.current_user_role();
  v_inserted UUID;
BEGIN
  IF v_uid IS NULL OR v_role IS DISTINCT FROM 'STUDENT'::public.user_role THEN
    RAISE EXCEPTION 'Student sign in required';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.food_polls p
    JOIN public.food_poll_options o ON o.poll_id = p.id AND o.id = p_option_id
    WHERE p.id = p_poll_id AND p.is_open AND p.closes_at > NOW()
  ) THEN
    RAISE EXCEPTION 'Poll is closed or option is invalid';
  END IF;
  INSERT INTO public.food_poll_votes (poll_id, student_id, option_id)
  VALUES (p_poll_id, v_uid, p_option_id)
  ON CONFLICT (poll_id, student_id) DO NOTHING
  RETURNING poll_id INTO v_inserted;
  IF v_inserted IS NULL THEN RAISE EXCEPTION 'ALREADY_VOTED'; END IF;
  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.vote_food_poll(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vote_food_poll(UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_public_food_polls()
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'shop_id', p.shop_id,
    'question_en', p.question_en,
    'question_hi', p.question_hi,
    'is_open', p.is_open AND p.closes_at > NOW(),
    'closes_at', p.closes_at,
    'total_votes', (SELECT COUNT(*)::integer FROM public.food_poll_votes v WHERE v.poll_id = p.id),
    'my_vote_option_id', CASE WHEN public.current_user_role() = 'STUDENT'::public.user_role THEN
      (SELECT v.option_id FROM public.food_poll_votes v WHERE v.poll_id = p.id AND v.student_id = auth.uid())
      ELSE NULL END,
    'options', COALESCE((SELECT jsonb_agg(jsonb_build_object(
      'id', o.id, 'name_en', o.name_en, 'name_hi', o.name_hi,
      'votes', (SELECT COUNT(*)::integer FROM public.food_poll_votes v WHERE v.poll_id = p.id AND v.option_id = o.id)
    ) ORDER BY o.sort_order, o.id) FROM public.food_poll_options o WHERE o.poll_id = p.id), '[]'::jsonb)
  ) ORDER BY p.created_at DESC), '[]'::jsonb)
  FROM public.food_polls p
  JOIN public.shops s ON s.id = p.shop_id AND s.is_active
  WHERE p.is_open AND p.closes_at > NOW();
$$;

REVOKE ALL ON FUNCTION public.get_public_food_polls() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_food_polls() TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.get_shop_food_polls(p_shop_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF public.current_user_role() IS DISTINCT FROM 'SUPER_ADMIN'::public.user_role
      AND (public.current_user_role() IS DISTINCT FROM 'SHOPKEEPER'::public.user_role
        OR NOT public.is_authorized_shop_staff(p_shop_id, ARRAY['SHOPKEEPER'::public.user_role])) THEN
    RAISE EXCEPTION 'Shop access denied';
  END IF;
  RETURN COALESCE((
    SELECT jsonb_agg(jsonb_build_object(
      'id', p.id, 'question_en', p.question_en, 'question_hi', p.question_hi,
      'is_open', p.is_open AND p.closes_at > NOW(), 'closes_at', p.closes_at,
      'total_votes', (SELECT COUNT(*)::integer FROM public.food_poll_votes v WHERE v.poll_id = p.id),
      'options', (SELECT jsonb_agg(jsonb_build_object('name_en', o.name_en, 'name_hi', o.name_hi, 'votes',
        (SELECT COUNT(*)::integer FROM public.food_poll_votes v WHERE v.poll_id = p.id AND v.option_id = o.id)
      ) ORDER BY o.sort_order) FROM public.food_poll_options o WHERE o.poll_id = p.id)
    ) ORDER BY p.created_at DESC)
    FROM public.food_polls p WHERE p.shop_id = p_shop_id
  ), '[]'::jsonb);
END;
$$;

REVOKE ALL ON FUNCTION public.get_shop_food_polls(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shop_food_polls(UUID) TO authenticated;

NOTIFY pgrst, 'reload schema';
