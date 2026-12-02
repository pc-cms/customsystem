-- Additive correction to 0050. Existing rules, permissions, raw ACE policies,
-- and the Live report's access behavior are not changed by this migration.

-- One source for the Slot permission metadata and its server-side date bounds.
-- A module horizon can narrow financial history, but cannot widen the strict
-- role ceiling in src/lib/role-access.ts. Super Admin retains its existing bypass.
CREATE FUNCTION lottery_private.slot_access_scope(_casino_id uuid)
RETURNS TABLE (
  business_date_today date,
  financial_scope text,
  day_horizon public.day_horizon,
  min_date date,
  max_date_exclusive date
)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  business_date_today := public.get_current_business_date(_casino_id);

  IF public.has_role(v_uid, 'super_admin'::public.app_role) THEN
    financial_scope := 'all';
    day_horizon := 'all'::public.day_horizon;
  ELSE
    SELECT CASE
      WHEN bool_or(r.role::text IN (
        'boss', 'general_manager', 'manager', 'finance_manager', 'surveillance'
      )) THEN 'all'
      WHEN bool_or(r.role::text IN ('pit', 'shift_manager')) THEN 'shift'
      ELSE 'none'
    END INTO financial_scope
      FROM public.user_roles r
     WHERE r.user_id = v_uid;

    SELECT e.day_horizon INTO day_horizon
      FROM public.effective_module_perms(v_uid) e
     WHERE e.module_key = 'tips_and_bonuses';
    day_horizon := COALESCE(day_horizon, 'today'::public.day_horizon);

    -- Module grants never unlock financial history beyond the role ceiling.
    -- For scope=none these bounds are metadata only: the report always denies.
    IF financial_scope <> 'all' THEN
      day_horizon := 'today'::public.day_horizon;
    END IF;
  END IF;

  min_date := CASE day_horizon
    WHEN 'today' THEN business_date_today
    WHEN '7d' THEN business_date_today - 6
    WHEN '30d' THEN business_date_today - 29
    ELSE NULL
  END;
  max_date_exclusive := CASE
    WHEN day_horizon = 'all' THEN NULL
    ELSE business_date_today + 1
  END;
  RETURN NEXT;
END $$;

REVOKE ALL ON FUNCTION lottery_private.slot_access_scope(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.slot_lottery_report(_casino_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_scope record;
BEGIN
  -- The private helper checks sign-in, casino access and the existing module gate.
  SELECT * INTO v_scope FROM lottery_private.slot_access_scope(_casino_id);
  IF _from IS NULL OR _to IS NULL OR _from >= _to OR (_to - _from) > 366 THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  IF v_scope.financial_scope = 'none' THEN
    RAISE EXCEPTION 'financial_scope_denied' USING ERRCODE = '42501';
  END IF;
  IF (v_scope.min_date IS NOT NULL AND _from < v_scope.min_date)
     OR (v_scope.max_date_exclusive IS NOT NULL AND _to > v_scope.max_date_exclusive) THEN
    RAISE EXCEPTION 'history_scope_denied' USING ERRCODE = '42501';
  END IF;
  RETURN lottery_private.slot_handle_report(_casino_id, _from, _to);
END $$;

CREATE OR REPLACE FUNCTION lottery_private.slot_handle_report(_casino_id uuid, _from date, _to date)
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
           -- SUM skips NULL values. Never present that partial sum, or a sum
           -- containing invalid negative Handle, as a complete profile total.
           CASE
             WHEN COUNT(*) FILTER (WHERE handle_amount IS NULL OR handle_amount < 0) > 0
               THEN NULL
             ELSE SUM(handle_amount)
           END AS handle,
           COUNT(*)::int AS days,
           COUNT(*) AS source_rows,
           COUNT(*) FILTER (WHERE handle_amount IS NULL) AS null_handle_count,
           COUNT(*) FILTER (WHERE handle_amount < 0) AS negative_handle_count
      FROM src
     GROUP BY identity_id, ace_player_id, ace_name
  )
  SELECT jsonb_build_object(
    'casino_id', _casino_id,
    'from', _from,
    'to_exclusive', _to,
    'source_quality_version', 1,
    'source_rows', (SELECT COUNT(*) FROM src),
    'null_handle_count', (SELECT COUNT(*) FROM src WHERE handle_amount IS NULL),
    'negative_handle_count', (SELECT COUNT(*) FROM src WHERE handle_amount < 0),
    'rows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'identity_id', a.identity_id,
               'ace_id', a.ace_player_id,
               'name', a.ace_name,
               'handle', a.handle,
               'days', a.days,
               'source_rows', a.source_rows,
               'null_handle_count', a.null_handle_count,
               'negative_handle_count', a.negative_handle_count) ORDER BY a.identity_id)
        FROM agg a), '[]'::jsonb),
    'dates', COALESCE((
      SELECT jsonb_agg(x.business_date ORDER BY x.business_date)
        FROM (SELECT DISTINCT business_date FROM src) x), '[]'::jsonb),
    'last_source_update', (SELECT MAX(updated_at) FROM src),
    'all_final', COALESCE((SELECT bool_and(is_final) FROM src), false),
    'business_date_today', public.get_current_business_date(_casino_id)
  );
$$;

-- CREATE OR REPLACE preserves the old ACL; restate the private restriction.
REVOKE ALL ON FUNCTION lottery_private.slot_handle_report(uuid, date, date)
  FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lottery_rules_get(_casino_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_row public.lottery_report_rules%ROWTYPE;
  v_can_write boolean := true;
  v_scope record;
BEGIN
  -- Scope metadata does not gate settings access. Existing module view/write
  -- rules still govern this endpoint and both save RPCs, including for Live.
  SELECT * INTO v_scope FROM lottery_private.slot_access_scope(_casino_id);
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
    'live_updated_at', v_row.live_updated_at,
    'slot_report_version', 2,
    'business_date_today', v_scope.business_date_today,
    'slot_financial_scope', v_scope.financial_scope,
    'slot_day_horizon', v_scope.day_horizon,
    'slot_min_date', v_scope.min_date,
    'slot_max_date_exclusive', v_scope.max_date_exclusive
  );
END $$;

REVOKE ALL ON FUNCTION public.slot_lottery_report(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_rules_get(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.slot_lottery_report(uuid, date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_rules_get(uuid) TO authenticated, service_role;
