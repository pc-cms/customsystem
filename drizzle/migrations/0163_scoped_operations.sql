CREATE FUNCTION people_private.shift_photos(c uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT people_private.local_scope(auth.uid(),c)
 AND people_private.role_is(auth.uid(),ARRAY['shift_manager'])
 AND EXISTS(SELECT FROM public.effective_module_perms(auth.uid())
            WHERE module_key='incidents' AND can_view AND day_horizon::text='30d')
 AND EXISTS(SELECT FROM people_private.report_rules r
   JOIN people_private.cctv_sites s USING(casino_id) JOIN people_private.flags f USING(casino_id)
   JOIN public.casinos a ON a.id=r.casino_id
   WHERE r.casino_id=c AND a.code='ARU' AND r.enabled AND r.shared_city AND s.enabled AND f.disciplinary_cases)
 AND people_private.city_incident_scope(c,auth.uid())
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION people_private.shift_photos(uuid) FROM PUBLIC,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_board(p_casino uuid, p_box text DEFAULT 'options'::text, p_page integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); hr boolean:=people_private.report_allowed(p_casino,u,'hr');
 mgr boolean:=people_private.report_allowed(p_casino,u,'manager'); stamp timestamptz:=people_private.clock_now();
 edition text; payload jsonb; shared boolean; limited boolean:=false;
BEGIN
 limited:= (hr OR mgr OR people_private.report_allowed(p_casino,u,'view')) IS NOT TRUE;
 IF limited AND people_private.shift_photos(p_casino) IS TRUE THEN
  IF p_box='options' THEN RETURN jsonb_build_object('shared',true,'manager',false,'hr',false,'codes','[]'::jsonb); END IF;
  IF p_box IS DISTINCT FROM 'photos' THEN RAISE insufficient_privilege; END IF;
 ELSIF limited THEN
  IF p_box='options' AND EXISTS(SELECT FROM people_private.report_rules WHERE casino_id=p_casino AND shared_city AND enabled)
   AND people_private.local_scope(u,p_casino) AND people_private.role_is(u,ARRAY['manager','surveillance','super_admin'])
  THEN RAISE insufficient_privilege; END IF;
  RETURN NULL;
 END IF;
 SELECT shared_city INTO STRICT shared FROM people_private.report_rules WHERE casino_id=p_casino AND enabled;
 IF shared AND people_private.city_incident_scope(p_casino,u) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 IF p_box='options' THEN
  SELECT catalog INTO edition FROM people_private.report_rules WHERE casino_id=p_casino;
  RETURN jsonb_build_object('shared',shared,'hr',hr,'manager',mgr,'catalog',edition,'codes',coalesce((SELECT jsonb_agg(
   jsonb_build_object('code',code,'label',label,'explanation',explanation) ORDER BY code)
   FROM people_private.report_codes WHERE version=edition),'[]'));
 END IF;
 IF p_box IS NULL OR p_box NOT IN ('hr','manager','photos') OR (p_box='hr' AND NOT hr) OR (p_box='manager' AND NOT mgr)
 OR p_page IS NULL OR p_page<0 THEN RAISE insufficient_privilege; END IF;
 IF p_box='photos' THEN
  RETURN jsonb_build_object('rows',coalesce((SELECT jsonb_agg(q) FROM (
   SELECT e.incident_id AS id,e.incident_id AS incident,r.label AS label,i.incident_date+i.incident_time AS at,true AS photo
   FROM people_private.report_evidence e JOIN people_private.cctv_reports r USING(casino_id,incident_id)
   JOIN public.incidents i ON i.id=e.incident_id AND i.casino_id=e.casino_id WHERE e.casino_id=p_casino
   AND (NOT limited OR (i.business_date BETWEEN public.cms_today_eat()-29 AND public.cms_today_eat() AND (i.incident_date+i.incident_time-interval '7 hours')::date BETWEEN public.cms_today_eat()-29 AND public.cms_today_eat() AND i.photo_url IS NULL AND EXISTS(
     SELECT FROM people_private.report_tasks t WHERE t.casino_id=i.casino_id AND t.incident_id=i.id)))
   ORDER BY r.recorded_at DESC,e.incident_id LIMIT 50 OFFSET 50*p_page) q),'[]'));
 END IF;
 WITH jobs AS (
  SELECT t.*,m.state,m.hr_id,m.manager_id AS case_manager,EXISTS(SELECT FROM people_private.matter_referrals h WHERE h.matter_id=t.matter_id) AS hold,
   (m.state IN ('closed','cancelled')) IS TRUE OR t.stage='Closed' AS finished,
   (t.stage='Next Action' AND t.release_at>stamp) AS waiting
  FROM people_private.report_tasks t LEFT JOIN people_private.matters m ON m.id=t.matter_id
  WHERE t.casino_id=p_casino AND (t.release_at<=stamp OR (p_box='hr' AND t.stage='Next Action'))
  AND (p_box='hr' OR t.manager_id=u OR (shared AND t.stage IN ('Manager','Next Action')))
  ORDER BY finished, CASE WHEN p_box='manager' THEN t.stage IN ('Manager','Next Action') ELSE t.stage IN ('HR','Suspension') END DESC,
    t.due_at,t.id LIMIT 50 OFFSET 50*p_page)
 SELECT jsonb_agg(jsonb_build_object('id',j.id,'version',j.version,'incident',j.incident_id,'employee',j.employee_id,
  'name',coalesce(e.full_name,'Former staff'),'label',r.label,'facts',i.incident,'at',i.incident_date+i.incident_time,
  'photo',f.incident_id IS NOT NULL,'stage',j.stage,'waiting',j.waiting,'release',j.release_at,'boundary',j.boundary,
  'shared',shared,'reportedManager',i.manager,'owner',a.display_name,'mine',j.manager_id IS NOT DISTINCT FROM u,'manager',j.manager_id,
  'unassigned',NOT shared AND NOT people_private.report_allowed(p_casino,j.manager_id,'manager'),
  'action',j.action,'state',j.state,'matter',CASE WHEN p_box='hr' OR NOT shared OR j.case_manager=u THEN j.matter_id END,'hold',j.hold,'finished',j.finished,'controller',j.hr_id=u,
  'due',j.due_at,'late',j.due_at IS NOT NULL AND NOT j.finished AND NOT j.hold AND j.stage<>'Case' AND j.due_at<=stamp,
  'catalog',j.catalog,'code',j.code,'explanation',k.explanation,
  'files',CASE WHEN p_box='hr' AND j.stage='Suspension' AND j.hr_id=u THEN (SELECT jsonb_agg(jsonb_build_object('id',id,'name',filename))
   FROM people_private.files WHERE matter_id=j.matter_id AND category='incident_evidence') END,
  'history',CASE WHEN shared AND p_box='manager' AND (j.manager_id IS DISTINCT FROM u OR (j.matter_id IS NOT NULL AND j.case_manager IS DISTINCT FROM u)) THEN '[]'::jsonb ELSE (SELECT jsonb_agg(jsonb_build_object('event',v.event,'at',v.recorded_at,'by',actor.display_name,'data',v.data)
   ORDER BY v.version) FROM people_private.report_events v LEFT JOIN public.profiles actor ON actor.user_id=v.actor WHERE v.task=j.id) END
 ) ORDER BY j.finished, CASE WHEN p_box='manager' THEN j.stage IN ('Manager','Next Action') ELSE j.stage IN ('HR','Suspension') END DESC,j.due_at,j.id)
 INTO payload FROM jobs j JOIN people_private.cctv_reports r USING(incident_id,casino_id)
 JOIN public.incidents i ON i.id=j.incident_id AND i.casino_id=p_casino
 LEFT JOIN public.employees e ON e.id=j.employee_id AND e.casino_id=p_casino
 LEFT JOIN people_private.report_codes k ON k.version=j.catalog AND k.code=j.code
 LEFT JOIN people_private.report_evidence f ON f.incident_id=j.incident_id AND f.casino_id=p_casino
 LEFT JOIN public.profiles a ON a.user_id=j.manager_id;
 RETURN jsonb_build_object('rows',coalesce(payload,'[]'),'managers',CASE WHEN p_box='hr' AND NOT shared THEN
 (SELECT jsonb_agg(jsonb_build_object('id',p.user_id,'name',p.display_name) ORDER BY p.display_name)
 FROM public.profiles p WHERE p.user_id<>u AND people_private.role_is(p.user_id,ARRAY['manager'])
 AND people_private.report_allowed(p_casino,p.user_id,'manager')) END);
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.cms_report_photo(p_casino uuid, p_incident uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
DECLARE u uuid:=auth.uid(); data text; limited boolean;
BEGIN
 limited:=(people_private.report_allowed(p_casino,u,'view') OR people_private.report_allowed(p_casino,u,'hr')) IS NOT TRUE;
 IF limited AND people_private.shift_photos(p_casino) IS NOT TRUE THEN RAISE insufficient_privilege; END IF;
 SELECT encode(e.jpeg,'base64') INTO data FROM people_private.report_evidence e
 JOIN people_private.cctv_reports r USING(casino_id,incident_id)
 JOIN people_private.report_rules cfg ON cfg.casino_id=e.casino_id
 WHERE e.casino_id=p_casino AND e.incident_id=p_incident
 AND ((NOT limited AND NOT cfg.shared_city) OR EXISTS(
   SELECT FROM public.incidents i JOIN public.casinos site ON site.id=i.casino_id AND site.code='ARU'
   WHERE i.id=e.incident_id AND i.casino_id=e.casino_id AND i.photo_url IS NULL AND (NOT limited OR i.business_date BETWEEN public.cms_today_eat()-29 AND public.cms_today_eat() AND (i.incident_date+i.incident_time-interval '7 hours')::date BETWEEN public.cms_today_eat()-29 AND public.cms_today_eat())
   AND EXISTS(SELECT FROM people_private.report_tasks t WHERE t.casino_id=i.casino_id AND t.incident_id=i.id)
   AND people_private.city_incident_scope(p_casino,u)
 ));
 IF NOT FOUND THEN RAISE insufficient_privilege; END IF;
 INSERT INTO people_private.report_reads(incident_id,viewer) VALUES(p_incident,u);
 RETURN data;
END $function$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.create_office_expense(p_casino_id uuid, p_category_code text, p_amount numeric, p_description text, p_wallet_id uuid DEFAULT NULL::uuid, p_fin_category_id uuid DEFAULT NULL::uuid, p_currency text DEFAULT 'TZS'::text, p_exchange_rate numeric DEFAULT 1, p_business_date date DEFAULT NULL::date)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_id  uuid;
  v_cat expense_category;
  v_rate numeric := COALESCE(NULLIF(p_exchange_rate, 0), 1);
  v_wallet public.fin_wallets%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date;
  v_date date;
  v_allow_negative boolean := false;
  v_is_finance boolean := false;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'auth required'; END IF;

  v_is_finance := public.has_role(v_uid,'finance_manager'::app_role)
               OR public.has_role(v_uid,'super_admin'::app_role);

  IF NOT (
       public.has_role(v_uid,'manager'::app_role)
    OR v_is_finance
    OR public.has_role(v_uid,'general_manager'::app_role)
  ) THEN
    RAISE EXCEPTION 'manager role required';
  END IF;

  -- Collections (owner withdrawal / CAPEX / transfers) may be negative,
  -- e.g. a partially returned collection.
  IF p_fin_category_id IS NOT NULL THEN
    SELECT (group_code = 'collections') INTO v_allow_negative
      FROM public.fin_categories WHERE id = p_fin_category_id;
    v_allow_negative := COALESCE(v_allow_negative, false);
  END IF;

  -- Finance Manager / Super Admin may post negative office expenses in ANY category.
  IF v_is_finance THEN
    v_allow_negative := true;
  END IF;

  IF p_amount IS NULL OR p_amount = 0 OR (NOT v_allow_negative AND p_amount < 0) THEN
    RAISE EXCEPTION 'amount must be positive';
  END IF;

  IF p_wallet_id IS NULL THEN
    RAISE EXCEPTION 'wallet is required for office expense';
  END IF;

  IF public.cms_operational_manager() THEN
    v_today := public.cms_today_eat();
    IF public.cms_shift_limited() OR public.cms_site_cctv()
       OR NOT EXISTS(SELECT FROM public.profiles WHERE user_id=v_uid AND disabled_at IS NULL)
       OR public.cms_manager_day_editable(p_casino_id,coalesce(p_business_date,v_today)) IS NOT TRUE
    THEN RAISE insufficient_privilege USING MESSAGE='Select your current open business day'; END IF;
  END IF;
  v_date := COALESCE(p_business_date, v_today);

  IF v_date > v_today THEN
    RAISE EXCEPTION 'posting date cannot be in the future';
  END IF;

  PERFORM public.fin_assert_month_started(p_casino_id, v_date);

  SELECT * INTO v_wallet FROM public.fin_wallets
   WHERE id = p_wallet_id AND casino_id = p_casino_id AND is_active = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wallet not found for this casino';
  END IF;

  BEGIN
    v_cat := p_category_code::expense_category;
  EXCEPTION WHEN others THEN
    v_cat := 'other'::expense_category;
  END;

  INSERT INTO public.expenses (
    casino_id, category, category_code, fin_category_id, amount, description,
    player_name, created_by, cage_type, source,
    wallet_id, currency, exchange_rate, amount_tzs, business_date
  ) VALUES (
    p_casino_id, v_cat, p_category_code, p_fin_category_id, p_amount, COALESCE(p_description,''),
    '', v_uid, 'live_game', 'office',
    p_wallet_id, COALESCE(p_currency, v_wallet.currency, 'TZS'), v_rate, p_amount * v_rate,
    v_date
  ) RETURNING id INTO v_id;
  RETURN v_id;
END;
$function$;
--> statement-breakpoint
CREATE FUNCTION public.cms_finance_tables_read() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT public.has_role(auth.uid(),'finance_manager') AND public.can_finance(auth.uid())
 AND NOT public.cms_site_cctv()
 AND EXISTS(SELECT FROM public.profiles WHERE user_id=auth.uid() AND disabled_at IS NULL)
 AND (SELECT count(DISTINCT module_key)=2 FROM public.effective_module_perms(auth.uid())
      WHERE module_key IN ('reports','table_results') AND can_view AND day_horizon::text='all')
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_finance_tables_read() FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_finance_tables_read() TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_slots_fill_days(p_site uuid) RETURNS date[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT ARRAY(SELECT d FROM (VALUES(public.cms_today_eat()),(public.cms_today_eat()-1)) AS days(d)
 WHERE public.cms_operational_manager() AND public.has_role(auth.uid(),'manager')
 AND public.can_manage(auth.uid()) AND NOT public.cms_shift_limited() AND NOT public.cms_site_cctv()
 AND EXISTS(SELECT FROM public.profiles WHERE user_id=auth.uid() AND disabled_at IS NULL)
 AND EXISTS(SELECT FROM public.effective_module_perms(auth.uid()) WHERE module_key='reports' AND can_view AND day_horizon::text='all')
 AND (public.cms_manager_day_editable(p_site,d) OR public.cms_manager_closing_editable(p_site,d))
 AND EXISTS(SELECT FROM public.cage_slots_shifts WHERE casino_id=p_site AND business_date=d AND status IN ('closed','reviewed')))
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_slots_fill_days(uuid) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_slots_fill_days(uuid) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_slots_fill(p_site uuid,p_day date,p_field text,p_value numeric) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (p_day=ANY(public.cms_slots_fill_days(p_site)) AND p_field IN ('net_win','cashdesk_win','players_card_balance')
    AND p_value<>0 AND p_value NOT IN ('NaN','Infinity','-Infinity')) IS NOT TRUE
 THEN RAISE insufficient_privilege; END IF;
 INSERT INTO public.fin_day_closing AS f(casino_id,business_date,net_win,slots_result,cashdesk_win,players_card_balance)
 VALUES(p_site,p_day,CASE WHEN p_field='net_win' THEN p_value ELSE 0 END,
        CASE WHEN p_field='net_win' THEN p_value ELSE 0 END,
        CASE WHEN p_field='cashdesk_win' THEN p_value ELSE 0 END,
        CASE WHEN p_field='players_card_balance' THEN p_value ELSE 0 END)
 ON CONFLICT(casino_id,business_date) DO UPDATE SET
 net_win=CASE WHEN p_field='net_win' THEN p_value ELSE f.net_win END,
 slots_result=CASE WHEN p_field='net_win' THEN p_value ELSE f.slots_result END,
 cashdesk_win=CASE WHEN p_field='cashdesk_win' THEN p_value ELSE f.cashdesk_win END,
 players_card_balance=CASE WHEN p_field='players_card_balance' THEN p_value ELSE f.players_card_balance END
 WHERE f.locked_at IS NULL AND CASE p_field
  WHEN 'net_win' THEN coalesce(f.net_win,0)=0 AND coalesce(f.slots_result,0)=0
  WHEN 'cashdesk_win' THEN coalesce(f.cashdesk_win,0)=0
  WHEN 'players_card_balance' THEN coalesce(f.players_card_balance,0)=0 END;
 IF NOT FOUND OR (p_day=ANY(public.cms_slots_fill_days(p_site))) IS NOT TRUE
 THEN RAISE insufficient_privilege USING MESSAGE='Refresh the report. The value or day changed.'; END IF;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.cms_slots_fill(uuid,date,text,numeric) FROM PUBLIC,anon;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.cms_slots_fill(uuid,date,text,numeric) TO authenticated;
--> statement-breakpoint
CREATE POLICY finance_tables_read ON public.table_daily_results FOR SELECT TO authenticated USING ((SELECT public.cms_finance_tables_read()) AND public.has_casino_scope(auth.uid(),casino_id));
