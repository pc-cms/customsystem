-- Only the definer RPC can stage the original equivalent. The insert trigger consumes it
-- in the same transaction. A failed move cannot leave a committed entry.
create table public.office_move_fx(expense_id uuid primary key,casino_id uuid not null,expected numeric not null,equivalent numeric not null);
--> statement-breakpoint
alter table public.office_move_fx enable row level security;
--> statement-breakpoint
revoke all on public.office_move_fx from public,anon,authenticated;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.expense_set_amount_tzs()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rate numeric;
BEGIN
  IF TG_OP='INSERT' AND NEW.source='office' AND NEW.currency='USD' THEN
    DELETE FROM public.office_move_fx WHERE expense_id=NEW.id
      AND casino_id=NEW.casino_id AND expected=NEW.amount RETURNING equivalent INTO v_rate;
    IF FOUND THEN NEW.amount_tzs:=v_rate; RETURN NEW; END IF;
  END IF;
  IF COALESCE(NEW.currency, 'TZS') = 'TZS' THEN
    NEW.amount_tzs := NEW.amount;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT'
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.currency IS DISTINCT FROM OLD.currency
     OR NEW.business_date IS DISTINCT FROM OLD.business_date
     OR NEW.casino_id IS DISTINCT FROM OLD.casino_id
     OR NEW.amount_tzs IS NULL THEN
    SELECT rate_to_tzs
      INTO v_rate
      FROM public.fin_daily_rates
     WHERE casino_id = NEW.casino_id
       AND currency = NEW.currency
       AND business_date <= COALESCE(NEW.business_date, public.business_date_of(now()))
     ORDER BY business_date DESC
     LIMIT 1;

    IF v_rate IS NULL THEN
      v_rate := CASE WHEN NEW.currency = 'USD' THEN 2500 ELSE 1 END;
    END IF;
    NEW.amount_tzs := round(NEW.amount * v_rate);
  END IF;

  RETURN NEW;
END;
$function$;
--> statement-breakpoint
-- The Office AFTER INSERT trigger owns the expense ledger entry.
create or replace function public.office_move_income(p_site uuid,p_id uuid,p_category uuid,p_expected jsonb)
returns uuid language plpgsql security definer set search_path=public,pg_temp as $$
declare dest uuid:=gen_random_uuid(); u uuid:=auth.uid(); o fin_other_incomes; e expenses; c fin_categories; mirror fin_wallet_tx; rate numeric;
begin
 if u is null or not coalesce(has_casino_scope(u,p_site) and (has_role(u,'super_admin') or (has_role(u,'finance_manager') and can_finance(u))),false) then raise exception 'Finance access required'; end if;
 select * into strict o from fin_other_incomes where casino_id=p_site and id=p_id for update;
 if o.source is null or o.source not in ('commission','agent_commission','fee','investment','office','other')
 or o.reverses_id is not null or o.reversed_by_id is not null or o.amount=0 or o.currency not in ('TZS','USD')
 then raise exception 'Unsupported or reversed entry'; end if;
 if (to_jsonb(o)-'created_at'-'created_by') is distinct from (p_expected-'created_at'-'created_by'-'fin_wallets'-'fin_categories')
 then raise exception 'Entry changed. Reload before moving.'; end if;
 perform fin_assert_month_open(p_site,extract(year from o.business_date)::int,extract(month from o.business_date)::int);
 if exists(select from fin_month_closures where casino_id=p_site and year=extract(year from o.business_date)::int and month=extract(month from o.business_date)::int) then raise exception 'Month closed'; end if;
 select * into strict c from fin_categories where id=p_category and is_active and not is_income and bucket in ('expense','collection','capex') for share;
 perform 1 from fin_wallets where id=o.wallet_id and casino_id=p_site and is_active and currency=o.currency for share;
 if not found then raise exception 'Invalid wallet'; end if;
 rate:=o.fx_rate;
 if rate is null or rate<=0 or (o.currency='TZS' and rate<>1) then raise exception 'Check FX rate'; end if;
 select * into strict mirror from fin_wallet_tx where id=o.wallet_tx_id and casino_id=p_site and wallet_id=o.wallet_id
 and currency=o.currency and amount=o.amount and amount_tzs=round(o.amount*rate,2) and ref_id=o.id and reversal_of is null for update;
 if exists(select from fin_wallet_tx where reversal_of=mirror.id) then raise exception 'Reversed wallet entry'; end if;
 if o.currency='USD' then
  insert into public.office_move_fx values(dest,p_site,-o.amount,-mirror.amount_tzs);
 end if;
 insert into expenses(id,casino_id,fin_category_id,wallet_id,amount,currency,exchange_rate,amount_tzs,description,business_date,created_by,source,cage_type,category)
 values(dest,p_site,c.id,o.wallet_id,-o.amount,o.currency,rate,-mirror.amount_tzs,coalesce(o.note,c.name),o.business_date,u,'office','live_game','other') returning * into e;
 if exists(select from office_move_fx where expense_id=dest) then raise exception 'FX trigger missing'; end if;
 perform fin_other_income_delete(o.id);
 if exists(select from fin_wallet_tx where id=mirror.id) then raise exception 'Old ledger entry still exists'; end if;
 if (select count(*) from fin_wallet_tx where ref_id=e.id and ref_table='expenses')<>1 or not exists (
   select 1 from fin_wallet_tx where ref_id=e.id and ref_table='expenses' and kind='expense'
     and wallet_id=o.wallet_id and casino_id=p_site and category_id=c.id and currency=o.currency
     and amount=-o.amount and amount_tzs=-mirror.amount_tzs and fx_rate=rate and business_date=o.business_date
 ) or e.amount is distinct from -o.amount or e.amount_tzs is distinct from -mirror.amount_tzs then raise exception 'Wallet mismatch'; end if;
 insert into fin_audit_log(casino_id,actor,action,entity_table,entity_id,before,after)
 values(p_site,u,'move_income','expenses',e.id,to_jsonb(o),to_jsonb(e));
 return e.id;
end $$;
