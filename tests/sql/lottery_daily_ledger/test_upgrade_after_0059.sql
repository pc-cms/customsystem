-- Applying the open-week recalculation change must not touch recorded days.
SELECT lottery_upgrade_test.ok(
  -- The review flag was set on purpose by the 0054 check before this file runs.
  NOT EXISTS (SELECT to_jsonb(r) - 'source_changed_at' - 'source_changed_fingerprint' FROM lottery_upgrade_test.runs r
              EXCEPT
              SELECT to_jsonb(r) - 'superseded_at' - 'superseded_by' - 'recalculated_from_run_id'
                     - 'source_changed_at' - 'source_changed_fingerprint' FROM public.lottery_daily_runs r)
  AND (SELECT count(*) FROM public.lottery_daily_runs) = (SELECT count(*) FROM lottery_upgrade_test.runs),
  '0059 keeps every recorded day exactly as it was');
SELECT lottery_upgrade_test.ok(
  NOT EXISTS (SELECT to_jsonb(e) FROM lottery_upgrade_test.entries e EXCEPT SELECT to_jsonb(e) FROM public.lottery_daily_entries e)
  AND (SELECT count(*) FROM public.lottery_daily_entries) = (SELECT count(*) FROM lottery_upgrade_test.entries),
  '0059 keeps every recorded ticket line exactly as it was');
SELECT lottery_upgrade_test.ok(
  (SELECT count(*) = 0 FROM public.lottery_daily_runs WHERE superseded_at IS NOT NULL)
  AND (SELECT count(*) = 0 FROM public.lottery_week_closures),
  '0059 recalculates nothing and closes no week by itself');
SELECT lottery_upgrade_test.ok(NOT has_function_privilege('service_role', 'public.lottery_process_pending()', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'public.lottery_process_pending()', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.lottery_slot_week_recalculate(uuid)', 'EXECUTE')
  AND NOT has_function_privilege('anon', 'public.lottery_slot_week_close(uuid, date)', 'EXECUTE')
  AND NOT has_function_privilege('authenticated', 'lottery_private.slot_recalculate_open_weeks(uuid)', 'EXECUTE'),
  '0059 keeps the worker owner-only and the new operations closed to signed-out callers');
