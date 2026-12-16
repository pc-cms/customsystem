-- Disposable test harness only. Never run this file on a live database.
DO $$ BEGIN
 IF to_regprocedure('test.id(text)') IS NULL OR to_regprocedure('test.ok(boolean,text)') IS NULL
 THEN RAISE EXCEPTION 'Missing disposable people test fixture'; END IF;
END $$;
-- Disposable test database only, simulate existing permissive policies.
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
GRANT SELECT, UPDATE ON public.employees TO authenticated;
CREATE POLICY test_broad_access ON public.employees FOR ALL TO authenticated USING(true) WITH CHECK(true);
