-- Lottery daily ledger (Tips & Bonuses: Live Lottery / Slot Lottery).
--
-- From each casino's cutover business date onward, every completed business day
-- is frozen once into an analytical ledger. These rows are calculation records
-- only: they are not Club lottery sales, issued tickets, payments or prizes.
-- Days before the cutover are never written here; reports show them as a
-- labelled historical calculation with the rules pinned at activation.
-- Raw ACE / transaction RLS, module permissions and saved role records are unchanged.

-- ── tables ─────────────────────────────────────────────────────────
CREATE TABLE public.lottery_ledger_cutovers (
  casino_id uuid PRIMARY KEY REFERENCES public.casinos(id),
  cutover_business_date date NOT NULL,
  legacy_slot_handle_per_ticket bigint NOT NULL CHECK (legacy_slot_handle_per_ticket >= 1),
  legacy_live_loss_per_ticket bigint NOT NULL CHECK (legacy_live_loss_per_ticket >= 1),
  legacy_live_win_per_ticket bigint NOT NULL CHECK (legacy_live_win_per_ticket >= 1),
  legacy_live_round_up_from bigint NOT NULL CHECK (legacy_live_round_up_from >= 1),
  activated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.lottery_ledger_cutovers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lottery_ledger_cutovers TO service_role;
ALTER TABLE public.lottery_ledger_cutovers ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_ledger_cutovers IS 'First business date of the lottery daily ledger per casino, set once at activation, plus the pre-cutover (historical calculation) rules. No direct access.';

CREATE TABLE public.lottery_rule_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  kind text NOT NULL CHECK (kind IN ('slot', 'live')),
  effective_business_date date NOT NULL,
  slot_handle_per_ticket bigint,
  slot_round_up_from bigint,
  live_loss_per_ticket bigint,
  live_win_per_ticket bigint,
  live_round_up_from bigint,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lottery_rule_versions_valid CHECK (
    (kind = 'slot'
      AND slot_handle_per_ticket BETWEEN 1 AND 1000000000000
      AND slot_round_up_from BETWEEN 1 AND slot_handle_per_ticket
      AND live_loss_per_ticket IS NULL AND live_win_per_ticket IS NULL AND live_round_up_from IS NULL)
    OR
    (kind = 'live'
      AND live_loss_per_ticket BETWEEN 1 AND 1000000000000
      AND live_win_per_ticket BETWEEN 1 AND 1000000000000
      AND live_round_up_from >= 1
      AND live_round_up_from <= live_loss_per_ticket
      AND live_round_up_from <= live_win_per_ticket
      AND slot_handle_per_ticket IS NULL AND slot_round_up_from IS NULL)
  )
);
CREATE INDEX lottery_rule_versions_lookup_idx
  ON public.lottery_rule_versions (casino_id, kind, effective_business_date DESC, seq DESC);
REVOKE ALL ON public.lottery_rule_versions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lottery_rule_versions TO service_role;
ALTER TABLE public.lottery_rule_versions ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_rule_versions IS 'Immutable lottery amounts per casino and kind. A version applies from its effective business date; the newest version on or before a day is pinned to that day. No direct access.';

CREATE TABLE public.lottery_daily_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  kind text NOT NULL CHECK (kind IN ('slot', 'live')),
  business_date date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'incomplete', 'frozen')),
  rule_version_id uuid NOT NULL REFERENCES public.lottery_rule_versions(id),
  queued_at timestamptz NOT NULL DEFAULT now(),
  day_closed_at timestamptz,
  attempts integer NOT NULL DEFAULT 0,
  last_attempt_at timestamptz,
  pending_reason text,
  frozen_at timestamptz,
  source_as_of timestamptz,
  source_fingerprint text,
  source_rows integer,
  total_tickets integer,
  source_changed_at timestamptz,
  source_changed_fingerprint text,
  CONSTRAINT lottery_daily_runs_day_key UNIQUE (casino_id, kind, business_date),
  CONSTRAINT lottery_daily_runs_frozen_complete CHECK (
    status <> 'frozen'
    OR (frozen_at IS NOT NULL AND source_fingerprint IS NOT NULL AND source_rows IS NOT NULL AND total_tickets IS NOT NULL)
  )
);
CREATE INDEX lottery_daily_runs_rule_version_idx ON public.lottery_daily_runs (rule_version_id);
CREATE INDEX lottery_daily_runs_open_idx ON public.lottery_daily_runs (business_date) WHERE status <> 'frozen';
REVOKE ALL ON public.lottery_daily_runs FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lottery_daily_runs TO service_role;
ALTER TABLE public.lottery_daily_runs ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_daily_runs IS 'One lottery calculation per casino, kind and completed business day, with the pinned rule version and the frozen source fingerprint. No direct access.';

CREATE TABLE public.lottery_daily_entries (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES public.lottery_daily_runs(id),
  casino_id uuid NOT NULL REFERENCES public.casinos(id),
  kind text NOT NULL CHECK (kind IN ('slot', 'live')),
  business_date date NOT NULL,
  -- slot: ACE identity id; live: player id. Profiles are never merged by name.
  subject_id uuid NOT NULL,
  subject_ref text,
  display_name text NOT NULL,
  -- slot: recorded Handle; live: player result (OUT − IN) in TZS.
  amount numeric NOT NULL,
  in_amount numeric,
  out_amount numeric,
  tickets integer NOT NULL CHECK (tickets >= 0),
  CONSTRAINT lottery_daily_entries_subject_key UNIQUE (run_id, subject_id),
  CONSTRAINT lottery_daily_entries_slot_handle CHECK (kind <> 'slot' OR amount >= 0)
);
CREATE INDEX lottery_daily_entries_day_idx ON public.lottery_daily_entries (casino_id, kind, business_date);
REVOKE ALL ON public.lottery_daily_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lottery_daily_entries TO service_role;
ALTER TABLE public.lottery_daily_entries ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.lottery_daily_entries IS 'Frozen per-profile lottery result of one completed business day. Calculation records only: not ticket sales, payments or prizes. No direct access.';

COMMENT ON TABLE public.lottery_report_rules IS 'DEPRECATED: replaced by lottery_rule_versions (versioned, effective by business date).';

-- ── immutability ───────────────────────────────────────────────────
CREATE FUNCTION lottery_private.tg_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'lottery_record_immutable' USING ERRCODE = '42501';
END $$;

CREATE FUNCTION lottery_private.tg_run_guard() RETURNS trigger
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

CREATE FUNCTION lottery_private.tg_entry_guard() RETURNS trigger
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

CREATE TRIGGER trg_lottery_cutovers_immutable BEFORE UPDATE OR DELETE ON public.lottery_ledger_cutovers
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_immutable();
CREATE TRIGGER trg_lottery_rule_versions_immutable BEFORE UPDATE OR DELETE ON public.lottery_rule_versions
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_immutable();
CREATE TRIGGER trg_lottery_daily_runs_no_delete BEFORE DELETE ON public.lottery_daily_runs
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_immutable();
CREATE TRIGGER trg_lottery_daily_runs_guard BEFORE UPDATE ON public.lottery_daily_runs
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_run_guard();
CREATE TRIGGER trg_lottery_daily_entries_immutable BEFORE UPDATE OR DELETE ON public.lottery_daily_entries
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_immutable();
CREATE TRIGGER trg_lottery_daily_entries_guard BEFORE INSERT ON public.lottery_daily_entries
  FOR EACH ROW EXECUTE FUNCTION lottery_private.tg_entry_guard();

-- ── pure rules ─────────────────────────────────────────────────────
-- floor(amount / unit) + 1 more when the remainder reaches the round-up amount.
-- An unknown amount stays unknown (NULL), never zero.
CREATE FUNCTION lottery_private.tickets(_amount numeric, _unit bigint, _round_up_from bigint)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE
    WHEN _amount IS NULL OR _unit IS NULL OR _round_up_from IS NULL OR _unit < 1 OR _amount < 0 THEN NULL
    ELSE (floor(_amount / _unit)
          + CASE WHEN _amount - floor(_amount / _unit) * _unit >= _round_up_from THEN 1 ELSE 0 END)::integer
  END
$$;

-- Live: the player's day result decides which amount applies; no multiplier.
CREATE FUNCTION lottery_private.live_tickets(_result numeric, _loss bigint, _win bigint, _round_up_from bigint)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT lottery_private.tickets(abs(_result), CASE WHEN _result < 0 THEN _loss ELSE _win END, _round_up_from)
$$;

-- ── sources (one business day, one casino) ─────────────────────────
CREATE FUNCTION lottery_private.slot_source(_casino_id uuid, _date date)
RETURNS TABLE (subject_id uuid, subject_ref text, display_name text, amount numeric, updated_at timestamptz)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT d.identity_id, i.ace_player_id, COALESCE(NULLIF(btrim(i.ace_name), ''), '—'),
         d.handle_amount, d.updated_at
    FROM public.ace_player_daily d
    JOIN public.player_ace_identities i ON i.id = d.identity_id AND i.casino_id = d.casino_id
   WHERE d.casino_id = _casino_id AND d.business_date = _date
$$;

-- transactions.amount is already TZS. IN = buy/in, OUT = cashout/out.
CREATE FUNCTION lottery_private.live_source(_casino_id uuid, _date date)
RETURNS TABLE (subject_id uuid, display_name text, in_amount numeric, out_amount numeric, amount numeric)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT t.player_id,
         COALESCE(NULLIF(btrim(
           COALESCE(max(p.last_name), '') || ' ' || COALESCE(max(p.first_name), '')
           || CASE WHEN COALESCE(max(p.nickname), '') <> '' THEN ' "' || max(p.nickname) || '"' ELSE '' END), ''), '—'),
         COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('buy', 'in')), 0),
         COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('cashout', 'out')), 0),
         COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('cashout', 'out')), 0)
           - COALESCE(sum(t.amount) FILTER (WHERE t.type::text IN ('buy', 'in')), 0)
    FROM public.transactions t
    LEFT JOIN public.players p ON p.id = t.player_id
   WHERE t.casino_id = _casino_id
     AND t.player_id IS NOT NULL
     AND t.cancelled_at IS NULL
     AND t.type::text IN ('buy', 'in', 'cashout', 'out')
     AND (t.business_date = _date
          OR (t.business_date IS NULL AND public.business_date_of(t.created_at) = _date))
   GROUP BY t.player_id
$$;

CREATE FUNCTION lottery_private.source_fingerprint(_casino_id uuid, _kind text, _date date)
RETURNS text LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT md5(COALESCE(string_agg(s.subject_id::text || ':' || COALESCE(round(s.amount, 2)::text, 'unknown'),
                                 ',' ORDER BY s.subject_id), ''))
    FROM (
      SELECT x.subject_id, x.amount FROM lottery_private.slot_source(_casino_id, _date) x WHERE _kind = 'slot'
      UNION ALL
      SELECT y.subject_id, y.amount FROM lottery_private.live_source(_casino_id, _date) y WHERE _kind = 'live'
    ) s
$$;

-- Newest version that applies on a business day.
CREATE FUNCTION lottery_private.rule_for(_casino_id uuid, _kind text, _date date)
RETURNS uuid LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT v.id FROM public.lottery_rule_versions v
   WHERE v.casino_id = _casino_id AND v.kind = _kind AND v.effective_business_date <= _date
   ORDER BY v.effective_business_date DESC, v.seq DESC
   LIMIT 1
$$;

CREATE FUNCTION lottery_private.rule_json(_rule_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
           'id', v.id,
           'effective_business_date', v.effective_business_date,
           'handle_per_ticket', v.slot_handle_per_ticket,
           'loss_per_ticket', v.live_loss_per_ticket,
           'win_per_ticket', v.live_win_per_ticket,
           'round_up_from', COALESCE(v.slot_round_up_from, v.live_round_up_from),
           'saved_at', CASE WHEN v.created_by IS NOT NULL THEN v.created_at END))
    FROM public.lottery_rule_versions v WHERE v.id = _rule_id
$$;

-- ── freezing one completed day ─────────────────────────────────────
-- Idempotent and atomic: the run row is locked, a frozen run is never touched
-- again, and either the whole day is written or nothing is.
CREATE FUNCTION lottery_private.finalize_run(_run_id uuid)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_run public.lottery_daily_runs%ROWTYPE;
  v_rule public.lottery_rule_versions%ROWTYPE;
  v_closed timestamptz;
  v_rows integer;
  v_bad integer;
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
      SELECT count(*)::integer AS n, COALESCE(sum(x.tickets), 0)::integer AS t,
             md5(COALESCE(string_agg(x.subject_id::text || ':' || round(x.amount, 2)::text, ',' ORDER BY x.subject_id), '')) AS fp
        FROM public.lottery_daily_entries x WHERE x.run_id = v_run.id
    ) e
   WHERE r.id = v_run.id;
  RETURN 'frozen';
END $$;

-- Queue a completed day (pins the rule version) and try to freeze it. A failed
-- freeze leaves the day queued; nothing here may fail the caller.
CREATE FUNCTION lottery_private.queue_day(_casino_id uuid, _date date, _only_kind text DEFAULT NULL)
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
    ON CONFLICT (casino_id, kind, business_date) DO NOTHING;
    SELECT r.id INTO v_run FROM public.lottery_daily_runs r
     WHERE r.casino_id = _casino_id AND r.kind = v_kind AND r.business_date = _date;
    BEGIN
      PERFORM lottery_private.finalize_run(v_run);
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.lottery_daily_runs r
         SET pending_reason = 'error', attempts = r.attempts + 1, last_attempt_at = now()
       WHERE r.id = v_run AND r.status <> 'frozen';
    END;
  END LOOP;
END $$;

-- Business-day close hook. A lottery problem must never block closing the day.
CREATE FUNCTION public.tg_lottery_queue_on_day_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    PERFORM lottery_private.queue_day(NEW.casino_id, NEW.business_date);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lottery daily ledger: could not queue % %: %', NEW.casino_id, NEW.business_date, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_lottery_queue_on_day_close() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_lottery_queue_on_day_close AFTER INSERT ON public.business_day_closures
  FOR EACH ROW EXECUTE FUNCTION public.tg_lottery_queue_on_day_close();

-- Scheduled backstop: queue closed days that were missed, retry waiting days,
-- and flag (never rewrite) frozen days whose recorded source later changed.
CREATE FUNCTION public.lottery_process_pending() RETURNS jsonb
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
    SELECT r.id, r.casino_id, r.kind, r.business_date, r.source_fingerprint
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
REVOKE ALL ON FUNCTION public.lottery_process_pending() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lottery_process_pending() TO service_role;

-- ── report-specific authorization ──────────────────────────────────
-- Everyone who already has the module and the casino sees complete draw weeks:
-- the current and the latest complete one. Manager / Shift Manager reach back
-- 30 business dates. A broader saved history permission is kept for the other
-- roles whose financial ceiling allows it. Super Admin is unrestricted.
CREATE FUNCTION lottery_private.report_scope(_casino_id uuid, _kind text)
RETURNS TABLE (business_date_today date, min_date date, depth text, can_write boolean)
LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_week_start date;
  v_horizon public.day_horizon;
  v_module_write boolean;
BEGIN
  IF _kind IS NULL OR _kind NOT IN ('slot', 'live') THEN
    RAISE EXCEPTION 'invalid_kind' USING ERRCODE = '22023';
  END IF;
  PERFORM lottery_private.assert_access(_casino_id, false);
  business_date_today := public.get_current_business_date(_casino_id);

  IF public.has_role(v_uid, 'super_admin'::public.app_role) THEN
    min_date := NULL; depth := 'all'; can_write := true;
    RETURN NEXT; RETURN;
  END IF;

  -- Slot weeks start on Wednesday (3), Live weeks on Friday (5).
  v_week_start := business_date_today
    - ((EXTRACT(dow FROM business_date_today)::integer - CASE _kind WHEN 'slot' THEN 3 ELSE 5 END + 7) % 7);
  min_date := v_week_start - 7;
  depth := 'week';

  IF EXISTS (SELECT 1 FROM public.user_roles r
              WHERE r.user_id = v_uid AND r.role::text IN ('manager', 'shift_manager')) THEN
    min_date := LEAST(min_date, business_date_today - 29);
    depth := '30d';
  END IF;

  SELECT e.day_horizon, e.can_write INTO v_horizon, v_module_write
    FROM public.effective_module_perms(v_uid) e WHERE e.module_key = 'tips_and_bonuses';
  IF EXISTS (SELECT 1 FROM public.user_roles r
              WHERE r.user_id = v_uid
                AND r.role::text IN ('boss', 'general_manager', 'finance_manager', 'surveillance')) THEN
    IF v_horizon = 'all' THEN
      min_date := NULL; depth := 'all';
    ELSIF v_horizon = '30d' THEN
      min_date := LEAST(min_date, business_date_today - 29); depth := '30d';
    END IF;
  END IF;

  -- Only the exact Manager role (or Super Admin above) changes lottery amounts.
  can_write := COALESCE(v_module_write, false) AND public.has_role(v_uid, 'manager'::public.app_role);
  RETURN NEXT;
END $$;

CREATE FUNCTION lottery_private.assert_writer(_casino_id uuid)
RETURNS void LANGUAGE plpgsql STABLE SET search_path = '' AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, true);
  IF NOT (public.has_role(v_uid, 'super_admin'::public.app_role)
          OR public.has_role(v_uid, 'manager'::public.app_role)) THEN
    RAISE EXCEPTION 'lottery_writer_role_required' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION lottery_private.rules_json(_casino_id uuid, _kind text)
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
    'scheduled', CASE WHEN v_latest IS DISTINCT FROM v_current THEN lottery_private.rule_json(v_latest) END);
END $$;

-- ── public guarded functions ───────────────────────────────────────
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
    'slot', lottery_private.rules_json(_casino_id, 'slot'),
    'live', lottery_private.rules_json(_casino_id, 'live'));
END $$;

-- Saving never recalculates anything: the new amounts apply from the next
-- business day (never before the casino's cutover).
CREATE FUNCTION public.lottery_slot_rules_schedule(_casino_id uuid, _handle_per_ticket numeric, _round_up_from numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_effective date;
  v_latest public.lottery_rule_versions%ROWTYPE;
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
  RETURN public.lottery_rules_get(_casino_id);
END $$;

CREATE FUNCTION public.lottery_live_rules_schedule(_casino_id uuid, _loss_per_ticket numeric, _win_per_ticket numeric, _round_up_from numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_effective date;
  v_latest public.lottery_rule_versions%ROWTYPE;
BEGIN
  PERFORM lottery_private.assert_writer(_casino_id);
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
  SELECT GREATEST(public.get_current_business_date(_casino_id) + 1, c.cutover_business_date) INTO v_effective
    FROM public.lottery_ledger_cutovers c WHERE c.casino_id = _casino_id FOR SHARE;
  IF v_effective IS NULL THEN
    RAISE EXCEPTION 'lottery_not_activated' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_latest FROM public.lottery_rule_versions v
   WHERE v.id = lottery_private.rule_for(_casino_id, 'live', 'infinity'::date);
  IF v_latest.id IS NULL OR v_latest.live_loss_per_ticket <> _loss_per_ticket::bigint
     OR v_latest.live_win_per_ticket <> _win_per_ticket::bigint
     OR v_latest.live_round_up_from <> _round_up_from::bigint THEN
    INSERT INTO public.lottery_rule_versions
      (casino_id, kind, effective_business_date, live_loss_per_ticket, live_win_per_ticket, live_round_up_from, created_by)
    VALUES (_casino_id, 'live', v_effective, _loss_per_ticket::bigint, _win_per_ticket::bigint, _round_up_from::bigint, auth.uid());
  END IF;
  RETURN public.lottery_rules_get(_casino_id);
END $$;

-- Retry a waiting day now (it also retries automatically). Never touches a frozen day.
CREATE FUNCTION public.lottery_day_retry(_casino_id uuid, _kind text, _business_date date)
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
   WHERE r.casino_id = _casino_id AND r.kind = _kind AND r.business_date = _business_date;
  RETURN jsonb_build_object('casino_id', _casino_id, 'kind', _kind, 'business_date', _business_date, 'status', v_status);
END $$;

-- One complete result for a period: day states, frozen daily records, the
-- separate provisional open day, and the labelled historical calculation for
-- days before the cutover. Rows are split by business date against the cutover
-- before either calculation, so nothing is counted twice or dropped.
CREATE FUNCTION public.lottery_week_report(_casino_id uuid, _kind text, _from date, _to date)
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
                OR lottery_private.source_fingerprint(_casino_id, _kind, g.d) IS DISTINCT FROM r.source_fingerprint)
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
             WHEN _kind = 'slot' THEN floor(s.legacy_amount / v_cut.legacy_slot_handle_per_ticket)::integer
             ELSE s.legacy_live_tickets::integer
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

-- ── retired entry points (older app builds) ────────────────────────
-- They must not show period-total results as daily records, or save amounts
-- outside the versioned rules and the writer check.
CREATE OR REPLACE FUNCTION public.slot_lottery_report(_casino_id uuid, _from date, _to date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  RAISE EXCEPTION 'slot_report_update_required' USING ERRCODE = '0A000';
END $$;

CREATE OR REPLACE FUNCTION public.lottery_slot_rules_save(_casino_id uuid, _handle_per_ticket numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  RAISE EXCEPTION 'lottery_update_required' USING ERRCODE = '0A000';
END $$;

CREATE OR REPLACE FUNCTION public.lottery_live_rules_save(_casino_id uuid, _loss_per_ticket numeric, _win_per_ticket numeric, _round_up_from numeric)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM lottery_private.assert_access(_casino_id, false);
  RAISE EXCEPTION 'lottery_update_required' USING ERRCODE = '0A000';
END $$;

-- ── privileges ─────────────────────────────────────────────────────
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA lottery_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.lottery_rules_get(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_slot_rules_schedule(uuid, numeric, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_live_rules_schedule(uuid, numeric, numeric, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_day_retry(uuid, text, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_week_report(uuid, text, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.slot_lottery_report(uuid, date, date) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_slot_rules_save(uuid, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lottery_live_rules_save(uuid, numeric, numeric, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lottery_rules_get(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_slot_rules_schedule(uuid, numeric, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_live_rules_schedule(uuid, numeric, numeric, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_day_retry(uuid, text, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_week_report(uuid, text, date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.slot_lottery_report(uuid, date, date) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_slot_rules_save(uuid, numeric) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lottery_live_rules_save(uuid, numeric, numeric, numeric) TO authenticated, service_role;

-- ── activation: once per casino, no historical backfill ────────────
-- The ledger starts with the NEXT business day and the date is never moved
-- afterwards. Amounts already saved for a casino are kept; otherwise the
-- confirmed defaults apply (Slot 3 000 000 / round up from 2 000 000;
-- Live 500 000 / 500 000 / round up from 270 000).
CREATE FUNCTION lottery_private.activate_casino(_casino_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  INSERT INTO public.lottery_ledger_cutovers
    (casino_id, cutover_business_date, legacy_slot_handle_per_ticket,
     legacy_live_loss_per_ticket, legacy_live_win_per_ticket, legacy_live_round_up_from)
  SELECT c.id, public.get_current_business_date(c.id) + 1,
         COALESCE(r.slot_handle_per_ticket, 3000000),
         COALESCE(r.live_loss_per_ticket, 500000),
         COALESCE(r.live_win_per_ticket, 500000),
         COALESCE(r.live_round_up_from, 270000)
    FROM public.casinos c
    LEFT JOIN public.lottery_report_rules r ON r.casino_id = c.id
   WHERE c.id = _casino_id
  ON CONFLICT (casino_id) DO NOTHING;

  INSERT INTO public.lottery_rule_versions
    (casino_id, kind, effective_business_date, slot_handle_per_ticket, slot_round_up_from)
  SELECT c.casino_id, 'slot', c.cutover_business_date, c.legacy_slot_handle_per_ticket,
         LEAST(2000000, c.legacy_slot_handle_per_ticket)
    FROM public.lottery_ledger_cutovers c
   WHERE c.casino_id = _casino_id
     AND NOT EXISTS (SELECT 1 FROM public.lottery_rule_versions v
                      WHERE v.casino_id = c.casino_id AND v.kind = 'slot');

  INSERT INTO public.lottery_rule_versions
    (casino_id, kind, effective_business_date, live_loss_per_ticket, live_win_per_ticket, live_round_up_from)
  SELECT c.casino_id, 'live', c.cutover_business_date, c.legacy_live_loss_per_ticket,
         c.legacy_live_win_per_ticket, c.legacy_live_round_up_from
    FROM public.lottery_ledger_cutovers c
   WHERE c.casino_id = _casino_id
     AND NOT EXISTS (SELECT 1 FROM public.lottery_rule_versions v
                      WHERE v.casino_id = c.casino_id AND v.kind = 'live');
END $$;
REVOKE ALL ON FUNCTION lottery_private.activate_casino(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- A casino added later starts its own ledger the same way.
CREATE FUNCTION public.tg_lottery_activate_casino() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  BEGIN
    PERFORM lottery_private.activate_casino(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lottery daily ledger: could not activate casino %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.tg_lottery_activate_casino() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER trg_lottery_activate_casino AFTER INSERT ON public.casinos
  FOR EACH ROW EXECUTE FUNCTION public.tg_lottery_activate_casino();

DO $$
DECLARE
  v_casino uuid;
BEGIN
  FOR v_casino IN SELECT c.id FROM public.casinos c ORDER BY c.id LOOP
    PERFORM lottery_private.activate_casino(v_casino);
  END LOOP;
END $$;
