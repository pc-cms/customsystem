-- Disposable upgrade test: seed actual immutable records under 0052/0053.
CREATE SCHEMA lottery_upgrade_test;
CREATE TABLE lottery_upgrade_test.cfg AS
  SELECT (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date AS today;
CREATE FUNCTION lottery_upgrade_test.d(n integer) RETURNS date LANGUAGE sql STABLE AS $$
  SELECT today + n FROM lottery_upgrade_test.cfg
$$;
CREATE FUNCTION lottery_upgrade_test.ok(_condition boolean, _label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF _condition IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', _label; END IF;
  RAISE NOTICE 'ok - %', _label;
END $$;
INSERT INTO public.user_roles VALUES ('93000000-0000-0000-0000-000000000001', 'super_admin');
SELECT set_config('test.uid', '93000000-0000-0000-0000-000000000001', false);
INSERT INTO public.business_day_closures(casino_id, business_date)
VALUES ('93000000-0000-0000-0000-00000000000c', lottery_upgrade_test.d(-3));
INSERT INTO public.casinos VALUES ('93000000-0000-0000-0000-00000000000c', 'Synthetic Upgrade Casino');
INSERT INTO public.player_ace_identities VALUES
  ('94000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-00000000000c', 'UPGRADE-1', 'Example Upgrade');
INSERT INTO public.ace_player_daily(identity_id, casino_id, business_date, handle_amount)
VALUES ('94000000-0000-0000-0000-000000000001', '93000000-0000-0000-0000-00000000000c', lottery_upgrade_test.d(-1), 1999999.999);
INSERT INTO public.business_day_closures(casino_id, business_date)
VALUES ('93000000-0000-0000-0000-00000000000c', lottery_upgrade_test.d(-1));
CREATE TABLE lottery_upgrade_test.entries AS SELECT * FROM public.lottery_daily_entries;
CREATE TABLE lottery_upgrade_test.runs AS SELECT * FROM public.lottery_daily_runs;
SELECT lottery_upgrade_test.ok((SELECT count(*) = 2 AND bool_and(status = 'frozen') FROM public.lottery_daily_runs),
  'pre-upgrade fixture has actual frozen Slot and Live runs');
