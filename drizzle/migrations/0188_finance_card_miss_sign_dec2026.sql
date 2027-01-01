-- Correct Finance cash expectation for the signed monetary card deposit effect.
-- Count delta = closing - opening; existing stored cards_miss = -count_delta * deposit.
-- Preserve reports before Dec 2026, source shifts, closure snapshots and wallet entries.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.fin_balance_snapshot_base(uuid,date,date)'::regprocedure);
  old_anchor constant text := $old$SELECT -COALESCE(SUM(COALESCE(cs.cards_miss,0)),0) INTO v_missed_cards$old$;
  new_anchor constant text := $new$SELECT COALESCE(SUM(CASE
    WHEN COALESCE(cs.business_date, business_date_of(COALESCE(cs.opened_at, cs.closed_at))) >= DATE '2026-12-01'
      THEN COALESCE(cs.cards_miss,0)
    ELSE -COALESCE(cs.cards_miss,0)
  END),0) INTO v_missed_cards$new$;
BEGIN
  IF md5(definition) IS DISTINCT FROM '433066943244c7bb012fc52c2dc28b31' THEN
    RAISE EXCEPTION 'Finance card miss correction: unexpected baseline definition';
  END IF;
  IF (length(definition) - length(replace(definition, old_anchor, ''))) / length(old_anchor) <> 1 THEN
    RAISE EXCEPTION 'Finance card miss correction: expected exactly one source expression';
  END IF;
  definition := replace(definition, old_anchor, new_anchor);
  IF md5(definition) IS DISTINCT FROM '08c41d9df74e98aff72a60e8fb45135f' THEN
    RAISE EXCEPTION 'Finance card miss correction: unexpected target definition';
  END IF;
  EXECUTE definition;
  IF md5(pg_get_functiondef('public.fin_balance_snapshot_base(uuid,date,date)'::regprocedure))
      IS DISTINCT FROM '08c41d9df74e98aff72a60e8fb45135f' THEN
    RAISE EXCEPTION 'Finance card miss correction: postcondition failed';
  END IF;
END $migration$;
