-- Read-only synthetic regression cases for migration 0188. Every row must pass.
WITH fixture(label, day, opening_cards, closing_cards, deposit, expected) AS (
  VALUES
    ('old missing card keeps prior sign', DATE '2026-11-30',20,19,5000,-5000),
    ('Dec missing card', DATE '2026-12-01',20,19,5000,5000),
    ('Dec returned cards', DATE '2026-12-01',20,22,5000,-10000),
    ('Dec unchanged cards', DATE '2026-12-01',20,20,5000,0),
    ('Arusha Dec31', DATE '2026-12-31',29,22,5000,35000),
    ('Dodoma Dec31', DATE '2026-12-31',10,11,5000,-5000),
    ('Mbeya Dec31', DATE '2026-12-31',7,10,5000,-15000),
    ('Mwanza Dec31', DATE '2026-12-31',20,16,5000,20000),
    ('future corrected', DATE '2027-01-01',20,19,5000,5000),
    ('future variable deposit', DATE '2027-02-01',20,22,6000,-12000),
    ('nullable legacy amount', DATE '2026-12-01',NULL,NULL,5000,0)
), computed AS (
  SELECT label, day AS business_date, (opening_cards-closing_cards)*deposit AS cards_miss, expected
    FROM fixture
), results AS (
  SELECT label, expected,
    CASE WHEN business_date >= DATE '2026-12-01'
         THEN COALESCE(cards_miss,0) ELSE -COALESCE(cards_miss,0) END AS actual
    FROM computed
)
SELECT label, expected, actual, expected=actual AS pass FROM results
UNION ALL
SELECT 'mixed Nov/Dec window',0,
       SUM(actual) FILTER (WHERE label IN ('old missing card keeps prior sign','Dec missing card')),
       SUM(actual) FILTER (WHERE label IN ('old missing card keeps prior sign','Dec missing card'))=0
  FROM results;
