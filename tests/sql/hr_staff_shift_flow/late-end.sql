-- A late original end takes precedence over the administrative boundary.
SELECT test.ok(test.flow('106','COMPAT','2026-12-24T18:00:00+03:00','end')='accepted','late end accepted');
SELECT test.ok(test.flow('106','COMPAT','2026-12-24T18:00:00+03:00','end')='duplicate','late end replay ignored');
SELECT test.ok(test.compat_present('2026-12-24 17:59') IS TRUE AND test.compat_present('2026-12-24 18:00') IS FALSE,'source time wins');
SELECT test.ok((SELECT count(*)=3 AND sum((x->>'seconds')::numeric)=75600
 FROM jsonb_array_elements(public.cms_staff_actual_month(test.id('flow-aru'),'2026-12-01')) x
 WHERE x->>'employee_id'=test.id('flow-compat')::text AND x->>'status'='closed'),'late 9h plus unchanged 9h and 3h');
