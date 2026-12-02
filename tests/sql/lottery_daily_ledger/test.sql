-- Synthetic checks for the lottery daily ledger. No real names, IDs or amounts.
\set A '00000000-0000-0000-0000-00000000000a'
\set B '00000000-0000-0000-0000-00000000000b'
\set SA '00000000-0000-0000-0000-000000000001'
\set MGR '00000000-0000-0000-0000-000000000002'
\set SM '00000000-0000-0000-0000-000000000003'
\set FIN '00000000-0000-0000-0000-000000000004'
\set GM '00000000-0000-0000-0000-000000000005'
\set OUTSIDER '00000000-0000-0000-0000-000000000006'
\set NOMOD '00000000-0000-0000-0000-000000000007'
\set FINALL '00000000-0000-0000-0000-000000000008'
\set MGRALL '00000000-0000-0000-0000-000000000009'
\set I1 '10000000-0000-0000-0000-000000000001'
\set I2 '10000000-0000-0000-0000-000000000002'
\set I3 '10000000-0000-0000-0000-000000000003'
\set I4 '10000000-0000-0000-0000-000000000004'
\set I5 '10000000-0000-0000-0000-000000000005'
\set IB '10000000-0000-0000-0000-00000000000b'
\set P1 '20000000-0000-0000-0000-000000000001'
\set P2 '20000000-0000-0000-0000-000000000002'
\set P3 '20000000-0000-0000-0000-000000000003'

CREATE SCHEMA t;
GRANT USAGE ON SCHEMA t TO authenticated;
CREATE TABLE t.cfg AS SELECT (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS t0;
GRANT SELECT ON t.cfg TO authenticated;
-- t.d(0) is today's calendar date in the casino timezone.
CREATE FUNCTION t.d(n integer) RETURNS date LANGUAGE sql STABLE AS $$ SELECT t0 + n FROM t.cfg $$;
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
CREATE FUNCTION t.login(_uid text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('test.uid', _uid, false);
  PERFORM set_config('role', 'authenticated', false);
END $$;
-- Tickets recorded for one profile on one day (NULL when nothing is recorded).
CREATE FUNCTION t.frozen(_casino uuid, _kind text, _date date, _subject uuid) RETURNS integer LANGUAGE sql STABLE AS $$
  SELECT e.tickets FROM public.lottery_daily_entries e
   WHERE e.casino_id = _casino AND e.kind = _kind AND e.business_date = _date AND e.subject_id = _subject $$;
CREATE FUNCTION t.cell(_report jsonb, _key text, _date date, _state text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT c FROM jsonb_array_elements(_report -> 'rows') r, jsonb_array_elements(r -> 'cells') c
   WHERE r ->> 'key' = _key AND c ->> 'date' = _date::text AND c ->> 'state' = _state $$;
CREATE FUNCTION t.row(_report jsonb, _key text) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT r FROM jsonb_array_elements(_report -> 'rows') r WHERE r ->> 'key' = _key $$;
CREATE FUNCTION t.day(_report jsonb, _date date) RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT d FROM jsonb_array_elements(_report -> 'days') d WHERE d ->> 'date' = _date::text $$;

-- ── fixture ────────────────────────────────────────────────────────
INSERT INTO public.role_module_defaults VALUES
  ('manager', 'tips_and_bonuses', true, true, 'today'), ('shift_manager', 'tips_and_bonuses', true, true, 'today'),
  ('general_manager', 'tips_and_bonuses', true, true, 'today'), ('finance_manager', 'tips_and_bonuses', true, false, 'today'),
  ('super_admin', 'tips_and_bonuses', true, true, 'today');
INSERT INTO public.user_roles VALUES
  (:'SA', 'super_admin'), (:'MGR', 'manager'), (:'SM', 'shift_manager'), (:'FIN', 'finance_manager'), (:'GM', 'general_manager'),
  (:'OUTSIDER', 'manager'), (:'NOMOD', 'cashier'), (:'FINALL', 'finance_manager'), (:'MGRALL', 'manager');
INSERT INTO public.user_casinos SELECT u, :'A'::uuid FROM unnest(ARRAY[:'MGR', :'SM', :'FIN', :'GM', :'NOMOD', :'FINALL', :'MGRALL']::uuid[]) u;
INSERT INTO public.user_casinos VALUES (:'OUTSIDER', :'B');
INSERT INTO public.user_module_permissions VALUES
  (:'FINALL', 'tips_and_bonuses', true, false, 'all'), (:'MGRALL', 'tips_and_bonuses', true, true, 'all');

-- Days are closed through t.d(-3); the open business date is t.d(-2), so the
-- ledger of both casinos must start on t.d(-1) — the NEXT business day.
INSERT INTO public.business_day_closures (casino_id, business_date)
SELECT c, t.d(-3 - n) FROM unnest(ARRAY[:'A', :'B']::uuid[]) c, generate_series(0, 2) n;
INSERT INTO public.casinos VALUES (:'A', 'Example Casino A'), (:'B', 'Example Casino B');

SELECT t.ok((SELECT bool_and(cutover_business_date = t.d(-1)) AND count(*) = 2 FROM public.lottery_ledger_cutovers),
            'activation: ledger starts on the next business day for each casino');
SELECT t.ok((SELECT count(*) = 4 AND bool_and(effective_business_date = t.d(-1)) AND bool_and(created_by IS NULL) FROM public.lottery_rule_versions),
            'activation: one default slot and live rule per casino, effective at the cutover');
SELECT t.ok((SELECT slot_handle_per_ticket = 3000000 AND slot_round_up_from = 2000000 FROM public.lottery_rule_versions WHERE casino_id = :'A' AND kind = 'slot'),
            'activation: slot defaults 3 000 000 / round up from 2 000 000');
SELECT t.ok((SELECT live_loss_per_ticket = 500000 AND live_win_per_ticket = 500000 AND live_round_up_from = 270000 FROM public.lottery_rule_versions WHERE casino_id = :'A' AND kind = 'live'),
            'activation: live defaults 500 000 / 500 000 / round up from 270 000');
SELECT t.fails($$UPDATE public.lottery_ledger_cutovers SET cutover_business_date = cutover_business_date + 1$$, 'lottery_record_immutable', 'cutover date cannot slide');

INSERT INTO public.player_ace_identities VALUES
  (:'I1', :'A', 'T-001', 'Same Name'), (:'I2', :'A', 'T-002', 'Same Name'), (:'I3', :'A', 'T-003', 'Edge Case'),
  (:'I4', :'A', 'T-004', 'Whole Step'), (:'I5', :'A', 'T-005', 'No Play'), (:'IB', :'B', 'T-00B', 'Other Casino');
INSERT INTO public.players VALUES
  (:'P1', :'A', 'One', 'Player', ''), (:'P2', :'A', 'Two', 'Player', 'Nick'), (:'P3', :'A', 'Three', 'Player', '');

-- ── daily rounding rule ────────────────────────────────────────────
SELECT t.ok(lottery_private.tickets(0, 3000000, 2000000) = 0, 'slot 0 => 0');
SELECT t.ok(lottery_private.tickets(1999999, 3000000, 2000000) = 0, 'slot 1 999 999 => 0');
SELECT t.ok(lottery_private.tickets(2000000, 3000000, 2000000) = 1, 'slot 2 000 000 => 1');
SELECT t.ok(lottery_private.tickets(3000000, 3000000, 2000000) = 1, 'slot 3 000 000 => 1');
SELECT t.ok(lottery_private.tickets(5000000, 3000000, 2000000) = 2, 'slot 5 000 000 => 2');
SELECT t.ok(lottery_private.tickets(NULL, 3000000, 2000000) IS NULL, 'slot unknown Handle stays unknown');
SELECT t.ok(lottery_private.tickets(-1, 3000000, 2000000) IS NULL, 'slot negative Handle stays unknown');
SELECT t.ok(lottery_private.live_tickets(0, 500000, 500000, 270000) = 0, 'live 0 => 0');
SELECT t.ok(lottery_private.live_tickets(269999, 500000, 500000, 270000) = 0, 'live +269 999 => 0');
SELECT t.ok(lottery_private.live_tickets(300000, 500000, 500000, 270000) = 1, 'live +300 000 => 1');
SELECT t.ok(lottery_private.live_tickets(770000, 500000, 500000, 270000) = 2, 'live +770 000 => 2');
SELECT t.ok(lottery_private.live_tickets(-1000000, 500000, 500000, 270000) = 2, 'live -1 000 000 => 2, no x2');
SELECT t.ok(lottery_private.live_tickets(-1000000, 250000, 1000000, 200000) = 4
        AND lottery_private.live_tickets(1000000, 250000, 1000000, 200000) = 1, 'live uses separate loss and win amounts');

-- ── source data ────────────────────────────────────────────────────
-- t.d(-2): before the cutover (historical). t.d(-1): first ledger day.
INSERT INTO public.ace_player_daily (identity_id, casino_id, business_date, handle_amount) VALUES
  (:'I1', :'A', t.d(-2), 1600000), (:'I2', :'A', t.d(-2), 2999999),
  (:'I1', :'A', t.d(-1), 1999999), (:'I2', :'A', t.d(-1), 2000000), (:'I3', :'A', t.d(-1), 5000000),
  (:'I4', :'A', t.d(-1), 3000000), (:'I5', :'A', t.d(-1), 0),
  (:'IB', :'B', t.d(-1), 9000000);
INSERT INTO public.transactions (casino_id, player_id, type, amount, created_at, business_date, cancelled_at) VALUES
  -- P1 wins 1 000 000 after midnight: calendar day t.d(0), business day t.d(-1), no stored business date
  (:'A', :'P1', 'cashout', 1000000, (t.d(0)::timestamp + interval '2 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', NULL, NULL),
  -- P1 pre-cutover business day t.d(-2), entered on UTC calendar day t.d(-1): historical part only
  (:'A', :'P1', 'cashout', 600000, (t.d(-1)::timestamp + interval '1 hour') AT TIME ZONE 'UTC', t.d(-2), NULL),
  (:'A', :'P2', 'in', 1000000, (t.d(-1)::timestamp + interval '20 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL),
  (:'A', :'P3', 'buy', 300000, (t.d(-1)::timestamp + interval '21 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL),
  (:'A', :'P3', 'out', 30000, (t.d(-1)::timestamp + interval '22 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL),
  -- ignored: cancelled, no player, tips, another casino
  (:'A', :'P3', 'buy', 9000000, (t.d(-1)::timestamp + interval '22 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), now()),
  (:'A', NULL, 'buy', 9000000, (t.d(-1)::timestamp + interval '22 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL),
  (:'A', :'P3', 'tips_live', 9000000, (t.d(-1)::timestamp + interval '22 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL),
  (:'B', :'P3', 'buy', 9000000, (t.d(-1)::timestamp + interval '22 hours') AT TIME ZONE 'Africa/Dar_es_Salaam', t.d(-1), NULL);

-- ── no historical backfill ─────────────────────────────────────────
INSERT INTO public.business_day_closures (casino_id, business_date) VALUES (:'A', t.d(-2));
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_runs), 'closing a pre-cutover day writes no ledger record');
SELECT t.ok((SELECT (public.lottery_process_pending() ->> 'queued')::int = 0), 'the backstop does not backfill history either');
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_runs), 'still no ledger record before the cutover');

-- ── who may change amounts ─────────────────────────────────────────
SELECT t.login(:'SM');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 500000)$$, :'A'), 'lottery_writer_role_required', 'Shift Manager cannot save slot amounts');
SELECT t.fails(format($$SELECT public.lottery_live_rules_schedule(%L, 400000, 400000, 200000)$$, :'A'), 'lottery_writer_role_required', 'Shift Manager cannot save live amounts');
SELECT t.fails(format($$SELECT public.lottery_day_retry(%L, 'slot', %L)$$, :'A', t.d(-1)), 'lottery_writer_role_required', 'Shift Manager cannot retry a day');
SELECT t.ok((public.lottery_rules_get(:'A') ->> 'can_write') = 'false', 'Shift Manager is shown as view-only');
SELECT t.login(:'GM');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 500000)$$, :'A'), 'lottery_writer_role_required', 'General Manager with module write cannot save amounts');
SELECT t.login(:'FIN');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 500000)$$, :'A'), 'module_write_denied', 'view-only role cannot save amounts');
SELECT t.login(:'OUTSIDER');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 500000)$$, :'A'), 'casino_access_denied', 'Manager of another casino cannot save amounts');
SELECT t.fails(format($$SELECT public.lottery_rules_get(%L)$$, :'A'), 'casino_access_denied', 'Manager of another casino cannot read rules');
SELECT t.login('');
SELECT t.fails(format($$SELECT public.lottery_rules_get(%L)$$, :'A'), 'not_authenticated', 'signed-out caller is refused');
SELECT t.login(:'MGR');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 1000001)$$, :'A'), 'invalid_slot_round_up_from', 'round-up above the amount per ticket is refused');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000, 0)$$, :'A'), 'invalid_slot_round_up_from', 'round-up of 0 is refused');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_schedule(%L, 1000000.5, 500000)$$, :'A'), 'invalid_handle_per_ticket', 'fractional amount is refused');
SELECT t.fails(format($$SELECT public.lottery_live_rules_schedule(%L, 400000, 300000, 350000)$$, :'A'), 'invalid_round_up_from', 'live round-up above an amount per ticket is refused');
-- Manager saves new slot amounts while t.d(-1) is the open business day.
SELECT public.lottery_slot_rules_schedule(:'A', 1000000, 500000) AS rules \gset
SELECT t.ok((:'rules'::jsonb -> 'slot' -> 'current' ->> 'handle_per_ticket') = '3000000', 'saved amounts do not change the rule in effect today');
SELECT t.ok((:'rules'::jsonb -> 'slot' -> 'scheduled' ->> 'effective_business_date') = t.d(0)::text
        AND (:'rules'::jsonb -> 'slot' -> 'scheduled' ->> 'handle_per_ticket') = '1000000', 'saved amounts are scheduled from the next business day');
SELECT t.ok((:'rules'::jsonb ->> 'can_write') = 'true', 'Manager is shown as a writer');
SELECT public.lottery_slot_rules_schedule(:'A', 1000000, 500000) AS rules \gset
RESET ROLE;
SELECT t.ok((SELECT count(*) = 2 FROM public.lottery_rule_versions WHERE casino_id = :'A' AND kind = 'slot'), 'saving identical amounts again adds no version');
SELECT t.fails($$UPDATE public.lottery_rule_versions SET slot_handle_per_ticket = 1$$, 'lottery_record_immutable', 'rule versions cannot be edited');
SELECT t.fails($$DELETE FROM public.lottery_rule_versions$$, 'lottery_record_immutable', 'rule versions cannot be deleted');

-- ── freezing the first ledger day at close ─────────────────────────
INSERT INTO public.business_day_closures (casino_id, business_date) VALUES (:'A', t.d(-1));
SELECT t.ok((SELECT count(*) = 2 AND bool_and(status = 'frozen') FROM public.lottery_daily_runs WHERE casino_id = :'A' AND business_date = t.d(-1)),
            'closing the day freezes slot and live at once');
SELECT t.ok(t.frozen(:'A', 'slot', t.d(-1), :'I1') = 0 AND t.frozen(:'A', 'slot', t.d(-1), :'I2') = 1
        AND t.frozen(:'A', 'slot', t.d(-1), :'I3') = 2 AND t.frozen(:'A', 'slot', t.d(-1), :'I4') = 1
        AND t.frozen(:'A', 'slot', t.d(-1), :'I5') = 0, 'slot day tickets: 1 999 999=>0, 2 000 000=>1, 5 000 000=>2, 3 000 000=>1, 0=>0');
SELECT t.ok((SELECT count(*) = 2 FROM public.lottery_daily_entries WHERE kind = 'slot' AND display_name = 'Same Name' AND business_date = t.d(-1)),
            'two profiles with the same name stay separate');
SELECT t.ok((SELECT v.slot_handle_per_ticket = 3000000 FROM public.lottery_daily_runs r JOIN public.lottery_rule_versions v ON v.id = r.rule_version_id
              WHERE r.casino_id = :'A' AND r.kind = 'slot' AND r.business_date = t.d(-1)), 'the day keeps the rule in effect on that day, not the newer saved one');
SELECT t.ok(t.frozen(:'A', 'live', t.d(-1), :'P1') = 2, 'live: play after midnight belongs to the business day (+1 000 000 => 2)');
SELECT t.ok((SELECT amount = 1000000 FROM public.lottery_daily_entries WHERE kind = 'live' AND subject_id = :'P1'), 'live: pre-cutover transaction is not in the first ledger day');
SELECT t.ok(t.frozen(:'A', 'live', t.d(-1), :'P2') = 2, 'live: -1 000 000 => 2');
SELECT t.ok((SELECT amount = -270000 AND tickets = 1 AND in_amount = 300000 AND out_amount = 30000 FROM public.lottery_daily_entries WHERE kind = 'live' AND subject_id = :'P3'),
            'live: result is OUT - IN; cancelled, tips and no-player rows are ignored');
SELECT t.ok((SELECT total_tickets = 4 AND source_rows = 5 FROM public.lottery_daily_runs WHERE casino_id = :'A' AND kind = 'slot' AND business_date = t.d(-1)), 'slot day totals');
SELECT t.ok((SELECT total_tickets = 5 AND source_rows = 3 FROM public.lottery_daily_runs WHERE casino_id = :'A' AND kind = 'live' AND business_date = t.d(-1)), 'live day totals');
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_entries WHERE casino_id = :'B'), 'another casino is untouched');

-- ── idempotent, immutable ──────────────────────────────────────────
CREATE TABLE t.snap AS SELECT * FROM public.lottery_daily_entries;
CREATE TABLE t.snap_runs AS SELECT id, frozen_at, total_tickets, source_fingerprint FROM public.lottery_daily_runs;
SELECT lottery_private.queue_day(:'A', t.d(-1));
SELECT public.lottery_process_pending();
SELECT t.login(:'MGR');
SELECT t.ok((public.lottery_day_retry(:'A', 'slot', t.d(-1)) ->> 'status') = 'frozen', 'retrying a frozen day reports it frozen');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM ((TABLE t.snap EXCEPT TABLE public.lottery_daily_entries) UNION ALL (TABLE public.lottery_daily_entries EXCEPT TABLE t.snap)) x),
            'repeating the freeze adds or changes nothing');
SELECT t.ok((SELECT count(*) = 0 FROM t.snap_runs s JOIN public.lottery_daily_runs r USING (id) WHERE r.frozen_at <> s.frozen_at), 'frozen time is unchanged by repeats');
SELECT t.fails($$UPDATE public.lottery_daily_entries SET tickets = tickets + 1$$, 'lottery_record_immutable', 'frozen tickets cannot be edited');
SELECT t.fails($$DELETE FROM public.lottery_daily_entries$$, 'lottery_record_immutable', 'frozen tickets cannot be deleted');
SELECT t.fails($$UPDATE public.lottery_daily_runs SET total_tickets = 99$$, 'lottery_record_immutable', 'a frozen day cannot be edited');
SELECT t.fails($$UPDATE public.lottery_daily_runs SET status = 'pending'$$, 'lottery_record_immutable', 'a frozen day cannot be reopened');
SELECT t.fails($$DELETE FROM public.lottery_daily_runs$$, 'lottery_record_immutable', 'a frozen day cannot be deleted');
SELECT t.fails(format($$INSERT INTO public.lottery_daily_entries (run_id, casino_id, kind, business_date, subject_id, display_name, amount, tickets)
  SELECT id, casino_id, kind, business_date, gen_random_uuid(), 'Late', 1, 1 FROM public.lottery_daily_runs WHERE kind = 'slot' AND casino_id = %L$$, :'A'),
  'lottery_record_immutable', 'nothing can be added to a frozen day');
SELECT t.fails(format($$INSERT INTO public.lottery_daily_runs (casino_id, kind, business_date, rule_version_id)
  SELECT casino_id, kind, business_date, rule_version_id FROM public.lottery_daily_runs WHERE kind = 'slot' AND casino_id = %L$$, :'A'),
  'lottery_daily_runs_day_key', 'one record per casino, kind and day');

-- ── later rule saves and source changes ────────────────────────────
SELECT t.login(:'MGR');
SELECT public.lottery_live_rules_schedule(:'A', 100000, 100000, 50000) AS rules \gset
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM ((TABLE t.snap EXCEPT TABLE public.lottery_daily_entries) UNION ALL (TABLE public.lottery_daily_entries EXCEPT TABLE t.snap)) x),
            'saving new amounts does not recalculate a frozen day');
UPDATE public.ace_player_daily SET handle_amount = 8000000 WHERE identity_id = :'I1' AND business_date = t.d(-1);
UPDATE public.transactions SET cancelled_at = now() WHERE player_id = :'P2' AND business_date = t.d(-1);
SELECT t.ok((SELECT (public.lottery_process_pending() ->> 'flagged')::int = 2), 'changed slot and live sources are flagged');
SELECT t.ok((SELECT count(*) = 2 AND bool_and(source_changed_at IS NOT NULL AND status = 'frozen') FROM public.lottery_daily_runs WHERE casino_id = :'A' AND business_date = t.d(-1)),
            'flagged days stay frozen');
SELECT t.ok((SELECT count(*) = 0 FROM ((TABLE t.snap EXCEPT TABLE public.lottery_daily_entries) UNION ALL (TABLE public.lottery_daily_entries EXCEPT TABLE t.snap)) x),
            'a source change never alters frozen tickets');
SELECT t.ok((SELECT count(*) = 0 FROM t.snap_runs s JOIN public.lottery_daily_runs r USING (id) WHERE r.total_tickets <> s.total_tickets OR r.source_fingerprint <> s.source_fingerprint),
            'frozen totals and fingerprint are unchanged');
SELECT t.ok((SELECT (public.lottery_process_pending() ->> 'flagged')::int = 0), 'a day is flagged once');

-- ── report: transition week, open day, separate parts ──────────────
-- t.d(0) is now the open business day; the saved slot amounts (1 000 000 / 500 000) apply to it.
INSERT INTO public.ace_player_daily (identity_id, casino_id, business_date, handle_amount) VALUES
  (:'I3', :'A', t.d(0), 1500000), (:'I4', :'A', t.d(0), NULL);
INSERT INTO public.transactions (casino_id, player_id, type, amount, created_at, business_date) VALUES
  (:'A', :'P1', 'in', 120000, now(), t.d(0));
SELECT t.login(:'MGR');
SELECT public.lottery_week_report(:'A', 'slot', t.d(-2), t.d(1)) AS r \gset
SELECT t.ok((t.day(:'r', t.d(-2)) ->> 'state') = 'historical' AND (t.day(:'r', t.d(-1)) ->> 'state') = 'closed' AND (t.day(:'r', t.d(0)) ->> 'state') = 'open',
            'slot report: historical, closed and open days are told apart');
SELECT t.ok((t.day(:'r', t.d(-1)) ->> 'source_changed') = 'true', 'slot report: the changed source is shown for review');
SELECT t.ok((t.day(:'r', t.d(-1)) -> 'rule' ->> 'handle_per_ticket') = '3000000' AND (t.day(:'r', t.d(0)) -> 'rule' ->> 'handle_per_ticket') = '1000000',
            'slot report: each day shows the rule applied to it');
-- I1: 1 600 000 before the cutover + 1 999 999 after. Combined it would reach a ticket; it must not.
SELECT t.ok((t.row(:'r', :'I1') ->> 'legacy_tickets') = '0' AND (t.cell(:'r', :'I1', t.d(-1), 'closed') ->> 'tickets') = '0',
            'transition week: Handle before and after the cutover is never combined');
SELECT t.ok((t.cell(:'r', :'I1', t.d(-1), 'closed') ->> 'amount')::numeric = 1999999, 'report shows the frozen Handle, not the changed source');
SELECT t.ok((SELECT count(*) = 1 FROM jsonb_array_elements(t.row(:'r', :'I1') -> 'cells') c WHERE c ->> 'date' = t.d(-1)::text),
            'transition week: a ledger day appears once per profile');
SELECT t.ok((t.cell(:'r', :'I3', t.d(0), 'open') ->> 'tickets') = '2', 'open day estimate uses the rule in effect (1 500 000 => 2)');
SELECT t.ok((t.cell(:'r', :'I4', t.d(0), 'open') -> 'tickets') = 'null'::jsonb AND (t.cell(:'r', :'I4', t.d(0), 'open') -> 'amount') = 'null'::jsonb,
            'open day: unknown Handle is unknown, not zero');
SELECT t.ok((SELECT count(*) = 2 FROM jsonb_array_elements(:'r'::jsonb -> 'rows') x WHERE x ->> 'name' = 'Same Name'), 'report keeps same-name profiles separate');
SELECT public.lottery_week_report(:'A', 'live', t.d(-2), t.d(1)) AS r \gset
SELECT t.ok((t.cell(:'r', :'P1', t.d(-1), 'closed') ->> 'tickets') = '2' AND (t.cell(:'r', :'P1', t.d(-1), 'historical') ->> 'tickets') = '1'
        AND (t.row(:'r', :'P1') ->> 'legacy_tickets') = '1',
            'live transition: pre-cutover play is only in the historical part, ledger play only in the ledger');
SELECT t.ok((t.cell(:'r', :'P1', t.d(0), 'open') ->> 'amount')::numeric = -120000 AND (t.cell(:'r', :'P1', t.d(0), 'open') ->> 'tickets') = '0',
            'live open day is an estimate with the rule in effect');
SELECT t.ok((t.cell(:'r', :'P2', t.d(-1), 'closed') ->> 'tickets') = '2', 'live report keeps frozen tickets after the transaction was cancelled');
SELECT public.lottery_week_report(:'A', 'slot', t.d(-1), t.d(6)) AS r \gset
SELECT t.ok((t.day(:'r', t.d(1)) ->> 'state') = 'future' AND (SELECT count(*) = 7 FROM jsonb_array_elements(:'r'::jsonb -> 'days')),
            'days that have not started are marked, not shown as zero results');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'slot', %L, %L)$$, :'A', t.d(-1), t.d(9)), 'invalid_period', 'a period far in the future is refused');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'bingo', %L, %L)$$, :'A', t.d(-1), t.d(1)), 'invalid_kind', 'unknown report kind is refused');

-- ── history depth ──────────────────────────────────────────────────
SELECT t.ok(public.lottery_week_report(:'A', 'slot', t.d(-29), t.d(-22)) IS NOT NULL, 'Manager reaches back 30 business dates');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'slot', %L, %L)$$, :'A', t.d(-30), t.d(-23)), 'history_scope_denied', 'Manager is stopped at the 31st date');
SELECT t.login(:'MGRALL');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'live', %L, %L)$$, :'A', t.d(-30), t.d(-23)), 'history_scope_denied', 'a Manager stays at 30 dates even with a broader saved setting');
SELECT t.login(:'SM');
SELECT t.ok(public.lottery_week_report(:'A', 'live', t.d(-29), t.d(-22)) IS NOT NULL, 'Shift Manager reaches back 30 business dates (live)');
SELECT t.ok(public.lottery_week_report(:'A', 'slot', t.d(-29), t.d(-22)) IS NOT NULL, 'Shift Manager reaches back 30 business dates (slot)');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'live', %L, %L)$$, :'A', t.d(-30), t.d(-23)), 'history_scope_denied', 'Shift Manager is stopped at the 31st date');
SELECT t.login(:'FIN');
-- Weekly viewer: the current draw week and the latest complete one, each whole.
SELECT (t.d(0) - ((EXTRACT(dow FROM t.d(0))::int - 3 + 7) % 7)) AS slot_week, (t.d(0) - ((EXTRACT(dow FROM t.d(0))::int - 5 + 7) % 7)) AS live_week \gset
SELECT t.ok((public.lottery_rules_get(:'A') -> 'slot' ->> 'min_date') = (:'slot_week'::date - 7)::text
        AND (public.lottery_rules_get(:'A') -> 'live' ->> 'min_date') = (:'live_week'::date - 7)::text, 'weekly viewer: access starts at the latest complete draw week');
SELECT t.ok(jsonb_array_length(public.lottery_week_report(:'A', 'slot', :'slot_week'::date - 7, :'slot_week'::date) -> 'days') = 7, 'weekly viewer sees the whole latest complete slot week');
SELECT t.ok(jsonb_array_length(public.lottery_week_report(:'A', 'slot', :'slot_week'::date, :'slot_week'::date + 7) -> 'days') = 7, 'weekly viewer sees the whole current slot week');
SELECT t.ok(jsonb_array_length(public.lottery_week_report(:'A', 'live', :'live_week'::date - 7, :'live_week'::date) -> 'days') = 7, 'weekly viewer sees the whole latest complete live week');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'slot', %L, %L)$$, :'A', :'slot_week'::date - 8, :'slot_week'::date - 1), 'history_scope_denied', 'weekly viewer cannot go further back, and the period is not shortened');
SELECT t.login(:'FINALL');
SELECT t.ok(public.lottery_week_report(:'A', 'slot', t.d(-80), t.d(-73)) IS NOT NULL, 'a broader saved history setting is kept for other roles');
SELECT t.login(:'SA');
SELECT t.ok(public.lottery_week_report(:'A', 'live', t.d(-80), t.d(-73)) IS NOT NULL, 'Super Admin is unrestricted');
SELECT t.login(:'NOMOD');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'slot', %L, %L)$$, :'A', t.d(-1), t.d(1)), 'module_view_denied', 'no module access, no report');
SELECT t.login(:'OUTSIDER');
SELECT t.fails(format($$SELECT public.lottery_week_report(%L, 'slot', %L, %L)$$, :'A', t.d(-1), t.d(1)), 'casino_access_denied', 'no casino access, no report');

-- ── closed doors ───────────────────────────────────────────────────
SELECT t.login(:'MGR');
SELECT t.fails($$SELECT count(*) FROM public.lottery_daily_entries$$, 'permission denied', 'ledger tables are not readable directly');
SELECT t.fails($$SELECT count(*) FROM public.lottery_rule_versions$$, 'permission denied', 'rule versions are not readable directly');
SELECT t.fails(format($$SELECT lottery_private.queue_day(%L, %L)$$, :'A', t.d(-1)), 'permission denied', 'private helpers are not callable');
SELECT t.fails($$SELECT public.lottery_process_pending()$$, 'permission denied', 'the scheduled job is not callable by users');
SELECT t.fails(format($$SELECT public.slot_lottery_report(%L, %L, %L)$$, :'A', t.d(-1), t.d(1)), 'slot_report_update_required', 'the retired slot report asks for an app update');
SELECT t.fails(format($$SELECT public.lottery_slot_rules_save(%L, 1)$$, :'A'), 'lottery_update_required', 'the retired slot save writes nothing');
SELECT t.fails(format($$SELECT public.lottery_live_rules_save(%L, 1, 1, 1)$$, :'A'), 'lottery_update_required', 'the retired live save writes nothing');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_report_rules), 'the retired rules table is untouched');

-- ── invalid and missing source ─────────────────────────────────────
-- t.d(0) closes while one profile has an unknown Handle: nothing is frozen for slot.
INSERT INTO public.business_day_closures (casino_id, business_date) VALUES (:'A', t.d(0));
SELECT t.ok((SELECT status = 'incomplete' AND pending_reason = 'invalid_source' FROM public.lottery_daily_runs WHERE casino_id = :'A' AND kind = 'slot' AND business_date = t.d(0)),
            'a day with an unknown Handle waits for review');
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_entries WHERE casino_id = :'A' AND kind = 'slot' AND business_date = t.d(0)), 'no partial day is frozen');
SELECT t.ok((SELECT r.status = 'frozen' AND r.total_tickets = 0 AND v.live_loss_per_ticket = 500000
               FROM public.lottery_daily_runs r JOIN public.lottery_rule_versions v ON v.id = r.rule_version_id
              WHERE r.casino_id = :'A' AND r.kind = 'live' AND r.business_date = t.d(0)),
            'live freezes independently; amounts saved during the day start only the day after (-120 000 => 0)');
SELECT t.login(:'MGR');
SELECT public.lottery_week_report(:'A', 'slot', t.d(-1), t.d(1)) AS r \gset
SELECT t.ok((t.day(:'r', t.d(0)) ->> 'state') = 'incomplete' AND t.cell(:'r', :'I3', t.d(0), 'open') IS NULL AND t.cell(:'r', :'I3', t.d(0), 'closed') IS NULL,
            'a waiting day is shown as waiting, with no tickets counted');
RESET ROLE;
UPDATE public.ace_player_daily SET handle_amount = 400000 WHERE identity_id = :'I4' AND business_date = t.d(0);
SELECT t.ok((SELECT (public.lottery_process_pending() ->> 'frozen')::int = 1), 'the corrected day is frozen by the backstop');
SELECT t.ok(t.frozen(:'A', 'slot', t.d(0), :'I3') = 2 AND t.frozen(:'A', 'slot', t.d(0), :'I4') = 0, 'it uses the rule pinned to that day (1 000 000 / 500 000)');
SELECT t.ok((SELECT count(*) = 0 FROM ((TABLE t.snap EXCEPT TABLE public.lottery_daily_entries)) x), 'earlier frozen days are still unchanged');

-- Casino B: closing must survive a lottery failure; an empty slot source waits.
INSERT INTO public.business_day_closures (casino_id, business_date) VALUES (:'B', t.d(-2));
ALTER TABLE public.lottery_daily_runs ADD CONSTRAINT t_force_failure CHECK (casino_id <> '00000000-0000-0000-0000-00000000000b') NOT VALID;
SET client_min_messages = error;
INSERT INTO public.business_day_closures (casino_id, business_date) VALUES (:'B', t.d(-1));
RESET client_min_messages;
SELECT t.ok((SELECT count(*) = 1 FROM public.business_day_closures WHERE casino_id = :'B' AND business_date = t.d(-1)), 'a lottery failure does not block closing the day');
SELECT t.ok((SELECT count(*) = 0 FROM public.lottery_daily_runs WHERE casino_id = :'B'), 'nothing was recorded during the failure');
ALTER TABLE public.lottery_daily_runs DROP CONSTRAINT t_force_failure;
DELETE FROM public.ace_player_daily WHERE casino_id = :'B';
SELECT t.ok((SELECT (public.lottery_process_pending() ->> 'queued')::int = 1), 'the backstop queues the missed day');
SELECT t.ok((SELECT status = 'pending' AND pending_reason = 'no_source' FROM public.lottery_daily_runs WHERE casino_id = :'B' AND kind = 'slot' AND business_date = t.d(-1)),
            'no slot data is not frozen as zero play');
SELECT t.ok((SELECT status = 'frozen' AND source_rows = 1 FROM public.lottery_daily_runs WHERE casino_id = :'B' AND kind = 'live' AND business_date = t.d(-1)), 'live for that day is frozen');
-- Source arrives; run.sh now races two workers on this pending day.
INSERT INTO public.ace_player_daily (identity_id, casino_id, business_date, handle_amount) VALUES (:'IB', :'B', t.d(-1), 9000000);
