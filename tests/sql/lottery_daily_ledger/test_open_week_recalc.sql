-- Slot Lottery: recalculating a week that is not closed. Synthetic data only.
-- Fixed dates: 07/01/2026 is a Wednesday, so the ledger starts on Thursday
-- 08/01/2026 and 07/01 stays a legacy (pre-cutover) day of the first week.
\set C '00000000-0000-0000-0000-00000000000c'
\set MGR '00000000-0000-0000-0000-000000000002'
\set SM '00000000-0000-0000-0000-000000000003'
\set I1 '10000000-0000-0000-0000-000000000001'
\set P1 '20000000-0000-0000-0000-000000000001'

CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO authenticated;
CREATE TABLE t.cfg (today date NOT NULL);
INSERT INTO t.cfg VALUES ('2026-01-07');
GRANT SELECT ON t.cfg TO authenticated;
CREATE OR REPLACE FUNCTION public.get_current_business_date(_casino_id uuid) RETURNS date
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT today FROM t.cfg $$;
CREATE FUNCTION t.ok(_cond boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF _cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', _label; END IF;
  RAISE NOTICE 'ok - %', _label;
END $$;
CREATE FUNCTION t.fails(_sql text, _expect text, _label text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_msg text;
BEGIN
  BEGIN
    EXECUTE _sql;
  EXCEPTION WHEN OTHERS THEN v_msg := SQLERRM;
  END;
  IF v_msg IS NULL THEN RAISE EXCEPTION 'FAIL (no error): %', _label; END IF;
  IF v_msg NOT LIKE '%' || _expect || '%' THEN RAISE EXCEPTION 'FAIL: % — got "%"', _label, v_msg; END IF;
  RAISE NOTICE 'ok - %', _label;
END $$;
-- Run one statement as a signed-in user and return its result.
CREATE FUNCTION t.as_user(_uid text, _sql text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb;
BEGIN
  PERFORM set_config('test.uid', _uid, true);
  SET LOCAL ROLE authenticated;
  EXECUTE _sql INTO v;
  RESET ROLE;
  RETURN v;
EXCEPTION WHEN OTHERS THEN
  RESET ROLE;
  RAISE;
END $$;
-- Tickets that count for a day (the calculation that has not been replaced).
CREATE FUNCTION t.tickets(_date date) RETURNS bigint LANGUAGE sql STABLE AS $$
  SELECT e.tickets FROM public.lottery_daily_entries e
    JOIN public.lottery_daily_runs r ON r.id = e.run_id AND r.superseded_at IS NULL
   WHERE e.kind = 'slot' AND e.business_date = _date $$;
CREATE FUNCTION t.close_day(_date date) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO public.business_day_closures (casino_id, business_date) VALUES ('00000000-0000-0000-0000-00000000000c', _date);
  UPDATE t.cfg SET today = _date + 1;
END $$;

INSERT INTO public.role_module_defaults VALUES
  ('manager', 'tips_and_bonuses', true, true, 'today'), ('shift_manager', 'tips_and_bonuses', true, true, 'today');
INSERT INTO public.user_roles VALUES (:'MGR', 'manager'), (:'SM', 'shift_manager');
INSERT INTO public.user_casinos VALUES (:'MGR', :'C'), (:'SM', :'C');
INSERT INTO public.profiles (user_id, display_name) VALUES (:'MGR', 'Example Manager');
INSERT INTO public.casinos VALUES (:'C', 'Example Casino C');
SELECT t.ok((SELECT cutover_business_date = '2026-01-08' FROM public.lottery_ledger_cutovers), 'ledger starts on Thursday 08/01');

INSERT INTO public.player_ace_identities VALUES (:'I1', :'C', 'T-001', 'Example Profile');
INSERT INTO public.players VALUES (:'P1', :'C', 'One', 'Player', '');
INSERT INTO public.ace_player_daily (identity_id, casino_id, business_date, handle_amount) VALUES
  (:'I1', :'C', '2026-01-07', 9000000), (:'I1', :'C', '2026-01-08', 5000000),
  (:'I1', :'C', '2026-01-09', 2500000), (:'I1', :'C', '2026-01-12', 1000000),
  (:'I1', :'C', '2026-01-14', 4000000);
INSERT INTO public.transactions (casino_id, player_id, type, amount, business_date) VALUES
  (:'C', :'P1', 'in', 1000000, '2026-01-08');

SELECT t.close_day(d::date) FROM generate_series('2026-01-07'::date, '2026-01-12', interval '1 day') d;
SELECT t.ok(t.tickets('2026-01-08') = 2 AND t.tickets('2026-01-09') = 1 AND t.tickets('2026-01-12') = 0,
            'recorded with 3 000 000 / 2 000 000: 5 000 000 => 2, 2 500 000 => 1, 1 000 000 => 0');

-- ── saving without recalculation keeps the recorded days ───────────
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 500000)$$, :'C')) ->> 'recalculated_days')::int = 0,
            'save without recalculation reports 0 recalculated days');
SELECT t.ok(t.tickets('2026-01-08') = 2 AND (SELECT count(*) = 0 FROM public.lottery_daily_runs WHERE superseded_at IS NOT NULL),
            'save without recalculation leaves recorded days as they were');
SELECT t.ok((SELECT j -> 'slot_open_weeks' = '[{"start": "2026-01-07", "end": "2026-01-13", "recorded_days": 5}]'::jsonb
               FROM t.as_user(:'MGR', format($$SELECT public.lottery_rules_get(%L)$$, :'C')) j),
            'rules list the one open week with its 5 recorded days');
SELECT t.ok((SELECT j #>> '{slot,scheduled,handle_per_ticket}' = '1000000'
               FROM t.as_user(:'MGR', format($$SELECT public.lottery_rules_get(%L)$$, :'C')) j),
            'saved amounts wait for the next business day');

-- ── recalculating the open week ────────────────────────────────────
SELECT t.fails(format($$SELECT t.as_user(%L, format('SELECT public.lottery_slot_week_recalculate(%%L)', %L))$$, :'SM', :'C'),
               'lottery_writer_role_required', 'Shift Manager cannot recalculate');
SELECT t.fails(format($$SELECT t.as_user(%L, format('SELECT public.lottery_slot_week_close(%%L, %%L)', %L, '2026-01-07'))$$, :'SM', :'C'),
               'lottery_writer_role_required', 'Shift Manager cannot close a week');
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_week_recalculate(%L)$$, :'C')) ->> 'recalculated_days')::int = 3,
            'Manager recalculates the 3 recorded days of the open week');
SELECT t.ok(t.tickets('2026-01-08') = 5 AND t.tickets('2026-01-09') = 3 AND t.tickets('2026-01-12') = 1,
            'recalculated per day with 1 000 000 / 500 000: 5 000 000 => 5, 2 500 000 => 3, 1 000 000 => 1');
SELECT t.ok((SELECT count(*) = 2 AND sum(e.tickets) = 7 FROM public.lottery_daily_entries e
              WHERE e.kind = 'slot' AND e.business_date = '2026-01-08'),
            'the earlier calculation (2 tickets) stays next to the new one (5 tickets)');
SELECT t.ok((SELECT count(*) = 5 AND bool_and(superseded_by = :'MGR') FROM public.lottery_daily_runs WHERE superseded_at IS NOT NULL),
            'replaced calculations record who recalculated; waiting days moved to the new amounts too');
SELECT t.ok((SELECT count(*) = 5 AND bool_and(v.slot_handle_per_ticket = 1000000) AND count(*) FILTER (WHERE r.status = 'frozen') = 3
               FROM public.lottery_daily_runs r JOIN public.lottery_rule_versions v ON v.id = r.rule_version_id
              WHERE r.kind = 'slot' AND r.superseded_at IS NULL),
            'one counted calculation per day, all on the new amounts');
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_runs WHERE kind = 'live' AND superseded_at IS NOT NULL)
            AND (SELECT count(*) = 1 FROM public.lottery_rule_versions WHERE kind = 'live'),
            'Live Lottery records and amounts are untouched');
SELECT t.fails($$UPDATE public.lottery_daily_runs SET superseded_at = now() WHERE kind = 'live' AND status = 'frozen'$$,
               'lottery_week_closed', 'a Live record can never be replaced');
SELECT t.fails($$UPDATE public.lottery_daily_runs SET total_tickets = 99 WHERE superseded_at IS NOT NULL AND status = 'frozen'$$,
               'lottery_record_immutable', 'a replaced calculation cannot be edited');
SELECT t.fails($$DELETE FROM public.lottery_daily_runs WHERE superseded_at IS NOT NULL$$,
               'lottery_record_immutable', 'a replaced calculation cannot be deleted');
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_week_recalculate(%L)$$, :'C')) ->> 'recalculated_days')::int = 0,
            'recalculating again changes nothing');
SELECT t.ok((SELECT j #>> '{slot,current,handle_per_ticket}' = '1000000' AND j #>> '{slot,scheduled}' IS NULL
               FROM t.as_user(:'MGR', format($$SELECT public.lottery_rules_get(%L)$$, :'C')) j),
            'after recalculation the new amounts are the ones in effect');

CREATE TABLE t.rep AS SELECT t.as_user(:'MGR', format($$SELECT public.lottery_week_report(%L, 'slot', '2026-01-07', '2026-01-14')$$, :'C')) AS j;
SELECT t.ok((SELECT (d ->> 'tickets')::int = 5 AND d ->> 'state' = 'closed' FROM t.rep, jsonb_array_elements(j -> 'days') d WHERE d ->> 'date' = '2026-01-08'),
            'week report shows the recalculated day once');
SELECT t.ok((SELECT (r ->> 'legacy_tickets')::int = 3 AND (r ->> 'legacy_days')::int = 1 FROM t.rep, jsonb_array_elements(j -> 'rows') r),
            'the day before the cutover keeps the legacy calculation (9 000 000 / 3 000 000 = 3)');
SELECT t.ok((SELECT j #>> '{week,state}' = 'open' AND (j #>> '{week,can_recalculate}')::boolean AND NOT (j #>> '{week,can_close}')::boolean FROM t.rep),
            'week is open; it cannot be closed before its Tuesday is closed');
SELECT t.fails(format($$SELECT t.as_user(%L, format('SELECT public.lottery_slot_week_close(%%L, %%L)', %L, '2026-01-07'))$$, :'MGR', :'C'),
               'lottery_week_not_complete', 'closing before the last day is closed is refused');

-- ── closing the week by hand ───────────────────────────────────────
SELECT t.close_day('2026-01-13');
SELECT t.ok(t.as_user(:'MGR', format($$SELECT public.lottery_slot_week_close(%L, '2026-01-07')$$, :'C')) ->> 'state' = 'closed',
            'Manager closes the week after its Tuesday');
SELECT t.ok((SELECT mode = 'manual' AND closed_by = :'MGR' FROM public.lottery_week_closures WHERE week_start = '2026-01-07'),
            'manual closure records who closed');
SELECT t.fails(format($$SELECT t.as_user(%L, format('SELECT public.lottery_slot_week_close(%%L, %%L)', %L, '2026-01-07'))$$, :'MGR', :'C'),
               'lottery_week_closed', 'a closed week cannot be closed again');
SELECT t.fails($$UPDATE public.lottery_week_closures SET mode = 'auto'$$, 'lottery_record_immutable', 'a closure cannot be edited');
SELECT t.fails($$DELETE FROM public.lottery_week_closures$$, 'lottery_record_immutable', 'a closed week cannot be reopened');
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_rules_schedule(%L, 2000000, 1000000, true)$$, :'C')) ->> 'recalculated_days')::int = 0,
            'save with recalculation skips the closed week');
SELECT t.ok(t.tickets('2026-01-08') = 5 AND t.tickets('2026-01-09') = 3, 'closed week keeps its tickets');
SELECT t.fails($$UPDATE public.lottery_daily_runs SET superseded_at = now() WHERE kind = 'slot' AND business_date = '2026-01-08' AND superseded_at IS NULL$$,
               'lottery_week_closed', 'a record of a closed week cannot be replaced');
SELECT t.ok((SELECT j #>> '{week,state}' = 'closed' AND j #>> '{week,closed_mode}' = 'manual' AND j #>> '{week,closed_by}' = 'Example Manager'
                    AND NOT (j #>> '{week,can_recalculate}')::boolean
               FROM t.as_user(:'MGR', format($$SELECT public.lottery_week_report(%L, 'slot', '2026-01-07', '2026-01-14')$$, :'C')) j),
            'week report shows the closed week and who closed it');

-- ── next week: previous week stays open until Thursday is closed ───
SELECT t.close_day('2026-01-14');
SELECT t.ok(t.tickets('2026-01-14') = 2, 'new week uses the newest amounts from its first day: 4 000 000 / 2 000 000 => 2');
SELECT t.close_day(d::date) FROM generate_series('2026-01-15'::date, '2026-01-21', interval '1 day') d;
SELECT t.ok((SELECT jsonb_array_length(j -> 'slot_open_weeks') = 2
               FROM t.as_user(:'MGR', format($$SELECT public.lottery_rules_get(%L)$$, :'C')) j),
            'on Thursday the previous and the current week are both open');
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_rules_schedule(%L, 4000000, 4000000, true)$$, :'C')) ->> 'recalculated_days')::int = 1,
            'save with recalculation recalculates the previous week while it is open');
SELECT t.ok(t.tickets('2026-01-14') = 1, 'previous week recalculated: 4 000 000 / 4 000 000 => 1');

-- ── automatic close: Thursday business day closed ──────────────────
SELECT t.close_day('2026-01-22');
SELECT t.ok((SELECT mode = 'auto' AND closed_by IS NULL FROM public.lottery_week_closures WHERE week_start = '2026-01-14'),
            'closing Thursday closes the previous week automatically');
SELECT t.ok((t.as_user(:'MGR', format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 1000000, true)$$, :'C')) ->> 'recalculated_days')::int = 0
            AND t.tickets('2026-01-14') = 1,
            'an automatically closed week is never recalculated');
SELECT t.ok(((public.lottery_process_pending()) ->> 'errors')::int = 0, 'scheduled check runs without errors next to replaced calculations');
SELECT t.ok((SELECT count(*) = 2 FROM public.lottery_week_closures), 'scheduled check adds no duplicate closures');
