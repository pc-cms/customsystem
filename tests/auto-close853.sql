-- Local test only. Functions from 1.3.852, with an injectable clock.
create function test_now() returns timestamptz language sql stable as $$ select current_setting('test.clock')::timestamptz $$;
set test.clock='2026-12-27 10:00:00+03';
create table casinos(id uuid primary key,name text);
create table cron_run_log(job_name text,status text,details jsonb);
create table system_locks(id uuid default gen_random_uuid(),casino_id uuid,reason text,locked_until timestamptz,created_by uuid);
create table casino_visits(id uuid,casino_id uuid,checked_out_at timestamptz);
create table client_sessions(id uuid,casino_id uuid,started_at timestamptz,stopped_at timestamptz,duration_minutes int);
alter table shifts add column notes text,add column tables_result numeric;
alter table cage_slots_shifts add column id uuid,add column status text, add column closed_at timestamptz,add column updated_at timestamptz;
alter table business_day_closures add column closed_by uuid,add column closed_method text,add column snapshot jsonb,add unique(casino_id,business_date);
alter table fin_wallet_tx add column id int,add column posted_at timestamptz;
alter table fin_day_closing add column drop_slots numeric,add column cashdesk_win_base numeric,add column cashdesk_win numeric,add column players_card_balance numeric,add column ace_provisional boolean,add unique(casino_id,business_date);
create table ace_finance_snapshots(casino_id uuid,location_code text,period_id int,received_at timestamptz,win_cashdesk numeric,active_credits numeric,cashless_money_difference numeric,total_drop numeric,business_date date,apply_status text);
-- Peripheral dependencies are stubs, not a full database copy.
create function fin_post_cage_expenses_for_day(uuid,date) returns int language sql as $$ select 0 $$;
create function list_open_cycles_for_day(uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function build_business_day_snapshot(uuid,date) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function finalize_player_daily_avg_bets(uuid,date) returns jsonb language sql as $$ select '{}'::jsonb $$;
create function reset_operational_dashboards(uuid) returns jsonb language sql as $$ select '{}'::jsonb $$;
CREATE OR REPLACE FUNCTION public.business_date_of(_ts timestamp with time zone)
 RETURNS date
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT (((_ts AT TIME ZONE 'Africa/Dar_es_Salaam') - interval '7 hours 1 second'))::date;
$function$
;
CREATE OR REPLACE FUNCTION public.close_casino_business_day_auto(_casino_id uuid, _business_date date, _method text DEFAULT 'auto_11am'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_now timestamptz := public.test_now();
  v_cage int := 0; v_shift int := 0; v_sessions int := 0; v_visits int := 0;
  v_day jsonb;
BEGIN
  IF EXISTS (SELECT 1 FROM public.business_day_closures b
              WHERE b.casino_id = _casino_id AND b.business_date = _business_date) THEN
    RETURN jsonb_build_object('status','already_closed','business_date',_business_date);
  END IF;

  PERFORM set_config('app.force_close_shift', 'on', true);

  WITH upd AS (
    UPDATE public.cage_slots_shifts
       SET status = 'closed', closed_at = COALESCE(closed_at, v_now), updated_at = v_now
     WHERE casino_id = _casino_id AND business_date = _business_date
       AND status NOT IN ('closed','reversed')
    RETURNING id
  ) SELECT count(*) INTO v_cage FROM upd;

  WITH upd AS (
    UPDATE public.shifts
       SET status = 'closed', closed_at = v_now,
           notes = COALESCE(NULLIF(notes,''),'') ||
                   CASE WHEN COALESCE(notes,'') = '' THEN '' ELSE E'\n' END ||
                   '[FORCED AUTO-CLOSE — no manual Close Day]'
     WHERE casino_id = _casino_id AND status = 'open'
    RETURNING id
  ) SELECT count(*) INTO v_shift FROM upd;

  WITH upd AS (
    UPDATE public.client_sessions
       SET stopped_at = v_now,
           duration_minutes = GREATEST(0, EXTRACT(EPOCH FROM (v_now - started_at))::int / 60)
     WHERE casino_id = _casino_id AND stopped_at IS NULL
    RETURNING id
  ) SELECT count(*) INTO v_sessions FROM upd;

  WITH upd AS (
    UPDATE public.casino_visits
       SET checked_out_at = v_now
     WHERE casino_id = _casino_id AND checked_out_at IS NULL
    RETURNING id
  ) SELECT count(*) INTO v_visits FROM upd;

  v_day := public.close_business_day(_casino_id, _method, true);

  PERFORM set_config('app.force_close_shift', 'off', true);

  RETURN jsonb_build_object(
    'status','closed', 'business_date', _business_date, 'method', _method,
    'cage_shifts_closed', v_cage, 'table_shifts_closed', v_shift,
    'sessions_closed', v_sessions, 'visits_closed', v_visits, 'day', v_day
  );
END;
$function$
;
CREATE OR REPLACE FUNCTION public.fin_post_pending_wallet_tx(_casino_id uuid, _business_date date)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  WITH upd AS (
    UPDATE public.fin_wallet_tx
       SET posted_at = public.test_now()
     WHERE casino_id = _casino_id
       AND posted_at IS NULL
       AND business_date <= _business_date
    RETURNING id
  ) SELECT count(*) INTO v_n FROM upd;
  RETURN COALESCE(v_n, 0);
END $function$
;
CREATE OR REPLACE FUNCTION public.force_close_business_day_0800()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_eat timestamp := (public.test_now() AT TIME ZONE 'Africa/Dar_es_Salaam');
  v_hour int := EXTRACT(HOUR FROM v_eat)::int;
  v_yesterday date := v_eat::date - 1;
  v_c record;
  v_res jsonb := '[]'::jsonb;
  v_err text;
  v_expenses_posted int := 0;
  v_posted_for_casino int := 0;
BEGIN
  IF v_hour < 7 THEN
    RETURN jsonb_build_object('status','skipped','hour',v_hour);
  END IF;

  -- No ACE grace window: the business day closes at 07:00 EAT for every casino.
  -- Late ACE snapshots keep updating the already-closed day via their own trigger.
  FOR v_c IN
    SELECT c.id AS casino_id, c.name
    FROM public.casinos c
  LOOP
    BEGIN
      v_posted_for_casino := public.fin_post_cage_expenses_for_day(v_c.casino_id, v_yesterday);
      v_expenses_posted := v_expenses_posted + COALESCE(v_posted_for_casino, 0);
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
      INSERT INTO public.cron_run_log(job_name, status, details)
      VALUES ('force_close_business_day_0800','error',
              jsonb_build_object('casino', v_c.name, 'business_date', v_yesterday,
                                 'stage', 'post_cage_expenses', 'error', v_err));
    END;

    IF EXISTS (
      SELECT 1 FROM public.business_day_closures b
      WHERE b.casino_id = v_c.casino_id AND b.business_date = v_yesterday
    ) THEN
      CONTINUE;
    END IF;

    BEGIN
      v_res := v_res || public.close_casino_business_day_auto(
        v_c.casino_id, v_yesterday, 'auto_11am'
      ) || jsonb_build_object('casino', v_c.name);
    EXCEPTION WHEN OTHERS THEN
      v_err := SQLERRM;
      v_res := v_res || jsonb_build_object('casino', v_c.name, 'error', v_err);
      INSERT INTO public.cron_run_log(job_name, status, details)
      VALUES ('force_close_business_day_0800','error',
              jsonb_build_object('casino', v_c.name, 'business_date', v_yesterday,
                                 'stage', 'close_business_day', 'error', v_err));
    END;
  END LOOP;

  INSERT INTO public.cron_run_log(job_name, status, details)
  VALUES ('force_close_business_day_0800','ok',
          jsonb_build_object('business_date', v_yesterday,
                             'expenses_posted', v_expenses_posted,
                             'results', v_res));

  RETURN jsonb_build_object('status','ok','business_date',v_yesterday,
                            'expenses_posted',v_expenses_posted,'results',v_res);
END;
$function$
;
CREATE OR REPLACE FUNCTION public.get_current_business_date(_casino_id uuid)
 RETURNS date
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  _last_closed date;
  _now_eat timestamp;
  _eat_hour int;
  _today date;
BEGIN
  SELECT MAX(business_date) INTO _last_closed
  FROM public.business_day_closures
  WHERE casino_id = _casino_id;

  _now_eat := (public.test_now() AT TIME ZONE 'Africa/Dar_es_Salaam');
  _eat_hour := EXTRACT(HOUR FROM _now_eat)::int;
  _today := _now_eat::date;

  IF _last_closed IS NOT NULL THEN
    RETURN LEAST(_last_closed + 1, _today);
  END IF;

  IF _eat_hour < 7 THEN
    RETURN _today - 1;
  END IF;
  RETURN _today;
END;
$function$
;
CREATE OR REPLACE FUNCTION public.tg_bdc_post_wallet_tx()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.fin_post_pending_wallet_tx(NEW.casino_id, NEW.business_date);
  RETURN NEW;
END $function$
;
CREATE OR REPLACE FUNCTION public.close_business_day(_casino_id uuid, _method text, _force_close_cycles boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_today date;
  v_existing public.business_day_closures%ROWTYPE;
  v_snapshot jsonb;
  v_user uuid;
  v_lock_id uuid;
  v_open jsonb;
  v_finalize jsonb;
  v_avg_finalize jsonb;
  v_reset jsonb;
  v_tables numeric;
  v_live record;
BEGIN
  v_user := auth.uid();

  IF _method IN ('auto_11am', 'auto_0800') THEN
    v_today := ((public.test_now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date - 1);
  ELSE
    v_today := public.get_current_business_date(_casino_id);
  END IF;

  IF _method = 'manual' THEN
    IF NOT (public.is_manager_op(v_user)
         OR public.has_role(v_user, 'pit'::app_role)) THEN
      RAISE EXCEPTION 'Insufficient privileges to close business day';
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.business_day_closures
  WHERE casino_id = _casino_id AND business_date = v_today;

  IF FOUND THEN
    RETURN jsonb_build_object('status','already_closed','business_date',v_today);
  END IF;

  v_open := public.list_open_cycles_for_day(_casino_id);

  IF _method = 'manual' AND NOT _force_close_cycles THEN
    IF jsonb_array_length(COALESCE(v_open->'open_cage_shifts','[]'::jsonb)) > 0
       OR jsonb_array_length(COALESCE(v_open->'active_sessions','[]'::jsonb)) > 0
       OR jsonb_array_length(COALESCE(v_open->'open_visits','[]'::jsonb)) > 0 THEN
      RETURN jsonb_build_object(
        'status','has_open_cycles',
        'business_date', v_today,
        'open', v_open
      );
    END IF;
  END IF;

  INSERT INTO public.system_locks(casino_id, reason, locked_until, created_by)
  VALUES (_casino_id, 'business_day_rollover', public.test_now() + interval '90 seconds', v_user)
  RETURNING id INTO v_lock_id;

  BEGIN
    v_finalize := jsonb_build_object('forced', _force_close_cycles);

    BEGIN
      v_avg_finalize := public.finalize_player_daily_avg_bets(_casino_id, v_today);
    EXCEPTION WHEN OTHERS THEN
      v_avg_finalize := jsonb_build_object('error', SQLERRM);
    END;

    v_snapshot := public.build_business_day_snapshot(_casino_id, v_today);

    INSERT INTO public.business_day_closures(
      casino_id, business_date, closed_by, closed_method, snapshot
    ) VALUES (
      _casino_id, v_today, v_user, _method, v_snapshot
    );

    -- Boss Monthly Report counts a day only when a fin_day_closing row exists.
    -- The row must therefore exist for EVERY closed day, regardless of whether
    -- ACE delivered slot figures in time and regardless of the manager's lock
    -- (`locked_at` is intentionally left NULL so the manager still confirms).
    -- Table result is seeded from the day's table shifts. Slot fields are
    -- seeded from the last live ACE snapshot captured BEFORE the rollover
    -- (provisional) so the day is never left at zero; a later closed ACE report
    -- or manual entry overwrites them.
    BEGIN
      SELECT COALESCE(SUM(s.tables_result), 0) INTO v_tables
        FROM public.shifts s
       WHERE s.casino_id = _casino_id
         AND public.business_date_of(s.opened_at) = v_today;

      SELECT s.total_drop, s.win_cashdesk, s.cashless_money_difference
        INTO v_live
        FROM public.ace_finance_snapshots s
       WHERE s.casino_id = _casino_id
         AND s.period_id = 0
         AND s.received_at > public.test_now() - interval '90 minutes'
         AND NOT EXISTS (
               SELECT 1 FROM public.ace_finance_snapshots a
                WHERE a.casino_id = _casino_id
                  AND a.period_id > 0
                  AND a.business_date = v_today
                  AND a.apply_status = 'applied')
       LIMIT 1;

      INSERT INTO public.fin_day_closing(
        casino_id, business_date, tables_result,
        drop_slots, cashdesk_win_base, cashdesk_win, players_card_balance,
        ace_provisional
      )
      VALUES (
        _casino_id, v_today, COALESCE(v_tables, 0),
        COALESCE(v_live.total_drop, 0),
        COALESCE(v_live.win_cashdesk, 0),
        COALESCE(v_live.win_cashdesk, 0),
        COALESCE(v_live.cashless_money_difference, 0),
        v_live IS NOT NULL
      )
      ON CONFLICT (casino_id, business_date) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;

    BEGIN
      v_reset := public.reset_operational_dashboards(_casino_id);
    EXCEPTION WHEN OTHERS THEN
      v_reset := jsonb_build_object('error', SQLERRM);
    END;

    DELETE FROM public.system_locks WHERE id = v_lock_id;
  EXCEPTION WHEN OTHERS THEN
    DELETE FROM public.system_locks WHERE id = v_lock_id;
    RAISE;
  END;

  RETURN jsonb_build_object(
    'status','closed',
    'business_date', v_today,
    'forced', _force_close_cycles,
    'finalize', v_finalize,
    'avg_bets_finalize', v_avg_finalize,
    'reset', v_reset
  );
END;
$function$
;
CREATE TRIGGER trg_bdc_post_wallet_tx AFTER INSERT ON public.business_day_closures FOR EACH ROW EXECUTE FUNCTION tg_bdc_post_wallet_tx();
