DO $do$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  v_def := pg_get_functiondef('public.boss_monthly_report(uuid[],integer,integer)'::regprocedure);

  v_old := $q$COALESCE(snp.expenses_actual, bg.estimated, 0) AS estimated$q$;
  v_new := $q$COALESCE(snp.expenses_actual, bg.estimated, 0) AS estimated,
           snp.manager_bonus AS manager_bonus$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'boss_monthly_report: estimated pattern not found'; END IF;
  v_def := replace(v_def, v_old, v_new);

  v_old := $q$SELECT (s.payload->>'expenses_actual')::numeric AS expenses_actual$q$;
  v_new := $q$SELECT (s.payload->>'expenses_actual')::numeric AS expenses_actual,
               (s.payload->>'manager_bonus')::numeric AS manager_bonus$q$;
  IF position(v_old in v_def) = 0 THEN RAISE EXCEPTION 'boss_monthly_report: snapshot pattern not found'; END IF;
  v_def := replace(v_def, v_old, v_new);

  EXECUTE v_def;
END
$do$;