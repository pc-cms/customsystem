-- The real pit_rota uses shift_type enum, not text. Synthetic records only.
RESET ROLE;
INSERT INTO public.shift_codes(casino_id,department,unit,code,start_time,end_time,is_working)
VALUES(test.id('aru'),'pit','dealers','N',time '19:00',time '07:00',true);
UPDATE public.pit_rota SET shift='N' WHERE id=test.id('offplan');
SELECT test.ok(EXISTS(
 SELECT 1 FROM people_private.plans(test.id('aru'),(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
 WHERE employee_id=test.id('employee2') AND shift_code='N' AND code_known AND starts_at IS NOT NULL
),'actual enum Pit plan joins shift code through explicit text conversion');
SELECT test.ok(EXISTS(
 SELECT 1 FROM people_private.plans(test.id('aru'),(now() AT TIME ZONE 'Africa/Dar_es_Salaam')::date)
 WHERE employee_id=test.id('employee2') AND ends_at-starts_at=interval '12 hours'
 AND (ends_at AT TIME ZONE 'Africa/Dar_es_Salaam')::date=plan_date+1
),'enum Pit overnight plan crosses EAT date without inventing times');
