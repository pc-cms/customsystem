CREATE OR REPLACE FUNCTION public.graphics_yearly(_casino_id uuid, _year integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = public AS $$
DECLARE _from date; _to date; _historical boolean; _out jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT public.has_casino_scope(auth.uid(), _casino_id) THEN RAISE EXCEPTION 'Casino access required' USING ERRCODE='42501'; END IF;
 IF _year IS NULL OR _year < 2000 OR _year > 2100 THEN RAISE EXCEPTION 'Invalid year'; END IF;
 _from := make_date(_year,1,1); _to := make_date(_year+1,1,1);
 SELECT code='ARU' INTO _historical FROM public.casinos WHERE id=_casino_id;
 WITH
 drops AS (SELECT extract(month from business_date)::int m,sum(peak) v FROM public.player_day_drop_cache WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to GROUP BY 1),
 closings AS (SELECT business_date, tables_result, drop_slots,
 CASE WHEN _historical AND business_date>='2026-06-01' AND business_date<'2026-08-01' THEN slots_result
 WHEN cashdesk_win IS NULL THEN slots_result ELSE cashdesk_win-coalesce(players_card_balance,0) END slot_result
 FROM public.fin_day_closing WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to),
 manual AS (SELECT business_date,sum(manual_drop_slots) v FROM public.cage_slots_shifts WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to AND status='closed' GROUP BY 1),
 slot_days AS (SELECT coalesce(c.business_date,s.business_date) d, CASE WHEN coalesce(c.drop_slots,0)<>0 THEN c.drop_slots ELSE coalesce(s.v,c.drop_slots) END drop_v FROM closings c FULL JOIN manual s USING(business_date)),
 slot_drops AS (SELECT extract(month from d)::int m,sum(drop_v) v FROM slot_days GROUP BY 1),
 results AS (SELECT extract(month from business_date)::int m,sum(tables_result) table_v,sum(slot_result) slot_v FROM closings GROUP BY 1),
 visits AS (SELECT extract(month from date)::int m,count(*) v,count(distinct player_id) u FROM public.casino_visits WHERE casino_id=_casino_id AND date>=_from AND date<_to GROUP BY 1),
 new_players AS (SELECT extract(month from created_at AT TIME ZONE 'Africa/Dar_es_Salaam')::int m,count(*) v FROM public.players WHERE casino_id=_casino_id AND created_at>=(_from::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') AND created_at<(_to::timestamp AT TIME ZONE 'Africa/Dar_es_Salaam') GROUP BY 1),
 monthly AS (SELECT m, d.v AS "dropTable",r.table_v AS "resultTable",s.v AS "dropSlots",r.slot_v AS "resultSlots",coalesce(v.v,0) AS "headCount",coalesce(v.u,0) AS "uniquePlayers",coalesce(n.v,0) AS "newPlayers" FROM generate_series(1,12) m LEFT JOIN drops d USING(m) LEFT JOIN results r USING(m) LEFT JOIN slot_drops s USING(m) LEFT JOIN visits v USING(m) LEFT JOIN new_players n USING(m)),
 table_results AS (SELECT extract(month from date)::int m,table_id,sum(result) v FROM public.table_daily_results WHERE casino_id=_casino_id AND date>=_from AND date<_to GROUP BY 1,2),
 table_drops AS (SELECT extract(month from business_date)::int m,table_id,sum(amount) v FROM public.transactions WHERE casino_id=_casino_id AND business_date>=_from AND business_date<_to AND type IN ('in','buy') AND cancelled_at IS NULL AND table_id IS NOT NULL GROUP BY 1,2),
 detail AS (SELECT coalesce(r.m,d.m) m,coalesce(r.table_id,d.table_id) AS "tableId",g.name,g.game,d.v AS drop,r.v AS result FROM table_results r FULL JOIN table_drops d USING(m,table_id) LEFT JOIN public.gaming_tables g ON g.id=coalesce(r.table_id,d.table_id) AND g.casino_id=_casino_id)
 SELECT jsonb_build_object('monthly',(SELECT jsonb_agg(to_jsonb(monthly) ORDER BY m) FROM monthly),'tables',coalesce((SELECT jsonb_agg(to_jsonb(detail) ORDER BY name,m) FROM detail),'[]'::jsonb)) INTO _out;
 RETURN _out;
END $$;
REVOKE ALL ON FUNCTION public.graphics_yearly(uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.graphics_yearly(uuid,integer) TO authenticated;