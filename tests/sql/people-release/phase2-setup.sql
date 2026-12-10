CREATE FUNCTION test.reject(q text,expected text,msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
  IF position(expected IN SQLERRM)=0 THEN RAISE EXCEPTION 'FAIL: % wrong rejection: %',msg,SQLERRM; END IF;
  RAISE NOTICE 'PASS: %',msg; RETURN;
 END;
 RAISE EXCEPTION 'FAIL: % accepted',msg;
END $$;
CREATE FUNCTION test.command(m uuid,a text,d jsonb DEFAULT '{}'::jsonb,r uuid DEFAULT gen_random_uuid()) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE v integer;
BEGIN SELECT version INTO v FROM people_private.matters WHERE id=m; RETURN public.cms_case_workflow(m,a,d,v,r); END $$;
CREATE TABLE test.results(k text PRIMARY KEY,v jsonb);
GRANT SELECT,INSERT,UPDATE ON test.results TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA test TO authenticated,anon;
