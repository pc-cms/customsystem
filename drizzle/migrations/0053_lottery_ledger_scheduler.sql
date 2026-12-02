-- Lottery daily ledger: reproducible registration of the hourly backstop.
-- 0052 created public.lottery_process_pending() but left the schedule to a
-- manual step. This registers it idempotently and fails loudly if it cannot.

-- Privileged-only worker: only the database owner (the scheduler) may run it.
REVOKE ALL ON FUNCTION public.lottery_process_pending() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_count integer;
BEGIN
  IF to_regprocedure('cron.schedule(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'lottery_scheduler_unavailable: pg_cron is required for the lottery daily ledger';
  END IF;
  -- A named job is replaced in place, so repeating this never adds a second one.
  PERFORM cron.schedule('lottery-daily-ledger-hourly', '20 * * * *', 'SELECT public.lottery_process_pending();');
  SELECT count(*) INTO v_count FROM cron.job j WHERE j.jobname = 'lottery-daily-ledger-hourly';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'lottery_scheduler_registration_failed: % jobs named lottery-daily-ledger-hourly', v_count;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job j
                  WHERE j.jobname = 'lottery-daily-ledger-hourly' AND j.active AND j.schedule = '20 * * * *') THEN
    RAISE EXCEPTION 'lottery_scheduler_registration_failed: job is not active on the hourly schedule';
  END IF;
END $$;
