-- Exact lottery source comparison and 64-bit ticket counts.
--
-- ACE Handle is unrestricted numeric. Rounding it before hashing can hide a
-- later change across a ticket threshold. Compare the exact canonical numeric
-- value (trim_scale ignores only trailing zeros).
--
-- Existing frozen amounts, tickets, rule versions, timestamps, fingerprints
-- and review flags are never rewritten. Older runs keep their original audit
-- fingerprint; comparisons derive an exact baseline from their immutable
-- entries. New runs store the exact fingerprint from the start.
--
-- A valid configured unit of 1 can yield more than 2^31 tickets. Widen both
-- individual tickets and day totals, including historical report aggregates.
-- The JSON API stays contract version 3; the client checks safe integer values.

ALTER TABLE public.lottery_daily_entries
  ALTER COLUMN tickets TYPE bigint;
ALTER TABLE public.lottery_daily_runs
  ALTER COLUMN total_tickets TYPE bigint,
  ALTER COLUMN source_rows TYPE bigint;

-- Refresh record-dependent trigger plans after widening their row fields.
-- Their immutability checks and trigger attachment remain unchanged.
CREATE OR REPLACE FUNCTION lottery_private.tg_run_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.casino_id <> OLD.casino_id OR NEW.kind <> OLD.kind
     OR NEW.business_date <> OLD.business_date OR NEW.rule_version_id <> OLD.rule_version_id THEN
    RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
  END IF;
  -- A frozen day only ever gains the "source changed" review flag.
  IF OLD.status = 'frozen' AND (
       NEW.status <> 'frozen'
    OR NEW.frozen_at IS DISTINCT FROM OLD.frozen_at
    OR NEW.source_as_of IS DISTINCT FROM OLD.source_as_of
    OR NEW.source_fingerprint IS DISTINCT FROM OLD.source_fingerprint
    OR NEW.source_rows IS DISTINCT FROM OLD.source_rows
    OR NEW.total_tickets IS DISTINCT FROM OLD.total_tickets
    OR NEW.day_closed_at IS DISTINCT FROM OLD.day_closed_at
    OR NEW.queued_at IS DISTINCT FROM OLD.queued_at
    OR (OLD.source_changed_at IS NOT NULL AND (
          NEW.source_changed_at IS DISTINCT FROM OLD.source_changed_at
       OR NEW.source_changed_fingerprint IS DISTINCT FROM OLD.source_changed_fingerprint))
  ) THEN
    RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION lottery_private.tg_entry_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_run public.lottery_daily_runs%ROWTYPE;
BEGIN
  SELECT * INTO v_run FROM public.lottery_daily_runs r WHERE r.id = NEW.run_id;
  IF NOT FOUND OR v_run.status = 'frozen' OR v_run.casino_id <> NEW.casino_id
     OR v_run.kind <> NEW.kind OR v_run.business_date <> NEW.business_date THEN
    RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;

-- PostgreSQL requires recreating functions when their return type changes.
-- No CASCADE and no data mutation: all callers remain unchanged.
DROP FUNCTION lottery_private.live_tickets(numeric, bigint, bigint, bigint);
DROP FUNCTION lottery_private.tickets(numeric, bigint, bigint);

CREATE FUNCTION lottery_private.tickets(_amount numeric, _unit bigint, _round_up_from bigint)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN _amount IS NULL OR _unit IS NULL OR _round_up_from IS NULL OR _unit < 1 OR _amount < 0 THEN NULL
    ELSE (floor(_amount / _unit)
          + CASE WHEN _amount - floor(_amount / _unit) * _unit >= _round_up_from THEN 1 ELSE 0 END)::bigint
  END
$$;

CREATE FUNCTION lottery_private.live_tickets(_result numeric, _loss bigint, _win bigint, _round_up_from bigint)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT lottery_private.tickets(abs(_result), CASE WHEN _result < 0 THEN _loss ELSE _win END, _round_up_from)
$$;

CREATE OR REPLACE FUNCTION lottery_private.source_fingerprint(_casino_id uuid, _kind text, _date date)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT md5(COALESCE(string_agg(s.subject_id::text || ':' || COALESCE(trim_scale(s.amount)::text, 'unknown'),
                                 ',' ORDER BY s.subject_id), ''))
    FROM (
      SELECT x.subject_id, x.amount FROM lottery_private.slot_source(_casino_id, _date) x WHERE _kind = 'slot'
      UNION ALL
      SELECT y.subject_id, y.amount FROM lottery_private.live_source(_casino_id, _date) y WHERE _kind = 'live'
    ) s
$$;

-- Exact baseline for both pre-0054 and new frozen runs. Never read the mutable
-- current source here, and never overwrite an older run's stored fingerprint.
CREATE FUNCTION lottery_private.frozen_source_fingerprint(_run_id uuid)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT md5(COALESCE(string_agg(
           e.subject_id::text || ':' || trim_scale(e.amount)::text,
           ',' ORDER BY e.subject_id), ''))
    FROM public.lottery_daily_entries e
   WHERE e.run_id = _run_id
$$;

CREATE OR REPLACE FUNCTION lottery_private.finalize_run(_run_id uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_run public.lottery_daily_runs%ROWTYPE;
  v_rule public.lottery_rule_versions%ROWTYPE;
  v_closed timestamptz;
  v_rows bigint;
  v_bad bigint;
  v_as_of timestamptz;
BEGIN
  SELECT * INTO v_run FROM public.lottery_daily_runs r WHERE r.id = _run_id FOR UPDATE;
  IF NOT FOUND THEN RETURN 'missing'; END IF;
  IF v_run.status = 'frozen' THEN RETURN 'frozen'; END IF;

  SELECT c.closed_at INTO v_closed FROM public.business_day_closures c
   WHERE c.casino_id = v_run.casino_id AND c.business_date = v_run.business_date;
  IF v_closed IS NULL THEN RETURN v_run.status; END IF;

  SELECT * INTO v_rule FROM public.lottery_rule_versions v WHERE v.id = v_run.rule_version_id;

  IF v_run.kind = 'slot' THEN
    SELECT count(*), count(*) FILTER (WHERE s.amount IS NULL OR s.amount < 0), max(s.updated_at)
      INTO v_rows, v_bad, v_as_of
      FROM lottery_private.slot_source(v_run.casino_id, v_run.business_date) s;
    -- No slot data is not proof of zero play, and an invalid Handle is unknown:
    -- leave the day waiting instead of freezing a silent zero.
    IF v_rows = 0 OR v_bad > 0 THEN
      UPDATE public.lottery_daily_runs r
         SET status = CASE WHEN v_rows = 0 THEN 'pending' ELSE 'incomplete' END,
             pending_reason = CASE WHEN v_rows = 0 THEN 'no_source' ELSE 'invalid_source' END,
             day_closed_at = v_closed, attempts = r.attempts + 1, last_attempt_at = now()
       WHERE r.id = v_run.id;
      RETURN CASE WHEN v_rows = 0 THEN 'pending' ELSE 'incomplete' END;
    END IF;
    INSERT INTO public.lottery_daily_entries
      (run_id, casino_id, kind, business_date, subject_id, subject_ref, display_name, amount, tickets)
    SELECT v_run.id, v_run.casino_id, 'slot', v_run.business_date, s.subject_id, s.subject_ref, s.display_name,
           s.amount, lottery_private.tickets(s.amount, v_rule.slot_handle_per_ticket, v_rule.slot_round_up_from)
      FROM lottery_private.slot_source(v_run.casino_id, v_run.business_date) s;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      RAISE EXCEPTION 'lottery_source_changed_during_freeze';
    END IF;
  ELSE
    v_as_of := clock_timestamp();
    INSERT INTO public.lottery_daily_entries
      (run_id, casino_id, kind, business_date, subject_id, display_name, amount, in_amount, out_amount, tickets)
    SELECT v_run.id, v_run.casino_id, 'live', v_run.business_date, s.subject_id, s.display_name,
           s.amount, s.in_amount, s.out_amount,
           lottery_private.live_tickets(s.amount, v_rule.live_loss_per_ticket, v_rule.live_win_per_ticket, v_rule.live_round_up_from)
      FROM lottery_private.live_source(v_run.casino_id, v_run.business_date) s;
  END IF;

  UPDATE public.lottery_daily_runs r
     SET status = 'frozen', frozen_at = now(), day_closed_at = v_closed, pending_reason = NULL,
         attempts = r.attempts + 1, last_attempt_at = now(), source_as_of = v_as_of,
         source_rows = e.n, total_tickets = e.t, source_fingerprint = e.fp
    FROM (
      SELECT count(*)::bigint AS n, COALESCE(sum(x.tickets), 0)::bigint AS t,
             md5(COALESCE(string_agg(x.subject_id::text || ':' || trim_scale(x.amount)::text, ',' ORDER BY x.subject_id), '')) AS fp
        FROM public.lottery_daily_entries x WHERE x.run_id = v_run.id
    ) e
   WHERE r.id = v_run.id;
  RETURN 'frozen';
END $$;

CREATE OR REPLACE FUNCTION public.lottery_process_pending() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_rec record;
  v_fp text;
  v_queued integer := 0;
  v_frozen integer := 0;
  v_flagged integer := 0;
  v_errors integer := 0;
BEGIN
  FOR v_rec IN
    SELECT b.casino_id, b.business_date
      FROM public.lottery_ledger_cutovers c
      JOIN public.business_day_closures b
        ON b.casino_id = c.casino_id AND b.business_date >= c.cutover_business_date
     WHERE (SELECT count(*) FROM public.lottery_daily_runs r
             WHERE r.casino_id = b.casino_id AND r.business_date = b.business_date) < 2
     ORDER BY b.business_date
  LOOP
    BEGIN
      PERFORM lottery_private.queue_day(v_rec.casino_id, v_rec.business_date);
      v_queued := v_queued + 1;
    EXCEPTION WHEN OTHERS THEN v_errors := v_errors + 1;
    END;
  END LOOP;

  FOR v_rec IN
    SELECT r.id FROM public.lottery_daily_runs r
     WHERE r.status <> 'frozen' ORDER BY r.business_date
  LOOP
    BEGIN
      IF lottery_private.finalize_run(v_rec.id) = 'frozen' THEN v_frozen := v_frozen + 1; END IF;
    EXCEPTION WHEN OTHERS THEN
      v_errors := v_errors + 1;
      UPDATE public.lottery_daily_runs r
         SET pending_reason = 'error', attempts = r.attempts + 1, last_attempt_at = now()
       WHERE r.id = v_rec.id AND r.status <> 'frozen';
    END;
  END LOOP;

  FOR v_rec IN
    SELECT r.id, r.casino_id, r.kind, r.business_date,
           lottery_private.frozen_source_fingerprint(r.id) AS source_fingerprint
      FROM public.lottery_daily_runs r
     WHERE r.status = 'frozen' AND r.source_changed_at IS NULL
       AND r.business_date >= (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date - 45
  LOOP
    v_fp := lottery_private.source_fingerprint(v_rec.casino_id, v_rec.kind, v_rec.business_date);
    IF v_fp IS DISTINCT FROM v_rec.source_fingerprint THEN
      UPDATE public.lottery_daily_runs r
         SET source_changed_at = now(), source_changed_fingerprint = v_fp
       WHERE r.id = v_rec.id AND r.source_changed_at IS NULL;
      v_flagged := v_flagged + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('queued', v_queued, 'frozen', v_frozen, 'flagged', v_flagged, 'errors', v_errors);
END $$;

CREATE OR REPLACE FUNCTION public.lottery_week_report(_casino_id uuid, _kind text, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_scope record;
  v_cut public.lottery_ledger_cutovers%ROWTYPE;
  v_today date;
  v_open_rule public.lottery_rule_versions%ROWTYPE;
  v_days jsonb;
  v_rows jsonb;
BEGIN
  SELECT * INTO v_scope FROM lottery_private.report_scope(_casino_id, _kind);
  v_today := v_scope.business_date_today;
  IF _from IS NULL OR _to IS NULL OR _from >= _to OR (_to - _from) > 92 OR _to > v_today + 8 THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  -- Never shorten a requested period to the allowed dates.
  IF v_scope.min_date IS NOT NULL AND _from < v_scope.min_date THEN
    RAISE EXCEPTION 'history_scope_denied' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_cut FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  -- The open day is estimated only while it has not been recorded.
  IF v_today >= v_cut.cutover_business_date AND NOT EXISTS (
       SELECT 1 FROM public.lottery_daily_runs r
        WHERE r.casino_id = _casino_id AND r.kind = _kind AND r.business_date = v_today) THEN
    SELECT * INTO v_open_rule FROM public.lottery_rule_versions v
     WHERE v.id = lottery_private.rule_for(_casino_id, _kind, v_today);
  END IF;

  SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'date', x.d,
           'state', x.state,
           'frozen_at', x.frozen_at,
           'source_as_of', x.source_as_of,
           'source_changed', x.source_changed,
           'reason', x.pending_reason,
           'tickets', x.total_tickets,
           'profiles', x.source_rows,
           'rule', x.rule)) ORDER BY x.d)
    INTO v_days
    FROM (
      SELECT g.d,
             -- A recorded day wins over the calendar: a day closed early stays
             -- "closed" even while it is still the current business date.
             CASE
               WHEN g.d < v_cut.cutover_business_date THEN 'historical'
               WHEN r.status = 'frozen' THEN 'closed'
               WHEN r.status = 'incomplete' THEN 'incomplete'
               WHEN r.status = 'pending' THEN 'pending'
               WHEN g.d > v_today THEN 'future'
               WHEN g.d = v_today THEN 'open'
               ELSE 'pending'
             END AS state,
             r.frozen_at,
             r.source_as_of,
             CASE WHEN r.status = 'frozen' THEN
               (r.source_changed_at IS NOT NULL
                OR lottery_private.source_fingerprint(_casino_id, _kind, g.d) IS DISTINCT FROM lottery_private.frozen_source_fingerprint(r.id))
             END AS source_changed,
             CASE WHEN r.status <> 'frozen' THEN COALESCE(r.pending_reason, 'queued')
                  WHEN r.id IS NULL AND g.d >= v_cut.cutover_business_date AND g.d < v_today THEN 'queued' END AS pending_reason,
             CASE WHEN r.status = 'frozen' THEN r.total_tickets END AS total_tickets,
             CASE WHEN r.status = 'frozen' THEN r.source_rows END AS source_rows,
             CASE
               WHEN g.d < v_cut.cutover_business_date THEN NULL
               WHEN r.id IS NOT NULL THEN lottery_private.rule_json(r.rule_version_id)
               WHEN g.d = v_today THEN lottery_private.rule_json(v_open_rule.id)
             END AS rule
        FROM (SELECT _from + i AS d FROM generate_series(0, _to - _from - 1) i) g
        LEFT JOIN public.lottery_daily_runs r
          ON r.casino_id = _casino_id AND r.kind = _kind AND r.business_date = g.d
    ) x;

  WITH cells AS (
    -- frozen daily records
    SELECT e.subject_id, e.subject_ref, e.display_name, e.business_date AS d, 'closed'::text AS state,
           e.amount, e.tickets
      FROM public.lottery_daily_entries e
      JOIN public.lottery_daily_runs r ON r.id = e.run_id AND r.status = 'frozen'
     WHERE e.casino_id = _casino_id AND e.kind = _kind
       AND e.business_date >= _from AND e.business_date < _to
    UNION ALL
    -- provisional open day (slot): estimate only, never part of the final list
    SELECT s.subject_id, s.subject_ref, s.display_name, v_today, 'open',
           CASE WHEN s.amount >= 0 THEN s.amount END,
           lottery_private.tickets(s.amount, v_open_rule.slot_handle_per_ticket, v_open_rule.slot_round_up_from)
      FROM lottery_private.slot_source(_casino_id, v_today) s
     WHERE _kind = 'slot' AND v_open_rule.id IS NOT NULL AND v_today >= _from AND v_today < _to
    UNION ALL
    -- provisional open day (live)
    SELECT s.subject_id, NULL, s.display_name, v_today, 'open', s.amount,
           lottery_private.live_tickets(s.amount, v_open_rule.live_loss_per_ticket, v_open_rule.live_win_per_ticket, v_open_rule.live_round_up_from)
      FROM lottery_private.live_source(_casino_id, v_today) s
     WHERE _kind = 'live' AND v_open_rule.id IS NOT NULL AND v_today >= _from AND v_today < _to
    UNION ALL
    -- historical calculation (slot): recorded Handle per day before the cutover;
    -- tickets come from the period total, so no daily ticket figure exists
    SELECT d.identity_id, i.ace_player_id, COALESCE(NULLIF(btrim(i.ace_name), ''), '—'), d.business_date, 'historical',
           CASE WHEN d.handle_amount >= 0 THEN d.handle_amount END, NULL
      FROM public.ace_player_daily d
      JOIN public.player_ace_identities i ON i.id = d.identity_id AND i.casino_id = d.casino_id
     WHERE _kind = 'slot' AND d.casino_id = _casino_id
       AND d.business_date >= _from AND d.business_date < LEAST(_to, v_cut.cutover_business_date)
    UNION ALL
    -- historical calculation (live): the earlier rule grouped by calendar day of
    -- entry (UTC) — kept only for transactions whose business date is before the cutover
    SELECT h.player_id, NULL, h.display_name, h.d, 'historical', h.amount,
           lottery_private.live_tickets(h.amount, v_cut.legacy_live_loss_per_ticket, v_cut.legacy_live_win_per_ticket, v_cut.legacy_live_round_up_from)
      FROM (
        SELECT t.player_id, (t.created_at AT TIME ZONE 'UTC')::date AS d,
               COALESCE(NULLIF(btrim(
                 COALESCE(max(p.last_name), '') || ' ' || COALESCE(max(p.first_name), '')
                 || CASE WHEN COALESCE(max(p.nickname), '') <> '' THEN ' "' || max(p.nickname) || '"' ELSE '' END), ''), '—') AS display_name,
               COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('cashout', 'out')), 0)
                 - COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('buy', 'in')), 0) AS amount
          FROM public.transactions t
          LEFT JOIN public.players p ON p.id = t.player_id
         WHERE _kind = 'live' AND t.casino_id = _casino_id
           AND t.player_id IS NOT NULL AND t.cancelled_at IS NULL
           AND t.type::text IN ('buy', 'in', 'cashout', 'out')
           AND t.created_at >= (_from::timestamp AT TIME ZONE 'UTC')
           AND t.created_at < (_to::timestamp AT TIME ZONE 'UTC')
           AND COALESCE(t.business_date, public.business_date_of(t.created_at)) < v_cut.cutover_business_date
         GROUP BY t.player_id, (t.created_at AT TIME ZONE 'UTC')::date
      ) h
  ),
  per_subject AS (
    SELECT c.subject_id,
           (array_agg(c.display_name ORDER BY c.d DESC))[1] AS display_name,
           (array_agg(c.subject_ref ORDER BY c.d DESC))[1] AS subject_ref,
           jsonb_agg(jsonb_build_object('date', c.d, 'state', c.state, 'amount', c.amount, 'tickets', c.tickets)
                     ORDER BY c.d, c.state) AS cells,
           count(*) FILTER (WHERE c.state = 'historical') AS legacy_days,
           COALESCE(bool_or(c.state = 'historical' AND c.amount IS NULL), false) AS legacy_unknown,
           sum(c.amount) FILTER (WHERE c.state = 'historical') AS legacy_amount,
           sum(c.tickets) FILTER (WHERE c.state = 'historical') AS legacy_live_tickets
      FROM cells c
     GROUP BY c.subject_id
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'key', s.subject_id,
           'name', s.display_name,
           'ref', s.subject_ref,
           'cells', s.cells,
           'legacy_days', s.legacy_days,
           'legacy_unknown', s.legacy_unknown,
           'legacy_amount', CASE WHEN s.legacy_days > 0 AND NOT s.legacy_unknown THEN s.legacy_amount END,
           'legacy_tickets', CASE
             WHEN s.legacy_days = 0 OR s.legacy_unknown THEN NULL
             WHEN _kind = 'slot' THEN floor(s.legacy_amount / v_cut.legacy_slot_handle_per_ticket)::bigint
             ELSE s.legacy_live_tickets::bigint
           END) ORDER BY s.subject_id), '[]'::jsonb)
    INTO v_rows
    FROM per_subject s;

  RETURN jsonb_build_object(
    'contract_version', 3,
    'casino_id', _casino_id,
    'kind', _kind,
    'from', _from,
    'to_exclusive', _to,
    'business_date_today', v_today,
    'cutover_business_date', v_cut.cutover_business_date,
    'generated_at', now(),
    'open_source_as_of', CASE WHEN _kind = 'slot' AND v_open_rule.id IS NOT NULL AND v_today >= _from AND v_today < _to THEN
      (SELECT max(s.updated_at) FROM lottery_private.slot_source(_casino_id, v_today) s) END,
    'legacy', CASE _kind
      WHEN 'slot' THEN jsonb_build_object('handle_per_ticket', v_cut.legacy_slot_handle_per_ticket)
      ELSE jsonb_build_object('loss_per_ticket', v_cut.legacy_live_loss_per_ticket,
                              'win_per_ticket', v_cut.legacy_live_win_per_ticket,
                              'round_up_from', v_cut.legacy_live_round_up_from) END,
    'days', COALESCE(v_days, '[]'::jsonb),
    'rows', v_rows);
END $$;

-- Recreated helpers remain private. Retain the scheduler's owner-only worker
-- authorization established by 0053, and the report's existing guarded API.
REVOKE ALL ON FUNCTION lottery_private.tickets(numeric, bigint, bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION lottery_private.live_tickets(numeric, bigint, bigint, bigint) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION lottery_private.source_fingerprint(uuid, text, date) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION lottery_private.frozen_source_fingerprint(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION lottery_private.finalize_run(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.lottery_process_pending() FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.lottery_week_report(uuid, text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lottery_week_report(uuid, text, date, date) TO authenticated, service_role;

