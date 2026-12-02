-- Runs only in the disposable SQL-test database, after migrations 0050–0054.
-- All users, casinos and source records below are synthetic.
CREATE SCHEMA lottery_precision_test;
CREATE TABLE lottery_precision_test.cfg AS
  SELECT (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS today;
CREATE FUNCTION lottery_precision_test.d(n integer) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT today + n FROM lottery_precision_test.cfg
$$;
CREATE FUNCTION lottery_precision_test.ok(_condition boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF _condition IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', _label; END IF;
  RAISE NOTICE 'ok - %', _label;
END $$;

INSERT INTO public.user_roles VALUES ('90000000-0000-0000-0000-000000000001', 'super_admin');
SELECT set_config('test.uid', '90000000-0000-0000-0000-000000000001', false);
-- The minimal test schema permits a closure before the synthetic casino is
-- inserted, giving its activation a deterministic current business date.
INSERT INTO public.business_day_closures(casino_id, business_date)
VALUES ('90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(-3));
INSERT INTO public.casinos VALUES ('90000000-0000-0000-0000-00000000000c', 'Synthetic Precision Casino');
INSERT INTO public.player_ace_identities VALUES
  ('91000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-00000000000c', 'PRECISION-1', 'Example One'),
  ('91000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-00000000000c', 'PRECISION-2', 'Example Two');
INSERT INTO public.players VALUES
  ('92000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-00000000000c', 'One', 'Example', ''),
  ('92000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-00000000000c', 'Two', 'Example', '');
INSERT INTO public.ace_player_daily(identity_id, casino_id, business_date, handle_amount) VALUES
  ('91000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(-1), 1999999.999);
INSERT INTO public.business_day_closures(casino_id, business_date)
VALUES ('90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(-1));
CREATE TABLE lottery_precision_test.frozen_entry AS
SELECT * FROM public.lottery_daily_entries WHERE casino_id = '90000000-0000-0000-0000-00000000000c';
CREATE TABLE lottery_precision_test.frozen_run AS
SELECT * FROM public.lottery_daily_runs WHERE casino_id = '90000000-0000-0000-0000-00000000000c' AND kind = 'slot';
UPDATE public.ace_player_daily SET handle_amount = 2000000
WHERE identity_id = '91000000-0000-0000-0000-000000000001';
SELECT lottery_precision_test.ok(
  lottery_private.source_fingerprint('90000000-0000-0000-0000-00000000000c', 'slot', lottery_precision_test.d(-1))
    IS DISTINCT FROM (SELECT lottery_private.frozen_source_fingerprint(id) FROM lottery_precision_test.frozen_run),
  'sub-cent Handle change across a ticket threshold changes the exact fingerprint');
SELECT public.lottery_process_pending();
SELECT lottery_precision_test.ok((SELECT status = 'frozen' AND total_tickets = 0 AND source_changed_at IS NOT NULL
  FROM public.lottery_daily_runs WHERE casino_id = '90000000-0000-0000-0000-00000000000c' AND kind = 'slot'),
  'source drift is flagged without recalculating the frozen ticket count');
SELECT lottery_precision_test.ok(NOT EXISTS (
  SELECT * FROM lottery_precision_test.frozen_entry
  EXCEPT SELECT * FROM public.lottery_daily_entries), 'source drift leaves original frozen entries untouched');

SELECT lottery_precision_test.ok(lottery_private.tickets(2147483648, 1, 1) = 2147483648
  AND lottery_private.live_tickets(-2147483648, 1, 1, 1) = 2147483648,
  'both ticket functions support an individual count above signed 32-bit');
SELECT public.lottery_slot_rules_schedule('90000000-0000-0000-0000-00000000000c', 1, 1);
SELECT public.lottery_live_rules_schedule('90000000-0000-0000-0000-00000000000c', 1, 1, 1);
INSERT INTO public.ace_player_daily(identity_id, casino_id, business_date, handle_amount)
SELECT i, '90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(n), amount
FROM unnest(ARRAY['91000000-0000-0000-0000-000000000001', '91000000-0000-0000-0000-000000000002']::uuid[]) i
CROSS JOIN (VALUES (1, 2147483648::numeric), (2, 1500000000::numeric)) days(n, amount);
INSERT INTO public.transactions(casino_id, player_id, type, amount, created_at, business_date)
SELECT '90000000-0000-0000-0000-00000000000c', p, 'cashout', amount,
       lottery_precision_test.d(n)::timestamp AT TIME ZONE 'UTC', lottery_precision_test.d(n)
FROM unnest(ARRAY['92000000-0000-0000-0000-000000000001', '92000000-0000-0000-0000-000000000002']::uuid[]) p
CROSS JOIN (VALUES (1, 2147483648::numeric), (2, 1500000000::numeric)) days(n, amount);
INSERT INTO public.business_day_closures(casino_id, business_date)
VALUES ('90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(1)),
       ('90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(2));
SELECT lottery_precision_test.ok((SELECT count(*) = 2 AND bool_and(status = 'frozen' AND total_tickets = 4294967296)
  FROM public.lottery_daily_runs WHERE casino_id = '90000000-0000-0000-0000-00000000000c' AND business_date = lottery_precision_test.d(1)),
  'Slot and Live freeze totals and individual entries above signed 32-bit');
SELECT lottery_precision_test.ok((SELECT count(*) = 2 AND bool_and(status = 'frozen' AND total_tickets = 3000000000)
  FROM public.lottery_daily_runs WHERE casino_id = '90000000-0000-0000-0000-00000000000c' AND business_date = lottery_precision_test.d(2)),
  'Slot and Live daily sums exceed signed 32-bit even when each individual count fits');
SELECT lottery_precision_test.ok((SELECT bool_and((r -> 'days' -> 0 ->> 'tickets')::bigint = 4294967296)
  FROM (SELECT public.lottery_week_report('90000000-0000-0000-0000-00000000000c', kind, lottery_precision_test.d(1), lottery_precision_test.d(2)) AS r
        FROM unnest(ARRAY['slot', 'live']) kind) reports),
  'the JSON reports retain exact large day totals');

INSERT INTO public.ace_player_daily(identity_id, casino_id, business_date, handle_amount)
VALUES ('91000000-0000-0000-0000-000000000002', '90000000-0000-0000-0000-00000000000c', lottery_precision_test.d(-2), 6442450944000000);
SELECT lottery_precision_test.ok((public.lottery_week_report('90000000-0000-0000-0000-00000000000c', 'slot',
  lottery_precision_test.d(-2), lottery_precision_test.d(-1)) -> 'rows' -> 0 ->> 'legacy_tickets')::bigint = 2147483648,
  'legacy Slot report also supports ticket counts above signed 32-bit');
