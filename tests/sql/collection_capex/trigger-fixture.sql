CREATE OR REPLACE FUNCTION public.expenses_office_after_insert()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rate numeric := COALESCE(NULLIF(NEW.exchange_rate, 0), 1);
  v_tzs  numeric := COALESCE(NEW.amount_tzs, NEW.amount * COALESCE(NULLIF(NEW.exchange_rate, 0), 1));
  v_bd   date := COALESCE(NEW.business_date, business_date_of(now()));
BEGIN
  IF NEW.source = 'office' AND NEW.amount <> 0 AND NEW.wallet_id IS NOT NULL
     AND NEW.approved IS TRUE AND NEW.voided_at IS NULL THEN
    IF EXISTS (
      SELECT 1 FROM public.fin_wallet_tx
       WHERE ref_table = 'expenses' AND ref_id = NEW.id
    ) THEN
      RETURN NEW;
    END IF;

    INSERT INTO public.fin_wallet_tx (
      casino_id, wallet_id, kind, category_id,
      amount, currency, fx_rate, amount_tzs,
      ref_table, ref_id, business_date, note, created_by, denominations, posted_at
    ) VALUES (
      NEW.casino_id, NEW.wallet_id, 'expense', NEW.fin_category_id,
      NEW.amount, COALESCE(NEW.currency, 'TZS'), v_rate, v_tzs,
      'expenses', NEW.id, v_bd,
      'Office expense: ' || COALESCE(NULLIF(NEW.description, ''), '(no description)'),
      NEW.created_by, NEW.denominations, now()
    );
  END IF;
  RETURN NEW;
END
$function$
;
CREATE TRIGGER trg_expenses_office_after_insert AFTER INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION expenses_office_after_insert();
CREATE OR REPLACE FUNCTION public.expenses_office_before_insert()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.source = 'office' THEN
    IF NEW.wallet_id IS NULL THEN
      RAISE EXCEPTION 'Office expense requires a wallet';
    END IF;
    -- Bank-statement imports are DRAFTS: they must go through the normal
    -- approval queue. Every other office expense keeps its legacy
    -- auto-approve behaviour.
    IF NEW.bank_statement_row_id IS NULL THEN
      NEW.approved    := true;
      NEW.approved_by := COALESCE(NEW.approved_by, NEW.created_by);
      NEW.approved_at := COALESCE(NEW.approved_at, now());
    ELSE
      NEW.approved    := false;
      NEW.approved_by := NULL;
      NEW.approved_at := NULL;
    END IF;
    NEW.shift_id            := NULL;
    NEW.cage_slots_shift_id := NULL;
    NEW.cage_type           := 'live_game'; -- legacy NOT NULL column
  END IF;
  RETURN NEW;
END $function$
;
CREATE TRIGGER trg_expenses_office_before_insert BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION expenses_office_before_insert();
CREATE OR REPLACE FUNCTION public.tg_foi_delete_wallet_tx()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF OLD.wallet_tx_id IS NOT NULL THEN
    DELETE FROM public.fin_wallet_tx WHERE id = OLD.wallet_tx_id;
  END IF;
  IF COALESCE(auth.uid(), OLD.created_by) IS NOT NULL THEN
    INSERT INTO public.activity_logs (casino_id, operator_id, category, action, details)
    VALUES (OLD.casino_id, COALESCE(auth.uid(), OLD.created_by), 'expense'::log_category, 'other_income.delete',
      jsonb_build_object('foi_id', OLD.id, 'amount', OLD.amount, 'note', OLD.note));
  END IF;
  RETURN OLD;
END $function$
;
CREATE TRIGGER trg_foi_delete AFTER DELETE ON public.fin_other_incomes FOR EACH ROW EXECUTE FUNCTION tg_foi_delete_wallet_tx();
CREATE OR REPLACE FUNCTION public.tg_foi_sync_wallet_tx()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_amount NUMERIC;
  v_kind TEXT;
  v_cat UUID;
BEGIN
  IF NEW.wallet_tx_id IS NOT NULL THEN
    v_cat := NEW.fin_category_id;
    IF NEW.reverses_id IS NOT NULL THEN
      v_kind := 'reversal';
      v_amount := -NEW.amount;
    ELSIF COALESCE(NEW.source,'') = 'jp' AND NEW.amount < 0 THEN
      v_kind := 'expense';
      v_amount := abs(NEW.amount);
      IF v_cat IS NULL THEN
        SELECT id INTO v_cat FROM public.fin_categories
        WHERE group_code = 'additional' AND name = 'JP Payout' LIMIT 1;
      END IF;
    ELSE
      v_kind := 'income';
      v_amount := NEW.amount;
    END IF;

    UPDATE public.fin_wallet_tx
       SET wallet_id = NEW.wallet_id,
           kind = v_kind,
           category_id = v_cat,
           amount = v_amount,
           currency = NEW.currency,
           fx_rate = NEW.fx_rate,
           amount_tzs = v_amount * NEW.fx_rate,
           business_date = NEW.business_date,
           note = NEW.note
     WHERE id = NEW.wallet_tx_id;
  END IF;

  IF COALESCE(auth.uid(), NEW.created_by) IS NOT NULL THEN
    INSERT INTO public.activity_logs (casino_id, operator_id, category, action, details)
    VALUES (NEW.casino_id, COALESCE(auth.uid(), NEW.created_by), 'expense'::log_category, 'other_income.update',
      jsonb_build_object('foi_id', NEW.id, 'amount_old', OLD.amount, 'amount_new', NEW.amount));
  END IF;

  RETURN NEW;
END
$function$
;
CREATE TRIGGER trg_foi_sync AFTER UPDATE ON public.fin_other_incomes FOR EACH ROW WHEN (((old.amount IS DISTINCT FROM new.amount) OR (old.wallet_id IS DISTINCT FROM new.wallet_id) OR (old.business_date IS DISTINCT FROM new.business_date) OR (old.note IS DISTINCT FROM new.note) OR (old.fin_category_id IS DISTINCT FROM new.fin_category_id) OR (old.currency IS DISTINCT FROM new.currency) OR (old.fx_rate IS DISTINCT FROM new.fx_rate))) EXECUTE FUNCTION tg_foi_sync_wallet_tx();
