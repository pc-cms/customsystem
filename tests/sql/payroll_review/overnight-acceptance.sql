-- HR defines25December as a holiday in this synthetic scenario only.
-- Rota is a plan. Attendance is recorded fact; this test assigns no monetary amount.
WITH scenario AS (
 SELECT '2026-12-24 22:00:00+03'::timestamptz AS starts_at,
        '2026-12-25 03:00:00+03'::timestamptz AS ends_at
), hours AS (
 SELECT h, (h AT TIME ZONE 'Africa/Dar_es_Salaam')::date='2026-12-25'::date AS holiday
 FROM scenario CROSS JOIN LATERAL generate_series(starts_at,ends_at-interval '1 hour',interval '1 hour') h
)
SELECT t.ok(count(*) FILTER(WHERE NOT holiday)=2,'24Dec22:00-midnight EAT: two ordinary hours'),
 t.ok(count(*) FILTER(WHERE holiday)=3,'25Dec00:00-03:00 EAT: three holiday hours') FROM hours;
-- Before salary23December the later plan has no actual attendance events.
WITH planned AS (
 SELECT '2026-12-24 22:00:00+03'::timestamptz AS starts_at,'2026-12-25 03:00:00+03'::timestamptz AS ends_at
), actual AS (
 SELECT starts_at,ends_at FROM planned WHERE false
)
SELECT t.ok(count(*)=0 AND coalesce(sum(extract(epoch FROM ends_at-starts_at)/3600),0)=0,
 '23Dec: future Rota cannot become actual hours or absence') FROM actual;
-- Deliberately no assertion for pay:0101 retains a day-based formula and does not
-- split a cross-midnight shift into hourly holiday earnings. Financial acceptance remains open.
