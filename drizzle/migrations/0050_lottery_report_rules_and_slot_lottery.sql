CREATE SCHEMA IF NOT EXISTS lottery_private;
REVOKE ALL ON SCHEMA lottery_private FROM PUBLIC;
REVOKE ALL ON SCHEMA lottery_private FROM anon, authenticated;

CREATE TABLE public.lottery_report_rules (
  casino_id uuid PRIMARY KEY REFERENCES public.casinos(id) ON DELETE CASCADE,
  slot_handle_per_ticket bigint,
  slot_updated_at timestamptz,
  slot_updated_by uuid,
  live_loss_per_ticket bigint,
  live_win_per_ticket bigint,
  live_round_up_from bigint,
  live_updated_at timestamptz,
  live_updated_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lottery_rules_slot_valid CHECK (
    slot_handle_per_ticket IS NULL OR slot_handle_per_ticket BETWEEN 1 AND 1000000000000
  ),
  CONSTRAINT lottery_rules_live_valid CHECK (
    (live_loss_per_ticket IS NULL AND live_win_per_ticket IS NULL AND live_round_up_from IS NULL)
    OR (
      live_loss_per_ticket BETWEEN 1 AND 1000000000000
      AND live_win_per_ticket BETWEEN 1 AND 1000000000000
      AND live_round_up_from >= 1
      AND live_round_up_from <= live_loss_per_ticket
      AND live_round_up_from <= live_win_per_ticket
    )
  )
);
REVOKE ALL ON public.lottery_report_rules FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.lottery_report_rules TO service_role;
ALTER TABLE public.lottery_report_rules ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_report_rules IS 'Per-casino analytical lottery rules (Tips & Bonuses: Live / Slot Lottery). No direct access: use lottery_rules_get / lottery_*_rules_save.';

-- ── private helpers ────────────────────────────────────────────────
CREATE FUNCTION lottery_private.assert_access(_casino_id uuid, _need_write boolean)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_view boolean;
  v_write boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF _casino_id IS NULL THEN
    RAISE EXCEPTION 'casino_required' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.casinos c WHERE c.id = _casino_id) THEN
    RAISE EXCEPTION 'casino_not_found' USING ERRCODE = '22023';
  END IF;
  IF public.has_role(v_uid, 'super_admin'::public.app_role) THEN
    RETURN;
  END IF;
  IF NOT COALESCE(public.user_has_casino_access(v_uid, _casino_id), false) THEN
    RAISE EXCEPTION 'casino_access_denied' USING ERRCODE = '42501';
  END IF;
  SELECT e.can_view, e.can_write INTO v_view, v_write
    FROM public.effective_module_perms(v_uid) e
   WHERE e.module_key = 'tips_and_bonuses';
  IF NOT COALESCE(v_view, false) THEN
    RAISE EXCEPTION 'module_view_denied' USING ERRCODE = '42501';
  END IF;
  IF _need_write AND NOT COALESCE(v_write, false) THEN
    RAISE EXCEPTION 'module_write_denied' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION lottery_private.assert_period(_from date, _to date)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_today date := public.business_date_of(now());
BEGIN
  IF _from IS NULL OR _to IS NULL OR _from >= _to OR (_to - _from) > 366 THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_roles r
     WHERE r.user_id = v_uid
       AND r.role::text IN ('super_admin','boss','general_manager','manager','finance_manager','surveillance')
  ) THEN
    RETURN;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_roles r
     WHERE r.user_id = v_uid AND r.role::text IN ('pit','shift_manager')
  ) AND _from = v_today AND _to = v_today + 1 THEN
    RETURN;
  END IF;
  RAISE EXCEPTION 'history_scope_denied' USING ERRCODE = '42501';
END $$;

CREATE FUNCTION lottery_private.slot_handle_report(_casino_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH src AS (
    SELECT d.identity_id, d.business_date, d.handle_amount, d.updated_at, d.is_final,
           i.ace_player_id, i.ace_name
      FROM public.ace_player_daily d
      JOIN public.player_ace_identities i
        ON i.id = d.identity_id AND i.casino_id = d.casino_id
     WHERE d.casino_id = _casino_id
       AND d.business_date >= _from
       AND d.business_date < _to
  ),
  agg AS (
    SELECT identity_id, ace_player_id, ace_name,
           SUM(handle_amount) AS handle,
           COUNT(*)::int AS days
      FROM src
     GROUP BY identity_id, ace_player_id, ace_name
  )
  SELECT jsonb_build_object(
    'casino_id', _casino_id,
    'from', _from,
    'to_exclusive', _to,
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'identity_id', a.identity_id,
               'ace_id', a.ace_player_id,
               'name', a.ace_name,
               'handle', a.handle,
               'days', a.days) ORDER BY a.identity_id)
        FROM agg a), '[]'::jsonb),
    'dates', COALESCE((
      SELECT jsonb_agg(x.business_date ORDER BY x.business_date)
        FROM (SELECT DISTINCT business_date FROM src) x), '[]'::jsonb),
    'last_source_update', (SELECT MAX(updated_at) FROM src),
    'all_final', COALESCE((SELECT bool_and(is_final) FROM src), false),
    'business_date_today', public.business_date_of(now())
  );
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lottery_private FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lottery_private FROM anon, authenticated;

-- ── public guarded wrappers ────────────────────────────────────────
CREATE FUNCTION public.slot_lottery_report(_casino_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  PERFORM lottery_private.assert_period(_from, _to);
  RETURN lottery_private.slot_handle_report(_casino_id, _from, _to);
END $$;

CREATE FUNCTION public.lottery_rules_get(_casino_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.lottery_report_rules%ROWTYPE;
  v_can_write boolean := true;
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  BEGIN
    PERFORM lottery_private.assert_access(_casino_id, true);
  EXCEPTION WHEN insufficient_privilege THEN
    v_can_write := false;
  END;
  SELECT * INTO v_row FROM public.lottery_report_rules r WHERE r.casino_id = _casino_id;
  RETURN jsonb_build_object(
    'casino_id', _casino_id,
    'can_write', v_can_write,
    'slot_handle_per_ticket', v_row.slot_handle_per_ticket,
    'slot_updated_at', v_row.slot_updated_at,
    'live_loss_per_ticket', v_row.live_loss_per_ticket,
    'live_win_per_ticket', v_row.live_win_per_ticket,
    'live_round_up_from', v_row.live_round_up_from,
    'live_updated_at', v_row.live_updated_at
  );
END $$;

CREATE FUNCTION public.lottery_slot_rules_save(_casino_id uuid, _handle_per_ticket numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, true);
  IF _handle_per_ticket IS NULL OR _handle_per_ticket <> trunc(_handle_per_ticket)
     OR _handle_per_ticket < 1 OR _handle_per_ticket > 1000000000000 THEN
    RAISE EXCEPTION 'invalid_handle_per_ticket' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lottery_report_rules (casino_id, slot_handle_per_ticket, slot_updated_at, slot_updated_by)
  VALUES (_casino_id, _handle_per_ticket::bigint, now(), auth.uid())
  ON CONFLICT (casino_id) DO UPDATE
    SET slot_handle_per_ticket = EXCLUDED.slot_handle_per_ticket,
        slot_updated_at = EXCLUDED.slot_updated_at,
        slot_updated_by = EXCLUDED.slot_updated_by;
  RETURN public.lottery_rules_get(_casino_id);
END $$;

CREATE FUNCTION public.lottery_live_rules_save(_casino_id uuid, _loss_per_ticket numeric, _win_per_ticket numeric, _round_up_from numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, true);
  IF _loss_per_ticket IS NULL OR _loss_per_ticket <> trunc(_loss_per_ticket)
     OR _loss_per_ticket < 1 OR _loss_per_ticket > 1000000000000 THEN
    RAISE EXCEPTION 'invalid_loss_per_ticket' USING ERRCODE = '22023';
  END IF;
  IF _win_per_ticket IS NULL OR _win_per_ticket <> trunc(_win_per_ticket)
     OR _win_per_ticket < 1 OR _win_per_ticket > 1000000000000 THEN
    RAISE EXCEPTION 'invalid_win_per_ticket' USING ERRCODE = '22023';
  END IF;
  IF _round_up_from IS NULL OR _round_up_from <> trunc(_round_up_from)
     OR _round_up_from < 1 OR _round_up_from > _loss_per_ticket OR _round_up_from > _win_per_ticket THEN
    RAISE EXCEPTION 'invalid_round_up_from' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lottery_report_rules (casino_id, live_loss_per_ticket, live_win_per_ticket, live_round_up_from, live_updated_at, live_updated_by)
  VALUES (_casino_id, _loss_per_ticket::bigint, _win_per_ticket::bigint, _round_up_from::bigint, now(), auth.uid())
  ON CONFLICT (casino_id) DO UPDATE
    SET live_loss_per_ticket = EXCLUDED.live_loss_per_ticket,
        live_win_per_ticket = EXCLUDED.live_win_per_ticket,
        live_round_up_from = EXCLUDED.live_round_up_from,
        live_updated_at = EXCLUDED.live_updated_at,
        live_updated_by = EXCLUDED.live_updated_by;
  RETURN public.lottery_rules_get(_casino_id);
END $$;

REVOKE ALL ON FUNCTION public.slot_lottery_report(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_rules_get(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_slot_rules_save(uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_live_rules_save(uuid, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.slot_lottery_report(uuid, date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_rules_get(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_slot_rules_save(uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_live_rules_save(uuid, numeric, numeric, numeric) TO authenticated, service_role;