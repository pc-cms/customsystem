-- Execute after actual 0054, in the same connection/database as the seed.
SELECT set_config('test.uid', '93000000-0000-0000-0000-000000000001', false);
SELECT lottery_upgrade_test.ok(NOT EXISTS (
  (SELECT * FROM lottery_upgrade_test.entries EXCEPT SELECT * FROM public.lottery_daily_entries)
  UNION ALL (SELECT * FROM public.lottery_daily_entries EXCEPT SELECT * FROM lottery_upgrade_test.entries)),
  '0054 preserves every pre-existing frozen entry');
SELECT lottery_upgrade_test.ok(NOT EXISTS (
  (SELECT * FROM lottery_upgrade_test.runs EXCEPT SELECT * FROM public.lottery_daily_runs)
  UNION ALL (SELECT * FROM public.lottery_daily_runs EXCEPT SELECT * FROM lottery_upgrade_test.runs)),
  '0054 preserves frozen timestamps, stored fingerprints, counts and review flags');
SELECT lottery_upgrade_test.ok((public.lottery_week_report('93000000-0000-0000-0000-00000000000c', 'slot',
  lottery_upgrade_test.d(-1), lottery_upgrade_test.d(0)) -> 'days' -> 0 ->> 'source_changed')::boolean = false,
  'old rounded audit fingerprint does not cause a false drift flag after upgrade');
SELECT public.lottery_process_pending();
SELECT lottery_upgrade_test.ok((SELECT bool_and(source_changed_at IS NULL) FROM public.lottery_daily_runs),
  'worker also leaves unchanged old-format fingerprints unflagged');

UPDATE public.ace_player_daily SET handle_amount = 2000000
WHERE identity_id = '94000000-0000-0000-0000-000000000001';
SELECT public.lottery_process_pending();
SELECT lottery_upgrade_test.ok((SELECT status = 'frozen' AND total_tickets = 0 AND source_changed_at IS NOT NULL
  FROM public.lottery_daily_runs WHERE kind = 'slot'),
  'exact drift is detected for an old-format frozen run without recalculating tickets');
SELECT lottery_upgrade_test.ok(NOT EXISTS (
  SELECT 1 FROM public.lottery_daily_runs r JOIN lottery_upgrade_test.runs old USING(id)
   WHERE r.source_fingerprint IS DISTINCT FROM old.source_fingerprint OR r.frozen_at IS DISTINCT FROM old.frozen_at),
  'flagging old-format source drift retains the original audit fingerprint and frozen time');
SELECT lottery_upgrade_test.ok(NOT has_function_privilege('service_role', 'public.lottery_process_pending()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.lottery_process_pending()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.lottery_process_pending()', 'EXECUTE'),
  '0053 owner-only worker ACL is retained after replacing functions');
