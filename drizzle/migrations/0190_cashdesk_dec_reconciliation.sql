-- Draft: explicit private December cashier reconciliation. No data is seeded.
CREATE SCHEMA cms_cashdesk_private;
REVOKE ALL ON SCHEMA cms_cashdesk_private FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE cms_cashdesk_private.review_batches (
 id uuid PRIMARY KEY, period_start date NOT NULL CHECK(period_start=DATE '2026-12-01'),
 manifest jsonb NOT NULL, manifest_hash text NOT NULL, status text NOT NULL CHECK(status IN ('applying','applied','revoked')),
 actor uuid NOT NULL, applied_at timestamptz, revoked_by uuid, revoked_at timestamptz, result jsonb, revoke_result jsonb,
 UNIQUE(period_start)
);
CREATE TABLE cms_cashdesk_private.review_items (
 batch_id uuid NOT NULL REFERENCES cms_cashdesk_private.review_batches(id),
 shift_id uuid NOT NULL, site_id uuid NOT NULL, business_date date NOT NULL CHECK(business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'),
 module text NOT NULL CHECK(module IN ('LG','Slots')), raw_balance_tzs numeric,
 decision text NOT NULL CHECK(decision IN ('recognize','replace','hold')), reason text NOT NULL,
 PRIMARY KEY(batch_id,shift_id), UNIQUE(module,shift_id),
 CHECK(decision='hold' OR (raw_balance_tzs IS NOT NULL AND raw_balance_tzs=trunc(raw_balance_tzs) AND abs(raw_balance_tzs)<=100000))
);
CREATE TABLE cms_cashdesk_private.review_links (
 batch_id uuid NOT NULL, shift_id uuid NOT NULL, original_id uuid PRIMARY KEY, storno_id uuid NOT NULL UNIQUE,
 original_snapshot jsonb NOT NULL, reinstatement_id uuid UNIQUE,
 FOREIGN KEY(batch_id,shift_id) REFERENCES cms_cashdesk_private.review_items(batch_id,shift_id)
);
REVOKE ALL ON ALL TABLES IN SCHEMA cms_cashdesk_private FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
-- Same month-close lock ordering as cms_office_posting_guard. Only a verified
-- super-admin may execute this explicitly approved, multi-site December batch.
CREATE FUNCTION cms_cashdesk_private.guard_site(p_site uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
DECLARE u uuid:=auth.uid();
BEGIN
 IF (u IS NOT NULL AND p_site IS NOT NULL
   AND EXISTS(SELECT FROM public.profiles WHERE user_id=u AND disabled_at IS NULL)
   AND public.has_role(u,'super_admin') AND public.has_casino_scope(u,p_site)
   AND NOT public.cms_shift_limited() AND NOT public.cms_site_cctv()) IS NOT TRUE
 THEN RAISE insufficient_privilege USING MESSAGE='Cashdesk reconciliation requires authorized super-admin'; END IF;
 IF public.fin_month_opening_status(p_site,2026,12) IS DISTINCT FROM 'open'
 OR public.fin_month_report_is_closed(p_site,2026,12) IS NOT FALSE
 THEN RAISE insufficient_privilege USING MESSAGE='December accounting month must remain open'; END IF;
END $f$;
REVOKE ALL ON FUNCTION cms_cashdesk_private.guard_site(uuid) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
-- Immutable-input fingerprint catches new or edited counter entries/expenses
-- since review. Actual count and shift data are independently checked.
CREATE FUNCTION cms_cashdesk_private.period_fingerprint(p_site uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
 SELECT jsonb_build_object(
   'other',md5(COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.id)::text FROM public.fin_other_incomes i
      WHERE i.casino_id=p_site AND i.business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'),'[]')),
   'expenses',md5(COALESCE((SELECT jsonb_agg(to_jsonb(e) ORDER BY e.id)::text FROM public.expenses e
      WHERE e.casino_id=p_site AND e.business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'),'[]'))
 )
$f$;
REVOKE ALL ON FUNCTION cms_cashdesk_private.period_fingerprint(uuid) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.cms_cashdesk_dec_fingerprint(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
BEGIN
 PERFORM cms_cashdesk_private.guard_site(p_site);
 RETURN cms_cashdesk_private.period_fingerprint(p_site);
END $f$;
REVOKE ALL ON FUNCTION public.cms_cashdesk_dec_fingerprint(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cms_cashdesk_dec_fingerprint(uuid) TO authenticated;
--> statement-breakpoint
-- This is a point-in-time read of exactly the canonical Wallet Expected,
-- the physical Actual, and the signed source totals unaffected by recognition.
CREATE FUNCTION cms_cashdesk_private.balance_check(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
DECLARE s jsonb; e numeric; a numeric;
BEGIN
 s:=public.fin_balance_snapshot(p_site,DATE '2026-12-01',DATE '2026-12-31');
 SELECT expected_tzs INTO e FROM public.fin_balance_totals(s);
 SELECT COALESCE(sum((w->>'actual_tzs')::numeric),0) INTO a FROM jsonb_array_elements(s->'wallets') w;
 RETURN jsonb_build_object('expected',e,'actual',a,'other',(s#>>'{incomes,other}')::numeric,
 'jp',(s#>>'{incomes,jp}')::numeric,'expenses',(s->>'expenses_total')::numeric);
END $f$;
REVOKE ALL ON FUNCTION cms_cashdesk_private.balance_check(uuid) FROM PUBLIC, anon, authenticated, service_role;
--> statement-breakpoint
CREATE FUNCTION public.cms_cashdesk_apply_dec_review(p_batch uuid,p_manifest jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
SET lock_timeout TO '2s' SET statement_timeout TO '15s' AS $f$
DECLARE
 u uuid:=auth.uid(); b cms_cashdesk_private.review_batches%ROWTYPE; a jsonb; q jsonb; s jsonb;
 site uuid; sid uuid; module text; d date; decision text; reason text; raw numeric; actual numeric;
 c public.fin_other_incomes%ROWTYPE; t public.fin_wallet_tx%ROWTYPE; storno uuid; count_match int;
 signed_sum numeric; gross numeric; scope uuid[]; before jsonb:='{}'; after jsonb; v_result jsonb:='{}'; delta numeric; removed numeric;
 m_day date; started timestamptz:=clock_timestamp();
BEGIN
 IF u IS NULL OR p_batch IS NULL OR p_manifest IS NULL OR p_hash IS NULL OR md5(p_manifest::text)<>p_hash
 OR (p_manifest->'period') IS DISTINCT FROM '{"from":"2026-12-01","to":"2026-12-31"}'::jsonb
 OR jsonb_typeof(p_manifest->'approvals') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_manifest->'fingerprints') IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'Exact approved December manifest required'; END IF;
 SELECT array_agg(DISTINCT (x#>>'{shift,site}')::uuid ORDER BY (x#>>'{shift,site}')::uuid) INTO scope
 FROM jsonb_array_elements(p_manifest->'approvals') x;
 IF cardinality(scope) IS DISTINCT FROM 4 OR jsonb_array_length(p_manifest->'approvals')>2000
 THEN RAISE EXCEPTION 'Complete four-site reviewed scope required'; END IF;
 -- Coarse existing monthly advisory mutex, no locks held across calls.
 PERFORM pg_advisory_xact_lock(193831656,202612);
 LOCK TABLE public.fin_month_closures, public.fin_month_report_snapshots IN SHARE MODE;
 FOREACH site IN ARRAY scope LOOP PERFORM cms_cashdesk_private.guard_site(site); END LOOP;
 SELECT * INTO b FROM cms_cashdesk_private.review_batches WHERE id=p_batch FOR UPDATE;
 IF FOUND THEN
   IF b.manifest_hash<>p_hash OR b.status<>'applied' THEN RAISE EXCEPTION 'Batch is different or unavailable'; END IF;
   RETURN b.result; -- idempotent; no repeated reversal.
 END IF;
 -- Legacy manual income writers do not all take the month mutex. Prevent a
 -- counter-entry appearing between verification and reversal. Bounded lock
 -- acquisition and deadline abort rather than impact live services.
 LOCK TABLE public.fin_other_incomes IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.expenses, public.business_day_closures IN SHARE MODE;
 FOREACH site IN ARRAY scope LOOP
   IF cms_cashdesk_private.period_fingerprint(site) IS DISTINCT FROM p_manifest->'fingerprints'->site::text
   THEN RAISE EXCEPTION 'December ledger changed since review'; END IF;
   before:=jsonb_set(before,ARRAY[site::text],cms_cashdesk_private.balance_check(site),true);
 END LOOP;
 -- All eligible closed shifts in the four reviewed sites must be covered.
 IF (SELECT count(*) FROM (
    SELECT id FROM public.shifts WHERE casino_id=ANY(scope) AND status='closed'
      AND public.business_date_of(opened_at) BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
    UNION ALL SELECT id FROM public.cage_slots_shifts WHERE casino_id=ANY(scope) AND status='closed'
      AND business_date BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
 ) all_shifts) <> jsonb_array_length(p_manifest->'approvals')
 THEN RAISE EXCEPTION 'Closed shift scope changed'; END IF;
 INSERT INTO cms_cashdesk_private.review_batches(id,period_start,manifest,manifest_hash,status,actor)
 VALUES(p_batch,DATE '2026-12-01',p_manifest,p_hash,'applying',u);
 FOR a IN SELECT x FROM jsonb_array_elements(p_manifest->'approvals') x
          ORDER BY x#>>'{shift,site}',x#>>'{shift,day}',x#>>'{shift,id}' LOOP
   IF clock_timestamp()-started>interval '10 seconds' THEN RAISE EXCEPTION 'Reconciliation deadline exceeded'; END IF;
   s:=a->'shift'; site:=(s->>'site')::uuid; sid:=(s->>'id')::uuid; d:=(s->>'day')::date;
   module:=s->>'module'; raw:=(s->>'balance')::numeric; decision:=a->>'decision'; reason:=btrim(COALESCE(a->>'reason',''));
   IF NOT (site=ANY(scope) AND d BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
      AND module IN ('LG','Slots') AND decision IN ('recognize','replace','hold') AND length(reason)>0
      AND jsonb_typeof(a->'counters')='array' AND EXISTS(SELECT FROM public.business_day_closures WHERE casino_id=site AND business_date=d))
   IS TRUE THEN RAISE EXCEPTION 'Invalid reviewed shift'; END IF;
   IF module='LG' THEN
     SELECT balance INTO actual FROM public.shifts WHERE id=sid AND casino_id=site AND status='closed'
       AND public.business_date_of(opened_at)=d FOR SHARE;
   ELSE
     SELECT balance INTO actual FROM public.cage_slots_shifts WHERE id=sid AND casino_id=site AND status='closed'
       AND business_date=d FOR SHARE;
   END IF;
   IF NOT FOUND OR actual IS DISTINCT FROM raw THEN RAISE EXCEPTION 'Reviewed shift changed'; END IF;
   IF decision<>'hold' AND (raw IS NULL OR raw<>trunc(raw) OR abs(raw)>100000)
     THEN RAISE EXCEPTION 'Variance requires explicit exception hold'; END IF;
   IF decision<>'replace' AND jsonb_array_length(a->'counters')<>0 THEN RAISE EXCEPTION 'Unexpected counter-entry'; END IF;
   IF decision='replace' AND jsonb_array_length(a->'counters')=0 THEN RAISE EXCEPTION 'Missing reviewed counterpart'; END IF;
   INSERT INTO cms_cashdesk_private.review_items(batch_id,shift_id,site_id,business_date,module,raw_balance_tzs,decision,reason)
    VALUES(p_batch,sid,site,d,module,raw,decision,reason);
   signed_sum:=0; gross:=0;
   FOR q IN SELECT x FROM jsonb_array_elements(a->'counters') x ORDER BY x->>'id' LOOP
     SELECT * INTO c FROM public.fin_other_incomes WHERE id=(q->>'id')::uuid FOR UPDATE;
     IF NOT FOUND OR c.casino_id<>site OR c.business_date NOT BETWEEN DATE '2026-12-01' AND DATE '2026-12-31'
      OR c.reverses_id IS NOT NULL OR c.reversed_by_id IS NOT NULL OR c.currency<>'TZS' OR c.fx_rate<>1
      OR c.source NOT IN ('other','commission') OR c.amount=0 OR c.amount<>trunc(c.amount) OR abs(c.amount)>100000
      OR ROW(c.business_date,c.amount,c.source,c.note,c.wallet_id,c.wallet_tx_id)
       IS DISTINCT FROM ROW((q->>'day')::date,(q->>'amount')::numeric,q->>'source',q->>'note',(q->>'wallet')::uuid,(q->>'mirrorId')::uuid)
      OR NOT EXISTS(SELECT FROM public.fin_wallets w WHERE w.id=c.wallet_id AND w.casino_id=site AND w.is_active)
     THEN RAISE EXCEPTION 'Reviewed counter-entry changed or ineligible'; END IF;
     SELECT * INTO t FROM public.fin_wallet_tx WHERE id=c.wallet_tx_id FOR SHARE;
     IF NOT FOUND OR t.posted_at IS NULL OR ROW(t.casino_id,t.wallet_id,t.kind::text,t.amount,t.amount_tzs,t.currency,t.fx_rate,t.business_date,t.ref_table,t.ref_id)
       IS DISTINCT FROM ROW(site,c.wallet_id,'income'::text,c.amount,c.amount,'TZS'::text,1::numeric,c.business_date,'fin_other_incomes'::text,c.id)
     THEN RAISE EXCEPTION 'Counter-entry ledger mirror mismatch'; END IF;
     signed_sum:=signed_sum+c.amount; gross:=gross+abs(c.amount);
     -- Supported same-date storno, zero replacement; no hard delete.
     PERFORM public.fin_other_income_replace(c.id,c.business_date,c.wallet_id,c.source,0,c.fin_category_id,c.note);
     SELECT reversed_by_id INTO storno FROM public.fin_other_incomes WHERE id=c.id;
     IF storno IS NULL OR NOT EXISTS(SELECT FROM public.fin_other_incomes z WHERE z.id=storno AND z.reverses_id=c.id AND z.business_date=c.business_date AND z.amount=c.amount)
        OR NOT EXISTS(SELECT FROM public.fin_other_incomes z JOIN public.fin_wallet_tx m ON m.id=z.wallet_tx_id WHERE z.id=storno AND m.kind='reversal' AND m.amount_tzs=-c.amount AND m.ref_id=z.id)
     THEN RAISE EXCEPTION 'Storno was not recorded exactly'; END IF;
     INSERT INTO cms_cashdesk_private.review_links(batch_id,shift_id,original_id,storno_id,original_snapshot)
       VALUES(p_batch,sid,c.id,storno,to_jsonb(c));
   END LOOP;
   IF decision='replace' AND (signed_sum IS DISTINCT FROM raw OR gross>100000)
   THEN RAISE EXCEPTION 'Counter-entry group does not exactly match'; END IF;
 END LOOP;
 UPDATE cms_cashdesk_private.review_batches SET status='applied',applied_at=now() WHERE id=p_batch;
 FOREACH site IN ARRAY scope LOOP
   SELECT COALESCE(sum(raw_balance_tzs),0) INTO delta FROM cms_cashdesk_private.review_items i
     WHERE i.batch_id=p_batch AND i.site_id=site AND i.decision IN ('recognize','replace');
   SELECT COALESCE(sum((original_snapshot->>'amount')::numeric),0) INTO removed FROM cms_cashdesk_private.review_links
     WHERE batch_id=p_batch AND (original_snapshot->>'casino_id')::uuid=site;
   after:=cms_cashdesk_private.balance_check(site);
   IF (after->>'expected')::numeric IS DISTINCT FROM (before->site::text->>'expected')::numeric+delta-removed
      OR (after->>'other')::numeric IS DISTINCT FROM (before->site::text->>'other')::numeric-removed
      OR after->'actual' IS DISTINCT FROM before->site::text->'actual'
      OR after->'jp' IS DISTINCT FROM before->site::text->'jp'
      OR after->'expenses' IS DISTINCT FROM before->site::text->'expenses'
   THEN RAISE EXCEPTION 'Reconciliation postcondition failed; no changes committed'; END IF;
   v_result:=jsonb_set(v_result,ARRAY[site::text],jsonb_build_object('before',before->site::text,'after',after,'recognized',delta,'removed',removed,'delta',delta-removed),true);
 END LOOP;
 IF clock_timestamp()-started>interval '10 seconds' THEN RAISE EXCEPTION 'Reconciliation deadline exceeded'; END IF;
 UPDATE cms_cashdesk_private.review_batches SET result=v_result WHERE id=p_batch;
 RETURN v_result;
END $f$;
REVOKE ALL ON FUNCTION public.cms_cashdesk_apply_dec_review(uuid,jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cms_cashdesk_apply_dec_review(uuid,jsonb,text) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_cashdesk_revoke_dec_review(p_batch uuid,p_hash text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp'
SET lock_timeout TO '2s' SET statement_timeout TO '15s' AS $f$
DECLARE u uuid:=auth.uid(); b cms_cashdesk_private.review_batches%ROWTYPE; l cms_cashdesk_private.review_links%ROWTYPE;
 site uuid; scope uuid[]; c public.fin_other_incomes%ROWTYPE; restored uuid;
 before jsonb:='{}'; after jsonb; v_result jsonb:='{}'; recognized numeric; removed numeric;
 started timestamptz:=clock_timestamp();
BEGIN
 IF u IS NULL OR p_batch IS NULL OR p_hash IS NULL THEN RAISE EXCEPTION 'Exact reviewed batch required'; END IF;
 PERFORM pg_advisory_xact_lock(193831656,202612);
 LOCK TABLE public.fin_month_closures, public.fin_month_report_snapshots IN SHARE MODE;
 SELECT * INTO b FROM cms_cashdesk_private.review_batches WHERE id=p_batch FOR UPDATE;
 IF NOT FOUND OR b.manifest_hash<>p_hash OR b.status NOT IN ('applied','revoked') THEN RAISE EXCEPTION 'Batch unavailable'; END IF;
 SELECT array_agg(DISTINCT site_id ORDER BY site_id) INTO scope FROM cms_cashdesk_private.review_items WHERE batch_id=p_batch;
 FOREACH site IN ARRAY scope LOOP PERFORM cms_cashdesk_private.guard_site(site); END LOOP;
 IF b.status='revoked' THEN RETURN b.revoke_result; END IF;
 LOCK TABLE public.fin_other_incomes IN SHARE ROW EXCLUSIVE MODE;
 LOCK TABLE public.expenses, public.business_day_closures IN SHARE MODE;
 FOREACH site IN ARRAY scope LOOP
   before:=jsonb_set(before,ARRAY[site::text],cms_cashdesk_private.balance_check(site),true);
 END LOOP;
 FOR l IN SELECT * FROM cms_cashdesk_private.review_links WHERE batch_id=p_batch ORDER BY original_id FOR UPDATE LOOP
   IF clock_timestamp()-started>interval '10 seconds' THEN RAISE EXCEPTION 'Reconciliation deadline exceeded'; END IF;
   SELECT * INTO c FROM public.fin_other_incomes WHERE id=l.original_id FOR UPDATE;
   IF NOT FOUND OR c.reversed_by_id IS DISTINCT FROM l.storno_id OR c.reverses_id IS NOT NULL
      OR l.reinstatement_id IS NOT NULL
      OR ROW(c.casino_id,c.business_date,c.wallet_id,c.fin_category_id,c.source,c.amount,c.currency,c.fx_rate,c.note)
       IS DISTINCT FROM ROW((l.original_snapshot->>'casino_id')::uuid,(l.original_snapshot->>'business_date')::date,(l.original_snapshot->>'wallet_id')::uuid,
        (l.original_snapshot->>'fin_category_id')::uuid,l.original_snapshot->>'source',(l.original_snapshot->>'amount')::numeric,l.original_snapshot->>'currency',(l.original_snapshot->>'fx_rate')::numeric,l.original_snapshot->>'note')
      OR NOT EXISTS(SELECT FROM public.fin_other_incomes z JOIN public.fin_wallet_tx m ON m.id=z.wallet_tx_id
          WHERE z.id=l.storno_id AND z.reverses_id=c.id AND z.reversed_by_id IS NULL AND z.business_date=c.business_date
            AND z.amount=c.amount AND m.kind='reversal' AND m.amount_tzs=-c.amount AND m.ref_id=z.id)
      OR NOT EXISTS(SELECT FROM public.fin_wallets w WHERE w.id=c.wallet_id AND w.casino_id=c.casino_id AND w.is_active)
   THEN RAISE EXCEPTION 'Original reviewed storno changed'; END IF;
   -- Forward correction: reinstate original signed contribution under a new
   -- auditable active row; retain original and storno relationship.
   INSERT INTO public.fin_other_incomes(casino_id,business_date,wallet_id,fin_category_id,source,currency,amount,fx_rate,note,created_by)
   VALUES(c.casino_id,c.business_date,c.wallet_id,c.fin_category_id,c.source,c.currency,c.amount,c.fx_rate,
     concat_ws(' | ',c.note,'Reinstatement of reviewed cashier counterpart '||c.id::text),u)
   RETURNING id INTO restored;
   IF NOT EXISTS(SELECT FROM public.fin_other_incomes z JOIN public.fin_wallet_tx m ON m.id=z.wallet_tx_id
      WHERE z.id=restored AND z.reverses_id IS NULL AND z.reversed_by_id IS NULL AND z.amount=c.amount AND z.business_date=c.business_date
      AND m.kind='income' AND m.amount_tzs=c.amount AND m.ref_id=z.id)
   THEN RAISE EXCEPTION 'Reinstatement mirror mismatch'; END IF;
   UPDATE cms_cashdesk_private.review_links SET reinstatement_id=restored WHERE original_id=l.original_id;
 END LOOP;
 UPDATE cms_cashdesk_private.review_batches SET status='revoked',revoked_by=u,revoked_at=now() WHERE id=p_batch;
 FOREACH site IN ARRAY scope LOOP
  SELECT COALESCE(sum(raw_balance_tzs),0) INTO recognized FROM cms_cashdesk_private.review_items
    WHERE batch_id=p_batch AND site_id=site AND decision IN ('recognize','replace');
  SELECT COALESCE(sum((original_snapshot->>'amount')::numeric),0) INTO removed FROM cms_cashdesk_private.review_links
    WHERE batch_id=p_batch AND (original_snapshot->>'casino_id')::uuid=site;
  after:=cms_cashdesk_private.balance_check(site);
  IF (after->>'expected')::numeric IS DISTINCT FROM (before->site::text->>'expected')::numeric-recognized+removed
      OR (after->>'other')::numeric IS DISTINCT FROM (before->site::text->>'other')::numeric+removed
      OR after->'actual' IS DISTINCT FROM before->site::text->'actual'
      OR after->'jp' IS DISTINCT FROM before->site::text->'jp'
      OR after->'expenses' IS DISTINCT FROM before->site::text->'expenses'
  THEN RAISE EXCEPTION 'Reinstatement postcondition failed; no changes committed'; END IF;
  v_result:=jsonb_set(v_result,ARRAY[site::text],jsonb_build_object('before',before->site::text,'after',after,'delta',removed-recognized),true);
 END LOOP;
 IF clock_timestamp()-started>interval '10 seconds' THEN RAISE EXCEPTION 'Reconciliation deadline exceeded'; END IF;
 UPDATE cms_cashdesk_private.review_batches SET revoke_result=v_result WHERE id=p_batch;
 RETURN v_result;
END $f$;
REVOKE ALL ON FUNCTION public.cms_cashdesk_revoke_dec_review(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cms_cashdesk_revoke_dec_review(uuid,text) TO authenticated;
--> statement-breakpoint
CREATE FUNCTION public.cms_cashdesk_recognition_by_day(p_site uuid,p_from date,p_to date)
RETURNS TABLE(business_date date,module text,recognized numeric,replacement numeric,held_count bigint,reviewed_count bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
DECLARE u uuid:=auth.uid();
BEGIN
 IF (u IS NOT NULL AND p_site IS NOT NULL AND p_from IS NOT NULL AND p_to IS NOT NULL
     AND p_from<=p_to AND p_to-p_from<=366
     AND EXISTS(SELECT FROM public.profiles WHERE user_id=u AND disabled_at IS NULL)
     AND EXISTS(SELECT FROM public.user_roles WHERE user_id=u AND role IN ('super_admin','finance_manager','boss','manager','general_manager'))
     AND public.has_casino_scope(u,p_site) AND NOT public.cms_shift_limited() AND NOT public.cms_site_cctv()) IS NOT TRUE
 THEN RAISE insufficient_privilege USING MESSAGE='Finance site access required'; END IF;
 RETURN QUERY SELECT i.business_date,i.module,
   COALESCE(sum(i.raw_balance_tzs) FILTER(WHERE i.decision IN ('recognize','replace')),0),
   COALESCE(sum(i.raw_balance_tzs) FILTER(WHERE i.decision='replace'),0),
   count(*) FILTER(WHERE i.decision='hold'), count(*)
 FROM cms_cashdesk_private.review_items i JOIN cms_cashdesk_private.review_batches b ON b.id=i.batch_id AND b.status='applied'
 WHERE i.site_id=p_site AND i.business_date BETWEEN p_from AND p_to
 GROUP BY i.business_date,i.module ORDER BY i.business_date,i.module;
END $f$;
REVOKE ALL ON FUNCTION public.cms_cashdesk_recognition_by_day(uuid,date,date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cms_cashdesk_recognition_by_day(uuid,date,date) TO authenticated;
--> statement-breakpoint
-- Add a separate Wallet Expected adjustment, not other revenue or gaming result.
DO $patch$
DECLARE def text; old_anchor text; new_anchor text;
BEGIN
 def:=pg_get_functiondef('public.fin_balance_snapshot(uuid,date,date)'::regprocedure);
 IF md5(def)<>'d1842dbd2a2be99b1b9a2394cda15518' THEN RAISE EXCEPTION 'Unexpected Finance snapshot baseline'; END IF;
 old_anchor:=$a$  RETURN r;
END;

END;$a$;
 new_anchor:=$a$  IF r IS NOT NULL THEN
    r := jsonb_set(r, '{incomes,cashdesk_variance}', to_jsonb(COALESCE((
      SELECT sum(x.raw_balance_tzs)
      FROM cms_cashdesk_private.review_items x
      JOIN cms_cashdesk_private.review_batches b ON b.id=x.batch_id AND b.status='applied'
      WHERE x.site_id=p_casino_id AND x.business_date BETWEEN p_period_start AND p_period_end
        AND x.decision IN ('recognize','replace')
    ),0)), true);
  END IF;
  RETURN r;
END;

END;$a$;
 IF (length(def)-length(replace(def,old_anchor,'')))/length(old_anchor)<>1 THEN RAISE EXCEPTION 'Snapshot anchor mismatch'; END IF;
 def:=replace(def,old_anchor,new_anchor);
 IF md5(def)<>'92e370d442f7bbc14a59fdbb938a61f3' THEN RAISE EXCEPTION 'Snapshot target mismatch'; END IF;
 EXECUTE def;
 IF md5(pg_get_functiondef('public.fin_balance_snapshot(uuid,date,date)'::regprocedure))<>'92e370d442f7bbc14a59fdbb938a61f3' THEN RAISE EXCEPTION 'Snapshot postcondition failed'; END IF;
 def:=pg_get_functiondef('public.fin_balance_totals(jsonb)'::regprocedure);
 IF md5(def)<>'5bc323495c853d67ebfa6918f21460e5' THEN RAISE EXCEPTION 'Unexpected Wallet totals baseline'; END IF;
 old_anchor:=$a$'jp','missed_chips','missed_cards']$a$;
 new_anchor:=$a$'jp','missed_chips','missed_cards','cashdesk_variance']$a$;
 IF (length(def)-length(replace(def,old_anchor,'')))/length(old_anchor)<>1 THEN RAISE EXCEPTION 'Wallet totals anchor mismatch'; END IF;
 def:=replace(def,old_anchor,new_anchor);
 IF md5(def)<>'eed5a2923b517554d1d04eab5cc504f7' THEN RAISE EXCEPTION 'Wallet totals target mismatch'; END IF;
 EXECUTE def;
 IF md5(pg_get_functiondef('public.fin_balance_totals(jsonb)'::regprocedure))<>'eed5a2923b517554d1d04eab5cc504f7' THEN RAISE EXCEPTION 'Wallet totals postcondition failed'; END IF;
END $patch$;

--> statement-breakpoint
-- Read-only confirmation of the exact four-site document and current ledger.
CREATE FUNCTION public.cms_cashdesk_dec_review_preflight(p_manifest jsonb,p_hash text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog','public','pg_temp' AS $f$
DECLARE site uuid; scope uuid[]; reviewed_status text;
BEGIN
 IF auth.uid() IS NULL OR p_manifest IS NULL OR p_hash IS NULL OR md5(p_manifest::text)<>p_hash
 OR p_manifest->'period' IS DISTINCT FROM '{"from":"2026-12-01","to":"2026-12-31"}'::jsonb
 OR jsonb_typeof(p_manifest->'approvals') IS DISTINCT FROM 'array'
 OR jsonb_typeof(p_manifest->'fingerprints') IS DISTINCT FROM 'object'
 THEN RAISE EXCEPTION 'Exact approved December manifest required'; END IF;
 SELECT array_agg(DISTINCT (x#>>'{shift,site}')::uuid) INTO scope FROM jsonb_array_elements(p_manifest->'approvals') x;
 IF cardinality(scope) IS DISTINCT FROM 4 OR jsonb_array_length(p_manifest->'approvals')>2000 THEN RAISE EXCEPTION 'Complete four-site reviewed scope required'; END IF;
 FOREACH site IN ARRAY scope LOOP PERFORM cms_cashdesk_private.guard_site(site); END LOOP;
 SELECT status INTO reviewed_status FROM cms_cashdesk_private.review_batches WHERE period_start=DATE '2026-12-01';
 IF FOUND THEN RETURN jsonb_build_object('status',reviewed_status,'hash',p_hash); END IF;
 FOREACH site IN ARRAY scope LOOP
  IF cms_cashdesk_private.period_fingerprint(site) IS DISTINCT FROM p_manifest->'fingerprints'->site::text
  THEN RAISE EXCEPTION 'December ledger changed since review'; END IF;
 END LOOP;
 RETURN jsonb_build_object('status','ready','hash',p_hash);
END $f$;
REVOKE ALL ON FUNCTION public.cms_cashdesk_dec_review_preflight(jsonb,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cms_cashdesk_dec_review_preflight(jsonb,text) TO authenticated;
