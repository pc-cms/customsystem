-- Slot Lottery: recalculating the days of a week that is not closed.
--
-- Until now a recorded day never changed and saved amounts applied from the
-- next business day only. Owner decision (09/12/2026), Slot Lottery only:
--   * a Slot week (Wednesday–Tuesday) stays open until it is closed — by a
--     Manager / Super Admin, or automatically once the business day of the
--     Thursday after it has been closed;
--   * while a week is open its recorded days may be recalculated with the
--     newest saved amounts: still per business day, from the Handle that was
--     recorded for that day (ACE is not read again);
--   * a closed week is never recalculated and cannot be reopened;
--   * days before the ledger cutover keep the legacy calculation.
-- Live Lottery is unchanged.
--
-- Nothing is recalculated by this migration. A recalculation never rewrites
-- a record: the earlier calculation is marked as replaced and kept, and a new
-- calculation is added next to it.

CREATE FUNCTION lottery_private.slot_week_start(_d date)
RETURNS date LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT _d - ((EXTRACT(dow FROM _d)::integer - 3 + 7) % 7)
$$;

-- ── replaced calculations stay in the table ────────────────────────
ALTER TABLE public.lottery_daily_runs
  ADD COLUMN superseded_at timestamptz,
  ADD COLUMN superseded_by uuid,
  ADD COLUMN recalculated_from_run_id uuid REFERENCES public.lottery_daily_runs(id);
COMMENT ON COLUMN public.lottery_daily_runs.superseded_at IS 'Set once when an open Slot week was recalculated: this calculation is history and a newer one counts.';
ALTER TABLE public.lottery_daily_runs DROP CONSTRAINT lottery_daily_runs_day_key;
CREATE UNIQUE INDEX lottery_daily_runs_day_key
  ON public.lottery_daily_runs (casino_id, kind, business_date) WHERE superseded_at IS NULL;
CREATE INDEX lottery_daily_runs_recalculated_from_idx
  ON public.lottery_daily_runs (recalculated_from_run_id) WHERE recalculated_from_run_id IS NOT NULL;

CREATE TABLE public.lottery_week_closures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  kind text NOT NULL CHECK (kind = 'slot'),
  week_start date NOT NULL CHECK (EXTRACT(dow FROM week_start) = 3),
  closed_at timestamptz NOT NULL DEFAULT now(),
  closed_by uuid,
  mode text NOT NULL CHECK (mode IN ('manual', 'auto')),
  CONSTRAINT lottery_week_closures_week_key UNIQUE (casino_id, kind, week_start)
);
REVOKE ALL ON public.lottery_week_closures FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lottery_week_closures TO service_role;
ALTER TABLE public.lottery_week_closures ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_week_closures IS 'Closed Slot Lottery weeks (Wednesday start). A closed week is final: its days are never recalculated. No direct access.';
CREATE TRIGGER trg_lottery_week_closures_immutable BEFORE UPDATE OR DELETE ON public.lottery_week_closures
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_immutable();

-- A week is closed by its closure record, or as soon as the Thursday after it
-- (or any later business day) has been closed, even before the record is written.
CREATE FUNCTION lottery_private.slot_week_closed(_casino_id uuid, _week_start date)
RETURNS boolean LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.lottery_week_closures w
                  WHERE w.casino_id = _casino_id AND w.kind = 'slot' AND w.week_start = _week_start)
      OR EXISTS (SELECT 1 FROM public.business_day_closures b
                  WHERE b.casino_id = _casino_id AND b.business_date >= _week_start + 8)
$$;

CREATE FUNCTION lottery_private.autoclose_slot_weeks(_casino_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_cutover date;
  v_last date;
BEGIN
  SELECT c.cutover_business_date INTO v_cutover
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id;
  SELECT max(b.business_date) INTO v_last
    FROM public.business_day_closures b WHERE b.casino_id = _casino_id;
  IF v_cutover IS NULL OR v_last IS NULL THEN RETURN; END IF;
  INSERT INTO public.lottery_week_closures (casino_id, kind, week_start, closed_at, mode)
  SELECT _casino_id, 'slot', g.w::date,
         COALESCE((SELECT min(b.closed_at) FROM public.business_day_closures b
                    WHERE b.casino_id = _casino_id AND b.business_date >= g.w::date + 8), now()),
         'auto'
    FROM generate_series(lottery_private.slot_week_start(v_cutover)::timestamp,
                         lottery_private.slot_week_start(v_last - 8)::timestamp, interval '7 days') AS g(w)
  ON CONFLICT (casino_id, kind, week_start) DO NOTHING;
END $$;

CREATE FUNCTION lottery_private.slot_open_weeks_json(_casino_id uuid, _today date, _cutover date)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'start', x.w, 'end', x.w + 6,
           'recorded_days', (SELECT count(*) FROM public.lottery_daily_runs r
                              WHERE r.casino_id = _casino_id AND r.kind = 'slot' AND r.superseded_at IS NULL
                                AND r.business_date >= x.w AND r.business_date <= x.w + 6)) ORDER BY x.w), '[]'::jsonb)
    FROM (SELECT g.w::date AS w
            FROM generate_series(lottery_private.slot_week_start(_cutover)::timestamp,
                                 lottery_private.slot_week_start(_today)::timestamp, interval '7 days') AS g(w)) x
   WHERE NOT lottery_private.slot_week_closed(_casino_id, x.w)
$$;

CREATE OR REPLACE FUNCTION lottery_private.tg_run_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.casino_id <> OLD.casino_id OR NEW.kind <> OLD.kind
     OR NEW.business_date <> OLD.business_date OR NEW.rule_version_id <> OLD.rule_version_id
     OR NEW.recalculated_from_run_id IS DISTINCT FROM OLD.recalculated_from_run_id THEN
    RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
  END IF;
  -- A replaced calculation never changes again.
  IF OLD.superseded_at IS NOT NULL THEN
    RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
  END IF;
  -- Replacing a calculation: Slot only, only while its week is open, and
  -- nothing else on the record may change in the same step.
  IF NEW.superseded_at IS NOT NULL THEN
    IF OLD.kind <> 'slot'
       OR lottery_private.slot_week_closed(OLD.casino_id, lottery_private.slot_week_start(OLD.business_date)) THEN
      RAISE EXCEPTION 'lottery_week_closed' USING ERRCODE = '42501';
    END IF;
    IF (to_jsonb(NEW) - 'superseded_at' - 'superseded_by') IS DISTINCT FROM (to_jsonb(OLD) - 'superseded_at' - 'superseded_by') THEN
      RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.superseded_by IS NOT NULL THEN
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

-- ── recalculating the open week(s) ─────────────────────────────────
-- Uses the newest saved Slot amounts for every recorded day of every open
-- week (never before the cutover). Each day is recalculated on its own from
-- the Handle recorded for that day; days already on these amounts are left.
CREATE FUNCTION lottery_private.slot_recalculate_open_weeks(_casino_id uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_cutover date;
  v_today date;
  v_from date;
  v_latest public.lottery_rule_versions%ROWTYPE;
  v_cur public.lottery_rule_versions%ROWTYPE;
  v_d date;
  v_run public.lottery_daily_runs%ROWTYPE;
  v_new uuid;
  v_days integer := 0;
BEGIN
  -- One recalculation or close at a time per casino.
  SELECT c.cutover_business_date INTO v_cutover
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id FOR UPDATE;
  IF v_cutover IS NULL THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  PERFORM lottery_private.autoclose_slot_weeks(_casino_id);
  v_today := public.get_current_business_date(_casino_id);

  SELECT min(g.w::date) INTO v_from
    FROM generate_series(lottery_private.slot_week_start(v_cutover)::timestamp,
                         lottery_private.slot_week_start(v_today)::timestamp, interval '7 days') AS g(w)
   WHERE NOT lottery_private.slot_week_closed(_casino_id, g.w::date);
  IF v_from IS NULL THEN
    RETURN jsonb_build_object('casino_id', _casino_id, 'from', NULL, 'recalculated_days', 0);
  END IF;
  v_from := GREATEST(v_from, v_cutover);

  SELECT * INTO v_latest FROM public.lottery_rule_versions v
   WHERE v.id = lottery_private.rule_for(_casino_id, 'slot', 'infinity'::date);
  IF v_latest.id IS NULL THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;

  -- Versions are never edited: add the newest amounts at every date from which
  -- other amounts would still apply, so every day from v_from uses them.
  FOR v_d IN
    SELECT DISTINCT x.d FROM (
      SELECT v_from AS d
      UNION ALL
      SELECT v.effective_business_date FROM public.lottery_rule_versions v
       WHERE v.casino_id = _casino_id AND v.kind = 'slot' AND v.effective_business_date > v_from
    ) x ORDER BY x.d
  LOOP
    SELECT * INTO v_cur FROM public.lottery_rule_versions v
     WHERE v.id = lottery_private.rule_for(_casino_id, 'slot', v_d);
    IF v_cur.id IS NULL OR v_cur.slot_handle_per_ticket <> v_latest.slot_handle_per_ticket
       OR v_cur.slot_round_up_from <> v_latest.slot_round_up_from THEN
      INSERT INTO public.lottery_rule_versions
        (casino_id, kind, effective_business_date, slot_handle_per_ticket, slot_round_up_from, created_by)
      VALUES (_casino_id, 'slot', v_d, v_latest.slot_handle_per_ticket, v_latest.slot_round_up_from, auth.uid());
    END IF;
  END LOOP;

  FOR v_run IN
    SELECT r.* FROM public.lottery_daily_runs r
      JOIN public.lottery_rule_versions v ON v.id = r.rule_version_id
     WHERE r.casino_id = _casino_id AND r.kind = 'slot' AND r.superseded_at IS NULL
       AND r.business_date >= v_from
       AND NOT lottery_private.slot_week_closed(_casino_id, lottery_private.slot_week_start(r.business_date))
       AND (v.slot_handle_per_ticket <> v_latest.slot_handle_per_ticket
            OR v.slot_round_up_from <> v_latest.slot_round_up_from)
     ORDER BY r.business_date
       FOR UPDATE OF r
  LOOP
    UPDATE public.lottery_daily_runs r
       SET superseded_at = now(), superseded_by = auth.uid()
     WHERE r.id = v_run.id;
    INSERT INTO public.lottery_daily_runs
      (casino_id, kind, business_date, rule_version_id, day_closed_at, recalculated_from_run_id)
    VALUES (_casino_id, 'slot', v_run.business_date,
            lottery_private.rule_for(_casino_id, 'slot', v_run.business_date), v_run.day_closed_at, v_run.id)
    RETURNING id INTO v_new;

    IF v_run.status = 'frozen' THEN
      INSERT INTO public.lottery_daily_entries
        (run_id, casino_id, kind, business_date, subject_id, subject_ref, display_name, amount, tickets)
      SELECT v_new, e.casino_id, 'slot', e.business_date, e.subject_id, e.subject_ref, e.display_name, e.amount,
             lottery_private.tickets(e.amount, v_latest.slot_handle_per_ticket, v_latest.slot_round_up_from)
        FROM public.lottery_daily_entries e WHERE e.run_id = v_run.id;
      -- Same fingerprint serialization as finalize_run / frozen_source_fingerprint.
      UPDATE public.lottery_daily_runs r
         SET status = 'frozen', frozen_at = now(), pending_reason = NULL,
             attempts = 1, last_attempt_at = now(), source_as_of = v_run.source_as_of,
             source_rows = e.n, total_tickets = e.t, source_fingerprint = e.fp,
             source_changed_at = v_run.source_changed_at,
             source_changed_fingerprint = v_run.source_changed_fingerprint
        FROM (
          SELECT count(*)::bigint AS n, COALESCE(sum(x.tickets), 0)::bigint AS t,
                 md5(COALESCE(string_agg(x.subject_id::text || ':' || trim_scale(x.amount)::text, ',' ORDER BY x.subject_id), '')) AS fp
            FROM public.lottery_daily_entries x WHERE x.run_id = v_new
        ) e
       WHERE r.id = v_new;
      v_days := v_days + 1;
    ELSE
      -- A day still waiting for its slot data simply waits under the new amounts.
      BEGIN
        PERFORM lottery_private.finalize_run(v_new);
      EXCEPTION WHEN OTHERS THEN
        UPDATE public.lottery_daily_runs r
           SET pending_reason = 'error', attempts = r.attempts + 1, last_attempt_at = now()
         WHERE r.id = v_new AND r.status <> 'frozen';
      END;
    END IF;
  END LOOP;

  RETURN jsonb_build_object('casino_id', _casino_id, 'from', v_from, 'recalculated_days', v_days);
END $$;


-- ── existing functions: ignore replaced calculations ───────────────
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
  -- A replaced calculation is history: it is never recorded or changed again.
  IF v_run.superseded_at IS NOT NULL THEN RETURN 'superseded'; END IF;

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

CREATE OR REPLACE FUNCTION lottery_private.queue_day(_casino_id uuid, _date date, _only_kind text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_cutover date;
  v_kind text;
  v_rule uuid;
  v_run uuid;
BEGIN
  SELECT c.cutover_business_date INTO v_cutover
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id;
  IF v_cutover IS NULL OR _date < v_cutover THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.business_day_closures b
                  WHERE b.casino_id = _casino_id AND b.business_date = _date) THEN
    RETURN;
  END IF;
  FOREACH v_kind IN ARRAY ARRAY['slot', 'live'] LOOP
    CONTINUE WHEN _only_kind IS NOT NULL AND _only_kind <> v_kind;
    v_rule := lottery_private.rule_for(_casino_id, v_kind, _date);
    CONTINUE WHEN v_rule IS NULL;
    INSERT INTO public.lottery_daily_runs (casino_id, kind, business_date, rule_version_id)
    VALUES (_casino_id, v_kind, _date, v_rule)
    ON CONFLICT (casino_id, kind, business_date) WHERE superseded_at IS NULL DO NOTHING;
    SELECT r.id INTO v_run FROM public.lottery_daily_runs r
     WHERE r.casino_id = _casino_id AND r.kind = v_kind AND r.business_date = _date
       AND r.superseded_at IS NULL;
    BEGIN
      PERFORM lottery_private.finalize_run(v_run);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.lottery_daily_runs r
         SET pending_reason = 'error', attempts = r.attempts + 1, last_attempt_at = now()
       WHERE r.id = v_run AND r.status <> 'frozen';
    END;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.tg_lottery_queue_on_day_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    PERFORM lottery_private.queue_day(NEW.casino_id, NEW.business_date);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lottery daily ledger: could not queue % %: %', NEW.casino_id, NEW.business_date, SQLERRM;
  END;
  BEGIN
    PERFORM lottery_private.autoclose_slot_weeks(NEW.casino_id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lottery daily ledger: could not close slot weeks for %: %', NEW.casino_id, SQLERRM;
  END;
  RETURN NEW;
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
  -- Close Slot weeks whose Thursday has been closed (backstop for the day-close hook).
  FOR v_rec IN SELECT c.casino_id FROM public.lottery_ledger_cutovers c LOOP
    BEGIN
      PERFORM lottery_private.autoclose_slot_weeks(v_rec.casino_id);
    EXCEPTION WHEN OTHERS THEN v_errors := v_errors + 1;
    END;
  END LOOP;

  FOR v_rec IN
    SELECT b.casino_id, b.business_date
      FROM public.lottery_ledger_cutovers c
      JOIN public.business_day_closures b
        ON b.casino_id = c.casino_id AND b.business_date >= c.cutover_business_date
     WHERE (SELECT count(*) FROM public.lottery_daily_runs r
             WHERE r.casino_id = b.casino_id AND r.business_date = b.business_date
               AND r.superseded_at IS NULL) < 2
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
     WHERE r.status <> 'frozen' AND r.superseded_at IS NULL ORDER BY r.business_date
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
     WHERE r.status = 'frozen' AND r.source_changed_at IS NULL AND r.superseded_at IS NULL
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

CREATE OR REPLACE FUNCTION public.lottery_day_retry(_casino_id uuid, _kind text, _business_date date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_status text;
BEGIN
  PERFORM lottery_private.assert_writer(_casino_id);
  IF _kind IS NULL OR _kind NOT IN ('slot', 'live') OR _business_date IS NULL THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  PERFORM lottery_private.queue_day(_casino_id, _business_date, _kind);
  SELECT r.status INTO v_status FROM public.lottery_daily_runs r
   WHERE r.casino_id = _casino_id AND r.kind = _kind AND r.business_date = _business_date
     AND r.superseded_at IS NULL;
  RETURN jsonb_build_object('casino_id', _casino_id, 'kind', _kind, 'business_date', _business_date, 'status', v_status);
END $$;

CREATE OR REPLACE FUNCTION lottery_private.rules_json(_casino_id uuid, _kind text)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_scope record;
  v_current uuid;
  v_latest uuid;
BEGIN
  SELECT * INTO v_scope FROM lottery_private.report_scope(_casino_id, _kind);
  v_current := lottery_private.rule_for(_casino_id, _kind, v_scope.business_date_today);
  v_latest := lottery_private.rule_for(_casino_id, _kind, 'infinity'::date);
  RETURN jsonb_build_object(
    'min_date', v_scope.min_date,
    'depth', v_scope.depth,
    'current', lottery_private.rule_json(v_current),
    -- After an open-week recalculation the current Slot amounts can already equal
    -- the newest saved ones: that is not a pending change.
    'scheduled', CASE
      WHEN v_latest IS NOT DISTINCT FROM v_current THEN NULL
      WHEN _kind = 'slot' AND (lottery_private.rule_json(v_latest) - 'id' - 'effective_business_date' - 'saved_at')
             = (lottery_private.rule_json(v_current) - 'id' - 'effective_business_date' - 'saved_at') THEN NULL
      ELSE lottery_private.rule_json(v_latest) END);
END $$;

CREATE OR REPLACE FUNCTION public.lottery_rules_get(_casino_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_scope record;
  v_cut public.lottery_ledger_cutovers%ROWTYPE;
BEGIN
  SELECT * INTO v_scope FROM lottery_private.report_scope(_casino_id, 'slot');
  SELECT * INTO v_cut FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  RETURN jsonb_build_object(
    'casino_id', _casino_id,
    'contract_version', 3,
    -- Older app builds read this key; 3 tells them to refresh instead of calculating.
    'slot_report_version', 3,
    'can_write', v_scope.can_write,
    'business_date_today', v_scope.business_date_today,
    'cutover_business_date', v_cut.cutover_business_date,
    'next_effective_business_date', GREATEST(v_scope.business_date_today + 1, v_cut.cutover_business_date),
    'legacy', jsonb_build_object(
      'slot_handle_per_ticket', v_cut.legacy_slot_handle_per_ticket,
      'live_loss_per_ticket', v_cut.legacy_live_loss_per_ticket,
      'live_win_per_ticket', v_cut.legacy_live_win_per_ticket,
      'live_round_up_from', v_cut.legacy_live_round_up_from),
    'slot_open_weeks', lottery_private.slot_open_weeks_json(_casino_id, v_scope.business_date_today, v_cut.cutover_business_date),
    'slot', lottery_private.rules_json(_casino_id, 'slot'),
    'live', lottery_private.rules_json(_casino_id, 'live'));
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
  v_week jsonb;
  v_closed boolean;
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
        WHERE r.casino_id = _casino_id AND r.kind = _kind AND r.business_date = v_today
          AND r.superseded_at IS NULL) THEN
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
         AND r.superseded_at IS NULL
    ) x;

  WITH cells AS (
    -- frozen daily records
    SELECT e.subject_id, e.subject_ref, e.display_name, e.business_date AS d, 'closed'::text AS state,
           e.amount, e.tickets
      FROM public.lottery_daily_entries e
      JOIN public.lottery_daily_runs r ON r.id = e.run_id AND r.status = 'frozen' AND r.superseded_at IS NULL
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

  -- Slot week status: only for exactly one Wednesday–Tuesday week with daily records.
  IF _kind = 'slot' AND _to - _from = 7 AND EXTRACT(dow FROM _from)::integer = 3
     AND _from + 6 >= v_cut.cutover_business_date THEN
    v_closed := lottery_private.slot_week_closed(_casino_id, _from);
    v_week := jsonb_build_object(
      'start', _from,
      'state', CASE WHEN v_closed THEN 'closed' ELSE 'open' END,
      'closed_at', CASE WHEN v_closed THEN COALESCE(
        (SELECT w.closed_at FROM public.lottery_week_closures w
          WHERE w.casino_id = _casino_id AND w.kind = 'slot' AND w.week_start = _from),
        (SELECT min(b.closed_at) FROM public.business_day_closures b
          WHERE b.casino_id = _casino_id AND b.business_date >= _from + 8)) END,
      'closed_mode', CASE WHEN v_closed THEN COALESCE(
        (SELECT w.mode FROM public.lottery_week_closures w
          WHERE w.casino_id = _casino_id AND w.kind = 'slot' AND w.week_start = _from), 'auto') END,
      'closed_by', (SELECT p.display_name FROM public.lottery_week_closures w
                      JOIN public.profiles p ON p.user_id = w.closed_by
                     WHERE w.casino_id = _casino_id AND w.kind = 'slot' AND w.week_start = _from LIMIT 1),
      'can_close', v_scope.can_write AND NOT v_closed AND EXISTS (
        SELECT 1 FROM public.business_day_closures b
         WHERE b.casino_id = _casino_id AND b.business_date = _from + 6),
      'can_recalculate', v_scope.can_write AND NOT v_closed AND EXISTS (
        SELECT 1 FROM public.lottery_daily_runs r
         WHERE r.casino_id = _casino_id AND r.kind = 'slot' AND r.superseded_at IS NULL
           AND r.business_date >= _from AND r.business_date < _to));
  END IF;

  RETURN jsonb_build_object(
    'contract_version', 3,
    'week', v_week,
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

-- ── saving Slot amounts, optionally recalculating the open week(s) ──
DROP FUNCTION public.lottery_slot_rules_schedule(uuid, numeric, numeric);
CREATE FUNCTION public.lottery_slot_rules_schedule(_casino_id uuid, _handle_per_ticket numeric, _round_up_from numeric, _recalculate_open_weeks boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_effective date;
  v_latest public.lottery_rule_versions%ROWTYPE;
  v_result jsonb;
BEGIN
  PERFORM lottery_private.assert_writer(_casino_id);
  IF _handle_per_ticket IS NULL OR _handle_per_ticket <> trunc(_handle_per_ticket)
     OR _handle_per_ticket < 1 OR _handle_per_ticket > 1000000000000 THEN
    RAISE EXCEPTION 'invalid_handle_per_ticket' USING ERRCODE = '22023';
  END IF;
  IF _round_up_from IS NULL OR _round_up_from <> trunc(_round_up_from)
     OR _round_up_from < 1 OR _round_up_from > _handle_per_ticket THEN
    RAISE EXCEPTION 'invalid_slot_round_up_from' USING ERRCODE = '22023';
  END IF;
  SELECT GREATEST(public.get_current_business_date(_casino_id) + 1, c.cutover_business_date) INTO v_effective
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id FOR SHARE;
  IF v_effective IS NULL THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_latest FROM public.lottery_rule_versions v
   WHERE v.id = lottery_private.rule_for(_casino_id, 'slot', 'infinity'::date);
  IF v_latest.id IS NULL OR v_latest.slot_handle_per_ticket <> _handle_per_ticket::bigint
     OR v_latest.slot_round_up_from <> _round_up_from::bigint THEN
    INSERT INTO public.lottery_rule_versions
      (casino_id, kind, effective_business_date, slot_handle_per_ticket, slot_round_up_from, created_by)
    VALUES (_casino_id, 'slot', v_effective, _handle_per_ticket::bigint, _round_up_from::bigint, auth.uid());
  END IF;
  IF COALESCE(_recalculate_open_weeks, false) THEN
    v_result := lottery_private.slot_recalculate_open_weeks(_casino_id);
  END IF;
  RETURN public.lottery_rules_get(_casino_id)
    || jsonb_build_object('recalculated_days', COALESCE((v_result ->> 'recalculated_days')::integer, 0));
END $$;

-- Recalculate the open Slot week(s) with the newest saved amounts.
CREATE FUNCTION public.lottery_slot_week_recalculate(_casino_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_writer(_casino_id);
  RETURN lottery_private.slot_recalculate_open_weeks(_casino_id);
END $$;

-- Close a Slot week by hand once its last day (Tuesday) has been closed.
CREATE FUNCTION public.lottery_slot_week_close(_casino_id uuid, _week_start date)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_cutover date;
BEGIN
  PERFORM lottery_private.assert_writer(_casino_id);
  IF _week_start IS NULL OR EXTRACT(dow FROM _week_start)::integer <> 3 THEN
    RAISE EXCEPTION 'invalid_period' USING ERRCODE = '22023';
  END IF;
  SELECT c.cutover_business_date INTO v_cutover
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id FOR UPDATE;
  IF v_cutover IS NULL THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  PERFORM lottery_private.autoclose_slot_weeks(_casino_id);
  IF lottery_private.slot_week_closed(_casino_id, _week_start) THEN
    RAISE EXCEPTION 'lottery_week_closed' USING ERRCODE = '42501';
  END IF;
  IF _week_start + 6 < v_cutover OR NOT EXISTS (
       SELECT 1 FROM public.business_day_closures b
        WHERE b.casino_id = _casino_id AND b.business_date = _week_start + 6) THEN
    RAISE EXCEPTION 'lottery_week_not_complete' USING ERRCODE = '22023';
  END IF;
  INSERT INTO public.lottery_week_closures (casino_id, kind, week_start, closed_by, mode)
  VALUES (_casino_id, 'slot', _week_start, auth.uid(), 'manual');
  RETURN jsonb_build_object('casino_id', _casino_id, 'week_start', _week_start, 'state', 'closed');
END $$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lottery_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.lottery_slot_rules_schedule(uuid, numeric, numeric, boolean) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_slot_week_recalculate(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_slot_week_close(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lottery_slot_rules_schedule(uuid, numeric, numeric, boolean) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_slot_week_recalculate(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_slot_week_close(uuid, date) TO authenticated, service_role;